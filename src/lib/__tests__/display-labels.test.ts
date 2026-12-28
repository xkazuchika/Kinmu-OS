import { describe, expect, it } from "vitest";

import { leaveTransactionReason } from "@/lib/display-labels";

describe("leave transaction reasons", () => {
  const id = "df59b0ac-4f0e-4d2c-9a53-0f6f4c1f7f10";

  it.each([
    ["consumption", `休暇申請 ${id}`, "休暇申請の承認"],
    ["reversal", `休暇申請 ${id} の承認取消`, "承認済み休暇の取消"],
    ["grant", "年次有給休暇の付与", "年次有給休暇の付与"],
    ["adjustment", "前年度の繰越を訂正", "前年度の繰越を訂正"],
    ["expiry", "有効期限の到来", "有効期限の到来"],
  ])("shows %s without the request identifier", (kind, reason, expected) => {
    expect(leaveTransactionReason({ kind, reason })).toBe(expected);
  });
});
