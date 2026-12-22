import { and, count, eq, isNotNull } from "drizzle-orm";

import { getAttendanceMonthStatus } from "@/lib/attendance-closing";
import type { AppDatabase } from "@/lib/db/client";
import {
  employees,
  leaveTypes,
  organizations,
  overtimeRequestPolicies,
  payrollExportProfileVersions,
  users,
  workCalendarPatterns,
  workRules,
} from "@/lib/db/schema";
import { notLeftCondition } from "@/lib/employment";
import { organizationToday } from "@/lib/organization-time";
import type { managementDashboard } from "@/lib/reporting";
import { initialSetupProgress, monthlyWorkflowProgress } from "@/lib/workflow-progress";

export async function managementWorkflowProgress(
  database: AppDatabase,
  organizationId: string,
  targetMonth: string,
  summaryPromise: ReturnType<typeof managementDashboard>,
) {
  const today = await organizationToday(database, organizationId);
  const [
    [organization],
    [linkedEmployees],
    [activeUsers],
    [rules],
    [calendars],
    [leave],
    [overtime],
    [payrollVersions],
    monthStatus,
    summary,
  ] = await Promise.all([
    database
      .select({ setupCompletedAt: organizations.setupCompletedAt })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
    database
      .select({ value: count() })
      .from(employees)
      .where(
        and(
          eq(employees.organizationId, organizationId),
          notLeftCondition(today),
          isNotNull(employees.userId),
        ),
      ),
    database
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.organizationId, organizationId), eq(users.status, "active"))),
    database
      .select({ value: count() })
      .from(workRules)
      .where(eq(workRules.organizationId, organizationId)),
    database
      .select({ value: count() })
      .from(workCalendarPatterns)
      .where(
        and(
          eq(workCalendarPatterns.organizationId, organizationId),
          eq(workCalendarPatterns.status, "active"),
        ),
      ),
    database
      .select({ value: count() })
      .from(leaveTypes)
      .where(and(eq(leaveTypes.organizationId, organizationId), eq(leaveTypes.active, true))),
    database
      .select({ value: count() })
      .from(overtimeRequestPolicies)
      .where(
        and(
          eq(overtimeRequestPolicies.organizationId, organizationId),
          eq(overtimeRequestPolicies.status, "active"),
        ),
      ),
    database
      .select({ value: count() })
      .from(payrollExportProfileVersions)
      .where(eq(payrollExportProfileVersions.organizationId, organizationId)),
    getAttendanceMonthStatus(database, organizationId, targetMonth),
    summaryPromise,
  ]);

  return {
    initial: initialSetupProgress({
      calendarReady: calendars.value > 0,
      leaveReady: leave.value > 0,
      organizationReady: Boolean(organization?.setupCompletedAt),
      overtimePolicyReady: overtime.value > 0,
      peopleReady:
        summary.activeEmployees > 0 && linkedEmployees.value > 0 && activeUsers.value > 1,
      workRuleReady: rules.value > 0,
    }),
    monthly: monthlyWorkflowProgress({
      closingStatus: monthStatus.status,
      openDays: summary.openDays,
      payrollPublished: payrollVersions.value > 0,
      pendingCorrections: summary.pendingCorrections,
      pendingLeaveRequests: summary.pendingLeaveRequests,
      pendingOvertimeRequests: summary.pendingOvertimeRequests,
      unresolvedDays: summary.unresolvedDays,
    }),
  };
}
