import { describe, expect, it } from "vitest";

import {
  auditFilterSectionActive,
  auditFilterSections,
  auditSearchParams,
  emptyAuditSearchFilters,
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
});
