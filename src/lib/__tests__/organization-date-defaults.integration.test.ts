import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as closingGet } from "@/app/api/attendance/closing/route";
import { GET as attendanceGet } from "@/app/api/attendance/route";
import { GET as exportGet } from "@/app/api/exports/[kind]/route";
import { GET as leaveLedgerGet } from "@/app/api/leave/ledger/route";
import { GET as overtimeGet } from "@/app/api/overtime/requests/route";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import {
  attendanceDays,
  employees,
  leaveBalanceAccounts,
  leaveGrantLots,
  leaveTransactions,
  organizations,
  overtimeRequestPolicies,
  users,
  workCalendarPatterns,
} from "@/lib/db/schema";
import { createLeaveType, grantLeave } from "@/lib/leave-ledger";
import { initializeOrganization } from "@/lib/setup";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("organization date defaults", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );

  beforeEach(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await closeDatabase();
    // 2027-01-01 08:00 in Tokyo is still 2026-12-31 in UTC.
    vi.useFakeTimers({ now: new Date("2026-12-31T23:00:00.000Z"), toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await closeDatabase();
    await client.close();
  });

  async function fixture() {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name: "早朝株式会社", timezone: "Asia/Tokyo" })
      .returning();
    const [owner, employeeUser] = await client.db
      .insert(users)
      .values([
        {
          displayName: "管理者",
          email: "defaults-owner@example.com",
          organizationId: organization.id,
          role: "owner" as const,
          status: "active" as const,
        },
        {
          displayName: "従業員",
          email: "defaults-employee@example.com",
          organizationId: organization.id,
          role: "employee" as const,
          status: "active" as const,
        },
      ])
      .returning();
    const [employee] = await client.db
      .insert(employees)
      .values({
        displayName: "早朝 花子",
        employeeNumber: "D001",
        familyName: "早朝",
        givenName: "花子",
        organizationId: organization.id,
        status: "active",
        userId: employeeUser.id,
      })
      .returning();
    await client.db.insert(attendanceDays).values(
      ["2026-12-31", "2027-01-01"].map((workDate) => ({
        employeeId: employee.id,
        organizationId: organization.id,
        scheduledMinutes: 480,
        workDate,
      })),
    );
    const request = async (userId: string, path: string) =>
      new Request(`http://localhost${path}`, {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${(await createSession(client.db, userId)).token}`,
        },
      });
    return { employee, employeeUser, organization, owner, request };
  }

  it("uses the organization's month when attendance is requested without one", async () => {
    const { owner, request } = await fixture();
    const workDates = async (query: string) => {
      const response = await attendanceGet(await request(owner.id, `/api/attendance${query}`));
      expect(response.status).toBe(200);
      const body = (await response.json()) as { attendance: Array<{ workDate: string }> };
      return body.attendance.map((day) => day.workDate);
    };

    expect(await workDates("")).toEqual(["2027-01-01"]);
    expect(await workDates("?month=2026-12")).toEqual(["2026-12-31"]);
  });

  it("uses the organization's month for the closing state and the attendance CSV", async () => {
    const { owner, request } = await fixture();
    const closing = async (query: string) => {
      const response = await closingGet(await request(owner.id, `/api/attendance/closing${query}`));
      const body = (await response.json()) as {
        closing: { currentMonth: string; ended: boolean; month: string };
      };
      return body.closing;
    };
    expect(await closing("")).toMatchObject({
      currentMonth: "2027-01",
      ended: false,
      month: "2027-01",
    });
    expect(await closing("?month=2026-12")).toMatchObject({ ended: true, month: "2026-12" });

    const csv = async (query: string) =>
      (
        await exportGet(await request(owner.id, `/api/exports/attendance${query}`), {
          params: Promise.resolve({ kind: "attendance" }),
        })
      ).text();
    expect(await csv("")).toContain("2027-01-01");
    expect(await csv("")).not.toContain("2026-12-31");
    expect(await csv("?month=2026-12")).toContain("2026-12-31");
  });

  it("applies the overtime policy and leave balance in effect on the organization's today", async () => {
    const { employee, employeeUser, organization, owner, request } = await fixture();
    await client.db.insert(overtimeRequestPolicies).values({
      activatedAt: new Date(),
      activatedByUserId: owner.id,
      effectiveFrom: "2027-01-01",
      organizationId: organization.id,
      status: "active",
    });
    const actor = {
      displayName: owner.displayName,
      expiresAt: new Date("2027-12-31T00:00:00Z"),
      organizationId: organization.id,
      role: "owner" as const,
      userId: owner.id,
    };
    const leaveType = await createLeaveType(client.db, actor, {
      code: "PAID",
      consumesBalance: true,
      effectiveFrom: "2026-01-01",
      name: "年次有給休暇",
      paid: true,
      requestable: true,
    });
    await grantLeave(client.db, actor, {
      employeeId: employee.id,
      expiresOn: "2028-12-31",
      grantedOn: "2027-01-01",
      leaveTypeId: leaveType.id,
      reason: "年度付与",
      units: 20,
    });
    expect(await client.db.$count(leaveBalanceAccounts)).toBe(1);
    expect(await client.db.$count(leaveGrantLots)).toBe(1);
    expect(await client.db.$count(leaveTransactions)).toBeGreaterThan(0);

    const policy = async (query: string) =>
      (
        (await (
          await overtimeGet(await request(employeeUser.id, `/api/overtime/requests${query}`))
        ).json()) as { policy: { effectiveFrom: string } | null }
      ).policy;
    expect(await policy("")).toMatchObject({ effectiveFrom: "2027-01-01" });
    expect(await policy("?policyDate=2026-12-31")).toBeNull();

    const balances = async (query: string) =>
      JSON.stringify(
        (
          (await (
            await leaveLedgerGet(await request(employeeUser.id, `/api/leave/ledger${query}`))
          ).json()) as { balances: unknown }
        ).balances,
      );
    expect(await balances("")).toBe(await balances("?asOf=2027-01-01"));
    expect(await balances("")).not.toBe(await balances("?asOf=2026-12-31"));
  });

  it("starts the draft calendar on the organization's today during initial setup", async () => {
    await initializeOrganization(client.db, {
      organizationName: "早朝設定株式会社",
      ownerEmail: "early@example.com",
      ownerName: "早朝 管理",
      timezone: "Asia/Tokyo",
    });
    const [draft] = await client.db.select().from(workCalendarPatterns);
    expect(draft).toMatchObject({ effectiveFrom: "2027-01-01", status: "draft" });
  });
});
