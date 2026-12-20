"use client";

import { type FormEvent, type ReactNode, useState } from "react";

import { Button, Field, FilterBar, SelectField } from "@/components/ui";
import { auditActionOptionGroups } from "@/lib/audit-log-view";
import {
  auditDepartmentOptionLabel,
  auditEmployeeOptionLabel,
  auditFilterSectionActive,
  auditFilterSectionLabels,
  auditProfileOptionLabel,
  auditUserOptionLabel,
  type AuditDepartmentOption,
  type AuditEmployeeOption,
  type AuditFilterKey,
  type AuditFilterSection,
  type AuditProfileOption,
  type AuditSearchFilters,
  type AuditUserOption,
} from "@/lib/audit-search-filters";

export type AuditSearchOptions = Readonly<{
  departments: readonly AuditDepartmentOption[];
  employees: readonly AuditEmployeeOption[];
  payrollProfiles: readonly AuditProfileOption[];
  users: readonly AuditUserOption[];
}>;

const emptyOptions: AuditSearchOptions = {
  departments: [],
  employees: [],
  payrollProfiles: [],
  users: [],
};

function FilterSection({
  children,
  filters,
  section,
}: {
  children: ReactNode;
  filters: AuditSearchFilters;
  section: Exclude<AuditFilterSection, "basic">;
}) {
  const active = auditFilterSectionActive(filters, section);
  const [open, setOpen] = useState(active);
  return (
    <details
      className="audit-search__section"
      // A section holding an applied condition is never hidden.
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={open || active}
    >
      <summary>
        {auditFilterSectionLabels[section]}
        {active ? "（指定あり）" : ""}
      </summary>
      <FilterBar>{children}</FilterBar>
    </details>
  );
}

export function AuditSearchForm({
  filters,
  onChange,
  onSubmit,
  options,
  pending = false,
}: {
  filters: AuditSearchFilters;
  onChange: (patch: Partial<AuditSearchFilters>) => void;
  onSubmit: () => void;
  options?: AuditSearchOptions;
  pending?: boolean;
}) {
  const choices = options ?? emptyOptions;
  const bind = (key: AuditFilterKey) => ({
    name: key,
    onChange: (event: { target: { value: string } }) => onChange({ [key]: event.target.value }),
    value: filters[key],
  });
  const userOptions = choices.users.map((user) => (
    <option key={user.id} value={user.id}>
      {auditUserOptionLabel(user)}
    </option>
  ));

  return (
    <form
      aria-label="監査ログの検索条件"
      className="audit-search"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <FilterBar>
        <Field id="audit-from" label="開始日" type="date" {...bind("from")} />
        <Field id="audit-to" label="終了日" type="date" {...bind("to")} />
        <SelectField fieldSize="long" id="audit-action" label="操作" {...bind("action")}>
          <option value="">すべて</option>
          {auditActionOptionGroups().map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
        <SelectField id="audit-actor" label="操作者" {...bind("actorUserId")}>
          <option value="">すべて</option>
          {userOptions}
        </SelectField>
        <SelectField id="audit-employee" label="対象従業員" {...bind("employeeId")}>
          <option value="">すべて</option>
          {choices.employees.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {auditEmployeeOptionLabel(employee)}
            </option>
          ))}
        </SelectField>
        <Field id="audit-month" label="対象月" type="month" {...bind("targetMonth")} />
      </FilterBar>

      <FilterSection filters={filters} section="approval">
        <SelectField id="audit-approval-type" label="承認申請種別" {...bind("approvalRequestType")}>
          <option value="">すべて</option>
          <option value="attendance_correction">勤怠修正</option>
          <option value="leave">休暇</option>
          <option value="overtime">残業</option>
          <option value="holiday_work">休日出勤</option>
        </SelectField>
        <SelectField id="audit-department" label="申請時部署" {...bind("departmentId")}>
          <option value="">すべて</option>
          {choices.departments.map((department) => (
            <option key={department.id} value={department.id}>
              {auditDepartmentOptionLabel(department)}
            </option>
          ))}
        </SelectField>
        <SelectField id="audit-proxy" label="代理作成" {...bind("submittedOnBehalf")}>
          <option value="">すべて</option>
          <option value="1">代理作成のみ</option>
          <option value="0">本人作成のみ</option>
        </SelectField>
        <SelectField
          id="audit-original-approver"
          label="元担当者"
          {...bind("originalApproverUserId")}
        >
          <option value="">すべて</option>
          {userOptions}
        </SelectField>
        <SelectField
          id="audit-assigned-approver"
          label="実担当者"
          {...bind("assignedApproverUserId")}
        >
          <option value="">すべて</option>
          {userOptions}
        </SelectField>
        <Field
          id="audit-case-version"
          label="申請の版"
          min="1"
          type="number"
          {...bind("caseVersion")}
        />
        <SelectField id="audit-transition-status" label="遷移後状態" {...bind("transitionStatus")}>
          <option value="">すべて</option>
          <option value="pending">審査待ち</option>
          <option value="returned">差し戻し</option>
          <option value="approved">承認済み</option>
          <option value="rejected">却下</option>
          <option value="cancelled">取消済み</option>
        </SelectField>
        <SelectField id="audit-approval-only" label="承認運用操作" {...bind("approvalOnly")}>
          <option value="">すべての操作</option>
          <option value="1">承認運用のみ</option>
        </SelectField>
      </FilterSection>

      <FilterSection filters={filters} section="payroll">
        <SelectField id="audit-payroll-profile" label="給与連携プロファイル" {...bind("profileId")}>
          <option value="">すべて</option>
          {choices.payrollProfiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {auditProfileOptionLabel(profile)}
            </option>
          ))}
        </SelectField>
        <Field
          id="audit-attendance-revision"
          label="締めリビジョン"
          min="1"
          type="number"
          {...bind("attendanceRevision")}
        />
        <SelectField
          id="audit-validation-result"
          label="給与検査結果"
          {...bind("validationResult")}
        >
          <option value="">すべて</option>
          <option value="passed">成功</option>
          <option value="failed">要修正</option>
        </SelectField>
        <SelectField id="audit-payroll-only" label="給与連携操作" {...bind("payrollOnly")}>
          <option value="">すべての操作</option>
          <option value="1">給与連携のみ</option>
        </SelectField>
      </FilterSection>

      <FilterSection filters={filters} section="overtime">
        <SelectField id="audit-overtime-kind" label="残業申請区分" {...bind("overtimeRequestKind")}>
          <option value="">すべて</option>
          <option value="overtime">残業</option>
          <option value="holiday_work">休日出勤</option>
        </SelectField>
      </FilterSection>

      <FilterSection filters={filters} section="identifiers">
        <Field
          description="申請や対象のIDが分かる場合だけ入力します。"
          fieldSize="long"
          id="audit-entity"
          label="申請・対象のID"
          {...bind("entityId")}
        />
        <Field fieldSize="long" id="audit-payroll-run" label="給与CSVの出力ID" {...bind("runId")} />
      </FilterSection>

      <div className="audit-search__actions">
        <Button disabled={pending} type="submit" variant="secondary">
          検索
        </Button>
      </div>
    </form>
  );
}
