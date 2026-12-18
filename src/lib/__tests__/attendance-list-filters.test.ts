import { describe, expect, it } from "vitest";

import {
  attendanceListParams,
  hasAdvancedAttendanceFilters,
  parseAttendanceFilters,
} from "@/lib/attendance-list-filters";

describe("attendance list filters", () => {
  it("reads filters and deep-link context from the URL", () => {
    const { context, filters } = parseAttendanceFilters(
      new URLSearchParams(
        "month=2026-07&status=open&overtimeStatus=no_actual&date=2026-07-14&page=2&returnTo=%2Faction-items",
      ),
      "2026-12",
    );
    expect(filters).toMatchObject({
      month: "2026-07",
      overtimeStatus: "no_actual",
      status: "open",
    });
    expect(context).toEqual({ date: "2026-07-14", page: 2, returnTo: "/action-items" });
    expect(hasAdvancedAttendanceFilters(filters)).toBe(true);
  });

  it("falls back to the current month and drops a date outside it", () => {
    const { context, filters } = parseAttendanceFilters(
      new URLSearchParams("month=bad&date=2026-07-14"),
      "2026-12",
    );
    expect(filters.month).toBe("2026-12");
    expect(context.date).toBeUndefined();
    expect(hasAdvancedAttendanceFilters(filters)).toBe(false);
  });

  it("writes only the conditions that are set", () => {
    const parameters = attendanceListParams(
      {
        departmentId: "",
        employeeId: "employee-1",
        month: "2026-07",
        overtimeStatus: "",
        requestStatus: "pending",
        status: "",
      },
      { date: "2026-08-01", page: 1, returnTo: "/action-items" },
    );
    expect(parameters.toString()).toBe(
      "month=2026-07&employeeId=employee-1&requestStatus=pending&returnTo=%2Faction-items",
    );
  });
});
