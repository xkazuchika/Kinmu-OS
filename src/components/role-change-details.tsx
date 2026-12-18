import { roleChangeSummary, roleLabels, type AdminUserRole } from "@/lib/user-admin";

/** Body of the role change confirmation: who, from what to what, and what access changes. */
export function RoleChangeDetails({
  displayName,
  from,
  to,
}: {
  displayName: string;
  from: AdminUserRole;
  to: AdminUserRole;
}) {
  const { gains, losses } = roleChangeSummary(from, to);
  return (
    <div className="role-change-details">
      <dl>
        <div>
          <dt>対象者</dt>
          <dd>{displayName}</dd>
        </div>
        <div>
          <dt>役割</dt>
          <dd>
            {roleLabels[from]} → <strong>{roleLabels[to]}</strong>
          </dd>
        </div>
      </dl>
      {gains.length > 0 ? (
        <>
          <h3>できるようになること</h3>
          <ul>
            {gains.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      ) : null}
      {losses.length > 0 ? (
        <>
          <h3>できなくなること</h3>
          <ul>
            {losses.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p>変更は保存時に監査ログへ記録されます。</p>
    </div>
  );
}
