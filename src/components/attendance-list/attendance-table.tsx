import Link from "next/link";

import {
  minutes,
  operationalStatusLabels,
  reconciliationLabels,
  requestStatusLabels,
  type Attendance,
} from "@/components/attendance-list/types";
import { Table } from "@/components/ui";
import { formatDayOfMonth } from "@/lib/date-format";

export function AttendanceTable({ days }: { days: readonly Attendance[] }) {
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
          <th>実労働</th>
          <th>所定</th>
          <th>残業</th>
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
            <td data-label="状態">{operationalStatusLabels[day.operationalStatus]}</td>
            <td data-label="勤務予定の根拠">{day.calendarLabel}</td>
            <td data-label="休暇・欠勤">
              {day.leaveTypeName
                ? `${day.leaveTypeName} ${(day.leaveUnits ?? 0) / 2}日（${minutes(day.leaveScheduledMinutes)}）`
                : day.absenceReason
                  ? `欠勤：${day.absenceReason}`
                  : "—"}
            </td>
            <td data-label="実労働">{minutes(day.workedMinutes)}</td>
            <td data-label="所定">{minutes(day.scheduledMinutes)}</td>
            <td data-label="残業">{minutes(day.overtimeMinutes)}</td>
            <td data-label="残業申請">
              {day.overtimeApplicationIds.length
                ? day.overtimeApplicationStatuses
                    .map((requestStatus) => requestStatusLabels[requestStatus])
                    .join("、")
                : "—"}
              {day.overtimeRequestedMinutes !== null ? (
                <>
                  <br />
                  <small>承認申請 {minutes(day.overtimeRequestedMinutes)}</small>
                </>
              ) : null}
            </td>
            <td data-label="実績差異">
              {day.overtimeReconciliationStatus
                ? reconciliationLabels[day.overtimeReconciliationStatus]
                : "—"}
              {day.overtimeDifferenceMinutes !== null ? (
                <>
                  <br />
                  <small>
                    実績 {minutes(day.overtimeActualMinutes)}・差分 {day.overtimeDifferenceMinutes}
                    分
                  </small>
                </>
              ) : null}
            </td>
            <td data-label="確認">
              {day.overtimeApplicationIds.length ? (
                <Link href={`/overtime/reviews?requestId=${day.overtimeApplicationIds[0]}`}>
                  残業申請を確認
                </Link>
              ) : day.operationalStatus === "unresolved" ||
                day.operationalStatus === "open_punch" ? (
                <Link href="/attendance/corrections">勤怠申請を確認</Link>
              ) : day.operationalStatus === "conflict" ? (
                <Link href="/leave/reviews">休暇審査を確認</Link>
              ) : (
                "—"
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
