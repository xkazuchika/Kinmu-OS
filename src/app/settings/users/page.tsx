"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { useUnsavedChanges } from "@/components/form-state";
import {
  AsyncButton,
  Button,
  ConfirmDialog,
  Field,
  FilterBar,
  FilterChip,
  ListHeader,
  PageHeader,
  ResultSummary,
  SelectField,
  StatePanel,
  Table,
  TaskContext,
  Toast,
} from "@/components/ui";
import { RoleChangeDetails } from "@/components/role-change-details";
import {
  activeUserFilterLabels,
  emptyUserFilters,
  filterUsers,
  roleLabels,
  userStatusLabels,
  type AdminUser,
  type AdminUserRole,
  type UserFilters,
} from "@/lib/user-admin";

type User = AdminUser;

function linkActionTitle(user: User) {
  return user.status === "active" ? "パスワード再設定リンクを発行" : "設定リンクを再発行";
}

/** The link appears above a list that can be long. */
function revealSetupLink(node: HTMLElement | null) {
  node?.scrollIntoView({ block: "center" });
}

export default function UsersSettingsPage() {
  const [error, setError] = useState<string>();
  const [pendingAction, setPendingAction] = useState<{
    displayName: string;
    enabled: boolean;
    userId: string;
  }>();
  const [pendingRole, setPendingRole] = useState<{ to: AdminUserRole; user: User }>();
  // Focus goes back to the role select that opened the confirmation.
  const roleTriggerRef = useRef<HTMLElement | null>(null);
  const [success, setSuccess] = useState<string>();
  const [filters, setFilters] = useState<UserFilters>(emptyUserFilters);
  const [setupLink, setSetupLink] = useState<{ name: string; reset: boolean; url: string }>();
  const [pendingLink, setPendingLink] = useState<User>();
  const [users, setUsers] = useState<User[]>([]);
  const [dirty, setDirty] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  useUnsavedChanges(dirty);

  const loadUsers = useCallback(async () => {
    const response = await fetch("/api/users");
    const payload = (await response.json()) as { error?: string; users?: User[] };

    if (!response.ok || !payload.users) {
      setError(payload.error ?? "利用者一覧を取得できませんでした。");
      setLoaded(true);
      return;
    }

    setUsers(payload.users);
    setLoaded(true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadUsers(), 0);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setSetupLink(undefined);
    setSubmitting(true);
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;

    const response = await fetch("/api/users", {
      body: JSON.stringify(values),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const payload = (await response.json()) as { error?: string; setupUrl?: string };
    setSubmitting(false);

    if (!response.ok || !payload.setupUrl) {
      setError(payload.error ?? "利用者を作成できませんでした。");
      return;
    }

    event.currentTarget.reset();
    setDirty(false);
    showSetupLink(values.displayName, false, payload.setupUrl);
    await loadUsers();
  }

  function showSetupLink(name: string, reset: boolean, path: string) {
    // The person receiving the link needs the whole address, not only the path.
    setSetupLink({ name, reset, url: new URL(path, window.location.origin).href });
  }

  async function issueSetupLink(user: User) {
    setError(undefined);
    setSuccess(undefined);
    setSetupLink(undefined);
    const response = await fetch(`/api/users/${user.id}/setup-link`, { method: "POST" });
    const payload = (await response.json()) as {
      error?: string;
      passwordReset?: boolean;
      setupUrl?: string;
    };
    if (!response.ok || !payload.setupUrl) {
      setError(payload.error ?? "リンクを発行できませんでした。");
      return;
    }
    showSetupLink(user.displayName, Boolean(payload.passwordReset), payload.setupUrl);
  }

  async function updateUser(
    userId: string,
    values: Record<string, unknown>,
    successMessage: string,
  ) {
    setError(undefined);
    setSuccess(undefined);
    const response = await fetch(`/api/users/${userId}`, {
      body: JSON.stringify(values),
      headers: { "content-type": "application/json" },
      method: "PATCH",
    });
    const payload = (await response.json()) as { error?: string };

    if (!response.ok) {
      setError(payload.error ?? "利用者を更新できませんでした。");
      return;
    }

    setSuccess(successMessage);
    await loadUsers();
  }

  const visibleUsers = filterUsers(users, filters);
  const filterLabels = activeUserFilterLabels(filters);

  return (
    <main className="settings-page">
      <PageHeader
        actions={
          <Button onClick={() => void loadUsers()} type="button" variant="secondary">
            一覧を更新
          </Button>
        }
        status={loaded ? `${users.length}名` : "読み込み中"}
        title="利用者管理"
      >
        ログインできる人、役割、従業員台帳との紐付け前提を管理します。
      </PageHeader>
      <TaskContext
        screenId="settings.users"
        completion="設定リンクを本人へ渡し、有効な利用者と正しい役割を確認します。"
        prerequisites={["従業員本人には、従業員台帳側で利用者を紐付けてください。"]}
      />

      <section aria-labelledby="create-user-heading">
        <h2 id="create-user-heading">利用者を追加</h2>
        <form onChange={() => setDirty(true)} onSubmit={createUser}>
          <Field fieldSize="medium" id="displayName" label="氏名" name="displayName" required />
          <Field
            description="設定リンクを渡す本人のメールアドレスです。"
            fieldSize="long"
            id="email"
            label="メールアドレス"
            name="email"
            required
            type="email"
          />
          <SelectField
            defaultValue="employee"
            description="承認者は割り当てられた申請だけを審査できます。所有者・労務管理者は管理機能へアクセスできます。"
            id="role"
            label="役割"
            name="role"
          >
            <option value="employee">従業員</option>
            <option value="approver">承認者</option>
            <option value="hr_admin">労務管理者</option>
            <option value="owner">所有者</option>
          </SelectField>
          <AsyncButton pending={submitting} pendingLabel="設定リンクを発行しています" type="submit">
            設定リンクを発行
          </AsyncButton>
        </form>
      </section>

      <section aria-labelledby="users-heading">
        <div className="section-heading">
          <h2 id="users-heading">利用者一覧</h2>
        </div>
        <Toast tone="error">{error}</Toast>
        <Toast tone="success">{success}</Toast>
        {setupLink ? (
          <ResultSummary
            title={
              setupLink.reset ? "パスワード再設定リンクを発行しました" : "設定リンクを発行しました"
            }
          >
            <p>
              {setupLink.name}
              さん本人へ、安全な経路で渡してください。有効期限は48時間で、この画面を離れると再表示できません。
            </p>
            <a className="setup-link" href={setupLink.url} ref={revealSetupLink}>
              {setupLink.url}
            </a>
          </ResultSummary>
        ) : null}
        <FilterBar>
          <Field
            fieldSize="medium"
            id="user-filter-query"
            label="氏名・メールアドレス"
            onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            type="search"
            value={filters.query}
          />
          <SelectField
            id="user-filter-role"
            label="役割"
            onChange={(event) =>
              setFilters({ ...filters, role: event.target.value as UserFilters["role"] })
            }
            value={filters.role}
          >
            <option value="">すべて</option>
            {Object.entries(roleLabels).map(([role, label]) => (
              <option key={role} value={role}>
                {label}
              </option>
            ))}
          </SelectField>
          <SelectField
            id="user-filter-status"
            label="状態"
            onChange={(event) =>
              setFilters({ ...filters, status: event.target.value as UserFilters["status"] })
            }
            value={filters.status}
          >
            <option value="">すべて</option>
            {Object.entries(userStatusLabels).map(([status, label]) => (
              <option key={status} value={status}>
                {label}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        {users.length > 0 ? (
          <ListHeader
            actions={
              filterLabels.length > 0 ? (
                <Button onClick={() => setFilters(emptyUserFilters)} type="button" variant="text">
                  条件を解除
                </Button>
              ) : undefined
            }
            filteredCount={visibleUsers.length}
            totalCount={users.length}
          >
            {filterLabels.length > 0
              ? filterLabels.map((label) => <FilterChip key={label}>{label}</FilterChip>)
              : null}
          </ListHeader>
        ) : null}
        {users.length > 0 && visibleUsers.length === 0 ? (
          <StatePanel
            action={
              <Button
                onClick={() => setFilters(emptyUserFilters)}
                type="button"
                variant="secondary"
              >
                条件を解除して全員を表示
              </Button>
            }
            kind="noSearchResults"
            title="条件に一致する利用者はいません"
          >
            <p>氏名・メールアドレス、役割、状態の条件を見直してください。</p>
          </StatePanel>
        ) : users.length === 0 ? (
          <StatePanel
            action={
              <Button onClick={() => void loadUsers()} type="button" variant="secondary">
                利用者を読み込む
              </Button>
            }
            kind="noRecords"
            title={loaded ? "利用者が登録されていません" : "利用者を読み込んでいます"}
          >
            <p>
              {loaded
                ? "上のフォームから最初の利用者を追加してください。"
                : "役割と状態を確認しています。"}
            </p>
          </StatePanel>
        ) : (
          <Table label="利用者一覧" responsive>
            <thead>
              <tr>
                <th>氏名</th>
                <th>メールアドレス</th>
                <th>役割</th>
                <th>状態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((user) => (
                <tr key={user.id}>
                  <td data-label="氏名">{user.displayName}</td>
                  <td data-label="メールアドレス">{user.email}</td>
                  <td data-label="役割">
                    <select
                      aria-label={`${user.displayName}の役割`}
                      // The change is only saved after the confirmation dialog.
                      onChange={(event) => {
                        roleTriggerRef.current = event.currentTarget;
                        setPendingRole({ to: event.target.value as AdminUserRole, user });
                      }}
                      value={user.role}
                    >
                      {Object.entries(roleLabels).map(([role, label]) => (
                        <option key={role} value={role}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="状態">{userStatusLabels[user.status]}</td>
                  <td data-label="操作">
                    <div className="approval-inline-actions">
                      {user.status === "disabled" ? null : (
                        <Button
                          onClick={() => setPendingLink(user)}
                          type="button"
                          variant="secondary"
                        >
                          {user.status === "active" ? "パスワード再設定" : "リンク再発行"}
                        </Button>
                      )}
                      <Button
                        onClick={() => {
                          const enabling = user.status === "disabled";
                          setPendingAction({
                            displayName: user.displayName,
                            enabled: enabling,
                            userId: user.id,
                          });
                        }}
                        type="button"
                        variant="secondary"
                      >
                        {user.status === "disabled" ? "再有効化" : "無効化"}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
      <ConfirmDialog
        confirmLabel={pendingAction?.enabled ? "再有効化" : "無効化"}
        onCancel={() => setPendingAction(undefined)}
        onConfirm={() => {
          if (pendingAction) {
            void updateUser(
              pendingAction.userId,
              { enabled: pendingAction.enabled },
              pendingAction.enabled
                ? `${pendingAction.displayName}を再有効化しました。`
                : `${pendingAction.displayName}を無効化しました。`,
            );
          }
          setPendingAction(undefined);
        }}
        open={Boolean(pendingAction)}
        title={pendingAction?.enabled ? "利用者を再有効化" : "利用者を無効化"}
      >
        {pendingAction?.enabled
          ? `${pendingAction.displayName}が再びログインできるようになります。`
          : `${pendingAction?.displayName ?? "この利用者"}は直ちにログインできなくなります。過去の記録は保持されます。`}
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel="リンクを発行"
        onCancel={() => setPendingLink(undefined)}
        onConfirm={() => {
          if (pendingLink) void issueSetupLink(pendingLink);
          setPendingLink(undefined);
        }}
        open={Boolean(pendingLink)}
        title={pendingLink ? linkActionTitle(pendingLink) : ""}
      >
        {pendingLink?.status === "active"
          ? `${pendingLink.displayName}さんが新しいパスワードを設定するためのリンクです。設定が終わると、以前のパスワードとログイン中の端末は使えなくなります。本人からの依頼であることを確認してください。`
          : `${pendingLink?.displayName ?? ""}さんへ新しい設定リンクを発行します。以前に渡したリンクは使えなくなります。`}
      </ConfirmDialog>
      <ConfirmDialog
        confirmLabel="役割を変更"
        onCancel={() => setPendingRole(undefined)}
        onConfirm={() => {
          if (pendingRole) {
            void updateUser(
              pendingRole.user.id,
              { role: pendingRole.to },
              `${pendingRole.user.displayName}の役割を${roleLabels[pendingRole.to]}に変更しました。`,
            );
          }
          setPendingRole(undefined);
        }}
        open={Boolean(pendingRole)}
        returnFocusRef={roleTriggerRef}
        title="役割を変更しますか？"
      >
        {pendingRole ? (
          <RoleChangeDetails
            displayName={pendingRole.user.displayName}
            from={pendingRole.user.role}
            to={pendingRole.to}
          />
        ) : (
          <p />
        )}
      </ConfirmDialog>
    </main>
  );
}
