import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AttendanceSheet } from "@/components/attendance-sheet";
import type {
  AttendanceSheet as Sheet,
  AttendanceSheetDay,
  AttendanceSheetMonth,
} from "@/lib/attendance-sheets";

const day = (workDate: string, patch: Partial<AttendanceSheetDay>): AttendanceSheetDay => ({
  breakMinutes: null,
  clockInAt: null,
  clockOutAt: null,
  lateNightMinutes: null,
  notes: [],
  overtimeMinutes: null,
  scheduledMinutes: null,
  status: null,
  workDate,
  workedMinutes: null,
  ...patch,
});

const sheet: Sheet = {
  days: [
    day("2026-09-17", {
      breakMinutes: 60,
      clockInAt: new Date("2026-09-17T13:00:00.000Z"),
      clockOutAt: new Date("2026-09-17T21:00:00.000Z"),
      overtimeMinutes: 0,
      scheduledMinutes: 480,
      status: "worked",
      workedMinutes: 420,
    }),
    day("2026-09-18", {
      clockInAt: new Date("2026-09-17T23:57:00.000Z"),
      scheduledMinutes: 480,
      status: "open_punch",
    }),
    day("2026-09-19", { status: "non_workday" }),
  ],
  departmentId: null,
  departmentName: null,
  displayName: "佐藤 美咲",
  employeeId: "employee-1",
  employeeNumber: "E010",
  totals: {
    absenceDays: 0,
    breakMinutes: 60,
    lateNightMinutes: null,
    leaveDays: 1.5,
    overtimeMinutes: 0,
    scheduledMinutes: 960,
    workedDays: 1,
    workedMinutes: 420,
  },
};

function render(closing: AttendanceSheetMonth["closing"]) {
  const month = {
    closing,
    month: "2026-09",
    organizationName: "出勤簿組織",
    sheets: [sheet],
    timezone: "Asia/Tokyo",
  };
  const html = renderToStaticMarkup(
    <AttendanceSheet
      createdAt={new Date("2026-10-05T00:30:00.000Z")}
      month={month}
      sheet={sheet}
    />,
  );
  const cells = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)]
    .slice(1)
    .map(([, row]) =>
      [...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map(([, cell]) =>
        cell.replace(/<[^>]+>/g, ""),
      ),
    );
  return { cells, text: html.replace(/<[^>]+>/g, "") };
}

describe("attendance sheet", () => {
  it("says in words that an open month may still change", () => {
    const { cells, text } = render(null);
    expect(text).toContain("未確定締める前の記録です。今後変わる可能性があります。");
    expect(text).not.toContain("締め済み");
    expect(text).toContain("作成 2026年10月5日(月) 9:30");
    expect(text).toContain("法令への適合を判定するものではありません");
    expect(cells[0].slice(0, 8)).toEqual([
      "17日(木)",
      "勤務",
      "22:00",
      "翌6:00",
      "1:00",
      "7:00",
      "8:00",
      "0:00",
    ]);
    expect(cells[1].slice(0, 6)).toEqual(["18日(金)", "未退勤", "8:57", "--:--未記録", "", ""]);
    expect(cells[2]).toEqual(["19日(土)", "休日", "", "", "", "", "", "", "", ""]);
  });

  it("names the closing and tells a missing late-night record from zero", () => {
    const { cells, text } = render({
      closedAt: new Date("2026-10-04T01:12:00.000Z"),
      closedBy: "中村 健一",
      lateNightRecorded: false,
      revision: 2,
    });
    expect(text).toContain("締め済み（リビジョン2）2026年10月4日(日) 10:12　締めた人: 中村 健一");
    expect(text).not.toContain("未確定");
    expect(text).toContain("この月の締めには深夜時間の記録がありません。");
    expect(cells.map((row) => row.at(-2))).toEqual(["—", "", "", "—"]);
    expect(cells.at(-1)).toEqual(["合計", "1:00", "7:00", "16:00", "0:00", "—", ""]);
    expect(text).toContain("出勤日数1日休暇日数1.5日欠勤日数0日");
  });
});
