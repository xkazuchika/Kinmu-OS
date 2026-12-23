import { and, asc, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";

import type { SessionActor } from "@/lib/authorization";
import { projectOperationalAttendanceMonth } from "@/lib/attendance-operations";
import type { AttendanceOperationStatus } from "@/lib/attendance-operations";
import type { AppDatabase } from "@/lib/db/client";
import {
  attendanceDays,
  attendanceCorrectionRequests,
  attendanceEventType,
  attendanceEvents,
  dailyAttendanceSummaries,
  departments,
  employeeDepartments,
  employees,
  leaveRequestDays,
  leaveRequests,
  overtimeWorkRequests,
  organizations,
} from "@/lib/db/schema";
import { assertEmployedOn } from "@/lib/employees";
import { employedOn } from "@/lib/employment";
import { calculateDailyMinutes, monthDateRange, workDateFor, type WorkDate } from "@/lib/time";
import { findEffectiveWorkRule } from "@/lib/db/work-rules";
import { resolveWorkSchedule } from "@/lib/work-calendar";
import {
  assertAttendanceMonthOpen,
  getAttendanceMonthStatus,
  listClosedAttendanceSnapshots,
  lockAttendanceMonth,
} from "@/lib/attendance-closing";

export type PunchType = (typeof attendanceEventType.enumValues)[number];
type QueryDatabase = Pick<AppDatabase, "select">;
type MutationDatabase = Pick<AppDatabase, "delete" | "insert" | "update">;

export type AttendanceEventRecord = {
  correctionRequestId?: string | null;
  id?: string;
  occurredAt: Date;
  source?: string;
  type: PunchType;
};

export class AttendanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttendanceError";
  }
}

export function validateAttendanceEventSequence(
  events: ReadonlyArray<AttendanceEventRecord>,
  options: { allowOpenBreak?: boolean } = {},
): PunchType | "none" {
  let state: PunchType | "none" = "none";
  let previousTime = Number.NEGATIVE_INFINITY;

  for (const event of events) {
    if (!attendanceEventType.enumValues.includes(event.type)) {
      throw new AttendanceError("打刻種別が正しくありません。");
    }
    const time = event.occurredAt.getTime();
    if (!Number.isFinite(time)) {
      throw new AttendanceError("打刻時刻が正しくありません。");
    }
    if (time <= previousTime) {
      throw new AttendanceError("打刻時刻は前の記録より後にしてください。");
    }
    if (!nextActions[state].includes(event.type)) {
      throw new AttendanceError("出勤・休憩・退勤の順序が正しくありません。");
    }
    state = event.type;
    previousTime = time;
  }

  if (state === "break_start" && !options.allowOpenBreak) {
    throw new AttendanceError("休憩開始には対応する休憩終了が必要です。");
  }

  return state;
}

export async function effectiveAttendanceEvents(db: QueryDatabase, attendanceDayId: string) {
  return db
    .select({
      correctionRequestId: attendanceEvents.correctionRequestId,
      id: attendanceEvents.id,
      occurredAt: attendanceEvents.occurredAt,
      source: attendanceEvents.source,
      type: attendanceEvents.type,
    })
    .from(attendanceEvents)
    .where(
      and(
        eq(attendanceEvents.attendanceDayId, attendanceDayId),
        isNull(attendanceEvents.supersededByCorrectionRequestId),
      ),
    )
    .orderBy(asc(attendanceEvents.occurredAt));
}

/**
 * Starts the record of a day. Its scheduled minutes come from the calendar, so a day off has none
 * and all work on it is overtime; without an active calendar the work rule applies to every day.
 */
export async function createAttendanceDay(
  db: QueryDatabase & MutationDatabase,
  input: Readonly<{ employeeId: string; organizationId: string; workDate: WorkDate }>,
) {
  const schedule = await resolveWorkSchedule(db, input);
  const legacyRule =
    schedule.calendarSource === "inactive_calendar"
      ? await findEffectiveWorkRule(db, input)
      : undefined;
  const [day] = await db
    .insert(attendanceDays)
    .values({
      ...input,
      scheduledMinutes: legacyRule?.dailyStandardMinutes ?? schedule.scheduledMinutes,
      workRuleId: legacyRule?.id ?? schedule.workRuleId ?? undefined,
    })
    .returning();
  return day;
}

export async function recomputeAttendanceDay(
  db: QueryDatabase & MutationDatabase,
  day: typeof attendanceDays.$inferSelect,
  events: ReadonlyArray<AttendanceEventRecord>,
) {
  const state = validateAttendanceEventSequence(events, { allowOpenBreak: true });
  const completed = state === "clock_out";
  const now = new Date();

  await db
    .update(attendanceDays)
    .set({ status: completed ? "complete" : "open", updatedAt: now })
    .where(eq(attendanceDays.id, day.id));

  if (!completed) {
    await db
      .delete(dailyAttendanceSummaries)
      .where(eq(dailyAttendanceSummaries.attendanceDayId, day.id));
    return { state, status: "open" as const };
  }

  const breaks: Array<{ endedAt: Date; startedAt: Date }> = [];
  let breakStart: Date | undefined;
  for (const event of events) {
    if (event.type === "break_start") breakStart = event.occurredAt;
    if (event.type === "break_end" && breakStart) {
      breaks.push({ endedAt: event.occurredAt, startedAt: breakStart });
      breakStart = undefined;
    }
  }
  const minutes = calculateDailyMinutes({
    breaks,
    clockInAt: events.find((event) => event.type === "clock_in")?.occurredAt,
    clockOutAt: events.find((event) => event.type === "clock_out")?.occurredAt,
    scheduledMinutes: day.scheduledMinutes,
  });
  await db
    .insert(dailyAttendanceSummaries)
    .values({ attendanceDayId: day.id, ...minutes, status: "complete" })
    .onConflictDoUpdate({
      target: dailyAttendanceSummaries.attendanceDayId,
      set: { ...minutes, computedAt: now, status: "complete" },
    });

  return { minutes, state, status: "complete" as const };
}

function monthRange(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new AttendanceError("対象月が正しくありません。");
  return monthDateRange(month);
}

export async function getMonthlyAttendance(db: AppDatabase, actor: SessionActor, month: string) {
  const [employee] = await db
    .select({ id: employees.id, timezone: organizations.timezone })
    .from(employees)
    .innerJoin(organizations, eq(organizations.id, employees.organizationId))
    .where(
      and(eq(employees.organizationId, actor.organizationId), eq(employees.userId, actor.userId)),
    )
    .limit(1);
  if (!employee) throw new AttendanceError("従業員情報が紐付いていません。");
  const closed = await listClosedAttendanceSnapshots(db, actor.organizationId, month);
  if (closed) {
    const days = closed.rows
      .filter((row) => row.employeeId === employee.id)
      .slice()
      .reverse()
      .map((row) => ({
        breakMinutes: row.breakMinutes,
        correction: null,
        events: [],
        id: row.attendanceDayId ?? row.id,
        isCorrected: row.isCorrected,
        absenceReason: row.absenceReason,
        calendarDayKind:
          row.overtimeRequestKind === "holiday_work" || row.scheduledMinutes === 0
            ? ("non_workday" as const)
            : ("workday" as const),
        calendarLabel: row.calendarLabel ?? "締め時の勤務予定",
        calendarSource: row.calendarSource ?? "closed_snapshot",
        leaveScheduledMinutes: row.leaveScheduledMinutes,
        leaveTypeCode: row.leaveTypeCode,
        leaveTypeName: row.leaveTypeName,
        leaveUnits: row.leaveUnits,
        operationalStatus:
          row.operationalStatus ?? (row.status === "open" ? "open_punch" : "worked"),
        overtimeMinutes: row.overtimeMinutes,
        overtimeActualMinutes: row.overtimeActualMinutes,
        overtimeBlockClose: false,
        overtimeDifferenceMinutes: row.overtimeDifferenceMinutes,
        overtimePolicyId: row.overtimePolicyId,
        overtimeReconciliationStatus: row.overtimeReconciliationStatus,
        overtimeRequestIds: row.overtimeRequestIds,
        overtimeRequestKind: row.overtimeRequestKind,
        overtimeRequestedMinutes: row.overtimeRequestedMinutes,
        scheduledMinutes: row.scheduledMinutes,
        status: row.status,
        workDate: row.workDate,
        workedMinutes: row.workedMinutes,
      }));
    return {
      closure: closed.state,
      days,
      timezone: employee.timezone,
      totals: days.reduce(
        (total, day) => ({
          overtimeMinutes: total.overtimeMinutes + (day.overtimeMinutes ?? 0),
          scheduledMinutes: total.scheduledMinutes + day.scheduledMinutes,
          workedMinutes: total.workedMinutes + (day.workedMinutes ?? 0),
        }),
        { overtimeMinutes: 0, scheduledMinutes: 0, workedMinutes: 0 },
      ),
    };
  }
  const range = monthRange(month);
  const [dayRows, eventRows, correctionRows, projectedRows] = await Promise.all([
    db
      .select({
        breakMinutes: dailyAttendanceSummaries.breakMinutes,
        id: attendanceDays.id,
        isCorrected: sql<boolean>`exists (
          select 1 from ${attendanceEvents}
          where ${attendanceEvents.attendanceDayId} = ${attendanceDays.id}
            and ${attendanceEvents.correctionRequestId} is not null
            and ${attendanceEvents.supersededByCorrectionRequestId} is null
        )`,
        overtimeMinutes: dailyAttendanceSummaries.overtimeMinutes,
        scheduledMinutes: attendanceDays.scheduledMinutes,
        status: attendanceDays.status,
        workDate: attendanceDays.workDate,
        workedMinutes: dailyAttendanceSummaries.workedMinutes,
      })
      .from(attendanceDays)
      .leftJoin(
        dailyAttendanceSummaries,
        eq(dailyAttendanceSummaries.attendanceDayId, attendanceDays.id),
      )
      .where(
        and(
          eq(attendanceDays.employeeId, employee.id),
          gte(attendanceDays.workDate, range.from),
          lt(attendanceDays.workDate, range.to),
        ),
      )
      .orderBy(desc(attendanceDays.workDate)),
    db
      .select({
        attendanceDayId: attendanceEvents.attendanceDayId,
        id: attendanceEvents.id,
        occurredAt: attendanceEvents.occurredAt,
        type: attendanceEvents.type,
      })
      .from(attendanceEvents)
      .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
      .where(
        and(
          eq(attendanceDays.employeeId, employee.id),
          gte(attendanceDays.workDate, range.from),
          lt(attendanceDays.workDate, range.to),
          isNull(attendanceEvents.supersededByCorrectionRequestId),
        ),
      )
      .orderBy(asc(attendanceEvents.occurredAt)),
    db
      .select({
        id: attendanceCorrectionRequests.id,
        status: attendanceCorrectionRequests.status,
        workDate: attendanceCorrectionRequests.workDate,
      })
      .from(attendanceCorrectionRequests)
      .where(
        and(
          eq(attendanceCorrectionRequests.employeeId, employee.id),
          gte(attendanceCorrectionRequests.workDate, range.from),
          lt(attendanceCorrectionRequests.workDate, range.to),
        ),
      )
      .orderBy(desc(attendanceCorrectionRequests.createdAt)),
    projectOperationalAttendanceMonth(db, {
      employeeIds: [employee.id],
      month,
      organizationId: actor.organizationId,
    }),
  ]);
  const eventsByDay = new Map<string, typeof eventRows>();
  for (const event of eventRows) {
    const events = eventsByDay.get(event.attendanceDayId) ?? [];
    events.push(event);
    eventsByDay.set(event.attendanceDayId, events);
  }
  const latestCorrectionByDate = new Map<string, (typeof correctionRows)[number]>();
  for (const correction of correctionRows) {
    if (!latestCorrectionByDate.has(correction.workDate)) {
      latestCorrectionByDate.set(correction.workDate, correction);
    }
  }
  const existingById = new Map(dayRows.map((day) => [day.id, day]));
  const days = projectedRows
    .slice()
    .reverse()
    .map((day) => ({
      ...day,
      id: day.attendanceDayId ?? `${day.employeeId}:${day.workDate}`,
      isCorrected: day.attendanceDayId
        ? (existingById.get(day.attendanceDayId)?.isCorrected ?? false)
        : false,
      status:
        day.attendanceStatus ??
        (day.operationalStatus === "open_punch" ||
        day.operationalStatus === "unresolved" ||
        day.operationalStatus === "conflict"
          ? ("open" as const)
          : ("complete" as const)),
      correction: latestCorrectionByDate.get(day.workDate) ?? null,
      events: (day.attendanceDayId ? (eventsByDay.get(day.attendanceDayId) ?? []) : []).map(
        (event) => ({
          id: event.id,
          occurredAt: event.occurredAt.toISOString(),
          type: event.type,
        }),
      ),
    }));
  return {
    closure: await getAttendanceMonthStatus(db, actor.organizationId, month),
    days,
    timezone: employee.timezone,
    totals: days.reduce(
      (total, day) => ({
        overtimeMinutes: total.overtimeMinutes + (day.overtimeMinutes ?? 0),
        scheduledMinutes: total.scheduledMinutes + day.scheduledMinutes,
        workedMinutes: total.workedMinutes + (day.workedMinutes ?? 0),
      }),
      { overtimeMinutes: 0, scheduledMinutes: 0, workedMinutes: 0 },
    ),
  };
}

export async function listManagedAttendance(
  db: AppDatabase,
  input: {
    departmentId?: string;
    employeeId?: string;
    month: string;
    openOnly?: boolean;
    operationalStatuses?: AttendanceOperationStatus[];
    overtimeRequestStatuses?: Array<"approved" | "cancelled" | "pending" | "rejected" | "returned">;
    overtimeReconciliationStatuses?: Array<
      "exceeded_request" | "no_actual" | "unapproved_actual" | "under_request" | "within_request"
    >;
    organizationId: string;
  },
) {
  const range = monthRange(input.month);
  const requestRows = await db
    .select({
      employeeId: overtimeWorkRequests.employeeId,
      id: overtimeWorkRequests.id,
      kind: overtimeWorkRequests.kind,
      status: overtimeWorkRequests.status,
      workDate: overtimeWorkRequests.workDate,
    })
    .from(overtimeWorkRequests)
    .where(
      and(
        eq(overtimeWorkRequests.organizationId, input.organizationId),
        gte(overtimeWorkRequests.workDate, range.from),
        lt(overtimeWorkRequests.workDate, range.to),
      ),
    )
    .orderBy(asc(overtimeWorkRequests.createdAt));
  const requestsByDay = new Map<string, Array<(typeof requestRows)[number]>>();
  for (const request of requestRows) {
    const key = `${request.employeeId}:${request.workDate}`;
    requestsByDay.set(key, [...(requestsByDay.get(key) ?? []), request]);
  }
  const requestSummary = (employeeId: string, workDate: string) => {
    const requests = requestsByDay.get(`${employeeId}:${workDate}`) ?? [];
    return {
      overtimeApplicationIds: requests.map((request) => request.id),
      overtimeApplicationKinds: [...new Set(requests.map((request) => request.kind))],
      overtimeApplicationStatuses: [...new Set(requests.map((request) => request.status))],
    };
  };
  const matchesRequestStatus = (employeeId: string, workDate: string) =>
    !input.overtimeRequestStatuses?.length ||
    (requestsByDay.get(`${employeeId}:${workDate}`) ?? []).some((request) =>
      input.overtimeRequestStatuses?.includes(request.status),
    );
  const closed = await listClosedAttendanceSnapshots(db, input.organizationId, input.month);
  if (closed) {
    return closed.rows
      .filter((row) => !input.departmentId || row.departmentId === input.departmentId)
      .filter((row) => !input.employeeId || row.employeeId === input.employeeId)
      .filter((row) => matchesRequestStatus(row.employeeId, row.workDate))
      .filter((row) => !input.openOnly || row.status === "open")
      .filter(
        (row) =>
          !input.operationalStatuses?.length ||
          (row.operationalStatus !== null &&
            input.operationalStatuses.includes(row.operationalStatus)),
      )
      .filter(
        (row) =>
          !input.overtimeReconciliationStatuses?.length ||
          (row.overtimeReconciliationStatus !== null &&
            input.overtimeReconciliationStatuses.includes(row.overtimeReconciliationStatus)),
      )
      .slice()
      .reverse()
      .map((row) => ({
        ...requestSummary(row.employeeId, row.workDate),
        departmentName: row.departmentName ?? "—",
        displayName: row.displayName,
        employeeNumber: row.employeeNumber,
        employeeId: row.employeeId,
        isCorrected: row.isCorrected,
        absenceReason: row.absenceReason,
        calendarDayKind:
          row.overtimeRequestKind === "holiday_work" || row.scheduledMinutes === 0
            ? ("non_workday" as const)
            : ("workday" as const),
        calendarLabel: row.calendarLabel ?? "締め時の勤務予定",
        calendarSource: row.calendarSource ?? "closed_snapshot",
        leaveScheduledMinutes: row.leaveScheduledMinutes,
        leaveTypeCode: row.leaveTypeCode,
        leaveTypeName: row.leaveTypeName,
        leaveUnits: row.leaveUnits,
        operationalStatus:
          row.operationalStatus ?? (row.status === "open" ? "open_punch" : "worked"),
        overtimeMinutes: row.overtimeMinutes,
        overtimeActualMinutes: row.overtimeActualMinutes,
        overtimeBlockClose: false,
        overtimeDifferenceMinutes: row.overtimeDifferenceMinutes,
        overtimePolicyId: row.overtimePolicyId,
        overtimeReconciliationStatus: row.overtimeReconciliationStatus,
        overtimeRequestIds: row.overtimeRequestIds,
        overtimeRequestKind: row.overtimeRequestKind,
        overtimeRequestedMinutes: row.overtimeRequestedMinutes,
        scheduledMinutes: row.scheduledMinutes,
        status: row.status,
        workDate: row.workDate,
        workedMinutes: row.workedMinutes,
      }));
  }
  const [projected, affiliations, correctedRows] = await Promise.all([
    projectOperationalAttendanceMonth(db, {
      employeeIds: input.employeeId ? [input.employeeId] : undefined,
      month: input.month,
      organizationId: input.organizationId,
    }),
    db
      .select({
        departmentId: departments.id,
        departmentName: departments.name,
        employeeId: employeeDepartments.employeeId,
      })
      .from(employeeDepartments)
      .innerJoin(departments, eq(departments.id, employeeDepartments.departmentId))
      .innerJoin(employees, eq(employees.id, employeeDepartments.employeeId))
      .where(
        and(
          eq(employees.organizationId, input.organizationId),
          eq(employeeDepartments.isPrimary, true),
          isNull(employeeDepartments.endedOn),
        ),
      ),
    db
      .select({ attendanceDayId: attendanceEvents.attendanceDayId })
      .from(attendanceEvents)
      .where(
        and(
          eq(attendanceEvents.organizationId, input.organizationId),
          sql`${attendanceEvents.correctionRequestId} IS NOT NULL`,
          isNull(attendanceEvents.supersededByCorrectionRequestId),
        ),
      )
      .groupBy(attendanceEvents.attendanceDayId),
  ]);
  const affiliationByEmployee = new Map(affiliations.map((row) => [row.employeeId, row]));
  const corrected = new Set(correctedRows.map((row) => row.attendanceDayId));
  return projected
    .filter((day) => {
      const affiliation = affiliationByEmployee.get(day.employeeId);
      return !input.departmentId || affiliation?.departmentId === input.departmentId;
    })
    .filter(
      (day) =>
        !input.openOnly ||
        day.operationalStatus === "open_punch" ||
        day.operationalStatus === "unresolved" ||
        day.operationalStatus === "conflict",
    )
    .filter(
      (day) =>
        !input.operationalStatuses?.length ||
        input.operationalStatuses.includes(day.operationalStatus),
    )
    .filter(
      (day) =>
        !input.overtimeReconciliationStatuses?.length ||
        (day.overtimeReconciliationStatus !== null &&
          input.overtimeReconciliationStatuses.includes(day.overtimeReconciliationStatus)),
    )
    .filter((day) => matchesRequestStatus(day.employeeId, day.workDate))
    .map((day) => ({
      ...day,
      ...requestSummary(day.employeeId, day.workDate),
      departmentName: affiliationByEmployee.get(day.employeeId)?.departmentName ?? "—",
      isCorrected: day.attendanceDayId ? corrected.has(day.attendanceDayId) : false,
      status:
        day.attendanceStatus ??
        (day.operationalStatus === "open_punch" ||
        day.operationalStatus === "unresolved" ||
        day.operationalStatus === "conflict"
          ? ("open" as const)
          : ("complete" as const)),
    }))
    .sort(
      (left, right) =>
        right.workDate.localeCompare(left.workDate) ||
        left.displayName.localeCompare(right.displayName),
    );
}

const nextActions: Record<PunchType | "none", PunchType[]> = {
  break_end: ["break_start", "clock_out"],
  break_start: ["break_end"],
  clock_in: ["break_start", "clock_out"],
  clock_out: [],
  none: ["clock_in"],
};

const stateLabels: Record<PunchType | "none", string> = {
  break_end: "勤務中",
  break_start: "休憩中",
  clock_in: "勤務中",
  clock_out: "退勤済み",
  none: "未出勤",
};

/** The longest shift a punch or a correction can end; anything longer is a mistake, not work. */
export const MAX_SHIFT_MS = 24 * 60 * 60 * 1000;

async function attendanceContext(db: AppDatabase, actor: SessionActor, instant: Date) {
  const [context] = await db
    .select({
      id: employees.id,
      joinedOn: employees.joinedOn,
      leftOn: employees.leftOn,
      status: employees.status,
      timezone: organizations.timezone,
    })
    .from(employees)
    .innerJoin(organizations, eq(organizations.id, employees.organizationId))
    .where(
      and(eq(employees.organizationId, actor.organizationId), eq(employees.userId, actor.userId)),
    )
    .limit(1);

  if (!context) throw new AttendanceError("従業員情報が紐付いていません。");
  return { ...context, today: workDateFor(instant, context.timezone) };
}

async function attendanceDayOn(db: QueryDatabase, employeeId: string, workDate: string) {
  const [day] = await db
    .select()
    .from(attendanceDays)
    .where(and(eq(attendanceDays.employeeId, employeeId), eq(attendanceDays.workDate, workDate)))
    .limit(1);
  return day;
}

/** The latest earlier day that was started and not finished, as in a night shift or a forgotten 退勤. */
async function unfinishedDayBefore(db: QueryDatabase, employeeId: string, today: string) {
  const [row] = await db
    .select({ day: attendanceDays })
    .from(attendanceDays)
    .innerJoin(
      attendanceEvents,
      and(
        eq(attendanceEvents.attendanceDayId, attendanceDays.id),
        isNull(attendanceEvents.supersededByCorrectionRequestId),
      ),
    )
    .where(
      and(
        eq(attendanceDays.employeeId, employeeId),
        eq(attendanceDays.status, "open"),
        lt(attendanceDays.workDate, today),
      ),
    )
    .orderBy(desc(attendanceDays.workDate))
    .limit(1);
  return row?.day;
}

async function stateForDay(db: QueryDatabase, day: typeof attendanceDays.$inferSelect | undefined) {
  const events = day ? await effectiveAttendanceEvents(db, day.id) : [];
  const lastType = events.at(-1)?.type ?? "none";

  return {
    actions: nextActions[lastType],
    events,
    state: lastType,
    stateLabel: stateLabels[lastType],
  };
}

function shiftExceedsLimit(events: ReadonlyArray<AttendanceEventRecord>, instant: Date) {
  return Boolean(events[0] && instant.getTime() - events[0].occurredAt.getTime() > MAX_SHIFT_MS);
}

async function attendanceStateFor(
  db: QueryDatabase,
  context: Awaited<ReturnType<typeof attendanceContext>>,
  organizationId: string,
  instant: Date,
) {
  const today = await stateForDay(db, await attendanceDayOn(db, context.id, context.today));
  const canStartToday = await employedOn(db, context, context.today);
  const unfinished = today.events.length
    ? undefined
    : await unfinishedDayBefore(db, context.id, context.today);
  let previous;
  if (unfinished) {
    const state = await stateForDay(db, unfinished);
    const schedule = await resolveWorkSchedule(db, {
      employeeId: context.id,
      organizationId,
      workDate: unfinished.workDate as WorkDate,
    });
    previous = {
      ...state,
      actions: shiftExceedsLimit(state.events, instant) ? [] : state.actions,
      /** The shift is meant to end on the next day, so finishing it is the likely next step. */
      overnight: Boolean(
        schedule.scheduledStartTime &&
        schedule.scheduledEndTime &&
        schedule.scheduledEndTime <= schedule.scheduledStartTime,
      ),
      workDate: unfinished.workDate,
    };
  }
  return {
    ...today,
    ...(today.events.length || canStartToday ? {} : { actions: [], stateLabel: "在籍期間外" }),
    employeeId: context.id,
    previous,
    workDate: context.today,
  };
}

export async function getAttendanceState(
  db: AppDatabase,
  actor: SessionActor,
  instant = new Date(),
) {
  const context = await attendanceContext(db, actor, instant);
  return attendanceStateFor(db, context, actor.organizationId, instant);
}

/**
 * Records a punch on today or, when `workDate` names it, on the unfinished earlier day.
 * Without a `workDate`, 出勤 starts today and anything else continues the unfinished day.
 */
export async function punchAttendance(
  db: AppDatabase,
  actor: SessionActor,
  input: { occurredAt?: Date; type: string; workDate?: string },
) {
  if (!attendanceEventType.enumValues.includes(input.type as PunchType)) {
    throw new AttendanceError("打刻種別が正しくありません。");
  }
  const type = input.type as PunchType;
  const occurredAt = input.occurredAt ?? new Date();
  const context = await attendanceContext(db, actor, occurredAt);
  const before = await attendanceStateFor(db, context, actor.organizationId, occurredAt);
  const workDate =
    input.workDate ??
    (type !== "clock_in" && before.previous ? before.previous.workDate : context.today);
  if (workDate !== context.today && workDate !== before.previous?.workDate) {
    throw new AttendanceError(
      "この勤務日には打刻できません。画面を更新して、対象の勤務日を確認してください。",
    );
  }
  await assertEmployedOn(db, context, workDate);

  return db.transaction(async (transaction) => {
    await lockAttendanceMonth(transaction, actor.organizationId, workDate.slice(0, 7));
    await assertAttendanceMonthOpen(transaction, actor.organizationId, workDate);
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${context.id}:${workDate}`}))`,
    );
    const [fullDayLeave] = await transaction
      .select({ requestId: leaveRequests.id })
      .from(leaveRequestDays)
      .innerJoin(leaveRequests, eq(leaveRequests.id, leaveRequestDays.requestId))
      .where(
        and(
          eq(leaveRequests.organizationId, actor.organizationId),
          eq(leaveRequests.employeeId, context.id),
          eq(leaveRequests.status, "approved"),
          eq(leaveRequestDays.workDate, workDate),
          eq(leaveRequestDays.units, 2),
        ),
      )
      .limit(1);
    if (fullDayLeave) {
      throw new AttendanceError("承認済みの全日休暇がある日は通常打刻できません。");
    }
    let day = await attendanceDayOn(transaction, context.id, workDate);
    const state = await stateForDay(transaction, day);

    if (!state.actions.includes(type)) {
      throw new AttendanceError(
        type === "clock_out" && state.state === "none"
          ? "退勤する前に出勤が必要です。"
          : "現在の勤怠状態ではこの打刻を記録できません。",
      );
    }
    const latest = state.events.at(-1);
    if (latest && occurredAt <= latest.occurredAt) {
      throw new AttendanceError("直前の打刻より後の時刻を記録してください。");
    }
    if (shiftExceedsLimit(state.events, occurredAt)) {
      throw new AttendanceError(
        "出勤から24時間を超えているため打刻できません。勤務実績から勤怠修正を申請してください。",
      );
    }
    if (!day) {
      day = await createAttendanceDay(transaction, {
        employeeId: context.id,
        organizationId: actor.organizationId,
        workDate: workDate as WorkDate,
      });
    }
    const [event] = await transaction
      .insert(attendanceEvents)
      .values({
        attendanceDayId: day.id,
        employeeId: context.id,
        occurredAt,
        organizationId: actor.organizationId,
        recordedByUserId: actor.userId,
        source: "web",
        type,
      })
      .returning({
        correctionRequestId: attendanceEvents.correctionRequestId,
        id: attendanceEvents.id,
        occurredAt: attendanceEvents.occurredAt,
        source: attendanceEvents.source,
        type: attendanceEvents.type,
      });
    await recomputeAttendanceDay(transaction, day, [...state.events, event]);
    await transaction
      .update(attendanceDays)
      .set({ revision: sql`${attendanceDays.revision} + 1`, updatedAt: new Date() })
      .where(eq(attendanceDays.id, day.id));

    return {
      ...(await attendanceStateFor(transaction, context, actor.organizationId, occurredAt)),
      recordedWorkDate: workDate,
    };
  });
}
