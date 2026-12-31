import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { AttendanceSheet } from "@/components/attendance-sheet";
import { PrintButton } from "@/components/print-button";
import { Button, Field, FilterBar, PageHeader, SelectField, StatePanel } from "@/components/ui";
import {
  attendanceSheetChoices,
  listAttendanceSheets,
  selectAttendanceSheets,
} from "@/lib/attendance-sheets";
import { sessionForToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { can } from "@/lib/authorization";
import { getDatabase } from "@/lib/db/client";
import { organizationMonth } from "@/lib/organization-time";

type Search = Record<string, string | string[] | undefined>;

const text = (value: Search[string]) => (typeof value === "string" ? value : "");

export default async function AttendanceSheetsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const database = getDatabase();
  const cookieStore = await cookies();
  const actor = await sessionForToken(database, cookieStore.get(SESSION_COOKIE_NAME)?.value);
  if (!actor) redirect("/login");
  if (!can(actor, "reports:read")) redirect("/");

  const search = await searchParams;
  const requested = text(search.month);
  const target = /^[12]\d{3}-(0[1-9]|1[0-2])$/.test(requested)
    ? requested
    : await organizationMonth(database, actor.organizationId);
  const month = await listAttendanceSheets(database, actor, target);
  const choices = attendanceSheetChoices(month.sheets);
  const selection = {
    departmentId: text(search.departmentId),
    employeeId: text(search.employeeId),
  };
  const sheets = selectAttendanceSheets(month.sheets, selection);
  const createdAt = new Date();

  return (
    <main className="registry-page attendance-sheets-page">
      <PageHeader title="出勤簿" />
      {/* Remounted per selection, so that the fields always show what is on the page. */}
      <form
        aria-label="出勤簿の対象"
        className="attendance-sheets-form"
        key={`${target}:${selection.departmentId}:${selection.employeeId}`}
      >
        <FilterBar>
          <Field
            defaultValue={target}
            id="sheet-month"
            label="対象月"
            name="month"
            required
            type="month"
          />
          <SelectField
            defaultValue={selection.departmentId}
            id="sheet-department"
            label="部署"
            name="departmentId"
          >
            <option value="">すべて</option>
            {choices.departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            defaultValue={selection.employeeId}
            id="sheet-employee"
            label="従業員"
            name="employeeId"
          >
            <option value="">すべて</option>
            {choices.employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.label}
              </option>
            ))}
          </SelectField>
          <Button type="submit" variant="secondary">
            表示
          </Button>
        </FilterBar>
      </form>
      {sheets.length === 0 ? (
        <StatePanel kind="noSearchResults" title="対象の記録がありません">
          対象月、部署、従業員の条件を変えて表示してください。
        </StatePanel>
      ) : (
        <>
          <div className="attendance-sheets-actions">
            <p>
              {sheets.length}人分の出勤簿です。A4縦に、従業員ごとにページを分けて印刷します。
              PDFにするには、印刷の画面で保存先にPDFを選びます。
            </p>
            <PrintButton />
          </div>
          <div className="attendance-sheets">
            {sheets.map((sheet) => (
              <AttendanceSheet
                createdAt={createdAt}
                key={sheet.employeeId}
                month={month}
                sheet={sheet}
              />
            ))}
          </div>
        </>
      )}
    </main>
  );
}
