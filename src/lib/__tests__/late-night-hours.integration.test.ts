import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { GET as exportGet } from "@/app/api/exports/[kind]/route";
import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { getMonthlyAttendance, listManagedAttendance, punchAttendance } from "@/lib/attendance";
import {
  closeAttendanceMonth,
  getAttendanceMonthStatus,
  inspectAttendanceMonth,
  reopenAttendanceMonth,
} from "@/lib/attendance-closing";
import {
  createAttendanceCorrection,
  reviewAttendanceCorrection,
} from "@/lib/attendance-corrections";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import type { SessionActor } from "@/lib/authorization";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import {
  attendanceEvents,
  attendanceMonthDaySnapshots,
  attendanceMonthRevisions,
  auditLogs,
  employees,
  leaveRequestDays,
  leaveRequests,
  leaveTypes,
  organizations,
  users,
  workCalendarDateExceptions,
  workCalendarPatterns,
  workRules,
} from "@/lib/db/schema";
import { savePayrollEmployeeMapping } from "@/lib/payroll-employee-mappings";
import { DEFAULT_PAYROLL_EXPORT_PROFILE_CONFIG } from "@/lib/payroll-export-profile";
import {
  createPayrollExportProfile,
  publishPayrollExportProfile,
} from "@/lib/payroll-export-profiles";
import {
  generatePayrollExportRun,
  inspectPayrollExport,
  redownloadPayrollExportRun,
} from "@/lib/payroll-export-runs";
import type { PayrollExportColumn, PayrollExportProfileConfig } from "@/lib/payroll-export-types";
import { managementDashboard } from "@/lib/reporting";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

const tokyo = (local: string) => new Date(`2026-${local.replace(" ", "T")}:00+09:00`);

function minutesColumn(
  field: string,
  patch: Partial<PayrollExportColumn> = {},
): PayrollExportColumn {
  return {
    id: field,
    header: field,
    source: { kind: "field", field },
    transform: { kind: "minutes" },
    required: true,
    formulaPolicy: "reject",
    ...patch,
  };
}

describeDatabase("late-night hours", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );

  beforeEach(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await closeDatabase();
  });

  afterEach(async () => {
    await expectAuditLogsFullyDescribed(client.db);
  });

  afterAll(async () => {
    await closeDatabase();
    await client.close();
  });

  /** Two employees in an organization whose calendar has no regular workdays. */
  async function fixture() {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name: "深夜時間組織", timezone: "Asia/Tokyo" })
      .returning();
    const accounts = await client.db
      .insert(users)
      .values(
        (["owner", "employee", "employee"] as const).map((role, index) => ({
          displayName: ["管理者", "夜勤 花子", "休暇 太郎"][index],
          email: `late-night-${index}@example.com`,
          organizationId: organization.id,
          role,
          status: "active" as const,
        })),
      )
      .returning();
    const [worker, absentee] = await client.db
      .insert(employees)
      .values(
        [1, 2].map((index) => ({
          displayName: accounts[index].displayName,
          employeeNumber: `LN-00${index}`,
          familyName: accounts[index].displayName.split(" ")[0],
          givenName: accounts[index].displayName.split(" ")[1],
          joinedOn: "2026-01-01",
          organizationId: organization.id,
          status: "active" as const,
          userId: accounts[index].id,
        })),
      )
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
      activatedByUserId: accounts[0].id,
      effectiveFrom: "2026-01-01",
      fridayWorkday: false,
      mondayWorkday: false,
      organizationId: organization.id,
      saturdayWorkday: false,
      status: "active",
      sundayWorkday: false,
      thursdayWorkday: false,
      tuesdayWorkday: false,
      wednesdayWorkday: false,
    });
    const actors = accounts.map((account): SessionActor => ({
      displayName: account.displayName,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      organizationId: organization.id,
      role: account.role,
      userId: account.id,
    }));
    return { absentee, organization, owner: actors[0], worker, workerActor: actors[1] };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  /** Punches 出勤, pairs of 休憩, then 退勤 at the given Tokyo times. */
  async function work(data: Fixture, times: string[], finished = true) {
    for (const [index, time] of times.entries()) {
      const type =
        index === 0
          ? "clock_in"
          : finished && index === times.length - 1
            ? "clock_out"
            : index % 2
              ? "break_start"
              : "break_end";
      await punchAttendance(client.db, data.workerActor, { occurredAt: tokyo(time), type });
    }
  }

  async function takeLeave(
    data: Fixture,
    employee: typeof employees.$inferSelect,
    days: Array<[string, number]>,
  ) {
    const [type] = await client.db
      .insert(leaveTypes)
      .values({
        code: `SPECIAL-${employee.employeeNumber}`,
        consumesBalance: false,
        effectiveFrom: "2026-01-01",
        name: "特別休暇",
        organizationId: data.organization.id,
        paid: true,
      })
      .returning();
    for (const [workDate, units] of days) {
      await client.db.insert(workCalendarDateExceptions).values({
        calendarDate: workDate,
        dayKind: "workday",
        employeeId: employee.id,
        name: "個別勤務日",
        organizationId: data.organization.id,
        reason: "深夜時間テスト",
      });
      const [request] = await client.db
        .insert(leaveRequests)
        .values({
          consumesBalance: false,
          employeeId: employee.id,
          leaveTypeCode: type.code,
          leaveTypeId: type.id,
          leaveTypeName: type.name,
          organizationId: data.organization.id,
          paid: true,
          reason: "承認済み休暇",
          requestedByUserId: data.owner.userId,
          reviewedAt: new Date(),
          reviewerUserId: data.owner.userId,
          status: "approved",
        })
        .returning();
      await client.db.insert(leaveRequestDays).values({
        calendarSource: "employee_exception",
        requestId: request.id,
        scheduledMinutes: units * 240,
        units,
        workDate,
      });
    }
  }

  async function lateNightByDate(data: Fixture, month: string) {
    const days = await listManagedAttendance(client.db, {
      employeeId: data.worker.id,
      month,
      organizationId: data.organization.id,
    });
    return new Map(days.map((day) => [day.workDate, day.lateNightMinutes]));
  }

  async function attendanceCsv(data: Fixture, month: string) {
    const session = await createSession(client.db, data.owner.userId);
    const response = await exportGet(
      new Request(`http://kinmu.test/api/exports/attendance?month=${month}`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
      }),
      { params: Promise.resolve({ kind: "attendance" }) },
    );
    expect(response.status).toBe(200);
    return (await response.text())
      .replace("\uFEFF", "")
      .trimEnd()
      .split("\r\n")
      .map((line) => line.split(","));
  }

  /** Makes a closed month look as v0.12 left it, before late-night hours were recorded. */
  async function forgetLateNight() {
    await client.db.update(attendanceMonthRevisions).set({ lateNightMinutes: null });
    await client.db.update(attendanceMonthDaySnapshots).set({ lateNightMinutes: null });
  }

  it("counts finished shifts on the day they started, from the punches in effect", async () => {
    const data = await fixture();
    await work(data, ["07-01 09:00", "07-01 12:00", "07-01 13:00", "07-01 21:00"]);
    await work(data, ["07-02 22:00", "07-03 02:00", "07-03 03:00", "07-03 07:00"]);
    await work(data, ["07-31 22:00", "08-01 06:00"]);
    await work(data, ["08-02 20:00", "08-02 23:00"], false);

    const july = await lateNightByDate(data, "2026-07");
    expect(july.get("2026-07-01")).toBe(0);
    expect(july.get("2026-07-02")).toBe(360);
    expect(july.get("2026-07-03")).toBeNull();
    expect(july.get("2026-07-31")).toBe(420);
    const august = await lateNightByDate(data, "2026-08");
    expect(august.get("2026-08-01")).toBeNull();
    expect(august.get("2026-08-02")).toBeNull();
    expect(await managementDashboard(client.db, data.organization.id, "2026-08")).toMatchObject({
      lateNightMinutes: 0,
    });

    const punches = await client.db
      .select()
      .from(attendanceEvents)
      .where(
        and(
          eq(attendanceEvents.employeeId, data.worker.id),
          sql`${attendanceEvents.occurredAt} < ${tokyo("07-02 00:00").toISOString()}`,
        ),
      )
      .orderBy(attendanceEvents.occurredAt);
    const correction = await createAttendanceCorrection(client.db, data.workerActor, {
      entries: punches.map((punch) => ({
        occurredAt: (punch.type === "clock_out"
          ? tokyo("07-01 23:00")
          : punch.occurredAt
        ).toISOString(),
        originalEventId: punch.id,
        type: punch.type,
      })),
      reason: "退勤は23時でした",
      workDate: "2026-07-01",
    });
    expect((await lateNightByDate(data, "2026-07")).get("2026-07-01")).toBe(0);
    await reviewAttendanceCorrection(client.db, data.owner, correction.request.id, {
      decision: "approve",
    });
    expect((await lateNightByDate(data, "2026-07")).get("2026-07-01")).toBe(60);
    expect(await getMonthlyAttendance(client.db, data.workerActor, "2026-07")).toMatchObject({
      totals: { lateNightMinutes: 840 },
    });
    expect(await managementDashboard(client.db, data.organization.id, "2026-07")).toMatchObject({
      lateNightMinutes: 840,
    });
  });

  it("fixes the total on closing and never fills in a revision that lacks it", async () => {
    const data = await fixture();
    await work(data, ["06-30 22:00", "07-01 06:00"]);
    const [header, ...openRows] = await attendanceCsv(data, "2026-06");
    expect(header.slice(-2)).toEqual(["注意事項", "深夜分"]);
    expect(header.slice(0, 7)).toEqual([
      "勤務日",
      "従業員番号",
      "表示名",
      "状態",
      "実労働分",
      "所定分",
      "残業分",
    ]);
    const lateNightCell = (rows: string[][]) =>
      rows.find((row) => row[0] === "2026-06-30" && row[1] === "LN-001")?.at(-1);
    expect(lateNightCell(openRows)).toBe("420");

    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-06" });
    expect(
      await getAttendanceMonthStatus(client.db, data.organization.id, "2026-06"),
    ).toMatchObject({ lateNightMinutes: 420 });
    expect((await lateNightByDate(data, "2026-06")).get("2026-06-30")).toBe(420);
    expect(lateNightCell(await attendanceCsv(data, "2026-06"))).toBe("420");
    const [closed] = await client.db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(eq(auditLogs.action, "attendance_month_closed"));
    expect(closed.metadata).toMatchObject({ lateNightMinutes: 420 });

    await forgetLateNight();
    expect(await getMonthlyAttendance(client.db, data.workerActor, "2026-06")).toMatchObject({
      closure: { lateNightMinutes: null, status: "closed" },
      totals: { lateNightMinutes: null, workedMinutes: 480 },
    });
    expect((await lateNightByDate(data, "2026-06")).get("2026-06-30")).toBeNull();
    expect(lateNightCell(await attendanceCsv(data, "2026-06"))).toBe("");

    await reopenAttendanceMonth(client.db, data.owner, {
      expectedVersion: 1,
      month: "2026-06",
      reason: "深夜時間を記録するため",
    });
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 2, month: "2026-06" });
    expect(
      await client.db
        .select({
          lateNightMinutes: attendanceMonthRevisions.lateNightMinutes,
          revision: attendanceMonthRevisions.revision,
        })
        .from(attendanceMonthRevisions)
        .orderBy(attendanceMonthRevisions.revision),
    ).toEqual([
      { lateNightMinutes: null, revision: 1 },
      { lateNightMinutes: 420, revision: 2 },
    ]);
  });

  it("records 0 for a month without late-night work", async () => {
    const data = await fixture();
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-06" });
    expect(await getMonthlyAttendance(client.db, data.workerActor, "2026-06")).toMatchObject({
      closure: { lateNightMinutes: 0 },
      totals: { lateNightMinutes: 0 },
    });
    await expect(
      client.db.update(attendanceMonthRevisions).set({ lateNightMinutes: -1 }),
    ).rejects.toThrow();
    await expect(
      client.db.update(attendanceMonthDaySnapshots).set({ lateNightMinutes: -1 }),
    ).rejects.toThrow();
  });

  it("counts half-day leave as 0.5 days everywhere", async () => {
    const data = await fixture();
    await takeLeave(data, data.worker, [
      ["2026-06-01", 2],
      ["2026-06-02", 2],
      ["2026-06-03", 1],
    ]);
    await work(data, ["06-03 09:00", "06-03 13:00"]);

    const inspection = await inspectAttendanceMonth(client.db, data.organization.id, "2026-06");
    expect(inspection).toMatchObject({ canClose: true, summary: { leaveDays: 2.5 } });
    expect(await managementDashboard(client.db, data.organization.id, "2026-06")).toMatchObject({
      leaveDays: 2.5,
    });
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-06" });
    const [closed] = await client.db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(eq(auditLogs.action, "attendance_month_closed"));
    const [units] = await client.db
      .select({ value: sql<number>`sum(${attendanceMonthDaySnapshots.leaveUnits})::int` })
      .from(attendanceMonthDaySnapshots);
    expect(closed.metadata).toMatchObject({ leaveDays: units.value / 2 });
  });

  it("exports payroll for a month that includes an employee without any work", async () => {
    const data = await fixture();
    await work(data, ["06-01 22:00", "06-02 02:00", "06-02 03:00", "06-02 06:30"]);
    await takeLeave(data, data.absentee, [["2026-06-01", 2]]);
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-06" });

    async function publish(name: string, columns: PayrollExportColumn[]) {
      const config: PayrollExportProfileConfig = {
        ...DEFAULT_PAYROLL_EXPORT_PROFILE_CONFIG,
        columns,
      };
      const profile = await createPayrollExportProfile(client.db, data.owner, { config, name });
      const { publishedVersion } = await publishPayrollExportProfile(client.db, data.owner, {
        expectedVersion: profile.version,
        profileId: profile.id,
      });
      const mappingVersions: Record<string, number> = {};
      for (const employee of [data.worker, data.absentee]) {
        const mapping = await savePayrollEmployeeMapping(client.db, data.owner, {
          employeeId: employee.id,
          expectedVersion: 0,
          externalEmployeeCode: employee.employeeNumber,
          profileId: profile.id,
        });
        mappingVersions[employee.id] = mapping!.version;
      }
      return { mappingVersions, profileVersionId: publishedVersion.id };
    }
    const inspect = (profileVersionId: string) =>
      inspectPayrollExport(client.db, data.owner, { month: "2026-06", profileVersionId });

    const standard = await publish("標準の列", [...DEFAULT_PAYROLL_EXPORT_PROFILE_CONFIG.columns]);
    expect(await inspect(standard.profileVersionId)).toMatchObject({
      summary: { errorCount: 0 },
      totalRows: 2,
    });

    const code = minutesColumn("external_employee_code", { transform: { kind: "text" } });
    const extended = await publish("深夜と休日勤務", [
      code,
      minutesColumn("worked_minutes"),
      minutesColumn("late_night_minutes", {
        transform: { kind: "decimal_hours", decimalPlaces: 2, rounding: "half_up" },
      }),
      minutesColumn("holiday_work_minutes", { required: false }),
      minutesColumn("overtime_minutes", { required: false, transform: { kind: "text" } }),
    ]);
    const run = await generatePayrollExportRun(client.db, data.owner, {
      confirmedWarningCodes: [],
      expectedMappingVersions: extended.mappingVersions,
      expectedRevision: 1,
      month: "2026-06",
      profileVersionId: extended.profileVersionId,
    });
    const [, workerRow, absenteeRow] = run.bytes.toString("utf8").trimEnd().split("\r\n");
    // 22:00–5:00 without the 1-hour break; the day off makes the whole shift overtime.
    expect(workerRow).toMatch(/^LN-001,450,6\.00,\d*,450$/);
    // Totals are 0, while a text column stays blank as it was before the fix.
    expect(absenteeRow).toMatch(/^LN-002,0,0\.00,0?,$/);

    await forgetLateNight();
    const inspection = await inspect(extended.profileVersionId);
    expect(inspection.issues.map((issue) => [issue.code, issue.columnId])).toEqual([
      ["unavailable_required", "late_night_minutes"],
      ["unavailable_required", "late_night_minutes"],
    ]);
    const optional = await publish("深夜は任意", [
      code,
      minutesColumn("late_night_minutes", { required: false }),
    ]);
    const blank = await generatePayrollExportRun(client.db, data.owner, {
      confirmedWarningCodes: [],
      expectedMappingVersions: optional.mappingVersions,
      expectedRevision: 1,
      month: "2026-06",
      profileVersionId: optional.profileVersionId,
    });
    expect(blank.bytes.toString("utf8")).toContain("\r\nLN-001,\r\nLN-002,\r\n");
    const again = await redownloadPayrollExportRun(client.db, data.owner, blank.run.id);
    expect(again.bytes.equals(blank.bytes)).toBe(true);
  });
});
