import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as exportGet } from "@/app/api/exports/[kind]/route";
import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { reviewApprovalCase } from "@/lib/approval-review";
import { getAttendanceState, punchAttendance } from "@/lib/attendance";
import {
  closeAttendanceMonth,
  inspectAttendanceMonth,
  listClosedAttendanceSnapshots,
} from "@/lib/attendance-closing";
import { GET as punchesGet } from "@/app/api/attendance/corrections/punches/route";
import { createAttendanceCorrection } from "@/lib/attendance-corrections";
import { projectOperationalAttendanceMonth } from "@/lib/attendance-operations";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import type { SessionActor } from "@/lib/authorization";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import {
  approvalCases,
  employeeStatusHistory,
  organizations,
  overtimeRequestPolicies,
  users,
  workCalendarPatterns,
  workRules,
} from "@/lib/db/schema";
import { createDepartment } from "@/lib/departments";
import {
  changeEmployeeStatus,
  createEmployee,
  listEmployees,
  updateEmployeeRecord,
} from "@/lib/employees";
import { createLeaveType } from "@/lib/leave-ledger";
import { createLeaveRequest } from "@/lib/leave-requests";
import { createOvertimeWorkRequest } from "@/lib/overtime-requests";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

/** November 2026: the 1st is a Sunday. */
describeDatabase("employment boundaries and unfinished shifts", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );
  const db = client.db;
  const at = (local: string) => vi.setSystemTime(new Date(`${local}:00+09:00`));
  const instant = (local: string) => new Date(`${local}:00+09:00`);

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await closeDatabase();
    vi.useFakeTimers({ now: instant("2026-11-02T08:00"), toFake: ["Date"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await expectAuditLogsFullyDescribed(db);
  });
  afterAll(async () => {
    await closeDatabase();
    await client.close();
  });

  async function fixture(
    options: { joinedOn?: string; schedule?: [string, string]; status?: string } = {},
  ) {
    const [organization] = await db
      .insert(organizations)
      .values({ name: "境目株式会社", timezone: "Asia/Tokyo" })
      .returning();
    const actor = async (role: SessionActor["role"]): Promise<SessionActor> => {
      const [user] = await db
        .insert(users)
        .values({
          displayName: role,
          email: `boundary-${role}@example.com`,
          organizationId: organization.id,
          role,
          status: "active",
        })
        .returning();
      return {
        displayName: role,
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
        organizationId: organization.id,
        role,
        userId: user.id,
      };
    };
    const [owner, hr, self] = [
      await actor("owner"),
      await actor("hr_admin"),
      await actor("employee"),
    ];
    const activation = { activatedAt: new Date(), activatedByUserId: owner.userId };
    await db.insert(workCalendarPatterns).values({
      ...activation,
      effectiveFrom: "2026-01-01",
      organizationId: organization.id,
      status: "active",
    });
    const [scheduledStartTime, scheduledEndTime] = options.schedule ?? ["09:00", "18:00"];
    await db.insert(workRules).values({
      dailyStandardMinutes: 480,
      effectiveFrom: "2026-01-01",
      name: "標準勤務",
      organizationId: organization.id,
      scheduledBreakMinutes: 60,
      scheduledEndTime,
      scheduledStartTime,
    });
    const department = await createDepartment(db, {
      code: "OPS",
      name: "運用部",
      organizationId: organization.id,
    });
    const employee = await createEmployee(db, {
      departmentId: department.id,
      displayName: "境目 花子",
      employeeNumber: "B001",
      employmentType: "full_time",
      familyName: "境目",
      givenName: "花子",
      joinedOn: options.joinedOn ?? "2026-04-01",
      organizationId: organization.id,
      status: options.status ?? "active",
    });
    await updateEmployeeRecord(db, {
      employeeId: employee.id,
      organizationId: organization.id,
      userId: self.userId,
    });

    const setStatus = (status: string, effectiveOn: string) =>
      changeEmployeeStatus(db, {
        effectiveOn,
        employeeId: employee.id,
        organizationId: organization.id,
        reason: "境目の検証",
        status,
      });
    const punch = (type: string, workDate?: string) =>
      punchAttendance(db, self, { type, workDate });
    const work = async (date: string) => {
      at(`${date}T09:00`);
      await punch("clock_in");
      at(`${date}T18:00`);
      await punch("clock_out");
    };
    const month = async (target = "2026-11") => {
      const rows = await projectOperationalAttendanceMonth(db, {
        month: target,
        organizationId: organization.id,
      });
      return new Map(rows.map((row) => [row.workDate, row]));
    };
    /** Corrections name times on the day itself. */
    const correct = (actorOf: SessionActor, date: string, times: [string, string][]) =>
      createAttendanceCorrection(db, actorOf, {
        ...(actorOf === self ? {} : { employeeId: employee.id, proxyReason: "本人の依頼" }),
        entries: times.map(([type, time]) => ({ occurredAt: instant(`${date}T${time}`), type })),
        reason: "境目の検証",
        workDate: date,
      });
    const review = async (action: "approve" | "reject") => {
      const [item] = await db
        .select()
        .from(approvalCases)
        .where(eq(approvalCases.status, "pending"));
      await reviewApprovalCase(db, owner, item.id, {
        action,
        comment: "確認しました",
        expectedVersion: item.version,
      });
    };
    return {
      activation,
      correct,
      employee,
      hr,
      month,
      organization,
      owner,
      punch,
      review,
      self,
      setStatus,
      work,
    };
  }

  const fullDay: [string, string][] = [
    ["clock_in", "09:00"],
    ["clock_out", "18:00"],
  ];

  it("keeps the last working day in the month, the closing and the CSV", async () => {
    const c = await fixture({ joinedOn: "2026-11-19" });
    await c.work("2026-11-19");
    await c.work("2026-11-20");
    at("2026-11-24T10:00");
    await c.setStatus("terminated", "2026-11-20");

    expect([...(await c.month()).keys()]).toEqual(["2026-11-19", "2026-11-20"]);
    at("2026-12-01T10:00");
    await closeAttendanceMonth(db, c.hr, { expectedVersion: 0, month: "2026-11" });
    const closed = await listClosedAttendanceSnapshots(db, c.organization.id, "2026-11");
    expect(closed!.rows.map((row) => [row.workDate, row.workedMinutes])).toEqual([
      ["2026-11-19", 540],
      ["2026-11-20", 540],
    ]);
    const { token } = await createSession(db, c.hr.userId);
    const csv = await exportGet(
      new Request("http://localhost/api/exports/attendance?month=2026-11", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
      { params: Promise.resolve({ kind: "attendance" }) },
    );
    expect(await csv.text()).toContain("2026-11-20");
  });

  it("accepts the day of joining as the first day and keeps punches made before it", async () => {
    const c = await fixture({ joinedOn: "2026-11-02", status: "scheduled" });
    await expect(c.punch("clock_in")).rejects.toThrow("在籍期間外");
    await expect(c.setStatus("active", "2026-11-01")).rejects.toThrow("2026年11月2日");
    await c.setStatus("active", "2026-11-02");
    await c.work("2026-11-02");
    expect((await c.month()).get("2026-11-02")).toMatchObject({
      operationalStatus: "worked",
      overtimeMinutes: 60,
      scheduledMinutes: 480,
    });

    // Until v0.11.2 the earliest possible date was the day after joining.
    await db
      .update(employeeStatusHistory)
      .set({ effectiveOn: "2026-11-03" })
      .where(eq(employeeStatusHistory.status, "active"));
    expect((await c.month()).get("2026-11-02")).toMatchObject({ operationalStatus: "worked" });
    // Such a day can still be corrected.
    await c.correct(c.self, "2026-11-02", [["clock_in", "10:00"], fullDay[1]]);
  });

  it("leaves out days after the termination, even with an approved leave", async () => {
    const c = await fixture();
    const type = await createLeaveType(db, c.owner, {
      code: "SP",
      consumesBalance: false,
      effectiveFrom: "2026-01-01",
      name: "特別休暇",
      paid: true,
      requestable: true,
    });
    const leave = { leaveTypeId: type.id, reason: "私用", unit: "full_day" as const };
    await createLeaveRequest(db, c.self, { ...leave, from: "2026-11-25", to: "2026-11-25" });
    await c.review("approve");
    await c.setStatus("terminated", "2026-11-20");

    const month = await c.month();
    expect(month.get("2026-11-20")).toMatchObject({ operationalStatus: "unresolved" });
    expect([...month.keys()].filter((date) => date > "2026-11-20")).toEqual([]);
    // Days up to the last one can still be requested; later ones cannot.
    await createLeaveRequest(db, c.self, { ...leave, from: "2026-11-19", to: "2026-11-24" });
    await expect(
      createLeaveRequest(db, c.self, { ...leave, from: "2026-11-24", to: "2026-11-26" }),
    ).rejects.toThrow("在籍期間外");
  });

  it("lets HR finish what an employee who left had forgotten", async () => {
    const c = await fixture();
    at("2026-11-19T09:00");
    await c.punch("clock_in");
    at("2026-11-24T10:00");
    await c.setStatus("terminated", "2026-11-20");
    const openDays = async () =>
      (await inspectAttendanceMonth(db, c.organization.id, "2026-11")).blockers.openDays;
    expect(await openDays()).toBe(1);

    await expect(c.correct(c.hr, "2026-11-21", fullDay)).rejects.toThrow("退職日後");
    await c.correct(c.hr, "2026-11-19", fullDay);
    await c.review("approve");
    expect(await openDays()).toBe(0);
    expect((await c.month()).get("2026-11-19")).toMatchObject({ workedMinutes: 540 });
  });

  it("does not count a day whose punches were all deleted as unfinished", async () => {
    const c = await fixture();
    at("2026-11-07T09:00");
    await c.punch("clock_in");
    await c.correct(c.self, "2026-11-07", []);
    await c.review("approve");
    expect((await inspectAttendanceMonth(db, c.organization.id, "2026-11")).blockers.openDays).toBe(
      0,
    );
    // The next punch belongs to its own day, not to the emptied one.
    at("2026-11-09T09:00");
    await expect(c.punch("clock_in")).resolves.toMatchObject({ recordedWorkDate: "2026-11-09" });
  });

  it("counts work on a day off the same whether punched or entered by a correction", async () => {
    const c = await fixture();
    // Saturday is punched, Sunday and Monday are entered afterwards.
    await c.work("2026-11-07");
    at("2026-11-10T09:00");
    for (const date of ["2026-11-08", "2026-11-09"]) {
      await c.correct(c.self, date, fullDay);
      await c.review("approve");
    }
    const month = await c.month();
    const dayOff = { overtimeMinutes: 540, scheduledMinutes: 0, workedMinutes: 540 };
    expect(month.get("2026-11-07")).toMatchObject(dayOff);
    expect(month.get("2026-11-08")).toMatchObject(dayOff);
    expect(month.get("2026-11-09")).toMatchObject({ overtimeMinutes: 60, scheduledMinutes: 480 });

    // Without an active calendar every day follows the work rule, as it does for punches.
    await db.delete(workCalendarPatterns);
    await c.work("2026-11-14");
    at("2026-11-16T09:00");
    await c.correct(c.self, "2026-11-15", fullDay);
    await c.review("approve");
    const withoutCalendar = await c.month();
    for (const date of ["2026-11-14", "2026-11-15"]) {
      expect(withoutCalendar.get(date)).toMatchObject({
        overtimeMinutes: 60,
        scheduledMinutes: 480,
      });
    }
  });

  it("corrects days before a leave of absence but not days within it", async () => {
    const c = await fixture();
    await c.setStatus("on_leave", "2026-11-10");
    await c.correct(c.self, "2026-11-09", fullDay);
    await expect(c.correct(c.self, "2026-11-10", fullDay)).rejects.toThrow("在籍期間外");
  });

  it("treats a termination ahead as employment until its date", async () => {
    const c = await fixture();
    const today = async (status?: string) =>
      (await listEmployees(db, { organizationId: c.organization.id, status })).length;
    await c.setStatus("terminated", "2026-11-20");
    await c.work("2026-11-20");
    expect([await today(), await today("active"), await today("terminated")]).toEqual([1, 1, 0]);

    at("2026-11-21T09:00");
    await expect(c.punch("clock_in")).rejects.toThrow("退職日後");
    expect(await getAttendanceState(db, c.self)).toMatchObject({
      actions: [],
      stateLabel: "在籍期間外",
    });
    expect([await today(), await today("active"), await today("terminated")]).toEqual([0, 0, 1]);
  });

  it("takes a termination back, corrects its date, and refuses gaps before it", async () => {
    const c = await fixture();
    at("2026-11-24T10:00");
    await c.setStatus("terminated", "2026-11-20");
    await expect(c.setStatus("terminated", "2026-11-20")).rejects.toThrow("変わっていません");
    await expect(c.setStatus("terminated", "2026-03-31")).rejects.toThrow("2026年4月1日");
    await c.setStatus("terminated", "2026-11-18");
    expect((await c.month()).has("2026-11-19")).toBe(false);
    await expect(c.setStatus("active", "2026-11-17")).rejects.toThrow("2026年11月18日");
    await expect(c.setStatus("active", "2026-11-18")).resolves.toMatchObject({
      leftOn: null,
      status: "active",
    });
    expect((await c.month()).has("2026-11-19")).toBe(true);
    // The next termination may be earlier than the one that was taken back.
    await c.setStatus("terminated", "2026-11-16");
    expect((await c.month()).has("2026-11-17")).toBe(false);
    await c.setStatus("active", "2026-11-16");
    await expect(c.setStatus("scheduled", "2026-12-01")).rejects.toThrow("変更はできません");
  });

  it("reviews overtime by the day it is for, and can always reject it", async () => {
    const c = await fixture();
    const policy = {
      ...c.activation,
      allowedDeviationMinutes: 0,
      blockCloseOnUnresolvedDifference: false,
      minuteIncrement: 15,
      organizationId: c.organization.id,
      requirePriorApproval: false,
      status: "active" as const,
    };
    await db.insert(overtimeRequestPolicies).values({ ...policy, effectiveFrom: "2026-01-01" });
    const request = (workDate: string) =>
      createOvertimeWorkRequest(db, c.self, {
        endTime: "20:00",
        plannedBreakMinutes: 0,
        reason: "引継ぎ",
        startTime: "18:00",
        workDate,
      });
    await request("2026-11-19");
    at("2026-11-24T10:00");
    await c.setStatus("terminated", "2026-11-20");
    await c.review("approve");

    await c.setStatus("terminated", "2026-11-30");
    await request("2026-11-26");
    await c.setStatus("terminated", "2026-11-20");
    await expect(c.review("approve")).rejects.toThrow("在籍期間外");
    await c.review("reject");

    await c.setStatus("terminated", "2026-11-30");
    await request("2026-11-27");
    await db.insert(overtimeRequestPolicies).values({ ...policy, effectiveFrom: "2026-11-25" });
    await expect(c.review("approve")).rejects.toThrow("ポリシーが変更");
    await c.review("reject");
    expect(
      (await inspectAttendanceMonth(db, c.organization.id, "2026-11")).blockers
        .pendingOvertimeRequests,
    ).toBe(0);
  });

  it("starts today although yesterday was never finished", async () => {
    const c = await fixture();
    at("2026-11-09T09:00");
    await c.punch("clock_in");
    at("2026-11-10T08:55");
    expect(await getAttendanceState(db, c.self)).toMatchObject({
      actions: ["clock_in"],
      previous: {
        actions: ["break_start", "clock_out"],
        overnight: false,
        workDate: "2026-11-09",
      },
      stateLabel: "未出勤",
      workDate: "2026-11-10",
    });
    const state = await c.punch("clock_in", "2026-11-10");
    expect(state).toMatchObject({ recordedWorkDate: "2026-11-10", stateLabel: "勤務中" });
    expect(state.previous).toBeUndefined();
    await expect(c.punch("clock_out", "2026-11-09")).rejects.toThrow(
      "この勤務日には打刻できません",
    );
    at("2026-11-10T18:00");
    await expect(c.punch("clock_out")).resolves.toMatchObject({ recordedWorkDate: "2026-11-10" });

    const month = await c.month();
    expect(month.get("2026-11-09")).toMatchObject({ operationalStatus: "open_punch" });
    expect(month.get("2026-11-10")).toMatchObject({ workedMinutes: 545 });
    await c.correct(c.self, "2026-11-09", fullDay);
    await c.review("approve");
    expect((await c.month()).get("2026-11-09")).toMatchObject({ workedMinutes: 540 });
  });

  it("finishes a night shift on the day it began, up to 24 hours", async () => {
    const c = await fixture({ schedule: ["22:00", "06:00"] });
    // The next day is a full-day leave; that must not stop the shift from ending.
    const type = await createLeaveType(db, c.owner, {
      code: "SP",
      consumesBalance: false,
      effectiveFrom: "2026-01-01",
      name: "特別休暇",
      paid: true,
      requestable: true,
    });
    await createLeaveRequest(db, c.self, {
      from: "2026-12-01",
      leaveTypeId: type.id,
      reason: "私用",
      to: "2026-12-01",
      unit: "full_day",
    });
    await c.review("approve");
    at("2026-11-30T22:00");
    await c.punch("clock_in");
    at("2026-12-01T06:00");
    expect((await getAttendanceState(db, c.self)).previous).toMatchObject({ overnight: true });
    await expect(c.punch("clock_in")).rejects.toThrow("全日休暇");
    // A caller that does not name the day continues the unfinished shift, as before.
    await expect(c.punch("clock_out")).resolves.toMatchObject({ recordedWorkDate: "2026-11-30" });
    expect((await c.month()).get("2026-11-30")).toMatchObject({ workedMinutes: 480 });

    at("2026-12-02T09:00");
    await c.punch("clock_in");
    at("2026-12-03T09:01");
    expect((await getAttendanceState(db, c.self)).previous).toMatchObject({ actions: [] });
    await expect(c.punch("clock_out", "2026-12-02")).rejects.toThrow("24時間");
    at("2026-12-03T09:00");
    await expect(c.punch("clock_out", "2026-12-02")).resolves.toMatchObject({
      recordedWorkDate: "2026-12-02",
    });
  });

  /** A correction whose times name their own date, as in a night shift. */
  const correctShift = (
    c: Awaited<ReturnType<typeof fixture>>,
    workDate: string,
    times: [string, string][],
    actor = c.self,
  ) =>
    createAttendanceCorrection(db, actor, {
      ...(actor === c.self ? {} : { employeeId: c.employee.id, proxyReason: "本人の依頼" }),
      entries: times.map(([type, local]) => ({ occurredAt: instant(local), type })),
      reason: "日をまたぐ勤務",
      workDate,
    });

  it("corrects a forgotten 退勤 after midnight, on the month the shift began", async () => {
    const c = await fixture({ schedule: ["22:00", "06:00"] });
    at("2026-11-30T22:00");
    await c.punch("clock_in");
    at("2026-12-02T09:00");
    await correctShift(c, "2026-11-30", [
      ["clock_in", "2026-11-30T22:00"],
      ["break_start", "2026-12-01T01:00"],
      ["break_end", "2026-12-01T02:00"],
      ["clock_out", "2026-12-01T06:00"],
    ]);
    await c.review("approve");
    expect((await c.month()).get("2026-11-30")).toMatchObject({
      breakMinutes: 60,
      operationalStatus: "worked",
      workedMinutes: 420,
    });
    expect((await c.month("2026-12")).get("2026-12-01")).toMatchObject({
      operationalStatus: "unresolved",
    });
  });

  it("limits a corrected shift to 24 hours from a first punch on the work date", async () => {
    const c = await fixture();
    at("2026-11-20T09:00");
    const tooLong: [string, string][] = [
      ["clock_in", "2026-11-10T09:00"],
      ["clock_out", "2026-11-11T09:01"],
    ];
    await expect(correctShift(c, "2026-11-10", tooLong)).rejects.toThrow("24時間以内");
    await expect(correctShift(c, "2026-11-10", tooLong, c.hr)).rejects.toThrow("24時間以内");
    for (const workDate of ["2026-11-09", "2026-11-11"])
      await expect(
        correctShift(c, workDate, [
          ["clock_in", "2026-11-10T09:00"],
          ["clock_out", "2026-11-10T18:00"],
        ]),
      ).rejects.toThrow("最初の打刻は対象勤務日");
    await correctShift(c, "2026-11-10", [
      ["clock_in", "2026-11-10T09:00"],
      ["clock_out", "2026-11-11T09:00"],
    ]);
    await c.review("approve");
    expect((await c.month()).get("2026-11-10")).toMatchObject({ workedMinutes: 1440 });
  });

  it("refuses a correction that overlaps the punches of the day before or after", async () => {
    const c = await fixture();
    await c.work("2026-11-11");
    at("2026-11-12T22:00");
    const overnight = (end: string): [string, string][] => [
      ["clock_in", "2026-11-10T22:00"],
      ["clock_out", `2026-11-11T${end}`],
    ];
    await expect(correctShift(c, "2026-11-10", overnight("10:00"))).rejects.toThrow(
      "2026年11月11日(水)の出勤（9:00）と勤務時間が重なっています",
    );
    // Ending as the next shift begins is not an overlap.
    await correctShift(c, "2026-11-10", overnight("09:00"));
    await c.review("approve");
    await expect(
      correctShift(c, "2026-11-11", [
        ["clock_in", "2026-11-11T08:30"],
        ["clock_out", "2026-11-11T18:00"],
      ]),
    ).rejects.toThrow("2026年11月10日(火)の退勤（翌9:00）と勤務時間が重なっています");
  });

  it("keeps a correction pending when the next day was punched during the review", async () => {
    const c = await fixture();
    at("2026-11-10T22:00");
    await c.punch("clock_in");
    at("2026-11-11T08:00");
    await correctShift(c, "2026-11-10", [
      ["clock_in", "2026-11-10T22:00"],
      ["clock_out", "2026-11-11T10:00"],
    ]);
    at("2026-11-11T09:00");
    await c.punch("clock_in", "2026-11-11");
    await expect(c.review("approve")).rejects.toMatchObject({
      message: expect.stringContaining("重なっています"),
      name: "AttendanceCorrectionConflictError",
    });
    await expect(
      db.select().from(approvalCases).where(eq(approvalCases.status, "pending")),
    ).resolves.toHaveLength(1);
  });

  it("lets an administrator correct only the 退勤 and keep the recorded break", async () => {
    const c = await fixture();
    for (const [time, type] of [
      ["09:00", "clock_in"],
      ["12:00", "break_start"],
      ["13:00", "break_end"],
      ["18:00", "clock_out"],
    ]) {
      at(`2026-11-10T${time}`);
      await c.punch(type);
    }
    const read = async (actor: SessionActor, employeeId = c.employee.id) => {
      const session = await createSession(db, actor.userId);
      return punchesGet(
        new Request(
          `http://localhost/api/attendance/corrections/punches?employeeId=${employeeId}&workDate=2026-11-10`,
          { headers: { cookie: `${SESSION_COOKIE_NAME}=${session.token}` } },
        ),
      );
    };
    expect((await read(c.self)).status).toBe(403);
    expect((await read(c.hr, "00000000-0000-4000-8000-000000000000")).status).toBe(403);
    const [otherOrganization] = await db
      .insert(organizations)
      .values({ name: "別会社", timezone: "Asia/Tokyo" })
      .returning();
    const [outsider] = await db
      .insert(users)
      .values(
        (["hr_admin", "approver"] as const).map((role) => ({
          displayName: role,
          email: `outside-${role}@example.com`,
          organizationId: role === "approver" ? c.organization.id : otherOrganization.id,
          role,
          status: "active" as const,
        })),
      )
      .returning();
    expect((await read({ ...c.hr, userId: outsider.id })).status).toBe(403);

    const response = await read(c.hr);
    expect(response.status).toBe(200);
    const { punches } = (await response.json()) as {
      punches: Array<{ id: string; occurredAt: string; type: string }>;
    };
    expect(punches.map((punch) => punch.type)).toEqual([
      "clock_in",
      "break_start",
      "break_end",
      "clock_out",
    ]);
    await createAttendanceCorrection(db, c.hr, {
      employeeId: c.employee.id,
      entries: punches.map((punch) => ({
        occurredAt: punch.type === "clock_out" ? instant("2026-11-10T19:00") : punch.occurredAt,
        originalEventId: punch.id,
        type: punch.type,
      })),
      proxyReason: "本人の依頼",
      reason: "退勤を直す",
      workDate: "2026-11-10",
    });
    await c.review("approve");
    expect((await c.month()).get("2026-11-10")).toMatchObject({
      breakMinutes: 60,
      workedMinutes: 540,
    });
  });

  it("lets an administrator request overtime for an employee", async () => {
    const c = await fixture();
    await db.insert(overtimeRequestPolicies).values({
      ...c.activation,
      effectiveFrom: "2026-01-01",
      minuteIncrement: 15,
      organizationId: c.organization.id,
      requirePriorApproval: false,
      status: "active",
    });
    await createOvertimeWorkRequest(db, c.hr, {
      employeeId: c.employee.id,
      endTime: "19:00",
      kind: "overtime",
      plannedBreakMinutes: 0,
      proxyReason: "本人の依頼",
      reason: "棚卸し",
      startTime: "18:00",
      workDate: "2026-11-10",
    });
    await c.review("approve");
    await expect(
      db.select().from(approvalCases).where(eq(approvalCases.status, "approved")),
    ).resolves.toMatchObject([{ requestType: "overtime", submittedOnBehalf: true }]);
  });
});
