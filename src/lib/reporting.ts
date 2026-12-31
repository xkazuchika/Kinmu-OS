import { and, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";

import { auditAboutEmployee } from "@/lib/audit-references";
import type { AuditSearchConditions } from "@/lib/audit-search-filters";
import type { AppDatabase } from "@/lib/db/client";
import { addDays, monthDateRange, organizationLocalDateTimeToInstant } from "@/lib/time";
import { unfinishedDayCondition } from "@/lib/attendance-closing";
import { notLeftCondition } from "@/lib/employment";
import { organizationTimezone, organizationToday } from "@/lib/organization-time";
import {
  countLeaveDays,
  projectOperationalAttendanceMonth,
  totalLateNightMinutes,
} from "@/lib/attendance-operations";
import { countOpenAttendanceCorrections } from "@/lib/attendance-corrections";
import {
  attendanceDays,
  auditLogs,
  dailyAttendanceSummaries,
  employees,
  leaveRequests,
  overtimeWorkRequests,
} from "@/lib/db/schema";

function rangeForMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Invalid month");
  return monthDateRange(month);
}

export async function managementDashboard(db: AppDatabase, organizationId: string, month: string) {
  const range = rangeForMonth(month);
  const today = await organizationToday(db, organizationId);
  const [
    [headcount],
    [openDays],
    overtime,
    pendingCorrections,
    [pendingLeave],
    [pendingOvertime],
    projected,
  ] = await Promise.all([
    db
      .select({ value: count() })
      .from(employees)
      .where(and(eq(employees.organizationId, organizationId), notLeftCondition(today))),
    db
      .select({ value: count() })
      .from(attendanceDays)
      .where(and(eq(attendanceDays.organizationId, organizationId), unfinishedDayCondition(db))),
    db
      .select({
        displayName: employees.displayName,
        employeeId: employees.id,
        overtimeMinutes: sql<number>`coalesce(sum(${dailyAttendanceSummaries.overtimeMinutes}), 0)::int`,
      })
      .from(attendanceDays)
      .innerJoin(employees, eq(employees.id, attendanceDays.employeeId))
      .innerJoin(
        dailyAttendanceSummaries,
        eq(dailyAttendanceSummaries.attendanceDayId, attendanceDays.id),
      )
      .where(
        and(
          eq(attendanceDays.organizationId, organizationId),
          gte(attendanceDays.workDate, range.from),
          lt(attendanceDays.workDate, range.to),
        ),
      )
      .groupBy(employees.id, employees.displayName)
      .orderBy(desc(sql`sum(${dailyAttendanceSummaries.overtimeMinutes})`)),
    countOpenAttendanceCorrections(db, organizationId),
    db
      .select({ value: count() })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.organizationId, organizationId),
          inArray(leaveRequests.status, ["pending", "returned"]),
        ),
      ),
    db
      .select({ value: count() })
      .from(overtimeWorkRequests)
      .where(
        and(
          eq(overtimeWorkRequests.organizationId, organizationId),
          inArray(overtimeWorkRequests.status, ["pending", "returned"]),
          gte(overtimeWorkRequests.workDate, range.from),
          lt(overtimeWorkRequests.workDate, range.to),
        ),
      ),
    projectOperationalAttendanceMonth(db, { month, organizationId }),
  ]);
  return {
    activeEmployees: headcount.value,
    absences: projected.filter((day) => day.operationalStatus === "absence").length,
    conflictingDays: projected.filter((day) => day.operationalStatus === "conflict").length,
    lateNightMinutes: totalLateNightMinutes(projected),
    leaveDays: countLeaveDays(projected),
    openDays: openDays.value,
    overtime,
    pendingCorrections,
    pendingLeaveRequests: pendingLeave.value,
    pendingOvertimeRequests: pendingOvertime.value,
    overtimeReconciliations: {
      exceededRequest: projected.filter(
        (day) => day.overtimeReconciliationStatus === "exceeded_request",
      ).length,
      noActual: projected.filter((day) => day.overtimeReconciliationStatus === "no_actual").length,
      unapprovedActual: projected.filter(
        (day) => day.overtimeReconciliationStatus === "unapproved_actual",
      ).length,
      underRequest: projected.filter((day) => day.overtimeReconciliationStatus === "under_request")
        .length,
      withinRequest: projected.filter(
        (day) => day.overtimeReconciliationStatus === "within_request",
      ).length,
    },
    unresolvedDays: projected.filter((day) => day.operationalStatus === "unresolved").length,
  };
}

export function escapeCsv(value: unknown) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csv(rows: unknown[][]) {
  return `\uFEFF${rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n")}\r\n`;
}

export const AUDIT_SEARCH_LIMIT = 500;

/**
 * Turns the start and end dates of an audit search into a half-open range of
 * instants: from the start date's midnight to the midnight after the end date,
 * both in the organization's timezone. Throws `TimeValidationError` for dates
 * that are malformed or do not exist.
 */
export function auditSearchPeriod(
  input: Readonly<{ from?: string | null; to?: string | null }>,
  timezone: string,
): { from?: Date; to?: Date } {
  const period: { from?: Date; to?: Date } = {};
  if (input.from) {
    period.from = organizationLocalDateTimeToInstant(timezone, input.from, "00:00", "開始日");
  }
  if (input.to) {
    // Validates the end date itself before moving to the following midnight.
    organizationLocalDateTimeToInstant(timezone, input.to, "00:00", "終了日");
    period.to = organizationLocalDateTimeToInstant(
      timezone,
      addDays(input.to, 1),
      "00:00",
      "終了日",
    );
  }
  return period;
}

export function searchAuditLogs(
  db: AppDatabase,
  input: {
    action?: string;
    actorUserId?: string;
    attendanceRevision?: number;
    approvalOnly?: boolean;
    approvalRequestType?: "attendance_correction" | "holiday_work" | "leave" | "overtime";
    assignedApproverUserId?: string;
    caseVersion?: number;
    departmentId?: string;
    entityId?: string;
    employeeId?: string;
    from?: Date;
    /** Defaults to what the audit screen shows. */
    limit?: number;
    organizationId: string;
    overtimeRequestKind?: "holiday_work" | "overtime";
    originalApproverUserId?: string;
    payrollOnly?: boolean;
    profileId?: string;
    runId?: string;
    targetMonth?: string;
    to?: Date;
    submittedOnBehalf?: boolean;
    transitionStatus?: string;
    validationResult?: "failed" | "passed";
  },
) {
  const conditions = [eq(auditLogs.organizationId, input.organizationId)];
  if (input.actorUserId) conditions.push(eq(auditLogs.actorUserId, input.actorUserId));
  if (input.entityId) conditions.push(eq(auditLogs.entityId, input.entityId));
  if (input.employeeId) conditions.push(auditAboutEmployee(input.organizationId, input.employeeId));
  if (input.approvalOnly) conditions.push(sql`${auditLogs.action}::text LIKE 'approval_%'`);
  if (input.approvalRequestType)
    conditions.push(sql`${auditLogs.metadata} ->> 'requestType' = ${input.approvalRequestType}`);
  if (input.departmentId)
    conditions.push(sql`${auditLogs.metadata} ->> 'submittedDepartmentId' = ${input.departmentId}`);
  if (input.caseVersion)
    conditions.push(
      sql`coalesce(${auditLogs.metadata} ->> 'currentRevision', ${auditLogs.metadata} ->> 'version') = ${String(input.caseVersion)}`,
    );
  if (input.submittedOnBehalf !== undefined)
    conditions.push(
      sql`${auditLogs.metadata} ->> 'submittedOnBehalf' = ${String(input.submittedOnBehalf)}`,
    );
  if (input.originalApproverUserId)
    conditions.push(
      sql`${auditLogs.metadata} ->> 'originalApproverUserId' = ${input.originalApproverUserId}`,
    );
  if (input.assignedApproverUserId)
    conditions.push(
      sql`coalesce(${auditLogs.metadata} ->> 'assignedApproverUserId', ${auditLogs.metadata} ->> 'toApproverUserId') = ${input.assignedApproverUserId}`,
    );
  if (input.transitionStatus)
    conditions.push(
      sql`coalesce(${auditLogs.metadata} ->> 'toStatus', ${auditLogs.metadata} ->> 'status') = ${input.transitionStatus}`,
    );
  if (input.overtimeRequestKind) {
    conditions.push(sql`${auditLogs.metadata} ->> 'kind' = ${input.overtimeRequestKind}`);
  }
  if (input.payrollOnly) conditions.push(sql`${auditLogs.action}::text LIKE 'payroll_%'`);
  if (input.profileId) {
    conditions.push(
      sql`(${auditLogs.metadata} ->> 'profileId' = ${input.profileId} OR (${auditLogs.entityType} = 'payroll_export_profile' AND ${auditLogs.entityId} = ${input.profileId}))`,
    );
  }
  if (input.runId) {
    conditions.push(
      and(eq(auditLogs.entityType, "payroll_export_run"), eq(auditLogs.entityId, input.runId))!,
    );
  }
  if (input.attendanceRevision) {
    conditions.push(
      sql`${auditLogs.metadata} ->> 'attendanceRevision' = ${String(input.attendanceRevision)}`,
    );
  }
  if (input.validationResult) {
    conditions.push(sql`${auditLogs.metadata} ->> 'result' = ${input.validationResult}`);
  }
  if (input.targetMonth) {
    conditions.push(
      sql`coalesce(${auditLogs.metadata} ->> 'targetMonth', ${auditLogs.metadata} ->> 'month', ${auditLogs.metadata} ->> 'workDate') LIKE ${`${input.targetMonth}%`}`,
    );
  }
  if (input.action)
    conditions.push(eq(auditLogs.action, input.action as typeof auditLogs.$inferSelect.action));
  if (input.from) conditions.push(gte(auditLogs.occurredAt, input.from));
  if (input.to) conditions.push(lt(auditLogs.occurredAt, input.to));
  // Records of one transaction share their time, so the identifier fixes their order.
  return db
    .select()
    .from(auditLogs)
    .where(and(...conditions))
    .orderBy(desc(auditLogs.occurredAt), desc(auditLogs.id))
    .limit(input.limit ?? AUDIT_SEARCH_LIMIT);
}

/** Records matching the conditions of the audit screen, newest first, with the timezone to read them in. */
export async function findAuditLogs(
  db: AppDatabase,
  input: Readonly<{ conditions: AuditSearchConditions; limit?: number; organizationId: string }>,
) {
  const timezone = await organizationTimezone(db, input.organizationId);
  const { from, to, ...conditions } = input.conditions;
  const logs = await searchAuditLogs(db, {
    ...conditions,
    ...auditSearchPeriod({ from, to }, timezone),
    limit: input.limit,
    organizationId: input.organizationId,
  });
  return { logs, timezone };
}
