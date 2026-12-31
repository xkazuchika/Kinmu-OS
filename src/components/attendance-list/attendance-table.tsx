import Link from "next/link";

import type { Attendance } from "@/components/attendance-list/types";
import { Button, Table } from "@/components/ui";
import { formatClockDuration, formatDayOfMonth } from "@/lib/date-format";
import {
  attendanceStatusLabels,
  formatLeaveUnits,
  overtimeReconciliationLabels,
  requestStatusLabels,
} from "@/lib/display-labels";

type Tone = "danger" | "neutral" | "warning";

const statusTones: Record<Attendance["operationalStatus"], Tone> = {
  absence: "neutral",
  conflict: "danger",
  leave_full: "neutral",
  leave_half_worked: "neutral",
  non_workday: "neutral",
  open_punch: "danger",
  unresolved: "danger",
  worked: "neutral",
};

const reconciliationTones: Record<keyof typeof overtimeReconciliationLabels, Tone> = {
  exceeded_request: "danger",
  no_actual: "danger",
  unapproved_actual: "danger",
  under_request: "neutral",
  within_request: "neutral",
};

function StatusMark({ children, tone }: { children: string; tone: Tone }) {
  return (
    <span className="status-mark" data-tone={tone}>
      {children}
    </span>
  );
}

/** Durations print like a time recorder; a missing duration on an exception day is shown in red. */
function LedgerTime({ missing, value }: { missing?: boolean; value: number | null }) {
  if (value === null && missing)
    return (
      <span className="ledger-time ledger-time--missing">
        <span aria-hidden="true">--:--</span>
        <span className="sr-only">未記録</span>
      </span>
    );
  return <span className="ledger-time">{formatClockDuration(value)}</span>;
}

export function AttendanceTable({
  days,
  onRevokeAbsence,
}: {
  days: readonly Attendance[];
  /** Absent while the month is closed. */
  onRevokeAbsence?: (day: Attendance) => void;
}) {
  return (
    <Table label="勤怠一覧" responsive>
      <thead>
        <tr>
          <th>勤務日</th>
          <th>従業員</th>
          <th>部署</th>
          <th>状態</th>
          <th>勤務予定の根拠</th>
          <th>休暇・欠勤</th>
          <th className="ledger-number">実労働</th>
          <th className="ledger-number">所定</th>
          <th className="ledger-number">残業</th>
          <th className="ledger-number">深夜</th>
          <th>残業申請</th>
          <th>実績差異</th>
          <th>確認</th>
        </tr>
      </thead>
      <tbody>
        {days.map((day) => (
          <tr key={`${day.employeeId}-${day.workDate}`}>
            <td data-label="勤務日">{formatDayOfMonth(day.workDate)}</td>
            <td data-label="従業員">{day.displayName}</td>
            <td data-label="部署">{day.departmentName}</td>
            <td data-label="状態">
              <StatusMark tone={statusTones[day.operationalStatus]}>
                {attendanceStatusLabels[day.operationalStatus]}
              </StatusMark>
            </td>
            <td data-label="勤務予定の根拠">{day.calendarLabel}</td>
            <td data-label="休暇・欠勤">
              {day.leaveTypeName
                ? `${day.leaveTypeName} ${formatLeaveUnits(day.leaveUnits ?? 0)}（${formatClockDuration(day.leaveScheduledMinutes)}）`
                : day.absenceReason
                  ? `欠勤：${day.absenceReason}`
                  : "—"}
            </td>
            <td className="ledger-number" data-label="実労働">
              <LedgerTime
                missing={
                  day.operationalStatus === "open_punch" || day.operationalStatus === "unresolved"
                }
                value={day.workedMinutes}
              />
            </td>
            <td className="ledger-number" data-label="所定">
              <LedgerTime value={day.scheduledMinutes} />
            </td>
            <td className="ledger-number" data-label="残業">
              <LedgerTime value={day.overtimeMinutes} />
            </td>
            <td className="ledger-number" data-label="深夜">
              <LedgerTime value={day.lateNightMinutes} />
            </td>
            <td data-label="残業申請">
              {day.overtimeApplicationIds.length ? (
                <StatusMark
                  tone={day.overtimeApplicationStatuses.includes("pending") ? "warning" : "neutral"}
                >
                  {day.overtimeApplicationStatuses
                    .map((requestStatus) => requestStatusLabels[requestStatus])
                    .join("、")}
                </StatusMark>
              ) : (
                "—"
              )}
              {day.overtimeRequestedMinutes !== null ? (
                <>
                  <br />
                  <small>承認申請 {formatClockDuration(day.overtimeRequestedMinutes)}</small>
                </>
              ) : null}
            </td>
            <td data-label="実績差異">
              {day.overtimeReconciliationStatus ? (
                <StatusMark tone={reconciliationTones[day.overtimeReconciliationStatus]}>
                  {overtimeReconciliationLabels[day.overtimeReconciliationStatus]}
                </StatusMark>
              ) : (
                "—"
              )}
              {day.overtimeDifferenceMinutes !== null ? (
                <>
                  <br />
                  <small>
                    実績 {formatClockDuration(day.overtimeActualMinutes)}・差分{" "}
                    {day.overtimeDifferenceMinutes}分
                  </small>
                </>
              ) : null}
            </td>
            <td data-label="確認">
              {day.overtimeApplicationIds.length ? (
                <Link
                  className="ui-button ui-button--secondary ledger-action"
                  href={`/overtime/reviews?requestId=${day.overtimeApplicationIds[0]}`}
                >
                  残業申請を確認
                </Link>
              ) : day.operationalStatus === "unresolved" ||
                day.operationalStatus === "open_punch" ? (
                <Link
                  className="ui-button ui-button--secondary ledger-action"
                  href="/attendance/corrections"
                >
                  勤怠申請を確認
                </Link>
              ) : day.operationalStatus === "conflict" ? (
                <Link
                  className="ui-button ui-button--secondary ledger-action"
                  href="/leave/reviews"
                >
                  休暇審査を確認
                </Link>
              ) : day.absenceReason && onRevokeAbsence ? null : (
                "—"
              )}
              {day.absenceReason && onRevokeAbsence ? (
                <Button
                  aria-label={`${formatDayOfMonth(day.workDate)} ${day.displayName}の欠勤を取り消す`}
                  className="ledger-action"
                  onClick={() => onRevokeAbsence(day)}
                  type="button"
                  variant="secondary"
                >
                  欠勤を取り消す
                </Button>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
