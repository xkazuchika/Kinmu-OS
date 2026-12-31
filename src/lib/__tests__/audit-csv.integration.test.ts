import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as auditExportGet } from "@/app/api/audit/export/route";
import { GET as auditGet } from "@/app/api/audit/route";
import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import { AUDIT_CSV_LIMIT, auditCsvHeader } from "@/lib/audit-csv";
import * as auditReferences from "@/lib/audit-references";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import { auditLogs, employees, organizations, users } from "@/lib/db/schema";

vi.mock("@/lib/audit-references", { spy: true });

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;

describeDatabase("audit CSV export", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );

  beforeEach(async () => {
    await client.db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await closeDatabase();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await expectAuditLogsFullyDescribed(client.db);
  });

  afterAll(async () => {
    await closeDatabase();
    await client.close();
  });

  async function organizationWith(name: string) {
    const [organization] = await client.db
      .insert(organizations)
      .values({ name, timezone: "Asia/Tokyo" })
      .returning();
    const [owner, hrAdmin, approver, employeeUser] = await client.db
      .insert(users)
      .values(
        (["owner", "hr_admin", "approver", "employee"] as const).map((role) => ({
          displayName: `${name}の${role}`,
          email: `${role}@${organization.id}.example.com`,
          organizationId: organization.id,
          role,
          status: "active" as const,
        })),
      )
      .returning();
    const [employee, namesake] = await client.db
      .insert(employees)
      .values(
        ["E001", "E002"].map((employeeNumber) => ({
          displayName: "山田 太郎",
          employeeNumber,
          familyName: "山田",
          givenName: "太郎",
          organizationId: organization.id,
          status: "active" as const,
        })),
      )
      .returning();
    return { approver, employee, employeeUser, hrAdmin, namesake, organization, owner };
  }

  type Fixture = Awaited<ReturnType<typeof organizationWith>>;

  /** Punches recorded within one transaction, so many of them share their time. */
  async function recordPunches(data: Fixture, count: number) {
    await client.db.execute(sql`
      INSERT INTO audit_logs
        (organization_id, actor_user_id, action, entity_type, entity_id, metadata, occurred_at)
      SELECT ${data.organization.id}, ${data.owner.id}, 'attendance_punched', 'attendance',
        CASE WHEN n % 2 = 0 THEN ${data.employee.id}::text ELSE ${data.namesake.id}::text END,
        jsonb_build_object('type', 'clock_in', 'workDate', '2026-11-04'),
        timestamptz '2026-11-04 00:00:00+00' + (n / 100) * interval '1 second'
      FROM generate_series(1, ${count}) AS n
    `);
  }

  async function request(
    route: typeof auditGet,
    userId: string | undefined,
    query = "",
  ): Promise<Response> {
    const cookie = userId
      ? `${SESSION_COOKIE_NAME}=${(await createSession(client.db, userId)).token}`
      : "";
    return route(new Request(`http://localhost/api/audit?${query}`, { headers: { cookie } }));
  }

  /** None of the values these tests record contains a comma or a line break. */
  function rowsOf(content: string) {
    const [header, ...rows] = content
      .replace(/^\uFEFF/, "")
      .trimEnd()
      .split("\r\n");
    expect(header.split(",")).toEqual([...auditCsvHeader]);
    return rows.map((row) => {
      const cells = row.split(",");
      return Object.fromEntries(auditCsvHeader.map((column, index) => [column, cells[index]]));
    });
  }

  const exportRecords = (organizationId: string) =>
    client.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, organizationId))
      .then((logs) => logs.filter((log) => log.action === "csv_exported"));

  it("writes every matching record in the order of the screen, past what it shows", async () => {
    const data = await organizationWith("出力組織");
    await recordPunches(data, 1_200);

    const shown = (await (await request(auditGet, data.hrAdmin.id)).json()) as {
      logs: Array<{ id: string }>;
    };
    expect(shown.logs).toHaveLength(500);
    const again = (await (await request(auditGet, data.hrAdmin.id)).json()) as typeof shown;
    expect(again.logs.map((log) => log.id)).toEqual(shown.logs.map((log) => log.id));

    const response = await request(auditExportGet, data.hrAdmin.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const content = Buffer.from(await response.arrayBuffer()).toString("utf8");
    expect(content.startsWith("\uFEFF")).toBe(true);
    const rows = rowsOf(content);
    expect(rows).toHaveLength(1_200);
    expect(new Set(rows.map((row) => row["記録ID"])).size).toBe(1_200);
    expect(rows.slice(0, 500).map((row) => row["記録ID"])).toEqual(shown.logs.map((log) => log.id));
    expect(rows[0]).toMatchObject({
      日時: "2026-11-04 09:00:12",
      操作: "打刻",
      操作者: "出力組織のowner",
      対象: "山田 太郎",
      詳細: "勤務日: 2026年11月4日(水) / 打刻種別: 出勤",
    });
    expect(new Set(rows.map((row) => row["従業員番号"]))).toEqual(new Set(["E001", "E002"]));

    const [exported] = await exportRecords(data.organization.id);
    expect(exported).toMatchObject({
      actorUserId: data.hrAdmin.id,
      entityId: null,
      entityType: "audit-logs",
      metadata: { conditions: {}, kind: "audit-logs", rowCount: 1_200 },
    });
  });

  it("applies the conditions and records them without matching later searches", async () => {
    const data = await organizationWith("条件組織");
    await recordPunches(data, 10);
    const query = `employeeId=${data.employee.id}&from=2026-11-01&to=2026-11-30`;

    const response = await request(auditExportGet, data.hrAdmin.id, query);
    const rows = rowsOf(await response.text());
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row["対象ID"]))).toEqual(new Set([data.employee.id]));

    const [exported] = await exportRecords(data.organization.id);
    expect(exported.metadata).toEqual({
      conditions: { employeeId: data.employee.id, from: "2026-11-01", to: "2026-11-30" },
      kind: "audit-logs",
      rowCount: 5,
    });
    const ofEmployee = (await (
      await request(auditGet, data.hrAdmin.id, `employeeId=${data.employee.id}`)
    ).json()) as { logs: Array<{ action: string }> };
    expect(ofEmployee.logs).toHaveLength(5);
    expect(ofEmployee.logs.map((log) => log.action)).not.toContain("csv_exported");

    // The export itself is found by its operation, and its condition resolves to a name.
    const exports = (await (
      await request(auditGet, data.owner.id, "action=csv_exported")
    ).json()) as {
      logs: Array<{ id: string }>;
      references: { employees: Record<string, { name: string }> };
    };
    expect(exports.logs.map((log) => log.id)).toEqual([exported.id]);
    expect(exports.references.employees[data.employee.id].name).toBe("山田 太郎");

    const invalid = await request(auditExportGet, data.hrAdmin.id, "from=2026-02-31");
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toContain("開始日");
    expect(await exportRecords(data.organization.id)).toHaveLength(1);
  });

  it("refuses other roles and never includes another organization", async () => {
    const data = await organizationWith("自組織");
    const other = await organizationWith("別組織");
    await recordPunches(data, 3);
    await recordPunches(other, 4);

    for (const userId of [data.approver.id, data.employeeUser.id, undefined]) {
      const response = await request(auditExportGet, userId, `employeeId=${data.employee.id}`);
      expect(response.status).toBe(403);
      expect(response.headers.get("content-disposition")).toBeNull();
      expect(await response.text()).not.toContain("山田");
    }
    expect(await exportRecords(data.organization.id)).toEqual([]);

    const rows = rowsOf(await (await request(auditExportGet, data.owner.id)).text());
    expect(rows).toHaveLength(3);
    const foreign = await request(auditExportGet, data.owner.id, `employeeId=${other.employee.id}`);
    expect(rowsOf(await foreign.text())).toEqual([]);
  });

  it("refuses more records than one file holds instead of cutting them short", async () => {
    const data = await organizationWith("上限組織");
    await recordPunches(data, AUDIT_CSV_LIMIT + 1);

    const response = await request(auditExportGet, data.owner.id);
    expect(response.status).toBe(422);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(((await response.json()) as { error: string }).error).toBe(
      "条件に一致する記録が50,000件を超えています。期間を分けて出力してください。",
    );
    expect(await exportRecords(data.organization.id)).toEqual([]);
  }, 30_000);

  it("hands over no file and records no export when reading fails halfway", async () => {
    const data = await organizationWith("失敗組織");
    await recordPunches(data, 1_500);
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const resolve = vi.mocked(auditReferences.resolveAuditReferences);
    const original = resolve.getMockImplementation();
    let batches = 0;
    resolve.mockImplementation(async () => {
      batches += 1;
      if (batches > 1) throw new Error("connection lost");
      return {
        departments: {},
        employees: {},
        leaveTypes: {},
        payrollProfiles: {},
        subjects: {},
        users: {},
      };
    });

    const response = await request(auditExportGet, data.owner.id);
    expect(batches).toBe(2);
    expect(response.status).toBe(500);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.json()).toEqual({ error: "監査ログのCSVを出力できませんでした。" });
    expect(report).toHaveBeenCalledOnce();
    expect(await exportRecords(data.organization.id)).toEqual([]);
    if (original) resolve.mockImplementation(original);
    else resolve.mockReset();
  });
});
