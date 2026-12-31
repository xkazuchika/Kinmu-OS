import { describe, expect, it } from "vitest";

import {
  dateTimeInputValue,
  formatClockTimeRange,
  formatDate,
  formatDateTime,
  formatDateTimeRange,
  formatDayOfMonth,
  formatDuration,
  formatInputTime,
  formatMonthDay,
  formatTime,
  formatTimeRange,
  formatTimestamp,
  formatWorkDate,
  formatWorkDateRange,
  formatYearMonth,
  timeInputValue,
} from "@/lib/date-format";

const tokyo = "Asia/Tokyo";

describe("organization timezone date formatting", () => {
  it("names a nearby work date without its year", () => {
    expect(formatMonthDay("2026-11-09")).toBe("11月9日");
  });

  it("renders stored clock times, marking a shift that ends the next day", () => {
    expect(formatClockTimeRange("09:00", "18:00")).toBe("9:00〜18:00");
    expect(formatClockTimeRange("22:00", "06:00")).toBe("22:00〜翌6:00");
  });

  it("renders an instant in the organization timezone regardless of the host timezone", () => {
    // 2026-12-21 18:00 in Tokyo is 09:00 UTC.
    expect(formatDateTime("2026-12-21T09:00:00.000Z", tokyo)).toBe("2026年12月21日(月) 18:00");
    expect(formatDateTime(new Date("2026-12-21T09:00:00.000Z"), "UTC")).toBe(
      "2026年12月21日(月) 9:00",
    );
    expect(formatDate("2026-12-21T15:30:00.000Z", tokyo)).toBe("2026年12月22日(火)");
    expect(formatDate("2026-12-21T15:30:00.000Z", "UTC")).toBe("2026年12月21日(月)");
  });

  it("renders times and marks the next day against a work date", () => {
    expect(formatTime("2026-12-21T09:00:00.000Z", tokyo)).toBe("18:00");
    expect(formatTime("2026-12-21T00:05:00.000Z", tokyo, "2026-12-21")).toBe("9:05");
    expect(formatTime("2026-12-21T16:30:00.000Z", tokyo, "2026-12-21")).toBe("翌1:30");
    expect(formatTime("2026-12-23T16:30:00.000Z", tokyo, "2026-12-21")).toBe("3日後1:30");
    expect(formatTimeRange("2026-12-21T09:00:00.000Z", "2026-12-21T10:00:00.000Z", tokyo)).toBe(
      "18:00〜19:00",
    );
  });

  it("renders calendar values without timezone conversion", () => {
    expect(formatWorkDate("2026-12-21")).toBe("2026年12月21日(月)");
    expect(formatWorkDate("2027-01-01")).toBe("2027年1月1日(金)");
    expect(formatDayOfMonth("2026-12-21")).toBe("21日(月)");
    expect(formatYearMonth("2026-07")).toBe("2026年7月");
    expect(formatWorkDateRange("2026-12-21", "2026-12-23")).toBe(
      "2026年12月21日(月)〜2026年12月23日(水)",
    );
    expect(formatWorkDateRange("2026-12-21", "2026-12-21")).toBe("2026年12月21日(月)");
    expect(formatDateTimeRange("2026-12-21T00:00:00.000Z", "2026-12-28T09:00:00.000Z", tokyo)).toBe(
      "2026年12月21日(月) 9:00〜2026年12月28日(月) 18:00",
    );
  });

  it("produces time input values in the organization timezone", () => {
    expect(timeInputValue("2026-12-21T00:05:00.000Z", tokyo)).toBe("09:05");
    expect(timeInputValue("2026-12-21T00:05:00.000Z", "UTC")).toBe("00:05");
    expect(timeInputValue("invalid", tokyo)).toBe("");
    expect(dateTimeInputValue("2026-12-21T15:05:00.000Z", tokyo)).toBe("2026-12-22T00:05");
    expect(dateTimeInputValue("2026-12-21T15:05:00.000Z", "UTC")).toBe("2026-12-21T15:05");
  });

  it("stamps an instant to the second for a spreadsheet, in the organization timezone", () => {
    expect(formatTimestamp("2026-11-04T00:02:05.000Z", tokyo)).toBe("2026-11-04 09:02:05");
    expect(formatTimestamp("2026-11-04T15:00:59.999Z", tokyo)).toBe("2026-11-05 00:00:59");
    expect(formatTimestamp("2026-11-04T00:02:05.000Z", "Asia/Kolkata")).toBe("2026-11-04 05:32:05");
    expect(formatTimestamp("", tokyo)).toBe("");
  });

  it("keeps invalid input visible instead of throwing", () => {
    expect(formatDateTime("not-a-date", tokyo)).toBe("—");
    expect(formatWorkDate("2026/12/21")).toBe("2026/12/21");
    expect(formatYearMonth("2026")).toBe("2026");
  });

  it("renders durations in hours and minutes", () => {
    expect(formatDuration(60)).toBe("1時間");
    expect(formatDuration(90)).toBe("1時間30分");
    expect(formatDuration(45)).toBe("45分");
    expect(formatDuration(0)).toBe("0分");
    expect(formatDuration(-30)).toBe("−30分");
  });

  it("marks a typed time on the next day, whatever the timezone of the browser", () => {
    expect(formatInputTime("2026-09-17T22:00", "2026-09-17")).toBe("22:00");
    expect(formatInputTime("2026-09-18T06:00", "2026-09-17")).toBe("翌6:00");
  });
});
