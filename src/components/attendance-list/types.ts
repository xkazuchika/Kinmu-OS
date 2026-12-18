export type Department = { active: boolean; id: string; name: string };
export type Employee = { displayName: string; id: string };
export type Attendance = {
  absenceReason: string | null;
  calendarLabel: string;
  calendarSource: string;
  departmentName: string;
  displayName: string;
  employeeId: string;
  leaveScheduledMinutes: number | null;
  leaveTypeName: string | null;
  leaveUnits: number | null;
  operationalStatus:
    | "absence"
    | "conflict"
    | "leave_full"
    | "leave_half_worked"
    | "non_workday"
    | "open_punch"
    | "unresolved"
    | "worked";
  overtimeMinutes: number | null;
  overtimeActualMinutes: number | null;
  overtimeApplicationIds: string[];
  overtimeApplicationKinds: Array<"holiday_work" | "overtime">;
  overtimeApplicationStatuses: Array<"approved" | "cancelled" | "pending" | "rejected">;
  overtimeDifferenceMinutes: number | null;
  overtimeReconciliationStatus:
    | "exceeded_request"
    | "no_actual"
    | "unapproved_actual"
    | "under_request"
    | "within_request"
    | null;
  overtimeRequestedMinutes: number | null;
  scheduledMinutes: number;
  status: "complete" | "open";
  workDate: string;
  workedMinutes: number | null;
};
export type Closing = {
  blockers: {
    conflictingDays: number;
    invalidDays: number;
    openDays: number;
    pendingCorrections: number;
    pendingLeaveRequests: number;
    pendingOvertimeRequests: number;
    overtimeExceededRequests: number;
    overtimeNoActual: number;
    overtimeUnapprovedActual: number;
    unresolvedDays: number;
  };
  canClose: boolean;
  ended: boolean;
  month: string;
  payrollExport: {
    latestRunCount: number;
    oldRevisionRunCount: number;
    status: "generated" | "month_open" | "not_generated";
  };
  period: {
    closedAt: string | null;
    closedBy: string | null;
    currentRevision: number | null;
    status: "closed" | "open";
    version: number;
  };
  summary: {
    dayCount: number;
    employeeCount: number;
    absenceDays: number;
    leaveDays: number;
    overtimeMinutes: number;
    scheduledMinutes: number;
    workedMinutes: number;
  };
};
export const minutes = (value: number | null) =>
  value === null ? "—" : `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;

export const operationalStatusLabels: Record<Attendance["operationalStatus"], string> = {
  absence: "欠勤",
  conflict: "要確認",
  leave_full: "全日休暇",
  leave_half_worked: "半日休暇・勤務",
  non_workday: "休日",
  open_punch: "未退勤",
  unresolved: "未解決",
  worked: "勤務済み",
};
export const requestStatusLabels = {
  approved: "承認済み",
  cancelled: "取消済み",
  pending: "審査待ち",
  rejected: "却下",
} as const;
export const reconciliationLabels = {
  exceeded_request: "申請超過",
  no_actual: "実績なし",
  unapproved_actual: "未申請の実績",
  under_request: "申請未満",
  within_request: "申請内",
} as const;

export const statusFilterLabels: Record<string, string> = {
  absence: "欠勤のみ",
  conflict: "日区分の競合のみ",
  leave: "休暇のみ",
  open: "未退勤のみ",
  unresolved: "未解決のみ",
};
