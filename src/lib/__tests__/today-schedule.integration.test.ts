import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabaseClient } from "@/lib/db/client";
import {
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
import type { WorkDate } from "@/lib/time";
import { getTodaySchedule } from "@/lib/today-schedule";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("today's schedule", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );
  const thursday: WorkDate = "2026-12-24";
  const saturday: WorkDate = "2026-12-26";

  beforeEach(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
  });

  afterAll(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await client.close();
  });

  async function fixture(options: { calendar?: boolean; rule?: boolean } = {}) {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name: "予定株式会社", timezone: "Asia/Tokyo" })
      .returning();
    const [user] = await client.db
      .insert(users)
      .values({
        displayName: "予定 花子",
        email: `${organization.id}@example.com`,
        organizationId: organization.id,
        role: "employee",
        status: "active",
      })
      .returning();
    const [employee] = await client.db
      .insert(employees)
      .values({
        displayName: "予定 花子",
        employeeNumber: "S001",
        familyName: "予定",
        givenName: "花子",
        organizationId: organization.id,
        status: "active",
        userId: user.id,
      })
      .returning();
    if (options.calendar !== false) {
      await client.db.insert(workCalendarPatterns).values({
        activatedAt: new Date("2026-01-01T00:00:00Z"),
        activatedByUserId: user.id,
        effectiveFrom: "2026-01-01",
        organizationId: organization.id,
        status: "active",
      });
    }
    if (options.rule !== false) {
      await client.db.insert(workRules).values({
        effectiveFrom: "2026-01-01",
        name: "通常勤務",
        organizationId: organization.id,
        scheduledEndTime: "18:00",
        scheduledStartTime: "09:00",
      });
    }
    const schedule = (workDate: WorkDate) =>
      getTodaySchedule(client.db, {
        employeeId: employee.id,
        organizationId: organization.id,
        workDate,
      });
    const exception = (dayKind: "non_workday" | "workday", name: string, workDate: WorkDate) => ({
      calendarDate: workDate,
      dayKind,
      name,
      organizationId: organization.id,
      reason: "テスト",
    });
    const leave = async (units: number, status: "approved" | "pending" = "approved") => {
      const [type] = await client.db
        .insert(leaveTypes)
        .values({
          code: "PAID",
          effectiveFrom: "2026-01-01",
          name: "年次有給休暇",
          organizationId: organization.id,
        })
        .returning();
      const [request] = await client.db
        .insert(leaveRequests)
        .values({
          consumesBalance: true,
          employeeId: employee.id,
          leaveTypeCode: "PAID",
          leaveTypeId: type.id,
          leaveTypeName: "年次有給休暇",
          organizationId: organization.id,
          paid: true,
          reason: "私用",
          requestedByUserId: user.id,
          status: "pending",
        })
        .returning();
      await client.db.insert(leaveRequestDays).values({
        calendarSource: "weekly_pattern",
        requestId: request.id,
        units,
        workDate: thursday,
      });
      if (status === "approved") {
        await client.db
          .update(leaveRequests)
          .set({ reviewedAt: new Date(), reviewerUserId: user.id, status })
          .where(eq(leaveRequests.id, request.id));
      }
    };
    return { employee, exception, leave, organization, schedule, user };
  }

  const regularWork = {
    breakMinutes: 60,
    endTime: "18:00",
    halfDayLeaveName: null,
    kind: "work",
    name: null,
    scheduledMinutes: 480,
    startTime: "09:00",
  };

  it("returns the scheduled hours on a workday and a day off on the weekend", async () => {
    const { schedule } = await fixture();
    expect(await schedule(thursday)).toEqual(regularWork);
    expect(await schedule(saturday)).toEqual({ kind: "day_off", name: null });
  });

  it("names company and employee calendar exceptions, preferring the employee's", async () => {
    const { employee, exception, schedule } = await fixture();
    await client.db
      .insert(workCalendarDateExceptions)
      .values([
        exception("non_workday", "創立記念日", thursday),
        exception("workday", "臨時勤務日", saturday),
      ]);
    expect(await schedule(thursday)).toEqual({ kind: "day_off", name: "創立記念日" });
    expect(await schedule(saturday)).toEqual({ ...regularWork, name: "臨時勤務日" });

    await client.db.insert(workCalendarDateExceptions).values({
      ...exception("workday", "当番", thursday),
      employeeId: employee.id,
    });
    expect(await schedule(thursday)).toEqual({ ...regularWork, name: "当番" });
  });

  it("shows approved leave and ignores requests still in review", async () => {
    const full = await fixture();
    await full.leave(2);
    expect(await full.schedule(thursday)).toEqual({ kind: "leave", leaveName: "年次有給休暇" });

    const half = await fixture();
    await half.leave(1);
    expect(await half.schedule(thursday)).toEqual({
      ...regularWork,
      halfDayLeaveName: "年次有給休暇",
    });

    const pending = await fixture();
    await pending.leave(2, "pending");
    expect(await pending.schedule(thursday)).toEqual(regularWork);
  });

  it("separates a missing work rule, an inactive calendar, and a period outside employment", async () => {
    // Another organization's rule must not stand in for the missing one.
    await fixture();
    expect(await (await fixture({ rule: false })).schedule(thursday)).toEqual({
      kind: "no_work_rule",
    });
    expect(await (await fixture({ calendar: false })).schedule(thursday)).toEqual({
      kind: "calendar_inactive",
    });

    const former = await fixture();
    await client.db
      .update(employees)
      .set({ leftOn: "2026-12-01" })
      .where(eq(employees.id, former.employee.id));
    expect(await former.schedule(thursday)).toEqual({ kind: "not_employed" });
  });
});
