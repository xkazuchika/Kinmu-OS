import { formatDuration } from "@/lib/date-format";
import type { managementDashboard } from "@/lib/reporting";

type Dashboard = Awaited<ReturnType<typeof managementDashboard>>;

export type DashboardSummaryItem = Readonly<{
  href?: string;
  label: string;
  /** "attention" needs action, "quiet" is an actionable item with nothing to do, "info" is reference only. */
  state: "attention" | "info" | "quiet";
  value: string;
}>;

export type DashboardSummaryGroup = Readonly<{
  id: "month" | "reviews" | "today";
  items: readonly DashboardSummaryItem[];
  title: string;
}>;

function actionable(
  label: string,
  count: number,
  unit: string,
  href: string,
): DashboardSummaryItem {
  return { href, label, state: count > 0 ? "attention" : "quiet", value: `${count}${unit}` };
}

/** Groups the management dashboard into 今日 / 審査待ち / 今月 while keeping every link target. */
export function dashboardSummaryGroups(summary: Dashboard): readonly DashboardSummaryGroup[] {
  const overtimeHours = Math.round(
    summary.overtime.reduce((sum, row) => sum + row.overtimeMinutes, 0) / 60,
  );
  return [
    {
      id: "today",
      items: [
        { label: "在籍従業員", state: "info", value: `${summary.activeEmployees}名` },
        actionable("未退勤", summary.openDays, "件", "/attendance?status=open"),
      ],
      title: "今日",
    },
    {
      id: "reviews",
      items: [
        actionable(
          "未処理の勤怠申請",
          summary.pendingCorrections,
          "件",
          "/approvals?status=pending&requestType=attendance_correction",
        ),
        actionable(
          "審査待ち休暇",
          summary.pendingLeaveRequests,
          "件",
          "/approvals?status=pending&requestType=leave",
        ),
        actionable(
          "審査待ち残業",
          summary.pendingOvertimeRequests,
          "件",
          "/approvals?status=pending&requestType=overtime",
        ),
      ],
      title: "審査待ち",
    },
    {
      id: "month",
      items: [
        { label: "今月の残業", state: "info", value: `${overtimeHours}時間` },
        // Late-night work is often short, so it is never rounded to hours.
        { label: "今月の深夜", state: "info", value: formatDuration(summary.lateNightMinutes) },
        {
          href: "/attendance?status=leave",
          label: "今月の休暇",
          state: "info",
          value: `${summary.leaveDays}日`,
        },
        actionable("未解決の勤務日", summary.unresolvedDays, "件", "/attendance?status=unresolved"),
        actionable(
          "申請超過",
          summary.overtimeReconciliations.exceededRequest,
          "件",
          "/attendance?overtimeStatus=exceeded_request",
        ),
        actionable(
          "実績なし",
          summary.overtimeReconciliations.noActual,
          "件",
          "/attendance?overtimeStatus=no_actual",
        ),
        actionable(
          "未申請の実績",
          summary.overtimeReconciliations.unapprovedActual,
          "件",
          "/attendance?overtimeStatus=unapproved_actual",
        ),
        actionable("欠勤", summary.absences, "件", "/attendance?status=absence"),
        actionable("日区分の競合", summary.conflictingDays, "件", "/attendance?status=conflict"),
      ],
      title: "今月",
    },
  ];
}
