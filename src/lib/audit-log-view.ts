/**
 * Turns stored audit records into what an owner or HR admin can read: Japanese
 * operation names, people's names instead of identifiers, and labelled detail
 * rows instead of raw JSON. Values that only an identifier could express are
 * never shown. Keys with no display definition are kept aside as "other
 * recorded items" so a new key is visible (and caught by tests) rather than
 * guessed at.
 *
 * This module is used by client components, so it only imports the database
 * schema for types.
 */
import {
  formatDateTime,
  formatDuration,
  formatTime,
  formatWorkDate,
  formatYearMonth,
} from "@/lib/date-format";
import type { AuditFilterKey } from "@/lib/audit-search-filters";
import {
  approvalRequestTypeLabels,
  formatLeaveUnits,
  overtimeReconciliationLabels,
  punchTypeLabels,
} from "@/lib/display-labels";
import type { auditAction } from "@/lib/db/schema";
import { roleLabels } from "@/lib/user-admin";

export type AuditAction = (typeof auditAction.enumValues)[number];

export type AuditLogRecord = Readonly<{
  action: string;
  actorUserId: string | null;
  entityId: string | null;
  entityType: string;
  id: string;
  metadata: Record<string, unknown>;
  occurredAt: string;
}>;

/** The parts of a record that decide how its fields are read. */
export type AuditLogShape = Pick<
  AuditLogRecord,
  "action" | "actorUserId" | "entityId" | "entityType" | "metadata"
>;

type ReferenceStatus = Readonly<{ name: string; status?: string }>;

/** Names the audit API resolved for the identifiers in a page of records. */
export type AuditReferences = Readonly<{
  departments: Readonly<Record<string, Readonly<{ active: boolean; name: string }>>>;
  employees: Readonly<Record<string, ReferenceStatus & Readonly<{ employeeNumber: string }>>>;
  leaveTypes: Readonly<Record<string, Readonly<{ name: string }>>>;
  payrollProfiles: Readonly<Record<string, ReferenceStatus>>;
  /** `${entityType}:${entityId}` of a request-like record → its target employee. */
  subjects: Readonly<Record<string, string>>;
  users: Readonly<Record<string, ReferenceStatus>>;
}>;

export const emptyAuditReferences: AuditReferences = {
  departments: {},
  employees: {},
  leaveTypes: {},
  payrollProfiles: {},
  subjects: {},
  users: {},
};

// ---------------------------------------------------------------------------
// Operations

export type AuditActionGroup =
  | "approval"
  | "attendance"
  | "auth"
  | "csv"
  | "leave"
  | "organization"
  | "overtime"
  | "payroll"
  | "rules";

const actionGroupLabels: Readonly<Record<AuditActionGroup, string>> = {
  approval: "承認運用",
  attendance: "勤怠",
  auth: "認証・利用者",
  csv: "CSV",
  leave: "休暇",
  organization: "組織・従業員",
  overtime: "残業・休日出勤",
  payroll: "給与連携",
  rules: "勤務ルール・カレンダー",
};

const actionGroupOrder: readonly AuditActionGroup[] = [
  "auth",
  "organization",
  "rules",
  "attendance",
  "leave",
  "overtime",
  "approval",
  "payroll",
  "csv",
];

/** Every operation the database can record; a new enum value fails type checking here. */
const actionDefinitions: Readonly<
  Record<AuditAction, Readonly<{ group: AuditActionGroup; label: string }>>
> = {
  absence_changed: { group: "attendance", label: "欠勤の確定" },
  absence_revoked: { group: "attendance", label: "欠勤確定の取消" },
  approval_case_approved: { group: "approval", label: "承認申請の承認" },
  approval_case_assigned: { group: "approval", label: "承認担当の付け替え" },
  approval_case_cancelled: { group: "approval", label: "承認申請の取消" },
  approval_case_rejected: { group: "approval", label: "承認申請の却下" },
  approval_case_resubmitted: { group: "approval", label: "承認申請の再提出" },
  approval_case_returned: { group: "approval", label: "承認申請の差し戻し" },
  approval_case_submitted: { group: "approval", label: "承認申請の提出" },
  approval_delegation_changed: { group: "approval", label: "承認の引継ぎ設定" },
  approval_proxy_created: { group: "approval", label: "代理申請の作成" },
  approval_route_changed: { group: "approval", label: "承認経路の変更" },
  approval_self_review_rejected: { group: "approval", label: "自己承認の拒否" },
  attendance_correction_applied: { group: "attendance", label: "勤怠修正の反映" },
  attendance_correction_approved: { group: "attendance", label: "勤怠修正の承認" },
  attendance_correction_cancelled: { group: "attendance", label: "勤怠修正の取消" },
  attendance_correction_rejected: { group: "attendance", label: "勤怠修正の却下" },
  attendance_correction_requested: { group: "attendance", label: "勤怠修正の申請" },
  attendance_month_closed: { group: "attendance", label: "月次締め" },
  attendance_month_reclosed: { group: "attendance", label: "月次の再締め" },
  attendance_month_reopened: { group: "attendance", label: "月次締めの再開" },
  attendance_punched: { group: "attendance", label: "打刻" },
  csv_exported: { group: "csv", label: "CSV出力" },
  csv_imported: { group: "csv", label: "CSV取込" },
  department_changed: { group: "organization", label: "部署の変更" },
  employee_created: { group: "organization", label: "従業員の登録" },
  employee_status_changed: { group: "organization", label: "在籍状態の変更" },
  employee_updated: { group: "organization", label: "従業員情報の変更" },
  leave_balance_changed: { group: "leave", label: "休暇残高の変更" },
  leave_request_approved: { group: "leave", label: "休暇申請の承認" },
  leave_request_cancelled: { group: "leave", label: "休暇申請の取消" },
  leave_request_rejected: { group: "leave", label: "休暇申請の却下" },
  leave_requested: { group: "leave", label: "休暇の申請" },
  leave_type_changed: { group: "leave", label: "休暇種別の変更" },
  login_failed: { group: "auth", label: "ログイン失敗" },
  login_succeeded: { group: "auth", label: "ログイン" },
  logout: { group: "auth", label: "ログアウト" },
  overtime_policy_activated: { group: "overtime", label: "残業申請ポリシーの有効化" },
  overtime_policy_changed: { group: "overtime", label: "残業申請ポリシーの変更" },
  overtime_policy_created: { group: "overtime", label: "残業申請ポリシーの作成" },
  overtime_request_approved: { group: "overtime", label: "残業・休日出勤申請の承認" },
  overtime_request_cancelled: { group: "overtime", label: "残業・休日出勤申請の取消" },
  overtime_request_rejected: { group: "overtime", label: "残業・休日出勤申請の却下" },
  overtime_request_submitted: { group: "overtime", label: "残業・休日出勤の申請" },
  payroll_employee_mapping_changed: { group: "payroll", label: "外部従業員コードの変更" },
  payroll_employee_mappings_imported: { group: "payroll", label: "外部従業員コードの一括取込" },
  payroll_export_downloaded: { group: "payroll", label: "給与連携CSVの再ダウンロード" },
  payroll_export_generated: { group: "payroll", label: "給与連携CSVの生成" },
  payroll_export_integrity_failed: { group: "payroll", label: "給与連携CSVの整合性エラー" },
  payroll_export_regenerated: { group: "payroll", label: "給与連携CSVの再生成" },
  payroll_export_validated: { group: "payroll", label: "給与連携の検査" },
  payroll_profile_archived: { group: "payroll", label: "給与連携プロファイルのアーカイブ" },
  payroll_profile_changed: { group: "payroll", label: "給与連携プロファイルの変更" },
  payroll_profile_created: { group: "payroll", label: "給与連携プロファイルの作成" },
  payroll_profile_exported: { group: "payroll", label: "給与連携プロファイルの設定書出し" },
  payroll_profile_imported: { group: "payroll", label: "給与連携プロファイルの設定取込" },
  payroll_profile_published: { group: "payroll", label: "給与連携プロファイルの公開" },
  role_changed: { group: "auth", label: "役割変更" },
  setup_completed: { group: "auth", label: "初期設定完了" },
  user_created: { group: "auth", label: "利用者の作成" },
  user_disabled: { group: "auth", label: "利用者の無効化" },
  user_enabled: { group: "auth", label: "利用者の再有効化" },
  user_setup_link_issued: { group: "auth", label: "設定リンクの発行" },
  work_calendar_activated: { group: "rules", label: "勤務カレンダーの有効化" },
  work_calendar_changed: { group: "rules", label: "勤務カレンダーの変更" },
  work_rule_changed: { group: "rules", label: "勤務ルールの変更" },
};

export const auditActions = Object.keys(actionDefinitions) as AuditAction[];

export function isAuditAction(value: string): value is AuditAction {
  return Object.hasOwn(actionDefinitions, value);
}

export function auditActionLabel(action: string): string {
  return isAuditAction(action) ? actionDefinitions[action].label : "不明な操作";
}

export type AuditActionOptionGroup = Readonly<{
  label: string;
  options: ReadonlyArray<Readonly<{ label: string; value: AuditAction }>>;
}>;

/** Operation choices for the search form, grouped by business area. */
export function auditActionOptionGroups(): AuditActionOptionGroup[] {
  return actionGroupOrder.map((group) => ({
    label: actionGroupLabels[group],
    options: auditActions
      .filter((action) => actionDefinitions[action].group === group)
      .map((action) => ({ label: actionDefinitions[action].label, value: action })),
  }));
}

// ---------------------------------------------------------------------------
// Entity types

const entityTypeLabels: Readonly<Record<string, string>> = {
  absence: "欠勤",
  approval_case: "承認案件",
  approval_delegation: "承認の引継ぎ",
  approval_route: "承認経路",
  attendance: "勤怠",
  attendance_correction: "勤怠修正",
  attendance_month: "月次勤怠",
  "audit-logs": "監査ログ",
  calendar_exception_deactivated: "日付例外の取消",
  company_calendar_exception: "会社の日付例外",
  department: "部署",
  departments: "部署データ",
  employee: "従業員",
  employee_calendar_exception: "従業員の日付例外",
  employees: "従業員データ",
  "leave-ledger": "休暇台帳",
  leave_adjustment: "休暇調整",
  leave_expiry: "休暇失効",
  leave_grant: "休暇付与",
  leave_request: "休暇申請",
  leave_type: "休暇種別",
  overtime_request_policy: "残業申請ポリシー",
  overtime_work_request: "残業・休日出勤申請",
  payroll_employee_mapping: "外部従業員コード",
  payroll_export_profile: "給与連携プロファイル",
  payroll_export_run: "給与連携CSV",
  payroll_export_validation: "給与連携の検査",
  user: "利用者",
  work_calendar: "勤務カレンダー",
  work_calendar_activation: "勤務カレンダー",
  work_calendar_draft: "勤務カレンダーの下書き",
  work_rule: "勤務ルール",
};

export function isKnownAuditEntityType(entityType: string): boolean {
  return Object.hasOwn(entityTypeLabels, entityType);
}

export function auditEntityTypeLabel(entityType: string): string {
  return entityTypeLabels[entityType] ?? "その他";
}

/** Entity types whose identifier is a request with a target employee resolved by the API. */
export const auditSubjectEntityTypes = [
  "approval_case",
  "attendance_correction",
  "leave_request",
  "overtime_work_request",
] as const;

// ---------------------------------------------------------------------------
// People and other references

const employeeStatusSuffix: Readonly<Record<string, string>> = {
  on_leave: "（休職）",
  scheduled: "（入社予定）",
  terminated: "（退職）",
};

export function auditUserName(userId: string, references: AuditReferences): string {
  const user = references.users[userId];
  if (!user) return "不明な利用者";
  return user.status === "disabled" ? `${user.name}（無効）` : user.name;
}

export function auditEmployeeName(employeeId: string, references: AuditReferences): string {
  const employee = references.employees[employeeId];
  if (!employee) return "不明な従業員";
  return `${employee.name}${employeeStatusSuffix[employee.status ?? ""] ?? ""}`;
}

function departmentName(departmentId: string, references: AuditReferences): string {
  const department = references.departments[departmentId];
  if (!department) return "不明な部署";
  return department.active ? department.name : `${department.name}（無効）`;
}

function payrollProfileName(profileId: string, references: AuditReferences): string {
  const profile = references.payrollProfiles[profileId];
  if (!profile) return "不明なプロファイル";
  return profile.status === "archived" ? `${profile.name}（アーカイブ済み）` : profile.name;
}

function leaveTypeName(leaveTypeId: string, references: AuditReferences): string {
  return references.leaveTypes[leaveTypeId]?.name ?? "不明な休暇種別";
}

/** "システム" for records with no actor; never an identifier. */
export function auditActorLabel(log: AuditLogRecord, references: AuditReferences): string {
  return log.actorUserId ? auditUserName(log.actorUserId, references) : "システム";
}

export type AuditSubject = Readonly<{
  /** Link to the screen that shows the target, when there is one. */
  href?: string;
  /** Human-readable name of the target, when it can be determined. */
  name?: string;
  typeLabel: string;
}>;

function metadataString(log: AuditLogShape, key: string): string | undefined {
  const value = log.metadata[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Records whose target is the employee itself. CSV exports of attendance share a type with
 * punches but have no target.
 */
export const auditEmployeeEntityTypes = [
  "attendance",
  "employee",
  "payroll_employee_mapping",
] as const;

/** The employee a record is about, when it is about one; its number tells namesakes apart. */
export function auditSubjectEmployeeId(
  log: AuditLogShape,
  references: AuditReferences,
): string | undefined {
  if (auditEmployeeEntityTypes.some((type) => type === log.entityType)) {
    return log.entityId ?? undefined;
  }
  if (auditSubjectEntityTypes.some((type) => type === log.entityType)) {
    return log.entityId ? references.subjects[`${log.entityType}:${log.entityId}`] : undefined;
  }
  switch (log.entityType) {
    case "absence":
    case "leave_adjustment":
    case "leave_expiry":
    case "leave_grant":
    case "work_rule":
      return metadataString(log, "employeeId");
    default:
      return undefined;
  }
}

/** What the record is about: a type label plus a name, never an identifier. */
export function auditSubject(log: AuditLogRecord, references: AuditReferences): AuditSubject {
  const typeLabel = auditEntityTypeLabel(log.entityType);
  const id = log.entityId;
  const employeeId = auditSubjectEmployeeId(log, references);
  const employeeSubject = employeeId ? auditEmployeeName(employeeId, references) : undefined;
  switch (log.entityType) {
    case "user":
      return { name: id ? auditUserName(id, references) : undefined, typeLabel };
    case "department":
      return { name: id ? departmentName(id, references) : undefined, typeLabel };
    case "payroll_export_profile":
      return { name: id ? payrollProfileName(id, references) : undefined, typeLabel };
    case "approval_case":
      return { href: id ? `/approvals/${id}` : undefined, name: employeeSubject, typeLabel };
    case "work_rule":
      return { name: employeeSubject ?? "組織全体の既定", typeLabel };
    case "attendance_month": {
      const month = metadataString(log, "month");
      return { name: month ? formatYearMonth(month) : undefined, typeLabel };
    }
    case "payroll_export_run":
    case "payroll_export_validation": {
      const month = metadataString(log, "targetMonth");
      return { name: month ? formatYearMonth(month) : undefined, typeLabel };
    }
    case "calendar_exception_deactivated":
    case "company_calendar_exception":
    case "employee_calendar_exception": {
      const date = metadataString(log, "calendarDate");
      return { name: date ? formatWorkDate(date) : undefined, typeLabel };
    }
    default:
      return { name: employeeSubject, typeLabel };
  }
}

/** Identifiers in a page of records that the API should resolve to names. */
export type AuditReferenceIds = {
  departmentIds: Set<string>;
  employeeIds: Set<string>;
  leaveTypeIds: Set<string>;
  payrollProfileIds: Set<string>;
  subjects: Map<(typeof auditSubjectEntityTypes)[number], Set<string>>;
  userIds: Set<string>;
};

// ---------------------------------------------------------------------------
// Detail rows

export type AuditDetailRow = Readonly<{ key: string; label: string; lines: readonly string[] }>;

export type AuditDetailView = Readonly<{
  /** Keys with no display definition; identifier values are masked. */
  extra: readonly AuditDetailRow[];
  rows: readonly AuditDetailRow[];
}>;

type ValueKind =
  | Readonly<{ kind: "bool"; no?: string; yes?: string }>
  | Readonly<{ kind: "bytes" }>
  /** The search conditions of an exported audit CSV, kept together so searches do not match them. */
  | Readonly<{ kind: "conditions" }>
  | Readonly<{ kind: "count"; unit?: string }>
  | Readonly<{ kind: "date" }>
  | Readonly<{ kind: "dateList" }>
  | Readonly<{ kind: "datetime" }>
  | Readonly<{ kind: "department" }>
  | Readonly<{ kind: "duration" }>
  | Readonly<{ kind: "employee" }>
  | Readonly<{ kind: "enum"; labels: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "enumList"; labels: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "hidden" }>
  | Readonly<{ kind: "leaveType" }>
  /** Leave recorded in half-day units, shown as days. */
  | Readonly<{ kind: "leaveUnits" }>
  | Readonly<{ kind: "month" }>
  | Readonly<{ kind: "payrollProfile" }>
  | Readonly<{ kind: "punchChanges" }>
  | Readonly<{ kind: "reconciliations" }>
  | Readonly<{ kind: "text" }>
  | Readonly<{ kind: "textList" }>
  | Readonly<{ kind: "user" }>;

type FieldDefinition = Readonly<{ label: string; nullText?: string; value: ValueKind }>;

const statusLabels: Readonly<Record<string, string>> = {
  active: "在籍",
  approved: "承認済み",
  archived: "アーカイブ済み",
  cancelled: "取消済み",
  draft: "下書き",
  on_leave: "休職",
  pending: "審査待ち",
  published: "公開",
  rejected: "却下",
  returned: "差し戻し",
  scheduled: "入社予定",
  terminated: "退職",
};

const operationLabels: Readonly<Record<string, string>> = {
  created: "作成",
  deactivated: "無効化",
  deleted: "削除",
  new_draft: "新しい下書きの作成",
  removed: "解除",
  updated: "更新",
};

const employeeFieldLabels: Readonly<Record<string, string>> = {
  contactEmail: "連絡先メールアドレス",
  departmentId: "所属部署",
  displayName: "表示名",
  employmentType: "雇用区分",
  familyName: "姓",
  givenName: "名",
  phoneNumber: "電話番号",
  userId: "利用者アカウント",
};

const routeReasonLabels: Readonly<Record<string, string>> = {
  delegated: "引継ぎ設定",
  department_route: "部署の承認経路",
  legacy_admin_pool: "管理者全員",
  manual_reassignment: "手動の付け替え",
};

const kindLabels: Readonly<Record<string, string>> = {
  ...approvalRequestTypeLabels,
  attendance: "勤怠",
  "audit-logs": "監査ログ",
  departments: "部署",
  employees: "従業員",
  "leave-ledger": "休暇台帳",
};

const user: ValueKind = { kind: "user" };
const employee: ValueKind = { kind: "employee" };
const text: ValueKind = { kind: "text" };
const count: ValueKind = { kind: "count" };
const date: ValueKind = { kind: "date" };

/** The keys a closing records its differences under, which past records keep, in reading order. */
const reconciliationKeys: ReadonlyArray<
  readonly [string, keyof typeof overtimeReconciliationLabels]
> = [
  ["exceededRequest", "exceeded_request"],
  ["noActual", "no_actual"],
  ["unapprovedActual", "unapproved_actual"],
  ["underRequest", "under_request"],
  ["withinRequest", "within_request"],
];

/**
 * Field definitions in display order. Keys mean the same thing wherever they
 * are recorded unless an operation-specific override below says otherwise.
 */
const fieldDefinitions: ReadonlyArray<readonly [string, FieldDefinition]> = [
  [
    "requestType",
    { label: "申請種別", value: { kind: "enum", labels: approvalRequestTypeLabels } },
  ],
  ["kind", { label: "種類", value: { kind: "enum", labels: kindLabels } }],
  ["conditions", { label: "出力条件", value: { kind: "conditions" } }],
  ["targetEmployeeId", { label: "対象従業員", value: employee }],
  ["employeeId", { label: "対象従業員", value: employee }],
  ["employeeNumber", { label: "社員番号", value: text }],
  ["month", { label: "対象月", value: { kind: "month" } }],
  ["targetMonth", { label: "対象月", value: { kind: "month" } }],
  ["workDate", { label: "勤務日", value: date }],
  ["calendarDate", { label: "対象日", value: date }],
  [
    "dayKind",
    {
      label: "日区分",
      value: { kind: "enum", labels: { non_workday: "休日", workday: "勤務日" } },
    },
  ],
  ["type", { label: "打刻種別", value: { kind: "enum", labels: punchTypeLabels } }],
  ["changes", { label: "打刻の変更", value: { kind: "punchChanges" } }],
  ["plannedStartAt", { label: "予定開始", value: { kind: "datetime" } }],
  ["plannedEndAt", { label: "予定終了", value: { kind: "datetime" } }],
  ["plannedBreakMinutes", { label: "予定休憩", value: { kind: "duration" } }],
  ["plannedMinutes", { label: "予定時間", value: { kind: "duration" } }],
  ["policyId", { label: "残業申請ポリシー", value: { kind: "hidden" } }],
  ["excludedDates", { label: "除外した日", value: { kind: "dateList" } }],
  ["requiredUnits", { label: "必要日数", value: { kind: "leaveUnits" } }],
  ["units", { label: "日数", value: { kind: "leaveUnits" } }],
  ["grantedOn", { label: "付与日", value: date }],
  ["expiresOn", { label: "有効期限", nullText: "なし", value: date }],
  ["asOf", { label: "基準日", value: date }],
  ["expiredUnits", { label: "失効日数", value: { kind: "leaveUnits" } }],
  ["leaveTypeId", { label: "休暇種別", nullText: "指定なし", value: { kind: "leaveType" } }],
  ["status", { label: "状態", value: { kind: "enum", labels: statusLabels } }],
  ["fromStatus", { label: "変更前の状態", value: { kind: "enum", labels: statusLabels } }],
  ["toStatus", { label: "変更後の状態", value: { kind: "enum", labels: statusLabels } }],
  ["currentRevision", { label: "申請の版", value: count }],
  ["submittedByUserId", { label: "提出者", value: user }],
  ["submittedOnBehalf", { label: "代理作成", value: { kind: "bool" } }],
  ["submittedDepartmentId", { label: "申請時部署", value: { kind: "department" } }],
  ["routeReason", { label: "担当の決定方法", value: { kind: "enum", labels: routeReasonLabels } }],
  ["originalApproverUserId", { label: "元担当者", value: user }],
  ["assignedApproverUserId", { label: "担当者", value: user }],
  ["fromApproverUserId", { label: "変更前の担当者", value: user }],
  ["toApproverUserId", { label: "変更後の担当者", value: user }],
  ["approverUserId", { label: "承認担当者", value: user }],
  ["reviewerUserId", { label: "審査者", value: user }],
  ["reviewComment", { label: "審査コメント", nullText: "なし", value: text }],
  ["departmentId", { label: "部署", nullText: "すべての部署", value: { kind: "department" } }],
  ["startsAt", { label: "開始日時", value: { kind: "datetime" } }],
  ["endsAt", { label: "終了日時", value: { kind: "datetime" } }],
  ["dueDays", { label: "処理期限", value: { kind: "count", unit: "日" } }],
  ["reassignedCount", { label: "付け替えた件数", value: { kind: "count", unit: "件" } }],
  ["effectiveFrom", { label: "適用開始日", value: date }],
  ["effectiveTo", { label: "適用終了日", nullText: "期限なし", value: date }],
  ["effectiveOn", { label: "適用日", value: date }],
  ["operation", { label: "操作内容", value: { kind: "enum", labels: operationLabels } }],
  ["action", { label: "操作内容", value: { kind: "enum", labels: operationLabels } }],
  [
    "change",
    { label: "操作内容", value: { kind: "enum", labels: { created: "作成", updated: "更新" } } },
  ],
  ["role", { label: "役割", value: { kind: "enum", labels: roleLabels } }],
  ["enabled", { label: "利用", value: { kind: "bool", no: "停止", yes: "再開" } }],
  ["active", { label: "有効", value: { kind: "bool" } }],
  ["code", { label: "コード", value: text }],
  [
    "changedFields",
    { label: "変更した項目", value: { kind: "enumList", labels: employeeFieldLabels } },
  ],
  [
    "source",
    { label: "変更経路", value: { kind: "enum", labels: { self_service: "本人による変更" } } },
  ],
  ["revision", { label: "締めリビジョン", nullText: "締め前", value: count }],
  ["attendanceRevision", { label: "締めリビジョン", value: count }],
  ["employeeCount", { label: "対象従業員数", value: { kind: "count", unit: "人" } }],
  ["dayCount", { label: "対象日数", value: { kind: "count", unit: "日" } }],
  ["workedMinutes", { label: "実労働時間", value: { kind: "duration" } }],
  ["scheduledMinutes", { label: "所定労働時間", value: { kind: "duration" } }],
  ["overtimeMinutes", { label: "残業時間", value: { kind: "duration" } }],
  ["lateNightMinutes", { label: "深夜時間", value: { kind: "duration" } }],
  ["leaveDays", { label: "休暇日数", value: { kind: "count", unit: "日" } }],
  ["absenceDays", { label: "欠勤日数", value: { kind: "count", unit: "日" } }],
  ["overtimeReconciliations", { label: "残業申請との差異", value: { kind: "reconciliations" } }],
  [
    "requestStatus",
    {
      label: "残業申請の状態",
      nullText: "指定なし",
      value: { kind: "enum", labels: statusLabels },
    },
  ],
  [
    "overtimeStatus",
    {
      label: "残業申請との差異",
      nullText: "指定なし",
      value: { kind: "enum", labels: overtimeReconciliationLabels },
    },
  ],
  ["from", { label: "開始日", nullText: "指定なし", value: date }],
  ["to", { label: "終了日", nullText: "指定なし", value: date }],
  ["allowedDeviationMinutes", { label: "許容する差", value: { kind: "duration" } }],
  ["minuteIncrement", { label: "申請の時間単位", value: { kind: "count", unit: "分" } }],
  ["requirePriorApproval", { label: "事前承認を必須にする", value: { kind: "bool" } }],
  [
    "blockCloseOnUnresolvedDifference",
    { label: "未解決の差異があれば締めを止める", value: { kind: "bool" } },
  ],
  ["updatedAt", { label: "更新日時", value: { kind: "datetime" } }],
  ["profileId", { label: "給与連携プロファイル", value: { kind: "payrollProfile" } }],
  ["profileVersion", { label: "プロファイルの版", value: count }],
  ["profileVersionId", { label: "プロファイルの版", value: { kind: "hidden" } }],
  ["version", { label: "版", value: count }],
  ["schemaVersion", { label: "設定形式の版", value: count }],
  ["configHash", { label: "設定のハッシュ", value: text }],
  [
    "result",
    { label: "検査結果", value: { kind: "enum", labels: { failed: "要修正", passed: "成功" } } },
  ],
  ["errorCount", { label: "エラー件数", value: { kind: "count", unit: "件" } }],
  ["warningCount", { label: "警告件数", value: { kind: "count", unit: "件" } }],
  [
    "confirmedWarningCodes",
    { label: "確認済みの警告", nullText: "なし", value: { kind: "textList" } },
  ],
  ["rowCount", { label: "行数", value: { kind: "count", unit: "行" } }],
  ["columnCount", { label: "列数", value: { kind: "count", unit: "列" } }],
  ["byteCount", { label: "ファイルサイズ", value: { kind: "bytes" } }],
  ["totalUnits", { label: "合計日数", value: { kind: "leaveUnits" } }],
  ["count", { label: "件数", value: { kind: "count", unit: "件" } }],
  ["added", { label: "追加した件数", value: { kind: "count", unit: "件" } }],
  ["updated", { label: "更新した件数", value: { kind: "count", unit: "件" } }],
  [
    "passwordReset",
    {
      label: "用途",
      value: { kind: "bool", no: "初回のパスワード設定", yes: "パスワードの再設定" },
    },
  ],
  ["rejected", { label: "エラーの件数", value: { kind: "count", unit: "件" } }],
  ["sha256", { label: "ファイルのハッシュ", value: text }],
  ["expectedSha256", { label: "保存時のハッシュ", value: text }],
  ["actualSha256", { label: "再生成したハッシュ", value: text }],
  ["hashMatched", { label: "ハッシュの照合", value: { kind: "bool", no: "不一致", yes: "一致" } }],
  ["generatorVersion", { label: "生成方式の版", value: text }],
  ["reason", { label: "理由", nullText: "なし", value: text }],
];

/** The conditions of an audit search, labelled as on the search form. */
const conditionDefinitions: Readonly<Record<AuditFilterKey, FieldDefinition>> = {
  from: { label: "開始日", value: date },
  to: { label: "終了日", value: date },
  action: {
    label: "操作",
    value: {
      kind: "enum",
      labels: Object.fromEntries(auditActions.map((action) => [action, auditActionLabel(action)])),
    },
  },
  actorUserId: { label: "操作者", value: user },
  employeeId: { label: "対象従業員", value: employee },
  targetMonth: { label: "対象月", value: { kind: "month" } },
  approvalRequestType: {
    label: "承認申請種別",
    value: { kind: "enum", labels: approvalRequestTypeLabels },
  },
  departmentId: { label: "申請時部署", value: { kind: "department" } },
  submittedOnBehalf: {
    label: "代理作成",
    value: { kind: "bool", no: "本人作成のみ", yes: "代理作成のみ" },
  },
  originalApproverUserId: { label: "元担当者", value: user },
  assignedApproverUserId: { label: "実担当者", value: user },
  caseVersion: { label: "申請の版", value: count },
  transitionStatus: { label: "遷移後状態", value: { kind: "enum", labels: statusLabels } },
  approvalOnly: { label: "承認運用操作", value: { kind: "bool", yes: "承認運用のみ" } },
  profileId: { label: "給与連携プロファイル", value: { kind: "payrollProfile" } },
  attendanceRevision: { label: "締めリビジョン", value: count },
  validationResult: {
    label: "給与検査結果",
    value: { kind: "enum", labels: { failed: "要修正", passed: "成功" } },
  },
  payrollOnly: { label: "給与連携操作", value: { kind: "bool", yes: "給与連携のみ" } },
  overtimeRequestKind: {
    label: "残業申請区分",
    value: { kind: "enum", labels: approvalRequestTypeLabels },
  },
  entityId: { label: "申請・対象のID", value: text },
  runId: { label: "給与CSVの出力ID", value: text },
};

const fieldOrder = new Map(fieldDefinitions.map(([key], index) => [key, index]));
const baseFields = new Map(fieldDefinitions);

/** Keys whose meaning depends on where they were recorded. */
function fieldOverrides(log: AuditLogShape): Readonly<Record<string, Partial<FieldDefinition>>> {
  if (log.entityType === "approval_case") {
    // The case's optimistic-lock counter; the request revision is `currentRevision`.
    return { version: { value: { kind: "hidden" } } };
  }
  if (log.entityType === "approval_route" || log.entityType === "approval_delegation") {
    return { requestType: { nullText: "すべての申請種別" } };
  }
  if (log.entityType === "overtime_work_request") return { kind: { label: "申請区分" } };
  if (log.entityType === "work_rule") return { employeeId: { nullText: "組織全体の既定" } };
  if (log.action === "csv_exported") {
    return {
      departmentId: { nullText: "指定なし" },
      employeeId: { nullText: "指定なし" },
      kind: { label: "対象データ" },
    };
  }
  if (log.action === "csv_imported") return { kind: { label: "対象データ" } };
  if (log.action === "payroll_export_integrity_failed") {
    return {
      reason: {
        value: {
          kind: "enum",
          labels: { hash_mismatch: "ハッシュの不一致", unsupported_generator: "未対応の生成方式" },
        },
      },
    };
  }
  if (log.action === "user_created" || log.action === "role_changed") {
    return { role: { label: log.action === "role_changed" ? "変更後の役割" : "役割" } };
  }
  return {};
}

function definitionFor(key: string, log: AuditLogShape): FieldDefinition | undefined {
  const base = baseFields.get(key);
  if (!base) return undefined;
  const override = fieldOverrides(log)[key];
  return override ? { ...base, ...override } : base;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function maskIdentifiers(value: unknown): unknown {
  if (typeof value === "string") return UUID_PATTERN.test(value) ? "（識別子）" : value;
  if (Array.isArray(value)) return value.map(maskIdentifiers);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, maskIdentifiers(item)]),
    );
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function plain(value: unknown): string {
  if (typeof value === "boolean") return value ? "はい" : "いいえ";
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

type FormatContext = Readonly<{
  log: AuditLogRecord;
  references: AuditReferences;
  timezone: string;
}>;

function formatPunchChange(change: unknown, context: FormatContext): string | undefined {
  if (typeof change !== "object" || change === null) return undefined;
  const { after, before, kind } = change as Record<string, unknown>;
  const baseDate = metadataString(context.log, "workDate");
  const punch = (entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return undefined;
    const { occurredAt, type } = entry as Record<string, unknown>;
    const typeLabel = punchTypeLabels[type as keyof typeof punchTypeLabels] ?? "打刻";
    return typeof occurredAt === "string"
      ? `${typeLabel} ${formatTime(occurredAt, context.timezone, baseDate)}`
      : typeLabel;
  };
  if (kind === "added") return `追加: ${punch(after) ?? "—"}`;
  if (kind === "deleted") return `削除: ${punch(before) ?? "—"}`;
  if (kind === "changed") return `変更: ${punch(before) ?? "—"} → ${punch(after) ?? "—"}`;
  return undefined;
}

function formatValue(
  value: unknown,
  definition: FieldDefinition,
  context: FormatContext,
): string[] | undefined {
  const type = definition.value;
  if (value === null || value === undefined || value === "") {
    return [definition.nullText ?? "—"];
  }
  switch (type.kind) {
    case "bool":
      return typeof value === "boolean"
        ? [value ? (type.yes ?? "はい") : (type.no ?? "いいえ")]
        : undefined;
    case "bytes":
      return typeof value === "number" ? [`${value.toLocaleString("ja-JP")}バイト`] : undefined;
    case "conditions": {
      if (!isRecord(value)) return undefined;
      const known = Object.entries(conditionDefinitions).filter(([key]) => key in value);
      if (known.length < Object.keys(value).length) return undefined;
      const lines = known.map(([key, condition]) => {
        const text = formatValue(value[key], condition, context);
        return text ? `${condition.label}: ${text.join("、")}` : undefined;
      });
      if (lines.length === 0) return ["なし（すべての記録）"];
      return lines.every((line) => line !== undefined) ? lines : undefined;
    }
    case "count":
      return typeof value === "number" || typeof value === "string"
        ? [`${typeof value === "number" ? value.toLocaleString("ja-JP") : value}${type.unit ?? ""}`]
        : undefined;
    case "date":
      return typeof value === "string" ? [formatWorkDate(value)] : undefined;
    case "dateList":
      return Array.isArray(value)
        ? value.length === 0
          ? ["なし"]
          : value.map((item) => (typeof item === "string" ? formatWorkDate(item) : "—"))
        : undefined;
    case "datetime":
      return typeof value === "string" ? [formatDateTime(value, context.timezone)] : undefined;
    case "department":
      return typeof value === "string" ? [departmentName(value, context.references)] : undefined;
    case "duration":
      return typeof value === "number" ? [formatDuration(value)] : undefined;
    case "employee":
      return typeof value === "string" ? [auditEmployeeName(value, context.references)] : undefined;
    case "enum":
      return typeof value === "string" ? [type.labels[value] ?? "不明な値"] : undefined;
    case "enumList":
      return Array.isArray(value)
        ? value.length === 0
          ? ["なし"]
          : value.map((item) =>
              typeof item === "string" ? (type.labels[item] ?? "不明な値") : "—",
            )
        : undefined;
    case "hidden":
      return [];
    case "leaveType":
      return typeof value === "string" ? [leaveTypeName(value, context.references)] : undefined;
    case "leaveUnits":
      return typeof value === "number" ? [formatLeaveUnits(value)] : undefined;
    case "month":
      return typeof value === "string" ? [formatYearMonth(value)] : undefined;
    case "payrollProfile":
      return typeof value === "string"
        ? [payrollProfileName(value, context.references)]
        : undefined;
    case "punchChanges":
      if (!Array.isArray(value)) return undefined;
      return value.length === 0
        ? ["変更なし"]
        : value.map((change) => formatPunchChange(change, context) ?? "—");
    case "reconciliations": {
      if (!isRecord(value)) return undefined;
      const known = reconciliationKeys.filter(([key]) => key in value);
      // A difference without a name is set aside, which fails the coverage check, not merged.
      if (known.length < Object.keys(value).length) return undefined;
      return known.length > 0
        ? known.map(
            ([key, status]) => `${overtimeReconciliationLabels[status]} ${plain(value[key])}件`,
          )
        : ["なし"];
    }
    case "text":
      return typeof value === "string" || typeof value === "number"
        ? [String(maskIdentifiers(String(value)))]
        : undefined;
    case "textList":
      return Array.isArray(value)
        ? value.length === 0
          ? ["なし"]
          : value.map((item) => String(maskIdentifiers(plain(item))))
        : undefined;
    case "user":
      return typeof value === "string" ? [auditUserName(value, context.references)] : undefined;
  }
}

/** Labelled rows for a record's change summary, in a stable business order. */
export function auditDetailView(
  log: AuditLogRecord,
  references: AuditReferences,
  timezone: string,
): AuditDetailView {
  const context: FormatContext = { log, references, timezone };
  const rows: Array<AuditDetailRow & { order: number }> = [];
  const extra: AuditDetailRow[] = [];
  for (const [key, value] of Object.entries(log.metadata ?? {})) {
    const definition = definitionFor(key, log);
    const lines = definition ? formatValue(value, definition, context) : undefined;
    if (definition && lines) {
      if (lines.length > 0) {
        rows.push({ key, label: definition.label, lines, order: fieldOrder.get(key) ?? 0 });
      }
      continue;
    }
    extra.push({ key, label: key, lines: [plain(maskIdentifiers(value))] });
  }
  rows.sort((left, right) => left.order - right.order);
  return { extra, rows: rows.map(({ key, label, lines }) => ({ key, label, lines })) };
}

/** Problems that would make a record fall back to generic display; empty when fully described. */
export function auditLogDescriptionGaps(log: AuditLogRecord): string[] {
  const gaps: string[] = [];
  if (!isAuditAction(log.action)) gaps.push(`action:${log.action}`);
  if (!isKnownAuditEntityType(log.entityType)) gaps.push(`entityType:${log.entityType}`);
  for (const row of auditDetailView(log, emptyAuditReferences, "Asia/Tokyo").extra) {
    gaps.push(`metadata:${log.action}.${row.key}`);
  }
  return gaps;
}

const referenceKinds: Readonly<Record<string, keyof Omit<AuditReferenceIds, "subjects">>> = {
  department: "departmentIds",
  employee: "employeeIds",
  leaveType: "leaveTypeIds",
  payrollProfile: "payrollProfileIds",
  user: "userIds",
};

/** Collects every identifier a page of records refers to, for batch name resolution. */
export function auditReferenceIds(logs: readonly AuditLogShape[]): AuditReferenceIds {
  const ids: AuditReferenceIds = {
    departmentIds: new Set(),
    employeeIds: new Set(),
    leaveTypeIds: new Set(),
    payrollProfileIds: new Set(),
    subjects: new Map(),
    userIds: new Set(),
  };
  for (const log of logs) {
    if (log.actorUserId) ids.userIds.add(log.actorUserId);
    const entityId = log.entityId;
    if (entityId && UUID_PATTERN.test(entityId)) {
      if (log.entityType === "user") ids.userIds.add(entityId);
      if (["attendance", "employee", "payroll_employee_mapping"].includes(log.entityType)) {
        ids.employeeIds.add(entityId);
      }
      if (log.entityType === "department") ids.departmentIds.add(entityId);
      if (log.entityType === "payroll_export_profile") ids.payrollProfileIds.add(entityId);
      const subjectType = auditSubjectEntityTypes.find((type) => type === log.entityType);
      if (subjectType) {
        const set = ids.subjects.get(subjectType) ?? new Set<string>();
        set.add(entityId);
        ids.subjects.set(subjectType, set);
      }
    }
    const collect = (value: unknown, definition: FieldDefinition | undefined) => {
      if (definition?.value.kind === "conditions" && isRecord(value)) {
        for (const [key, condition] of Object.entries(conditionDefinitions)) {
          collect(value[key], condition);
        }
        return;
      }
      if (typeof value !== "string" || !UUID_PATTERN.test(value)) return;
      const target = definition ? referenceKinds[definition.value.kind] : undefined;
      if (target) ids[target].add(value);
    };
    for (const [key, value] of Object.entries(log.metadata ?? {})) {
      collect(value, definitionFor(key, log));
    }
  }
  return ids;
}
