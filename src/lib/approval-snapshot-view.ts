/**
 * Turns the request snapshot frozen on an approval case revision into rows a
 * reviewer can read: Japanese labels, organization-timezone times, and no
 * internal identifiers. Keys that no definition knows about are kept aside as
 * "other recorded items" instead of being guessed at.
 */
import { formatDuration, formatTime, formatTimeRange, formatWorkDate } from "@/lib/date-format";
import { punchTypeLabels } from "@/lib/display-labels";

export type ApprovalRequestType = "attendance_correction" | "holiday_work" | "leave" | "overtime";

export type SnapshotRow = {
  /** Stable key used to compare revisions. */
  key: string;
  label: string;
  /** One entry per displayed line. */
  lines: string[];
};

export type SnapshotView = {
  rows: SnapshotRow[];
  /** Keys with no display definition, shown in a collapsed auxiliary area. */
  extra: SnapshotRow[];
};

type Snapshot = Record<string, unknown>;

type Definition = {
  /** Keys this definition renders or deliberately hides. */
  handledKeys: readonly string[];
  rows: (snapshot: Snapshot, timezone: string) => SnapshotRow[];
};

const requestTypeLabels: Record<ApprovalRequestType, string> = {
  attendance_correction: "勤怠修正",
  holiday_work: "休日出勤",
  leave: "休暇",
  overtime: "残業",
};

const dayKindLabels: Record<string, string> = {
  non_workday: "休日",
  workday: "勤務日",
};

function text(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "はい" : "いいえ";
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function record(value: unknown): Snapshot | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Snapshot)
    : undefined;
}

function list(value: unknown): Snapshot[] {
  return Array.isArray(value)
    ? value.filter((item): item is Snapshot => record(item) !== undefined)
    : [];
}

/** "09:00" → "9:00" so stored clock times match formatted instants. */
function clockTime(value: unknown): string | undefined {
  const match = typeof value === "string" ? /^(\d{1,2}):(\d{2})/.exec(value) : null;
  return match ? `${Number(match[1])}:${match[2]}` : undefined;
}

function row(key: string, label: string, ...lines: Array<string | undefined>): SnapshotRow {
  const present = lines.filter((line): line is string => Boolean(line));
  return { key, label, lines: present.length > 0 ? present : ["—"] };
}

function scheduledWork(workRule: Snapshot | undefined): string {
  if (!workRule) return "所定勤務なし";
  const start = clockTime(workRule.scheduledStartTime);
  const end = clockTime(workRule.scheduledEndTime);
  const breakMinutes = num(workRule.scheduledBreakMinutes);
  const name = str(workRule.workRuleName);
  const hours =
    start && end
      ? `${start}〜${end}${breakMinutes !== undefined ? `（休憩${formatDuration(breakMinutes)}）` : ""}`
      : undefined;
  return [name, hours].filter(Boolean).join(" ") || "所定勤務なし";
}

const overtimeDefinition: Definition = {
  handledKeys: [
    "calendarSnapshot",
    "employeeId",
    "plannedBreakMinutes",
    "plannedEndAt",
    "plannedMinutes",
    "plannedStartAt",
    "policyId",
    "reason",
    "requestId",
    "requestType",
    "workDate",
    "workRuleSnapshot",
  ],
  rows(snapshot, timezone) {
    const workDate = str(snapshot.workDate);
    const start = str(snapshot.plannedStartAt);
    const end = str(snapshot.plannedEndAt);
    const calendar = record(snapshot.calendarSnapshot);
    const dayKind = str(calendar?.dayKind);
    const breakMinutes = num(snapshot.plannedBreakMinutes);
    const plannedMinutes = num(snapshot.plannedMinutes);
    return [
      row(
        "requestType",
        "区分",
        requestTypeLabels[snapshot.requestType as ApprovalRequestType] ?? undefined,
      ),
      row("workDate", "対象日", workDate ? formatWorkDate(workDate) : undefined),
      row(
        "plannedTime",
        "予定時刻",
        start && end ? formatTimeRange(start, end, timezone, workDate) : undefined,
      ),
      row(
        "plannedBreakMinutes",
        "予定休憩",
        breakMinutes !== undefined ? formatDuration(breakMinutes) : undefined,
      ),
      row(
        "plannedMinutes",
        "予定時間",
        plannedMinutes !== undefined ? formatDuration(plannedMinutes) : undefined,
      ),
      row("scheduledWork", "所定勤務", scheduledWork(record(snapshot.workRuleSnapshot))),
      row(
        "dayKind",
        "日区分",
        [dayKind ? (dayKindLabels[dayKind] ?? dayKind) : undefined, str(calendar?.calendarLabel)]
          .filter(Boolean)
          .join("・") || undefined,
      ),
      row("reason", "理由", str(snapshot.reason)),
    ];
  },
};

type CorrectionEntry = {
  kind: "original" | "requested";
  occurredAt: string;
  originalEventId: string | null;
  position: number;
  type: string;
};

function correctionEntries(snapshot: Snapshot): CorrectionEntry[] {
  return list(snapshot.entries)
    .map((entry) => ({
      kind: entry.kind === "requested" ? ("requested" as const) : ("original" as const),
      occurredAt: str(entry.occurredAt) ?? "",
      originalEventId: str(entry.originalEventId) ?? null,
      position: num(entry.position) ?? 0,
      type: str(entry.type) ?? "",
    }))
    .sort((left, right) => left.position - right.position);
}

function punchText(entry: CorrectionEntry, timezone: string, workDate: string | undefined) {
  const label = punchTypeLabels[entry.type as keyof typeof punchTypeLabels] ?? entry.type;
  return `${label} ${formatTime(entry.occurredAt, timezone, workDate)}`;
}

const correctionDefinition: Definition = {
  handledKeys: [
    "attendanceDayId",
    "baseRevision",
    "employeeId",
    "entries",
    "reason",
    "requestId",
    "requestType",
    "workDate",
  ],
  rows(snapshot, timezone) {
    const workDate = str(snapshot.workDate);
    const entries = correctionEntries(snapshot);
    const original = entries.filter((entry) => entry.kind === "original");
    const requested = entries.filter((entry) => entry.kind === "requested");
    const requestedByOriginal = new Map(
      requested.flatMap((entry) =>
        entry.originalEventId ? [[entry.originalEventId, entry] as const] : [],
      ),
    );
    const changes: string[] = [];
    for (const before of original) {
      const after = before.originalEventId
        ? requestedByOriginal.get(before.originalEventId)
        : undefined;
      if (!after) changes.push(`削除: ${punchText(before, timezone, workDate)}`);
      else if (before.type !== after.type || before.occurredAt !== after.occurredAt) {
        changes.push(
          `変更: ${punchText(before, timezone, workDate)} → ${punchText(after, timezone, workDate)}`,
        );
      }
    }
    for (const entry of requested) {
      if (!entry.originalEventId) changes.push(`追加: ${punchText(entry, timezone, workDate)}`);
    }
    const punches = (items: CorrectionEntry[]) =>
      items.length > 0 ? items.map((entry) => punchText(entry, timezone, workDate)) : ["打刻なし"];
    return [
      row("workDate", "対象日", workDate ? formatWorkDate(workDate) : undefined),
      row("originalPunches", "修正前の打刻", ...punches(original)),
      row("requestedPunches", "修正後の打刻", ...punches(requested)),
      row("changes", "変更内容", ...(changes.length > 0 ? changes : ["変更なし"])),
      row("reason", "理由", str(snapshot.reason)),
    ];
  },
};

function leaveDays(units: number) {
  const days = units / 2;
  return `${Number.isInteger(days) ? days : days.toFixed(1)}日`;
}

const leaveDefinition: Definition = {
  handledKeys: [
    "days",
    "employeeId",
    "leaveTypeCode",
    "leaveTypeId",
    "leaveTypeName",
    "reason",
    "requestId",
    "requestType",
  ],
  rows(snapshot) {
    const days = list(snapshot.days)
      .map((day) => ({ units: num(day.units) ?? 0, workDate: str(day.workDate) ?? "" }))
      .sort((left, right) => left.workDate.localeCompare(right.workDate));
    const name = str(snapshot.leaveTypeName);
    const code = str(snapshot.leaveTypeCode);
    const totalUnits = days.reduce((sum, day) => sum + day.units, 0);
    return [
      row("leaveType", "休暇種別", name ? (code ? `${name}（${code}）` : name) : code),
      row(
        "days",
        "対象日",
        ...days.map((day) => `${formatWorkDate(day.workDate)} ${day.units >= 2 ? "全日" : "半日"}`),
      ),
      row("totalDays", "合計", days.length > 0 ? leaveDays(totalUnits) : undefined),
      row("reason", "理由", str(snapshot.reason)),
    ];
  },
};

const definitions: Record<ApprovalRequestType, Definition> = {
  attendance_correction: correctionDefinition,
  holiday_work: overtimeDefinition,
  leave: leaveDefinition,
  overtime: overtimeDefinition,
};

function isRequestType(value: unknown): value is ApprovalRequestType {
  return typeof value === "string" && value in definitions;
}

/**
 * Builds reviewer-facing rows for a snapshot. `fallbackType` is used when the
 * snapshot does not record its own request type (older revisions).
 */
export function approvalSnapshotView(
  snapshot: Snapshot | null | undefined,
  timezone: string,
  fallbackType?: ApprovalRequestType,
): SnapshotView {
  const source = snapshot ?? {};
  const type = isRequestType(source.requestType) ? source.requestType : fallbackType;
  const definition = type ? definitions[type] : undefined;
  const handled = new Set(definition?.handledKeys ?? []);
  const extra = Object.entries(source)
    .filter(([key]) => !handled.has(key))
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => ({ key: `extra:${key}`, label: key, lines: [text(value)] }));
  return {
    extra,
    rows: definition ? definition.rows({ ...source, requestType: type }, timezone) : [],
  };
}

/** Keys of rows whose displayed values differ between two revisions. */
export function changedSnapshotRowKeys(previous: SnapshotView, current: SnapshotView) {
  const before = new Map(
    [...previous.rows, ...previous.extra].map((item) => [item.key, item.lines.join("\n")]),
  );
  const changed = new Set<string>();
  for (const item of [...current.rows, ...current.extra]) {
    if (before.get(item.key) !== item.lines.join("\n")) changed.add(item.key);
  }
  return changed;
}
