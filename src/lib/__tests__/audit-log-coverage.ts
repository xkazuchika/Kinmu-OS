import { expect } from "vitest";

import { auditLogDescriptionGaps } from "@/lib/audit-log-view";
import type { AppDatabase } from "@/lib/db/client";
import { auditLogs } from "@/lib/db/schema";

/**
 * Asserts that every audit record the test produced has a Japanese operation
 * name, a known target type and a display definition for each recorded key,
 * so adding an operation or key without updating `audit-log-view` fails a test.
 */
export async function expectAuditLogsFullyDescribed(db: Pick<AppDatabase, "select">) {
  const logs = await db.select().from(auditLogs);
  const gaps = logs.flatMap((log) =>
    auditLogDescriptionGaps({ ...log, occurredAt: log.occurredAt.toISOString() }),
  );
  expect([...new Set(gaps)]).toEqual([]);
  return logs.length;
}
