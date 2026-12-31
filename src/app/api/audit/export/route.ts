import { recordAudit } from "@/lib/audit";
import { AuditCsvLimitError, generateAuditCsv } from "@/lib/audit-csv";
import { parseAuditSearchConditions } from "@/lib/audit-search-filters";
import { AuthorizationError, requireActor, requirePermission } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";
import { TimeValidationError } from "@/lib/time";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    requirePermission(actor, "audit:read");
    const conditions = parseAuditSearchConditions(new URL(request.url).searchParams);
    const { content, rowCount } = await generateAuditCsv(database, actor, { conditions });
    await recordAudit(database, {
      action: "csv_exported",
      actorUserId: actor.userId,
      entityType: "audit-logs",
      // Nested, so that a search for an employee does not find exports narrowed to that employee.
      metadata: { conditions, kind: "audit-logs", rowCount },
      organizationId: actor.organizationId,
    });
    return new Response(content, {
      headers: {
        "content-disposition": 'attachment; filename="kinmu-audit-logs.csv"',
        "content-type": "text/csv; charset=utf-8",
      },
    });
  } catch (error) {
    if (error instanceof TimeValidationError)
      return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof AuthorizationError)
      return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof AuditCsvLimitError)
      return Response.json({ error: error.message }, { status: 422 });
    console.error("Could not export audit logs.", error);
    return Response.json({ error: "監査ログのCSVを出力できませんでした。" }, { status: 500 });
  }
}
