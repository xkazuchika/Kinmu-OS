"use client";

import { useOrganizationTimezone } from "@/components/organization-timezone";
import { formatDateTime } from "@/lib/date-format";

export type ApprovalCancellation = {
  approvedAt: string | null;
  approvedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  reason: string | null;
};

/** Shown where an approved request was taken back: who did it and why, and the approval before it. */
export function ApprovalCancellationNotice({
  cancellation,
}: {
  cancellation: ApprovalCancellation;
}) {
  const timezone = useOrganizationTimezone();
  const event = (at: string | null, name: string | null) =>
    [at ? formatDateTime(at, timezone) : null, name].filter(Boolean).join("・");
  return (
    <div className="approval-review-notice" role="note">
      <strong>承認後に取り消されました</strong>
      <p>取消理由: {cancellation.reason}</p>
      <p>取消: {event(cancellation.cancelledAt, cancellation.cancelledByName)}</p>
      <p>承認: {event(cancellation.approvedAt, cancellation.approvedByName)}</p>
    </div>
  );
}
