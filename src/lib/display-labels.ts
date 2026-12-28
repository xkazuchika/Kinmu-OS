import type { ApprovalCaseStatus, ApprovalRequestType } from "@/lib/approval-types";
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

/**
 * Why a leave balance moved. Approving and cancelling a request store a reason that names the
 * request by its identifier; only those two operations write these kinds, so the kind is enough.
 */
export function leaveTransactionReason(transaction: { kind: string; reason: string }): string {
  if (transaction.kind === "consumption") return "休暇申請の承認";
  if (transaction.kind === "reversal") return "承認済み休暇の取消";
  return transaction.reason;
}

export const approvalRequestTypeLabels: Record<ApprovalRequestType, string> = {
  attendance_correction: "勤怠修正",
  holiday_work: "休日出勤",
  leave: "休暇",
  overtime: "残業",
};

export const requestStatusLabels = {
  approved: "承認済み",
  cancelled: "取消済み",
  pending: "審査待ち",
  rejected: "却下",
  returned: "差し戻し",
} as const satisfies Record<ApprovalCaseStatus, string>;

/** The requester has to act on a returned request; the reviewer waits for it. */
export const ownRequestStatusLabels = {
  ...requestStatusLabels,
  returned: "差し戻し・修正待ち",
} as const;
export const reviewStatusLabels = { ...requestStatusLabels, returned: "差し戻し中" } as const;

export const attendanceStatusLabels = {
  absence: "欠勤",
  conflict: "要確認",
  leave_full: "全日休暇",
  leave_half_worked: "半日休暇・勤務",
  non_workday: "休日",
  open_punch: "未退勤",
  unresolved: "未解決",
  worked: "勤務済み",
} as const;

export const overtimeReconciliationLabels = {
  exceeded_request: "申請超過",
  no_actual: "実績なし",
  unapproved_actual: "未申請の実績",
  under_request: "申請未満",
  within_request: "申請内",
} as const;

export const employeeStatusLabels = {
  active: "在籍",
  on_leave: "休職",
  scheduled: "入社予定",
  terminated: "退職",
};

export const employmentTypeLabels = {
  contract: "契約社員",
  full_time: "正社員",
  other: "その他",
  part_time: "パート・アルバイト",
};

/** Leave is counted in half-day units: 1 is "0.5日", 2 is "1日". */
export function formatLeaveUnits(units: number): string {
  return `${units / 2}日`;
}
