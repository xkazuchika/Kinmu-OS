import { resolveAuditReferences } from "@/lib/audit-references";
import { parseAuditSearchConditions } from "@/lib/audit-search-filters";
import { AuthorizationError, requireActor, requirePermission } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";
import { AUDIT_SEARCH_LIMIT, findAuditLogs } from "@/lib/reporting";
import { TimeValidationError } from "@/lib/time";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    requirePermission(actor, "audit:read");
    const { logs } = await findAuditLogs(database, {
      conditions: parseAuditSearchConditions(new URL(request.url).searchParams),
      organizationId: actor.organizationId,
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
