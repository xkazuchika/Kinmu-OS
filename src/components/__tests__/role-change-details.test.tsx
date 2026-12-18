import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RoleChangeDetails } from "@/components/role-change-details";

describe("role change confirmation", () => {
  it("shows the person, both roles and the gained review access", () => {
    const html = renderToStaticMarkup(
      <RoleChangeDetails displayName="従業員 花子" from="employee" to="approver" />,
    );
    expect(html).toContain("従業員 花子");
    expect(html).toContain("従業員 → <strong>承認者</strong>");
    expect(html).toContain("できるようになること");
    expect(html).toContain("割り当てられた申請の審査");
    expect(html).not.toContain("できなくなること");
  });

  it("warns that a demoted administrator loses management access", () => {
    const html = renderToStaticMarkup(
      <RoleChangeDetails displayName="労務 管理子" from="hr_admin" to="employee" />,
    );
    expect(html).toContain("できなくなること");
    expect(html).toContain("管理機能");
  });
});
