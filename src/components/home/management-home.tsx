import Link from "next/link";

import { ActionItemsPanel } from "@/components/action-items-panel";
import { EmptyState, PageHeader } from "@/components/ui";
import { WorkflowProgressPanel } from "@/components/workflow-progress";
import type { managementDashboard } from "@/lib/reporting";
import { dashboardSummaryGroups } from "@/lib/dashboard-summary";
import { homeNextStep, type WorkflowProgress } from "@/lib/workflow-progress";

export function ManagementHome({
  initialProgress,
  monthlyProgress,
  summary,
}: {
  initialProgress: WorkflowProgress;
  monthlyProgress: WorkflowProgress;
  summary: Awaited<ReturnType<typeof managementDashboard>>;
}) {
  const next = homeNextStep(initialProgress, monthlyProgress);
  return (
    <main className="management-home">
      <PageHeader status={next ? `次: ${next.step.label}` : "今月の作業は完了"} title="今日の状況">
        確認が必要な項目と、次に進める月次業務をまとめます。
      </PageHeader>
      <ActionItemsPanel summary />
      {next?.phase === "initial" ? (
        <>
          <WorkflowProgressPanel progress={initialProgress} title="初期設定" />
          <WorkflowProgressPanel
            deferredReason="初期設定が終わると、ここから月次業務を進めます。"
            progress={monthlyProgress}
            title="今月の業務"
          />
        </>
      ) : (
        <WorkflowProgressPanel progress={monthlyProgress} title="今月の業務" />
      )}
      <div className="dashboard-groups">
        {dashboardSummaryGroups(summary).map((group) => (
          <section
            aria-labelledby={`dashboard-group-${group.id}`}
            className="dashboard-group"
            data-group={group.id}
            key={group.id}
          >
            <h2 id={`dashboard-group-${group.id}`}>{group.title}</h2>
            <dl className="dashboard-summary">
              {group.items.map((item) => (
                <div data-state={item.state} key={item.label}>
                  <dt>{item.label}</dt>
                  <dd>{item.href ? <Link href={item.href}>{item.value}</Link> : item.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <section className="home-section payroll-home-link">
        <div>
          <p>月次締めの次の仕事</p>
          <h2>給与連携CSVを準備</h2>
          <span>締め済み勤怠を全件検査し、再現可能なCSVとして出力します。</span>
        </div>
        <Link className="ui-button ui-button--secondary" href="/payroll-exports">
          給与連携を開く
        </Link>
      </section>
      <section className="home-section">
        <h2>従業員別の残業</h2>
        {summary.overtime.length === 0 ? (
          <EmptyState
            action={<Link href="/employees">従業員台帳を開く</Link>}
            title="集計対象がありません"
          >
            退勤済みの勤務実績がここに表示されます。
          </EmptyState>
        ) : (
          <ul className="overtime-ranking">
            {summary.overtime.slice(0, 10).map((row) => (
              <li key={row.employeeId}>
                <Link href={`/attendance?employeeId=${row.employeeId}`}>{row.displayName}</Link>
                <strong>
                  {Math.floor(row.overtimeMinutes / 60)}時間{row.overtimeMinutes % 60}分
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
