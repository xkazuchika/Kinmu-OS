import { listPunchesForProxyCorrection } from "@/lib/attendance-corrections";
import { attendanceCorrectionErrorResponse } from "@/lib/attendance-correction-http";
import { requireActor } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const actor = await requireActor(database, request);
    const query = new URL(request.url).searchParams;
    return Response.json({
      punches: await listPunchesForProxyCorrection(database, actor, {
        employeeId: query.get("employeeId") ?? "",
        workDate: query.get("workDate") ?? "",
      }),
    });
  } catch (error) {
    return attendanceCorrectionErrorResponse(error, "対象日の打刻を取得できませんでした。");
  }
}
