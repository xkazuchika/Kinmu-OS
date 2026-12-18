"use client";

import { useOrganizationTimezone } from "@/components/organization-timezone";
import {
  approvalSnapshotView,
  changedSnapshotRowKeys,
  type ApprovalRequestType,
} from "@/lib/approval-snapshot-view";

/**
 * A frozen request snapshot rendered with Japanese labels and organization
 * time. When `previousSnapshot` is given, rows that differ from it are marked.
 */
export function ApprovalSnapshot({
  label,
  previousSnapshot,
  requestType,
  snapshot,
}: {
  label: string;
  previousSnapshot?: Record<string, unknown>;
  requestType: ApprovalRequestType;
  snapshot: Record<string, unknown> | undefined;
}) {
  const timezone = useOrganizationTimezone();
  const view = approvalSnapshotView(snapshot, timezone, requestType);
  const changed = previousSnapshot
    ? changedSnapshotRowKeys(approvalSnapshotView(previousSnapshot, timezone, requestType), view)
    : new Set<string>();

  return (
    <div className="approval-snapshot-view">
      <dl aria-label={label} className="approval-snapshot">
        {view.rows.map((row) => (
          <div data-changed={changed.has(row.key) || undefined} key={row.key}>
            <dt>
              {row.label}
              {changed.has(row.key) ? (
                <span className="approval-snapshot__changed">変更あり</span>
              ) : null}
            </dt>
            <dd>
              {row.lines.length > 1 ? (
                <ul>
                  {row.lines.map((line, index) => (
                    <li key={`${index}-${line}`}>{line}</li>
                  ))}
                </ul>
              ) : (
                row.lines[0]
              )}
            </dd>
          </div>
        ))}
      </dl>
      {view.extra.length > 0 ? (
        <details className="approval-snapshot__extra">
          <summary>その他の記録項目（{view.extra.length}件）</summary>
          <p>現在の画面に表示定義がない、申請時点の記録です。</p>
          <dl className="approval-snapshot">
            {view.extra.map((row) => (
              <div key={row.key}>
                <dt>{row.label}</dt>
                <dd>
                  <pre>{row.lines.join("\n")}</pre>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}
