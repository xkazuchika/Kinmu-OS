import { EmptyState } from "@/components/ui";
import { formatClockTimeRange, formatDuration } from "@/lib/date-format";
import type { TodaySchedule } from "@/lib/today-schedule";

/** The body of 「今日の予定」. `undefined` means the schedule could not be read. */
export function TodayScheduleSummary({ schedule }: { schedule?: TodaySchedule }) {
  if (!schedule) {
    return (
      <EmptyState title="今日の予定を表示できませんでした">
        打刻はこのまま記録できます。画面を読み込み直しても表示されない場合は、労務管理者に連絡してください。
      </EmptyState>
    );
  }

  switch (schedule.kind) {
    case "work":
      return (
        <dl className="work-summary">
          {schedule.name ? (
            <div>
              <dt>勤務日の区分</dt>
              <dd>{schedule.name}</dd>
            </div>
          ) : null}
          <div>
            <dt>所定時刻</dt>
            <dd>{formatClockTimeRange(schedule.startTime, schedule.endTime)}</dd>
          </div>
          <div>
            <dt>休憩</dt>
            <dd>{formatDuration(schedule.breakMinutes)}</dd>
          </div>
          <div>
            <dt>所定労働</dt>
            <dd>{formatDuration(schedule.scheduledMinutes)}</dd>
          </div>
          {schedule.halfDayLeaveName ? (
            <div>
              <dt>承認済みの休暇</dt>
              <dd>{schedule.halfDayLeaveName}（半日）</dd>
            </div>
          ) : null}
        </dl>
      );
    case "leave":
      return (
        <EmptyState title="今日は休暇です">
          {schedule.leaveName}（全日）が承認されています。
        </EmptyState>
      );
    case "day_off":
      return (
        <EmptyState title="今日は休日です">
          {schedule.name ?? "勤務カレンダーで休日に設定されています。"}
        </EmptyState>
      );
    case "no_work_rule":
      return (
        <EmptyState title="勤務ルールが未設定です">
          労務管理者に勤務ルールの設定を依頼してください。
        </EmptyState>
      );
    case "calendar_inactive":
      return (
        <EmptyState title="勤務カレンダーが有効になっていません">
          労務管理者に勤務カレンダーの有効化を依頼してください。
        </EmptyState>
      );
    case "no_employee":
      return (
        <EmptyState title="従業員情報が紐付いていません">
          労務管理者に従業員台帳との紐付けを依頼してください。
        </EmptyState>
      );
    case "not_employed":
      return (
        <EmptyState title="在籍期間外のため予定はありません">
          入社日や在籍状態が正しくない場合は、労務管理者に確認してください。
        </EmptyState>
      );
  }
}
