import {
  auditActionLabel,
  auditActorLabel,
  auditDetailView,
  auditSubject,
  auditSubjectEmployeeId,
  type AuditLogRecord,
  type AuditReferences,
} from "@/lib/audit-log-view";
import { resolveAuditReferences } from "@/lib/audit-references";
import type { AuditSearchConditions } from "@/lib/audit-search-filters";
import type { SessionActor } from "@/lib/authorization";
import { requirePermission } from "@/lib/authorization";
import { formatTimestamp } from "@/lib/date-format";
import type { AppDatabase } from "@/lib/db/client";
import { formulaCandidate } from "@/lib/payroll-csv";
import { csv, findAuditLogs } from "@/lib/reporting";

/** The most records one file holds; more than this is refused, never cut short. */
export const AUDIT_CSV_LIMIT = 50_000;

/** Records whose names are resolved together, well below the parameters one query accepts. */
const REFERENCE_BATCH = 1_000;

export class AuditCsvLimitError extends Error {
  constructor(limit: number) {
    super(
      `条件に一致する記録が${limit.toLocaleString("ja-JP")}件を超えています。期間を分けて出力してください。`,
    );
    this.name = "AuditCsvLimitError";
  }
}

export const auditCsvHeader = [
  "日時",
  "操作",
  "操作者",
  "対象の種類",
  "対象",
  "従業員番号",
  "詳細",
  "操作コード",
  "対象ID",
  "記録ID",
] as const;

/** Keeps a name such as "=1+1" as text when a spreadsheet opens the file. */
function textCell(value: string): string {
  return formulaCandidate(value) || /^[\t\r\n]/u.test(value) ? `'${value}` : value;
}

/** The record as the audit screen words it, followed by the codes that identify it. */
export function auditCsvRow(
  log: AuditLogRecord,
  references: AuditReferences,
  timezone: string,
): string[] {
  const subject = auditSubject(log, references);
  const employeeId = auditSubjectEmployeeId(log, references);
  const detail = auditDetailView(log, references, timezone);
  return [
    formatTimestamp(log.occurredAt, timezone),
    auditActionLabel(log.action),
    auditActorLabel(log, references),
    subject.typeLabel,
    subject.name ?? "",
    (employeeId && references.employees[employeeId]?.employeeNumber) || "",
    [...detail.rows, ...detail.extra]
      .map((row) => `${row.label}: ${row.lines.join("、")}`)
      .join(" / "),
    log.action,
    log.entityId ?? "",
    log.id,
  ].map(textCell);
}

/** Every record matching the conditions, newest first. Fails instead of leaving records out. */
export async function generateAuditCsv(
  db: AppDatabase,
  actor: SessionActor,
  input: Readonly<{ conditions: AuditSearchConditions; limit?: number }>,
) {
  requirePermission(actor, "audit:read");
  const limit = input.limit ?? AUDIT_CSV_LIMIT;
  const { logs, timezone } = await findAuditLogs(db, {
    conditions: input.conditions,
    limit: limit + 1,
    organizationId: actor.organizationId,
  });
  if (logs.length > limit) throw new AuditCsvLimitError(limit);
  const rows: string[][] = [[...auditCsvHeader]];
  for (let offset = 0; offset < logs.length; offset += REFERENCE_BATCH) {
    const batch = logs.slice(offset, offset + REFERENCE_BATCH);
    const references = await resolveAuditReferences(db, actor.organizationId, batch);
    for (const log of batch) {
      rows.push(
        auditCsvRow({ ...log, occurredAt: log.occurredAt.toISOString() }, references, timezone),
      );
    }
  }
  return { content: csv(rows), rowCount: logs.length };
}
