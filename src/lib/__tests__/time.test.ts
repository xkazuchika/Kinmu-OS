import { describe, expect, it } from "vitest";

import {
  TimeValidationError,
  addDays,
  calculateDailyMinutes,
  currentMonth,
  currentWorkDate,
  localDateTimeToInstant,
  monthDateRange,
  validateOrganizationTimezone,
  workDateFor,
} from "@/lib/time";

describe("organization time utilities", () => {
  it("uses the organization's timezone for the work-date boundary", () => {
    const instant = new Date("2026-07-14T15:30:00.000Z");

    expect(workDateFor(instant, "Asia/Tokyo")).toBe("2026-07-15");
    expect(workDateFor(instant, "America/Los_Angeles")).toBe("2026-07-14");
  });

  it("moves calendar dates across months, years, and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(monthDateRange("2026-12")).toEqual({ from: "2026-12-01", to: "2027-01-01" });
  });

  it("finds the organization's today and month around midnight and 9:00 in Tokyo", () => {
    const beforeNine = new Date("2026-12-31T23:59:00.000Z"); // 2027-01-01 08:59 JST
    const nine = new Date("2027-01-01T00:00:00.000Z");
    const lastMinute = new Date("2026-12-31T14:59:00.000Z"); // 2026-12-31 23:59 JST

    expect(currentWorkDate("Asia/Tokyo", beforeNine)).toBe("2027-01-01");
    expect(currentMonth("Asia/Tokyo", beforeNine)).toBe("2027-01");
    expect(currentWorkDate("Asia/Tokyo", nine)).toBe("2027-01-01");
    expect(currentWorkDate("Asia/Tokyo", lastMinute)).toBe("2026-12-31");
    expect(currentMonth("Asia/Tokyo", lastMinute)).toBe("2026-12");
    expect(currentWorkDate("America/Los_Angeles", nine)).toBe("2026-12-31");
    expect(currentMonth("America/Los_Angeles", nine)).toBe("2026-12");
  });

  it("reads a datetime-local value as the organization's wall clock", () => {
    expect(localDateTimeToInstant("2026-12-24T09:00", "Asia/Tokyo").toISOString()).toBe(
      "2026-12-24T00:00:00.000Z",
    );
    expect(localDateTimeToInstant("2026-12-24T09:00:30", "Asia/Tokyo").toISOString()).toBe(
      "2026-12-24T00:00:30.000Z",
    );
    for (const value of ["", "2026-12-24", "2026-12-24T09:00Z", "2026-02-30T09:00"]) {
      expect(() => localDateTimeToInstant(value, "Asia/Tokyo")).toThrow(TimeValidationError);
    }
  });

  it("calculates actual work, breaks, and daily overtime in minutes", () => {
    const summary = calculateDailyMinutes({
      clockInAt: new Date("2026-07-15T00:00:00.000Z"),
      clockOutAt: new Date("2026-07-15T10:00:00.000Z"),
      scheduledMinutes: 480,
      breaks: [
        {
          startedAt: new Date("2026-07-15T04:00:00.000Z"),
          endedAt: new Date("2026-07-15T05:00:00.000Z"),
        },
      ],
    });

    expect(summary).toEqual({
      breakMinutes: 60,
      overtimeMinutes: 60,
      scheduledMinutes: 480,
      workedMinutes: 540,
    });
  });

  it("rejects an invalid timezone", () => {
    expect(() => validateOrganizationTimezone("Not/A-Timezone")).toThrow(TimeValidationError);
  });
});
