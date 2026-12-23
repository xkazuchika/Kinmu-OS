"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

import {
  Button,
  Field,
  PageHeader,
  SelectField,
  TaskContext,
  TextareaField,
  Toast,
} from "@/components/ui";
import {
  editableEntries,
  PunchEntriesEditor,
  type EditableEntry,
} from "@/components/punch-entries-editor";
import { useOrganizationTimezone } from "@/components/organization-timezone";
import { employeeStatusText } from "@/lib/employee-status";
import { punchEntriesToInstants } from "@/lib/punch-time-input";
import { currentWorkDate } from "@/lib/time";
import { readJson } from "@/lib/read-json";

type Employee = {
  displayName: string;
  employeeNumber: string;
  id: string;
  leftOn: string | null;
  status: "active" | "on_leave" | "scheduled" | "terminated";
};
type LeaveType = { active: boolean; id: string; name: string; requestable: boolean };
type Punches = {
  entries?: EditableEntry[];
  error?: string;
  /** The employee and day these punches belong to. */
  key: string;
  recorded?: boolean;
};
type ProxyKind = "attendance" | "leave" | "overtime";

export default function ProxyRequestPage() {
  const timezone = useOrganizationTimezone();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [kind, setKind] = useState<ProxyKind>("attendance");
  const [error, setError] = useState<string>();
  const [timeErrors, setTimeErrors] = useState<Record<number, string>>({});
  const [success, setSuccess] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [actionContext, setActionContext] = useState({ date: "", employeeId: "" });
  /** The employee and day being corrected, whose punches are read before they can be edited. */
  const [target, setTarget] = useState({ date: "", employeeId: "" });
  /** Counts saved requests; each one starts a fresh form. */
  const [formVersion, setFormVersion] = useState(0);
  const [punches, setPunches] = useState<Punches>();
  const dayKey =
    kind === "attendance" && target.employeeId && target.date
      ? `${target.employeeId}:${target.date}:${formVersion}`
      : undefined;
  const entries = punches?.key === dayKey ? punches?.entries : undefined;
  const punchesError = punches?.key === dayKey ? punches?.error : undefined;
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const date = query.get("date") ?? "";
    const employeeId = query.get("employeeId") ?? "";
    const timer = window.setTimeout(() => {
      const context = { date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "", employeeId };
      setActionContext(context);
      setTarget(context);
      if (query.get("kind") === "leave") setKind("leave");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const load = useCallback(async () => {
    const [employeeResponse, leaveTypeResponse] = await Promise.all([
      // Someone who left can still have days to finish before the month is closed.
      fetch("/api/employees?status=all"),
      fetch("/api/leave/types"),
    ]);
    const employeePayload = (await employeeResponse.json()) as { employees?: Employee[] };
    const leaveTypePayload = (await leaveTypeResponse.json()) as { leaveTypes?: LeaveType[] };
    setEmployees(employeePayload.employees ?? []);
    setLeaveTypes(
      (leaveTypePayload.leaveTypes ?? []).filter((item) => item.active && item.requestable),
    );
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (!dayKey) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ employeeId: target.employeeId, workDate: target.date });
    void (async () => {
      try {
        const response = await fetch(`/api/attendance/corrections/punches?${query}`, {
          signal: controller.signal,
        });
        const payload = await readJson<{
          error?: string;
          punches?: Parameters<typeof editableEntries>[0];
        }>(response);
        if (controller.signal.aborted) return;
        setTimeErrors({});
        setPunches(
          response.ok && payload.punches
            ? {
                entries: payload.punches.length
                  ? editableEntries(payload.punches, timezone)
                  : [
                      { occurredAt: "", originalEventId: null, type: "clock_in" },
                      { occurredAt: "", originalEventId: null, type: "clock_out" },
                    ],
                key: dayKey,
                recorded: payload.punches.length > 0,
              }
            : { error: payload.error ?? "対象日の打刻を取得できませんでした。", key: dayKey },
        );
      } catch {
        if (!controller.signal.aborted)
          setPunches({
            error: "対象日の打刻を取得できませんでした。通信状態を確認してください。",
            key: dayKey,
          });
      }
    })();
    return () => controller.abort();
  }, [dayKey, target, timezone]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    const punchTimes =
      kind === "attendance" && entries ? punchEntriesToInstants(entries, timezone) : undefined;
    setTimeErrors(punchTimes?.errors ?? {});
    setSuccess(undefined);
    if (punchTimes?.errors) {
      setError("打刻の時刻を確認してください。");
      return;
    }
    setSubmitting(true);
    setError(undefined);
    let response: Response;
    if (kind === "attendance") {
      response = await fetch("/api/attendance/corrections", {
        body: JSON.stringify({
          employeeId: values.employeeId,
          entries: punchTimes?.entries,
          proxyReason: values.proxyReason,
          reason: values.reason,
          workDate: values.workDate,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    } else if (kind === "leave") {
      response = await fetch("/api/leave/requests", {
        body: JSON.stringify({ ...values, action: "create" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    } else {
      response = await fetch("/api/overtime/requests", {
        body: JSON.stringify({ ...values, action: "create" }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
    }
    const result = await readJson<{ error?: string }>(response);
    setSubmitting(false);
    if (!response.ok) {
      setError(result.error ?? "代理申請を作成できませんでした。");
      return;
    }
    setSuccess("対象者、実際の作成者、代理理由を分けて申請を作成しました。");
    setTarget(actionContext);
    setFormVersion((version) => version + 1);
  }

  return (
    <main className="registry-page feature-page approval-page">
      <PageHeader title="代理申請">
        本人から連絡を受けた場合などに、管理者が実際の作成者として申請を記録します。
      </PageHeader>
      <TaskContext
        screenId="approvals.proxy"
        completion="対象従業員と代理理由が明記され、通常の承認経路へ申請が届きます。"
        prerequisites={[
          "この操作は本人としてログインし直すものではありません。",
          "締め済み月、残高不足、重複、時刻矛盾などは本人申請と同じく拒否されます。",
        ]}
      />
      <Toast tone="error">{error}</Toast>
      <Toast tone="success">{success}</Toast>

      <section aria-labelledby="proxy-kind-heading" className="feature-section">
        <div className="section-heading">
          <div>
            <h2 id="proxy-kind-heading">何を代理申請するか</h2>
            <p>申請種別を選ぶと、必要な入力欄だけを表示します。</p>
          </div>
        </div>
        <div className="approval-kind-switch" role="group" aria-label="代理申請種別">
          <Button
            onClick={() => setKind("attendance")}
            type="button"
            variant={kind === "attendance" ? "primary" : "secondary"}
          >
            勤怠修正
          </Button>
          <Button
            onClick={() => setKind("leave")}
            type="button"
            variant={kind === "leave" ? "primary" : "secondary"}
          >
            休暇
          </Button>
          <Button
            onClick={() => setKind("overtime")}
            type="button"
            variant={kind === "overtime" ? "primary" : "secondary"}
          >
            残業・休日出勤
          </Button>
        </div>
      </section>

      <section aria-labelledby="proxy-form-heading" className="feature-section">
        <div className="section-heading">
          <div>
            <h2 id="proxy-form-heading">対象者と申請内容</h2>
            <p>保存前に、対象者と代理理由をもう一度確認してください。</p>
          </div>
        </div>
        <form
          key={`${kind}:${actionContext.date}:${formVersion}`}
          className="approval-proxy-form"
          onSubmit={submit}
        >
          <SelectField
            id="employeeId"
            label="対象従業員"
            name="employeeId"
            onChange={(event) =>
              setTarget((current) => ({ ...current, employeeId: event.target.value }))
            }
            required
            value={target.employeeId}
          >
            <option value="">選択してください</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.employeeNumber} {employee.displayName}
                {employee.status === "active"
                  ? ""
                  : `・${employeeStatusText(employee, currentWorkDate(timezone))}`}
              </option>
            ))}
          </SelectField>
          <TextareaField
            constraint="具体的な事情を1,000文字以内"
            description="本人からの依頼経路や、管理者が入力する必要がある事情を記録します。"
            id="proxyReason"
            label="代理作成理由"
            name="proxyReason"
            required
            rows={3}
          />

          {kind === "attendance" ? (
            <>
              <Field
                id="workDate"
                label="勤務日"
                name="workDate"
                onChange={(event) =>
                  setTarget((current) => ({ ...current, date: event.target.value }))
                }
                required
                type="date"
                value={target.date}
              />
              <fieldset className="approval-entry-editor">
                <legend>打刻</legend>
                {punchesError ? (
                  <Toast tone="error">{punchesError}</Toast>
                ) : !entries ? (
                  <p className="correction-note">
                    {dayKey
                      ? "この日の打刻を読み込んでいます。"
                      : "対象従業員と勤務日を選ぶと、記録済みの打刻を表示します。"}
                  </p>
                ) : (
                  <>
                    <p className="correction-note">
                      {punches?.recorded
                        ? "記録済みの打刻です。直す打刻だけを変更してください。"
                        : "この日の打刻はありません。出勤と退勤を入力し、不要な行は削除してください。"}
                    </p>
                    <PunchEntriesEditor
                      entries={entries}
                      errors={timeErrors}
                      onChange={(next, removed) => {
                        if (removed) setTimeErrors({});
                        setPunches((current) => current && { ...current, entries: next });
                      }}
                      workDate={target.date}
                    />
                  </>
                )}
              </fieldset>
            </>
          ) : null}
          {kind === "leave" ? (
            <>
              <SelectField id="leaveTypeId" label="休暇種別" name="leaveTypeId" required>
                <option value="">選択してください</option>
                {leaveTypes.map((leaveType) => (
                  <option key={leaveType.id} value={leaveType.id}>
                    {leaveType.name}
                  </option>
                ))}
              </SelectField>
              <Field
                id="from"
                label="開始日"
                name="from"
                defaultValue={actionContext.date}
                required
                type="date"
              />
              <Field
                id="to"
                label="終了日"
                name="to"
                defaultValue={actionContext.date}
                required
                type="date"
              />
              <SelectField defaultValue="full_day" id="unit" label="休暇単位" name="unit">
                <option value="full_day">全日</option>
                <option value="half_day">半日</option>
              </SelectField>
            </>
          ) : null}
          {kind === "overtime" ? (
            <>
              <SelectField defaultValue="overtime" id="kind" label="区分" name="kind">
                <option value="overtime">残業</option>
                <option value="holiday_work">休日出勤</option>
              </SelectField>
              <Field
                id="workDate"
                label="勤務日"
                name="workDate"
                defaultValue={actionContext.date}
                required
                type="date"
              />
              <Field id="startTime" label="予定開始" name="startTime" required type="time" />
              <Field id="endTime" label="予定終了" name="endTime" required type="time" />
              <Field
                defaultValue={0}
                id="plannedBreakMinutes"
                label="予定休憩"
                min={0}
                name="plannedBreakMinutes"
                required
                type="number"
                unit="分"
              />
            </>
          ) : null}
          <TextareaField
            constraint="申請対象者の業務上の理由を入力"
            id="reason"
            label="申請理由"
            name="reason"
            required
            rows={4}
          />
          <Button disabled={submitting || (kind === "attendance" && !entries)} type="submit">
            {submitting ? "検証して作成しています" : "通常の検証を行って代理申請"}
          </Button>
        </form>
      </section>
    </main>
  );
}
