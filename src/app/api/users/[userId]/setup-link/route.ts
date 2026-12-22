import { AuthorizationError, requireActor } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";
import { issueUserSetupLink, UserManagementError } from "@/lib/users";

export async function POST(request: Request, context: { params: Promise<{ userId: string }> }) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    const { userId } = await context.params;
    const { passwordReset, setupToken } = await issueUserSetupLink(database, actor, userId);
    return Response.json(
      { passwordReset, setupUrl: `/activate/${setupToken}` },
      { headers: { "cache-control": "no-store" }, status: 201 },
    );
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof UserManagementError) {
      return Response.json({ error: error.message }, { status: 422 });
    }
    console.error("Could not issue a setup link.", error);
    return Response.json({ error: "リンクを発行できませんでした。" }, { status: 500 });
  }
}
