import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { punchAttendance } from "@/lib/attendance";
import { closeAttendanceMonth, reopenAttendanceMonth } from "@/lib/attendance-closing";
import {
  createAttendanceCorrection,
  reviewAttendanceCorrection,
} from "@/lib/attendance-corrections";
import {
  attendanceSheetChoices,
  listAttendanceSheets,
  selectAttendanceSheets,
  type AttendanceSheet,
} from "@/lib/attendance-sheets";
import type { SessionActor } from "@/lib/authorization";
import { createDatabaseClient } from "@/lib/db/client";
import {
  absenceRecords,
  attendanceDays,
  attendanceEvents,
  attendanceMonthDaySnapshots,
  attendanceMonthRevisions,
  departments,
  employeeDepartments,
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
import { formatTime } from "@/lib/date-format";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

const tokyo = (local: string) => new Date(`2026-${local.replace(" ", "T")}:00+09:00`);

describeDatabase("attendance sheets", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );

  beforeEach(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
  });

  afterEach(async () => {
    await expectAuditLogsFullyDescribed(client.db);
  });

  afterAll(async () => {
    await client.close();
  });

  /** `workdays` makes Monday to Friday workdays; otherwise every day is off. */
  async function fixture({ name = "出勤簿組織", workdays = true } = {}) {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name, timezone: "Asia/Tokyo" })
      .returning();
    const [ownerUser] = await client.db
      .insert(users)
      .values({
        displayName: "管理 花子",
        email: `owner@${organization.id}.example.com`,
        organizationId: organization.id,
        role: "owner",
        status: "active",
      })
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
      activatedByUserId: ownerUser.id,
      effectiveFrom: "2026-01-01",
      fridayWorkday: workdays,
      mondayWorkday: workdays,
      organizationId: organization.id,
      saturdayWorkday: false,
      status: "active",
      sundayWorkday: false,
      thursdayWorkday: workdays,
      tuesdayWorkday: workdays,
      wednesdayWorkday: workdays,
    });
    const [production, sales] = await client.db
      .insert(departments)
      .values([
        { code: "P", name: "製造部", organizationId: organization.id },
        { code: "S", name: "営業部", organizationId: organization.id },
      ])
      .returning();
    const actorOf = (account: typeof users.$inferSelect): SessionActor => ({
      displayName: account.displayName,
      expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      organizationId: organization.id,
      role: account.role,
      userId: account.id,
    });
    return { actorOf, organization, owner: actorOf(ownerUser), production, sales };
  }

  type Fixture = Awaited<ReturnType<typeof fixture>>;

  async function hire(
    data: Fixture,
    employeeNumber: string,
    displayName: string,
    departmentId: string,
    joinedOn = "2026-01-01",
  ) {
    const [account] = await client.db
      .insert(users)
      .values({
        displayName,
        email: `${employeeNumber}@${data.organization.id}.example.com`,
        organizationId: data.organization.id,
        role: "employee",
        status: "active",
      })
      .returning();
    const [employee] = await client.db
      .insert(employees)
      .values({
        displayName,
        employeeNumber,
        familyName: displayName.split(" ")[0],
        givenName: displayName.split(" ")[1],
        joinedOn,
        organizationId: data.organization.id,
        status: "active",
        userId: account.id,
      })
      .returning();
    await client.db
      .insert(employeeDepartments)
      .values({ departmentId, employeeId: employee.id, startedOn: joinedOn });
    return { actor: data.actorOf(account), employee };
  }

  type Person = Awaited<ReturnType<typeof hire>>;

  /** Punches 出勤, pairs of 休憩, then 退勤 at the given Tokyo times. */
  async function work(person: Person, ...times: string[]) {
    for (const [index, time] of times.entries()) {
      const last = index === times.length - 1;
      const type =
        index === 0 ? "clock_in" : last ? "clock_out" : index % 2 ? "break_start" : "break_end";
      await punchAttendance(client.db, person.actor, { occurredAt: tokyo(time), type });
    }
  }

  async function correct(
    data: Fixture,
    person: Person,
    workDate: string,
    clockOutAt: string | null,
  ) {
    const punches = await client.db
      .select({
        id: attendanceEvents.id,
        occurredAt: attendanceEvents.occurredAt,
        type: attendanceEvents.type,
      })
      .from(attendanceEvents)
      .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
      .where(
        and(
          eq(attendanceEvents.employeeId, person.employee.id),
          eq(attendanceDays.workDate, workDate),
          isNull(attendanceEvents.supersededByCorrectionRequestId),
        ),
      )
      .orderBy(attendanceEvents.occurredAt);
    const correction = await createAttendanceCorrection(client.db, person.actor, {
      entries: clockOutAt
        ? punches.map((punch) => ({
            occurredAt: (punch.type === "clock_out"
              ? tokyo(clockOutAt)
              : punch.occurredAt
            ).toISOString(),
            originalEventId: punch.id,
            type: punch.type,
          }))
        : [],
      reason: "打刻の誤り",
      workDate,
    });
    await reviewAttendanceCorrection(client.db, data.owner, correction.request.id, {
      decision: "approve",
    });
  }

  async function takeLeave(data: Fixture, person: Person, days: Array<[string, number]>) {
    const [type] = await client.db
      .insert(leaveTypes)
      .values({
        code: `PAID-${person.employee.employeeNumber}`,
        consumesBalance: false,
        effectiveFrom: "2026-01-01",
        name: "年次有給休暇",
        organizationId: data.organization.id,
        paid: true,
      })
      .returning();
    for (const [workDate, units] of days) {
      const [request] = await client.db
        .insert(leaveRequests)
        .values({
          consumesBalance: false,
          employeeId: person.employee.id,
          leaveTypeCode: type.code,
          leaveTypeId: type.id,
          leaveTypeName: type.name,
          organizationId: data.organization.id,
          paid: true,
          reason: "私用",
          requestedByUserId: person.actor.userId,
          reviewedAt: new Date(),
          reviewerUserId: data.owner.userId,
          status: "approved",
        })
        .returning();
      await client.db.insert(leaveRequestDays).values({
        calendarSource: "weekly_pattern",
        requestId: request.id,
        scheduledMinutes: units * 240,
        units,
        workDate,
      });
    }
  }

  const sheets = (data: Fixture, month = "2026-09") =>
    listAttendanceSheets(client.db, data.owner, month);

  function dayOf(sheet: AttendanceSheet, day: number) {
    const { clockInAt, clockOutAt, workDate, ...rest } = sheet.days[day - 1];
    expect(Number(workDate.slice(8))).toBe(day);
    const time = (value: Date | null) => (value ? formatTime(value, "Asia/Tokyo", workDate) : null);
    return { ...rest, in: time(clockInAt), out: time(clockOutAt) };
  }

  const blank = {
    breakMinutes: null,
    in: null,
    lateNightMinutes: null,
    notes: [],
    out: null,
    overtimeMinutes: null,
    scheduledMinutes: null,
    status: null,
    workedMinutes: null,
  };

  it("lists every day of the month with its times, figures and notes", async () => {
    const data = await fixture();
    const worker = await hire(data, "E010", "佐藤 美咲", data.production.id);
    await work(worker, "09-01 09:00", "09-01 12:00", "09-01 13:00", "09-01 18:00");
    await work(worker, "09-02 09:00", "09-02 12:00", "09-02 13:00", "09-02 18:00");
    await work(worker, "09-04 13:00", "09-04 17:00");
    await work(worker, "09-06 09:30", "09-06 12:00", "09-06 12:30", "09-06 14:10");
    await work(worker, "09-10 09:00", "09-10 18:00");
    await work(worker, "09-17 22:00", "09-18 01:00", "09-18 02:00", "09-18 06:00");
    await punchAttendance(client.db, worker.actor, {
      occurredAt: tokyo("09-22 08:57"),
      type: "clock_in",
    });
    await correct(data, worker, "2026-09-02", "09-02 19:00");
    await correct(data, worker, "2026-09-10", null);
    await takeLeave(data, worker, [
      ["2026-09-03", 2],
      ["2026-09-04", 1],
    ]);
    await client.db.insert(absenceRecords).values({
      confirmedByUserId: data.owner.userId,
      employeeId: worker.employee.id,
      organizationId: data.organization.id,
      reason: "体調不良のため",
      workDate: "2026-09-07",
    });
    await client.db.insert(workCalendarDateExceptions).values({
      calendarDate: "2026-09-08",
      dayKind: "non_workday",
      name: "創立記念日",
      organizationId: data.organization.id,
      reason: "会社休日",
    });

    const month = await sheets(data);
    expect(month).toMatchObject({
      closing: null,
      month: "2026-09",
      organizationName: "出勤簿組織",
      timezone: "Asia/Tokyo",
    });
    expect(month.sheets).toHaveLength(1);
    const [sheet] = month.sheets;
    expect(sheet).toMatchObject({
      departmentName: "製造部",
      displayName: "佐藤 美咲",
      employeeNumber: "E010",
    });
    expect(sheet.days).toHaveLength(30);

    const fullDay = { breakMinutes: 60, lateNightMinutes: 0, scheduledMinutes: 480 };
    expect(dayOf(sheet, 1)).toEqual({
      ...fullDay,
      in: "9:00",
      notes: [],
      out: "18:00",
      overtimeMinutes: 0,
      status: "worked",
      workedMinutes: 480,
    });
    expect(dayOf(sheet, 2)).toEqual({
      ...fullDay,
      in: "9:00",
      notes: ["修正あり"],
      out: "19:00",
      overtimeMinutes: 60,
      status: "worked",
      workedMinutes: 540,
    });
    expect(dayOf(sheet, 3)).toEqual({
      ...blank,
      notes: ["年次有給休暇 1日"],
      scheduledMinutes: 480,
      status: "leave_full",
    });
    expect(dayOf(sheet, 4)).toMatchObject({
      in: "13:00",
      notes: ["年次有給休暇 0.5日"],
      out: "17:00",
      status: "leave_half_worked",
      workedMinutes: 240,
    });
    expect(dayOf(sheet, 5)).toEqual({ ...blank, status: "non_workday" });
    expect(dayOf(sheet, 6)).toEqual({
      breakMinutes: 30,
      in: "9:30",
      lateNightMinutes: 0,
      notes: ["休日出勤"],
      out: "14:10",
      overtimeMinutes: 250,
      scheduledMinutes: null,
      status: "worked",
      workedMinutes: 250,
    });
    // The reason of an absence stays out of a sheet that may leave the company.
    expect(dayOf(sheet, 7)).toEqual({ ...blank, scheduledMinutes: 480, status: "absence" });
    expect(JSON.stringify(month)).not.toContain("体調不良");
    expect(dayOf(sheet, 8)).toEqual({ ...blank, notes: ["創立記念日"], status: "non_workday" });
    expect(dayOf(sheet, 9)).toEqual({ ...blank, scheduledMinutes: 480, status: "unresolved" });
    // A correction that removes every punch is still a correction.
    expect(dayOf(sheet, 10)).toEqual({
      ...blank,
      notes: ["修正あり"],
      scheduledMinutes: 480,
      status: "unresolved",
    });
    expect(dayOf(sheet, 17)).toEqual({
      ...fullDay,
      in: "22:00",
      lateNightMinutes: 360,
      notes: [],
      out: "翌6:00",
      overtimeMinutes: 0,
      status: "worked",
      workedMinutes: 420,
    });
    expect(dayOf(sheet, 18)).toEqual({ ...blank, scheduledMinutes: 480, status: "unresolved" });
    expect(dayOf(sheet, 22)).toEqual({
      ...blank,
      in: "8:57",
      scheduledMinutes: 480,
      status: "open_punch",
    });

    expect(sheet.totals).toEqual({
      absenceDays: 1,
      breakMinutes: 210,
      lateNightMinutes: 360,
      leaveDays: 1.5,
      overtimeMinutes: 310,
      // 22 weekdays, one of them a company holiday.
      scheduledMinutes: 21 * 480,
      workedDays: 5,
      workedMinutes: 480 + 540 + 240 + 250 + 420,
    });
  });

  it("includes people who joined or left during the month, in the order of their numbers", async () => {
    const data = await fixture();
    const other = await fixture({ name: "別組織" });
    const outsider = await hire(other, "E001", "別組織 太郎", other.production.id);
    await hire(data, "E030", "高橋 翔", data.sales.id);
    const joined = await hire(data, "E020", "新人 一郎", data.sales.id, "2026-09-11");
    const left = await hire(data, "E010", "退職 二郎", data.production.id);
    await hire(data, "E005", "入社 前", data.production.id, "2026-10-01");
    await work(left, "09-01 09:00", "09-01 18:00");
    await client.db
      .update(employees)
      .set({ leftOn: "2026-09-18", status: "terminated" })
      .where(eq(employees.id, left.employee.id));

    const { sheets: all } = await sheets(data);
    expect(all.map((sheet) => sheet.employeeNumber)).toEqual(["E010", "E020", "E030"]);
    const statuses = (sheet: AttendanceSheet) => sheet.days.map((day) => day.status);
    expect(statuses(all[1]).slice(0, 10)).toEqual(Array(10).fill(null));
    expect(dayOf(all[1], 10)).toEqual(blank);
    expect(statuses(all[1])[10]).toBe("unresolved");
    expect(statuses(all[0])[17]).toBe("unresolved");
    expect(statuses(all[0]).slice(18)).toEqual(Array(12).fill(null));
    expect(all[0].totals.workedDays).toBe(1);

    const choices = attendanceSheetChoices(all);
    expect(choices.departments.map((department) => department.name).sort()).toEqual(
      ["営業部", "製造部"].sort(),
    );
    expect(choices.employees[1]).toEqual({ id: joined.employee.id, label: "E020 新人 一郎" });
    expect(
      selectAttendanceSheets(all, { departmentId: data.sales.id, employeeId: "" }).map(
        (sheet) => sheet.employeeNumber,
      ),
    ).toEqual(["E020", "E030"]);
    expect(selectAttendanceSheets(all, { employeeId: joined.employee.id })).toHaveLength(1);
    expect(selectAttendanceSheets(all, { employeeId: outsider.employee.id })).toEqual([]);
    expect(JSON.stringify(all)).not.toContain("別組織");

    expect((await sheets(data, "2025-12")).sheets).toEqual([]);
    await expect(listAttendanceSheets(client.db, joined.actor, "2026-09")).rejects.toThrow();
  });

  it("keeps a closed month as it was closed, with the times behind its figures", async () => {
    const data = await fixture({ workdays: false });
    const worker = await hire(data, "E010", "佐藤 美咲", data.production.id);
    await work(worker, "09-02 09:00", "09-02 12:00", "09-02 13:00", "09-02 18:00");
    await work(worker, "09-17 22:00", "09-18 01:00", "09-18 02:00", "09-18 06:00");
    const before = await sheets(data);
    expect(before.closing).toBeNull();

    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-09" });
    await client.db
      .update(employees)
      .set({ displayName: "鈴木 美咲" })
      .where(eq(employees.id, worker.employee.id));
    await client.db
      .update(employeeDepartments)
      .set({ departmentId: data.sales.id })
      .where(eq(employeeDepartments.employeeId, worker.employee.id));

    const closed = await sheets(data);
    expect(closed.closing).toMatchObject({
      closedBy: "管理 花子",
      lateNightRecorded: true,
      revision: 1,
    });
    expect(closed.closing?.closedAt).toBeInstanceOf(Date);
    // Name, department, figures, notes and times are all those of the closing.
    expect(closed.sheets).toEqual(before.sheets);

    await reopenAttendanceMonth(client.db, data.owner, {
      expectedVersion: 1,
      month: "2026-09",
      reason: "退勤の修正",
    });
    const reopened = await sheets(data);
    expect(reopened.closing).toBeNull();
    expect(reopened.sheets[0]).toMatchObject({
      departmentName: "営業部",
      displayName: "鈴木 美咲",
    });

    await correct(data, worker, "2026-09-02", "09-02 19:00");
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 2, month: "2026-09" });
    const reclosed = await sheets(data);
    expect(reclosed.closing).toMatchObject({ revision: 2 });
    expect(dayOf(reclosed.sheets[0], 2)).toMatchObject({
      notes: ["修正あり", "休日出勤"],
      out: "19:00",
      workedMinutes: 540,
    });
    expect(dayOf(reclosed.sheets[0], 17)).toMatchObject({ in: "22:00", out: "翌6:00" });
  });

  it("does not read a closing without late-night hours as zero", async () => {
    const data = await fixture({ workdays: false });
    const worker = await hire(data, "E010", "佐藤 美咲", data.production.id);
    await work(worker, "09-17 22:00", "09-18 06:00");
    await closeAttendanceMonth(client.db, data.owner, { expectedVersion: 0, month: "2026-09" });
    // As v0.12 and earlier left it.
    await client.db.update(attendanceMonthRevisions).set({ lateNightMinutes: null });
    await client.db.update(attendanceMonthDaySnapshots).set({ lateNightMinutes: null });

    const { closing, sheets: all } = await sheets(data);
    expect(closing?.lateNightRecorded).toBe(false);
    expect(all[0].totals.lateNightMinutes).toBeNull();
    expect(dayOf(all[0], 17)).toMatchObject({ lateNightMinutes: null, workedMinutes: 480 });
  });
});
