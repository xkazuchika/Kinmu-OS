/** Search conditions of the audit log screen, kept as the strings the API accepts. */
export type AuditSearchFilters = Readonly<{
  action: string;
  actorUserId: string;
  approvalOnly: string;
  approvalRequestType: string;
  assignedApproverUserId: string;
  attendanceRevision: string;
  caseVersion: string;
  departmentId: string;
  employeeId: string;
  entityId: string;
  from: string;
  originalApproverUserId: string;
  overtimeRequestKind: string;
  payrollOnly: string;
  profileId: string;
  runId: string;
  submittedOnBehalf: string;
  targetMonth: string;
  to: string;
  transitionStatus: string;
  validationResult: string;
}>;

export type AuditFilterKey = keyof AuditSearchFilters;

export const emptyAuditSearchFilters: AuditSearchFilters = {
  action: "",
  actorUserId: "",
  approvalOnly: "",
  approvalRequestType: "",
  assignedApproverUserId: "",
  attendanceRevision: "",
  caseVersion: "",
  departmentId: "",
  employeeId: "",
  entityId: "",
  from: "",
  originalApproverUserId: "",
  overtimeRequestKind: "",
  payrollOnly: "",
  profileId: "",
  runId: "",
  submittedOnBehalf: "",
  targetMonth: "",
  to: "",
  transitionStatus: "",
  validationResult: "",
};

export type AuditFilterSection = "approval" | "basic" | "identifiers" | "overtime" | "payroll";

/** Which conditions each part of the form holds; every key belongs to exactly one. */
export const auditFilterSections: Readonly<Record<AuditFilterSection, readonly AuditFilterKey[]>> =
  {
    approval: [
      "approvalRequestType",
      "departmentId",
      "submittedOnBehalf",
      "originalApproverUserId",
      "assignedApproverUserId",
      "caseVersion",
      "transitionStatus",
      "approvalOnly",
    ],
    basic: ["from", "to", "action", "actorUserId", "employeeId", "targetMonth"],
    identifiers: ["entityId", "runId"],
    overtime: ["overtimeRequestKind"],
    payroll: ["profileId", "attendanceRevision", "validationResult", "payrollOnly"],
  };

export const auditFilterSectionLabels: Readonly<
  Record<Exclude<AuditFilterSection, "basic">, string>
> = {
  approval: "承認運用の条件",
  identifiers: "IDで探す",
  overtime: "残業・休日出勤の条件",
  payroll: "給与連携の条件",
};

/** True when any condition of the section has a value, so the section must stay open. */
export function auditFilterSectionActive(
  filters: AuditSearchFilters,
  section: AuditFilterSection,
): boolean {
  return auditFilterSections[section].some((key) => filters[key].trim() !== "");
}

/** Query parameters for `GET /api/audit`, without empty conditions. */
export function auditSearchParams(filters: AuditSearchFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of Object.keys(emptyAuditSearchFilters) as AuditFilterKey[]) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  return params;
}

export type AuditUserOption = Readonly<{ id: string; name: string; status: string }>;
export type AuditEmployeeOption = Readonly<{
  employeeNumber: string;
  id: string;
  name: string;
  status: string;
}>;
export type AuditDepartmentOption = Readonly<{ active: boolean; id: string; name: string }>;
export type AuditProfileOption = Readonly<{ id: string; name: string; status: string }>;

export function auditUserOptionLabel(user: AuditUserOption): string {
  return user.status === "disabled" ? `${user.name}（無効）` : user.name;
}

export function auditEmployeeOptionLabel(employee: AuditEmployeeOption): string {
  const suffix =
    employee.status === "terminated"
      ? "（退職）"
      : employee.status === "on_leave"
        ? "（休職）"
        : employee.status === "scheduled"
          ? "（入社予定）"
          : "";
  return `${employee.employeeNumber} ${employee.name}${suffix}`;
}

export function auditDepartmentOptionLabel(department: AuditDepartmentOption): string {
  return department.active ? department.name : `${department.name}（無効）`;
}

export function auditProfileOptionLabel(profile: AuditProfileOption): string {
  return profile.status === "archived" ? `${profile.name}（アーカイブ済み）` : profile.name;
}
