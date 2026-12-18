import Link from "next/link";

import { ActionItemsPanel } from "@/components/action-items-panel";
import { AttendancePanel } from "@/components/attendance-panel";
import { ClockIcon, ReportIcon } from "@/components/icons";
import { EmptyState, PageHeader } from "@/components/ui";
import type { PunchType } from "@/lib/attendance";

export function EmployeeHome({
  approvalCount = 0,
  attention,
  attendance,
  dateLabel,
}: {
  approvalCount?: number;
  attention: { corrections: number; leave: number; overtime: number };
  attendance: { actions: PunchType[]; stateLabel: string; workDate: string };
  dateLabel: string;
}) {
  return (
    <main className="employee-home">
      <PageHeader context={dateLabel} status={attendance.stateLabel} title="今日の勤怠">
        現在の状態を確認し、次の打刻を記録します。
      </PageHeader>
      <AttendancePanel initialState={attendance} />
      <ActionItemsPanel summary />
      <section className="home-section">
        <h2>
          <ClockIcon /> 今日の予定
        </h2>
        <EmptyState title="勤務ルールが未設定です">
          労務管理者に勤務ルールの設定を依頼してください。
        </EmptyState>
      </section>
      <section className="home-section">
        <h2>申請と確認</h2>
        <ul className="employee-attention-list">
          {approvalCount > 0 ? (
            <li>
              <Link href="/approvals">
                <span>自分の承認担当</span>
                <strong>{approvalCount}件が審査待ち</strong>
              </Link>
            </li>
          ) : null}
          <li>
            <Link href="/requests">
              <span>勤怠修正</span>
              <strong>{attention.corrections}件が対応中</strong>
            </Link>
          </li>
          <li>
            <Link href="/leave">
              <span>休暇</span>
              <strong>{attention.leave}件が対応中</strong>
            </Link>
          </li>
          <li>
            <Link href="/overtime">
              <span>残業・休日出勤</span>
              <strong>{attention.overtime}件が対応中</strong>
            </Link>
          </li>
        </ul>
      </section>
      <section className="home-section">
        <h2>
          <ReportIcon /> 今月の勤務
        </h2>
        <dl className="work-summary">
          <div>
            <dt>実労働</dt>
            <dd>—</dd>
          </div>
          <div>
            <dt>所定</dt>
            <dd>—</dd>
          </div>
          <div>
            <dt>残業</dt>
            <dd>—</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
