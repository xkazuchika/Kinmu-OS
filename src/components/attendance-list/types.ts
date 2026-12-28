import type { ApprovalCaseStatus } from "@/lib/approval-types";

export type Department = { active: boolean; id: string; name: string };
export type Employee = { displayName: string; id: string };
export type Attendance = {
  absenceReason: string | null;
  calendarLabel: string;
  calendarSource: string;
  departmentName: string;
  displayName: string;
  employeeId: string;
  lateNightMinutes: number | null;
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
  overtimeApplicationStatuses: ApprovalCaseStatus[];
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
    lateNightMinutes: number | null;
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

export const statusFilterLabels: Record<string, string> = {
  absence: "欠勤のみ",
  conflict: "日区分の競合のみ",
  leave: "休暇のみ",
  open: "未退勤のみ",
  unresolved: "未解決のみ",
};
