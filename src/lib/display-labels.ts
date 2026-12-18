import type { PunchType } from "@/lib/attendance";

/** Japanese labels for punch event types, shared by every screen. */
export const punchTypeLabels: Record<PunchType, string> = {
  break_end: "休憩終了",
  break_start: "休憩開始",
  clock_in: "出勤",
  clock_out: "退勤",
};

export const leaveTransactionKindLabels: Record<string, string> = {
  adjustment: "調整",
  consumption: "消化",
  expiry: "失効",
  grant: "付与",
  reversal: "戻し",
};
