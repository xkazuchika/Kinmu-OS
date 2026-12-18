export type AdminUserRole = "approver" | "employee" | "hr_admin" | "owner";
export type AdminUserStatus = "active" | "disabled" | "pending_setup";

export type AdminUser = Readonly<{
  displayName: string;
  email: string;
  id: string;
  role: AdminUserRole;
  status: AdminUserStatus;
}>;

export const roleLabels: Readonly<Record<AdminUserRole, string>> = {
  approver: "承認者",
  employee: "従業員",
  hr_admin: "労務管理者",
  owner: "所有者",
};

export const userStatusLabels: Readonly<Record<AdminUserStatus, string>> = {
  active: "有効",
  disabled: "無効",
  pending_setup: "設定待ち",
};

const capabilities: Readonly<Record<AdminUserRole, readonly string[]>> = {
  employee: ["自分の打刻・勤務実績・申請"],
  approver: ["自分の打刻・勤務実績・申請", "割り当てられた申請の審査"],
  hr_admin: [
    "自分の打刻・勤務実績・申請",
    "割り当てられた申請の審査",
    "すべての申請の審査",
    "管理機能（従業員台帳、勤怠一覧、月次締め、設定、レポート）へのアクセス",
  ],
  owner: [
    "自分の打刻・勤務実績・申請",
    "割り当てられた申請の審査",
    "すべての申請の審査",
    "管理機能（従業員台帳、勤怠一覧、月次締め、設定、レポート）へのアクセス",
    "所有者の任命と所有者の利用者の管理",
  ],
};

/** What a role change adds and removes, for the confirmation dialog. */
export function roleChangeSummary(from: AdminUserRole, to: AdminUserRole) {
  const before = new Set(capabilities[from]);
  const after = new Set(capabilities[to]);
  return {
    gains: capabilities[to].filter((item) => !before.has(item)),
    losses: capabilities[from].filter((item) => !after.has(item)),
  };
}

export type UserFilters = Readonly<{
  query: string;
  role: "" | AdminUserRole;
  status: "" | AdminUserStatus;
}>;

export const emptyUserFilters: UserFilters = { query: "", role: "", status: "" };

export function filterUsers(users: readonly AdminUser[], filters: UserFilters) {
  const query = filters.query.trim().toLocaleLowerCase("ja-JP");
  return users.filter(
    (user) =>
      (!query ||
        user.displayName.toLocaleLowerCase("ja-JP").includes(query) ||
        user.email.toLocaleLowerCase("ja-JP").includes(query)) &&
      (!filters.role || user.role === filters.role) &&
      (!filters.status || user.status === filters.status),
  );
}

/** Human-readable list of the filters in effect, in display order. */
export function activeUserFilterLabels(filters: UserFilters) {
  return [
    ...(filters.query.trim() ? [`氏名・メール: ${filters.query.trim()}`] : []),
    ...(filters.role ? [`役割: ${roleLabels[filters.role]}`] : []),
    ...(filters.status ? [`状態: ${userStatusLabels[filters.status]}`] : []),
  ];
}
