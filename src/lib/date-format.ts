/**
 * Shared Japanese date/time formatting for every screen.
 *
 * Instants (Date objects or ISO strings) are always rendered in the
 * organization's timezone, never the browser's. Calendar values that carry
 * no time (work dates `YYYY-MM-DD`, months `YYYY-MM`) are rendered as-is,
 * without any timezone conversion.
 */

export const DEFAULT_ORGANIZATION_TIMEZONE = "Asia/Tokyo";

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;
const WORK_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

type Instant = Date | string;

type CalendarParts = { day: number; hour: number; minute: number; month: number; year: number };

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timezone: string) {
  let formatter = partsFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      timeZone: timezone,
      year: "numeric",
    });
    partsFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

function toDate(value: Instant): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function instantParts(value: Instant, timezone: string): CalendarParts | null {
  const date = toDate(value);
  if (!date) return null;
  const parts = new Map(
    partsFormatter(timezone)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    day: Number(parts.get("day")),
    hour: Number(parts.get("hour")),
    minute: Number(parts.get("minute")),
    month: Number(parts.get("month")),
    year: Number(parts.get("year")),
  };
}

function workDateParts(workDate: string) {
  const match = WORK_DATE_PATTERN.exec(workDate);
  if (!match) return null;
  return { day: Number(match[3]), month: Number(match[2]), year: Number(match[1]) };
}

function weekday(year: number, month: number, day: number) {
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function dateLabel({ day, month, year }: { day: number; month: number; year: number }) {
  return `${year}年${month}月${day}日(${weekday(year, month, day)})`;
}

function timeLabel({ hour, minute }: { hour: number; minute: number }) {
  return `${hour}:${String(minute).padStart(2, "0")}`;
}

function dayIndex({ day, month, year }: { day: number; month: number; year: number }) {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** "2026年12月21日(月)" for an instant, in the organization timezone. */
export function formatDate(value: Instant, timezone: string): string {
  const parts = instantParts(value, timezone);
  return parts ? dateLabel(parts) : "—";
}

/** "2026年12月21日(月) 18:00" for an instant, in the organization timezone. */
export function formatDateTime(value: Instant, timezone: string): string {
  const parts = instantParts(value, timezone);
  return parts ? `${dateLabel(parts)} ${timeLabel(parts)}` : "—";
}

/**
 * "18:00" for an instant in the organization timezone. When `baseDate` is
 * given and the instant falls on a later calendar day, the time is prefixed
 * with "翌" (next day) or "N日後".
 */
export function formatTime(value: Instant, timezone: string, baseDate?: string): string {
  const parts = instantParts(value, timezone);
  if (!parts) return "—";
  const label = timeLabel(parts);
  const base = baseDate ? workDateParts(baseDate) : null;
  if (!base) return label;
  const offset = dayIndex(parts) - dayIndex(base);
  if (offset === 1) return `翌${label}`;
  if (offset > 1) return `${offset}日後${label}`;
  if (offset < 0) return `${dateLabel(parts)} ${label}`;
  return label;
}

/** "18:00〜19:00" for two instants on (or around) the given work date. */
export function formatTimeRange(
  start: Instant,
  end: Instant,
  timezone: string,
  baseDate?: string,
): string {
  return `${formatTime(start, timezone, baseDate)}〜${formatTime(end, timezone, baseDate)}`;
}

/** "9:00" for a stored clock time (`HH:mm`), matching formatted instants. */
export function formatClockTime(time: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  return match ? `${Number(match[1])}:${match[2]}` : "—";
}

/** "9:00〜18:00", or "22:00〜翌6:00" when the shift ends on the next day. */
export function formatClockTimeRange(startTime: string, endTime: string): string {
  const nextDay = endTime.slice(0, 5) <= startTime.slice(0, 5) ? "翌" : "";
  return `${formatClockTime(startTime)}〜${nextDay}${formatClockTime(endTime)}`;
}

/** "2026年12月21日(月)" for a work date (`YYYY-MM-DD`), without timezone conversion. */
export function formatWorkDate(workDate: string): string {
  const parts = workDateParts(workDate);
  return parts ? dateLabel(parts) : workDate;
}

/** "21日(月)" for a work date in a list whose month is shown in the heading. */
export function formatDayOfMonth(workDate: string): string {
  const parts = workDateParts(workDate);
  return parts ? `${parts.day}日(${weekday(parts.year, parts.month, parts.day)})` : workDate;
}

/** "12月21日" for a work date close to today, where the year goes without saying. */
export function formatMonthDay(workDate: string): string {
  const [, month, day] = workDate.split("-").map(Number);
  return `${month}月${day}日`;
}

/** "2026年12月21日(月)〜2026年12月23日(水)"; a single day when both ends match. */
export function formatWorkDateRange(startDate: string, endDate: string): string {
  if (startDate === endDate) return formatWorkDate(startDate);
  return `${formatWorkDate(startDate)}〜${formatWorkDate(endDate)}`;
}

/** "2026年12月" for a month (`YYYY-MM`). */
export function formatYearMonth(yearMonth: string): string {
  const match = YEAR_MONTH_PATTERN.exec(yearMonth);
  return match ? `${Number(match[1])}年${Number(match[2])}月` : yearMonth;
}

/** "2026年12月21日(月) 9:00〜2026年12月28日(月) 18:00" for two instants. */
export function formatDateTimeRange(start: Instant, end: Instant, timezone: string): string {
  return `${formatDateTime(start, timezone)}〜${formatDateTime(end, timezone)}`;
}

/** "1時間", "1時間30分", "45分", "0分" for a duration in minutes. */
export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes)) return "—";
  const sign = minutes < 0 ? "−" : "";
  const total = Math.abs(Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${sign}${rest}分`;
  return rest === 0 ? `${sign}${hours}時間` : `${sign}${hours}時間${rest}分`;
}

/** "8時間05分" for totals in a list, where the minutes line up; "—" when not recorded. */
export function formatPaddedDuration(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)}時間${String(minutes % 60).padStart(2, "0")}分`;
}

/** "8:05" for minutes in a table of times; "—" when not recorded. */
export function formatClockDuration(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** "09:05" for an `<input type="time">` value, in the organization timezone. */
export function timeInputValue(value: Instant, timezone: string): string {
  const parts = instantParts(value, timezone);
  return parts
    ? `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`
    : "";
}

/** "翌6:00" for a typed `datetime-local` value, read as it stands against the work date. */
export function formatInputTime(value: string, baseDate: string): string {
  // The value is already the organization's wall clock, so read both ends as UTC.
  return formatTime(`${value.slice(0, 16)}:00.000Z`, "UTC", baseDate);
}

/** "2026-12-21T09:05" for an `<input type="datetime-local">` value, in the organization timezone. */
export function dateTimeInputValue(value: Instant, timezone: string): string {
  const parts = instantParts(value, timezone);
  if (!parts) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** "2026-12-21 09:05:30" for CSV cells, sortable in a spreadsheet, in the organization timezone. */
export function formatTimestamp(value: Instant, timezone: string): string {
  const date = toDate(value);
  if (!date) return "";
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${dateTimeInputValue(date, timezone).replace("T", " ")}:${seconds}`;
}
