import { describe, expect, it } from "vitest";

import { AuditCsvLimitError, auditCsvHeader, auditCsvRow } from "@/lib/audit-csv";
import {
  emptyAuditReferences,
  type AuditLogRecord,
  type AuditReferences,
} from "@/lib/audit-log-view";
import { csv } from "@/lib/reporting";

const actorId = "11111111-1111-4111-8111-111111111111";
const employeeId = "33333333-3333-4333-8333-333333333333";
const namesakeId = "44444444-4444-4444-8444-444444444444";
const caseId = "55555555-5555-4555-8555-555555555555";
const recordId = "88888888-8888-4888-8888-888888888888";

const references: AuditReferences = {
  ...emptyAuditReferences,
  employees: {
    [employeeId]: { employeeNumber: "E001", name: "山田 太郎", status: "active" },
    [namesakeId]: { employeeNumber: "E002", name: "山田 太郎", status: "active" },
  },
  subjects: { [`approval_case:${caseId}`]: employeeId },
  users: { [actorId]: { name: "管理 花子", status: "active" } },
};

function row(overrides: Partial<AuditLogRecord>, names: AuditReferences = references) {
  const cells = auditCsvRow(
    {
      action: "attendance_punched",
      actorUserId: actorId,
      entityId: employeeId,
      entityType: "attendance",
      id: recordId,
      metadata: {},
      occurredAt: "2026-11-04T00:02:05.000Z",
      ...overrides,
    },
    names,
    "Asia/Tokyo",
  );
  return Object.fromEntries(auditCsvHeader.map((column, index) => [column, cells[index]]));
}

describe("audit CSV rows", () => {
  it("writes a punch in the words of the screen, followed by the codes that identify it", () => {
    expect(row({ metadata: { type: "clock_in", workDate: "2026-11-04" } })).toEqual({
      日時: "2026-11-04 09:02:05",
      操作: "打刻",
      操作者: "管理 花子",
      対象の種類: "勤怠",
      対象: "山田 太郎",
      従業員番号: "E001",
      詳細: "勤務日: 2026年11月4日(水) / 打刻種別: 出勤",
      操作コード: "attendance_punched",
      対象ID: employeeId,
      記録ID: recordId,
    });
  });

  it("tells namesakes apart by number, only where the record is about an employee", () => {
    expect(row({ entityId: namesakeId })).toMatchObject({
      対象: "山田 太郎",
      従業員番号: "E002",
    });
    expect(
      row({ action: "approval_case_submitted", entityId: caseId, entityType: "approval_case" }),
    ).toMatchObject({ 対象: "山田 太郎", 従業員番号: "E001" });
    expect(row({ action: "logout", entityId: actorId, entityType: "user" })).toMatchObject({
      対象: "管理 花子",
      従業員番号: "",
    });
  });

  it("masks identifiers in the details, including those of keys without a definition", () => {
    const { 詳細: detail } = row({
      action: "role_changed",
      entityId: actorId,
      entityType: "user",
      metadata: { mysteryReference: caseId, role: "hr_admin" },
    });
    expect(detail).toBe("変更後の役割: 労務管理者 / mysteryReference: （識別子）");
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", " =1+1", "\t山田", "\n山田"])(
    "keeps the name %j as text",
    (name) => {
      const names = { ...references, users: { [actorId]: { name, status: "active" as const } } };
      expect(row({}, names)["操作者"]).toBe(`'${name}`);
    },
  );

  it("quotes commas, quotation marks and line breaks inside a cell", () => {
    const { 詳細: detail } = row({
      action: "attendance_month_reopened",
      entityType: "attendance_month",
      metadata: { reason: '退勤漏れ, "17日"\n分の修正' },
    });
    expect(detail).toBe('理由: 退勤漏れ, "17日"\n分の修正');
    expect(csv([[detail, "次の列"]])).toBe('\uFEFF"理由: 退勤漏れ, ""17日""\n分の修正",次の列\r\n');
  });

  it("says how many records a file holds and what to do about more", () => {
    expect(new AuditCsvLimitError(50_000).message).toBe(
      "条件に一致する記録が50,000件を超えています。期間を分けて出力してください。",
    );
  });
});
