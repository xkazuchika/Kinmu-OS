import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { GET as auditOptionsGet } from "@/app/api/audit/options/route";
import { GET as auditGet } from "@/app/api/audit/route";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import type { AuditReferences } from "@/lib/audit-log-view";
import { resolveAuditReferences } from "@/lib/audit-references";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import {
  auditLogs,
  departments,
  employees,
  leaveRequests,
  leaveTypes,
  organizations,
  users,
} from "@/lib/db/schema";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("audit API readability", () => {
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

  async function fixture() {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name: "監査表示組織", timezone: "Asia/Tokyo" })
      .returning();
    const [otherOrganization] = await client.db
      .insert(organizations)
      .values({ name: "別組織" })
      .returning();
    const userRow = (
      displayName: string,
      role: "approver" | "employee" | "hr_admin" | "owner",
      status: "active" | "disabled" = "active",
    ) => ({
      displayName,
      email: `${displayName}@example.com`,
      organizationId: organization.id,
      role,
      status,
    });
    const [owner, hrAdmin, approver, retired] = await client.db
      .insert(users)
      .values([
        userRow("owner", "owner"),
        userRow("hr", "hr_admin"),
        userRow("approver", "approver"),
        userRow("retired-user", "employee", "disabled"),
      ])
      .returning();
    const [outsider] = await client.db
      .insert(users)
      .values({
        displayName: "outsider",
        email: "outsider@example.com",
        organizationId: otherOrganization.id,
        role: "owner",
        status: "active",
      })
      .returning();
    const [department, closedDepartment] = await client.db
      .insert(departments)
      .values([
        { code: "GA", name: "総務部", organizationId: organization.id },
        { active: false, code: "OLD", name: "旧部署", organizationId: organization.id },
      ])
      .returning();
    const [employee, formerEmployee] = await client.db
      .insert(employees)
      .values([
        {
          displayName: "山田 太郎",
          employeeNumber: "E001",
          familyName: "山田",
          givenName: "太郎",
          organizationId: organization.id,
          status: "active" as const,
        },
        {
          displayName: "",
          employeeNumber: "E002",
          familyName: "佐藤",
          givenName: "花子",
          organizationId: organization.id,
          status: "terminated" as const,
          userId: retired.id,
        },
      ])
      .returning();
    const [leaveType] = await client.db
      .insert(leaveTypes)
      .values({
        code: "PAID",
        effectiveFrom: "2026-01-01",
        name: "年次有給休暇",
        organizationId: organization.id,
      })
      .returning();
    const [leaveRequest] = await client.db
      .insert(leaveRequests)
      .values({
        consumesBalance: true,
        employeeId: formerEmployee.id,
        leaveTypeCode: "PAID",
        leaveTypeId: leaveType.id,
        leaveTypeName: "年次有給休暇",
        organizationId: organization.id,
        paid: true,
        reason: "私用",
        requestedByUserId: retired.id,
      })
      .returning();
    const session = async (userId: string) =>
      `${SESSION_COOKIE_NAME}=${(await createSession(client.db, userId)).token}`;
    return {
      approver,
      closedDepartment,
      department,
      employee,
      formerEmployee,
      hrAdmin,
      leaveRequest,
      organization,
      otherOrganization,
      outsider,
      owner,
      retired,
      session,
    };
  }

  async function search(cookie: string, query: string) {
    const response = await auditGet(
      new Request(`http://localhost/api/audit?${query}`, { headers: { cookie } }),
    );
    return {
      body: (await response.json()) as {
        error?: string;
        limit?: number;
        logs?: Array<{ action: string; id: string; occurredAt: string }>;
        references?: AuditReferences;
      },
      status: response.status,
    };
  }

  it("interprets the period as organization-timezone dates with an exclusive next-midnight end", async () => {
    const data = await fixture();
    const at = (iso: string, entityId: string) => ({
      action: "logout" as const,
      entityId,
      entityType: "user",
      occurredAt: new Date(iso),
      organizationId: data.organization.id,
    });
    await client.db.insert(auditLogs).values([
      at("2026-12-09T14:59:00.000Z", "before-midnight"), // 12/9 23:59 JST
      at("2026-12-09T23:30:00.000Z", "early-morning"), // 12/10 08:30 JST
      at("2026-12-10T14:50:00.000Z", "late-night"), // 12/10 23:50 JST
      at("2026-12-10T15:00:00.000Z", "next-midnight"), // 12/11 00:00 JST
    ]);
    const cookie = await data.session(data.hrAdmin.id);
    const entityIds = async (query: string) => {
      const result = await search(cookie, query);
      expect(result.status).toBe(200);
      const ids = await client.db
        .select({ entityId: auditLogs.entityId, id: auditLogs.id })
        .from(auditLogs);
      const byId = new Map(ids.map((row) => [row.id, row.entityId]));
      return (result.body.logs ?? []).map((log) => byId.get(log.id)).sort();
    };

    expect(await entityIds("from=2026-12-10&to=2026-12-10")).toEqual([
      "early-morning",
      "late-night",
    ]);
    expect(await entityIds("from=2026-12-09&to=2026-12-09")).toEqual(["before-midnight"]);
    expect(await entityIds("from=2026-12-11")).toEqual(["next-midnight"]);

    const invalid = await search(cookie, "from=2026-02-31");
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain("開始日");
    expect((await search(cookie, "to=12/10")).status).toBe(400);
  });

  it("returns resolved names next to unchanged logs without resolving other organizations", async () => {
    const data = await fixture();
    await client.db.insert(auditLogs).values([
      {
        action: "approval_case_assigned",
        actorUserId: data.owner.id,
        entityId: data.leaveRequest.id,
        entityType: "leave_request",
        metadata: {
          fromApproverUserId: data.approver.id,
          submittedDepartmentId: data.closedDepartment.id,
          targetEmployeeId: data.employee.id,
          toApproverUserId: data.outsider.id,
        },
        organizationId: data.organization.id,
      },
      {
        action: "user_disabled",
        actorUserId: data.hrAdmin.id,
        entityId: data.retired.id,
        entityType: "user",
        metadata: { enabled: false },
        organizationId: data.organization.id,
      },
    ]);
    const result = await search(await data.session(data.owner.id), "");
    expect(result.status).toBe(200);
    expect(result.body.limit).toBe(500);
    expect(result.body.logs?.[0]).toEqual(
      expect.objectContaining({ action: expect.any(String), metadata: expect.any(Object) }),
    );
    const references = result.body.references!;
    expect(references.users[data.owner.id]).toEqual({ name: "owner", status: "active" });
    expect(references.users[data.retired.id]).toEqual({ name: "retired-user", status: "disabled" });
    expect(references.users[data.approver.id]?.name).toBe("approver");
    expect(references.users[data.outsider.id]).toBeUndefined();
    expect(references.departments[data.closedDepartment.id]).toEqual({
      active: false,
      name: "旧部署",
    });
    expect(references.subjects[`leave_request:${data.leaveRequest.id}`]).toBe(
      data.formerEmployee.id,
    );
    expect(references.employees[data.formerEmployee.id]).toEqual({
      employeeNumber: "E002",
      name: "佐藤 花子",
      status: "terminated",
    });
    expect(references.employees[data.employee.id]?.name).toBe("山田 太郎");
  });

  it("finds every record about an employee, however the operation names them", async () => {
    const data = await fixture();
    const record = (
      action: typeof auditLogs.$inferInsert.action,
      entityType: string,
      entityId: string | null,
      metadata: Record<string, unknown> = {},
    ) => ({ action, entityId, entityType, metadata, organizationId: data.organization.id });
    const { employee, formerEmployee, leaveRequest } = data;
    await client.db.insert(auditLogs).values([
      record("attendance_punched", "attendance", formerEmployee.id, { type: "clock_in" }),
      record("employee_updated", "employee", formerEmployee.id),
      record("payroll_employee_mapping_changed", "payroll_employee_mapping", formerEmployee.id),
      record("leave_request_rejected", "leave_request", leaveRequest.id),
      record("absence_changed", "absence", null, { employeeId: formerEmployee.id }),
      record("approval_case_submitted", "leave_request", null, {
        targetEmployeeId: formerEmployee.id,
      }),
      // About someone else, or about nobody in particular.
      record("attendance_punched", "attendance", employee.id, { type: "clock_out" }),
      record("employee_created", "employee", employee.id),
      record("csv_exported", "attendance", null, { kind: "attendance" }),
    ]);
    const cookie = await data.session(data.hrAdmin.id);
    const actions = async (employeeId: string) =>
      (await search(cookie, `employeeId=${employeeId}`)).body.logs?.map((log) => log.action).sort();

    expect(await actions(formerEmployee.id)).toEqual([
      "absence_changed",
      "approval_case_submitted",
      "attendance_punched",
      "employee_updated",
      "leave_request_rejected",
      "payroll_employee_mapping_changed",
    ]);
    expect(await actions(employee.id)).toEqual(["attendance_punched", "employee_created"]);
  });

  it("resolves names with a fixed number of queries regardless of the number of records", async () => {
    const data = await fixture();
    const log = (index: number) => ({
      action: "approval_case_assigned",
      actorUserId: index % 2 ? data.owner.id : data.hrAdmin.id,
      entityId: data.leaveRequest.id,
      entityType: "leave_request",
      metadata: {
        submittedDepartmentId: data.department.id,
        targetEmployeeId: index % 2 ? data.employee.id : data.formerEmployee.id,
        toApproverUserId: data.approver.id,
      },
    });
    const countQueries = async (count: number) => {
      let queries = 0;
      const database = {
        select: ((...args: Parameters<typeof client.db.select>) => {
          queries += 1;
          return client.db.select(...args);
        }) as typeof client.db.select,
      };
      await resolveAuditReferences(
        database,
        data.organization.id,
        Array.from({ length: count }, (_, index) => log(index)),
      );
      return queries;
    };
    expect(await countQueries(40)).toBe(await countQueries(1));
  });

  it("lists search options by name, including inactive entries, for audit readers only", async () => {
    const data = await fixture();
    const options = async (userId: string) =>
      auditOptionsGet(
        new Request("http://localhost/api/audit/options", {
          headers: { cookie: await data.session(userId) },
        }),
      );

    for (const reader of [data.owner, data.hrAdmin]) {
      const response = await options(reader.id);
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        departments: Array<{ active: boolean; name: string }>;
        employees: Array<{ name: string; status: string }>;
        users: Array<{ id: string; name: string; status: string }>;
      };
      expect(body.users.map((user) => user.name)).toEqual([
        "approver",
        "hr",
        "owner",
        "retired-user",
      ]);
      expect(body.users.at(-1)?.status).toBe("disabled");
      expect(body.users.map((user) => user.id)).not.toContain(data.outsider.id);
      expect(body.employees.map((employee) => employee.name)).toEqual(["山田 太郎", "佐藤 花子"]);
      expect(body.departments).toEqual([
        { active: true, id: data.department.id, name: "総務部" },
        { active: false, id: data.closedDepartment.id, name: "旧部署" },
      ]);
    }
    expect((await options(data.approver.id)).status).toBe(403);
    expect((await options(data.retired.id)).status).toBe(403);
    expect((await auditOptionsGet(new Request("http://localhost/api/audit/options"))).status).toBe(
      403,
    );
  });
});
