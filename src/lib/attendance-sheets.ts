import { and, asc, eq, gte, isNull, lt } from "drizzle-orm";

import { attendanceMonthRange, listClosedAttendanceSnapshots } from "@/lib/attendance-closing";
import {
  countLeaveDays,
  projectOperationalAttendanceMonth,
  type AttendanceOperationStatus,
} from "@/lib/attendance-operations";
import { requirePermission, type SessionActor } from "@/lib/authorization";
import type { AppDatabase } from "@/lib/db/client";
import {
  attendanceDays,
  attendanceEvents,
  departments,
  employeeDepartments,
  employees,
  organizations,
} from "@/lib/db/schema";
import { formatLeaveUnits } from "@/lib/display-labels";
import { addDays, shiftIntervals } from "@/lib/time";

type SheetDatabase = Pick<AppDatabase, "select">;

export type AttendanceSheetDay = Readonly<{
  breakMinutes: number | null;
  clockInAt: Date | null;
  clockOutAt: Date | null;
  lateNightMinutes: number | null;
  notes: readonly string[];
  overtimeMinutes: number | null;
  /** Null on a day off, where 0 minutes would read like a value. */
  scheduledMinutes: number | null;
  /** Null when nothing was recorded, such as before joining. */
  status: AttendanceOperationStatus | null;
  workDate: string;
  workedMinutes: number | null;
}>;

export type AttendanceSheetTotals = Readonly<{
  absenceDays: number;
  breakMinutes: number;
  /** Null when the month was closed before late-night hours were recorded. */
  lateNightMinutes: number | null;
  leaveDays: number;
  overtimeMinutes: number;
  scheduledMinutes: number;
  /** Days with a recorded 退勤. */
  workedDays: number;
  workedMinutes: number;
}>;

export type AttendanceSheet = Readonly<{
  days: readonly AttendanceSheetDay[];
  departmentId: string | null;
  departmentName: string | null;
  displayName: string;
  employeeId: string;
  employeeNumber: string;
  totals: AttendanceSheetTotals;
}>;

export type AttendanceSheetMonth = Readonly<{
  /** The closing the figures are fixed by; null while they can still change. */
  closing: Readonly<{
    closedAt: Date;
    closedBy: string | null;
    lateNightRecorded: boolean;
    revision: number;
  }> | null;
  month: string;
  organizationName: string;
  sheets: readonly AttendanceSheet[];
  timezone: string;
}>;

/** One recorded day, from a closing or from the current records. */
type RecordedDay = Readonly<{
  attendanceDayId: string | null;
  breakMinutes: number | null;
  calendarLabel: string | null;
  calendarSource: string | null;
  dayOff: boolean;
  departmentId: string | null;
  departmentName: string | null;
  displayName: string;
  employeeId: string;
  employeeNumber: string;
  lateNightMinutes: number | null;
  leaveTypeName: string | null;
  leaveUnits: number | null;
  operationalStatus: AttendanceOperationStatus;
  overtimeMinutes: number | null;
  scheduledMinutes: number;
  workDate: string;
  workedMinutes: number | null;
}>;

async function closedDays(db: SheetDatabase, organizationId: string, month: string) {
  const closed = await listClosedAttendanceSnapshots(db, organizationId, month);
  if (!closed) return null;
  const days = closed.rows.map((row): RecordedDay => ({
    ...row,
    dayOff: row.overtimeRequestKind === "holiday_work" || row.scheduledMinutes === 0,
    operationalStatus: row.operationalStatus ?? (row.status === "open" ? "open_punch" : "worked"),
  }));
  return {
    closing: {
      closedAt: closed.revision.closedAt,
      closedBy: closed.state.closedBy,
      lateNightRecorded: closed.revision.lateNightMinutes !== null,
      revision: closed.revision.revision,
    },
    days,
  };
}

async function currentDays(
  db: SheetDatabase,
  organizationId: string,
  month: string,
): Promise<RecordedDay[]> {
  const [projected, affiliations] = await Promise.all([
    projectOperationalAttendanceMonth(db, { month, organizationId }),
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
          eq(employees.organizationId, organizationId),
          eq(employeeDepartments.isPrimary, true),
          isNull(employeeDepartments.endedOn),
        ),
      ),
  ]);
  const affiliationByEmployee = new Map(affiliations.map((row) => [row.employeeId, row]));
  return projected.map((day) => {
    const affiliation = affiliationByEmployee.get(day.employeeId);
    return {
      ...day,
      dayOff: day.calendarDayKind === "non_workday",
      departmentId: affiliation?.departmentId ?? null,
      departmentName: affiliation?.departmentName ?? null,
    };
  });
}

/**
 * The punches that count for each day of the month, and whether a correction put them there.
 * Closed months refuse punches and corrections, and replaced punches stay on record, so while a
 * month is closed these are the punches it was closed with.
 */
async function punchesByDay(db: SheetDatabase, organizationId: string, month: string) {
  const range = attendanceMonthRange(month);
  const events = await db
    .select({
      attendanceDayId: attendanceEvents.attendanceDayId,
      correctionRequestId: attendanceEvents.correctionRequestId,
      occurredAt: attendanceEvents.occurredAt,
      supersededBy: attendanceEvents.supersededByCorrectionRequestId,
      type: attendanceEvents.type,
    })
    .from(attendanceEvents)
    .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
    .where(
      and(
        eq(attendanceEvents.organizationId, organizationId),
        gte(attendanceDays.workDate, range.from),
        lt(attendanceDays.workDate, range.to),
      ),
    )
    .orderBy(asc(attendanceEvents.occurredAt));
  const days = new Map<string, { corrected: boolean; effective: typeof events }>();
  for (const event of events) {
    let day = days.get(event.attendanceDayId);
    if (!day) days.set(event.attendanceDayId, (day = { corrected: false, effective: [] }));
    // Also true when a correction removed every punch of the day.
    if (event.correctionRequestId || event.supersededBy) day.corrected = true;
    if (!event.supersededBy) day.effective.push(event);
  }
  return days;
}

type Punches = Awaited<ReturnType<typeof punchesByDay>>;

function sheetDay(
  workDate: string,
  day: RecordedDay | undefined,
  punches: Punches,
): AttendanceSheetDay {
  if (!day) {
    return {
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
    };
  }
  const recorded = day.attendanceDayId ? punches.get(day.attendanceDayId) : undefined;
  const { clockInAt, clockOutAt } = shiftIntervals(recorded?.effective ?? []);
  const calendarActive = day.calendarSource !== null && day.calendarSource !== "inactive_calendar";
  const exception =
    day.calendarSource === "company_exception" || day.calendarSource === "employee_exception";
  const notes: string[] = [];
  if (recorded?.corrected) notes.push("修正あり");
  if (day.leaveTypeName) {
    notes.push(`${day.leaveTypeName} ${formatLeaveUnits(day.leaveUnits ?? 0)}`);
  }
  if (calendarActive && day.dayOff && clockInAt) notes.push("休日出勤");
  if (exception && day.calendarLabel) notes.push(day.calendarLabel);
  return {
    breakMinutes: day.breakMinutes,
    clockInAt: clockInAt ?? null,
    clockOutAt: clockOutAt ?? null,
    lateNightMinutes: day.lateNightMinutes,
    notes,
    overtimeMinutes: day.overtimeMinutes,
    scheduledMinutes: day.dayOff && day.scheduledMinutes === 0 ? null : day.scheduledMinutes,
    status: day.operationalStatus,
    workDate,
    workedMinutes: day.workedMinutes,
  };
}

function sheetTotals(
  recorded: readonly RecordedDay[],
  days: readonly AttendanceSheetDay[],
  lateNightRecorded: boolean,
): AttendanceSheetTotals {
  const sum = (
    key:
      | "breakMinutes"
      | "lateNightMinutes"
      | "overtimeMinutes"
      | "scheduledMinutes"
      | "workedMinutes",
  ) => days.reduce((total, day) => total + (day[key] ?? 0), 0);
  return {
    absenceDays: recorded.filter((day) => day.operationalStatus === "absence").length,
    breakMinutes: sum("breakMinutes"),
    lateNightMinutes: lateNightRecorded ? sum("lateNightMinutes") : null,
    leaveDays: countLeaveDays(recorded),
    overtimeMinutes: sum("overtimeMinutes"),
    scheduledMinutes: sum("scheduledMinutes"),
    workedDays: days.filter((day) => day.workedMinutes !== null).length,
    workedMinutes: sum("workedMinutes"),
  };
}

/** Every attendance sheet of a month, one per employee with a record in it, by employee number. */
export async function listAttendanceSheets(
  db: AppDatabase,
  actor: SessionActor,
  month: string,
): Promise<AttendanceSheetMonth> {
  requirePermission(actor, "reports:read");
  const { organizationId } = actor;
  const range = attendanceMonthRange(month);
  const dates: string[] = [];
  for (let date = range.from; date < range.to; date = addDays(date, 1)) dates.push(date);
  // One view of the data, so that figures and punches agree if the month is reopened meanwhile.
  return db.transaction(
    async (transaction) => {
      const [organization] = await transaction
        .select({ name: organizations.name, timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const closed = await closedDays(transaction, organizationId, month);
      const recorded = closed?.days ?? (await currentDays(transaction, organizationId, month));
      const punches = await punchesByDay(transaction, organizationId, month);

      const byEmployee = new Map<string, RecordedDay[]>();
      for (const day of recorded) {
        const days = byEmployee.get(day.employeeId);
        if (days) days.push(day);
        else byEmployee.set(day.employeeId, [day]);
      }
      const sheets = [...byEmployee.values()].map((employeeDays): AttendanceSheet => {
        const [person] = employeeDays;
        const byDate = new Map(employeeDays.map((day) => [day.workDate, day]));
        const days = dates.map((date) => sheetDay(date, byDate.get(date), punches));
        return {
          days,
          departmentId: person.departmentId,
          departmentName: person.departmentName,
          displayName: person.displayName,
          employeeId: person.employeeId,
          employeeNumber: person.employeeNumber,
          totals: sheetTotals(employeeDays, days, closed?.closing.lateNightRecorded ?? true),
        };
      });
      sheets.sort((left, right) => left.employeeNumber.localeCompare(right.employeeNumber, "ja"));
      return {
        closing: closed?.closing ?? null,
        month,
        organizationName: organization.name,
        sheets,
        timezone: organization.timezone,
      };
    },
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
}

/** The departments and employees that can be chosen are those on the sheets of the month. */
export function attendanceSheetChoices(sheets: readonly AttendanceSheet[]) {
  const names = new Map<string, string>();
  for (const sheet of sheets) {
    if (sheet.departmentId && sheet.departmentName) {
      names.set(sheet.departmentId, sheet.departmentName);
    }
  }
  return {
    departments: [...names]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name, "ja")),
    employees: sheets.map(({ displayName, employeeId, employeeNumber }) => ({
      id: employeeId,
      label: `${employeeNumber} ${displayName}`,
    })),
  };
}

export function selectAttendanceSheets(
  sheets: readonly AttendanceSheet[],
  selection: Readonly<{ departmentId?: string; employeeId?: string }>,
) {
  return sheets.filter(
    (sheet) =>
      (!selection.departmentId || sheet.departmentId === selection.departmentId) &&
      (!selection.employeeId || sheet.employeeId === selection.employeeId),
  );
}
