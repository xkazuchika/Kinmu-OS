import { eq, type SQL } from "drizzle-orm";
import { expect } from "vitest";

import { approvalSnapshotView } from "@/lib/approval-snapshot-view";
import type { AppDatabase } from "@/lib/db/client";
import { approvalCaseRevisions, approvalCases } from "@/lib/db/schema";

/**
 * Asserts that every key a domain stores in its approval snapshots has a
 * display definition (or is deliberately hidden), so adding a snapshot key
 * without updating `approval-snapshot-view` fails a test.
 */
export async function expectSnapshotsFullyDescribed(
  db: Pick<AppDatabase, "select">,
  caseCondition: SQL | undefined,
) {
  const revisions = await db
    .select({ requestType: approvalCases.requestType, snapshot: approvalCaseRevisions.snapshot })
    .from(approvalCaseRevisions)
    .innerJoin(approvalCases, eq(approvalCases.id, approvalCaseRevisions.approvalCaseId))
    .where(caseCondition);

  expect(revisions.length).toBeGreaterThan(0);
  for (const revision of revisions) {
    const view = approvalSnapshotView(revision.snapshot, "Asia/Tokyo", revision.requestType);
    expect(view.extra.map((item) => item.label)).toEqual([]);
    expect(view.rows.length).toBeGreaterThan(0);
  }
}
