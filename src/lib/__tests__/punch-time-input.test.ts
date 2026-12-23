import { describe, expect, it } from "vitest";

import { punchEntriesToInstants } from "@/lib/punch-time-input";

const tokyo = "Asia/Tokyo";

describe("punch time input", () => {
  it("reads times as the organization's wall clock and keeps the other fields", () => {
    expect(
      punchEntriesToInstants(
        [{ occurredAt: "2026-12-22T09:00", originalEventId: null, type: "clock_in" }],
        tokyo,
      ),
    ).toEqual({
      entries: [
        { occurredAt: "2026-12-22T00:00:00.000Z", originalEventId: null, type: "clock_in" },
      ],
    });
  });

  it("keeps the recorded instant, seconds included, when the time was not changed", () => {
    const originalOccurredAt = "2026-12-22T00:00:42.000Z";
    const unchanged = { occurredAt: "2026-12-22T09:00", originalOccurredAt };
    const changed = { occurredAt: "2026-12-22T09:05", originalOccurredAt };
    expect(punchEntriesToInstants([unchanged, changed], tokyo).entries).toMatchObject([
      { occurredAt: originalOccurredAt },
      { occurredAt: "2026-12-22T00:05:00.000Z" },
    ]);
  });

  it("puts a punch added at the end of the list where it happened", () => {
    expect(
      punchEntriesToInstants(
        [
          { occurredAt: "2026-12-22T22:00", type: "clock_in" },
          { occurredAt: "2026-12-23T06:00", type: "clock_out" },
          { occurredAt: "2026-12-23T01:00", type: "break_start" },
          { occurredAt: "2026-12-23T02:00", type: "break_end" },
        ],
        tokyo,
      ).entries?.map((entry) => entry.type),
    ).toEqual(["clock_in", "break_start", "break_end", "clock_out"]);
  });

  it("reports each time that cannot be read instead of sending any", () => {
    expect(
      punchEntriesToInstants(
        [
          { occurredAt: "2026-03-08T01:30" },
          { occurredAt: "" },
          { occurredAt: "2026-03-08T02:30" },
        ],
        "America/New_York",
      ),
    ).toEqual({
      errors: {
        1: "時刻が正しくありません。",
        2: "時刻は組織タイムゾーンに存在しない日時です。",
      },
    });
  });
});
