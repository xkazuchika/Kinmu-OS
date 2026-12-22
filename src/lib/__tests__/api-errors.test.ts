import { describe, expect, it } from "vitest";

import { domainErrorResponse } from "@/lib/api-errors";
import {
  AttendanceCorrectionConflictError,
  AttendanceCorrectionValidationError,
} from "@/lib/attendance-corrections";

describe("domain errors in API responses", () => {
  it("explains a correction that can no longer be approved from the shared inbox", async () => {
    const conflict = domainErrorResponse(new AttendanceCorrectionConflictError(), "失敗しました。");
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toContain("最新の記録を確認");
    const invalid = domainErrorResponse(
      new AttendanceCorrectionValidationError("打刻の順序が正しくありません。"),
      "失敗しました。",
    );
    expect(invalid.status).toBe(422);
  });
});
