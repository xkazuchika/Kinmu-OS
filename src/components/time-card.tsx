import type { PunchType } from "@/lib/attendance";
import { formatTime } from "@/lib/date-format";

export type TimeCardEvent = { occurredAt: string; type: PunchType };

const eventLabels: Record<PunchType, string> = {
  break_end: "休憩の終了",
  break_start: "休憩の開始",
  clock_in: "出勤",
  clock_out: "退勤",
};

/**
 * Today's punches in recorded order, like a time card. The next expected punch
 * (出勤 or 退勤) is shown as an unrecorded row so the employee sees what is missing.
 */
export function TimeCard({
  events,
  timezone,
  workDate,
}: {
  events: readonly TimeCardEvent[];
  timezone: string;
  workDate?: string;
}) {
  const last = events.at(-1)?.type;
  const pending: PunchType | undefined =
    events.length === 0 ? "clock_in" : last === "clock_out" ? undefined : "clock_out";
  return (
    <dl aria-label="今日のタイムカード" className="time-card">
      {events.map((event, index) => (
        <div key={`${event.type}-${event.occurredAt}-${index}`}>
          <dt>{eventLabels[event.type]}</dt>
          <dd>
            <time dateTime={event.occurredAt}>
              {formatTime(event.occurredAt, timezone, workDate || undefined)}
            </time>
          </dd>
        </div>
      ))}
      {pending ? (
        <div data-state="pending">
          <dt>{eventLabels[pending]}</dt>
          <dd>
            <span aria-hidden="true">--:--</span>
            <span className="sr-only">未記録</span>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
