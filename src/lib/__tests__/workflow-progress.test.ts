import { describe, expect, it } from "vitest";

import {
  homeNextStep,
  initialSetupProgress,
  monthlyWorkflowProgress,
} from "@/lib/workflow-progress";

const setupDone = {
  calendarReady: true,
  leaveReady: true,
  organizationReady: true,
  overtimePolicyReady: true,
  peopleReady: true,
  workRuleReady: true,
};
const monthDone = {
  closingStatus: "closed" as const,
  openDays: 0,
  payrollPublished: false,
  pendingCorrections: 0,
  pendingLeaveRequests: 0,
  pendingOvertimeRequests: 0,
  unresolvedDays: 0,
};

describe("workflow progress", () => {
  it("selects the first incomplete setup step without hiding later work", () => {
    const result = initialSetupProgress({
      calendarReady: false,
      leaveReady: false,
      organizationReady: true,
      overtimePolicyReady: false,
      peopleReady: true,
      workRuleReady: false,
    });

    expect(result.current?.id).toBe("work-rule");
    expect(result.completedCount).toBe(2);
    expect(result.steps.find((step) => step.id === "calendar")?.status).toBe("not_started");
  });

  it("shows monthly blockers before closing", () => {
    const result = monthlyWorkflowProgress({
      closingStatus: "open",
      openDays: 2,
      payrollPublished: false,
      pendingCorrections: 1,
      pendingLeaveRequests: 0,
      pendingOvertimeRequests: 0,
      unresolvedDays: 3,
    });

    expect(result.current?.id).toBe("open-days");
    expect(result.steps.find((step) => step.id === "closing")?.status).toBe("not_started");
  });

  it("does not make payroll required without a published profile", () => {
    const result = monthlyWorkflowProgress({
      closingStatus: "closed",
      openDays: 0,
      payrollPublished: false,
      pendingCorrections: 0,
      pendingLeaveRequests: 0,
      pendingOvertimeRequests: 0,
      unresolvedDays: 0,
    });

    expect(result.totalCount).toBe(4);
    expect(result.completedCount).toBe(4);
    expect(result.steps.find((step) => step.id === "payroll")?.status).toBe("not_applicable");
  });

  describe("home next step", () => {
    it("prefers unfinished initial setup when both are incomplete", () => {
      const next = homeNextStep(
        initialSetupProgress({ ...setupDone, calendarReady: false }),
        monthlyWorkflowProgress({ ...monthDone, closingStatus: "open" }),
      );
      expect(next).toMatchObject({ phase: "initial", step: { id: "calendar" } });
    });

    it("uses the monthly step once setup is complete", () => {
      const next = homeNextStep(
        initialSetupProgress(setupDone),
        monthlyWorkflowProgress({ ...monthDone, openDays: 1 }),
      );
      expect(next).toMatchObject({ phase: "monthly", step: { id: "open-days" } });
    });

    it("uses the setup step when only setup is incomplete", () => {
      const next = homeNextStep(
        initialSetupProgress({ ...setupDone, leaveReady: false }),
        monthlyWorkflowProgress(monthDone),
      );
      expect(next?.phase).toBe("initial");
    });

    it("returns nothing when both are complete", () => {
      expect(
        homeNextStep(initialSetupProgress(setupDone), monthlyWorkflowProgress(monthDone)),
      ).toBeUndefined();
    });
  });
});
