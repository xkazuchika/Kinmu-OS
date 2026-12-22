import { dateTimeInputValue } from "@/lib/date-format";
import { localDateTimeToInstant, TimeValidationError } from "@/lib/time";

type PunchTimeEntry = { occurredAt: string; originalOccurredAt?: string };

/**
 * Turns `datetime-local` punch times into instants of the organization's wall
 * clock. A time the user left as it was keeps its recorded instant, seconds
 * included. Returns an error per entry instead when any time cannot be read.
 */
export function punchEntriesToInstants<Entry extends PunchTimeEntry>(
  entries: readonly Entry[],
  timezone: string,
):
  | { entries: Entry[]; errors?: undefined }
  | { entries?: undefined; errors: Record<number, string> } {
  const errors: Record<number, string> = {};
  const converted = entries.map((entry, index) => {
    if (
      entry.originalOccurredAt &&
      entry.occurredAt === dateTimeInputValue(entry.originalOccurredAt, timezone)
    ) {
      return { ...entry, occurredAt: entry.originalOccurredAt };
    }
    try {
      return {
        ...entry,
        occurredAt: localDateTimeToInstant(entry.occurredAt, timezone, "時刻").toISOString(),
      };
    } catch (error) {
      if (!(error instanceof TimeValidationError)) throw error;
      errors[index] = error.message;
      return entry;
    }
  });
  return Object.keys(errors).length ? { errors } : { entries: converted };
}
