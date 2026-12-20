import Link from "next/link";

import { Table } from "@/components/ui";
import {
  auditActionLabel,
  auditActorLabel,
  auditDetailView,
  auditSubject,
  type AuditDetailRow,
  type AuditLogRecord,
  type AuditReferences,
} from "@/lib/audit-log-view";
import { formatDateTime } from "@/lib/date-format";

function DetailList({ rows }: { rows: readonly AuditDetailRow[] }) {
  return (
    <dl className="audit-detail__list">
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.label}</dt>
          <dd>
            {row.lines.map((line, index) => (
              <span key={index}>{line}</span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AuditDetail({
  log,
  references,
  timezone,
}: {
  log: AuditLogRecord;
  references: AuditReferences;
  timezone: string;
}) {
  const view = auditDetailView(log, references, timezone);
  if (view.rows.length === 0 && view.extra.length === 0) return <>—</>;
  return (
    <details className="audit-detail">
      <summary>詳細を表示</summary>
      {view.rows.length > 0 ? <DetailList rows={view.rows} /> : null}
      {view.extra.length > 0 ? (
        <div className="audit-detail__extra">
          <p>その他の記録項目</p>
          <DetailList rows={view.extra} />
        </div>
      ) : null}
    </details>
  );
}

export function AuditLogTable({
  logs,
  references,
  timezone,
}: {
  logs: readonly AuditLogRecord[];
  references: AuditReferences;
  timezone: string;
}) {
  return (
    <Table label="監査ログ" responsive>
      <thead>
        <tr>
          <th scope="col">日時</th>
          <th scope="col">操作</th>
          <th scope="col">操作者</th>
          <th scope="col">対象</th>
          <th scope="col">詳細</th>
        </tr>
      </thead>
      <tbody>
        {logs.map((log) => {
          const subject = auditSubject(log, references);
          return (
            <tr key={log.id}>
              <td data-label="日時">{formatDateTime(log.occurredAt, timezone)}</td>
              <td data-label="操作">{auditActionLabel(log.action)}</td>
              <td data-label="操作者">{auditActorLabel(log, references)}</td>
              <td data-label="対象">
                <span className="audit-subject">
                  <span className="audit-subject__type">{subject.typeLabel}</span>
                  {subject.name ? (
                    subject.href ? (
                      <Link href={subject.href}>{subject.name}</Link>
                    ) : (
                      <span>{subject.name}</span>
                    )
                  ) : subject.href ? (
                    <Link href={subject.href}>承認詳細を開く</Link>
                  ) : null}
                </span>
              </td>
              <td data-label="詳細">
                <AuditDetail log={log} references={references} timezone={timezone} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
