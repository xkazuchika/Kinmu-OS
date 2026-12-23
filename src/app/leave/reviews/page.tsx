"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

import {
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  PageHeader,
  SelectField,
  Table,
  TextareaField,
  Toast,
} from "@/components/ui";
import { ApprovalCancellationNotice } from "@/components/approval-cancellation";
import type { ApprovalCaseStatus } from "@/lib/approval-types";
import type { PunchType } from "@/lib/attendance";
import { useOrganizationTimezone } from "@/components/organization-timezone";
import { formatDateTime, formatWorkDate } from "@/lib/date-format";
import { currentWorkDate } from "@/lib/time";
import { readJson } from "@/lib/read-json";
import { formatLeaveUnits, punchTypeLabels, reviewStatusLabels } from "@/lib/display-labels";

type Employee = { displayName: string; employeeNumber: string; id: string };
type LeaveRequest = {
  createdAt: string;
  employeeId: string;
  id: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  reason: string;
  reviewedAt: string | null;
  status: ApprovalCaseStatus;
};
type ReviewDetail = {
  balance: {
    availableUnits: number;
    ledgerUnits: number;
    pendingUnits: number;
    version: number;
  } | null;
  cancelledByName: string | null;
  consumedLots: Array<{ expiresOn: string | null; units: number }>;
  days: Array<{ scheduledMinutes: number; units: number; workDate: string }>;
  existingLeave: { requestId: string; workDate: string } | null;
  lots: Array<{ expiresOn: string | null; grantedOn: string; grantedUnits: number; id: string }>;
  ownLeave: boolean;
  punches: Array<{ eventId: string; type: PunchType; workDate: string }>;
  request: LeaveRequest;
  reviewerName: string | null;
  schedules: Array<{
    calendarLabel: string;
    dayKind: string;
    scheduledMinutes: number;
    workDate: string;
  }>;
};

const employeeLabel = (employees: Employee[], employeeId: string) => {
  const employee = employees.find((item) => item.id === employeeId);
  return employee ? `${employee.employeeNumber} ${employee.displayName}` : "従業員";
};

export default function LeaveReviewPage() {
  const timezone = useOrganizationTimezone();
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [status, setStatus] = useState<ApprovalCaseStatus>("pending");
  const [detail, setDetail] = useState<ReviewDetail>();
  const [approval, setApproval] = useState<ReviewDetail>();
  const [rejectComment, setRejectComment] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [actionContext, setActionContext] = useState({ date: "", employeeId: "" });
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const date = query.get("date") ?? "";
    const employeeId = query.get("employeeId") ?? "";
    const timer = window.setTimeout(() => {
      setActionContext({ date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "", employeeId });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const load = useCallback(async () => {
    const [requestResponse, employeeResponse] = await Promise.all([
      fetch(`/api/leave/requests?status=${status}`),
      fetch("/api/employees?status=all"),
    ]);
    const [requestPayload, employeePayload] = await Promise.all([
      readJson(requestResponse),
      readJson(employeeResponse),
    ]);
    if (!requestResponse.ok) {
      setError(String(requestPayload.error ?? "休暇申請を取得できませんでした。"));
      return;
    }
    setRequests((requestPayload.requests as LeaveRequest[]) ?? []);
    setEmployees((employeePayload.employees as Employee[]) ?? []);
    setError(undefined);
  }, [status]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function selectRequest(requestId: string) {
    setError(undefined);
    const response = await fetch(`/api/leave/requests/${requestId}`);
    const payload = await readJson(response);
    if (!response.ok) {
      setError(String(payload.error ?? "休暇申請の詳細を取得できませんでした。"));
      return;
    }
    setDetail(payload.detail as ReviewDetail);
    setRejectComment("");
  }

  async function review(action: "approve" | "reject") {
    const selected = approval ?? detail;
    if (!selected) return;
    setSubmitting(true);
    setError(undefined);
    const response = await fetch(`/api/leave/requests/${selected.request.id}`, {
      body: JSON.stringify({ action, comment: rejectComment }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const payload = await readJson(response);
    setSubmitting(false);
    setApproval(undefined);
    if (!response.ok) {
      setError(String(payload.error ?? "休暇申請を審査できませんでした。"));
      await selectRequest(selected.request.id);
      return;
    }
    setDetail(undefined);
    setRejectComment("");
    setSuccess(action === "approve" ? "休暇申請を承認しました。" : "休暇申請を却下しました。");
    await load();
  }

  async function cancelApproval() {
    if (!detail) return;
    setSubmitting(true);
    setError(undefined);
    setSuccess(undefined);
    const response = await fetch(`/api/leave/requests/${detail.request.id}`, {
      body: JSON.stringify({ action: "cancel_approved", reason: cancelReason }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const payload = await readJson(response);
    setSubmitting(false);
    setCancelling(false);
    setCancelReason("");
    // Whatever the outcome, the list and the detail show the request as it now is.
    await load();
    await selectRequest(detail.request.id);
    if (response.ok) setSuccess("承認済みの休暇を取り消しました。");
    else setError(String(payload.error ?? "承認済みの休暇を取り消せませんでした。"));
  }

  async function confirmAbsence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSubmitting(true);
    setError(undefined);
    const response = await fetch("/api/leave/absences", {
      body: JSON.stringify({
        employeeId: data.get("employeeId"),
        reason: data.get("reason"),
        workDate: data.get("workDate"),
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const payload = await readJson(response);
    setSubmitting(false);
    if (!response.ok) {
      setError(String(payload.error ?? "欠勤を確定できませんでした。"));
      return;
    }
    setSuccess("未解決の勤務日を欠勤として確定しました。");
    form.reset();
  }

  const today = currentWorkDate(timezone);
  const pastDays = detail?.days.some((day) => day.workDate < today);
  const expiredUnits = (detail?.consumedLots ?? [])
    .filter((lot) => lot.expiresOn && lot.expiresOn < today)
    .reduce((sum, lot) => sum + lot.units, 0);

  return (
    <main className="registry-page feature-page">
      <PageHeader title="休暇審査">勤務予定・打刻・残高を確認して単段階で審査します。</PageHeader>
      <Toast tone="error">{error}</Toast>
      <Toast tone="success">{success}</Toast>

      <section className="feature-section" aria-labelledby="leave-review-heading">
        <div className="section-heading">
          <div>
            <h2 id="leave-review-heading">休暇申請</h2>
            <p>承認時に締め、打刻、重複と残高をもう一度検査します。</p>
          </div>
          <SelectField
            id="review-status"
            label="状態"
            onChange={(event) => {
              setStatus(event.target.value as ApprovalCaseStatus);
              setDetail(undefined);
            }}
            value={status}
          >
            <option value="pending">審査待ち</option>
            <option value="returned">差し戻し中</option>
            <option value="approved">承認済み</option>
            <option value="rejected">却下</option>
            <option value="cancelled">取消済み</option>
          </SelectField>
        </div>
        <div className="review-layout">
          <div>
            {requests.length === 0 ? (
              <EmptyState title="対象の申請はありません">
                条件に一致する休暇申請はありません。
              </EmptyState>
            ) : (
              <ul className="review-list">
                {requests.map((request) => (
                  <li key={request.id}>
                    <button
                      aria-pressed={detail?.request.id === request.id}
                      onClick={() => void selectRequest(request.id)}
                      type="button"
                    >
                      <span>
                        <strong>{employeeLabel(employees, request.employeeId)}</strong>
                        <small>{formatDateTime(request.createdAt, timezone)}</small>
                      </span>
                      <span>
                        {request.leaveTypeName}
                        <small>{reviewStatusLabels[request.status]}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="review-detail">
            {!detail ? (
              <EmptyState title="申請を選択してください">
                勤務予定、打刻、残高と競合をここで確認します。
              </EmptyState>
            ) : (
              <>
                <header>
                  <div>
                    <h3>{detail.request.leaveTypeName}</h3>
                    <p>
                      {employeeLabel(employees, detail.request.employeeId)}・{detail.request.reason}
                    </p>
                  </div>
                  <span className={`status-pill status-pill--${detail.request.status}`}>
                    {reviewStatusLabels[detail.request.status]}
                  </span>
                </header>
                <Table label="休暇申請の対象日">
                  <thead>
                    <tr>
                      <th>対象日</th>
                      <th>単位</th>
                      <th>勤務予定</th>
                      <th>打刻</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.days.map((day) => {
                      const schedule = detail.schedules.find(
                        (item) => item.workDate === day.workDate,
                      );
                      const punches = detail.punches.filter(
                        (item) => item.workDate === day.workDate,
                      );
                      return (
                        <tr key={day.workDate}>
                          <td>{formatWorkDate(day.workDate)}</td>
                          <td>{day.units === 2 ? "全日" : "半日"}</td>
                          <td>
                            {schedule?.calendarLabel ?? "—"}
                            <br />
                            <small>{schedule?.scheduledMinutes ?? day.scheduledMinutes}分</small>
                          </td>
                          <td>
                            {punches.length
                              ? punches.map((punch) => punchTypeLabels[punch.type]).join("、")
                              : "なし"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
                <dl className="review-facts">
                  <div>
                    <dt>台帳残高</dt>
                    <dd>
                      {detail.balance
                        ? formatLeaveUnits(detail.balance.ledgerUnits)
                        : "残高管理なし"}
                    </dd>
                  </div>
                  <div>
                    <dt>審査待ち予約</dt>
                    <dd>{detail.balance ? formatLeaveUnits(detail.balance.pendingUnits) : "—"}</dd>
                  </div>
                  <div>
                    <dt>{detail.request.status === "pending" ? "承認後の利用可能" : "利用可能"}</dt>
                    <dd>
                      {detail.balance ? formatLeaveUnits(detail.balance.availableUnits) : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>付与ロット</dt>
                    <dd>{detail.lots.length}件</dd>
                  </div>
                </dl>
                {detail.existingLeave ? (
                  <Toast tone="error">
                    {formatWorkDate(detail.existingLeave.workDate)}に別の休暇申請があります。
                  </Toast>
                ) : null}
                {detail.cancelledByName ? (
                  <ApprovalCancellationNotice
                    cancellation={{
                      approvedAt: detail.request.reviewedAt,
                      approvedByName: detail.reviewerName,
                      cancelledAt: detail.request.cancelledAt,
                      cancelledByName: detail.cancelledByName,
                      reason: detail.request.cancelReason,
                    }}
                  />
                ) : null}
                {detail.request.status === "approved" ? (
                  <div className="review-controls">
                    {detail.ownLeave ? (
                      <p>自分の承認済み休暇は取り消せません。別の管理者へ依頼してください。</p>
                    ) : (
                      <div>
                        <Button
                          disabled={submitting}
                          onClick={() => setCancelling(true)}
                          type="button"
                          variant="danger"
                        >
                          承認を取り消す
                        </Button>
                      </div>
                    )}
                  </div>
                ) : null}
                {detail.request.status === "pending" ? (
                  <div className="review-controls">
                    <TextareaField
                      id="reject-comment"
                      label="却下理由"
                      onChange={(event) => setRejectComment(event.target.value)}
                      placeholder="却下する場合は理由を入力"
                      rows={3}
                      value={rejectComment}
                    />
                    <div>
                      <Button
                        disabled={submitting}
                        onClick={() => setApproval(detail)}
                        type="button"
                      >
                        承認内容を確認
                      </Button>
                      <Button
                        disabled={submitting || !rejectComment.trim()}
                        onClick={() => void review("reject")}
                        type="button"
                        variant="danger"
                      >
                        理由を添えて却下
                      </Button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </section>

      <section className="feature-section" aria-labelledby="absence-heading">
        <div>
          <h2 id="absence-heading">未解決日を欠勤へ確定</h2>
          <p>
            過去の未締め所定勤務日で、打刻・承認済み休暇がない場合だけ確定できます。残高は消費しません。
          </p>
        </div>
        <form
          key={`${actionContext.date}:${actionContext.employeeId}:${employees.length}`}
          className="feature-form"
          onSubmit={confirmAbsence}
        >
          <SelectField
            defaultValue={actionContext.employeeId}
            id="absence-employee"
            label="従業員"
            name="employeeId"
            required
          >
            <option value="">選択してください</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.employeeNumber} {employee.displayName}
              </option>
            ))}
          </SelectField>
          <Field
            defaultValue={actionContext.date}
            id="absence-date"
            label="対象日"
            max={currentWorkDate(timezone)}
            name="workDate"
            required
            type="date"
          />
          <TextareaField id="absence-reason" label="欠勤理由" name="reason" required rows={2} />
          <Button disabled={submitting} type="submit">
            欠勤として確定
          </Button>
        </form>
      </section>

      <ConfirmDialog
        confirmDisabled={submitting}
        confirmLabel="休暇を承認"
        onCancel={() => setApproval(undefined)}
        onConfirm={() => void review("approve")}
        open={Boolean(approval)}
        title="休暇申請を承認しますか？"
      >
        <p>
          {approval
            ? `${employeeLabel(employees, approval.request.employeeId)}の${approval.request.leaveTypeName}（${approval.days.reduce((sum, day) => sum + day.units, 0) / 2}日）を承認し、残高を消化します。`
            : ""}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        confirmDisabled={submitting || !cancelReason.trim()}
        confirmLabel="承認を取り消す"
        onCancel={() => {
          setCancelling(false);
          setCancelReason("");
        }}
        onConfirm={() => void cancelApproval()}
        open={cancelling && Boolean(detail)}
        title="承認済みの休暇を取り消しますか？"
      >
        {detail ? (
          <>
            <p>
              {employeeLabel(employees, detail.request.employeeId)}の{detail.request.leaveTypeName}
              を、次のすべての日で取り消します。
              {detail.balance ? "消化した残高は元の付与へ戻ります。" : ""}
            </p>
            <ul>
              {detail.days.map((day) => (
                <li key={day.workDate}>
                  {formatWorkDate(day.workDate)}・{day.units === 2 ? "全日" : "半日"}
                </li>
              ))}
            </ul>
            {detail.days.length > 1 ? (
              <p>
                一部の日だけを残す場合は、取り消した後に、残す日を代理申請で作り直してください。
              </p>
            ) : null}
            {expiredUnits ? (
              <p>
                戻る残高のうち{formatLeaveUnits(expiredUnits)}
                は有効期限が切れているため、利用できません。
              </p>
            ) : null}
            {pastDays ? (
              <p>
                過ぎた日に打刻がない場合は未解決に戻ります。勤怠修正・休暇申請・欠勤確定のいずれかで解消してください。
              </p>
            ) : null}
          </>
        ) : null}
        <TextareaField
          id="cancel-approval-reason"
          description="従業員本人の申請履歴にも表示されます。"
          label="取消理由"
          maxLength={500}
          onChange={(event) => setCancelReason(event.target.value)}
          required
          rows={3}
          value={cancelReason}
        />
      </ConfirmDialog>
    </main>
  );
}
