import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AuditLogTable } from "@/components/audit-log/audit-log-table";
import { AuditSearchForm, type AuditSearchOptions } from "@/components/audit-log/audit-search-form";
import type { AuditLogRecord, AuditReferences } from "@/lib/audit-log-view";
import { emptyAuditSearchFilters } from "@/lib/audit-search-filters";

const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ownerId = "11111111-1111-4111-8111-111111111111";
const approverId = "22222222-2222-4222-8222-222222222222";
const employeeId = "33333333-3333-4333-8333-333333333333";
const caseId = "55555555-5555-4555-8555-555555555555";
const departmentId = "44444444-4444-4444-8444-444444444444";

const options: AuditSearchOptions = {
  departments: [{ active: false, id: departmentId, name: "旧部署" }],
  employees: [{ employeeNumber: "E001", id: employeeId, name: "山田 太郎", status: "terminated" }],
  payrollProfiles: [],
  users: [
    { id: ownerId, name: "管理 花子", status: "active" },
    { id: approverId, name: "承認 次郎", status: "disabled" },
  ],
};

const references: AuditReferences = {
  departments: {},
  employees: { [employeeId]: { employeeNumber: "E001", name: "山田 太郎", status: "active" } },
  leaveTypes: {},
  payrollProfiles: {},
  subjects: { [`approval_case:${caseId}`]: employeeId },
  users: {
    [approverId]: { name: "承認 次郎", status: "active" },
    [ownerId]: { name: "管理 花子", status: "active" },
  },
};

const logs: AuditLogRecord[] = [
  {
    action: "approval_case_assigned",
    actorUserId: ownerId,
    entityId: caseId,
    entityType: "approval_case",
    id: "log-1",
    metadata: { fromApproverUserId: ownerId, toApproverUserId: approverId, version: 2 },
    occurredAt: "2026-12-09T23:30:00.000Z",
  },
  {
    action: "role_changed",
    actorUserId: null,
    entityId: approverId,
    entityType: "user",
    id: "log-2",
    metadata: { mystery: ownerId, role: "approver" },
    occurredAt: "2026-12-10T01:00:00.000Z",
  },
  {
    action: "logout",
    actorUserId: ownerId,
    entityId: ownerId,
    entityType: "user",
    id: "log-3",
    metadata: {},
    occurredAt: "2026-12-10T02:00:00.000Z",
  },
];

describe("audit search form", () => {
  it("offers operations and people by name, grouped, with inactive entries marked", () => {
    const html = renderToStaticMarkup(
      <AuditSearchForm
        filters={emptyAuditSearchFilters}
        onChange={() => undefined}
        onSubmit={() => undefined}
        options={options}
      />,
    );
    expect(html).toContain('<optgroup label="認証・利用者">');
    expect(html).toContain(">役割変更</option>");
    expect(html).toContain(">ログイン失敗</option>");
    expect(html).toContain(">承認 次郎（無効）</option>");
    expect(html).toContain(">E001 山田 太郎（退職）</option>");
    expect(html).toContain(">旧部署（無効）</option>");
    expect(html).not.toContain(">role_changed<");
    expect(html).not.toContain("操作者ID");
  });

  it("keeps detailed sections closed until one of their conditions is set", () => {
    const closed = renderToStaticMarkup(
      <AuditSearchForm
        filters={emptyAuditSearchFilters}
        onChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(closed).not.toMatch(/<details[^>]* open/);
    for (const label of ["承認運用の条件", "給与連携の条件", "残業・休日出勤の条件", "IDで探す"]) {
      expect(closed).toContain(label);
    }

    const open = renderToStaticMarkup(
      <AuditSearchForm
        filters={{ ...emptyAuditSearchFilters, originalApproverUserId: approverId }}
        onChange={() => undefined}
        onSubmit={() => undefined}
        options={options}
      />,
    );
    expect(open.match(/<details[^>]* open/g)).toHaveLength(1);
    expect(open).toContain("承認運用の条件（指定あり）");
  });
});

describe("audit log table", () => {
  const html = renderToStaticMarkup(
    <AuditLogTable logs={logs} references={references} timezone="Asia/Tokyo" />,
  );

  it("shows names, Japanese operations and organization time without identifiers or JSON", () => {
    expect(html).toContain("2026年12月10日(木) 8:30");
    expect(html).toContain("承認担当の付け替え");
    expect(html).toContain("役割変更");
    expect(html).toContain("システム");
    expect(html).toContain("管理 花子");
    expect(html).toContain("承認 次郎");
    expect(html).not.toMatch(/log-\d/);
    expect(html.replace(new RegExp(`/approvals/${caseId}`, "g"), "")).not.toMatch(uuidPattern);
    expect(html).not.toContain("approval_case_assigned");
    expect(html).not.toContain("{&quot;");
  });

  it("links an approval case to its detail by the target employee's name", () => {
    expect(html).toContain(`<a href="/approvals/${caseId}">山田 太郎</a>`);
    expect(html).toContain("承認案件");
  });

  it("puts the change summary behind a disclosure and keeps unknown keys apart", () => {
    expect(html).toContain("<summary>詳細を表示</summary>");
    expect(html).toContain("変更前の担当者");
    expect(html).toContain("その他の記録項目");
    expect(html).toContain("（識別子）");
    expect(html).toContain('data-label="操作者"');
  });
});
