import { describe, expect, it } from "vitest";

import {
  auditFilterSectionActive,
  auditFilterSections,
  auditSearchParams,
  emptyAuditSearchFilters,
  parseAuditSearchConditions,
  type AuditFilterKey,
} from "@/lib/audit-search-filters";

describe("audit search filters", () => {
  it("places every condition in exactly one section", () => {
    const placed = Object.values(auditFilterSections).flat();
    expect([...placed].sort()).toEqual(
      (Object.keys(emptyAuditSearchFilters) as AuditFilterKey[]).sort(),
    );
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("marks a section active only when one of its conditions has a value", () => {
    expect(auditFilterSectionActive(emptyAuditSearchFilters, "payroll")).toBe(false);
    const filters = { ...emptyAuditSearchFilters, attendanceRevision: "2" };
    expect(auditFilterSectionActive(filters, "payroll")).toBe(true);
    expect(auditFilterSectionActive(filters, "approval")).toBe(false);
    expect(
      auditFilterSectionActive({ ...emptyAuditSearchFilters, runId: "  " }, "identifiers"),
    ).toBe(false);
  });

  it("sends only the conditions that were set, using the existing parameter names", () => {
    const params = auditSearchParams({
      ...emptyAuditSearchFilters,
      action: "role_changed",
      actorUserId: "user-1",
      from: "2026-12-01",
      runId: " ",
    });
    expect(params.toString()).toBe("action=role_changed&actorUserId=user-1&from=2026-12-01");
  });

  it("reads every condition back from the parameters the form sends", () => {
    const filled = {
      ...emptyAuditSearchFilters,
      action: "role_changed",
      actorUserId: "user-1",
      approvalOnly: "1",
      approvalRequestType: "leave",
      assignedApproverUserId: "user-2",
      attendanceRevision: "2",
      caseVersion: "3",
      departmentId: "department-1",
      employeeId: "employee-1",
      entityId: "entity-1",
      from: "2026-12-01",
      originalApproverUserId: "user-3",
      overtimeRequestKind: "holiday_work",
      payrollOnly: "1",
      profileId: "profile-1",
      runId: "run-1",
      submittedOnBehalf: "0",
      targetMonth: "2026-12",
      to: "2026-12-31",
      transitionStatus: "approved",
      validationResult: "failed",
    };
    expect(parseAuditSearchConditions(auditSearchParams(filled))).toEqual({
      ...filled,
      approvalOnly: true,
      attendanceRevision: 2,
      caseVersion: 3,
      payrollOnly: true,
      submittedOnBehalf: false,
    });
  });

  it("leaves out conditions that are empty or not accepted", () => {
    const conditions = parseAuditSearchConditions(
      new URLSearchParams(
        "action=&approvalRequestType=other&caseVersion=x&payrollOnly=0&submittedOnBehalf=2&validationResult=ok",
      ),
    );
    expect(JSON.stringify(conditions)).toBe("{}");
  });
});
