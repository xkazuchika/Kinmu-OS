import { describe, expect, it } from "vitest";

import { dashboardSummaryGroups } from "@/lib/dashboard-summary";

type Summary = Parameters<typeof dashboardSummaryGroups>[0];

const summary = {
  absences: 0,
  activeEmployees: 12,
  conflictingDays: 0,
  lateNightMinutes: 220,
  leaveDays: 2.5,
  openDays: 2,
  overtime: [{ overtimeMinutes: 150 }, { overtimeMinutes: 30 }],
  overtimeReconciliations: { exceededRequest: 0, noActual: 0, unapprovedActual: 0 },
  pendingCorrections: 0,
  pendingLeaveRequests: 1,
  pendingOvertimeRequests: 0,
  unresolvedDays: 0,
} as unknown as Summary;

describe("management dashboard summary", () => {
  it("groups items into today, reviews and this month", () => {
    const groups = dashboardSummaryGroups(summary);
    expect(groups.map((group) => group.title)).toEqual(["今日", "審査待ち", "今月"]);
    expect(groups.flatMap((group) => group.items)).toHaveLength(14);
  });

  it("emphasizes actionable counts and quiets zero counts", () => {
    const items = new Map(
      dashboardSummaryGroups(summary)
        .flatMap((group) => group.items)
        .map((item) => [item.label, item]),
    );
    expect(items.get("未退勤")).toMatchObject({ state: "attention", value: "2件" });
    expect(items.get("審査待ち休暇")).toMatchObject({ state: "attention", value: "1件" });
    expect(items.get("審査待ち残業")).toMatchObject({ state: "quiet", value: "0件" });
    expect(items.get("欠勤")?.state).toBe("quiet");
    expect(items.get("在籍従業員")).toMatchObject({ state: "info", value: "12名" });
    expect(items.get("今月の残業")).toMatchObject({ state: "info", value: "3時間" });
    expect(items.get("今月の深夜")).toMatchObject({ state: "info", value: "3時間40分" });
    expect(items.get("今月の休暇")).toMatchObject({ state: "info", value: "2.5日" });
  });

  it.each([
    [0, "0分"],
    [20, "20分"],
    [220, "3時間40分"],
  ])("shows %i late-night minutes without rounding to hours", (lateNightMinutes, value) => {
    const items = dashboardSummaryGroups({ ...summary, lateNightMinutes }).flatMap(
      (group) => group.items,
    );
    expect(items.find((item) => item.label === "今月の深夜")?.value).toBe(value);
  });

  it("keeps the existing filtered list destinations", () => {
    const hrefs = dashboardSummaryGroups(summary)
      .flatMap((group) => group.items)
      .flatMap((item) => (item.href ? [item.href] : []));
    expect(hrefs).toEqual([
      "/attendance?status=open",
      "/approvals?status=pending&requestType=attendance_correction",
      "/approvals?status=pending&requestType=leave",
      "/approvals?status=pending&requestType=overtime",
      "/attendance?status=leave",
      "/attendance?status=unresolved",
      "/attendance?overtimeStatus=exceeded_request",
      "/attendance?overtimeStatus=no_actual",
      "/attendance?overtimeStatus=unapproved_actual",
      "/attendance?status=absence",
      "/attendance?status=conflict",
    ]);
  });
});
