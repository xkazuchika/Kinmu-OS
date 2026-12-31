import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditActionLabel,
  auditActionOptionGroups,
  auditActions,
  auditActorLabel,
  auditDetailView,
  auditEntityTypeLabel,
  auditLogDescriptionGaps,
  auditReferenceIds,
  auditSubject,
  emptyAuditReferences,
  type AuditLogRecord,
  type AuditReferences,
} from "@/lib/audit-log-view";
import { auditAction } from "@/lib/db/schema";

const tokyo = "Asia/Tokyo";
const actorId = "11111111-1111-4111-8111-111111111111";
const targetUserId = "22222222-2222-4222-8222-222222222222";
const employeeId = "33333333-3333-4333-8333-333333333333";
const departmentId = "44444444-4444-4444-8444-444444444444";
const caseId = "55555555-5555-4555-8555-555555555555";
const profileId = "66666666-6666-4666-8666-666666666666";
const unknownId = "77777777-7777-4777-8777-777777777777";
const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const references: AuditReferences = {
  departments: { [departmentId]: { active: true, name: "総務部" } },
  employees: {
    [employeeId]: { employeeNumber: "E001", name: "山田 太郎", status: "terminated" },
  },
  leaveTypes: {},
  payrollProfiles: { [profileId]: { name: "標準給与", status: "published" } },
  subjects: { [`approval_case:${caseId}`]: employeeId },
  users: {
    [actorId]: { name: "管理 花子", status: "active" },
    [targetUserId]: { name: "承認 次郎", status: "disabled" },
  },
};

function log(overrides: Partial<AuditLogRecord>): AuditLogRecord {
  return {
    action: "role_changed",
    actorUserId: actorId,
    entityId: targetUserId,
    entityType: "user",
    id: "log-1",
    metadata: {},
    occurredAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

function visibleText(view: ReturnType<typeof auditDetailView>) {
  return [...view.rows, ...view.extra].flatMap((row) => [row.label, ...row.lines]).join("\n");
}

describe("audit operation labels", () => {
  it("names every operation the database can record and groups each exactly once", () => {
    expect([...auditActions].sort()).toEqual([...auditAction.enumValues].sort());
    const grouped = auditActionOptionGroups().flatMap((group) =>
      group.options.map((option) => option.value),
    );
    expect(grouped.sort()).toEqual([...auditAction.enumValues].sort());
    for (const action of auditAction.enumValues) {
      expect(auditActionLabel(action)).not.toBe("不明な操作");
      expect(auditActionLabel(action)).not.toMatch(/[a-z_]{3,}/);
    }
  });

  it("includes the operations the previous screen left out", () => {
    const labels = auditActionOptionGroups().flatMap((group) =>
      group.options.map((option) => option.label),
    );
    expect(labels).toEqual(
      expect.arrayContaining(["初期設定完了", "ログイン失敗", "利用者の再有効化"]),
    );
    expect(auditActionLabel("role_changed")).toBe("役割変更");
  });

  it("orders groups by business area and keeps them non-empty", () => {
    const groups = auditActionOptionGroups();
    expect(groups.map((group) => group.label)).toEqual([
      "認証・利用者",
      "組織・従業員",
      "勤務ルール・カレンダー",
      "勤怠",
      "休暇",
      "残業・休日出勤",
      "承認運用",
      "給与連携",
      "CSV",
    ]);
    for (const group of groups) expect(group.options.length).toBeGreaterThan(0);
  });

  it("falls back for unknown operations and entity types", () => {
    expect(auditActionLabel("something_new")).toBe("不明な操作");
    expect(auditEntityTypeLabel("user")).toBe("利用者");
    expect(auditEntityTypeLabel("something_new")).toBe("その他");
  });

  it("imports the database schema for types only", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/audit-log-view.ts"), "utf8");
    expect(source).toMatch(/import type \{ auditAction \} from "@\/lib\/db\/schema"/);
    expect(source).not.toMatch(/^import \{[^}]*\} from "@\/lib\/db\/schema"/m);
  });
});

describe("audit actor and subject", () => {
  it("shows the actor's name, the system, or an unknown user, never an identifier", () => {
    expect(auditActorLabel(log({}), references)).toBe("管理 花子");
    expect(auditActorLabel(log({ actorUserId: null }), references)).toBe("システム");
    expect(auditActorLabel(log({ actorUserId: unknownId }), references)).toBe("不明な利用者");
    expect(auditActorLabel(log({ actorUserId: targetUserId }), references)).toBe(
      "承認 次郎（無効）",
    );
  });

  it("names the target user of a role change", () => {
    expect(auditSubject(log({}), references)).toEqual({
      name: "承認 次郎（無効）",
      typeLabel: "利用者",
    });
  });

  it("names the target employee of an approval case and links to its detail", () => {
    expect(
      auditSubject(log({ entityId: caseId, entityType: "approval_case" }), references),
    ).toEqual({ href: `/approvals/${caseId}`, name: "山田 太郎（退職）", typeLabel: "承認案件" });
  });

  it("uses recorded context for targets without a name of their own", () => {
    expect(
      auditSubject(
        log({
          entityId: unknownId,
          entityType: "attendance_month",
          metadata: { month: "2026-12" },
        }),
        references,
      ),
    ).toEqual({ name: "2026年12月", typeLabel: "月次勤怠" });
    expect(
      auditSubject(log({ entityType: "work_rule", metadata: { employeeId: null } }), references),
    ).toEqual({ name: "組織全体の既定", typeLabel: "勤務ルール" });
    expect(
      auditSubject(log({ entityId: unknownId, entityType: "employee" }), references).name,
    ).toBe("不明な従業員");
  });
});

describe("audit detail rows", () => {
  it("renders an overtime approval in business terms and organization time", () => {
    const view = auditDetailView(
      log({
        action: "overtime_request_approved",
        entityType: "overtime_work_request",
        metadata: {
          employeeId,
          kind: "overtime",
          plannedBreakMinutes: 0,
          plannedEndAt: "2026-12-10T11:00:00.000Z",
          plannedMinutes: 120,
          plannedStartAt: "2026-12-10T09:00:00.000Z",
          policyId: unknownId,
          reviewComment: null,
          reviewerUserId: actorId,
          workDate: "2026-12-10",
        },
      }),
      references,
      tokyo,
    );
    expect(view.extra).toEqual([]);
    expect(view.rows).toEqual(
      expect.arrayContaining([
        { key: "kind", label: "申請区分", lines: ["残業"] },
        { key: "workDate", label: "勤務日", lines: ["2026年12月10日(木)"] },
        { key: "plannedStartAt", label: "予定開始", lines: ["2026年12月10日(木) 18:00"] },
        { key: "plannedEndAt", label: "予定終了", lines: ["2026年12月10日(木) 20:00"] },
        { key: "plannedMinutes", label: "予定時間", lines: ["2時間"] },
        { key: "reviewerUserId", label: "審査者", lines: ["管理 花子"] },
        { key: "reviewComment", label: "審査コメント", lines: ["なし"] },
      ]),
    );
    expect(view.rows.map((row) => row.key)).not.toContain("policyId");
    expect(visibleText(view)).not.toMatch(uuidPattern);
  });

  it.each([
    ["a grant", "leave_balance_changed", { units: 20 }, "日数", "10日"],
    ["a one-day grant", "leave_balance_changed", { units: 2 }, "日数", "1日"],
    ["a reduction", "leave_balance_changed", { units: -1 }, "日数", "-0.5日"],
    ["an expiry", "leave_balance_changed", { expiredUnits: 3 }, "失効日数", "1.5日"],
    ["a half-day request", "leave_requested", { requiredUnits: 1 }, "必要日数", "0.5日"],
    ["an approval", "leave_request_approved", { units: 4 }, "日数", "2日"],
    ["a cancelled approval", "leave_request_cancelled", { units: 1 }, "日数", "0.5日"],
    ["a CSV import", "csv_imported", { totalUnits: 41 }, "合計日数", "20.5日"],
  ])("turns half-day units into days for %s", (_name, action, metadata, label, days) => {
    const view = auditDetailView(log({ action, metadata }), references, tokyo);
    expect(view.rows).toEqual([{ key: Object.keys(metadata)[0], label, lines: [days] }]);
  });

  it("names each difference a closing records", () => {
    const closing = (overtimeReconciliations: Record<string, number>) =>
      log({
        action: "attendance_month_closed",
        entityId: unknownId,
        entityType: "attendance_month",
        metadata: { overtimeReconciliations },
      });
    const recorded = closing({
      exceededRequest: 2,
      noActual: 1,
      unapprovedActual: 3,
      underRequest: 4,
      withinRequest: 5,
    });
    expect(auditDetailView(recorded, references, tokyo).rows).toEqual([
      {
        key: "overtimeReconciliations",
        label: "残業申請との差異",
        lines: ["申請超過 2件", "実績なし 1件", "未申請の実績 3件", "申請未満 4件", "申請内 5件"],
      },
    ]);
    expect(auditLogDescriptionGaps(recorded)).toEqual([]);

    // A difference added without a name fails the coverage check instead of reading as another.
    const unnamed = closing({ exceededRequest: 2, somethingNew: 1 });
    expect(auditLogDescriptionGaps(unnamed)).toEqual([
      "metadata:attendance_month_closed.overtimeReconciliations",
    ]);
    expect(visibleText(auditDetailView(unnamed, references, tokyo))).toContain("somethingNew");
  });

  it("reads the conditions of an audit CSV by name", () => {
    const exported = (conditions: Record<string, unknown>) =>
      log({
        action: "csv_exported",
        entityId: null,
        entityType: "audit-logs",
        metadata: { conditions, kind: "audit-logs", rowCount: 312 },
      });
    const narrowed = exported({
      action: "attendance_punched",
      departmentId,
      employeeId,
      entityId: unknownId,
      from: "2026-11-01",
      submittedOnBehalf: false,
      to: "2026-11-30",
    });
    expect(auditSubject(narrowed, references)).toEqual({ typeLabel: "監査ログ" });
    expect(auditDetailView(narrowed, references, tokyo)).toEqual({
      extra: [],
      rows: [
        { key: "kind", label: "対象データ", lines: ["監査ログ"] },
        {
          key: "conditions",
          label: "出力条件",
          lines: [
            "開始日: 2026年11月1日(日)",
            "終了日: 2026年11月30日(月)",
            "操作: 打刻",
            "対象従業員: 山田 太郎（退職）",
            "申請時部署: 総務部",
            "代理作成: 本人作成のみ",
            "申請・対象のID: （識別子）",
          ],
        },
        { key: "rowCount", label: "行数", lines: ["312行"] },
      ],
    });
    expect(auditDetailView(exported({}), references, tokyo).rows[1].lines).toEqual([
      "なし（すべての記録）",
    ]);
    const ids = auditReferenceIds([narrowed]);
    expect([...ids.employeeIds]).toEqual([employeeId]);
    expect([...ids.departmentIds]).toEqual([departmentId]);
    // A condition without a label is set aside rather than dropped from the record.
    expect(auditLogDescriptionGaps(exported({ brandNew: "1" }))).toEqual([
      "metadata:csv_exported.conditions",
    ]);
  });

  it("names both approvers of a reassignment", () => {
    const view = auditDetailView(
      log({
        action: "approval_case_assigned",
        entityId: caseId,
        entityType: "approval_case",
        metadata: {
          fromApproverUserId: targetUserId,
          submittedDepartmentId: departmentId,
          toApproverUserId: actorId,
          version: 3,
        },
      }),
      references,
      tokyo,
    );
    expect(view.rows).toEqual([
      { key: "submittedDepartmentId", label: "申請時部署", lines: ["総務部"] },
      { key: "fromApproverUserId", label: "変更前の担当者", lines: ["承認 次郎（無効）"] },
      { key: "toApproverUserId", label: "変更後の担当者", lines: ["管理 花子"] },
    ]);
  });

  it("describes punch changes of an attendance correction", () => {
    const view = auditDetailView(
      log({
        action: "attendance_correction_approved",
        entityType: "attendance_correction",
        metadata: {
          changes: [
            {
              after: { occurredAt: "2026-12-10T00:05:00.000Z", type: "clock_in" },
              before: { occurredAt: "2026-12-10T00:00:00.000Z", type: "clock_in" },
              kind: "changed",
            },
            { after: { occurredAt: "2026-12-10T15:30:00.000Z", type: "clock_out" }, kind: "added" },
          ],
          employeeId,
          workDate: "2026-12-10",
        },
      }),
      references,
      tokyo,
    );
    expect(view.rows.find((row) => row.key === "changes")?.lines).toEqual([
      "変更: 出勤 9:00 → 出勤 9:05",
      "追加: 退勤 翌0:30",
    ]);
  });

  it("does not reveal identifiers that cannot be resolved", () => {
    const view = auditDetailView(
      log({
        action: "approval_case_submitted",
        entityType: "approval_case",
        metadata: { submittedByUserId: unknownId, targetEmployeeId: unknownId },
      }),
      emptyAuditReferences,
      tokyo,
    );
    expect(view.rows.map((row) => row.lines[0])).toEqual(["不明な従業員", "不明な利用者"]);
    expect(visibleText(view)).not.toMatch(uuidPattern);
  });

  it("keeps undefined keys aside and masks identifiers inside them", () => {
    const view = auditDetailView(
      log({
        metadata: {
          mysteryReference: unknownId,
          nested: { id: unknownId, note: "メモ" },
          role: "hr_admin",
        },
      }),
      references,
      tokyo,
    );
    expect(view.rows).toEqual([{ key: "role", label: "変更後の役割", lines: ["労務管理者"] }]);
    expect(view.extra.map((row) => row.key)).toEqual(["mysteryReference", "nested"]);
    expect(visibleText(view)).not.toMatch(uuidPattern);
    expect(visibleText(view)).toContain("メモ");
  });

  it("reports gaps for undefined operations, entity types and keys", () => {
    expect(auditLogDescriptionGaps(log({ metadata: { role: "owner" } }))).toEqual([]);
    expect(
      auditLogDescriptionGaps(log({ action: "x_y", entityType: "z", metadata: { brandNew: 1 } })),
    ).toEqual(["action:x_y", "entityType:z", "metadata:x_y.brandNew"]);
  });
});

describe("audit reference collection", () => {
  it("collects actors, targets, metadata references and request subjects", () => {
    const ids = auditReferenceIds([
      log({}),
      log({
        action: "approval_case_assigned",
        entityId: caseId,
        entityType: "approval_case",
        metadata: {
          submittedDepartmentId: departmentId,
          targetEmployeeId: employeeId,
          toApproverUserId: unknownId,
        },
      }),
      log({
        action: "payroll_export_generated",
        entityType: "payroll_export_run",
        metadata: { profileId, profileVersionId: unknownId },
      }),
    ]);
    expect([...ids.userIds].sort()).toEqual([actorId, targetUserId, unknownId].sort());
    expect([...ids.employeeIds]).toEqual([employeeId]);
    expect([...ids.departmentIds]).toEqual([departmentId]);
    expect([...ids.payrollProfileIds]).toEqual([profileId]);
    expect([...(ids.subjects.get("approval_case") ?? [])]).toEqual([caseId]);
  });
});
