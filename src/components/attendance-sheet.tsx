import {
  formatClockDuration,
  formatDateTime,
  formatDayOfMonth,
  formatTime,
  formatYearMonth,
} from "@/lib/date-format";
import type {
  AttendanceSheet as Sheet,
  AttendanceSheetDay,
  AttendanceSheetMonth,
} from "@/lib/attendance-sheets";
import { attendanceStatusLabels } from "@/lib/display-labels";

const statusLabels = { ...attendanceStatusLabels, worked: "勤務" } as const;

function PunchTime({
  timezone,
  value,
  workDate,
}: {
  timezone: string;
  value: Date;
  workDate: string;
}) {
  const label = formatTime(value, timezone, workDate);
  const nextDay = label.startsWith("翌");
  return (
    <span>
      {nextDay ? <span className="attendance-sheet__next-day">翌</span> : null}
      {nextDay ? label.slice(1) : label}
    </span>
  );
}

/** An empty cell for a day without the figure; zeros recede so that real hours stand out. */
function DurationCell({ label, value }: { label: string; value: number | null | "unrecorded" }) {
  return (
    <td
      className="attendance-sheet__number"
      data-label={label}
      data-zero={value === 0 || undefined}
    >
      {value === null ? null : (
        <span>{value === "unrecorded" ? "—" : formatClockDuration(value)}</span>
      )}
    </td>
  );
}

function SheetRow({
  day,
  lateNightRecorded,
  timezone,
}: {
  day: AttendanceSheetDay;
  lateNightRecorded: boolean;
  timezone: string;
}) {
  const sunday = new Date(`${day.workDate}T00:00:00.000Z`).getUTCDay() === 0;
  const idle = day.status === null || (day.status === "non_workday" && !day.clockInAt);
  return (
    <tr data-idle={idle || undefined} data-week-end={sunday || undefined}>
      <th scope="row">{formatDayOfMonth(day.workDate)}</th>
      <td data-label="区分">
        <span>{day.status ? statusLabels[day.status] : "—"}</span>
      </td>
      <td className="attendance-sheet__number" data-label="出勤">
        {day.clockInAt ? (
          <PunchTime timezone={timezone} value={day.clockInAt} workDate={day.workDate} />
        ) : null}
      </td>
      <td className="attendance-sheet__number" data-label="退勤">
        {day.clockOutAt ? (
          <PunchTime timezone={timezone} value={day.clockOutAt} workDate={day.workDate} />
        ) : day.clockInAt ? (
          <span>
            <span aria-hidden="true">--:--</span>
            <span className="sr-only">未記録</span>
          </span>
        ) : null}
      </td>
      <DurationCell label="休憩" value={day.breakMinutes} />
      <DurationCell label="実労働" value={day.workedMinutes} />
      <DurationCell label="所定" value={day.scheduledMinutes} />
      <DurationCell label="残業" value={day.overtimeMinutes} />
      <DurationCell
        label="深夜"
        value={
          !lateNightRecorded && day.workedMinutes !== null ? "unrecorded" : day.lateNightMinutes
        }
      />
      <td className="attendance-sheet__note" data-label="備考">
        {day.notes.length > 0 ? <span>{day.notes.join("、")}</span> : null}
      </td>
    </tr>
  );
}

/** One employee's month as a sheet of paper. It reads the same without color or backgrounds. */
export function AttendanceSheet({
  createdAt,
  month,
  sheet,
}: {
  createdAt: Date;
  month: AttendanceSheetMonth;
  sheet: Sheet;
}) {
  const { closing, timezone } = month;
  const { totals } = sheet;
  const lateNightRecorded = closing?.lateNightRecorded ?? true;
  return (
    <article aria-label={`${sheet.displayName}の出勤簿`} className="attendance-sheet">
      <header className="attendance-sheet__header">
        <div className="attendance-sheet__title">
          <h2>出勤簿</h2>
          <p>{formatYearMonth(month.month)}</p>
        </div>
        {closing ? (
          <p className="attendance-sheet__state">
            <strong>締め済み（リビジョン{closing.revision}）</strong>
            <span>
              {formatDateTime(closing.closedAt, timezone)}
              {closing.closedBy ? `　締めた人: ${closing.closedBy}` : ""}
            </span>
          </p>
        ) : (
          <p className="attendance-sheet__state attendance-sheet__state--open">
            <strong>未確定</strong>
            <span>締める前の記録です。今後変わる可能性があります。</span>
          </p>
        )}
      </header>
      <dl className="attendance-sheet__person">
        <div>
          <dt>組織</dt>
          <dd>{month.organizationName}</dd>
        </div>
        <div>
          <dt>部署</dt>
          <dd>{sheet.departmentName ?? "—"}</dd>
        </div>
        <div>
          <dt>従業員番号</dt>
          <dd>{sheet.employeeNumber}</dd>
        </div>
        <div>
          <dt>氏名</dt>
          <dd>{sheet.displayName}</dd>
        </div>
      </dl>
      <div className="attendance-sheet__scroll">
        <table>
          <caption className="sr-only">日ごとの勤怠</caption>
          <colgroup>
            <col className="attendance-sheet__col-day" />
            <col className="attendance-sheet__col-status" />
            <col className="attendance-sheet__col-time" span={2} />
            <col className="attendance-sheet__col-duration" span={5} />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">日</th>
              <th scope="col">区分</th>
              <th scope="col">出勤</th>
              <th scope="col">退勤</th>
              <th scope="col">休憩</th>
              <th scope="col">実労働</th>
              <th scope="col">所定</th>
              <th scope="col">残業</th>
              <th scope="col">深夜</th>
              <th scope="col">備考</th>
            </tr>
          </thead>
          <tbody>
            {sheet.days.map((day) => (
              <SheetRow
                day={day}
                key={day.workDate}
                lateNightRecorded={lateNightRecorded}
                timezone={timezone}
              />
            ))}
            {/* Not a tfoot: that would repeat on both pages of a sheet that runs over. */}
            <tr className="attendance-sheet__total">
              <th colSpan={4} scope="row">
                合計
              </th>
              <DurationCell label="休憩" value={totals.breakMinutes} />
              <DurationCell label="実労働" value={totals.workedMinutes} />
              <DurationCell label="所定" value={totals.scheduledMinutes} />
              <DurationCell label="残業" value={totals.overtimeMinutes} />
              <DurationCell label="深夜" value={totals.lateNightMinutes ?? "unrecorded"} />
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <dl className="attendance-sheet__counts">
        <div>
          <dt>出勤日数</dt>
          <dd>{totals.workedDays}日</dd>
        </div>
        <div>
          <dt>休暇日数</dt>
          <dd>{totals.leaveDays}日</dd>
        </div>
        <div>
          <dt>欠勤日数</dt>
          <dd>{totals.absenceDays}日</dd>
        </div>
      </dl>
      <footer className="attendance-sheet__footer">
        <p>
          {lateNightRecorded
            ? "深夜は22時から翌5時までの実労働で、残業と重なる時間も含みます。"
            : "この月の締めには深夜時間の記録がありません。"}
          この出勤簿は法令への適合を判定するものではありません。
        </p>
        <p>作成 {formatDateTime(createdAt, timezone)}</p>
      </footer>
    </article>
  );
}
