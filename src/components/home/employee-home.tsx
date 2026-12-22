import Link from "next/link";

import { ActionItemsPanel } from "@/components/action-items-panel";
import { AttendancePanel } from "@/components/attendance-panel";
import { type AttendanceState, currentShift } from "@/lib/attendance-shift";
import { ClockIcon, ReportIcon } from "@/components/icons";
import { TodayScheduleSummary } from "@/components/home/today-schedule";
import { EmptyState, PageHeader } from "@/components/ui";
import { formatDayOfMonth, formatDuration, formatTime } from "@/lib/date-format";
import type { TodaySchedule } from "@/lib/today-schedule";

export type EmployeeMonth = {
  recentDays: Array<{
    clockInAt?: string;
    clockOutAt?: string;
    open: boolean;
    overtimeMinutes: number | null;
    workDate: string;
    workedMinutes: number | null;
  }>;
  timezone: string;
  totals: { overtimeMinutes: number; scheduledMinutes: number; workedMinutes: number };
};

function TimeValue({
  value,
  timezone,
  workDate,
}: {
  timezone: string;
  value?: string;
  workDate: string;
}) {
  if (!value) return <span className="time-value time-value--missing">--:--</span>;
  return (
    <time className="time-value" dateTime={value}>
      {formatTime(value, timezone, workDate)}
    </time>
  );
}

export function EmployeeHome({
  approvalCount = 0,
  attention,
  attendance,
  dateLabel,
  month,
  schedule,
}: {
  approvalCount?: number;
  attention: { corrections: number; leave: number; overtime: number };
  attendance: AttendanceState;
  dateLabel: string;
  month?: EmployeeMonth;
  /** Today by the calendar, even while a night shift from yesterday is still open. */
  schedule?: TodaySchedule;
}) {
  return (
    <main className="employee-home">
      <PageHeader
        context={dateLabel}
        status={currentShift(attendance).stateLabel}
        title="今日の勤怠"
      >
        現在の状態を確認し、次の打刻を記録します。
      </PageHeader>
      <AttendancePanel initialState={attendance} />
      <ActionItemsPanel summary />
      <section className="home-section">
        <h2>
          <ClockIcon /> 今日の予定
        </h2>
        <p className="home-section__context">{dateLabel}</p>
        <TodayScheduleSummary schedule={schedule} />
      </section>
      <section className="home-section">
        <h2>申請と確認</h2>
        <ul className="employee-attention-list">
          {approvalCount > 0 ? (
            <li>
              <Link href="/approvals">
                <span>自分の承認担当</span>
                <strong>{approvalCount}件が審査待ち</strong>
              </Link>
            </li>
          ) : null}
          <li>
            <Link href="/requests">
              <span>勤怠修正</span>
              <strong>{attention.corrections}件が対応中</strong>
            </Link>
          </li>
          <li>
            <Link href="/leave">
              <span>休暇</span>
              <strong>{attention.leave}件が対応中</strong>
            </Link>
          </li>
          <li>
            <Link href="/overtime">
              <span>残業・休日出勤</span>
              <strong>{attention.overtime}件が対応中</strong>
            </Link>
          </li>
        </ul>
      </section>
      <section className="home-section">
        <h2>
          <ReportIcon /> 今月の勤務
        </h2>
        <dl className="work-summary">
          <div>
            <dt>実労働</dt>
            <dd>{month ? formatDuration(month.totals.workedMinutes) : "—"}</dd>
          </div>
          <div>
            <dt>所定</dt>
            <dd>{month ? formatDuration(month.totals.scheduledMinutes) : "—"}</dd>
          </div>
          <div>
            <dt>残業</dt>
            <dd>{month ? formatDuration(month.totals.overtimeMinutes) : "—"}</dd>
          </div>
        </dl>
      </section>
      <section aria-labelledby="recent-days" className="home-section">
        <div className="section-heading">
          <h2 id="recent-days">直近の勤務</h2>
          <Link href="/attendance/me">今月の一覧を開く</Link>
        </div>
        {month && month.recentDays.length > 0 ? (
          <ul className="recent-days">
            {month.recentDays.map((day) => (
              <li data-state={day.open ? "attention" : undefined} key={day.workDate}>
                <span className="recent-days__date">{formatDayOfMonth(day.workDate)}</span>
                <span className="recent-days__times">
                  <TimeValue
                    timezone={month.timezone}
                    value={day.clockInAt}
                    workDate={day.workDate}
                  />
                  〜
                  <TimeValue
                    timezone={month.timezone}
                    value={day.clockOutAt}
                    workDate={day.workDate}
                  />
                </span>
                <span className="recent-days__note">
                  {day.open
                    ? "退勤の記録がありません"
                    : day.overtimeMinutes
                      ? `残業 ${formatDuration(day.overtimeMinutes)}`
                      : day.workedMinutes !== null
                        ? formatDuration(day.workedMinutes)
                        : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="今月の勤務実績はまだありません">
            出勤と退勤を記録すると、ここに直近の勤務が表示されます。
          </EmptyState>
        )}
      </section>
    </main>
  );
}
