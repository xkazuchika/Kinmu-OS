import { and, asc, eq, gte, inArray, isNull, lt } from "drizzle-orm";

import { attendanceMonthRange } from "@/lib/attendance-closing";
import type { AppDatabase } from "@/lib/db/client";
import {
  absenceRecords,
  attendanceDays,
  attendanceEvents,
  dailyAttendanceSummaries,
  employees,
  leaveRequestDays,
  leaveRequests,
  organizations,
  workCalendarDateExceptions,
  workCalendarPatterns,
  workRules,
} from "@/lib/db/schema";
import { employmentPeriodsByEmployee, isEmployedOn } from "@/lib/employment";
import { overtimeReconciliationsForMonth } from "@/lib/overtime-reconciliation";
import { addDays, calculateLateNightMinutes, shiftIntervals } from "@/lib/time";

export type AttendanceOperationStatus =
  | "absence"
  | "conflict"
  | "leave_full"
  | "leave_half_worked"
  | "non_workday"
  | "open_punch"
  | "unresolved"
  | "worked";

export type OperationalAttendanceDay = Readonly<{
  absenceReason: string | null;
  attendanceDayId: string | null;
  attendanceStatus: "complete" | "open" | null;
  breakMinutes: number | null;
  calendarDayKind: "non_workday" | "workday";
  calendarLabel: string;
  calendarSource: string;
  displayName: string;
  employeeId: string;
  employeeNumber: string;
  /** Worked between 22:00 and 5:00; null until the shift is finished. */
  lateNightMinutes: number | null;
  leaveScheduledMinutes: number | null;
  leaveTypeCode: string | null;
  leaveTypeName: string | null;
  leaveUnits: number | null;
  /** Started without 退勤, whatever the day conflicts with; the closing check counts the same days. */
  openPunch: boolean;
  operationalStatus: AttendanceOperationStatus;
  overtimeMinutes: number | null;
  overtimeActualMinutes: number | null;
  overtimeBlockClose: boolean;
  overtimeDifferenceMinutes: number | null;
  overtimePolicyId: string | null;
  overtimeReconciliationStatus:
    | "exceeded_request"
    | "no_actual"
    | "unapproved_actual"
    | "under_request"
    | "within_request"
    | null;
  overtimeRequestIds: string[];
  overtimeRequestKind: "holiday_work" | "overtime" | null;
  overtimeRequestedMinutes: number | null;
  scheduledMinutes: number;
  workedMinutes: number | null;
  workDate: string;
  workRuleId: string | null;
  workRuleName: string | null;
}>;

/** Approved leave in days: a full day counts as 1 and a worked half day as 0.5. */
export function countLeaveDays(
  days: ReadonlyArray<Pick<OperationalAttendanceDay, "leaveUnits" | "operationalStatus">>,
) {
  const units = days
    .filter(
      (day) =>
        day.operationalStatus === "leave_full" || day.operationalStatus === "leave_half_worked",
    )
    .reduce((sum, day) => sum + (day.leaveUnits ?? 0), 0);
  return units / 2;
}

export function totalLateNightMinutes(
  days: ReadonlyArray<Pick<OperationalAttendanceDay, "lateNightMinutes">>,
) {
  return days.reduce((sum, day) => sum + (day.lateNightMinutes ?? 0), 0);
}

function dateList(from: string, to: string) {
  const dates: string[] = [];
  for (let date = from; date < to; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

const workdayKeyByDay = [
  "sundayWorkday",
  "mondayWorkday",
  "tuesdayWorkday",
  "wednesdayWorkday",
  "thursdayWorkday",
  "fridayWorkday",
  "saturdayWorkday",
] as const;

export async function projectOperationalAttendanceMonth(
  db: Pick<AppDatabase, "select">,
  input: { employeeIds?: string[]; month: string; organizationId: string },
) {
  const range = attendanceMonthRange(input.month);
  const employeeConditions = [eq(employees.organizationId, input.organizationId)];
  if (input.employeeIds?.length) employeeConditions.push(inArray(employees.id, input.employeeIds));
  const employeeRows = await db
    .select()
    .from(employees)
    .where(and(...employeeConditions))
    .orderBy(asc(employees.employeeNumber));
  if (!employeeRows.length) return [];
  const employeeIds = employeeRows.map((employee) => employee.id);

  const [
    organizationRows,
    periodsByEmployee,
    patterns,
    exceptions,
    rules,
    dayRows,
    eventRows,
    leaveRows,
    absences,
  ] = await Promise.all([
    db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1),
    employmentPeriodsByEmployee(db, employeeIds),
    db
      .select()
      .from(workCalendarPatterns)
      .where(
        and(
          eq(workCalendarPatterns.organizationId, input.organizationId),
          eq(workCalendarPatterns.status, "active"),
          lt(workCalendarPatterns.effectiveFrom, range.to),
        ),
      )
      .orderBy(asc(workCalendarPatterns.effectiveFrom), asc(workCalendarPatterns.createdAt)),
    db
      .select()
      .from(workCalendarDateExceptions)
      .where(
        and(
          eq(workCalendarDateExceptions.organizationId, input.organizationId),
          eq(workCalendarDateExceptions.active, true),
          gte(workCalendarDateExceptions.calendarDate, range.from),
          lt(workCalendarDateExceptions.calendarDate, range.to),
        ),
      ),
    db
      .select()
      .from(workRules)
      .where(
        and(
          eq(workRules.organizationId, input.organizationId),
          lt(workRules.effectiveFrom, range.to),
        ),
      )
      .orderBy(asc(workRules.effectiveFrom), asc(workRules.createdAt)),
    db
      .select({
        breakMinutes: dailyAttendanceSummaries.breakMinutes,
        employeeId: attendanceDays.employeeId,
        id: attendanceDays.id,
        overtimeMinutes: dailyAttendanceSummaries.overtimeMinutes,
        scheduledMinutes: attendanceDays.scheduledMinutes,
        status: attendanceDays.status,
        workDate: attendanceDays.workDate,
        workedMinutes: dailyAttendanceSummaries.workedMinutes,
        workRuleId: attendanceDays.workRuleId,
      })
      .from(attendanceDays)
      .leftJoin(
        dailyAttendanceSummaries,
        eq(dailyAttendanceSummaries.attendanceDayId, attendanceDays.id),
      )
      .where(
        and(
          eq(attendanceDays.organizationId, input.organizationId),
          inArray(attendanceDays.employeeId, employeeIds),
          gte(attendanceDays.workDate, range.from),
          lt(attendanceDays.workDate, range.to),
        ),
      ),
    db
      .select({
        attendanceDayId: attendanceEvents.attendanceDayId,
        occurredAt: attendanceEvents.occurredAt,
        type: attendanceEvents.type,
      })
      .from(attendanceEvents)
      .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
      .where(
        and(
          eq(attendanceEvents.organizationId, input.organizationId),
          inArray(attendanceEvents.employeeId, employeeIds),
          isNull(attendanceEvents.supersededByCorrectionRequestId),
          gte(attendanceDays.workDate, range.from),
          lt(attendanceDays.workDate, range.to),
        ),
      )
      .orderBy(asc(attendanceEvents.occurredAt)),
    db
      .select({
        employeeId: leaveRequests.employeeId,
        leaveTypeCode: leaveRequests.leaveTypeCode,
        leaveTypeName: leaveRequests.leaveTypeName,
        scheduledMinutes: leaveRequestDays.scheduledMinutes,
        units: leaveRequestDays.units,
        workDate: leaveRequestDays.workDate,
      })
      .from(leaveRequestDays)
      .innerJoin(leaveRequests, eq(leaveRequests.id, leaveRequestDays.requestId))
      .where(
        and(
          eq(leaveRequests.organizationId, input.organizationId),
          inArray(leaveRequests.employeeId, employeeIds),
          eq(leaveRequests.status, "approved"),
          gte(leaveRequestDays.workDate, range.from),
          lt(leaveRequestDays.workDate, range.to),
        ),
      ),
    db
      .select()
      .from(absenceRecords)
      .where(
        and(
          eq(absenceRecords.organizationId, input.organizationId),
          inArray(absenceRecords.employeeId, employeeIds),
          isNull(absenceRecords.revokedAt),
          gte(absenceRecords.workDate, range.from),
          lt(absenceRecords.workDate, range.to),
        ),
      ),
  ]);
  if (!organizationRows[0]) return [];
  const { timezone } = organizationRows[0];

  const exceptionsByKey = new Map(
    exceptions.map((exception) => [
      `${exception.employeeId ?? "company"}:${exception.calendarDate}`,
      exception,
    ]),
  );
  const dayByKey = new Map(dayRows.map((day) => [`${day.employeeId}:${day.workDate}`, day]));
  const eventsByDay = new Map<string, typeof eventRows>();
  for (const event of eventRows) {
    const events = eventsByDay.get(event.attendanceDayId);
    if (events) events.push(event);
    else eventsByDay.set(event.attendanceDayId, [event]);
  }
  const leaveByKey = new Map(leaveRows.map((row) => [`${row.employeeId}:${row.workDate}`, row]));
  const absenceByKey = new Map(absences.map((row) => [`${row.employeeId}:${row.workDate}`, row]));
  const dates = dateList(range.from, range.to);
  const projected: OperationalAttendanceDay[] = [];

  for (const employee of employeeRows) {
    for (const workDate of dates) {
      const pattern = patterns.filter((candidate) => candidate.effectiveFrom <= workDate).at(-1);
      const attendance = dayByKey.get(`${employee.id}:${workDate}`);
      const leave = leaveByKey.get(`${employee.id}:${workDate}`);
      const absence = absenceByKey.get(`${employee.id}:${workDate}`);
      const events = attendance ? (eventsByDay.get(attendance.id) ?? []) : [];
      const eventCount = events.length;
      const employed = isEmployedOn(employee, periodsByEmployee.get(employee.id) ?? [], workDate);
      // Punches are facts: a day that has some is never left out of the month.
      if (!employed && eventCount === 0 && (pattern || (!attendance && !leave && !absence))) {
        continue;
      }
      const employeeException = exceptionsByKey.get(`${employee.id}:${workDate}`);
      const companyException = exceptionsByKey.get(`company:${workDate}`);
      const exception = employeeException ?? companyException;
      const weekday = new Date(`${workDate}T00:00:00.000Z`).getUTCDay();
      const weeklyWorkday = pattern ? pattern[workdayKeyByDay[weekday]] : false;
      const workday = exception ? exception.dayKind === "workday" : weeklyWorkday;
      const calendarSource = employeeException
        ? "employee_exception"
        : companyException
          ? "company_exception"
          : pattern
            ? "weekly_pattern"
            : "inactive_calendar";
      const calendarLabel =
        exception?.name ??
        (pattern
          ? weeklyWorkday
            ? "曜日パターン（勤務日）"
            : "曜日パターン（休日）"
          : "勤務カレンダー未有効");
      const matchingRules = rules.filter(
        (rule) =>
          rule.effectiveFrom <= workDate &&
          (rule.employeeId === employee.id || rule.employeeId === null),
      );
      const workRule =
        matchingRules.filter((rule) => rule.employeeId === employee.id).at(-1) ??
        matchingRules.filter((rule) => rule.employeeId === null).at(-1);
      if (!pattern && !attendance && !leave && !absence) continue;

      const completed = attendance?.status === "complete";
      const openPunch = Boolean(attendance && attendance.status === "open" && eventCount > 0);
      let operationalStatus: AttendanceOperationStatus;
      if (
        (leave?.units === 2 && eventCount > 0) ||
        (absence && (eventCount > 0 || leave)) ||
        (leave && !workday)
      ) {
        operationalStatus = "conflict";
      } else if (leave?.units === 2) {
        operationalStatus = "leave_full";
      } else if (leave?.units === 1 && completed) {
        operationalStatus = "leave_half_worked";
      } else if (leave?.units === 1) {
        operationalStatus = openPunch ? "open_punch" : "unresolved";
      } else if (absence) {
        operationalStatus = "absence";
      } else if (completed) {
        operationalStatus = "worked";
      } else if (openPunch) {
        operationalStatus = "open_punch";
      } else if (workday) {
        operationalStatus = "unresolved";
      } else {
        operationalStatus = eventCount > 0 ? "open_punch" : "non_workday";
      }

      projected.push({
        absenceReason: absence?.reason ?? null,
        attendanceDayId: attendance?.id ?? null,
        attendanceStatus: attendance?.status ?? null,
        breakMinutes: attendance?.breakMinutes ?? null,
        calendarDayKind: workday ? "workday" : "non_workday",
        calendarLabel,
        calendarSource,
        displayName: employee.displayName,
        employeeId: employee.id,
        employeeNumber: employee.employeeNumber,
        lateNightMinutes: completed
          ? calculateLateNightMinutes({ ...shiftIntervals(events), timezone })
          : null,
        leaveScheduledMinutes: leave?.scheduledMinutes ?? null,
        leaveTypeCode: leave?.leaveTypeCode ?? null,
        leaveTypeName: leave?.leaveTypeName ?? null,
        leaveUnits: leave?.units ?? null,
        openPunch,
        operationalStatus,
        overtimeMinutes: attendance?.overtimeMinutes ?? null,
        overtimeActualMinutes: null,
        overtimeBlockClose: false,
        overtimeDifferenceMinutes: null,
        overtimePolicyId: null,
        overtimeReconciliationStatus: null,
        overtimeRequestIds: [],
        overtimeRequestKind: null,
        overtimeRequestedMinutes: null,
        scheduledMinutes:
          calendarSource === "inactive_calendar"
            ? (attendance?.scheduledMinutes ?? 0)
            : workday
              ? (workRule?.dailyStandardMinutes ?? attendance?.scheduledMinutes ?? 0)
              : 0,
        workedMinutes: attendance?.workedMinutes ?? null,
        workDate,
        workRuleId: workRule?.id ?? attendance?.workRuleId ?? null,
        workRuleName: workRule?.name ?? null,
      });
    }
  }
  const reconciliations = await overtimeReconciliationsForMonth(db, {
    days: projected,
    month: input.month,
    organizationId: input.organizationId,
  });
  return projected.map((day) => {
    const reconciliation = reconciliations.get(`${day.employeeId}:${day.workDate}`);
    return reconciliation
      ? {
          ...day,
          overtimeActualMinutes: reconciliation.actualMinutes,
          overtimeBlockClose: reconciliation.blockClose,
          overtimeDifferenceMinutes: reconciliation.differenceMinutes,
          overtimePolicyId: reconciliation.policyId,
          overtimeReconciliationStatus: reconciliation.status,
          overtimeRequestIds: reconciliation.requestIds,
          overtimeRequestKind: reconciliation.kind,
          overtimeRequestedMinutes: reconciliation.requestedMinutes,
        }
      : day;
  });
}

export async function projectOperationalAttendanceDay(
  db: Pick<AppDatabase, "select">,
  input: { employeeId: string; organizationId: string; workDate: string },
) {
  const rows = await projectOperationalAttendanceMonth(db, {
    employeeIds: [input.employeeId],
    month: input.workDate.slice(0, 7),
    organizationId: input.organizationId,
  });
  return rows.find((row) => row.workDate === input.workDate) ?? null;
}
