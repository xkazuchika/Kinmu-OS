import { cookies } from "next/headers";
import { and, count, eq, inArray } from "drizzle-orm";

import { AppShell } from "@/components/app-shell";
import { EmployeeHome, type EmployeeMonth } from "@/components/home/employee-home";
import { ManagementHome } from "@/components/home/management-home";
import { PublicLanding } from "@/components/home/public-landing";
import { shellSessionForToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import type { AttendanceState } from "@/lib/attendance-shift";
import { getAttendanceState, getMonthlyAttendance } from "@/lib/attendance";
import { formatDate } from "@/lib/date-format";
import { currentMonth, currentWorkDate } from "@/lib/time";
import { getDatabase } from "@/lib/db/client";
import {
  approvalCases,
  attendanceCorrectionRequests,
  employees,
  leaveRequests,
  overtimeWorkRequests,
} from "@/lib/db/schema";
import { managementWorkflowProgress } from "@/lib/home-progress";
import { managementDashboard } from "@/lib/reporting";
import { getTodaySchedule, type TodaySchedule } from "@/lib/today-schedule";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cookieStore = await cookies();
  const database = getDatabase();
  const actor = await shellSessionForToken(database, cookieStore.get(SESSION_COOKIE_NAME)?.value);

  if (!actor) {
    return <PublicLanding />;
  }

  let employeeHome = (
    <EmployeeHome
      attention={{ corrections: 0, leave: 0, overtime: 0 }}
      attendance={{ actions: ["clock_in"], stateLabel: "未出勤", workDate: "" }}
      dateLabel="今日"
    />
  );

  if (actor.role === "employee" || actor.role === "approver") {
    const [employee] = await database
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(eq(employees.organizationId, actor.organizationId), eq(employees.userId, actor.userId)),
      )
      .limit(1);
    const dateLabel = formatDate(new Date(), actor.organizationTimezone);
    let attendance: AttendanceState = { actions: ["clock_in"], stateLabel: "未出勤" };
    let month: EmployeeMonth | undefined;
    let schedule: TodaySchedule | undefined;
    const today = currentWorkDate(actor.organizationTimezone);
    try {
      const state = await getAttendanceState(database, actor);
      const timeCard = (events: typeof state.events) =>
        events.map((event) => ({ occurredAt: event.occurredAt.toISOString(), type: event.type }));
      attendance = {
        actions: state.actions,
        events: timeCard(state.events),
        previous: state.previous && {
          actions: state.previous.actions,
          events: timeCard(state.previous.events),
          overnight: state.previous.overnight,
          stateLabel: state.previous.stateLabel,
          workDate: state.previous.workDate,
        },
        stateLabel: state.stateLabel,
        workDate: state.workDate,
      };
      const monthly = await getMonthlyAttendance(database, actor, today.slice(0, 7));
      month = {
        recentDays: monthly.days
          .filter((day) => day.events.length > 0 || day.workedMinutes !== null)
          .sort((left, right) => right.workDate.localeCompare(left.workDate))
          .slice(0, 5)
          .map((day) => ({
            clockInAt: day.events.find((event) => event.type === "clock_in")?.occurredAt,
            clockOutAt: day.events.filter((event) => event.type === "clock_out").at(-1)?.occurredAt,
            // Today's shift is still running; only an earlier day without clock-out is an exception.
            open: day.operationalStatus === "open_punch" && day.workDate < today,
            overtimeMinutes: day.overtimeMinutes,
            workDate: day.workDate,
            workedMinutes: day.workedMinutes,
          })),
        timezone: monthly.timezone,
        totals: monthly.totals,
      };
    } catch {
      // The employee record can be linked later by a labor administrator.
    }
    try {
      schedule = employee
        ? await getTodaySchedule(database, {
            employeeId: employee.id,
            organizationId: actor.organizationId,
            workDate: today,
          })
        : { kind: "no_employee" };
    } catch (error) {
      // Punching must stay available when only the schedule cannot be read.
      console.error("Could not read today's schedule.", error);
    }
    const attention = employee
      ? await Promise.all([
          database
            .select({ value: count() })
            .from(attendanceCorrectionRequests)
            .where(
              and(
                eq(attendanceCorrectionRequests.employeeId, employee.id),
                inArray(attendanceCorrectionRequests.status, ["pending", "returned"]),
              ),
            ),
          database
            .select({ value: count() })
            .from(leaveRequests)
            .where(
              and(
                eq(leaveRequests.employeeId, employee.id),
                inArray(leaveRequests.status, ["pending", "returned"]),
              ),
            ),
          database
            .select({ value: count() })
            .from(overtimeWorkRequests)
            .where(
              and(
                eq(overtimeWorkRequests.employeeId, employee.id),
                inArray(overtimeWorkRequests.status, ["pending", "returned"]),
              ),
            ),
        ])
      : [[{ value: 0 }], [{ value: 0 }], [{ value: 0 }]];
    const [assigned] =
      actor.role === "approver"
        ? await database
            .select({ value: count() })
            .from(approvalCases)
            .where(
              and(
                eq(approvalCases.organizationId, actor.organizationId),
                eq(approvalCases.assignedApproverUserId, actor.userId),
                eq(approvalCases.status, "pending"),
              ),
            )
        : [{ value: 0 }];
    employeeHome = (
      <EmployeeHome
        approvalCount={assigned?.value ?? 0}
        attention={{
          corrections: attention[0][0]?.value ?? 0,
          leave: attention[1][0]?.value ?? 0,
          overtime: attention[2][0]?.value ?? 0,
        }}
        attendance={attendance}
        dateLabel={dateLabel}
        month={month}
        schedule={schedule}
      />
    );
  }

  const targetMonth = currentMonth(actor.organizationTimezone);
  const dashboardPromise =
    actor.role === "employee" || actor.role === "approver"
      ? undefined
      : managementDashboard(database, actor.organizationId, targetMonth);
  const [dashboard, progress] = dashboardPromise
    ? await Promise.all([
        dashboardPromise,
        managementWorkflowProgress(database, actor.organizationId, targetMonth, dashboardPromise),
      ])
    : [undefined, undefined];
  return (
    <AppShell
      actor={{ displayName: actor.displayName, role: actor.role }}
      timezone={actor.organizationTimezone}
      userId={actor.userId}
    >
      {actor.role === "employee" || actor.role === "approver" ? (
        employeeHome
      ) : (
        <ManagementHome
          initialProgress={progress!.initial}
          monthlyProgress={progress!.monthly}
          summary={dashboard!}
        />
      )}
    </AppShell>
  );
}
