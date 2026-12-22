import { useState } from "react";

import type { Department, Employee } from "@/components/attendance-list/types";
import { Field, FilterBar, MonthNavigation, SelectField } from "@/components/ui";
import {
  hasAdvancedAttendanceFilters,
  type AttendanceFilters as Filters,
} from "@/lib/attendance-list-filters";

/** Filters apply as soon as they change; there is no submit button. */
export function AttendanceFilters({
  departments,
  employees,
  filters,
  onChange,
}: {
  departments: readonly Department[];
  employees: readonly Employee[];
  filters: Filters;
  onChange: (patch: Partial<Filters>) => void;
}) {
  const advancedActive = hasAdvancedAttendanceFilters(filters);
  const [advancedOpen, setAdvancedOpen] = useState(advancedActive);
  return (
    <div className="attendance-filters">
      <FilterBar>
        <div className="attendance-filters__month">
          <Field
            id="attendance-filter-month"
            label="対象月"
            name="month"
            onChange={(event) => {
              // Month inputs report a value only once a full month is entered.
              if (/^\d{4}-\d{2}$/.test(event.target.value)) onChange({ month: event.target.value });
            }}
            type="month"
            value={filters.month}
          />
          <MonthNavigation
            hideLabel
            month={filters.month}
            onChange={(month) => onChange({ month })}
          />
        </div>
        <SelectField
          id="attendance-filter-department"
          label="部署"
          name="departmentId"
          onChange={(event) => onChange({ departmentId: event.target.value })}
          value={filters.departmentId}
        >
          <option value="">すべて</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          id="attendance-filter-employee"
          label="従業員"
          name="employeeId"
          onChange={(event) => onChange({ employeeId: event.target.value })}
          value={filters.employeeId}
        >
          <option value="">すべて</option>
          {employees.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {employee.displayName}
            </option>
          ))}
        </SelectField>
        <SelectField
          id="attendance-filter-status"
          label="状態"
          name="status"
          onChange={(event) => onChange({ status: event.target.value })}
          value={filters.status}
        >
          <option value="">すべて</option>
          <option value="open">未退勤のみ</option>
          <option value="unresolved">未解決のみ</option>
          <option value="leave">休暇のみ</option>
          <option value="absence">欠勤のみ</option>
          <option value="conflict">日区分の競合のみ</option>
        </SelectField>
      </FilterBar>
      <details
        className="attendance-filters__advanced"
        // An applied advanced condition is never hidden.
        onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
        open={advancedOpen || advancedActive}
      >
        <summary>残業の詳細条件{advancedActive ? "（適用中）" : ""}</summary>
        <FilterBar>
          <SelectField
            id="attendance-filter-request-status"
            label="残業申請"
            name="requestStatus"
            onChange={(event) => onChange({ requestStatus: event.target.value })}
            value={filters.requestStatus}
          >
            <option value="">すべて</option>
            <option value="pending">審査待ち</option>
            <option value="returned">差し戻し</option>
            <option value="approved">承認済み</option>
            <option value="rejected">却下</option>
            <option value="cancelled">取消済み</option>
          </SelectField>
          <SelectField
            id="attendance-filter-overtime-status"
            label="実績差異"
            name="overtimeStatus"
            onChange={(event) => onChange({ overtimeStatus: event.target.value })}
            value={filters.overtimeStatus}
          >
            <option value="">すべて</option>
            <option value="within_request">申請内</option>
            <option value="under_request">申請未満</option>
            <option value="exceeded_request">申請超過</option>
            <option value="no_actual">実績なし</option>
            <option value="unapproved_actual">未申請の実績</option>
          </SelectField>
        </FilterBar>
      </details>
    </div>
  );
}
