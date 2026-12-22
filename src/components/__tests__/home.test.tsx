import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActionSummaryList } from "@/components/action-items-panel";
import { AttendancePanel } from "@/components/attendance-panel";
import type { AttendanceState } from "@/lib/attendance-shift";
import { EmployeeHome } from "@/components/home/employee-home";
import { TimeCard } from "@/components/time-card";
import type { TodaySchedule } from "@/lib/today-schedule";

describe("home action summary", () => {
  it("lists open exceptions as row links with tone and keeps zero counts quiet", () => {
    const html = renderToStaticMarkup(
      <ActionSummaryList
        counts={{ open_punch: 1, overdue_approval: 0, returned_request: 2, unresolved_day: 15 }}
      />,
    );

    expect(html).toContain('href="/action-items?kind=open_punch"');
    expect(html).toMatch(/data-tone="danger"[^>]*href="\/action-items\?kind=open_punch"/);
    expect(html).toMatch(/data-tone="warning"[^>]*href="\/action-items\?kind=returned_request"/);
    expect(html).toContain("15件");
    expect(html).toContain("確認する");
    expect(html).not.toContain('href="/action-items?kind=overdue_approval"');
    expect(html).toContain("承認期限超過は0件です。");
  });

  it("says plainly when nothing needs action", () => {
    const html = renderToStaticMarkup(
      <ActionSummaryList
        counts={{ open_punch: 0, overdue_approval: 0, returned_request: 0, unresolved_day: 0 }}
      />,
    );

    expect(html).toContain("対応が必要なことはありません。");
    expect(html).not.toContain("<a");
  });
});

describe("employee time card", () => {
  const timezone = "Asia/Tokyo";

  it("lists every punch in recorded order, including repeated breaks, and marks clock-out as unrecorded", () => {
    const html = renderToStaticMarkup(
      <TimeCard
        events={[
          { occurredAt: "2026-12-21T00:02:00.000Z", type: "clock_in" },
          { occurredAt: "2026-12-21T03:00:00.000Z", type: "break_start" },
          { occurredAt: "2026-12-21T04:00:00.000Z", type: "break_end" },
          { occurredAt: "2026-12-21T06:30:00.000Z", type: "break_start" },
          { occurredAt: "2026-12-21T06:45:00.000Z", type: "break_end" },
        ]}
        timezone={timezone}
        workDate="2026-12-21"
      />,
    );

    const order = ["9:02", "12:00", "13:00", "15:30", "15:45"].map((time) => html.indexOf(time));
    expect(order.every((position, index) => position > (order[index - 1] ?? -1))).toBe(true);
    expect(html.match(/休憩の開始/g)).toHaveLength(2);
    expect(html).toMatch(/data-state="pending"><dt>退勤<\/dt>/);
    expect(html).toContain("未記録");
  });

  it("renders the state returned after a punch, with ISO strings from the API", () => {
    const html = renderToStaticMarkup(
      <TimeCard
        events={[
          { occurredAt: "2026-12-21T00:02:00.000Z", type: "clock_in" },
          { occurredAt: "2026-12-21T09:31:00.000Z", type: "clock_out" },
        ]}
        timezone={timezone}
        workDate="2026-12-21"
      />,
    );

    expect(html).toContain('dateTime="2026-12-21T09:31:00.000Z"');
    expect(html).toContain("18:31");
    expect(html).not.toContain("未記録");
  });

  it("asks for clock-in first when nothing is recorded yet", () => {
    const html = renderToStaticMarkup(<TimeCard events={[]} timezone={timezone} />);
    expect(html).toMatch(/data-state="pending"><dt>出勤<\/dt>/);
  });
});

describe("employee home", () => {
  const attendance = { actions: ["clock_in" as const], stateLabel: "未出勤" };

  it("shows recent days with real times and marks an open day as an exception", () => {
    const html = renderToStaticMarkup(
      <EmployeeHome
        attendance={attendance}
        attention={{ corrections: 0, leave: 0, overtime: 0 }}
        dateLabel="2026年12月21日(月)"
        month={{
          recentDays: [
            {
              clockInAt: "2026-12-19T00:02:00.000Z",
              open: true,
              overtimeMinutes: null,
              workDate: "2026-12-19",
              workedMinutes: null,
            },
            {
              clockInAt: "2026-12-17T23:58:00.000Z",
              clockOutAt: "2026-12-18T12:29:00.000Z",
              open: false,
              overtimeMinutes: 211,
              workDate: "2026-12-18",
              workedMinutes: 631,
            },
          ],
          timezone: "Asia/Tokyo",
          totals: { overtimeMinutes: 211, scheduledMinutes: 960, workedMinutes: 631 },
        }}
      />,
    );

    expect(html).toContain('data-state="attention"');
    expect(html).toContain("退勤の記録がありません");
    expect(html).toContain("8:58");
    expect(html).toContain("21:29");
    expect(html).toContain("残業 3時間31分");
    expect(html).toContain("10時間31分");
  });

  it("keeps the previous guidance when no monthly record is available", () => {
    const html = renderToStaticMarkup(
      <EmployeeHome
        attendance={attendance}
        attention={{ corrections: 0, leave: 0, overtime: 0 }}
        dateLabel="今日"
      />,
    );

    expect(html).toContain("今月の勤務実績はまだありません");
    expect(html).not.toContain("recent-days__date");
  });

  const home = (schedule?: TodaySchedule) =>
    renderToStaticMarkup(
      <EmployeeHome
        attendance={attendance}
        attention={{ corrections: 0, leave: 0, overtime: 0 }}
        dateLabel="2026年12月24日(木)"
        schedule={schedule}
      />,
    );
  const work = {
    breakMinutes: 60,
    endTime: "18:00",
    halfDayLeaveName: null,
    kind: "work" as const,
    name: null,
    scheduledMinutes: 480,
    startTime: "09:00",
  };

  it("shows today's scheduled hours without asking for a setup that is already done", () => {
    const html = home(work);
    expect(html).toContain("9:00〜18:00");
    expect(html).toContain("1時間");
    expect(html).toContain("8時間");
    expect(html).not.toContain("未設定");
    expect(html).not.toContain("依頼してください");
    expect(home({ ...work, endTime: "06:00", startTime: "22:00" })).toContain("22:00〜翌6:00");
    expect(home({ ...work, name: "臨時勤務日" })).toContain("臨時勤務日");
  });

  it("names days off and approved leave without a warning tone", () => {
    const pages = [
      [home({ kind: "day_off", name: "創立記念日" }), "今日は休日です", "創立記念日"],
      [
        home({ kind: "leave", leaveName: "年次有給休暇" }),
        "今日は休暇です",
        "年次有給休暇（全日）",
      ],
      [home({ ...work, halfDayLeaveName: "年次有給休暇" }), "9:00〜18:00", "年次有給休暇（半日）"],
    ];
    for (const [html, ...texts] of pages) {
      for (const text of texts) expect(html).toContain(text);
      expect(html).not.toMatch(/data-tone="(danger|warning)"|data-state="attention"/);
    }
  });

  it("asks only for the setup that is missing", () => {
    expect(home({ kind: "no_work_rule" })).toContain("勤務ルールが未設定です");
    const inactive = home({ kind: "calendar_inactive" });
    expect(inactive).toContain("勤務カレンダーが有効になっていません");
    expect(inactive).not.toContain("勤務ルール");
    expect(home({ kind: "no_employee" })).toContain("従業員情報が紐付いていません");
    expect(home({ kind: "not_employed" })).toContain("在籍期間外");
  });

  it("keeps punching available when the schedule could not be read", () => {
    const html = home();
    expect(html).toContain("今日の予定を表示できませんでした");
    expect(html).toContain("出勤する");
  });
});

describe("punching over an unfinished day", () => {
  const previous = {
    actions: ["break_start" as const, "clock_out" as const],
    events: [{ occurredAt: "2026-11-09T00:00:00.000Z", type: "clock_in" as const }],
    overnight: false,
    stateLabel: "勤務中",
    workDate: "2026-11-09",
  };
  const today = {
    actions: ["clock_in" as const],
    events: [],
    stateLabel: "未出勤",
    workDate: "2026-11-10",
  };
  const buttons = (attendance: AttendanceState) => {
    const html = renderToStaticMarkup(<AttendancePanel initialState={attendance} />);
    return {
      html,
      primary: [...html.matchAll(/attendance-buttons__primary[^>]*>([^<]*)/g)].map((m) => m[1]),
      secondary: [...html.matchAll(/attendance-buttons__secondary[^>]*>([^<]*)/g)].map((m) => m[1]),
    };
  };

  it("keeps the usual labels when there is nothing unfinished", () => {
    expect(buttons(today)).toMatchObject({ primary: ["出勤する"], secondary: [] });
    expect(buttons({ ...previous, workDate: "2026-11-10" } as AttendanceState)).toMatchObject({
      primary: ["退勤する"],
      secondary: ["休憩を開始"],
    });
  });

  it("offers today's start first after a forgotten 退勤, and names the other day", () => {
    const view = buttons({ ...today, previous });
    expect(view.primary).toEqual(["今日の出勤を記録する"]);
    expect(view.secondary).toEqual(["11月9日の勤務を退勤する"]);
    expect(view.html).toContain("未出勤");
    expect(view.html).toContain("9:00出勤");
    expect(view.html).toContain('href="/attendance/me?month=2026-11"');
  });

  it("offers the end of a night shift first while it is still running", () => {
    const view = buttons({ ...today, previous: { ...previous, overnight: true } });
    expect(view.primary).toEqual(["11月9日の勤務を退勤する"]);
    expect(view.secondary).toEqual(["今日の出勤を記録する", "11月9日の勤務の休憩を開始"]);
    expect(view.html).toContain("勤務中");
  });

  it("leaves only today and the correction once 24 hours have passed", () => {
    const view = buttons({ ...today, previous: { ...previous, actions: [], overnight: true } });
    expect(view).toMatchObject({ primary: ["今日の出勤を記録する"], secondary: [] });
    expect(view.html).toContain("24時間を超えた");
  });
});
