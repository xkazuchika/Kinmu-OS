"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

import { useUnsavedChanges } from "@/components/form-state";
import {
  AsyncButton,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  PageHeader,
  ResultSummary,
  SelectField,
  StatePanel,
  Table,
  TaskContext,
  TextareaField,
  Toast,
  ViewTabPanel,
  ViewTabs,
} from "@/components/ui";
import { useOrganizationTimezone } from "@/components/organization-timezone";
import type { ApprovalCaseStatus } from "@/lib/approval-types";
import { formatDate, formatDateTime, formatWorkDate } from "@/lib/date-format";
import {
  formatLeaveUnits,
  leaveTransactionKindLabels,
  leaveTransactionReason,
  ownRequestStatusLabels,
} from "@/lib/display-labels";
import { currentWorkDate } from "@/lib/time";
import { viewFromSearch } from "@/lib/view-tabs";
import { readJson } from "@/lib/read-json";

const leaveViews = ["apply", "history"] as const;
type LeaveView = (typeof leaveViews)[number];

type LeaveType = {
  code: string;
  consumesBalance: boolean;
  id: string;
  name: string;
  paid: boolean;
};
type Balance = {
  availableUnits: number;
  leaveType: LeaveType;
  ledgerUnits: number;
  nextExpiry: string | null;
  pendingUnits: number;
};
type LeaveRequest = {
  approvalCaseId: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  createdAt: string;
  id: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  reason: string;
  reviewComment: string | null;
  status: ApprovalCaseStatus;
};
type Transaction = {
  effectiveOn: string;
  id: string;
  kind: string;
  leaveTypeId: string;
  reason: string;
  units: number;
};
type RequestPreview = {
  afterAvailableUnits: number | null;
  excluded: Array<{ calendarLabel: string; workDate: string }>;
  included: Array<{
    calendarLabel: string;
    scheduledMinutes: number;
    units: number;
    workDate: string;
  }>;
  leaveType: LeaveType;
  requiredUnits: number;
};
type Draft = {
  from: string;
  leaveTypeId: string;
  reason: string;
  to: string;
  unit: "full_day" | "half_day";
};

export default function MyLeavePage() {
  const timezone = useOrganizationTimezone();
  const today = currentWorkDate(timezone);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [preview, setPreview] = useState<RequestPreview>();
  const [draft, setDraft] = useState<Draft>();
  const [cancelRequest, setCancelRequest] = useState<LeaveRequest>();
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [submitted, setSubmitted] = useState<{ leaveTypeId: string }>();
  const [view, setView] = useState<LeaveView>("apply");
  const [submitting, setSubmitting] = useState(false);
  const [actionContext, setActionContext] = useState({ date: "", employeeId: "" });
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const date = query.get("date") ?? "";
    const employeeId = query.get("employeeId") ?? "";
    const timer = window.setTimeout(() => {
      setActionContext({ date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "", employeeId });
      setView(viewFromSearch(query, leaveViews));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const [dirty, setDirty] = useState(false);
  useUnsavedChanges(dirty);

  const load = useCallback(async () => {
    const [typeResponse, ledgerResponse] = await Promise.all([
      fetch("/api/leave/types"),
      fetch(`/api/leave/ledger?asOf=${today}`),
    ]);
    const [typePayload, ledgerPayload] = await Promise.all([
      readJson(typeResponse),
      readJson(ledgerResponse),
    ]);
    if (!typeResponse.ok || !ledgerResponse.ok) {
      setError(
        String(typePayload.error ?? ledgerPayload.error ?? "休暇情報を取得できませんでした。"),
      );
      return;
    }
    setLeaveTypes((typePayload.leaveTypes as LeaveType[]) ?? []);
    setBalances((ledgerPayload.balances as Balance[]) ?? []);
    setRequests((ledgerPayload.requests as LeaveRequest[]) ?? []);
    setTransactions((ledgerPayload.transactions as Transaction[]) ?? []);
    setError(undefined);
  }, [today]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function previewRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextDraft = {
      from: String(data.get("from") ?? ""),
      leaveTypeId: String(data.get("leaveTypeId") ?? ""),
      reason: String(data.get("reason") ?? ""),
      to: String(data.get("to") ?? ""),
      unit: String(data.get("unit")) as Draft["unit"],
    };
    setSubmitting(true);
    setError(undefined);
    const response = await fetch("/api/leave/requests", {
      body: JSON.stringify({ ...nextDraft, action: "preview" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const result = await readJson(response);
    setSubmitting(false);
    if (!response.ok) {
      setError(String(result.error ?? "休暇申請を確認できませんでした。"));
      return;
    }
    setDraft(nextDraft);
    setPreview(result.preview as RequestPreview);
  }

  async function submitRequest() {
    if (!draft) return;
    setSubmitting(true);
    setError(undefined);
    const response = await fetch("/api/leave/requests", {
      body: JSON.stringify({ ...draft, action: "create" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const result = await readJson(response);
    setSubmitting(false);
    if (!response.ok) {
      setError(String(result.error ?? "休暇申請を送信できませんでした。"));
      setPreview(undefined);
      return;
    }
    setPreview(undefined);
    setDraft(undefined);
    setDirty(false);
    setSuccess(undefined);
    setSubmitted({ leaveTypeId: draft.leaveTypeId });
    await load();
  }

  async function cancel() {
    if (!cancelRequest) return;
    setSubmitting(true);
    setError(undefined);
    const response = await fetch(`/api/leave/requests/${cancelRequest.id}`, {
      body: JSON.stringify({ action: "cancel" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const result = await readJson(response);
    setSubmitting(false);
    if (!response.ok) {
      setError(String(result.error ?? "休暇申請を取り消せませんでした。"));
      setCancelRequest(undefined);
      return;
    }
    setCancelRequest(undefined);
    setSubmitted(undefined);
    setSuccess("審査待ちの休暇申請を取り消しました。");
    await load();
  }

  function changeView(next: LeaveView) {
    setView(next);
    const query = new URLSearchParams(window.location.search);
    if (next === "apply") query.delete("view");
    else query.set("view", next);
    const search = query.toString();
    window.history.replaceState(null, "", search ? `/leave?${search}` : "/leave");
  }

  const submittedBalance = submitted
    ? balances.find((balance) => balance.leaveType.id === submitted.leaveTypeId)
    : undefined;

  return (
    <main className="registry-page feature-page">
      <PageHeader
        status={balances.length > 0 ? `${balances.length}種類の残高` : "残高未付与"}
        title="休暇"
      >
        利用可能な残高と対象勤務日を確認して、全日・半日の休暇を申請します。
      </PageHeader>
      <TaskContext
        screenId="leave"
        completion="対象勤務日と申請後の残高を確認し、休暇申請を審査へ提出します。"
        prerequisites={["休暇種別と利用可能残高を確認してください。"]}
      />
      <Toast tone="error">{error}</Toast>
      <Toast tone="success">{success}</Toast>
      {submitted && view === "apply" ? (
        <ResultSummary
          action={
            <Button onClick={() => changeView("history")} type="button" variant="secondary">
              申請履歴で確認
            </Button>
          }
          title="休暇申請を提出しました"
        >
          <p>審査待ちの申請として保存し、残高から予約しました。</p>
          {submittedBalance ? (
            <p>
              {submittedBalance.leaveType.name}の利用可能残高:{" "}
              <strong>
                {submittedBalance.leaveType.consumesBalance
                  ? formatLeaveUnits(submittedBalance.availableUnits)
                  : "残高管理なし"}
              </strong>
              （審査待ち {formatLeaveUnits(submittedBalance.pendingUnits)}）
            </p>
          ) : null}
        </ResultSummary>
      ) : null}

      <section className="feature-section" aria-labelledby="my-leave-balance-heading">
        <div>
          <h2 id="my-leave-balance-heading">利用可能な休暇</h2>
          <p>利用可能残高には、審査待ち申請の予約分が反映されています。</p>
        </div>
        {balances.length === 0 ? (
          <StatePanel kind="notConfigured" title="休暇残高がありません">
            <p>管理者が休暇を付与すると、利用可能な日数がここに表示されます。</p>
          </StatePanel>
        ) : (
          <dl className="balance-grid">
            {balances.map((balance) => (
              <div key={balance.leaveType.id}>
                <dt>{balance.leaveType.name}</dt>
                <dd>
                  {balance.leaveType.consumesBalance
                    ? formatLeaveUnits(balance.availableUnits)
                    : "残高管理なし"}
                </dd>
                <small>
                  審査待ち {formatLeaveUnits(balance.pendingUnits)}
                  {balance.nextExpiry ? `・次回失効 ${formatWorkDate(balance.nextExpiry)}` : ""}
                </small>
              </div>
            ))}
          </dl>
        )}
      </section>

      <ViewTabs
        current={view}
        idPrefix="leave"
        label="休暇の表示"
        onChange={changeView}
        views={[
          { id: "apply", label: "申請する" },
          { id: "history", label: "履歴" },
        ]}
      />
      <ViewTabPanel current={view} idPrefix="leave" view="apply">
        <section className="feature-section" aria-labelledby="leave-request-heading">
          <div>
            <h2 id="leave-request-heading">休暇を申請</h2>
            <p>休日は自動で除外され、送信前に対象勤務日と申請後残高を確認できます。</p>
          </div>
          <form
            key={actionContext.date}
            className="feature-form"
            onChange={() => setDirty(true)}
            onSubmit={previewRequest}
          >
            <SelectField
              description="有給・無給と、残高を消費する種別かを確認してください。"
              id="request-leave-type"
              label="休暇種別"
              name="leaveTypeId"
              required
            >
              <option value="">選択してください</option>
              {leaveTypes.map((leaveType) => (
                <option key={leaveType.id} value={leaveType.id}>
                  {leaveType.name}（{leaveType.paid ? "有給" : "無給"}）
                </option>
              ))}
            </SelectField>
            <SelectField
              description="半日は0.5日として残高から差し引かれます。"
              id="request-unit"
              label="申請単位"
              name="unit"
              required
            >
              <option value="full_day">全日</option>
              <option value="half_day">半日</option>
            </SelectField>
            <Field
              defaultValue={actionContext.date || today}
              description="休日は送信前の確認で自動的に除外されます。"
              id="request-from"
              label="開始日"
              name="from"
              required
              type="date"
            />
            <Field
              defaultValue={actionContext.date || today}
              id="request-to"
              label="終了日"
              name="to"
              required
              type="date"
            />
            <TextareaField
              constraint="500文字以内で入力してください。"
              example="私用のため"
              id="request-reason"
              label="申請理由"
              maxLength={500}
              name="reason"
              required
              rows={3}
            />
            <AsyncButton
              pending={submitting}
              pendingLabel="対象日と残高を確認しています"
              type="submit"
            >
              対象日と残高を確認
            </AsyncButton>
          </form>
        </section>
      </ViewTabPanel>
      <ViewTabPanel current={view} idPrefix="leave" view="history">
        <section className="feature-section" aria-labelledby="leave-history-heading">
          <div>
            <h2 id="leave-history-heading">申請履歴</h2>
            <p>
              審査待ちの申請はここで取り消せます。差し戻された申請は、理由を確認して修正するか取り消します。承認済みの休暇の取消は、管理者へ連絡してください。
            </p>
          </div>
          {requests.length === 0 ? (
            <EmptyState title="申請履歴はありません">
              休暇申請を送信するとここに表示されます。
            </EmptyState>
          ) : (
            <Table label="休暇申請履歴" responsive>
              <thead>
                <tr>
                  <th>申請日</th>
                  <th>休暇</th>
                  <th>理由</th>
                  <th>状態</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((request) => (
                  <tr key={request.id}>
                    <td data-label="申請日">{formatDate(request.createdAt, timezone)}</td>
                    <td data-label="休暇">
                      {request.leaveTypeName}
                      <br />
                      <small>{request.leaveTypeCode}</small>
                    </td>
                    <td data-label="理由">
                      {request.reason}
                      {request.reviewComment ? (
                        <>
                          <br />
                          <small>審査コメント: {request.reviewComment}</small>
                        </>
                      ) : null}
                      {request.cancelReason && request.cancelledAt ? (
                        <>
                          <br />
                          <small>
                            承認後の取消: {request.cancelReason}（{request.cancelledByName}・
                            {formatDateTime(request.cancelledAt, timezone)}）
                          </small>
                        </>
                      ) : null}
                    </td>
                    <td data-label="状態">
                      <span className={`status-pill status-pill--${request.status}`}>
                        {ownRequestStatusLabels[request.status]}
                      </span>
                    </td>
                    <td data-label="操作">
                      {request.status === "returned" && request.approvalCaseId ? (
                        <Link
                          className="ui-button ui-button--secondary"
                          href={`/requests/${request.approvalCaseId}`}
                        >
                          理由を確認して修正
                        </Link>
                      ) : request.status === "pending" ? (
                        <Button
                          disabled={submitting}
                          onClick={() => setCancelRequest(request)}
                          type="button"
                          variant="danger"
                        >
                          取り消す
                        </Button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>

        <section className="feature-section" aria-labelledby="my-leave-ledger-heading">
          <div>
            <h2 id="my-leave-ledger-heading">残高の履歴</h2>
            <p>付与、調整、消化、戻し、失効を時系列で確認できます。</p>
          </div>
          {transactions.length ? (
            <Table label="自分の休暇台帳" responsive>
              <thead>
                <tr>
                  <th>日付</th>
                  <th>休暇</th>
                  <th>取引</th>
                  <th>単位</th>
                  <th>理由</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((transaction) => (
                  <tr key={transaction.id}>
                    <td data-label="日付">{formatWorkDate(transaction.effectiveOn)}</td>
                    <td data-label="休暇">
                      {leaveTypes.find((item) => item.id === transaction.leaveTypeId)?.name ??
                        "休暇"}
                    </td>
                    <td data-label="取引">
                      {leaveTransactionKindLabels[transaction.kind] ?? transaction.kind}
                    </td>
                    <td data-label="単位">
                      {transaction.units > 0 ? "+" : ""}
                      {formatLeaveUnits(transaction.units)}
                    </td>
                    <td data-label="理由">{leaveTransactionReason(transaction)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <EmptyState title="残高履歴はありません">
              休暇が付与されると履歴を確認できます。
            </EmptyState>
          )}
        </section>
      </ViewTabPanel>

      <ConfirmDialog
        confirmDisabled={submitting}
        confirmLabel="この内容で申請"
        onCancel={() => {
          setPreview(undefined);
          setDraft(undefined);
        }}
        onConfirm={() => void submitRequest()}
        open={Boolean(preview)}
        title="休暇申請を送信しますか？"
      >
        {preview ? (
          <div className="request-preview">
            <p>
              <strong>{preview.leaveType.name}</strong>を{formatLeaveUnits(preview.requiredUnits)}
              申請します。
            </p>
            <ul>
              {preview.included.map((day) => (
                <li key={day.workDate}>
                  {formatWorkDate(day.workDate)}・{day.units === 2 ? "全日" : "半日"}・
                  {day.calendarLabel}
                </li>
              ))}
            </ul>
            {preview.excluded.length ? (
              <p>
                休日として除外:{" "}
                {preview.excluded.map((day) => formatWorkDate(day.workDate)).join("、")}
              </p>
            ) : null}
            <p>
              申請後の利用可能残高:{" "}
              {preview.afterAvailableUnits === null
                ? "残高管理なし"
                : formatLeaveUnits(preview.afterAvailableUnits)}
            </p>
          </div>
        ) : (
          <p />
        )}
      </ConfirmDialog>
      <ConfirmDialog
        confirmDisabled={submitting}
        confirmLabel="申請を取り消す"
        onCancel={() => setCancelRequest(undefined)}
        onConfirm={() => void cancel()}
        open={Boolean(cancelRequest)}
        title="審査待ち申請を取り消しますか？"
      >
        <p>{cancelRequest?.leaveTypeName}の予約残高が解放されます。</p>
      </ConfirmDialog>
    </main>
  );
}
