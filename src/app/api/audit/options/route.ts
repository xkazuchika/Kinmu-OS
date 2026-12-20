import { auditSearchOptions } from "@/lib/audit-references";
import { AuthorizationError, requireActor, requirePermission } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    requirePermission(actor, "audit:read");
    return Response.json(await auditSearchOptions(database, actor.organizationId));
  } catch (error) {
    if (error instanceof AuthorizationError)
      return Response.json({ error: error.message }, { status: 403 });
    console.error("Could not load audit search options.", error);
    return Response.json({ error: "監査ログの検索条件を取得できませんでした。" }, { status: 500 });
  }
}
