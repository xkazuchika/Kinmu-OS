import Link from "next/link";

import type { WorkflowProgress, WorkflowStepStatus } from "@/lib/workflow-progress";

const statusLabel: Readonly<Record<WorkflowStepStatus, string>> = {
  blocked: "要対応",
  completed: "完了",
  in_progress: "次に対応",
  not_applicable: "対象外",
  not_started: "未着手",
};

export function WorkflowProgressPanel({
  deferredReason,
  progress,
  title,
}: {
  /** Set when another workflow comes first: the steps stay visible but no next step is offered. */
  deferredReason?: string;
  progress: WorkflowProgress;
  title: string;
}) {
  const allComplete = progress.completedCount === progress.totalCount;
  if (deferredReason) {
    return (
      <section className="workflow-progress workflow-progress--deferred">
        <header>
          <h2>{title}</h2>
          <p className="workflow-progress__count">初期設定の後に進めます</p>
        </header>
        <p>{deferredReason}</p>
        <details>
          <summary>工程を表示</summary>
          <ol>
            {progress.steps.map((step, index) => (
              <li
                className={`workflow-progress__step workflow-progress__step--${step.status}`}
                key={step.id}
              >
                <span aria-hidden="true" className="workflow-progress__number">
                  {index + 1}
                </span>
                <div>
                  <h3>{step.label}</h3>
                  <span className="workflow-progress__status">{statusLabel[step.status]}</span>
                </div>
              </li>
            ))}
          </ol>
        </details>
      </section>
    );
  }
  return (
    <section className="workflow-progress">
      <header>
        <h2>{title}</h2>
        <p className="workflow-progress__count">
          {allComplete
            ? "すべての工程が完了しました"
            : `${progress.totalCount}工程のうち${progress.completedCount}工程が完了`}
        </p>
      </header>
      <ol>
        {progress.steps.map((step, index) => (
          <li
            className={`workflow-progress__step workflow-progress__step--${step.status}`}
            key={step.id}
          >
            <span aria-hidden="true" className="workflow-progress__number">
              {index + 1}
            </span>
            <div>
              <h3>{step.label}</h3>
              <span className="workflow-progress__status">{statusLabel[step.status]}</span>
              {step.reason ? <p>{step.reason}</p> : null}
            </div>
            {step.status !== "completed" && step.status !== "not_applicable" ? (
              <Link className="ui-button ui-button--secondary" href={step.href}>
                {step.status === "blocked" ? "対応する" : "この作業を開く"}
              </Link>
            ) : null}
          </li>
        ))}
      </ol>
      {progress.current ? (
        <div className="workflow-progress__next">
          <span>次にやること</span>
          <strong>{progress.current.label}</strong>
          <Link className="ui-button ui-button--primary" href={progress.current.href}>
            {progress.current.status === "blocked" ? "未完了を確認" : "作業を始める"}
          </Link>
        </div>
      ) : null}
    </section>
  );
}
