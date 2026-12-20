import Link from "next/link";

import type { Closing } from "@/components/attendance-list/types";
import { Button, DisabledReason, TaskContext } from "@/components/ui";
import { formatDateTime, formatYearMonth } from "@/lib/date-format";

/** Month closing state and the close/reopen operation; the only place besides the page header that names the month and its state. */
function blockerSummary(closing: Closing) {
  const blockers = closing.blockers;
  const reviews =
    blockers.pendingCorrections + blockers.pendingLeaveRequests + blockers.pendingOvertimeRequests;
  const overtime =
    blockers.overtimeExceededRequests +
    blockers.overtimeNoActual +
    blockers.overtimeUnapprovedActual;
  return [
    ["未退勤", blockers.openDays],
    ["審査待ちの申請", reviews],
    ["締めを止める残業差異", overtime],
    ["未解決の勤務日", blockers.unresolvedDays],
    ["日区分の競合", blockers.conflictingDays],
    ["集計未作成の日", blockers.invalidDays],
  ].filter((entry): entry is [string, number] => Number(entry[1]) > 0);
}

export function AttendanceClosingPanel({
  closing,
  onClose,
  onReopen,
  timezone,
}: {
  closing: Closing;
  onClose: () => void;
  onReopen: () => void;
  timezone: string;
}) {
  return (
    <section
      aria-labelledby="attendance-closing-title"
      className="attendance-closing"
      id="monthly-closing"
    >
      <div className="attendance-closing__heading">
        <div>
          <p className="attendance-closing__label">{formatYearMonth(closing.month)} 月次勤怠</p>
          <h2 id="attendance-closing-title">
            {closing.period.status === "closed" ? "締め済み" : "編集中"}
          </h2>
        </div>
        {closing.period.status === "closed" ? (
          <Button onClick={onReopen} variant="secondary">
            締めを再開
          </Button>
        ) : (
          <Button disabled={!closing.canClose || !closing.ended} onClick={onClose}>
            この月を締める
          </Button>
        )}
      </div>
      {closing.period.status !== "closed" && blockerSummary(closing).length ? (
        <p className="attendance-closing__blockers">
          {blockerSummary(closing).map(([label, count], index) => (
            <span key={label}>
              {index ? "、" : ""}
              {label}
              <strong>{count}件</strong>
            </span>
          ))}
          を解消すると締められます。
        </p>
      ) : null}
      {closing.period.status === "closed" ? (
        <>
          <p>
            {`リビジョン ${closing.period.currentRevision}。${closing.period.closedBy}が${
              closing.period.closedAt ? formatDateTime(closing.period.closedAt, timezone) : ""
            }に締めました。`}
          </p>
          <div className="attendance-payroll-state">
            <div>
              <strong>
                {closing.payrollExport.status === "generated"
                  ? "給与連携CSV 出力済み"
                  : "給与連携CSV 未生成"}
              </strong>
              <span>
                現在版 {closing.payrollExport.latestRunCount}件
                {closing.payrollExport.oldRevisionRunCount
                  ? `・旧リビジョン ${closing.payrollExport.oldRevisionRunCount}件`
                  : ""}
              </span>
            </div>
            <Link
              className="ui-button ui-button--secondary"
              href={`/payroll-exports/inspect?month=${closing.month}`}
            >
              {closing.payrollExport.status === "generated" ? "出力を確認" : "全件検査へ"}
            </Link>
          </div>
        </>
      ) : (
        <>
          <TaskContext
            screenId="attendance"
            blockers={[
              ...(closing.blockers.openDays
                ? [`未退勤が${closing.blockers.openDays}件あります。`]
                : []),
              ...(closing.blockers.pendingCorrections +
                closing.blockers.pendingLeaveRequests +
                closing.blockers.pendingOvertimeRequests >
              0
                ? ["審査待ちの申請があります。"]
                : []),
              ...(closing.blockers.unresolvedDays
                ? [`未解決の勤務日が${closing.blockers.unresolvedDays}件あります。`]
                : []),
            ]}
            completion={`${formatYearMonth(closing.month)}を締め、確定した勤務実績を出力できる状態にします。`}
          />
          <dl className="attendance-closing__summary">
            <div>
              <dt>従業員</dt>
              <dd>{closing.summary.employeeCount}名</dd>
            </div>
            <div>
              <dt>勤務日</dt>
              <dd>{closing.summary.dayCount}日</dd>
            </div>
            <div>
              <dt>休暇</dt>
              <dd>{closing.summary.leaveDays}日</dd>
            </div>
            <div>
              <dt>欠勤</dt>
              <dd>{closing.summary.absenceDays}日</dd>
            </div>
            <div data-state={closing.blockers.openDays > 0 ? "attention" : "quiet"}>
              <dt>未退勤</dt>
              <dd>{closing.blockers.openDays}件</dd>
            </div>
            <div data-state={closing.blockers.pendingCorrections > 0 ? "attention" : "quiet"}>
              <dt>審査待ち</dt>
              <dd>{closing.blockers.pendingCorrections}件</dd>
            </div>
            <div data-state={closing.blockers.pendingLeaveRequests > 0 ? "attention" : "quiet"}>
              <dt>審査待ち休暇</dt>
              <dd>{closing.blockers.pendingLeaveRequests}件</dd>
            </div>
            <div data-state={closing.blockers.pendingOvertimeRequests > 0 ? "attention" : "quiet"}>
              <dt>審査待ち残業</dt>
              <dd>{closing.blockers.pendingOvertimeRequests}件</dd>
            </div>
            <div
              data-state={
                closing.blockers.overtimeExceededRequests +
                  closing.blockers.overtimeNoActual +
                  closing.blockers.overtimeUnapprovedActual >
                0
                  ? "attention"
                  : "quiet"
              }
            >
              <dt>締め阻害の残業差異</dt>
              <dd>
                {closing.blockers.overtimeExceededRequests +
                  closing.blockers.overtimeNoActual +
                  closing.blockers.overtimeUnapprovedActual}
                件
              </dd>
            </div>
            <div data-state={closing.blockers.unresolvedDays > 0 ? "attention" : "quiet"}>
              <dt>未解決</dt>
              <dd>{closing.blockers.unresolvedDays}件</dd>
            </div>
            <div data-state={closing.blockers.conflictingDays > 0 ? "attention" : "quiet"}>
              <dt>日区分の競合</dt>
              <dd>{closing.blockers.conflictingDays}件</dd>
            </div>
            <div data-state={closing.blockers.invalidDays > 0 ? "attention" : "quiet"}>
              <dt>集計未作成</dt>
              <dd>{closing.blockers.invalidDays}件</dd>
            </div>
          </dl>
          {!closing.ended ? <p>対象月の終了後に締められます。</p> : null}
          {!closing.canClose || !closing.ended ? (
            <DisabledReason>
              月次締めは、対象月が終了し、すべての阻害要因を解消すると実行できます。
            </DisabledReason>
          ) : null}
          <div className="attendance-closing__actions">
            {closing.blockers.openDays ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&status=open`}
              >
                未退勤を確認
              </Link>
            ) : null}
            {closing.blockers.pendingCorrections ? (
              <Link
                className="ui-button ui-button--secondary"
                href="/attendance/corrections?status=pending"
              >
                審査待ち申請を確認
              </Link>
            ) : null}
            {closing.blockers.pendingLeaveRequests ? (
              <Link className="ui-button ui-button--secondary" href="/leave/reviews?status=pending">
                審査待ち休暇を確認
              </Link>
            ) : null}
            {closing.blockers.pendingOvertimeRequests ? (
              <Link
                className="ui-button ui-button--secondary"
                href="/overtime/reviews?status=pending"
              >
                審査待ち残業を確認
              </Link>
            ) : null}
            {closing.blockers.overtimeExceededRequests ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&overtimeStatus=exceeded_request`}
              >
                申請超過を確認
              </Link>
            ) : null}
            {closing.blockers.overtimeNoActual ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&overtimeStatus=no_actual`}
              >
                実績なしを確認
              </Link>
            ) : null}
            {closing.blockers.overtimeUnapprovedActual ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&overtimeStatus=unapproved_actual`}
              >
                未申請の実績を確認
              </Link>
            ) : null}
            {closing.blockers.unresolvedDays ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&status=unresolved`}
              >
                未解決の勤務日を確認
              </Link>
            ) : null}
            {closing.blockers.conflictingDays ? (
              <Link
                className="ui-button ui-button--secondary"
                href={`/attendance?month=${closing.month}&status=conflict`}
              >
                日区分の競合を確認
              </Link>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
