import { formatWorkDate } from "@/lib/date-format";
import { employeeStatusLabels } from "@/lib/display-labels";

type EmployeeStatusView = Readonly<{
  leftOn: string | null;
  status: keyof typeof employeeStatusLabels;
}>;

/** A termination can be registered ahead of time; until its date has passed, nobody has left. */
export function hasLeft(employee: EmployeeStatusView, today: string): boolean {
  return employee.status === "terminated" && (!employee.leftOn || employee.leftOn < today);
}

export function employeeStatusText(employee: EmployeeStatusView, today: string): string {
  return employee.status === "terminated" && employee.leftOn && !hasLeft(employee, today)
    ? `退職予定（${formatWorkDate(employee.leftOn)}）`
    : employeeStatusLabels[employee.status];
}
