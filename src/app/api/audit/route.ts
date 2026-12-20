import { eq } from "drizzle-orm";

import { resolveAuditReferences } from "@/lib/audit-references";
import { AuthorizationError, requireActor, requirePermission } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema";
import { AUDIT_SEARCH_LIMIT, auditSearchPeriod, searchAuditLogs } from "@/lib/reporting";
import { TimeValidationError } from "@/lib/time";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    requirePermission(actor, "audit:read");
    const url = new URL(request.url);
    const [organization] = await database
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, actor.organizationId));
    const period = auditSearchPeriod(
      { from: url.searchParams.get("from"), to: url.searchParams.get("to") },
      organization?.timezone ?? "Asia/Tokyo",
    );
    const requestedKind = url.searchParams.get("overtimeRequestKind");
    const overtimeRequestKind =
      requestedKind === "overtime" || requestedKind === "holiday_work" ? requestedKind : undefined;
    const requestedResult = url.searchParams.get("validationResult");
    const validationResult =
      requestedResult === "passed" || requestedResult === "failed" ? requestedResult : undefined;
    const requestedRevision = url.searchParams.get("attendanceRevision");
    const attendanceRevision = requestedRevision ? Number(requestedRevision) : undefined;
    const requestedCaseVersion = url.searchParams.get("caseVersion");
    const caseVersion = requestedCaseVersion ? Number(requestedCaseVersion) : undefined;
    const requestedApprovalType = url.searchParams.get("approvalRequestType");
    const approvalRequestType =
      requestedApprovalType === "attendance_correction" ||
      requestedApprovalType === "leave" ||
      requestedApprovalType === "overtime" ||
      requestedApprovalType === "holiday_work"
        ? requestedApprovalType
        : undefined;
    const requestedProxy = url.searchParams.get("submittedOnBehalf");
    const logs = await searchAuditLogs(database, {
      action: url.searchParams.get("action") || undefined,
      actorUserId: url.searchParams.get("actorUserId") || undefined,
      approvalOnly: url.searchParams.get("approvalOnly") === "1",
      approvalRequestType,
      assignedApproverUserId: url.searchParams.get("assignedApproverUserId") || undefined,
      attendanceRevision:
        attendanceRevision && Number.isInteger(attendanceRevision) ? attendanceRevision : undefined,
      caseVersion: caseVersion && Number.isInteger(caseVersion) ? caseVersion : undefined,
      departmentId: url.searchParams.get("departmentId") || undefined,
      employeeId: url.searchParams.get("employeeId") || undefined,
      entityId: url.searchParams.get("entityId") || undefined,
      from: period.from,
      organizationId: actor.organizationId,
      overtimeRequestKind,
      originalApproverUserId: url.searchParams.get("originalApproverUserId") || undefined,
      payrollOnly: url.searchParams.get("payrollOnly") === "1",
      profileId: url.searchParams.get("profileId") || undefined,
      runId: url.searchParams.get("runId") || undefined,
      targetMonth: url.searchParams.get("targetMonth") || undefined,
      to: period.to,
      submittedOnBehalf: requestedProxy === "1" ? true : requestedProxy === "0" ? false : undefined,
      transitionStatus: url.searchParams.get("transitionStatus") || undefined,
      validationResult,
    });
    return Response.json({
      limit: AUDIT_SEARCH_LIMIT,
      logs,
      references: await resolveAuditReferences(database, actor.organizationId, logs),
    });
  } catch (error) {
    if (error instanceof TimeValidationError)
      return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof AuthorizationError)
      return Response.json({ error: error.message }, { status: 403 });
    console.error("Could not search audit logs.", error);
    return Response.json({ error: "監査ログを取得できませんでした。" }, { status: 500 });
  }
}
