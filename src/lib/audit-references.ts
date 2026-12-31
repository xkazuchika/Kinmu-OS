import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";

import {
  auditEmployeeEntityTypes,
  auditReferenceIds,
  type AuditLogShape,
  type AuditReferences,
} from "@/lib/audit-log-view";
import type { AppDatabase } from "@/lib/db/client";
import {
  approvalCases,
  attendanceCorrectionRequests,
  auditLogs,
  departments,
  employees,
  leaveRequests,
  leaveTypes,
  overtimeWorkRequests,
  payrollExportProfiles,
  users,
} from "@/lib/db/schema";

type Database = Pick<AppDatabase, "select">;

function employeeName(row: { displayName: string; familyName: string; givenName: string }) {
  return row.displayName.trim() || `${row.familyName} ${row.givenName}`.trim();
}

const subjectTables = {
  approval_case: { employeeId: approvalCases.targetEmployeeId, table: approvalCases },
  attendance_correction: {
    employeeId: attendanceCorrectionRequests.employeeId,
    table: attendanceCorrectionRequests,
  },
  leave_request: { employeeId: leaveRequests.employeeId, table: leaveRequests },
  overtime_work_request: {
    employeeId: overtimeWorkRequests.employeeId,
    table: overtimeWorkRequests,
  },
} as const;

/**
 * Records about an employee. A record names the employee in its summary, has the employee as its
 * target, or belongs to one of the employee's requests; which of them depends on the operation.
 */
export function auditAboutEmployee(organizationId: string, employeeId: string): SQL {
  return or(
    sql`coalesce(${auditLogs.metadata} ->> 'targetEmployeeId', ${auditLogs.metadata} ->> 'employeeId') = ${employeeId}`,
    and(
      inArray(auditLogs.entityType, [...auditEmployeeEntityTypes]),
      eq(auditLogs.entityId, employeeId),
    ),
    ...Object.entries(subjectTables).map(([entityType, subject]) =>
      and(
        eq(auditLogs.entityType, entityType),
        sql`${auditLogs.entityId} IN (SELECT ${subject.table.id}::text FROM ${subject.table} WHERE ${subject.table.organizationId} = ${organizationId} AND ${subject.employeeId} = ${employeeId})`,
      ),
    ),
  )!;
}

/**
 * Resolves the identifiers a page of audit records refers to into names, with
 * one query per kind of record. Only rows of the given organization are
 * resolved, so identifiers from elsewhere stay unknown.
 */
export async function resolveAuditReferences(
  db: Database,
  organizationId: string,
  logs: readonly AuditLogShape[],
): Promise<AuditReferences> {
  const ids = auditReferenceIds(logs);
  const subjects: Record<string, string> = {};

  await Promise.all(
    [...ids.subjects].map(async ([entityType, entityIds]) => {
      const { employeeId, table } = subjectTables[entityType];
      const rows = await db
        .select({ employeeId, id: table.id })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), inArray(table.id, [...entityIds])));
      for (const row of rows) {
        subjects[`${entityType}:${row.id}`] = row.employeeId;
        ids.employeeIds.add(row.employeeId);
      }
    }),
  );

  const [userRows, employeeRows, departmentRows, profileRows, leaveTypeRows] = await Promise.all([
    ids.userIds.size === 0
      ? []
      : db
          .select({ id: users.id, name: users.displayName, status: users.status })
          .from(users)
          .where(
            and(eq(users.organizationId, organizationId), inArray(users.id, [...ids.userIds])),
          ),
    ids.employeeIds.size === 0
      ? []
      : db
          .select({
            displayName: employees.displayName,
            employeeNumber: employees.employeeNumber,
            familyName: employees.familyName,
            givenName: employees.givenName,
            id: employees.id,
            status: employees.status,
          })
          .from(employees)
          .where(
            and(
              eq(employees.organizationId, organizationId),
              inArray(employees.id, [...ids.employeeIds]),
            ),
          ),
    ids.departmentIds.size === 0
      ? []
      : db
          .select({ active: departments.active, id: departments.id, name: departments.name })
          .from(departments)
          .where(
            and(
              eq(departments.organizationId, organizationId),
              inArray(departments.id, [...ids.departmentIds]),
            ),
          ),
    ids.payrollProfileIds.size === 0
      ? []
      : db
          .select({
            id: payrollExportProfiles.id,
            name: payrollExportProfiles.name,
            status: payrollExportProfiles.status,
          })
          .from(payrollExportProfiles)
          .where(
            and(
              eq(payrollExportProfiles.organizationId, organizationId),
              inArray(payrollExportProfiles.id, [...ids.payrollProfileIds]),
            ),
          ),
    ids.leaveTypeIds.size === 0
      ? []
      : db
          .select({ id: leaveTypes.id, name: leaveTypes.name })
          .from(leaveTypes)
          .where(
            and(
              eq(leaveTypes.organizationId, organizationId),
              inArray(leaveTypes.id, [...ids.leaveTypeIds]),
            ),
          ),
  ]);

  return {
    departments: Object.fromEntries(
      departmentRows.map((row) => [row.id, { active: row.active, name: row.name }]),
    ),
    employees: Object.fromEntries(
      employeeRows.map((row) => [
        row.id,
        { employeeNumber: row.employeeNumber, name: employeeName(row), status: row.status },
      ]),
    ),
    leaveTypes: Object.fromEntries(leaveTypeRows.map((row) => [row.id, { name: row.name }])),
    payrollProfiles: Object.fromEntries(
      profileRows.map((row) => [row.id, { name: row.name, status: row.status }]),
    ),
    subjects,
    users: Object.fromEntries(
      userRows.map((row) => [row.id, { name: row.name, status: row.status }]),
    ),
  };
}

export type AuditSearchOptions = Readonly<{
  departments: ReadonlyArray<Readonly<{ active: boolean; id: string; name: string }>>;
  employees: ReadonlyArray<
    Readonly<{ employeeNumber: string; id: string; name: string; status: string }>
  >;
  payrollProfiles: ReadonlyArray<Readonly<{ id: string; name: string; status: string }>>;
  users: ReadonlyArray<Readonly<{ id: string; name: string; status: string }>>;
}>;

/**
 * Everything the audit search can be narrowed to by name, including people and
 * settings that are no longer in use, so past records stay findable.
 */
export async function auditSearchOptions(
  db: Database,
  organizationId: string,
): Promise<AuditSearchOptions> {
  const [userRows, employeeRows, departmentRows, profileRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.displayName, status: users.status })
      .from(users)
      .where(eq(users.organizationId, organizationId))
      .orderBy(asc(users.displayName)),
    db
      .select({
        displayName: employees.displayName,
        employeeNumber: employees.employeeNumber,
        familyName: employees.familyName,
        givenName: employees.givenName,
        id: employees.id,
        status: employees.status,
      })
      .from(employees)
      .where(eq(employees.organizationId, organizationId))
      .orderBy(asc(employees.employeeNumber)),
    db
      .select({ active: departments.active, id: departments.id, name: departments.name })
      .from(departments)
      .where(eq(departments.organizationId, organizationId))
      .orderBy(asc(departments.name)),
    db
      .select({
        id: payrollExportProfiles.id,
        name: payrollExportProfiles.name,
        status: payrollExportProfiles.status,
      })
      .from(payrollExportProfiles)
      .where(eq(payrollExportProfiles.organizationId, organizationId))
      .orderBy(asc(payrollExportProfiles.name)),
  ]);
  // Current entries first, then those kept only for past records.
  const inUseFirst = <T>(rows: T[], inUse: (row: T) => boolean) => [
    ...rows.filter(inUse),
    ...rows.filter((row) => !inUse(row)),
  ];
  return {
    departments: inUseFirst(departmentRows, (row) => row.active),
    employees: inUseFirst(
      employeeRows.map((row) => ({
        employeeNumber: row.employeeNumber,
        id: row.id,
        name: employeeName(row),
        status: row.status,
      })),
      (row) => row.status !== "terminated",
    ),
    payrollProfiles: inUseFirst(profileRows, (row) => row.status !== "archived"),
    users: inUseFirst(userRows, (row) => row.status !== "disabled"),
  };
}
