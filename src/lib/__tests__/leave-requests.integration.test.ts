import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { and, desc, eq, sql } from "drizzle-orm";

import { AttendanceClosingConflictError } from "@/lib/attendance-closing";
import { reviewApprovalCase } from "@/lib/approval-review";
import { punchAttendance } from "@/lib/attendance";
import { projectOperationalAttendanceMonth } from "@/lib/attendance-operations";
import { AuthorizationError, type SessionActor } from "@/lib/authorization";
import { createDatabaseClient } from "@/lib/db/client";
import {
  absenceRecords,
  approvalCases,
  auditLogs,
  attendanceDays,
  attendanceEvents,
  attendanceMonthPeriods,
  employees,
  leaveRequests,
  leaveTransactions,
  notifications,
  organizations,
  users,
  workCalendarPatterns,
  workRules,
} from "@/lib/db/schema";
import {
  adjustLeaveBalance,
  createLeaveType,
  getLeaveBalance,
  getOwnLeaveLedger,
  grantLeave,
  LeaveLedgerValidationError,
} from "@/lib/leave-ledger";
import {
  approveLeaveRequest,
  cancelApprovedLeaveRequest,
  cancelLeaveRequest,
  confirmAbsence,
  createLeaveRequest,
  getLeaveReviewDetail,
  LeaveRequestConflictError,
  LeaveRequestValidationError,
  previewLeaveRequest,
  rejectLeaveRequest,
  resubmitLeaveRequest,
  revokeAbsence,
} from "@/lib/leave-requests";
import { expectSnapshotsFullyDescribed } from "@/lib/__tests__/approval-snapshot-coverage";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("leave request review and absence", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );

  beforeEach(async () => {
    await client.db.execute(sql`
      TRUNCATE TABLE
        audit_logs,
        absence_records,
        leave_transactions,
        leave_grant_lots,
        leave_request_days,
        leave_requests,
        leave_balance_accounts,
        leave_types,
        attendance_events,
        attendance_days,
        attendance_month_day_snapshots,
        attendance_month_revisions,
        attendance_month_periods,
        work_calendar_date_exceptions,
        work_calendar_patterns,
        work_rules,
        employees,
        users,
        organizations
      CASCADE
    `);
  });

  afterEach(async () => {
    await expectAuditLogsFullyDescribed(client.db);
  });

  afterAll(async () => {
    await client.close();
  });

  async function fixture() {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name: "休暇申請組織", timezone: "Asia/Tokyo" })
      .returning();
    const [adminUser, employeeUser, employeeAdminUser] = await client.db
      .insert(users)
      .values([
        {
          displayName: "審査者",
          email: "review-admin@example.com",
          organizationId: organization.id,
          role: "hr_admin",
          status: "active",
        },
        {
          displayName: "申請者",
          email: "request-employee@example.com",
          organizationId: organization.id,
          role: "employee",
          status: "active",
        },
        {
          displayName: "従業員兼管理者",
          email: "self-review@example.com",
          organizationId: organization.id,
          role: "hr_admin",
          status: "active",
        },
      ])
      .returning();
    const [employee, employeeAdmin] = await client.db
      .insert(employees)
      .values([
        {
          employeeNumber: "REQ-001",
          familyName: "申請",
          givenName: "花子",
          joinedOn: "2026-04-01",
          organizationId: organization.id,
          status: "active",
          userId: employeeUser.id,
        },
        {
          employeeNumber: "REQ-002",
          familyName: "兼務",
          givenName: "太郎",
          joinedOn: "2026-04-01",
          organizationId: organization.id,
          status: "active",
          userId: employeeAdminUser.id,
        },
      ])
      .returning();
    await client.db.insert(workRules).values({
      dailyStandardMinutes: 480,
      effectiveFrom: "2026-01-01",
      name: "標準勤務",
      organizationId: organization.id,
      scheduledBreakMinutes: 60,
      scheduledEndTime: "18:00",
      scheduledStartTime: "09:00",
    });
    await client.db.insert(workCalendarPatterns).values({
      activatedAt: new Date(),
      activatedByUserId: adminUser.id,
      effectiveFrom: "2026-01-01",
      organizationId: organization.id,
      status: "active",
    });
    const admin: SessionActor = {
      displayName: adminUser.displayName,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      organizationId: organization.id,
      role: "hr_admin",
      userId: adminUser.id,
    };
    const employeeActor: SessionActor = {
      displayName: employeeUser.displayName,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      organizationId: organization.id,
      role: "employee",
      userId: employeeUser.id,
    };
    const employeeAdminActor: SessionActor = {
      displayName: employeeAdminUser.displayName,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      organizationId: organization.id,
      role: "hr_admin",
      userId: employeeAdminUser.id,
    };
    const leaveType = await createLeaveType(client.db, admin, {
      code: "PAID",
      consumesBalance: true,
      effectiveFrom: "2026-01-01",
      name: "年次有給休暇",
      paid: true,
      requestable: true,
    });
    await grantLeave(client.db, admin, {
      employeeId: employee.id,
      expiresOn: "2027-03-31",
      grantedOn: "2026-04-01",
      leaveTypeId: leaveType.id,
      reason: "年度付与",
      units: 20,
    });
    await grantLeave(client.db, admin, {
      employeeId: employeeAdmin.id,
      expiresOn: "2027-03-31",
      grantedOn: "2026-04-01",
      leaveTypeId: leaveType.id,
      reason: "年度付与",
      units: 20,
    });
    return {
      admin,
      employee,
      employeeActor,
      employeeAdmin,
      employeeAdminActor,
      leaveType,
      organization,
    };
  }

  it("previews only scheduled workdays and reserves full-day or half-day units", async () => {
    const { employeeActor, leaveType } = await fixture();
    const preview = await previewLeaveRequest(client.db, employeeActor, {
      from: "2026-07-17",
      leaveTypeId: leaveType.id,
      to: "2026-07-20",
      unit: "full_day",
    });
    expect(preview.included.map((day) => day.workDate)).toEqual(["2026-07-17", "2026-07-20"]);
    expect(preview.excluded.map((day) => day.workDate)).toEqual(["2026-07-18", "2026-07-19"]);
    expect(preview).toMatchObject({ afterAvailableUnits: 16, requiredUnits: 4 });

    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-21",
      leaveTypeId: leaveType.id,
      reason: "通院のため",
      to: "2026-07-21",
      unit: "half_day",
    });
    expect(created.request.status).toBe("pending");
    expect(created.included[0]).toMatchObject({ scheduledMinutes: 240, units: 1 });
  });

  it("says how many days are missing when the balance runs short", async () => {
    const { admin, employee, employeeActor, leaveType } = await fixture();
    const reduce = (units: number) =>
      adjustLeaveBalance(client.db, admin, {
        effectiveOn: "2026-07-01",
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        reason: "誤付与訂正",
        units,
      });
    const days = (to: string) => ({
      from: "2026-07-21",
      leaveTypeId: leaveType.id,
      reason: "私用のため",
      to,
      unit: "full_day" as const,
    });

    await reduce(-18);
    await expect(createLeaveRequest(client.db, employeeActor, days("2026-07-22"))).rejects.toThrow(
      "休暇残高が1日不足しています。",
    );
    await expect(reduce(-3)).rejects.toThrow("休暇残高が0.5日不足しています。");

    const created = await createLeaveRequest(client.db, employeeActor, days("2026-07-21"));
    const [approvalCase] = await client.db
      .select()
      .from(approvalCases)
      .where(eq(approvalCases.leaveRequestId, created.request.id));
    await reviewApprovalCase(client.db, admin, approvalCase.id, {
      action: "return",
      comment: "対象日を確認してください。",
      expectedVersion: approvalCase.version,
    });
    await reduce(-1);
    await expect(
      resubmitLeaveRequest(client.db, employeeActor, created.request.id, {
        ...days("2026-07-21"),
        expectedCaseVersion: approvalCase.version + 1,
      }),
    ).rejects.toThrow("休暇残高が0.5日不足しています。");
  });

  it("lets the owner cancel only their open pending request and releases the reservation", async () => {
    const { employee, employeeActor, leaveType, organization } = await fixture();
    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "私用のため",
      to: "2026-07-20",
      unit: "full_day",
    });
    await expect(
      getLeaveBalance(client.db, {
        asOf: "2026-07-20",
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        organizationId: organization.id,
      }),
    ).resolves.toMatchObject({ availableUnits: 18, pendingUnits: 2 });
    await expect(
      cancelLeaveRequest(client.db, employeeActor, created.request.id),
    ).resolves.toMatchObject({
      status: "cancelled",
    });
    await expect(
      getLeaveBalance(client.db, {
        asOf: "2026-07-20",
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        organizationId: organization.id,
      }),
    ).resolves.toMatchObject({ availableUnits: 20, pendingUnits: 0 });
    await expect(
      cancelLeaveRequest(client.db, employeeActor, created.request.id),
    ).rejects.toBeInstanceOf(LeaveRequestValidationError);
  });

  it("lists a returned request with the case that lets the employee revise it", async () => {
    const { admin, employeeActor, leaveType } = await fixture();
    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "私用のため",
      to: "2026-07-20",
      unit: "full_day",
    });
    const [approvalCase] = await client.db
      .select()
      .from(approvalCases)
      .where(eq(approvalCases.leaveRequestId, created.request.id));
    await reviewApprovalCase(client.db, admin, approvalCase.id, {
      action: "return",
      comment: "対象日を確認してください。",
      expectedVersion: approvalCase.version,
    });
    const ledger = await getOwnLeaveLedger(client.db, employeeActor, "2026-07-20");
    expect(ledger.requests).toEqual([
      expect.objectContaining({
        approvalCaseId: approvalCase.id,
        id: created.request.id,
        reviewComment: "対象日を確認してください。",
        status: "returned",
      }),
    ]);

    const resubmitted = await resubmitLeaveRequest(client.db, employeeActor, created.request.id, {
      expectedCaseVersion: approvalCase.version + 1,
      from: "2026-07-21",
      leaveTypeId: leaveType.id,
      reason: "対象日を直しました",
      to: "2026-07-21",
      unit: "full_day",
    });
    expect(resubmitted.request).toMatchObject({ reason: "対象日を直しました", status: "pending" });

    await reviewApprovalCase(client.db, admin, approvalCase.id, {
      action: "return",
      comment: "もう一度確認してください。",
      expectedVersion: resubmitted.approvalCase.version,
    });
    await expect(
      cancelLeaveRequest(client.db, employeeActor, created.request.id),
    ).resolves.toMatchObject({ status: "cancelled" });
  });

  it("keeps reviewed requests final and a returned one out of reach of a direct approval", async () => {
    const { admin, employeeActor, leaveType } = await fixture();
    const { request } = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "私用のため",
      to: "2026-07-20",
      unit: "full_day",
    });
    const [approvalCase] = await client.db
      .select()
      .from(approvalCases)
      .where(eq(approvalCases.leaveRequestId, request.id));
    await reviewApprovalCase(client.db, admin, approvalCase.id, {
      action: "return",
      comment: "対象日を確認してください。",
      expectedVersion: approvalCase.version,
    });
    const setStatus = (status: "approved" | "pending") =>
      client.db.update(leaveRequests).set({ status }).where(eq(leaveRequests.id, request.id));
    await expect(setStatus("approved")).rejects.toThrow();
    await cancelLeaveRequest(client.db, employeeActor, request.id);
    await expect(setStatus("pending")).rejects.toThrow();
  });

  it("approves atomically, consumes balance by request day, and exposes the review diff", async () => {
    const { admin, employee, employeeActor, leaveType, organization } = await fixture();
    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "家族行事のため",
      to: "2026-07-21",
      unit: "full_day",
    });
    await expectSnapshotsFullyDescribed(
      client.db,
      eq(approvalCases.leaveRequestId, created.request.id),
    );
    await expect(getLeaveReviewDetail(client.db, admin, created.request.id)).resolves.toMatchObject(
      {
        days: [expect.objectContaining({ units: 2 }), expect.objectContaining({ units: 2 })],
        punches: [],
        request: expect.objectContaining({ status: "pending" }),
      },
    );
    await expect(approveLeaveRequest(client.db, admin, created.request.id)).resolves.toMatchObject({
      status: "approved",
    });
    await expect(
      getLeaveBalance(client.db, {
        asOf: "2026-07-21",
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        organizationId: organization.id,
      }),
    ).resolves.toMatchObject({ availableUnits: 16, pendingUnits: 0 });
  });

  it("locks multiple request months in order and approves only their scheduled workdays", async () => {
    const { admin, employee, employeeActor, leaveType, organization } = await fixture();
    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-31",
      leaveTypeId: leaveType.id,
      reason: "月をまたぐ休暇",
      to: "2026-08-03",
      unit: "full_day",
    });

    await expect(getLeaveReviewDetail(client.db, admin, created.request.id)).resolves.toMatchObject(
      {
        days: [
          expect.objectContaining({ workDate: "2026-07-31" }),
          expect.objectContaining({ workDate: "2026-08-03" }),
        ],
      },
    );
    await expect(approveLeaveRequest(client.db, admin, created.request.id)).resolves.toMatchObject({
      status: "approved",
    });
    await expect(
      getLeaveBalance(client.db, {
        asOf: "2026-08-03",
        employeeId: employee.id,
        leaveTypeId: leaveType.id,
        organizationId: organization.id,
      }),
    ).resolves.toMatchObject({ availableUnits: 16, pendingUnits: 0 });
  });

  it("rejects self approval, blank rejection, and a full-day request that conflicts with punches", async () => {
    const { admin, employee, employeeActor, employeeAdminActor, leaveType, organization } =
      await fixture();
    const selfRequest = await createLeaveRequest(client.db, employeeAdminActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "自己申請",
      to: "2026-07-20",
      unit: "full_day",
    });
    await expect(
      approveLeaveRequest(client.db, employeeAdminActor, selfRequest.request.id),
    ).rejects.toThrow("自分の申請（自分が対象または作成者）は審査できません");

    const punchedRequest = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-22",
      leaveTypeId: leaveType.id,
      reason: "打刻競合",
      to: "2026-07-22",
      unit: "full_day",
    });
    const [day] = await client.db
      .insert(attendanceDays)
      .values({
        employeeId: employee.id,
        organizationId: organization.id,
        workDate: "2026-07-22",
      })
      .returning();
    await client.db.insert(attendanceEvents).values({
      attendanceDayId: day.id,
      employeeId: employee.id,
      occurredAt: new Date("2026-07-22T00:00:00.000Z"),
      organizationId: organization.id,
      type: "clock_in",
    });
    await expect(approveLeaveRequest(client.db, admin, punchedRequest.request.id)).rejects.toThrow(
      "打刻があるため",
    );
    await expect(
      rejectLeaveRequest(client.db, admin, punchedRequest.request.id, ""),
    ).rejects.toBeInstanceOf(LeaveRequestValidationError);
    await expect(
      rejectLeaveRequest(client.db, admin, punchedRequest.request.id, "打刻済みのため却下"),
    ).resolves.toMatchObject({ status: "rejected" });
  });

  it("keeps a request pending when the balance becomes insufficient before approval", async () => {
    const { admin, employee, employeeActor, leaveType } = await fixture();
    const created = await createLeaveRequest(client.db, employeeActor, {
      from: "2026-07-20",
      leaveTypeId: leaveType.id,
      reason: "残高競合",
      to: "2026-07-20",
      unit: "full_day",
    });
    await client.db.execute(sql`
      UPDATE leave_transactions
      SET units = units
      WHERE false
    `);
    const account = await getLeaveBalance(client.db, {
      asOf: "2026-07-20",
      employeeId: employee.id,
      leaveTypeId: leaveType.id,
      organizationId: admin.organizationId,
    });
    await client.db.execute(sql`
      INSERT INTO leave_transactions (
        account_id,
        organization_id,
        employee_id,
        leave_type_id,
        grant_lot_id,
        kind,
        units,
        effective_on,
        reason,
        created_by_user_id
      )
      SELECT
        ${account.accountId},
        ${admin.organizationId},
        ${employee.id},
        ${leaveType.id},
        id,
        'adjustment',
        -19,
        '2026-07-19',
        '承認前の別調整',
        ${admin.userId}
      FROM leave_grant_lots
      WHERE account_id = ${account.accountId}
      LIMIT 1
    `);
    const approval = approveLeaveRequest(client.db, admin, created.request.id);
    await expect(approval).rejects.toBeInstanceOf(LeaveLedgerValidationError);
    await expect(approval).rejects.toThrow("休暇残高が0.5日不足しています。");
    const [preserved] = await client.db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.id, created.request.id));
    expect(preserved.status).toBe("pending");
  });

  it("confirms only an unresolved past workday absence and protects a closed month", async () => {
    const { admin, employee, organization } = await fixture();
    await expect(
      confirmAbsence(client.db, admin, {
        employeeId: employee.id,
        reason: "連絡のない欠勤",
        workDate: "2026-07-17",
      }),
    ).resolves.toMatchObject({ reason: "連絡のない欠勤", workDate: "2026-07-17" });
    await expect(client.db.select().from(absenceRecords)).resolves.toHaveLength(1);

    await client.db.insert(attendanceMonthPeriods).values({
      currentRevision: 1,
      nextRevision: 2,
      organizationId: organization.id,
      status: "closed",
      targetMonth: "2026-06",
    });
    await expect(
      confirmAbsence(client.db, admin, {
        employeeId: employee.id,
        reason: "締め済み",
        workDate: "2026-06-30",
      }),
    ).rejects.toBeInstanceOf(AttendanceClosingConflictError);
  });

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  async function approvedLeave(
    data: Fixture,
    from: string,
    to = from,
    options: { leaveTypeId?: string; proxy?: boolean; unit?: "full_day" | "half_day" } = {},
  ) {
    const { request } = await createLeaveRequest(
      client.db,
      options.proxy ? data.employeeAdminActor : data.employeeActor,
      {
        ...(options.proxy ? { employeeId: data.employee.id, proxyReason: "本人の依頼" } : {}),
        from,
        leaveTypeId: options.leaveTypeId ?? data.leaveType.id,
        reason: "私用のため",
        to,
        unit: options.unit ?? "full_day",
      },
    );
    await approveLeaveRequest(client.db, data.admin, request.id);
    return request;
  }

  const balanceOn = (data: Fixture, asOf: string) =>
    getLeaveBalance(client.db, {
      asOf,
      employeeId: data.employee.id,
      leaveTypeId: data.leaveType.id,
      organizationId: data.organization.id,
    });

  const dayStatus = async (data: Fixture, workDate: string) =>
    (
      await projectOperationalAttendanceMonth(client.db, {
        month: workDate.slice(0, 7),
        organizationId: data.organization.id,
      })
    ).find((row) => row.employeeId === data.employee.id && row.workDate === workDate)
      ?.operationalStatus;

  it("cancels an approved leave, returns its balance on every date, and keeps the approval", async () => {
    const data = await fixture();
    const dates = ["2026-07-19", "2026-07-20", "2026-07-21", "2026-12-31"];
    const before = await Promise.all(dates.map((date) => balanceOn(data, date)));
    const request = await approvedLeave(data, "2026-07-20", "2026-07-21");
    expect(await dayStatus(data, "2026-07-20")).toBe("leave_full");
    expect(await balanceOn(data, "2026-07-21")).toMatchObject({ availableUnits: 16 });

    await cancelApprovedLeaveRequest(client.db, data.admin, request.id, " 出社へ変更したため ");

    const after = await Promise.all(dates.map((date) => balanceOn(data, date)));
    expect(after.map((balance) => balance.availableUnits)).toEqual(
      before.map((balance) => balance.availableUnits),
    );
    const transactions = await client.db
      .select()
      .from(leaveTransactions)
      .where(eq(leaveTransactions.requestId, request.id));
    const consumptions = transactions.filter((item) => item.kind === "consumption");
    const reversals = transactions.filter((item) => item.kind === "reversal");
    expect(consumptions).toHaveLength(2);
    expect(
      reversals.map(({ effectiveOn, grantLotId, originalTransactionId, units }) => ({
        effectiveOn,
        grantLotId,
        id: originalTransactionId,
        units: -units,
      })),
    ).toEqual(
      expect.arrayContaining(
        consumptions.map(({ effectiveOn, grantLotId, id, units }) => ({
          effectiveOn,
          grantLotId,
          id,
          units,
        })),
      ),
    );

    const detail = await getLeaveReviewDetail(client.db, data.admin, request.id);
    expect(detail).toMatchObject({
      cancelledByName: "審査者",
      request: { cancelReason: "出社へ変更したため", status: "cancelled" },
      reviewerName: "審査者",
    });
    expect(detail.request.reviewedAt).not.toBeNull();
    const [approvalCase] = await client.db
      .select()
      .from(approvalCases)
      .where(eq(approvalCases.leaveRequestId, request.id));
    expect(approvalCase).toMatchObject({
      reviewerUserId: data.admin.userId,
      status: "cancelled",
    });
    const [audit] = await client.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "leave_request_cancelled"));
    expect(audit.metadata).toMatchObject({ fromStatus: "approved", reason: "出社へ変更したため" });

    // The day is an ordinary workday again: it takes punches or another leave.
    expect(await dayStatus(data, "2026-07-20")).toBe("unresolved");
    await punchAttendance(client.db, data.employeeActor, {
      occurredAt: new Date("2026-07-20T00:00:00.000Z"),
      type: "clock_in",
    });
    await approvedLeave(data, "2026-07-21");
  });

  it("returns units to each lot they came from, even when a lot has expired", async () => {
    const data = await fixture();
    // One day left in a lot that expires first, so three days take from two lots.
    await grantLeave(client.db, data.admin, {
      employeeId: data.employee.id,
      expiresOn: "2026-07-31",
      grantedOn: "2026-04-01",
      leaveTypeId: data.leaveType.id,
      reason: "期限の近い付与",
      units: 2,
    });
    const request = await approvedLeave(data, "2026-07-20", "2026-07-22");
    expect((await getLeaveReviewDetail(client.db, data.admin, request.id)).consumedLots).toEqual(
      expect.arrayContaining([
        { expiresOn: "2026-07-31", units: 2 },
        { expiresOn: "2027-03-31", units: 2 },
      ]),
    );
    await cancelApprovedLeaveRequest(client.db, data.admin, request.id, "予定変更");
    expect(await balanceOn(data, "2026-07-31")).toMatchObject({ availableUnits: 22 });
    expect(await balanceOn(data, "2026-08-01")).toMatchObject({
      availableUnits: 20,
      expiredUnits: 2,
    });
  });

  it("cancels half days and leave types without a balance", async () => {
    const data = await fixture();
    const half = await approvedLeave(data, "2026-07-20", "2026-07-20", { unit: "half_day" });
    await cancelApprovedLeaveRequest(client.db, data.admin, half.id, "予定変更");
    expect(await balanceOn(data, "2026-07-20")).toMatchObject({ availableUnits: 20 });
    const special = await createLeaveType(client.db, data.admin, {
      code: "SPECIAL",
      consumesBalance: false,
      effectiveFrom: "2026-01-01",
      name: "特別休暇",
      paid: true,
      requestable: true,
    });
    const free = await approvedLeave(data, "2026-07-21", "2026-07-21", {
      leaveTypeId: special.id,
    });
    await cancelApprovedLeaveRequest(client.db, data.admin, free.id, "予定変更");
    await expect(
      client.db.select().from(leaveTransactions).where(eq(leaveTransactions.requestId, free.id)),
    ).resolves.toEqual([]);
  });

  it("refuses to cancel an approval without a reason, by oneself, by others, or in a closed month", async () => {
    const data = await fixture();
    const request = await approvedLeave(data, "2026-07-31", "2026-08-03");
    const cancel = (actor: SessionActor, reason = "予定変更") =>
      cancelApprovedLeaveRequest(client.db, actor, request.id, reason);
    await expect(cancel(data.admin, "  ")).rejects.toBeInstanceOf(LeaveRequestValidationError);
    await expect(cancel(data.employeeActor)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(cancel({ ...data.admin, role: "approver" })).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(
      cancel({ ...data.admin, organizationId: "00000000-0000-4000-8000-000000000000" }),
    ).rejects.toBeInstanceOf(LeaveRequestValidationError);
    // The employee's own route still points them to HR.
    await expect(
      cancelLeaveRequest(client.db, data.employeeActor, request.id),
    ).rejects.toBeInstanceOf(LeaveRequestValidationError);

    const { request: own } = await createLeaveRequest(client.db, data.employeeAdminActor, {
      from: "2026-07-20",
      leaveTypeId: data.leaveType.id,
      reason: "私用",
      to: "2026-07-20",
      unit: "full_day",
    });
    await expect(
      cancelApprovedLeaveRequest(client.db, data.admin, own.id, "審査前"),
    ).rejects.toBeInstanceOf(LeaveRequestConflictError);
    await approveLeaveRequest(client.db, data.admin, own.id);
    await expect(
      cancelApprovedLeaveRequest(client.db, data.employeeAdminActor, own.id, "自分で取消"),
    ).rejects.toThrow("別の管理者");

    await client.db.insert(attendanceMonthPeriods).values({
      currentRevision: 1,
      nextRevision: 2,
      organizationId: data.organization.id,
      status: "closed",
      targetMonth: "2026-07",
    });
    await expect(cancel(data.admin)).rejects.toBeInstanceOf(AttendanceClosingConflictError);
    await expect(
      client.db.select().from(leaveTransactions).where(eq(leaveTransactions.kind, "reversal")),
    ).resolves.toEqual([]);
  });

  it("cancels an approval once when two administrators do it together", async () => {
    const data = await fixture();
    const request = await approvedLeave(data, "2026-07-20");
    const results = await Promise.allSettled([
      cancelApprovedLeaveRequest(client.db, data.admin, request.id, "一人目"),
      cancelApprovedLeaveRequest(client.db, data.employeeAdminActor, request.id, "二人目"),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await balanceOn(data, "2026-07-20")).toMatchObject({ availableUnits: 20 });
  });

  it("tells the employee and the proxy creator, without the reason", async () => {
    const data = await fixture();
    const request = await approvedLeave(data, "2026-07-20", "2026-07-20", { proxy: true });
    await cancelApprovedLeaveRequest(client.db, data.admin, request.id, "公開しない事情");
    const sent = await client.db
      .select()
      .from(notifications)
      .where(eq(notifications.kind, "approval_cancelled"))
      .orderBy(desc(notifications.createdAt));
    expect(sent.map((item) => item.recipientUserId).sort()).toEqual(
      [data.employeeActor.userId, data.employeeAdminActor.userId].sort(),
    );
    expect(JSON.stringify(sent)).not.toContain("公開しない事情");
  });

  it("requires who and why for a cancelled approval, and keeps a rejection final", async () => {
    const data = await fixture();
    const approved = await approvedLeave(data, "2026-07-20");
    const update = (id: string, values: Partial<typeof leaveRequests.$inferInsert>) =>
      client.db.update(leaveRequests).set(values).where(eq(leaveRequests.id, id));
    const cancelled = { cancelledAt: new Date(), status: "cancelled" as const };
    await expect(update(approved.id, cancelled)).rejects.toThrow();
    await expect(
      update(approved.id, { ...cancelled, cancelledByUserId: data.admin.userId }),
    ).rejects.toThrow();
    await expect(update(approved.id, { cancelReason: "承認中" })).rejects.toThrow();
    const [elsewhere] = await client.db
      .insert(organizations)
      .values({ name: "別の組織", timezone: "Asia/Tokyo" })
      .returning();
    const [outsider] = await client.db
      .insert(users)
      .values({
        displayName: "別組織の管理者",
        email: "outsider@example.com",
        organizationId: elsewhere.id,
        role: "hr_admin",
        status: "active",
      })
      .returning();
    await expect(update(approved.id, { requestedByUserId: outsider.id })).rejects.toThrow();
    await expect(
      update(approved.id, { ...cancelled, cancelledByUserId: outsider.id, cancelReason: "別組織" }),
    ).rejects.toThrow();

    const { request: rejected } = await createLeaveRequest(client.db, data.employeeActor, {
      from: "2026-07-21",
      leaveTypeId: data.leaveType.id,
      reason: "私用",
      to: "2026-07-21",
      unit: "full_day",
    });
    await rejectLeaveRequest(client.db, data.admin, rejected.id, "人員不足");
    await expect(
      update(rejected.id, {
        ...cancelled,
        cancelledByUserId: data.admin.userId,
        cancelReason: "却下後",
      }),
    ).rejects.toThrow();
  });

  it("takes a confirmed absence back once, so the day can be settled again", async () => {
    const data = await fixture();
    const target = { employeeId: data.employee.id, workDate: "2026-07-17" };
    await confirmAbsence(client.db, data.admin, { ...target, reason: "連絡のない欠勤" });
    expect(await dayStatus(data, "2026-07-17")).toBe("absence");
    await expect(
      revokeAbsence(client.db, data.admin, { ...target, reason: " " }),
    ).rejects.toBeInstanceOf(LeaveRequestValidationError);
    await expect(
      revokeAbsence(client.db, data.employeeActor, { ...target, reason: "権限なし" }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      revokeAbsence(client.db, data.admin, { ...target, reason: "出勤していたため" }),
    ).resolves.toMatchObject({
      confirmedByUserId: data.admin.userId,
      reason: "連絡のない欠勤",
      revokeReason: "出勤していたため",
      revokedByUserId: data.admin.userId,
    });
    expect(await dayStatus(data, "2026-07-17")).toBe("unresolved");
    await expect(
      revokeAbsence(client.db, data.admin, { ...target, reason: "二度目" }),
    ).rejects.toBeInstanceOf(LeaveRequestConflictError);
    await confirmAbsence(client.db, data.admin, { ...target, reason: "やはり欠勤" });
    expect(await dayStatus(data, "2026-07-17")).toBe("absence");
    await expect(
      client.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.action, "absence_revoked"), eq(auditLogs.entityType, "absence"))),
    ).resolves.toHaveLength(1);

    await client.db.insert(attendanceMonthPeriods).values({
      currentRevision: 1,
      nextRevision: 2,
      organizationId: data.organization.id,
      status: "closed",
      targetMonth: "2026-07",
    });
    await expect(
      revokeAbsence(client.db, data.admin, { ...target, reason: "締め後" }),
    ).rejects.toBeInstanceOf(AttendanceClosingConflictError);
  });
});
