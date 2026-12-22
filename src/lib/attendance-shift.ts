import type { TimeCardEvent } from "@/components/time-card";
import type { PunchType } from "@/lib/attendance";

type DayState = {
  actions: PunchType[];
  events?: TimeCardEvent[];
  stateLabel: string;
};
export type AttendanceState = DayState & {
  /** An earlier day that was started and not finished, until today's shift begins. */
  previous?: DayState & { overnight: boolean; workDate: string };
  /** Today; empty when it could not be read. */
  workDate?: string;
};

/** The shift the employee is in: a night shift that is still running comes before today's. */
export function currentShift(attendance: AttendanceState) {
  const { previous } = attendance;
  return previous?.overnight && previous.actions.length > 0 ? previous : attendance;
}
