"use client";

import Link from "next/link";
import { useState } from "react";

import { useOrganizationTimezone } from "@/components/organization-timezone";
import { TimeCard } from "@/components/time-card";
import { Button, Toast } from "@/components/ui";
import type { PunchType } from "@/lib/attendance";
import { type AttendanceState, currentShift } from "@/lib/attendance-shift";
import { formatMonthDay, formatTime } from "@/lib/date-format";
import { currentWorkDate } from "@/lib/time";

const actionLabels: Record<PunchType, string> = {
  break_end: "休憩を終了",
  break_start: "休憩を開始",
  clock_in: "出勤する",
  clock_out: "退勤する",
};

type Choice = { label: string; primary: boolean; type: PunchType; workDate?: string };

/** The punch that moves the day forward is the large primary action; taking a break is secondary. */
function choicesFor(attendance: AttendanceState): Choice[] {
  const { previous, workDate } = attendance;
  const today = attendance.actions.map((type) => ({
    label: previous && type === "clock_in" ? "今日の出勤を記録する" : actionLabels[type],
    primary: type !== "break_start" && currentShift(attendance) === attendance,
    type,
    workDate,
  }));
  // Nobody starts a break on a shift they forgot to finish; in a night shift they do.
  const earlierActions = (previous?.actions ?? []).filter(
    (type) => type !== "break_start" || previous?.overnight,
  );
  const earlier = earlierActions.map((type) => ({
    label:
      type === "clock_out"
        ? `${formatMonthDay(previous!.workDate)}の勤務を退勤する`
        : `${formatMonthDay(previous!.workDate)}の勤務の${actionLabels[type]}`,
    primary: type !== "break_start" && currentShift(attendance) === previous,
    type,
    workDate: previous!.workDate,
  }));
  return [...today, ...earlier].sort((left, right) => Number(right.primary) - Number(left.primary));
}

export function AttendancePanel({ initialState }: { initialState: AttendanceState }) {
  const [attendance, setAttendance] = useState(initialState);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  /** The day left without 退勤 when today's shift was started over it. */
  const [unfinished, setUnfinished] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const timezone = useOrganizationTimezone();
  const { previous } = attendance;
  const shift = currentShift(attendance);
  const correctionDate = previous?.workDate ?? unfinished;

  async function request(init?: RequestInit) {
    const response = await fetch("/api/attendance/me", init);
    const payload = (await response.json()) as { attendance?: AttendanceState; error?: string };
    if (response.ok && payload.attendance) return payload.attendance;
    setError(payload.error ?? "打刻できませんでした。");
    return undefined;
  }

  async function record(choice: Choice) {
    // A page left open overnight still shows yesterday; look again before recording anything.
    if (attendance.workDate && currentWorkDate(timezone) !== attendance.workDate) {
      const latest = await request();
      if (!latest) return;
      if (latest.workDate !== attendance.workDate) {
        setAttendance(latest);
        setNotice(
          "日付が変わったため、打刻せずに最新の状態を表示しました。もう一度選んでください。",
        );
        return;
      }
    }
    const next = await request({
      body: JSON.stringify({ type: choice.type, workDate: choice.workDate || undefined }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    if (!next) return;
    if (previous && choice.workDate === attendance.workDate) setUnfinished(previous.workDate);
    if (previous && choice.workDate === previous.workDate && choice.type === "clock_out") {
      setNotice(`${formatMonthDay(previous.workDate)}の勤務の退勤を記録しました。`);
    }
    setAttendance(next);
  }

  async function punch(choice: Choice) {
    setSubmitting(true);
    setError(undefined);
    setNotice(undefined);
    await record(choice);
    setSubmitting(false);
  }

  const startedAt = previous?.events?.[0]?.occurredAt;
  return (
    <section className="attendance-action" aria-labelledby="attendance-state">
      <p>現在の出勤状況</p>
      <h2 id="attendance-state">{shift.stateLabel}</h2>
      <Toast tone="success">{notice}</Toast>
      {correctionDate ? (
        <div className="attendance-unfinished">
          <p>
            {formatMonthDay(correctionDate)}の勤務に退勤の記録がありません
            {startedAt ? `（${formatTime(startedAt, timezone, correctionDate)}出勤）` : ""}。
            {!previous
              ? "勤務実績から修正を申請してください。"
              : previous.actions.length > 0
                ? "どちらの勤務を記録するか選んでください。退勤を忘れていた場合は、今日の出勤を記録してから修正を申請します。"
                : "出勤から24時間を超えたため、退勤は修正申請で記録します。"}
          </p>
          <Link href={`/attendance/me?month=${correctionDate.slice(0, 7)}`}>
            {formatMonthDay(correctionDate)}の修正を申請する
          </Link>
        </div>
      ) : null}
      <TimeCard events={shift.events ?? []} timezone={timezone} workDate={shift.workDate} />
      <div className="attendance-buttons">
        {choicesFor(attendance).map((choice) => (
          <Button
            className={`attendance-buttons__${choice.primary ? "primary" : "secondary"}`}
            disabled={submitting}
            key={`${choice.workDate}:${choice.type}`}
            onClick={() => void punch(choice)}
            type="button"
            variant={choice.primary ? "primary" : "secondary"}
          >
            {submitting ? "記録中…" : choice.label}
          </Button>
        ))}
      </div>
      <Toast tone="error">{error}</Toast>
    </section>
  );
}
