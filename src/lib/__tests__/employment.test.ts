import { describe, expect, it } from "vitest";

import { employeeStatusText, hasLeft } from "@/lib/employee-status";
import {
  type EmploymentHistoryEntry,
  employmentPeriods,
  isEmployedOn as isEmployed,
} from "@/lib/employment";

type Step = [status: EmploymentHistoryEntry["status"], effectiveOn: string];

const history = (...steps: Step[]) =>
  steps.map(([status, effectiveOn], index) => ({
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
    effectiveOn,
    status,
  }));

/** The current record is what the last change leaves behind. */
function employedOn(steps: Step[], workDate: string, joinedOn = steps[0][1]) {
  const [status, effectiveOn] = steps.at(-1)!;
  return isEmployed(
    { joinedOn, leftOn: status === "terminated" ? effectiveOn : null, status },
    employmentPeriods(history(...steps)),
    workDate,
  );
}

describe("employment periods", () => {
  it("starts on the day of joining, also when activated on that day", () => {
    const steps: Step[] = [
      ["scheduled", "2026-11-02"],
      ["active", "2026-11-02"],
    ];
    expect(employedOn(steps, "2026-11-01")).toBe(false);
    expect(employedOn(steps, "2026-11-02")).toBe(true);
    expect(employedOn([["scheduled", "2026-11-02"]], "2026-11-02")).toBe(false);
  });

  it("includes the date of the termination and ends the day after", () => {
    const steps: Step[] = [
      ["active", "2026-04-01"],
      ["terminated", "2026-11-20"],
    ];
    expect(employedOn(steps, "2026-11-20")).toBe(true);
    expect(employedOn(steps, "2026-11-21")).toBe(false);
  });

  it("excludes only the leave of absence and keeps the days around it", () => {
    const steps: Step[] = [
      ["active", "2026-04-01"],
      ["on_leave", "2026-07-01"],
      ["active", "2026-08-01"],
    ];
    expect(
      ["2026-06-30", "2026-07-01", "2026-07-31", "2026-08-01"].map((date) =>
        employedOn(steps, date),
      ),
    ).toEqual([true, false, false, true]);
  });

  it("follows the last correction of a termination date, earlier or later", () => {
    const later: Step[] = [
      ["active", "2026-04-01"],
      ["terminated", "2026-11-20"],
      ["terminated", "2026-11-30"],
    ];
    expect(employedOn(later, "2026-11-30")).toBe(true);
    expect(employedOn(later, "2026-12-01")).toBe(false);
    const earlier: Step[] = [...later, ["terminated", "2026-11-10"]];
    expect(employedOn(earlier, "2026-11-10")).toBe(true);
    expect(employedOn(earlier, "2026-11-11")).toBe(false);
  });

  it("joins the periods when a termination is taken back and splits them on a rehire", () => {
    const left: Step[] = [
      ["active", "2026-04-01"],
      ["terminated", "2026-11-20"],
    ];
    const undone: Step[] = [...left, ["active", "2026-11-20"]];
    expect(["2026-11-20", "2026-11-21"].map((date) => employedOn(undone, date))).toEqual([
      true,
      true,
    ]);
    expect(employmentPeriods(history(...undone))).toEqual([
      { from: "2026-04-01", status: "active" },
    ]);
    const rehired: Step[] = [...left, ["active", "2027-02-01"]];
    expect(
      ["2026-11-20", "2026-11-21", "2027-01-31", "2027-02-01"].map((date) =>
        employedOn(rehired, date),
      ),
    ).toEqual([true, false, false, true]);
  });

  it("falls back to the record when there is no history", () => {
    const record = { joinedOn: "2026-04-01", leftOn: null, status: "active" as const };
    expect(isEmployed(record, [], "2026-05-01")).toBe(true);
    expect(isEmployed({ ...record, status: "on_leave" }, [], "2026-05-01")).toBe(false);
    const left = { ...record, leftOn: "2026-05-31", status: "terminated" as const };
    expect(isEmployed(left, [], "2026-05-31")).toBe(true);
    expect(isEmployed(left, [], "2026-06-01")).toBe(false);
  });

  it("names a termination that is still ahead", () => {
    const employee = { leftOn: "2026-12-31", status: "terminated" as const };
    expect(hasLeft(employee, "2026-12-31")).toBe(false);
    expect(employeeStatusText(employee, "2026-12-31")).toBe("退職予定（2026年12月31日(木)）");
    expect(hasLeft(employee, "2027-01-01")).toBe(true);
    expect(employeeStatusText(employee, "2027-01-01")).toBe("退職");
  });
});
