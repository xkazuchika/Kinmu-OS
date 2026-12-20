import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActionSummaryList } from "@/components/action-items-panel";
import { EmployeeHome } from "@/components/home/employee-home";
import { TimeCard } from "@/components/time-card";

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
});
