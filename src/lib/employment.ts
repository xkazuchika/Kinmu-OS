import { and, asc, eq, gte, inArray, ne, or, type SQL } from "drizzle-orm";

import type { AppDatabase } from "@/lib/db/client";
import { employees, employeeStatusHistory } from "@/lib/db/schema";
import { addDays } from "@/lib/time";

type EmployeeStatus = (typeof employees.$inferSelect)["status"];

export type EmploymentHistoryEntry = Readonly<{
  createdAt: Date;
  effectiveOn: string;
  status: EmployeeStatus;
}>;
export type EmploymentPeriod = Readonly<{ from: string; status: EmployeeStatus }>;
type EmployeeDates = Readonly<{
  joinedOn: string | null;
  leftOn: string | null;
  status: EmployeeStatus;
}>;

/**
 * Turns the append-only status history into consecutive periods.
 *
 * The date of a termination is the last day of employment, so its period starts the day after.
 * A later entry replaces whatever used to start on or after it, and a termination that follows a
 * termination corrects its date. Taking a termination back is an "active" entry on that same date.
 */
export function employmentPeriods(history: readonly EmploymentHistoryEntry[]): EmploymentPeriod[] {
  const periods: EmploymentPeriod[] = [];
  const entries = [...history].sort(
    (left, right) =>
      left.createdAt.getTime() - right.createdAt.getTime() ||
      left.effectiveOn.localeCompare(right.effectiveOn),
  );
  for (const { effectiveOn, status } of entries) {
    if (status === "terminated" && periods.at(-1)?.status === "terminated") periods.pop();
    const from =
      status === "terminated" && periods.length > 0 ? addDays(effectiveOn, 1) : effectiveOn;
    while (periods.length > 0 && periods.at(-1)!.from >= from) periods.pop();
    // Taking a termination back continues the period before it instead of starting a new one.
    if (periods.at(-1)?.status !== status) periods.push({ from, status });
  }
  return periods;
}

/** Whether the employee belongs to the organization, and is not on leave, on the given day. */
export function isEmployedOn(
  employee: EmployeeDates,
  periods: readonly EmploymentPeriod[],
  workDate: string,
): boolean {
  if (employee.joinedOn && workDate < employee.joinedOn) return false;
  if (employee.leftOn && workDate > employee.leftOn) return false;
  const status =
    periods.filter((period) => period.from <= workDate).at(-1)?.status ??
    // Without a history the last day of employment is all there is to go by.
    (employee.status === "terminated" && employee.leftOn ? "active" : employee.status);
  return status === "active";
}

export async function employedOn(
  db: Pick<AppDatabase, "select">,
  employee: EmployeeDates & Readonly<{ id: string }>,
  workDate: string,
): Promise<boolean> {
  const periods = await employmentPeriodsByEmployee(db, [employee.id]);
  return isEmployedOn(employee, periods.get(employee.id) ?? [], workDate);
}

export async function employmentPeriodsByEmployee(
  db: Pick<AppDatabase, "select">,
  employeeIds: string[],
): Promise<Map<string, EmploymentPeriod[]>> {
  if (!employeeIds.length) return new Map();
  const rows = await db
    .select({
      createdAt: employeeStatusHistory.createdAt,
      effectiveOn: employeeStatusHistory.effectiveOn,
      employeeId: employeeStatusHistory.employeeId,
      status: employeeStatusHistory.status,
    })
    .from(employeeStatusHistory)
    .where(inArray(employeeStatusHistory.employeeId, employeeIds))
    .orderBy(asc(employeeStatusHistory.createdAt));
  const historyByEmployee = new Map<string, typeof rows>();
  for (const row of rows) {
    historyByEmployee.set(row.employeeId, [...(historyByEmployee.get(row.employeeId) ?? []), row]);
  }
  return new Map(
    [...historyByEmployee].map(([employeeId, history]) => [employeeId, employmentPeriods(history)]),
  );
}

/** The date condition behind `hasLeft`, for lists and headcounts. */
export function notLeftCondition(today: string): SQL {
  return or(ne(employees.status, "terminated"), gte(employees.leftOn, today))!;
}

export function activeEmployeeCondition(today: string): SQL {
  return or(
    eq(employees.status, "active"),
    and(eq(employees.status, "terminated"), gte(employees.leftOn, today)),
  )!;
}
