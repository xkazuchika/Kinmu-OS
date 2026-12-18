import { describe, expect, it } from "vitest";

import {
  activeUserFilterLabels,
  emptyUserFilters,
  filterUsers,
  roleChangeSummary,
  type AdminUser,
} from "@/lib/user-admin";

const users: AdminUser[] = [
  {
    displayName: "従業員 花子",
    email: "hanako@example.com",
    id: "1",
    role: "employee",
    status: "active",
  },
  {
    displayName: "承認 太郎",
    email: "taro@example.com",
    id: "2",
    role: "approver",
    status: "disabled",
  },
  {
    displayName: "労務 管理子",
    email: "HR@example.com",
    id: "3",
    role: "hr_admin",
    status: "active",
  },
];

describe("user administration", () => {
  it("explains that an approver can review assigned requests", () => {
    expect(roleChangeSummary("employee", "approver")).toEqual({
      gains: ["割り当てられた申請の審査"],
      losses: [],
    });
  });

  it("explains that an HR admin demoted to employee loses management access", () => {
    const summary = roleChangeSummary("hr_admin", "employee");
    expect(summary.gains).toEqual([]);
    expect(summary.losses).toContain(
      "管理機能（従業員台帳、勤怠一覧、月次締め、設定、レポート）へのアクセス",
    );
    expect(summary.losses).toContain("割り当てられた申請の審査");
  });

  it("filters by partial name or email, role and status", () => {
    expect(
      filterUsers(users, { ...emptyUserFilters, query: "花子" }).map((user) => user.id),
    ).toEqual(["1"]);
    expect(
      filterUsers(users, { ...emptyUserFilters, query: "hr@" }).map((user) => user.id),
    ).toEqual(["3"]);
    expect(
      filterUsers(users, { ...emptyUserFilters, status: "disabled" }).map((user) => user.id),
    ).toEqual(["2"]);
    expect(filterUsers(users, { query: "", role: "employee", status: "disabled" })).toEqual([]);
    expect(filterUsers(users, emptyUserFilters)).toHaveLength(3);
  });

  it("lists the filters in effect", () => {
    expect(activeUserFilterLabels({ query: " 花子 ", role: "approver", status: "active" })).toEqual(
      ["氏名・メール: 花子", "役割: 承認者", "状態: 有効"],
    );
    expect(activeUserFilterLabels(emptyUserFilters)).toEqual([]);
  });
});
