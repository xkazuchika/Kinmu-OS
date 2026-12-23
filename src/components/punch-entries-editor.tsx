"use client";

import { Button, Field, SelectField } from "@/components/ui";
import { dateTimeInputValue } from "@/lib/date-format";
import { punchTypeLabels } from "@/lib/display-labels";

export type EditablePunchType = keyof typeof punchTypeLabels;
export type EditableEntry = {
  occurredAt: string;
  originalEventId: string | null;
  originalOccurredAt?: string;
  type: EditablePunchType;
};

export const overnightPunchHint =
  "日をまたぐ勤務は、翌日の日付で時刻を入力します。最初の打刻から24時間以内まで入力できます。";

/** Recorded punches as rows to edit; a row left as it is keeps its punch. */
export function editableEntries(
  events: ReadonlyArray<{ id: string; occurredAt: string; type: EditablePunchType }>,
  timezone: string,
): EditableEntry[] {
  return events.map((event) => ({
    occurredAt: dateTimeInputValue(event.occurredAt, timezone),
    originalEventId: event.id,
    originalOccurredAt: event.occurredAt,
    type: event.type,
  }));
}

export function PunchEntriesEditor({
  entries,
  errors,
  onChange,
  workDate,
}: {
  entries: readonly EditableEntry[];
  errors: Readonly<Record<number, string>>;
  /** `removed` tells that the rows moved, so errors kept by row no longer apply. */
  onChange: (entries: EditableEntry[], removed?: boolean) => void;
  workDate: string;
}) {
  const update = (index: number, patch: Partial<EditableEntry>) =>
    onChange(
      entries.map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    );
  return (
    <>
      <p className="correction-note">{overnightPunchHint}</p>
      <ol className="correction-entry-list">
        {entries.map((entry, index) => (
          <li key={entry.originalEventId ?? `new-${index}`}>
            <SelectField
              id={`correction-type-${index}`}
              label={`${index + 1}件目の種別`}
              onChange={(event) => update(index, { type: event.target.value as EditablePunchType })}
              value={entry.type}
            >
              {Object.entries(punchTypeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
            <Field
              error={errors[index]}
              fieldSize="long"
              id={`correction-time-${index}`}
              label={`${index + 1}件目の時刻`}
              onChange={(event) => update(index, { occurredAt: event.target.value })}
              type="datetime-local"
              value={entry.occurredAt}
            />
            <Button
              aria-label={`${index + 1}件目を削除`}
              onClick={() =>
                onChange(
                  entries.filter((_, entryIndex) => entryIndex !== index),
                  true,
                )
              }
              type="button"
              variant="danger"
            >
              削除
            </Button>
          </li>
        ))}
      </ol>
      <Button
        onClick={() =>
          onChange([
            ...entries,
            { occurredAt: `${workDate}T12:00`, originalEventId: null, type: "break_start" },
          ])
        }
        type="button"
        variant="secondary"
      >
        打刻を追加
      </Button>
    </>
  );
}
