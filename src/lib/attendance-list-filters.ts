/** URL-backed filter state of the monthly attendance list (`/attendance`). */
export type AttendanceFilters = Readonly<{
  departmentId: string;
  employeeId: string;
  month: string;
  overtimeStatus: string;
  requestStatus: string;
  status: string;
}>;

/** Deep-link context that is kept in the URL but is not one of the visible filters. */
export type AttendanceListContext = Readonly<{
  date?: string;
  page?: number;
  returnTo?: string;
}>;

const filterKeys = [
  "month",
  "departmentId",
  "employeeId",
  "status",
  "requestStatus",
  "overtimeStatus",
] as const;

const monthPattern = /^\d{4}-\d{2}$/;

export function parseAttendanceFilters(
  search: URLSearchParams,
  fallbackMonth: string,
): { context: AttendanceListContext; filters: AttendanceFilters } {
  const month = search.get("month") ?? "";
  const filters: AttendanceFilters = {
    departmentId: search.get("departmentId") ?? "",
    employeeId: search.get("employeeId") ?? "",
    month: monthPattern.test(month) ? month : fallbackMonth,
    overtimeStatus: search.get("overtimeStatus") ?? "",
    requestStatus: search.get("requestStatus") ?? "",
    status: search.get("status") ?? "",
  };
  const date = search.get("date") ?? undefined;
  const page = Number(search.get("page") ?? "1");
  return {
    context: {
      date: date && date.startsWith(filters.month) ? date : undefined,
      page: Number.isInteger(page) && page > 1 ? page : undefined,
      returnTo: search.get("returnTo") ?? undefined,
    },
    filters,
  };
}

/** Query parameters for both the page URL and the attendance API; empty values are left out. */
export function attendanceListParams(
  filters: AttendanceFilters,
  context: AttendanceListContext = {},
): URLSearchParams {
  const parameters = new URLSearchParams();
  for (const key of filterKeys) {
    if (filters[key]) parameters.set(key, filters[key]);
  }
  if (context.date && context.date.startsWith(filters.month)) parameters.set("date", context.date);
  if (context.returnTo) parameters.set("returnTo", context.returnTo);
  if (context.page && context.page > 1) parameters.set("page", String(context.page));
  return parameters;
}

/** The overtime request and difference filters live in a collapsible section. */
export function hasAdvancedAttendanceFilters(filters: AttendanceFilters) {
  return Boolean(filters.requestStatus || filters.overtimeStatus);
}

export function hasNarrowingAttendanceFilters(filters: AttendanceFilters) {
  return Boolean(filters.status || filters.requestStatus || filters.overtimeStatus);
}
