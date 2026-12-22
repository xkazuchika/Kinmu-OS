import { and, asc, eq } from "drizzle-orm";

import type { AppDatabase } from "@/lib/db/client";
import { leaveRequestDays, leaveRequests } from "@/lib/db/schema";
import type { WorkDate } from "@/lib/time";
import { resolveWorkSchedule } from "@/lib/work-calendar";

/** What an employee is scheduled to do on one calendar day, ready to be described on screen. */
export type TodaySchedule =
  | { kind: "calendar_inactive" | "no_employee" | "not_employed" }
  | { kind: "day_off"; name: string | null }
  | { kind: "leave"; leaveName: string }
  | { kind: "no_work_rule" }
  | {
      breakMinutes: number;
      endTime: string;
      halfDayLeaveName: string | null;
      kind: "work";
      /** The name of the calendar exception that makes this a workday. */
      name: string | null;
      scheduledMinutes: number;
      startTime: string;
    };

const FULL_DAY_UNITS = 2;

export async function getTodaySchedule(
  db: Pick<AppDatabase, "select">,
  input: Readonly<{ employeeId: string; organizationId: string; workDate: WorkDate }>,
): Promise<TodaySchedule> {
  const [schedule, leaves] = await Promise.all([
    resolveWorkSchedule(db, input),
    db
      .select({ name: leaveRequests.leaveTypeName, units: leaveRequestDays.units })
      .from(leaveRequestDays)
      .innerJoin(leaveRequests, eq(leaveRequests.id, leaveRequestDays.requestId))
      .where(
        and(
          eq(leaveRequests.organizationId, input.organizationId),
          eq(leaveRequests.employeeId, input.employeeId),
          eq(leaveRequests.status, "approved"),
          eq(leaveRequestDays.workDate, input.workDate),
        ),
      )
      .orderBy(asc(leaveRequests.leaveTypeName)),
  ]);

  if (schedule.calendarSource === "not_employed") return { kind: "not_employed" };
  if (schedule.calendarSource === "inactive_calendar") return { kind: "calendar_inactive" };

  const exceptionName =
    schedule.calendarSource === "weekly_pattern" ? null : schedule.calendarLabel;
  if (schedule.dayKind === "non_workday") return { kind: "day_off", name: exceptionName };

  const leaveName = [...new Set(leaves.map((leave) => leave.name))].join("・");
  if (leaves.reduce((total, leave) => total + leave.units, 0) >= FULL_DAY_UNITS) {
    return { kind: "leave", leaveName };
  }
  if (!schedule.scheduledStartTime || !schedule.scheduledEndTime) return { kind: "no_work_rule" };

  return {
    breakMinutes: schedule.scheduledBreakMinutes,
    endTime: schedule.scheduledEndTime,
    halfDayLeaveName: leaveName || null,
    kind: "work",
    name: exceptionName,
    scheduledMinutes: schedule.scheduledMinutes,
    startTime: schedule.scheduledStartTime,
  };
}
