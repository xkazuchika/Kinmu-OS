import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import type {
  PayrollExportProfileConfig,
  PayrollExportRunManifest,
  PayrollValidationSummary,
} from "@/lib/payroll-export-types";

export const userRole = pgEnum("user_role", ["owner", "hr_admin", "approver", "employee"]);
export const userStatus = pgEnum("user_status", ["pending_setup", "active", "disabled"]);
export const employeeStatus = pgEnum("employee_status", [
  "scheduled",
  "active",
  "on_leave",
  "terminated",
]);
export const employmentType = pgEnum("employment_type", [
  "full_time",
  "part_time",
  "contract",
  "other",
]);
export const attendanceEventType = pgEnum("attendance_event_type", [
  "clock_in",
  "clock_out",
  "break_start",
  "break_end",
]);
export const attendanceDayStatus = pgEnum("attendance_day_status", ["open", "complete"]);
export const attendanceCorrectionStatus = pgEnum("attendance_correction_status", [
  "pending",
  "returned",
  "approved",
  "rejected",
  "cancelled",
]);
export const attendanceCorrectionEntryKind = pgEnum("attendance_correction_entry_kind", [
  "original",
  "requested",
]);
export const attendanceMonthStatus = pgEnum("attendance_month_status", ["open", "closed"]);
export const workCalendarStatus = pgEnum("work_calendar_status", ["draft", "active"]);
export const workCalendarDayKind = pgEnum("work_calendar_day_kind", ["workday", "non_workday"]);
export const leaveRequestStatus = pgEnum("leave_request_status", [
  "pending",
  "returned",
  "approved",
  "rejected",
  "cancelled",
]);
export const leaveTransactionKind = pgEnum("leave_transaction_kind", [
  "grant",
  "adjustment",
  "consumption",
  "reversal",
  "expiry",
]);
export const attendanceOperationalStatus = pgEnum("attendance_operational_status", [
  "non_workday",
  "worked",
  "open_punch",
  "leave_full",
  "leave_half_worked",
  "unresolved",
  "absence",
  "conflict",
]);
export const overtimePolicyStatus = pgEnum("overtime_policy_status", [
  "draft",
  "active",
  "inactive",
]);
export const overtimeRequestKind = pgEnum("overtime_request_kind", ["overtime", "holiday_work"]);
export const overtimeRequestStatus = pgEnum("overtime_request_status", [
  "pending",
  "returned",
  "approved",
  "rejected",
  "cancelled",
]);
export const approvalRequestType = pgEnum("approval_request_type", [
  "attendance_correction",
  "leave",
  "overtime",
  "holiday_work",
]);
export const approvalCaseStatus = pgEnum("approval_case_status", [
  "pending",
  "returned",
  "approved",
  "rejected",
  "cancelled",
]);
export const overtimeReconciliationStatus = pgEnum("overtime_reconciliation_status", [
  "within_request",
  "under_request",
  "exceeded_request",
  "no_actual",
  "unapproved_actual",
]);
export const notificationKind = pgEnum("notification_kind", [
  "action_items_reminder",
  "overtime_request_submitted",
  "overtime_request_cancelled",
  "overtime_request_approved",
  "overtime_request_rejected",
  "approval_submitted",
  "approval_resubmitted",
  "approval_returned",
  "approval_approved",
  "approval_rejected",
  "approval_cancelled",
  "approval_assigned",
  "approval_unassigned",
]);
export const payrollProfileStatus = pgEnum("payroll_profile_status", [
  "draft",
  "published",
  "archived",
]);
export const payrollExportEncoding = pgEnum("payroll_export_encoding", ["utf8_bom", "cp932"]);
export const payrollExportLineEnding = pgEnum("payroll_export_line_ending", ["crlf", "lf"]);
export const payrollExportRunKind = pgEnum("payroll_export_run_kind", ["generated", "regenerated"]);
export const auditAction = pgEnum("audit_action", [
  "setup_completed",
  "login_succeeded",
  "login_failed",
  "logout",
  "user_created",
  "user_disabled",
  "user_enabled",
  "role_changed",
  "user_setup_link_issued",
  "department_changed",
  "employee_created",
  "employee_updated",
  "employee_status_changed",
  "work_rule_changed",
  "attendance_punched",
  "attendance_correction_requested",
  "attendance_correction_cancelled",
  "attendance_correction_approved",
  "attendance_correction_rejected",
  "attendance_correction_applied",
  "attendance_month_closed",
  "attendance_month_reopened",
  "attendance_month_reclosed",
  "work_calendar_changed",
  "work_calendar_activated",
  "leave_type_changed",
  "leave_balance_changed",
  "leave_requested",
  "leave_request_cancelled",
  "leave_request_approved",
  "leave_request_rejected",
  "absence_changed",
  "absence_revoked",
  "overtime_policy_created",
  "overtime_policy_activated",
  "overtime_policy_changed",
  "overtime_request_submitted",
  "overtime_request_cancelled",
  "overtime_request_approved",
  "overtime_request_rejected",
  "approval_route_changed",
  "approval_delegation_changed",
  "approval_case_assigned",
  "approval_case_submitted",
  "approval_case_returned",
  "approval_case_resubmitted",
  "approval_case_approved",
  "approval_case_rejected",
  "approval_case_cancelled",
  "approval_proxy_created",
  "approval_self_review_rejected",
  "payroll_profile_created",
  "payroll_profile_changed",
  "payroll_profile_published",
  "payroll_profile_archived",
  "payroll_profile_imported",
  "payroll_profile_exported",
  "payroll_employee_mapping_changed",
  "payroll_employee_mappings_imported",
  "payroll_export_validated",
  "payroll_export_generated",
  "payroll_export_regenerated",
  "payroll_export_downloaded",
  "payroll_export_integrity_failed",
  "csv_imported",
  "csv_exported",
]);

export const organizations = pgTable("organizations", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Tokyo"),
  setupCompletedAt: timestamp("setup_completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    role: userRole("role").notNull().default("employee"),
    status: userStatus("status").notNull().default("pending_setup"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("users_organization_email_unique").on(table.organizationId, table.email),
    index("users_organization_status_index").on(table.organizationId, table.status),
  ],
);

export const userCredentials = pgTable("user_credentials", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  passwordUpdatedAt: timestamp("password_updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const initialSetupLinks = pgTable(
  "initial_setup_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("initial_setup_links_token_hash_unique").on(table.tokenHash),
    index("initial_setup_links_user_index").on(table.userId),
  ],
);

export const userSessions = pgTable(
  "user_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("user_sessions_token_hash_unique").on(table.tokenHash),
    index("user_sessions_user_index").on(table.userId),
  ],
);

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("departments_organization_code_unique").on(table.organizationId, table.code),
    uniqueIndex("departments_organization_name_unique").on(table.organizationId, table.name),
  ],
);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    employeeNumber: text("employee_number").notNull(),
    familyName: text("family_name").notNull(),
    givenName: text("given_name").notNull(),
    displayName: text("display_name").notNull().default(""),
    contactEmail: text("contact_email"),
    phoneNumber: text("phone_number"),
    employmentType: employmentType("employment_type").notNull().default("full_time"),
    status: employeeStatus("status").notNull().default("scheduled"),
    joinedOn: date("joined_on"),
    leftOn: date("left_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("employees_organization_number_unique").on(
      table.organizationId,
      table.employeeNumber,
    ),
    uniqueIndex("employees_user_unique").on(table.userId),
    index("employees_organization_status_index").on(table.organizationId, table.status),
  ],
);

export const employeeDepartments = pgTable(
  "employee_departments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    isPrimary: boolean("is_primary").notNull().default(true),
    startedOn: date("started_on").notNull(),
    endedOn: date("ended_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("employee_departments_employee_index").on(table.employeeId),
    index("employee_departments_department_index").on(table.departmentId),
  ],
);

export const employeeStatusHistory = pgTable(
  "employee_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    status: employeeStatus("status").notNull(),
    effectiveOn: date("effective_on").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("employee_status_history_employee_date_index").on(table.employeeId, table.effectiveOn),
  ],
);

export const workRules = pgTable(
  "work_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    scheduledStartTime: text("scheduled_start_time").notNull(),
    scheduledEndTime: text("scheduled_end_time").notNull(),
    scheduledBreakMinutes: integer("scheduled_break_minutes").notNull().default(60),
    dailyStandardMinutes: integer("daily_standard_minutes").notNull().default(480),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("work_rules_organization_effective_index").on(table.organizationId, table.effectiveFrom),
    index("work_rules_employee_effective_index").on(table.employeeId, table.effectiveFrom),
  ],
);

export const workCalendarPatterns = pgTable(
  "work_calendar_patterns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    effectiveFrom: date("effective_from").notNull(),
    status: workCalendarStatus("status").notNull().default("draft"),
    mondayWorkday: boolean("monday_workday").notNull().default(true),
    tuesdayWorkday: boolean("tuesday_workday").notNull().default(true),
    wednesdayWorkday: boolean("wednesday_workday").notNull().default(true),
    thursdayWorkday: boolean("thursday_workday").notNull().default(true),
    fridayWorkday: boolean("friday_workday").notNull().default(true),
    saturdayWorkday: boolean("saturday_workday").notNull().default(false),
    sundayWorkday: boolean("sunday_workday").notNull().default(false),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    activatedByUserId: uuid("activated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "work_calendar_patterns_activation_complete",
      sql`(${table.status} = 'draft' AND ${table.activatedAt} IS NULL AND ${table.activatedByUserId} IS NULL) OR (${table.status} = 'active' AND ${table.activatedAt} IS NOT NULL AND ${table.activatedByUserId} IS NOT NULL)`,
    ),
    uniqueIndex("work_calendar_patterns_org_effective_unique").on(
      table.organizationId,
      table.effectiveFrom,
    ),
    index("work_calendar_patterns_org_status_effective_idx").on(
      table.organizationId,
      table.status,
      table.effectiveFrom,
    ),
  ],
);

export const workCalendarDateExceptions = pgTable(
  "work_calendar_date_exceptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, { onDelete: "cascade" }),
    calendarDate: date("calendar_date").notNull(),
    dayKind: workCalendarDayKind("day_kind").notNull(),
    name: text("name").notNull(),
    reason: text("reason").notNull(),
    active: boolean("active").notNull().default(true),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("work_calendar_exceptions_name_not_blank", sql`length(trim(${table.name})) > 0`),
    check("work_calendar_exceptions_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    uniqueIndex("work_calendar_exceptions_org_date_unique")
      .on(table.organizationId, table.calendarDate)
      .where(sql`${table.employeeId} IS NULL AND ${table.active} = true`),
    uniqueIndex("work_calendar_exceptions_employee_date_unique")
      .on(table.employeeId, table.calendarDate)
      .where(sql`${table.employeeId} IS NOT NULL AND ${table.active} = true`),
    index("work_calendar_exceptions_org_date_idx").on(table.organizationId, table.calendarDate),
    index("work_calendar_exceptions_employee_date_idx").on(table.employeeId, table.calendarDate),
  ],
);

export const leaveTypes = pgTable(
  "leave_types",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    paid: boolean("paid").notNull().default(false),
    consumesBalance: boolean("consumes_balance").notNull().default(false),
    requestable: boolean("requestable").notNull().default(true),
    active: boolean("active").notNull().default(true),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_types_code_not_blank", sql`length(trim(${table.code})) > 0`),
    check("leave_types_name_not_blank", sql`length(trim(${table.name})) > 0`),
    check(
      "leave_types_effective_range_valid",
      sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} >= ${table.effectiveFrom}`,
    ),
    uniqueIndex("leave_types_org_code_unique").on(table.organizationId, table.code),
    index("leave_types_org_active_effective_idx").on(
      table.organizationId,
      table.active,
      table.effectiveFrom,
    ),
  ],
);

export const leaveBalanceAccounts = pgTable(
  "leave_balance_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_balance_accounts_version_nonnegative", sql`${table.version} >= 0`),
    uniqueIndex("leave_balance_accounts_employee_type_unique").on(
      table.employeeId,
      table.leaveTypeId,
    ),
    index("leave_balance_accounts_org_employee_idx").on(table.organizationId, table.employeeId),
  ],
);

export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: leaveRequestStatus("status").notNull().default("pending"),
    reason: text("reason").notNull(),
    reviewComment: text("review_comment"),
    baseBalanceVersion: integer("base_balance_version").notNull().default(0),
    leaveTypeCode: text("leave_type_code").notNull(),
    leaveTypeName: text("leave_type_name").notNull(),
    paid: boolean("paid").notNull(),
    consumesBalance: boolean("consumes_balance").notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** Set only when an approved leave is cancelled; its reviewer is kept. */
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_requests_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check("leave_requests_base_balance_version_nonnegative", sql`${table.baseBalanceVersion} >= 0`),
    check(
      "leave_requests_status_details_valid",
      sql`(${table.status}::text = 'pending' AND ${table.reviewerUserId} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'returned' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'approved' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'rejected' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'cancelled' AND (${table.reviewerUserId} IS NULL) = (${table.reviewedAt} IS NULL) AND ${table.cancelledAt} IS NOT NULL)`,
    ),
    check(
      "leave_requests_cancellation_details_valid",
      sql`(${table.status}::text = 'cancelled' AND ${table.reviewerUserId} IS NOT NULL AND ${table.cancelledByUserId} IS NOT NULL AND ${table.cancelReason} IS NOT NULL AND length(trim(${table.cancelReason})) > 0) OR ((${table.status}::text <> 'cancelled' OR ${table.reviewerUserId} IS NULL) AND ${table.cancelledByUserId} IS NULL AND ${table.cancelReason} IS NULL)`,
    ),
    index("leave_requests_org_status_created_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index("leave_requests_employee_created_idx").on(table.employeeId, table.createdAt),
    index("leave_requests_leave_type_idx").on(table.leaveTypeId),
  ],
);

export const leaveRequestDays = pgTable(
  "leave_request_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => leaveRequests.id, { onDelete: "cascade" }),
    workDate: date("work_date").notNull(),
    units: integer("units").notNull(),
    scheduledMinutes: integer("scheduled_minutes").notNull().default(0),
    calendarSource: text("calendar_source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_request_days_units_valid", sql`${table.units} IN (1, 2)`),
    check("leave_request_days_scheduled_minutes_nonnegative", sql`${table.scheduledMinutes} >= 0`),
    uniqueIndex("leave_request_days_request_date_unique").on(table.requestId, table.workDate),
    index("leave_request_days_work_date_idx").on(table.workDate),
  ],
);

export const leaveGrantLots = pgTable(
  "leave_grant_lots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => leaveBalanceAccounts.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    grantedUnits: integer("granted_units").notNull(),
    grantedOn: date("granted_on").notNull(),
    expiresOn: date("expires_on"),
    reason: text("reason").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_grant_lots_units_positive", sql`${table.grantedUnits} > 0`),
    check("leave_grant_lots_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check(
      "leave_grant_lots_expiry_valid",
      sql`${table.expiresOn} IS NULL OR ${table.expiresOn} >= ${table.grantedOn}`,
    ),
    index("leave_grant_lots_account_expiry_idx").on(
      table.accountId,
      table.expiresOn,
      table.grantedOn,
    ),
  ],
);

export const leaveTransactions = pgTable(
  "leave_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => leaveBalanceAccounts.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id, { onDelete: "restrict" }),
    grantLotId: uuid("grant_lot_id").references(() => leaveGrantLots.id, {
      onDelete: "restrict",
    }),
    requestId: uuid("request_id").references(() => leaveRequests.id, {
      onDelete: "restrict",
    }),
    originalTransactionId: uuid("original_transaction_id").references(
      (): AnyPgColumn => leaveTransactions.id,
      { onDelete: "restrict" },
    ),
    kind: leaveTransactionKind("kind").notNull(),
    units: integer("units").notNull(),
    effectiveOn: date("effective_on").notNull(),
    reason: text("reason").notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("leave_transactions_units_nonzero", sql`${table.units} <> 0`),
    check("leave_transactions_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check(
      "leave_transactions_kind_sign_valid",
      sql`(${table.kind} = 'grant' AND ${table.units} > 0) OR (${table.kind} = 'consumption' AND ${table.units} < 0) OR (${table.kind} = 'expiry' AND ${table.units} < 0) OR (${table.kind} IN ('adjustment', 'reversal'))`,
    ),
    check(
      "leave_transactions_references_valid",
      sql`(${table.kind} = 'grant' AND ${table.grantLotId} IS NOT NULL AND ${table.requestId} IS NULL AND ${table.originalTransactionId} IS NULL) OR (${table.kind} = 'adjustment' AND ${table.requestId} IS NULL AND ${table.originalTransactionId} IS NULL) OR (${table.kind} = 'consumption' AND ${table.grantLotId} IS NOT NULL AND ${table.requestId} IS NOT NULL AND ${table.originalTransactionId} IS NULL) OR (${table.kind} = 'reversal' AND ${table.originalTransactionId} IS NOT NULL) OR (${table.kind} = 'expiry' AND ${table.grantLotId} IS NOT NULL AND ${table.requestId} IS NULL AND ${table.originalTransactionId} IS NULL)`,
    ),
    index("leave_transactions_account_effective_idx").on(
      table.accountId,
      table.effectiveOn,
      table.createdAt,
    ),
    index("leave_transactions_request_idx").on(table.requestId),
    index("leave_transactions_grant_lot_idx").on(table.grantLotId),
  ],
);

export const absenceRecords = pgTable(
  "absence_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    workDate: date("work_date").notNull(),
    reason: text("reason").notNull(),
    confirmedByUserId: uuid("confirmed_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    revokeReason: text("revoke_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("absence_records_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check("absence_records_version_nonnegative", sql`${table.version} >= 0`),
    check(
      "absence_records_revoke_complete",
      sql`(${table.revokedAt} IS NULL AND ${table.revokedByUserId} IS NULL AND ${table.revokeReason} IS NULL) OR (${table.revokedAt} IS NOT NULL AND ${table.revokedByUserId} IS NOT NULL AND length(trim(${table.revokeReason})) > 0)`,
    ),
    uniqueIndex("absence_records_employee_date_active_unique")
      .on(table.employeeId, table.workDate)
      .where(sql`${table.revokedAt} IS NULL`),
    index("absence_records_org_date_idx").on(table.organizationId, table.workDate),
  ],
);

export const importBatches = pgTable(
  "import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    fingerprint: text("fingerprint").notNull(),
    fileName: text("file_name"),
    rowCount: integer("row_count").notNull(),
    resultSummary: jsonb("result_summary").$type<Record<string, number>>().notNull().default({}),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("import_batches_kind_valid", sql`${table.kind} IN ('calendar', 'leave_grant')`),
    check("import_batches_row_count_nonnegative", sql`${table.rowCount} >= 0`),
    uniqueIndex("import_batches_org_kind_fingerprint_unique").on(
      table.organizationId,
      table.kind,
      table.fingerprint,
    ),
    index("import_batches_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export const attendanceDays = pgTable(
  "attendance_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    workRuleId: uuid("work_rule_id").references(() => workRules.id, { onDelete: "set null" }),
    workDate: date("work_date").notNull(),
    scheduledMinutes: integer("scheduled_minutes").notNull().default(0),
    revision: integer("revision").notNull().default(0),
    status: attendanceDayStatus("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("attendance_days_employee_date_unique").on(table.employeeId, table.workDate),
    index("attendance_days_organization_date_index").on(table.organizationId, table.workDate),
  ],
);

export const attendanceCorrectionRequests = pgTable(
  "attendance_correction_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    attendanceDayId: uuid("attendance_day_id").references(() => attendanceDays.id, {
      onDelete: "set null",
    }),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    workDate: date("work_date").notNull(),
    reason: text("reason").notNull(),
    status: attendanceCorrectionStatus("status").notNull().default("pending"),
    baseRevision: integer("base_revision").notNull().default(0),
    reviewComment: text("review_comment"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "attendance_correction_requests_reason_not_blank",
      sql`length(trim(${table.reason})) > 0`,
    ),
    check(
      "attendance_correction_requests_base_revision_nonnegative",
      sql`${table.baseRevision} >= 0`,
    ),
    uniqueIndex("attendance_correction_requests_pending_unique")
      .on(table.employeeId, table.workDate)
      .where(sql`${table.status} NOT IN ('approved', 'rejected', 'cancelled')`),
    index("attendance_corrections_org_status_created_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index("attendance_corrections_employee_date_idx").on(
      table.employeeId,
      table.workDate,
      table.createdAt,
    ),
    index("attendance_corrections_day_idx").on(table.attendanceDayId),
    index("attendance_corrections_requester_idx").on(table.requestedByUserId),
    index("attendance_corrections_reviewer_idx").on(table.reviewerUserId),
  ],
);

export const attendanceEvents = pgTable(
  "attendance_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attendanceDayId: uuid("attendance_day_id")
      .notNull()
      .references(() => attendanceDays.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    correctionRequestId: uuid("correction_request_id").references(
      () => attendanceCorrectionRequests.id,
      { onDelete: "restrict" },
    ),
    supersededByCorrectionRequestId: uuid("superseded_by_correction_request_id").references(
      () => attendanceCorrectionRequests.id,
      { onDelete: "restrict" },
    ),
    type: attendanceEventType("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    source: text("source").notNull().default("web"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("attendance_events_day_time_index").on(table.attendanceDayId, table.occurredAt),
    index("attendance_events_employee_time_index").on(table.employeeId, table.occurredAt),
    index("attendance_events_correction_request_index").on(table.correctionRequestId),
    index("attendance_events_superseded_request_index").on(table.supersededByCorrectionRequestId),
    index("attendance_events_active_day_time_index")
      .on(table.attendanceDayId, table.occurredAt)
      .where(sql`${table.supersededByCorrectionRequestId} is null`),
  ],
);

export const attendanceCorrectionEntries = pgTable(
  "attendance_correction_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => attendanceCorrectionRequests.id, { onDelete: "cascade" }),
    originalEventId: uuid("original_event_id").references(() => attendanceEvents.id, {
      onDelete: "restrict",
    }),
    kind: attendanceCorrectionEntryKind("kind").notNull(),
    position: integer("position").notNull(),
    type: attendanceEventType("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("attendance_correction_entries_position_nonnegative", sql`${table.position} >= 0`),
    check(
      "attendance_correction_entries_original_reference_required",
      sql`${table.kind} <> 'original' OR ${table.originalEventId} IS NOT NULL`,
    ),
    uniqueIndex("attendance_correction_entries_request_kind_position_unique").on(
      table.requestId,
      table.kind,
      table.position,
    ),
    index("attendance_correction_entries_original_event_index").on(table.originalEventId),
  ],
);

export const dailyAttendanceSummaries = pgTable(
  "daily_attendance_summaries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attendanceDayId: uuid("attendance_day_id")
      .notNull()
      .references(() => attendanceDays.id, { onDelete: "cascade" }),
    scheduledMinutes: integer("scheduled_minutes").notNull().default(0),
    workedMinutes: integer("worked_minutes").notNull().default(0),
    breakMinutes: integer("break_minutes").notNull().default(0),
    overtimeMinutes: integer("overtime_minutes").notNull().default(0),
    status: attendanceDayStatus("status").notNull().default("open"),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("daily_attendance_summaries_day_unique").on(table.attendanceDayId)],
);

export const overtimeRequestPolicies = pgTable(
  "overtime_request_policies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    effectiveFrom: date("effective_from").notNull(),
    status: overtimePolicyStatus("status").notNull().default("draft"),
    minuteIncrement: integer("minute_increment").notNull().default(15),
    requirePriorApproval: boolean("require_prior_approval").notNull().default(true),
    allowedDeviationMinutes: integer("allowed_deviation_minutes").notNull().default(0),
    blockCloseOnUnresolvedDifference: boolean("block_close_on_unresolved_difference")
      .notNull()
      .default(false),
    version: integer("version").notNull().default(0),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    activatedByUserId: uuid("activated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "overtime_request_policies_minute_increment_valid",
      sql`${table.minuteIncrement} IN (1, 5, 10, 15, 30)`,
    ),
    check(
      "overtime_request_policies_allowed_deviation_nonnegative",
      sql`${table.allowedDeviationMinutes} >= 0`,
    ),
    check("overtime_request_policies_version_nonnegative", sql`${table.version} >= 0`),
    check(
      "overtime_request_policies_activation_complete",
      sql`(${table.status} = 'draft' AND ${table.activatedByUserId} IS NULL AND ${table.activatedAt} IS NULL) OR (${table.status} IN ('active', 'inactive') AND ${table.activatedByUserId} IS NOT NULL AND ${table.activatedAt} IS NOT NULL)`,
    ),
    uniqueIndex("overtime_request_policies_org_effective_unique").on(
      table.organizationId,
      table.effectiveFrom,
    ),
    index("overtime_request_policies_org_status_effective_idx").on(
      table.organizationId,
      table.status,
      table.effectiveFrom,
    ),
  ],
);

export const overtimeWorkRequests = pgTable(
  "overtime_work_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => overtimeRequestPolicies.id, { onDelete: "restrict" }),
    kind: overtimeRequestKind("kind").notNull(),
    workDate: date("work_date").notNull(),
    plannedStartAt: timestamp("planned_start_at", { withTimezone: true }).notNull(),
    plannedEndAt: timestamp("planned_end_at", { withTimezone: true }).notNull(),
    plannedBreakMinutes: integer("planned_break_minutes").notNull().default(0),
    plannedMinutes: integer("planned_minutes").notNull(),
    reason: text("reason").notNull(),
    workRuleSnapshot: jsonb("work_rule_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    calendarSnapshot: jsonb("calendar_snapshot")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: overtimeRequestStatus("status").notNull().default("pending"),
    version: integer("version").notNull().default(0),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewComment: text("review_comment"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("overtime_work_requests_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check(
      "overtime_work_requests_planned_range_valid",
      sql`${table.plannedEndAt} > ${table.plannedStartAt} AND ${table.plannedEndAt} <= ${table.plannedStartAt} + interval '24 hours'`,
    ),
    check("overtime_work_requests_break_nonnegative", sql`${table.plannedBreakMinutes} >= 0`),
    check("overtime_work_requests_minutes_positive", sql`${table.plannedMinutes} > 0`),
    check("overtime_work_requests_version_nonnegative", sql`${table.version} >= 0`),
    check(
      "overtime_work_requests_status_details_valid",
      sql`(${table.status}::text = 'pending' AND ${table.reviewerUserId} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'returned' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'approved' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'rejected' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'cancelled' AND ${table.reviewerUserId} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.cancelledAt} IS NOT NULL)`,
    ),
    index("overtime_work_requests_org_status_created_idx").on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index("overtime_work_requests_employee_date_idx").on(table.employeeId, table.workDate),
    index("overtime_work_requests_org_date_kind_idx").on(
      table.organizationId,
      table.workDate,
      table.kind,
    ),
  ],
);

export const approvalRouteAssignments = pgTable(
  "approval_route_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    requestType: approvalRequestType("request_type").notNull(),
    approverUserId: uuid("approver_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    dueDays: integer("due_days"),
    version: integer("version").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "approval_route_assignments_effective_range_valid",
      sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} >= ${table.effectiveFrom}`,
    ),
    check(
      "approval_route_assignments_due_days_valid",
      sql`${table.dueDays} IS NULL OR (${table.dueDays} >= 1 AND ${table.dueDays} <= 365)`,
    ),
    check("approval_route_assignments_version_nonnegative", sql`${table.version} >= 0`),
    uniqueIndex("approval_route_assignments_org_dept_type_from_unique").on(
      table.organizationId,
      table.departmentId,
      table.requestType,
      table.effectiveFrom,
    ),
    index("approval_route_assignments_resolution_idx").on(
      table.organizationId,
      table.departmentId,
      table.requestType,
      table.effectiveFrom,
      table.effectiveTo,
    ),
    index("approval_route_assignments_approver_idx").on(
      table.organizationId,
      table.approverUserId,
      table.effectiveFrom,
    ),
  ],
);

export const approvalDelegations = pgTable(
  "approval_delegations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id")
      .notNull()
      .references(() => departments.id, { onDelete: "restrict" }),
    requestType: approvalRequestType("request_type").notNull(),
    originalApproverUserId: uuid("original_approver_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    delegateApproverUserId: uuid("delegate_approver_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    reason: text("reason").notNull(),
    version: integer("version").notNull().default(0),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("approval_delegations_time_range_valid", sql`${table.endsAt} > ${table.startsAt}`),
    check("approval_delegations_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    check(
      "approval_delegations_distinct_approvers",
      sql`${table.originalApproverUserId} <> ${table.delegateApproverUserId}`,
    ),
    check("approval_delegations_version_nonnegative", sql`${table.version} >= 0`),
    index("approval_delegations_resolution_idx").on(
      table.organizationId,
      table.departmentId,
      table.requestType,
      table.originalApproverUserId,
      table.startsAt,
      table.endsAt,
    ),
    index("approval_delegations_delegate_idx").on(
      table.organizationId,
      table.delegateApproverUserId,
      table.endsAt,
    ),
  ],
);

export const approvalCases = pgTable(
  "approval_cases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestType: approvalRequestType("request_type").notNull(),
    targetEmployeeId: uuid("target_employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    submittedDepartmentId: uuid("submitted_department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    submittedByUserId: uuid("submitted_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    submittedOnBehalf: boolean("submitted_on_behalf").notNull().default(false),
    proxyReason: text("proxy_reason"),
    attendanceCorrectionRequestId: uuid("attendance_correction_request_id").references(
      () => attendanceCorrectionRequests.id,
      { onDelete: "restrict" },
    ),
    leaveRequestId: uuid("leave_request_id").references(() => leaveRequests.id, {
      onDelete: "restrict",
    }),
    overtimeWorkRequestId: uuid("overtime_work_request_id").references(
      () => overtimeWorkRequests.id,
      { onDelete: "restrict" },
    ),
    routeAssignmentId: uuid("route_assignment_id").references(() => approvalRouteAssignments.id, {
      onDelete: "restrict",
    }),
    originalApproverUserId: uuid("original_approver_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    assignedApproverUserId: uuid("assigned_approver_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    routeReason: text("route_reason").notNull(),
    targetDate: date("target_date").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    status: approvalCaseStatus("status").notNull().default("pending"),
    currentRevision: integer("current_revision").notNull().default(1),
    version: integer("version").notNull().default(0),
    reviewerUserId: uuid("reviewer_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewComment: text("review_comment"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "approval_cases_single_domain_request",
      sql`(CASE WHEN ${table.attendanceCorrectionRequestId} IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN ${table.leaveRequestId} IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN ${table.overtimeWorkRequestId} IS NOT NULL THEN 1 ELSE 0 END) = 1`,
    ),
    check(
      "approval_cases_request_type_matches_reference",
      sql`(${table.requestType} = 'attendance_correction' AND ${table.attendanceCorrectionRequestId} IS NOT NULL AND ${table.leaveRequestId} IS NULL AND ${table.overtimeWorkRequestId} IS NULL) OR (${table.requestType} = 'leave' AND ${table.attendanceCorrectionRequestId} IS NULL AND ${table.leaveRequestId} IS NOT NULL AND ${table.overtimeWorkRequestId} IS NULL) OR (${table.requestType} IN ('overtime', 'holiday_work') AND ${table.attendanceCorrectionRequestId} IS NULL AND ${table.leaveRequestId} IS NULL AND ${table.overtimeWorkRequestId} IS NOT NULL)`,
    ),
    check(
      "approval_cases_proxy_reason_valid",
      sql`(${table.submittedOnBehalf} = false AND ${table.proxyReason} IS NULL) OR (${table.submittedOnBehalf} = true AND length(trim(${table.proxyReason})) > 0)`,
    ),
    check(
      "approval_cases_route_reason_valid",
      sql`${table.routeReason} IN ('department_route', 'delegated', 'legacy_admin_pool', 'manual_reassignment')`,
    ),
    check("approval_cases_current_revision_positive", sql`${table.currentRevision} >= 1`),
    check("approval_cases_version_nonnegative", sql`${table.version} >= 0`),
    check(
      "approval_cases_status_details_valid",
      sql`(${table.status}::text = 'pending' AND ${table.reviewerUserId} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'returned' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'approved' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'rejected' AND ${table.reviewerUserId} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND length(trim(${table.reviewComment})) > 0 AND ${table.cancelledAt} IS NULL) OR (${table.status}::text = 'cancelled' AND (${table.reviewerUserId} IS NULL) = (${table.reviewedAt} IS NULL) AND ${table.cancelledAt} IS NOT NULL)`,
    ),
    uniqueIndex("approval_cases_attendance_correction_unique").on(
      table.attendanceCorrectionRequestId,
    ),
    uniqueIndex("approval_cases_leave_request_unique").on(table.leaveRequestId),
    uniqueIndex("approval_cases_overtime_request_unique").on(table.overtimeWorkRequestId),
    index("approval_cases_inbox_idx").on(
      table.organizationId,
      table.assignedApproverUserId,
      table.status,
      table.dueAt,
      table.createdAt,
    ),
    index("approval_cases_org_type_target_idx").on(
      table.organizationId,
      table.requestType,
      table.targetDate,
    ),
    index("approval_cases_org_department_status_idx").on(
      table.organizationId,
      table.submittedDepartmentId,
      table.status,
    ),
    index("approval_cases_target_employee_idx").on(
      table.organizationId,
      table.targetEmployeeId,
      table.createdAt,
    ),
  ],
);

export const approvalCaseRevisions = pgTable(
  "approval_case_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    approvalCaseId: uuid("approval_case_id")
      .notNull()
      .references(() => approvalCases.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    revisedByUserId: uuid("revised_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    revisionReason: text("revision_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("approval_case_revisions_revision_positive", sql`${table.revision} >= 1`),
    check(
      "approval_case_revisions_snapshot_size",
      sql`octet_length(${table.snapshot}::text) <= 1048576`,
    ),
    uniqueIndex("approval_case_revisions_case_revision_unique").on(
      table.approvalCaseId,
      table.revision,
    ),
    index("approval_case_revisions_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export const approvalAssignmentHistory = pgTable(
  "approval_assignment_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    approvalCaseId: uuid("approval_case_id")
      .notNull()
      .references(() => approvalCases.id, { onDelete: "cascade" }),
    originalApproverUserId: uuid("original_approver_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    fromApproverUserId: uuid("from_approver_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    toApproverUserId: uuid("to_approver_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    changedByUserId: uuid("changed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("approval_assignment_history_reason_not_blank", sql`length(trim(${table.reason})) > 0`),
    index("approval_assignment_history_case_created_idx").on(table.approvalCaseId, table.createdAt),
    index("approval_assignment_history_org_assignee_idx").on(
      table.organizationId,
      table.toApproverUserId,
      table.createdAt,
    ),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    recipientUserId: uuid("recipient_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    eventKey: text("event_key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("notifications_title_not_blank", sql`length(trim(${table.title})) > 0`),
    check("notifications_summary_not_blank", sql`length(trim(${table.summary})) > 0`),
    check("notifications_entity_type_not_blank", sql`length(trim(${table.entityType})) > 0`),
    index("notifications_recipient_unread_created_idx").on(
      table.organizationId,
      table.recipientUserId,
      table.readAt,
      table.createdAt,
    ),
    index("notifications_entity_idx").on(table.organizationId, table.entityType, table.entityId),
    uniqueIndex("notifications_event_key_unique").on(table.eventKey),
  ],
);

export const payrollExportProfiles = pgTable(
  "payroll_export_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    draftConfig: jsonb("draft_config").$type<PayrollExportProfileConfig>().notNull(),
    status: payrollProfileStatus("status").notNull().default("draft"),
    version: integer("version").notNull().default(0),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    archivedByUserId: uuid("archived_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("payroll_export_profiles_name_not_blank", sql`length(trim(${table.name})) > 0`),
    check("payroll_export_profiles_name_length", sql`length(${table.name}) <= 120`),
    check("payroll_export_profiles_description_length", sql`length(${table.description}) <= 1000`),
    check("payroll_export_profiles_version_nonnegative", sql`${table.version} >= 0`),
    check(
      "payroll_export_profiles_config_size",
      sql`octet_length(${table.draftConfig}::text) <= 262144`,
    ),
    check(
      "payroll_export_profiles_archive_complete",
      sql`(${table.status} = 'archived' AND ${table.archivedAt} IS NOT NULL) OR (${table.status} <> 'archived' AND ${table.archivedAt} IS NULL AND ${table.archivedByUserId} IS NULL)`,
    ),
    uniqueIndex("payroll_export_profiles_org_name_active_unique")
      .on(table.organizationId, table.name)
      .where(sql`${table.status} <> 'archived'`),
    index("payroll_export_profiles_org_status_updated_idx").on(
      table.organizationId,
      table.status,
      table.updatedAt,
    ),
  ],
);

export const payrollExportProfileVersions = pgTable(
  "payroll_export_profile_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => payrollExportProfiles.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    encoding: payrollExportEncoding("encoding").notNull(),
    lineEnding: payrollExportLineEnding("line_ending").notNull(),
    configSnapshot: jsonb("config_snapshot").$type<PayrollExportProfileConfig>().notNull(),
    configHash: text("config_hash").notNull(),
    publishedByUserId: uuid("published_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("payroll_export_profile_versions_version_positive", sql`${table.version} > 0`),
    check(
      "payroll_export_profile_versions_schema_version_positive",
      sql`${table.schemaVersion} > 0`,
    ),
    check(
      "payroll_export_profile_versions_config_size",
      sql`octet_length(${table.configSnapshot}::text) <= 262144`,
    ),
    check(
      "payroll_export_profile_versions_hash_format",
      sql`${table.configHash} ~ '^[0-9a-f]{64}$'`,
    ),
    uniqueIndex("payroll_export_profile_versions_profile_version_unique").on(
      table.profileId,
      table.version,
    ),
    index("payroll_export_profile_versions_org_profile_published_idx").on(
      table.organizationId,
      table.profileId,
      table.publishedAt,
    ),
  ],
);

export const payrollEmployeeMappings = pgTable(
  "payroll_employee_mappings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => payrollExportProfiles.id, { onDelete: "restrict" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    externalEmployeeCode: text("external_employee_code").notNull(),
    version: integer("version").notNull().default(0),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "payroll_employee_mappings_code_not_blank",
      sql`length(trim(${table.externalEmployeeCode})) > 0`,
    ),
    check(
      "payroll_employee_mappings_code_length",
      sql`length(${table.externalEmployeeCode}) <= 128`,
    ),
    check("payroll_employee_mappings_version_nonnegative", sql`${table.version} >= 0`),
    uniqueIndex("payroll_employee_mappings_org_profile_employee_unique").on(
      table.organizationId,
      table.profileId,
      table.employeeId,
    ),
    uniqueIndex("payroll_employee_mappings_org_profile_code_unique").on(
      table.organizationId,
      table.profileId,
      table.externalEmployeeCode,
    ),
    index("payroll_employee_mappings_org_profile_updated_idx").on(
      table.organizationId,
      table.profileId,
      table.updatedAt,
    ),
  ],
);

export const attendanceMonthPeriods = pgTable(
  "attendance_month_periods",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    targetMonth: text("target_month").notNull(),
    status: attendanceMonthStatus("status").notNull().default("open"),
    currentRevision: integer("current_revision"),
    nextRevision: integer("next_revision").notNull().default(1),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("attendance_month_periods_month_format", sql`${table.targetMonth} ~ '^\\d{4}-\\d{2}$'`),
    check("attendance_month_periods_next_revision_positive", sql`${table.nextRevision} > 0`),
    check("attendance_month_periods_version_nonnegative", sql`${table.version} >= 0`),
    uniqueIndex("attendance_month_periods_org_month_unique").on(
      table.organizationId,
      table.targetMonth,
    ),
  ],
);

export const attendanceMonthRevisions = pgTable(
  "attendance_month_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    periodId: uuid("period_id")
      .notNull()
      .references(() => attendanceMonthPeriods.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    targetMonth: text("target_month").notNull(),
    revision: integer("revision").notNull(),
    closedByUserId: uuid("closed_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
    reopenedByUserId: uuid("reopened_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenReason: text("reopen_reason"),
    employeeCount: integer("employee_count").notNull().default(0),
    dayCount: integer("day_count").notNull().default(0),
    scheduledMinutes: integer("scheduled_minutes").notNull().default(0),
    workedMinutes: integer("worked_minutes").notNull().default(0),
    overtimeMinutes: integer("overtime_minutes").notNull().default(0),
    /** 0 means no late-night work; null means the month was closed before it was recorded. */
    lateNightMinutes: integer("late_night_minutes"),
  },
  (table) => [
    check(
      "attendance_month_revisions_late_night_nonnegative",
      sql`${table.lateNightMinutes} IS NULL OR ${table.lateNightMinutes} >= 0`,
    ),
    check("attendance_month_revisions_revision_positive", sql`${table.revision} > 0`),
    check(
      "attendance_month_revisions_reopen_complete",
      sql`(${table.reopenedAt} IS NULL AND ${table.reopenedByUserId} IS NULL AND ${table.reopenReason} IS NULL) OR (${table.reopenedAt} IS NOT NULL AND ${table.reopenedByUserId} IS NOT NULL AND length(trim(${table.reopenReason})) > 0)`,
    ),
    uniqueIndex("attendance_month_revisions_period_revision_unique").on(
      table.periodId,
      table.revision,
    ),
    uniqueIndex("attendance_month_revisions_one_active_unique")
      .on(table.periodId)
      .where(sql`${table.reopenedAt} IS NULL`),
    index("attendance_month_revisions_org_month_index").on(
      table.organizationId,
      table.targetMonth,
      table.revision,
    ),
  ],
);

export const attendanceMonthDaySnapshots = pgTable(
  "attendance_month_day_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    revisionId: uuid("revision_id")
      .notNull()
      .references(() => attendanceMonthRevisions.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    attendanceDayId: uuid("attendance_day_id").references(() => attendanceDays.id, {
      onDelete: "restrict",
    }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "restrict" }),
    employeeNumber: text("employee_number").notNull(),
    displayName: text("display_name").notNull(),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "restrict" }),
    departmentCode: text("department_code"),
    departmentName: text("department_name"),
    workDate: date("work_date").notNull(),
    status: attendanceDayStatus("status").notNull(),
    operationalStatus: attendanceOperationalStatus("operational_status"),
    calendarSource: text("calendar_source"),
    calendarLabel: text("calendar_label"),
    leaveTypeCode: text("leave_type_code"),
    leaveTypeName: text("leave_type_name"),
    leaveUnits: integer("leave_units"),
    leaveScheduledMinutes: integer("leave_scheduled_minutes"),
    absenceReason: text("absence_reason"),
    scheduledMinutes: integer("scheduled_minutes").notNull().default(0),
    workedMinutes: integer("worked_minutes"),
    breakMinutes: integer("break_minutes"),
    overtimeMinutes: integer("overtime_minutes"),
    lateNightMinutes: integer("late_night_minutes"),
    workRuleId: uuid("work_rule_id").references(() => workRules.id, { onDelete: "restrict" }),
    workRuleName: text("work_rule_name"),
    overtimePolicyId: uuid("overtime_policy_id").references(() => overtimeRequestPolicies.id, {
      onDelete: "restrict",
    }),
    overtimeRequestIds: jsonb("overtime_request_ids").$type<string[]>().notNull().default([]),
    overtimeRequestKind: overtimeRequestKind("overtime_request_kind"),
    overtimeRequestedMinutes: integer("overtime_requested_minutes"),
    overtimeActualMinutes: integer("overtime_actual_minutes"),
    overtimeDifferenceMinutes: integer("overtime_difference_minutes"),
    overtimeReconciliationStatus: overtimeReconciliationStatus("overtime_reconciliation_status"),
    isCorrected: boolean("is_corrected").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "attendance_month_snapshots_leave_units_valid",
      sql`${table.leaveUnits} IS NULL OR ${table.leaveUnits} IN (0, 1, 2)`,
    ),
    check(
      "attendance_month_snapshots_leave_minutes_nonnegative",
      sql`${table.leaveScheduledMinutes} IS NULL OR ${table.leaveScheduledMinutes} >= 0`,
    ),
    check(
      "attendance_month_snapshots_late_night_nonnegative",
      sql`${table.lateNightMinutes} IS NULL OR ${table.lateNightMinutes} >= 0`,
    ),
    check(
      "attendance_month_snapshots_overtime_requested_nonnegative",
      sql`${table.overtimeRequestedMinutes} IS NULL OR ${table.overtimeRequestedMinutes} >= 0`,
    ),
    check(
      "attendance_month_snapshots_overtime_actual_nonnegative",
      sql`${table.overtimeActualMinutes} IS NULL OR ${table.overtimeActualMinutes} >= 0`,
    ),
    uniqueIndex("attendance_month_snapshots_revision_employee_date_unique").on(
      table.revisionId,
      table.employeeId,
      table.workDate,
    ),
    index("attendance_month_snapshots_org_date_index").on(table.organizationId, table.workDate),
    index("attendance_month_snapshots_revision_employee_index").on(
      table.revisionId,
      table.employeeId,
    ),
  ],
);

export const payrollExportRuns = pgTable(
  "payroll_export_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    periodId: uuid("period_id")
      .notNull()
      .references(() => attendanceMonthPeriods.id, { onDelete: "restrict" }),
    attendanceRevisionId: uuid("attendance_revision_id")
      .notNull()
      .references(() => attendanceMonthRevisions.id, { onDelete: "restrict" }),
    profileVersionId: uuid("profile_version_id")
      .notNull()
      .references(() => payrollExportProfileVersions.id, { onDelete: "restrict" }),
    kind: payrollExportRunKind("kind").notNull().default("generated"),
    sourceRunId: uuid("source_run_id").references((): AnyPgColumn => payrollExportRuns.id, {
      onDelete: "restrict",
    }),
    targetMonth: text("target_month").notNull(),
    attendanceRevision: integer("attendance_revision").notNull(),
    manifest: jsonb("manifest").$type<PayrollExportRunManifest>().notNull(),
    validationSummary: jsonb("validation_summary").$type<PayrollValidationSummary>().notNull(),
    generatorVersion: integer("generator_version").notNull(),
    rowCount: integer("row_count").notNull(),
    columnCount: integer("column_count").notNull(),
    byteCount: integer("byte_count").notNull(),
    sha256: text("sha256").notNull(),
    generatedByUserId: uuid("generated_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("payroll_export_runs_month_format", sql`${table.targetMonth} ~ '^[0-9]{4}-[0-9]{2}$'`),
    check("payroll_export_runs_attendance_revision_positive", sql`${table.attendanceRevision} > 0`),
    check("payroll_export_runs_generator_version_positive", sql`${table.generatorVersion} > 0`),
    check("payroll_export_runs_row_count_nonnegative", sql`${table.rowCount} >= 0`),
    check("payroll_export_runs_column_count_positive", sql`${table.columnCount} > 0`),
    check("payroll_export_runs_byte_count_positive", sql`${table.byteCount} > 0`),
    check("payroll_export_runs_sha256_format", sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check(
      "payroll_export_runs_manifest_size",
      sql`octet_length(${table.manifest}::text) <= 1048576`,
    ),
    check(
      "payroll_export_runs_regenerated_source",
      sql`(${table.kind} = 'generated' AND ${table.sourceRunId} IS NULL) OR (${table.kind} = 'regenerated' AND ${table.sourceRunId} IS NOT NULL)`,
    ),
    index("payroll_export_runs_org_month_generated_idx").on(
      table.organizationId,
      table.targetMonth,
      table.generatedAt,
    ),
    index("payroll_export_runs_revision_generated_idx").on(
      table.attendanceRevisionId,
      table.generatedAt,
    ),
    index("payroll_export_runs_profile_version_idx").on(table.profileVersionId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: auditAction("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_logs_organization_time_index").on(table.organizationId, table.occurredAt),
    index("audit_logs_entity_index").on(table.entityType, table.entityId),
  ],
);
