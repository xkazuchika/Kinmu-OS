"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { AttendanceClosingPanel } from "@/components/attendance-list/attendance-closing-panel";
import { AttendanceFilters } from "@/components/attendance-list/attendance-filters";
import { AttendanceTable } from "@/components/attendance-list/attendance-table";
import {
  statusFilterLabels,
  type Attendance,
  type Closing,
  type Department,
  type Employee,
} from "@/components/attendance-list/types";
import { useOrganizationTimezone } from "@/components/organization-timezone";
import {
  AsyncStatus,
  Button,
  ConfirmDialog,
  FilterChip,
  ListHeader,
  PageHeader,
  Pagination,
  StatePanel,
  TextareaField,
  Toast,
} from "@/components/ui";
import {
  attendanceListParams,
  hasNarrowingAttendanceFilters,
  parseAttendanceFilters,
  type AttendanceFilters as Filters,
  type AttendanceListContext,
} from "@/lib/attendance-list-filters";
import { formatWorkDate, formatYearMonth } from "@/lib/date-format";
import { currentMonth } from "@/lib/time";
import { overtimeReconciliationLabels, requestStatusLabels } from "@/lib/display-labels";

const pageSize = 50;

export default function AttendanceManagementPage() {
  const timezone = useOrganizationTimezone();
  const [thisMonth] = useState(() => currentMonth(timezone));
  const [filters, setFilters] = useState<Filters>({
    departmentId: "",
    employeeId: "",
    month: thisMonth,
    overtimeStatus: "",
    requestStatus: "",
    status: "",
  });
  const [context, setContext] = useState<AttendanceListContext>({});
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [closing, setClosing] = useState<Closing>();
  const [dialog, setDialog] = useState<"close" | "reopen">();
  const [reopenReason, setReopenReason] = useState("");
  const [absence, setAbsence] = useState<Attendance>();
  const [revokeReason, setRevokeReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  // Only the latest request may update the list, so a slow earlier response never wins.
  const latestRequest = useRef(0);

  async function load(nextFilters: Filters, nextContext: AttendanceListContext) {
    const requestId = ++latestRequest.current;
    setLoading(true);
    window.history.replaceState(
      null,
      "",
      `/attendance?${attendanceListParams(nextFilters, nextContext).toString()}`,
    );
    const query = attendanceListParams(nextFilters, { date: nextContext.date });
    try {
      const [attendanceResponse, closingResponse] = await Promise.all([
        fetch(`/api/attendance?${query}`),
        fetch(`/api/attendance/closing?month=${nextFilters.month}`),
      ]);
      const payload = (await attendanceResponse.json()) as {
        attendance?: Attendance[];
        error?: string;
      };
      const closingPayload = (await closingResponse.json()) as { closing?: Closing };
      if (requestId !== latestRequest.current) return;
      if (!attendanceResponse.ok) {
        setError(payload.error ?? "勤怠一覧を取得できませんでした。");
      } else {
        const date = nextContext.date;
        setAttendance((payload.attendance ?? []).filter((day) => !date || day.workDate === date));
        setClosing(closingResponse.ok ? closingPayload.closing : undefined);
        setError(undefined);
      }
    } catch {
      if (requestId !== latestRequest.current) return;
      setError("勤怠一覧を取得できませんでした。通信状態を確認してください。");
    }
    setLoading(false);
    setHasLoaded(true);
  }

  function applyFilters(patch: Partial<Filters>) {
    const nextFilters = { ...filters, ...patch };
    // A manual change leaves the single-day deep link behind but keeps the way back.
    const nextContext = { returnTo: context.returnTo };
    setFilters(nextFilters);
    setContext(nextContext);
    setCurrentPage(1);
    void load(nextFilters, nextContext);
  }

  useEffect(() => {
    const parsed = parseAttendanceFilters(new URLSearchParams(window.location.search), thisMonth);
    const timer = window.setTimeout(() => {
      setFilters(parsed.filters);
      setContext(parsed.context);
      setCurrentPage(parsed.context.page ?? 1);
      void load(parsed.filters, parsed.context);
      void Promise.all([fetch("/api/departments"), fetch("/api/employees?status=all")]).then(
        async ([departmentResponse, employeeResponse]) => {
          setDepartments(
            ((await departmentResponse.json()) as { departments?: Department[] }).departments ?? [],
          );
          setEmployees(
            ((await employeeResponse.json()) as { employees?: Employee[] }).employees ?? [],
          );
        },
      );
    }, 0);
    return () => window.clearTimeout(timer);
    // URLの初期条件だけを初回表示時に反映する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function updateClosing() {
    if (!closing || !dialog) return;
    setSubmitting(true);
    setError(undefined);
    const response = await fetch("/api/attendance/closing", {
      body: JSON.stringify({
        action: dialog,
        expectedVersion: closing.period.version,
        month: closing.month,
        reason: reopenReason,
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    const payload = (await response.json()) as { error?: string };
    setSubmitting(false);
    if (!response.ok) {
      setError(payload.error ?? "月次勤怠を更新できませんでした。");
      setDialog(undefined);
      return;
    }
    setSuccess(dialog === "close" ? "月次勤怠を締めました。" : "月次勤怠を再開しました。");
    setDialog(undefined);
    setReopenReason("");
    await load(filters, context);
  }

  async function revokeAbsence() {
    if (!absence) return;
    setSubmitting(true);
    setError(undefined);
    setSuccess(undefined);
    const response = await fetch("/api/leave/absences", {
      body: JSON.stringify({
        employeeId: absence.employeeId,
        reason: revokeReason,
        workDate: absence.workDate,
      }),
      headers: { "content-type": "application/json" },
      method: "DELETE",
    });
    const payload = (await response.json()) as { error?: string };
    setSubmitting(false);
    setAbsence(undefined);
    setRevokeReason("");
    await load(filters, context);
    if (response.ok) setSuccess("欠勤を取り消しました。");
    else setError(payload.error ?? "欠勤を取り消せませんでした。");
  }

  const totalPages = Math.max(1, Math.ceil(attendance.length / pageSize));
  const resolvedPage = Math.min(currentPage, totalPages);
  const visibleAttendance = attendance.slice(
    (resolvedPage - 1) * pageSize,
    resolvedPage * pageSize,
  );
  function changePage(page: number) {
    setCurrentPage(page);
    const nextContext = { ...context, page };
    setContext(nextContext);
    window.history.replaceState(
      null,
      "",
      `/attendance?${attendanceListParams(filters, nextContext).toString()}`,
    );
    window.scrollTo({ behavior: "smooth", top: 0 });
  }
  const narrowed = hasNarrowingAttendanceFilters(filters);
  const monthLabel = formatYearMonth(filters.month);
  return (
    <main className="registry-page">
      <PageHeader
        context={monthLabel}
        status={closing ? (closing.period.status === "closed" ? "締め済み" : "編集中") : undefined}
        title="勤怠一覧"
      >
        対象月の勤務実績を確認し、未退勤や未解決の勤務日を月次締め前に解消します。
      </PageHeader>
      <div className="registry-actions">
        <Link href="/attendance/rules">勤務ルール</Link>
      </div>
      <Toast tone="error">{error}</Toast>
      <Toast tone="success">{success}</Toast>
      <AttendanceFilters
        departments={departments}
        employees={employees}
        filters={filters}
        onChange={applyFilters}
      />
      {closing ? (
        <AttendanceClosingPanel
          closing={closing}
          onClose={() => setDialog("close")}
          onReopen={() => setDialog("reopen")}
          timezone={timezone}
        />
      ) : null}
      <ListHeader
        actions={
          <AsyncStatus pending={loading}>{loading ? "勤怠一覧を更新しています" : ""}</AsyncStatus>
        }
        filteredCount={visibleAttendance.length}
        totalCount={attendance.length}
      >
        {filters.status ? (
          <FilterChip>状態: {statusFilterLabels[filters.status] ?? filters.status}</FilterChip>
        ) : null}
        {filters.requestStatus ? (
          <FilterChip>
            残業申請:{" "}
            {requestStatusLabels[filters.requestStatus as keyof typeof requestStatusLabels] ??
              filters.requestStatus}
          </FilterChip>
        ) : null}
        {filters.overtimeStatus ? (
          <FilterChip>
            実績差異:{" "}
            {overtimeReconciliationLabels[
              filters.overtimeStatus as keyof typeof overtimeReconciliationLabels
            ] ?? filters.overtimeStatus}
          </FilterChip>
        ) : null}
      </ListHeader>
      {!hasLoaded ? (
        <StatePanel kind="noRecords" title="勤怠一覧を読み込んでいます">
          <p>対象月の勤務実績と締め状態を確認しています。</p>
        </StatePanel>
      ) : attendance.length === 0 ? (
        <StatePanel
          action={
            <Button onClick={() => void load(filters, context)} variant="secondary">
              条件を変えずに再読み込み
            </Button>
          }
          kind={narrowed ? "noSearchResults" : "noRecords"}
          title={narrowed ? "条件に一致する勤怠はありません" : "この月の勤怠実績はありません"}
        >
          <p>
            {narrowed
              ? "絞り込み条件を変更して、もう一度確認してください。"
              : "従業員が打刻すると、勤務実績がここに表示されます。"}
          </p>
        </StatePanel>
      ) : (
        <div aria-busy={loading} className="attendance-list-results">
          {closing?.period.status === "closed" && closing.period.lateNightMinutes === null ? (
            <p className="report-note">
              この月の締めには深夜時間の記録がありません。締めを再開して締め直すと記録されます。
            </p>
          ) : null}
          <AttendanceTable
            days={visibleAttendance}
            onRevokeAbsence={closing?.period.status === "open" ? setAbsence : undefined}
          />
          {totalPages > 1 ? (
            <Pagination
              currentPage={resolvedPage}
              onPageChange={changePage}
              totalPages={totalPages}
            />
          ) : null}
        </div>
      )}
      <ConfirmDialog
        confirmDisabled={submitting || (dialog === "reopen" && reopenReason.trim().length < 5)}
        confirmLabel={dialog === "close" ? "締めて確定" : "再開する"}
        onCancel={() => setDialog(undefined)}
        onConfirm={() => void updateClosing()}
        open={Boolean(dialog)}
        title={
          dialog === "close"
            ? `${closing ? formatYearMonth(closing.month) : ""}を締めますか？`
            : "月次勤怠を再開しますか？"
        }
      >
        {dialog === "close" ? (
          <p>締め後は勤怠を修正できません。従業員と勤務日の集計を確定します。</p>
        ) : (
          <>
            <p>修正操作を再び許可します。修正と審査が終わったら再締めしてください。</p>
            <label className="ui-field" htmlFor="attendance-reopen-reason">
              <span>再開理由（5文字以上）</span>
              <textarea
                id="attendance-reopen-reason"
                maxLength={1000}
                onChange={(event) => setReopenReason(event.target.value)}
                rows={4}
                value={reopenReason}
              />
            </label>
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        confirmDisabled={submitting || !revokeReason.trim()}
        confirmLabel="欠勤を取り消す"
        onCancel={() => {
          setAbsence(undefined);
          setRevokeReason("");
        }}
        onConfirm={() => void revokeAbsence()}
        open={Boolean(absence)}
        title="欠勤の確定を取り消しますか？"
      >
        <p>
          {absence
            ? `${absence.displayName}の${formatWorkDate(absence.workDate)}（欠勤：${absence.absenceReason}）`
            : ""}
        </p>
        <p>
          打刻も休暇もない勤務日は未解決に戻ります。月を締める前に、勤怠修正・休暇申請・欠勤確定のいずれかで解消してください。
        </p>
        <TextareaField
          id="absence-revoke-reason"
          label="取消理由"
          maxLength={500}
          onChange={(event) => setRevokeReason(event.target.value)}
          required
          rows={3}
          value={revokeReason}
        />
      </ConfirmDialog>
    </main>
  );
}
