export type OrganizationTimezone = string;
export type WorkDate = `${string}-${string}-${string}`;

export type DailyMinutes = Readonly<{
  breakMinutes: number;
  overtimeMinutes: number;
  scheduledMinutes: number;
  workedMinutes: number;
}>;

export class TimeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimeValidationError";
  }
}

const datePartFormatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: OrganizationTimezone) {
  const cached = datePartFormatterCache.get(timezone);

  if (cached) {
    return cached;
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      month: "2-digit",
      timeZone: timezone,
      year: "numeric",
    });
    formatter.format(new Date());
    datePartFormatterCache.set(timezone, formatter);
    return formatter;
  } catch {
    throw new TimeValidationError("Timezone must be an IANA timezone identifier.");
  }
}

export function validateOrganizationTimezone(value: string): OrganizationTimezone {
  if (!value.trim()) {
    throw new TimeValidationError("Timezone is required.");
  }

  formatterFor(value);
  return value;
}

function formattedLocalParts(instant: Date, timezone: OrganizationTimezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}T${values.get("hour")}:${values.get("minute")}`;
}

/**
 * The instant at which the organization's wall clock shows `workDate localTime`.
 * Rejects local times that do not exist or are ambiguous because of a DST change.
 */
export function organizationLocalDateTimeToInstant(
  timezone: OrganizationTimezone,
  workDate: string,
  localTime: string,
  label = "日時",
): Date {
  if (!/^\d{4}-(0[1-9]|1[0-2])-([012]\d|3[01])$/.test(workDate)) {
    throw new TimeValidationError(`${label}をYYYY-MM-DD形式で入力してください。`);
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(localTime)) {
    throw new TimeValidationError(`${label}をHH:mm形式で入力してください。`);
  }
  const target = `${workDate}T${localTime}`;
  const [year, month, day] = workDate.split("-").map(Number);
  const [hour, minute] = localTime.split(":").map(Number);
  const targetEpoch = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = new Date(targetEpoch);

  try {
    for (let iteration = 0; iteration < 3; iteration += 1) {
      const displayed = formattedLocalParts(candidate, timezone);
      const displayedEpoch = Date.parse(`${displayed}:00.000Z`);
      candidate = new Date(candidate.getTime() + targetEpoch - displayedEpoch);
    }
  } catch {
    throw new TimeValidationError("組織タイムゾーンを確認できませんでした。");
  }
  if (formattedLocalParts(candidate, timezone) !== target) {
    throw new TimeValidationError(`${label}は組織タイムゾーンに存在しない日時です。`);
  }
  const alternatives = new Set<number>();
  for (let offset = -180; offset <= 180; offset += 1) {
    const instant = new Date(candidate.getTime() + offset * 60_000);
    if (formattedLocalParts(instant, timezone) === target) alternatives.add(instant.getTime());
  }
  if (alternatives.size > 1) {
    throw new TimeValidationError(`${label}は夏時間の切替で曖昧な日時です。`);
  }
  return candidate;
}

/**
 * Reads a `datetime-local` value (`YYYY-MM-DDTHH:mm`, seconds optional) as the
 * organization's wall clock, whatever the timezone of the server or browser.
 */
export function localDateTimeToInstant(
  value: string,
  timezone: OrganizationTimezone,
  label = "日時",
): Date {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::([0-5]\d)(?:\.\d+)?)?$/.exec(value);
  if (!match) throw new TimeValidationError(`${label}が正しくありません。`);
  const minute = organizationLocalDateTimeToInstant(timezone, match[1], match[2], label);
  return new Date(minute.getTime() + Number(match[3] ?? 0) * 1_000);
}

export function workDateFor(instant: Date, timezone: OrganizationTimezone): WorkDate {
  if (Number.isNaN(instant.getTime())) {
    throw new TimeValidationError("A valid instant is required.");
  }

  const parts = formatterFor(timezone).formatToParts(instant);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  const year = byType.get("year");
  const month = byType.get("month");
  const day = byType.get("day");

  if (!year || !month || !day) {
    throw new TimeValidationError("Could not determine the local work date.");
  }

  return `${year}-${month}-${day}`;
}

/** The calendar date `days` after (or before, when negative) a work date. */
export function addDays(workDate: string, days: number): WorkDate {
  const date = new Date(`${workDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as WorkDate;
}

/** The half-open date range of a valid month (`YYYY-MM`): its first day and the next month's. */
export function monthDateRange(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    from: `${month}-01`,
    to: new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 10),
  };
}

/** The calendar date it is now in the organization, never the server's or browser's date. */
export function currentWorkDate(timezone: OrganizationTimezone, instant = new Date()): WorkDate {
  return workDateFor(instant, timezone);
}

/** The calendar month (`YYYY-MM`) it is now in the organization. */
export function currentMonth(timezone: OrganizationTimezone, instant = new Date()): string {
  return currentWorkDate(timezone, instant).slice(0, 7);
}

export function minutesBetween(startedAt: Date, endedAt: Date): number {
  const difference = endedAt.getTime() - startedAt.getTime();

  if (!Number.isFinite(difference) || difference < 0) {
    throw new TimeValidationError("An end time must not be before its start time.");
  }

  return Math.floor(difference / 60_000);
}

export function calculateDailyMinutes(input: {
  breaks: ReadonlyArray<Readonly<{ endedAt: Date; startedAt: Date }>>;
  clockInAt?: Date;
  clockOutAt?: Date;
  scheduledMinutes: number;
}): DailyMinutes {
  if (!Number.isInteger(input.scheduledMinutes) || input.scheduledMinutes < 0) {
    throw new TimeValidationError("Scheduled minutes must be a non-negative integer.");
  }

  if (!input.clockInAt || !input.clockOutAt) {
    return {
      breakMinutes: 0,
      overtimeMinutes: 0,
      scheduledMinutes: input.scheduledMinutes,
      workedMinutes: 0,
    };
  }

  const elapsedMinutes = minutesBetween(input.clockInAt, input.clockOutAt);
  const breakMinutes = input.breaks.reduce(
    (total, interval) => total + minutesBetween(interval.startedAt, interval.endedAt),
    0,
  );

  if (breakMinutes > elapsedMinutes) {
    throw new TimeValidationError("Break minutes cannot exceed elapsed work time.");
  }

  const workedMinutes = elapsedMinutes - breakMinutes;

  return {
    breakMinutes,
    overtimeMinutes: Math.max(0, workedMinutes - input.scheduledMinutes),
    scheduledMinutes: input.scheduledMinutes,
    workedMinutes,
  };
}

type PunchEvent = Readonly<{ occurredAt: Date; type: string }>;

/** A shift's start, end and paired breaks, read from its punches in time order. */
export function shiftIntervals(events: ReadonlyArray<PunchEvent>) {
  const breaks: Array<{ endedAt: Date; startedAt: Date }> = [];
  let breakStart: Date | undefined;
  for (const event of events) {
    if (event.type === "break_start") breakStart = event.occurredAt;
    if (event.type === "break_end" && breakStart) {
      breaks.push({ endedAt: event.occurredAt, startedAt: breakStart });
      breakStart = undefined;
    }
  }
  return {
    breaks,
    clockInAt: events.find((event) => event.type === "clock_in")?.occurredAt,
    clockOutAt: events.find((event) => event.type === "clock_out")?.occurredAt,
  };
}

const LATE_NIGHT_START_HOUR = 22;
const LATE_NIGHT_END_HOUR = 5;

const wallClockFormatterCache = new Map<string, Intl.DateTimeFormat>();
const lateNightCache = new Map<string, Readonly<{ endedAt: Date; startedAt: Date }>>();

/** How far the organization's wall clock is ahead of UTC at an instant, in milliseconds. */
function wallClockOffset(timezone: OrganizationTimezone, epoch: number) {
  let formatter = wallClockFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      second: "numeric",
      timeZone: timezone,
      year: "numeric",
    });
    wallClockFormatterCache.set(timezone, formatter);
  }
  const parts = new Map(
    formatter.formatToParts(epoch).map((part) => [part.type, Number(part.value)]),
  );
  const wallClock = Date.UTC(
    parts.get("year")!,
    parts.get("month")! - 1,
    parts.get("day"),
    parts.get("hour"),
    parts.get("minute"),
    parts.get("second"),
  );
  return wallClock - Math.floor(epoch / 1_000) * 1_000;
}

/**
 * The instant of an hour on a date. Unlike `organizationLocalDateTimeToInstant` it never throws:
 * totals must be shown even when a DST change skips or repeats the hour.
 */
function instantOfHour(timezone: OrganizationTimezone, workDate: string, hour: number) {
  const target = Date.parse(`${workDate}T00:00:00.000Z`) + hour * 3_600_000;
  const guess = target - wallClockOffset(timezone, target);
  return new Date(target - wallClockOffset(timezone, guess));
}

/** The late-night hours that begin on a date: from 22:00 to 5:00 the next morning. */
function lateNightOf(timezone: OrganizationTimezone, workDate: string) {
  const key = `${timezone}:${workDate}`;
  let night = lateNightCache.get(key);
  if (!night) {
    night = {
      endedAt: instantOfHour(timezone, addDays(workDate, 1), LATE_NIGHT_END_HOUR),
      startedAt: instantOfHour(timezone, workDate, LATE_NIGHT_START_HOUR),
    };
    lateNightCache.set(key, night);
  }
  return night;
}

function overlapMinutes(
  first: Readonly<{ endedAt: Date; startedAt: Date }>,
  second: Readonly<{ endedAt: Date; startedAt: Date }>,
) {
  const startedAt = Math.max(first.startedAt.getTime(), second.startedAt.getTime());
  const endedAt = Math.min(first.endedAt.getTime(), second.endedAt.getTime());
  return Math.max(0, Math.floor((endedAt - startedAt) / 60_000));
}

/**
 * The part of a finished shift worked between 22:00 and 5:00 in the organization, without breaks.
 * It is included in the worked minutes and may overlap overtime. Returns null until 退勤.
 */
export function calculateLateNightMinutes(input: {
  breaks: ReadonlyArray<Readonly<{ endedAt: Date; startedAt: Date }>>;
  clockInAt?: Date;
  clockOutAt?: Date;
  timezone: OrganizationTimezone;
}): number | null {
  if (!input.clockInAt || !input.clockOutAt) return null;
  const shift = { endedAt: input.clockOutAt, startedAt: input.clockInAt };
  const lastDate = workDateFor(shift.endedAt, input.timezone);
  let lateNightMinutes = 0;
  // A shift that starts before 5:00 is still in the night that began the day before.
  for (
    let workDate = addDays(workDateFor(shift.startedAt, input.timezone), -1);
    workDate <= lastDate;
    workDate = addDays(workDate, 1)
  ) {
    const night = lateNightOf(input.timezone, workDate);
    const worked = {
      endedAt: new Date(Math.min(night.endedAt.getTime(), shift.endedAt.getTime())),
      startedAt: new Date(Math.max(night.startedAt.getTime(), shift.startedAt.getTime())),
    };
    lateNightMinutes += overlapMinutes(night, shift);
    for (const interval of input.breaks) lateNightMinutes -= overlapMinutes(worked, interval);
  }
  // Seconds are dropped per interval, so the sum could otherwise pass the worked minutes by one.
  const { workedMinutes } = calculateDailyMinutes({ ...input, scheduledMinutes: 0 });
  return Math.min(lateNightMinutes, workedMinutes);
}
