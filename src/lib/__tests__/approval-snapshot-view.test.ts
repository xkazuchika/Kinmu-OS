import { describe, expect, it } from "vitest";

import { approvalSnapshotView, changedSnapshotRowKeys } from "@/lib/approval-snapshot-view";

const tokyo = "Asia/Tokyo";
const uuid = "467eaf67-2ee7-4773-bed3-2dca751659db";

const overtimeSnapshot = {
  calendarSnapshot: {
    calendarLabel: "曜日パターン（勤務日）",
    calendarSource: "weekly_pattern",
    dayKind: "workday",
  },
  employeeId: uuid,
  plannedBreakMinutes: 0,
  plannedEndAt: "2026-12-21T10:00:00.000Z",
  plannedMinutes: 60,
  plannedStartAt: "2026-12-21T09:00:00.000Z",
  policyId: uuid,
  reason: "月末の締め作業",
  requestId: uuid,
  requestType: "overtime",
  workDate: "2026-12-21",
  workRuleSnapshot: {
    scheduledBreakMinutes: 60,
    scheduledEndTime: "18:00",
    scheduledMinutes: 480,
    scheduledStartTime: "09:00",
    workRuleId: uuid,
    workRuleName: "標準勤務",
  },
};

function rowText(view: ReturnType<typeof approvalSnapshotView>) {
  return Object.fromEntries(view.rows.map((row) => [row.label, row.lines.join(" / ")]));
}

describe("approval snapshot view", () => {
  it("renders an overtime request in Japanese with organization time and scheduled work", () => {
    const view = approvalSnapshotView(overtimeSnapshot, tokyo);

    expect(rowText(view)).toEqual({
      予定休憩: "0分",
      予定時刻: "18:00〜19:00",
      予定時間: "1時間",
      区分: "残業",
      対象日: "2026年12月21日(月)",
      所定勤務: "標準勤務 9:00〜18:00（休憩1時間）",
      日区分: "勤務日・曜日パターン（勤務日）",
      理由: "月末の締め作業",
    });
    expect(view.extra).toEqual([]);
    const rendered = JSON.stringify(view);
    expect(rendered).not.toContain(uuid);
    expect(rendered).not.toContain("T09:00:00");
    expect(rendered).not.toContain("policyId");
  });

  it("marks next-day overtime and a holiday without scheduled work", () => {
    const view = approvalSnapshotView(
      {
        ...overtimeSnapshot,
        calendarSnapshot: { calendarLabel: "会社休日", dayKind: "non_workday" },
        plannedEndAt: "2026-12-21T16:30:00.000Z",
        requestType: "holiday_work",
        workRuleSnapshot: null,
      },
      tokyo,
    );

    expect(rowText(view)).toMatchObject({
      予定時刻: "18:00〜翌1:30",
      区分: "休日出勤",
      所定勤務: "所定勤務なし",
      日区分: "休日・会社休日",
    });
  });

  it("renders a correction as before, after, and the added punch", () => {
    const view = approvalSnapshotView(
      {
        attendanceDayId: uuid,
        baseRevision: 1,
        employeeId: uuid,
        entries: [
          {
            kind: "original",
            occurredAt: "2026-12-21T00:00:00.000Z",
            originalEventId: "event-1",
            position: 0,
            type: "clock_in",
          },
          {
            kind: "requested",
            occurredAt: "2026-12-21T00:00:00.000Z",
            originalEventId: "event-1",
            position: 0,
            type: "clock_in",
          },
          {
            kind: "requested",
            occurredAt: "2026-12-21T09:00:00.000Z",
            originalEventId: null,
            position: 1,
            type: "clock_out",
          },
        ],
        reason: "退勤を打ち忘れた",
        requestId: uuid,
        requestType: "attendance_correction",
        workDate: "2026-12-21",
      },
      tokyo,
    );

    expect(rowText(view)).toEqual({
      修正前の打刻: "出勤 9:00",
      修正後の打刻: "出勤 9:00 / 退勤 18:00",
      変更内容: "追加: 退勤 18:00",
      対象日: "2026年12月21日(月)",
      理由: "退勤を打ち忘れた",
    });
    expect(view.extra).toEqual([]);
  });

  it("renders each leave day, its unit, and the total without internal ids", () => {
    const view = approvalSnapshotView(
      {
        days: [
          {
            calendarSource: "weekly_pattern",
            scheduledMinutes: 480,
            units: 2,
            workDate: "2026-12-23",
          },
          {
            calendarSource: "weekly_pattern",
            scheduledMinutes: 480,
            units: 2,
            workDate: "2026-12-21",
          },
          {
            calendarSource: "weekly_pattern",
            scheduledMinutes: 480,
            units: 1,
            workDate: "2026-12-22",
          },
        ],
        employeeId: uuid,
        leaveTypeCode: "PAID",
        leaveTypeId: uuid,
        leaveTypeName: "年次有給休暇",
        reason: "私用のため",
        requestId: uuid,
        requestType: "leave",
      },
      tokyo,
    );

    expect(view.rows.find((row) => row.key === "days")?.lines).toEqual([
      "2026年12月21日(月) 全日",
      "2026年12月22日(火) 半日",
      "2026年12月23日(水) 全日",
    ]);
    expect(rowText(view)).toMatchObject({ 休暇種別: "年次有給休暇（PAID）", 合計: "2.5日" });
    expect(JSON.stringify(view)).not.toContain(uuid);
  });

  it("keeps undefined keys aside instead of guessing their meaning", () => {
    const view = approvalSnapshotView({ ...overtimeSnapshot, legacyFlag: true }, tokyo);

    expect(view.rows.map((row) => row.label)).not.toContain("legacyFlag");
    expect(view.extra).toEqual([{ key: "extra:legacyFlag", label: "legacyFlag", lines: ["はい"] }]);
  });

  it("uses the case request type for snapshots that do not record one", () => {
    const { requestType: _omitted, ...withoutType } = overtimeSnapshot;
    const view = approvalSnapshotView(withoutType, tokyo, "overtime");

    expect(rowText(view)).toMatchObject({ 区分: "残業", 予定時刻: "18:00〜19:00" });
  });

  it("finds the rows that changed between revisions", () => {
    const first = approvalSnapshotView(overtimeSnapshot, tokyo);
    const second = approvalSnapshotView(
      {
        ...overtimeSnapshot,
        plannedEndAt: "2026-12-21T10:30:00.000Z",
        plannedMinutes: 90,
        reason: "月末の締め作業（延長）",
      },
      tokyo,
    );

    expect([...changedSnapshotRowKeys(first, second)].sort()).toEqual([
      "plannedMinutes",
      "plannedTime",
      "reason",
    ]);
  });
});
