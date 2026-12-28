import { describe, expect, it } from "vitest";

import {
  TimeValidationError,
  addDays,
  calculateDailyMinutes,
  calculateLateNightMinutes,
  currentMonth,
  currentWorkDate,
  localDateTimeToInstant,
  monthDateRange,
  organizationLocalDateTimeToInstant,
  shiftIntervals,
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

  /** `times` are 出勤, then pairs of 休憩, then 退勤, as "MM-DD HH:mm" in 2026. */
  function lateNight(times: string[], timezone = "Asia/Tokyo") {
    const instants = times.map((time) => {
      const [date, clock] = time.split(" ");
      return organizationLocalDateTimeToInstant(timezone, `2026-${date}`, clock);
    });
    const breaks = [];
    for (let index = 1; index < instants.length - 1; index += 2) {
      breaks.push({ endedAt: instants[index + 1], startedAt: instants[index] });
    }
    return calculateLateNightMinutes({
      breaks,
      clockInAt: instants[0],
      clockOutAt: instants.at(-1),
      timezone,
    });
  }

  it.each([
    ["overtime past 22:00", ["07-15 09:00", "07-15 12:00", "07-15 13:00", "07-15 23:30"], 90],
    ["a night shift break", ["07-15 22:00", "07-16 02:00", "07-16 03:00", "07-16 07:00"], 360],
    ["a break across 22:00", ["07-15 13:00", "07-15 21:30", "07-15 22:30", "07-15 23:00"], 30],
    ["an early start", ["07-15 04:00", "07-15 10:00"], 60],
    ["a shift into the next month", ["07-31 22:00", "08-01 06:00"], 420],
    ["both ends of one long shift", ["07-15 04:00", "07-15 23:00"], 120],
    ["a day shift", ["07-15 05:00", "07-15 22:00"], 0],
    [
      "a break over the whole night",
      ["07-15 20:00", "07-15 21:00", "07-16 05:30", "07-16 06:00"],
      0,
    ],
  ])("counts late-night work: %s", (_name, times, minutes) => {
    expect(lateNight(times)).toBe(minutes);
  });

  it("counts elapsed late-night time when the clock changes", () => {
    // Los Angeles skips 2:00 on March 8 and repeats 1:00 on November 1.
    expect(lateNight(["03-07 22:00", "03-08 06:00"], "America/Los_Angeles")).toBe(360);
    expect(lateNight(["10-31 22:00", "11-01 06:00"], "America/Los_Angeles")).toBe(480);
  });

  it("drops seconds per interval and never exceeds the worked minutes", () => {
    const at = (time: string) => new Date(`2026-07-15T${time}+09:00`);
    const shift = {
      breaks: [{ endedAt: at("22:30:20"), startedAt: at("22:10:30") }],
      clockInAt: at("22:00:00"),
      clockOutAt: at("23:00:59"),
      timezone: "Asia/Tokyo",
    };
    expect(calculateLateNightMinutes(shift)).toBe(41);

    // 60 minutes elapsed minus a 1-minute break; only 59 seconds of the break are late at night.
    const straddling = {
      breaks: [{ endedAt: at("22:00:59"), startedAt: at("21:59:59") }],
      clockInAt: at("21:59:58"),
      clockOutAt: at("23:00:00"),
      timezone: "Asia/Tokyo",
    };
    const { workedMinutes } = calculateDailyMinutes({ ...straddling, scheduledMinutes: 0 });
    expect(workedMinutes).toBe(59);
    expect(calculateLateNightMinutes(straddling)).toBe(59);
  });

  it("has no late-night total until the shift is finished", () => {
    const events = [
      { occurredAt: new Date("2026-07-15T13:00:00.000Z"), type: "clock_in" },
      { occurredAt: new Date("2026-07-15T15:00:00.000Z"), type: "break_start" },
    ];
    expect(shiftIntervals(events)).toEqual({
      breaks: [],
      clockInAt: events[0].occurredAt,
      clockOutAt: undefined,
    });
    expect(calculateLateNightMinutes({ ...shiftIntervals(events), timezone: "Asia/Tokyo" })).toBe(
      null,
    );
  });

  it("rejects an invalid timezone", () => {
    expect(() => validateOrganizationTimezone("Not/A-Timezone")).toThrow(TimeValidationError);
  });
});
