import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { approvalCaseStatuses } from "@/lib/approval-types";
import { recordAudit } from "@/lib/audit";
import {
  appendApprovalRevisionAndResubmit,
  approvalCaseSelfAccessForDomainRequest,
  assertDomainApprovalReviewAccess,
  createApprovalCase,
  lockApprovalCaseForDomain,
  syncApprovalCaseStatus,
} from "@/lib/approval-cases";
import {
  createAttendanceDay,
  effectiveAttendanceEvents,
  MAX_SHIFT_MS,
  recomputeAttendanceDay,
  validateAttendanceEventSequence,
  type AttendanceEventRecord,
  type PunchType,
} from "@/lib/attendance";
import {
  AuthorizationError,
  requireEmployeeScope,
  requirePermission,
  type SessionActor,
} from "@/lib/authorization";
import type { AppDatabase } from "@/lib/db/client";
import {
  attendanceCorrectionEntries,
  attendanceCorrectionRequests,
  attendanceDays,
  attendanceEvents,
  employees,
  organizations,
  users,
} from "@/lib/db/schema";
import { assertEmployedOn } from "@/lib/employees";
import { formatTime, formatWorkDate } from "@/lib/date-format";
import { punchTypeLabels } from "@/lib/display-labels";
import { addDays, workDateFor, type WorkDate } from "@/lib/time";
import { assertAttendanceMonthOpen, lockAttendanceMonth } from "@/lib/attendance-closing";

type CorrectionStatus = (typeof attendanceCorrectionRequests.$inferSelect)["status"];

export type CorrectionEntryInput = Readonly<{
  occurredAt: Date | string;
  originalEventId?: null | string;
  type: string;
}>;

export class AttendanceCorrectionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttendanceCorrectionValidationError";
  }
}

export class AttendanceCorrectionConflictError extends Error {
  constructor(message = "勤怠が更新されています。最新の記録を確認して再申請してください。") {
    super(message);
    this.name = "AttendanceCorrectionConflictError";
  }
}

function validateWorkDate(value: string): WorkDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AttendanceCorrectionValidationError("勤務日が正しくありません。");
  }
  return value as WorkDate;
}

/** The punches of one shift: it begins on the work date and may end on the next day. */
function parseRequestedEntries(
  values: ReadonlyArray<CorrectionEntryInput>,
  workDate: WorkDate,
  timezone: string,
) {
  const entries = values.map((value) => {
    const occurredAt =
      value.occurredAt instanceof Date ? value.occurredAt : new Date(value.occurredAt);
    if (Number.isNaN(occurredAt.getTime())) {
      throw new AttendanceCorrectionValidationError("打刻時刻が正しくありません。");
    }
    if (!(["clock_in", "clock_out", "break_start", "break_end"] as string[]).includes(value.type)) {
      throw new AttendanceCorrectionValidationError("打刻種別が正しくありません。");
    }
    return {
      occurredAt,
      originalEventId: value.originalEventId || null,
      type: value.type as PunchType,
    };
  });

  try {
    validateAttendanceEventSequence(entries);
  } catch (error) {
    throw new AttendanceCorrectionValidationError(
      error instanceof Error ? error.message : "打刻の順序が正しくありません。",
    );
  }
  const [first] = entries;
  if (first && workDateFor(first.occurredAt, timezone) !== workDate) {
    throw new AttendanceCorrectionValidationError(
      `最初の打刻は対象勤務日（${formatWorkDate(workDate)}）の時刻で入力してください。`,
    );
  }
  if (first && entries.at(-1)!.occurredAt.getTime() - first.occurredAt.getTime() > MAX_SHIFT_MS) {
    throw new AttendanceCorrectionValidationError(
      "打刻時刻は最初の打刻から24時間以内で入力してください。",
    );
  }
  const referenced = entries.flatMap((entry) =>
    entry.originalEventId ? [entry.originalEventId] : [],
  );
  if (new Set(referenced).size !== referenced.length) {
    throw new AttendanceCorrectionValidationError("同じ元打刻を複数回指定できません。");
  }
  return entries;
}

/**
 * What the requested punches overlap on the day before or after, if anything. A shift lasts 24 hours
 * at most, so no other day can reach it.
 */
async function overlappingShift(
  db: Pick<AppDatabase, "select">,
  input: Readonly<{
    employeeId: string;
    entries: ReadonlyArray<{ occurredAt: Date }>;
    timezone: string;
    workDate: WorkDate;
  }>,
) {
  const first = input.entries[0]?.occurredAt;
  const last = input.entries.at(-1)?.occurredAt;
  if (!first || !last) return undefined;
  const previousDate = addDays(input.workDate, -1);
  const nextDate = addDays(input.workDate, 1);
  const punches = await db
    .select({
      occurredAt: attendanceEvents.occurredAt,
      type: attendanceEvents.type,
      workDate: attendanceDays.workDate,
    })
    .from(attendanceEvents)
    .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
    .where(
      and(
        eq(attendanceDays.employeeId, input.employeeId),
        inArray(attendanceDays.workDate, [previousDate, nextDate]),
        isNull(attendanceEvents.supersededByCorrectionRequestId),
      ),
    )
    .orderBy(asc(attendanceEvents.occurredAt));
  const previous = punches.filter((punch) => punch.workDate === previousDate).at(-1);
  const next = punches.find((punch) => punch.workDate === nextDate);
  const overlap =
    previous && previous.occurredAt > first
      ? previous
      : next && next.occurredAt < last
        ? next
        : undefined;
  return overlap
    ? `${formatWorkDate(overlap.workDate)}の${punchTypeLabels[overlap.type]}（${formatTime(overlap.occurredAt, input.timezone, overlap.workDate)}）と勤務時間が重なっています。両日の打刻を確認してください。`
    : undefined;
}

/** A day that already has punches can be corrected even if it lies outside the employment. */
async function assertCorrectable(
  db: AppDatabase,
  employee: Parameters<typeof assertEmployedOn>[1],
  workDate: WorkDate,
) {
  const [punch] = await db
    .select({ id: attendanceEvents.id })
    .from(attendanceEvents)
    .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
    .where(
      and(
        eq(attendanceDays.employeeId, employee.id),
        eq(attendanceDays.workDate, workDate),
        isNull(attendanceEvents.supersededByCorrectionRequestId),
      ),
    )
    .limit(1);
  if (!punch) await assertEmployedOn(db, employee, workDate);
}

async function employeeContextForActor(db: AppDatabase, actor: SessionActor, workDate: WorkDate) {
  const [context] = await db
    .select({
      id: employees.id,
      joinedOn: employees.joinedOn,
      leftOn: employees.leftOn,
      status: employees.status,
      timezone: organizations.timezone,
    })
    .from(employees)
    .innerJoin(organizations, eq(organizations.id, employees.organizationId))
    .where(
      and(eq(employees.organizationId, actor.organizationId), eq(employees.userId, actor.userId)),
    )
    .limit(1);
  if (!context) throw new AuthorizationError("従業員情報が紐付いていません。");
  await assertCorrectable(db, context, workDate);
  return { employeeId: context.id, timezone: context.timezone };
}

async function employeeContextForTarget(
  db: AppDatabase,
  actor: SessionActor,
  employeeId: string,
  workDate: WorkDate,
) {
  requirePermission(actor, "approvals:manage");
  const [context] = await db
    .select({
      id: employees.id,
      joinedOn: employees.joinedOn,
      leftOn: employees.leftOn,
      status: employees.status,
      timezone: organizations.timezone,
    })
    .from(employees)
    .innerJoin(organizations, eq(organizations.id, employees.organizationId))
    .where(and(eq(employees.id, employeeId), eq(employees.organizationId, actor.organizationId)))
    .limit(1);
  if (!context) throw new AuthorizationError();
  await assertCorrectable(db, context, workDate);
  return { employeeId: context.id, timezone: context.timezone };
}

function eventSignature(events: ReadonlyArray<{ occurredAt: Date; type: PunchType }>) {
  return events.map((event) => `${event.type}:${event.occurredAt.toISOString()}`).join("|");
}

/** The punches in effect on a day, for the administrator who corrects it on someone's behalf. */
export async function listPunchesForProxyCorrection(
  db: AppDatabase,
  actor: SessionActor,
  input: Readonly<{ employeeId: string; workDate: string }>,
) {
  requirePermission(actor, "approvals:manage");
  const workDate = validateWorkDate(input.workDate);
  const [employee] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(eq(employees.id, input.employeeId), eq(employees.organizationId, actor.organizationId)),
    )
    .limit(1);
  if (!employee) throw new AuthorizationError();
  return db
    .select({
      id: attendanceEvents.id,
      occurredAt: attendanceEvents.occurredAt,
      type: attendanceEvents.type,
    })
    .from(attendanceEvents)
    .innerJoin(attendanceDays, eq(attendanceDays.id, attendanceEvents.attendanceDayId))
    .where(
      and(
        eq(attendanceDays.employeeId, employee.id),
        eq(attendanceDays.workDate, workDate),
        isNull(attendanceEvents.supersededByCorrectionRequestId),
      ),
    )
    .orderBy(asc(attendanceEvents.occurredAt));
}

export async function createAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  input: Readonly<{
    entries: ReadonlyArray<CorrectionEntryInput>;
    employeeId?: string;
    proxyReason?: string;
    reason: string;
    workDate: string;
  }>,
) {
  if (input.employeeId) {
    requirePermission(actor, "approvals:manage");
  } else {
    requirePermission(actor, "self:write");
  }
  const workDate = validateWorkDate(input.workDate);
  const reason = input.reason.trim();
  if (!reason || reason.length > 1000) {
    throw new AttendanceCorrectionValidationError("修正理由を1,000文字以内で入力してください。");
  }
  const context = input.employeeId
    ? await employeeContextForTarget(db, actor, input.employeeId, workDate)
    : await employeeContextForActor(db, actor, workDate);
  const requestedEntries = parseRequestedEntries(input.entries, workDate, context.timezone);

  return db.transaction(async (transaction) => {
    await lockAttendanceMonth(transaction, actor.organizationId, workDate.slice(0, 7));
    await assertAttendanceMonthOpen(transaction, actor.organizationId, workDate);
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${context.employeeId}:${workDate}`}))`,
    );
    const [pending] = await transaction
      .select({ id: attendanceCorrectionRequests.id })
      .from(attendanceCorrectionRequests)
      .where(
        and(
          eq(attendanceCorrectionRequests.employeeId, context.employeeId),
          eq(attendanceCorrectionRequests.workDate, workDate),
          eq(attendanceCorrectionRequests.status, "pending"),
        ),
      )
      .limit(1);
    if (pending) {
      throw new AttendanceCorrectionConflictError("この勤務日には審査待ちの申請があります。");
    }
    const [day] = await transaction
      .select()
      .from(attendanceDays)
      .where(
        and(
          eq(attendanceDays.employeeId, context.employeeId),
          eq(attendanceDays.workDate, workDate),
        ),
      )
      .limit(1);
    const originalEvents = day ? await effectiveAttendanceEvents(transaction, day.id) : [];
    const originalIds = new Set(originalEvents.map((event) => event.id));
    if (
      requestedEntries.some(
        (entry) => entry.originalEventId && !originalIds.has(entry.originalEventId),
      )
    ) {
      throw new AttendanceCorrectionConflictError();
    }
    if (eventSignature(originalEvents) === eventSignature(requestedEntries)) {
      throw new AttendanceCorrectionValidationError("元の打刻から変更された内容がありません。");
    }
    const overlap = await overlappingShift(transaction, {
      employeeId: context.employeeId,
      entries: requestedEntries,
      timezone: context.timezone,
      workDate,
    });
    if (overlap) throw new AttendanceCorrectionValidationError(overlap);

    const [request] = await transaction
      .insert(attendanceCorrectionRequests)
      .values({
        attendanceDayId: day?.id,
        baseRevision: day?.revision ?? 0,
        employeeId: context.employeeId,
        organizationId: actor.organizationId,
        reason,
        requestedByUserId: actor.userId,
        workDate,
      })
      .returning();
    if (originalEvents.length) {
      await transaction.insert(attendanceCorrectionEntries).values(
        originalEvents.map((event, position) => ({
          kind: "original" as const,
          occurredAt: event.occurredAt,
          originalEventId: event.id,
          position,
          requestId: request.id,
          type: event.type,
        })),
      );
    }
    if (requestedEntries.length) {
      await transaction.insert(attendanceCorrectionEntries).values(
        requestedEntries.map((entry, position) => ({
          kind: "requested" as const,
          occurredAt: entry.occurredAt,
          originalEventId: entry.originalEventId,
          position,
          requestId: request.id,
          type: entry.type,
        })),
      );
    }
    await createApprovalCase(transaction, {
      employeeId: context.employeeId,
      organizationId: actor.organizationId,
      reference: {
        attendanceCorrectionRequestId: request.id,
        requestType: "attendance_correction",
      },
      snapshot: {
        attendanceDayId: request.attendanceDayId,
        baseRevision: request.baseRevision,
        employeeId: request.employeeId,
        entries: [
          ...originalEvents.map((event, position) => ({
            kind: "original" as const,
            occurredAt: event.occurredAt.toISOString(),
            originalEventId: event.id,
            position,
            type: event.type,
          })),
          ...requestedEntries.map((entry, position) => ({
            kind: "requested" as const,
            occurredAt: entry.occurredAt.toISOString(),
            originalEventId: entry.originalEventId,
            position,
            type: entry.type,
          })),
        ],
        reason: request.reason,
        requestId: request.id,
        requestType: "attendance_correction",
        workDate: request.workDate,
      },
      proxyReason: input.employeeId ? input.proxyReason : null,
      submittedByUserId: actor.userId,
      submittedOnBehalf: Boolean(input.employeeId),
      targetDate: workDate,
    });
    const detail = await correctionDetail(transaction, request.id, actor.organizationId);
    const changes = correctionDiff(detail.entries).map(auditChange);
    await recordAudit(transaction, {
      action: "attendance_correction_requested",
      actorUserId: actor.userId,
      entityId: request.id,
      entityType: "attendance_correction",
      metadata: { changes, employeeId: context.employeeId, reason, workDate },
      organizationId: actor.organizationId,
    });
    return detail;
  });
}

export async function resubmitAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  requestId: string,
  input: Readonly<{
    entries: ReadonlyArray<CorrectionEntryInput>;
    expectedCaseVersion: number;
    reason: string;
    workDate: string;
  }>,
) {
  requirePermission(actor, "self:write");
  const workDate = validateWorkDate(input.workDate);
  const reason = input.reason.trim();
  if (!reason || reason.length > 1000) {
    throw new AttendanceCorrectionValidationError("修正理由を1,000文字以内で入力してください。");
  }
  const selfAccess = await approvalCaseSelfAccessForDomainRequest(db, actor, {
    attendanceCorrectionRequestId: requestId,
  });
  const approvalCaseId = selfAccess.approvalCase.id;
  const context =
    selfAccess.targetEmployeeUserId === actor.userId
      ? await employeeContextForActor(db, actor, workDate)
      : await employeeContextForTarget(
          db,
          actor,
          selfAccess.approvalCase.targetEmployeeId,
          workDate,
        );
  const requestedEntries = parseRequestedEntries(input.entries, workDate, context.timezone);

  return db.transaction(async (transaction) => {
    await lockApprovalCaseForDomain(transaction, actor.organizationId, {
      attendanceCorrectionRequestId: requestId,
    });
    await lockAttendanceMonth(transaction, actor.organizationId, workDate.slice(0, 7));
    await assertAttendanceMonthOpen(transaction, actor.organizationId, workDate);
    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${context.employeeId}:${workDate}`}))`,
    );
    const [request] = await transaction
      .select()
      .from(attendanceCorrectionRequests)
      .where(
        and(
          eq(attendanceCorrectionRequests.id, requestId),
          eq(attendanceCorrectionRequests.organizationId, actor.organizationId),
          eq(attendanceCorrectionRequests.employeeId, context.employeeId),
          eq(attendanceCorrectionRequests.status, "returned"),
        ),
      )
      .limit(1);
    if (!request) throw new AttendanceCorrectionConflictError();
    const [day] = await transaction
      .select()
      .from(attendanceDays)
      .where(
        and(
          eq(attendanceDays.employeeId, context.employeeId),
          eq(attendanceDays.workDate, workDate),
        ),
      )
      .limit(1);
    const originalEvents = day ? await effectiveAttendanceEvents(transaction, day.id) : [];
    const originalIds = new Set(originalEvents.map((event) => event.id));
    if (
      requestedEntries.some(
        (entry) => entry.originalEventId && !originalIds.has(entry.originalEventId),
      )
    ) {
      throw new AttendanceCorrectionConflictError();
    }
    if (eventSignature(originalEvents) === eventSignature(requestedEntries)) {
      throw new AttendanceCorrectionValidationError("元の打刻から変更された内容がありません。");
    }
    const overlap = await overlappingShift(transaction, {
      employeeId: context.employeeId,
      entries: requestedEntries,
      timezone: context.timezone,
      workDate,
    });
    if (overlap) throw new AttendanceCorrectionValidationError(overlap);

    await transaction
      .delete(attendanceCorrectionEntries)
      .where(eq(attendanceCorrectionEntries.requestId, requestId));
    if (originalEvents.length) {
      await transaction.insert(attendanceCorrectionEntries).values(
        originalEvents.map((event, position) => ({
          kind: "original" as const,
          occurredAt: event.occurredAt,
          originalEventId: event.id,
          position,
          requestId,
          type: event.type,
        })),
      );
    }
    if (requestedEntries.length) {
      await transaction.insert(attendanceCorrectionEntries).values(
        requestedEntries.map((entry, position) => ({
          kind: "requested" as const,
          occurredAt: entry.occurredAt,
          originalEventId: entry.originalEventId,
          position,
          requestId,
          type: entry.type,
        })),
      );
    }
    const [updatedRequest] = await transaction
      .update(attendanceCorrectionRequests)
      .set({
        attendanceDayId: day?.id ?? null,
        baseRevision: day?.revision ?? 0,
        reason,
        reviewComment: null,
        reviewedAt: null,
        reviewerUserId: null,
        status: "pending",
        updatedAt: new Date(),
        workDate,
      })
      .where(
        and(
          eq(attendanceCorrectionRequests.id, requestId),
          eq(attendanceCorrectionRequests.status, "returned"),
        ),
      )
      .returning();
    if (!updatedRequest) throw new AttendanceCorrectionConflictError();
    const approvalCase = await appendApprovalRevisionAndResubmit(transaction, actor, {
      approvalCaseId,
      expectedVersion: input.expectedCaseVersion,
      snapshot: {
        attendanceDayId: updatedRequest.attendanceDayId,
        baseRevision: updatedRequest.baseRevision,
        employeeId: updatedRequest.employeeId,
        entries: [
          ...originalEvents.map((event, position) => ({
            kind: "original" as const,
            occurredAt: event.occurredAt.toISOString(),
            originalEventId: event.id,
            position,
            type: event.type,
          })),
          ...requestedEntries.map((entry, position) => ({
            kind: "requested" as const,
            occurredAt: entry.occurredAt.toISOString(),
            originalEventId: entry.originalEventId,
            position,
            type: entry.type,
          })),
        ],
        reason: updatedRequest.reason,
        requestId: updatedRequest.id,
        requestType: "attendance_correction",
        workDate: updatedRequest.workDate,
      },
    });
    return { approvalCase, request: updatedRequest };
  });
}

export async function listOwnAttendanceCorrections(db: AppDatabase, actor: SessionActor) {
  requirePermission(actor, "self:read");
  const [employee] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(eq(employees.organizationId, actor.organizationId), eq(employees.userId, actor.userId)),
    )
    .limit(1);
  if (!employee) return [];
  return db
    .select({
      createdAt: attendanceCorrectionRequests.createdAt,
      id: attendanceCorrectionRequests.id,
      reason: attendanceCorrectionRequests.reason,
      reviewComment: attendanceCorrectionRequests.reviewComment,
      status: attendanceCorrectionRequests.status,
      workDate: attendanceCorrectionRequests.workDate,
    })
    .from(attendanceCorrectionRequests)
    .where(
      and(
        eq(attendanceCorrectionRequests.organizationId, actor.organizationId),
        eq(attendanceCorrectionRequests.employeeId, employee.id),
      ),
    )
    .orderBy(desc(attendanceCorrectionRequests.createdAt));
}

export async function cancelAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  requestId: string,
) {
  requirePermission(actor, "self:write");
  const selfAccess = await approvalCaseSelfAccessForDomainRequest(db, actor, {
    attendanceCorrectionRequestId: requestId,
  });
  return db.transaction(async (transaction) => {
    await lockApprovalCaseForDomain(transaction, actor.organizationId, {
      attendanceCorrectionRequestId: requestId,
    });
    const [request] = await transaction
      .select({
        employeeId: attendanceCorrectionRequests.employeeId,
        id: attendanceCorrectionRequests.id,
        status: attendanceCorrectionRequests.status,
        workDate: attendanceCorrectionRequests.workDate,
      })
      .from(attendanceCorrectionRequests)
      .where(
        and(
          eq(attendanceCorrectionRequests.id, requestId),
          eq(attendanceCorrectionRequests.organizationId, actor.organizationId),
          eq(attendanceCorrectionRequests.employeeId, selfAccess.approvalCase.targetEmployeeId),
        ),
      )
      .limit(1);
    if (!request) throw new AuthorizationError();
    await lockAttendanceMonth(transaction, actor.organizationId, request.workDate.slice(0, 7));
    await assertAttendanceMonthOpen(transaction, actor.organizationId, request.workDate);
    if (request.status !== "pending" && request.status !== "returned") {
      throw new AttendanceCorrectionConflictError("審査済みの申請は取り消せません。");
    }
    const [cancelled] = await transaction
      .update(attendanceCorrectionRequests)
      .set({ cancelledAt: new Date(), status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(attendanceCorrectionRequests.id, requestId),
          or(
            eq(attendanceCorrectionRequests.status, "pending"),
            eq(attendanceCorrectionRequests.status, "returned"),
          ),
        ),
      )
      .returning();
    if (!cancelled) throw new AttendanceCorrectionConflictError();
    await syncApprovalCaseStatus(transaction, {
      actorUserId: actor.userId,
      expectedStatus: request.status,
      organizationId: actor.organizationId,
      reference: { attendanceCorrectionRequestId: request.id },
      status: "cancelled",
    });
    const detail = await correctionDetail(transaction, request.id, actor.organizationId);
    await recordAudit(transaction, {
      action: "attendance_correction_cancelled",
      actorUserId: actor.userId,
      entityId: request.id,
      entityType: "attendance_correction",
      metadata: {
        changes: correctionDiff(detail.entries).map(auditChange),
        employeeId: request.employeeId,
        workDate: request.workDate,
      },
      organizationId: actor.organizationId,
    });
    return cancelled;
  });
}

export async function listManagedAttendanceCorrections(
  db: AppDatabase,
  actor: SessionActor,
  filters: Readonly<{
    employeeId?: string;
    from?: string;
    status?: string;
    to?: string;
  }> = {},
) {
  requirePermission(actor, "attendance:manage");
  const conditions = [eq(attendanceCorrectionRequests.organizationId, actor.organizationId)];
  if (filters.employeeId)
    conditions.push(eq(attendanceCorrectionRequests.employeeId, filters.employeeId));
  if (filters.from) conditions.push(gte(attendanceCorrectionRequests.workDate, filters.from));
  if (filters.to) conditions.push(lt(attendanceCorrectionRequests.workDate, filters.to));
  if (filters.status) {
    if (!(approvalCaseStatuses as readonly string[]).includes(filters.status)) {
      throw new AttendanceCorrectionValidationError("申請状態が正しくありません。");
    }
    conditions.push(eq(attendanceCorrectionRequests.status, filters.status as CorrectionStatus));
  }
  return db
    .select({
      createdAt: attendanceCorrectionRequests.createdAt,
      displayName: employees.displayName,
      employeeId: attendanceCorrectionRequests.employeeId,
      id: attendanceCorrectionRequests.id,
      reason: attendanceCorrectionRequests.reason,
      status: attendanceCorrectionRequests.status,
      workDate: attendanceCorrectionRequests.workDate,
    })
    .from(attendanceCorrectionRequests)
    .innerJoin(employees, eq(employees.id, attendanceCorrectionRequests.employeeId))
    .where(and(...conditions))
    .orderBy(desc(attendanceCorrectionRequests.createdAt));
}

export async function correctionDetail(
  db: Pick<AppDatabase, "select">,
  requestId: string,
  organizationId: string,
) {
  const [request] = await db
    .select()
    .from(attendanceCorrectionRequests)
    .where(
      and(
        eq(attendanceCorrectionRequests.id, requestId),
        eq(attendanceCorrectionRequests.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!request) throw new AuthorizationError();
  const [entries, employee, requester, reviewer] = await Promise.all([
    db
      .select()
      .from(attendanceCorrectionEntries)
      .where(eq(attendanceCorrectionEntries.requestId, request.id))
      .orderBy(asc(attendanceCorrectionEntries.kind), asc(attendanceCorrectionEntries.position)),
    db
      .select({ displayName: employees.displayName })
      .from(employees)
      .where(eq(employees.id, request.employeeId))
      .limit(1),
    db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, request.requestedByUserId))
      .limit(1),
    request.reviewerUserId
      ? db
          .select({ displayName: users.displayName })
          .from(users)
          .where(eq(users.id, request.reviewerUserId))
          .limit(1)
      : Promise.resolve([]),
  ]);
  return {
    employeeName: employee[0]?.displayName ?? "",
    entries,
    request,
    requesterName: requester[0]?.displayName ?? "",
    reviewerName: reviewer[0]?.displayName ?? null,
  };
}

export async function getOwnAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  requestId: string,
) {
  const detail = await correctionDetail(db, requestId, actor.organizationId);
  if (detail.request.requestedByUserId !== actor.userId) throw new AuthorizationError();
  await requireEmployeeScope(db, actor, detail.request.employeeId);
  return detail;
}

export async function getManagedAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  requestId: string,
) {
  requirePermission(actor, "attendance:manage");
  return correctionDetail(db, requestId, actor.organizationId);
}

export function correctionDiff(
  entries: ReadonlyArray<typeof attendanceCorrectionEntries.$inferSelect>,
) {
  const original = entries.filter((entry) => entry.kind === "original");
  const requested = entries.filter((entry) => entry.kind === "requested");
  const requestedByOriginal = new Map(
    requested.flatMap((entry) => (entry.originalEventId ? [[entry.originalEventId, entry]] : [])),
  );
  const changes: Array<{
    after?: { occurredAt: Date; type: PunchType };
    before?: { occurredAt: Date; type: PunchType };
    kind: "added" | "changed" | "deleted";
  }> = [];
  for (const entry of original) {
    const replacement = entry.originalEventId
      ? requestedByOriginal.get(entry.originalEventId)
      : undefined;
    if (!replacement) {
      changes.push({ before: entry, kind: "deleted" });
    } else if (
      replacement.type !== entry.type ||
      replacement.occurredAt.getTime() !== entry.occurredAt.getTime()
    ) {
      changes.push({ after: replacement, before: entry, kind: "changed" });
    }
  }
  for (const entry of requested) {
    if (!entry.originalEventId) changes.push({ after: entry, kind: "added" });
  }
  return changes;
}

function auditChange(change: ReturnType<typeof correctionDiff>[number]) {
  return {
    after: change.after
      ? { occurredAt: change.after.occurredAt.toISOString(), type: change.after.type }
      : undefined,
    before: change.before
      ? { occurredAt: change.before.occurredAt.toISOString(), type: change.before.type }
      : undefined,
    kind: change.kind,
  };
}

export async function reviewAttendanceCorrection(
  db: AppDatabase,
  actor: SessionActor,
  requestId: string,
  input: Readonly<{
    approvalCaseVersion?: number;
    comment?: string;
    decision: "approve" | "reject";
  }>,
) {
  await assertDomainApprovalReviewAccess(
    db,
    actor,
    { attendanceCorrectionRequestId: requestId },
    input.approvalCaseVersion,
  );
  const comment = input.comment?.trim() ?? "";
  if (input.decision === "reject" && !comment) {
    throw new AttendanceCorrectionValidationError("却下理由を入力してください。");
  }
  return db.transaction(async (transaction) => {
    await lockApprovalCaseForDomain(transaction, actor.organizationId, {
      attendanceCorrectionRequestId: requestId,
    });
    let detail = await correctionDetail(transaction, requestId, actor.organizationId);
    await lockAttendanceMonth(
      transaction,
      actor.organizationId,
      detail.request.workDate.slice(0, 7),
    );
    await assertAttendanceMonthOpen(transaction, actor.organizationId, detail.request.workDate);
    if (detail.request.requestedByUserId === actor.userId) {
      throw new AuthorizationError("自分の申請は審査できません。");
    }
    if (detail.request.status !== "pending") {
      throw new AttendanceCorrectionConflictError("この申請はすでに審査されています。");
    }
    if (input.decision === "reject") {
      const [rejected] = await transaction
        .update(attendanceCorrectionRequests)
        .set({
          reviewComment: comment,
          reviewedAt: new Date(),
          reviewerUserId: actor.userId,
          status: "rejected",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(attendanceCorrectionRequests.id, requestId),
            eq(attendanceCorrectionRequests.status, "pending"),
          ),
        )
        .returning();
      if (!rejected) throw new AttendanceCorrectionConflictError();
      await syncApprovalCaseStatus(transaction, {
        actorUserId: actor.userId,
        expectedStatus: "pending",
        expectedVersion: input.approvalCaseVersion,
        organizationId: actor.organizationId,
        reference: { attendanceCorrectionRequestId: requestId },
        reviewComment: comment,
        reviewerUserId: actor.userId,
        status: "rejected",
      });
      const changes = correctionDiff(detail.entries).map(auditChange);
      await recordAudit(transaction, {
        action: "attendance_correction_rejected",
        actorUserId: actor.userId,
        entityId: requestId,
        entityType: "attendance_correction",
        metadata: {
          changes,
          employeeId: detail.request.employeeId,
          reviewComment: comment,
          workDate: detail.request.workDate,
        },
        organizationId: actor.organizationId,
      });
      return correctionDetail(transaction, requestId, actor.organizationId);
    }

    await transaction.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${detail.request.employeeId}:${detail.request.workDate}`}))`,
    );
    detail = await correctionDetail(transaction, requestId, actor.organizationId);
    if (detail.request.status !== "pending") throw new AttendanceCorrectionConflictError();
    let [day] = await transaction
      .select()
      .from(attendanceDays)
      .where(
        and(
          eq(attendanceDays.employeeId, detail.request.employeeId),
          eq(attendanceDays.workDate, detail.request.workDate),
        ),
      )
      .limit(1);
    if ((day?.revision ?? 0) !== detail.request.baseRevision) {
      throw new AttendanceCorrectionConflictError();
    }
    const [organization] = await transaction
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, actor.organizationId))
      .limit(1);
    const requestedEntries = parseRequestedEntries(
      detail.entries
        .filter((entry) => entry.kind === "requested")
        .map((entry) => ({
          occurredAt: entry.occurredAt,
          originalEventId: entry.originalEventId,
          type: entry.type,
        })),
      detail.request.workDate as WorkDate,
      organization.timezone,
    );
    const overlap = await overlappingShift(transaction, {
      employeeId: detail.request.employeeId,
      entries: requestedEntries,
      timezone: organization.timezone,
      workDate: detail.request.workDate as WorkDate,
    });
    if (overlap) throw new AttendanceCorrectionConflictError(overlap);
    if (!day) {
      day = await createAttendanceDay(transaction, {
        employeeId: detail.request.employeeId,
        organizationId: actor.organizationId,
        workDate: detail.request.workDate as WorkDate,
      });
    }
    await transaction
      .update(attendanceEvents)
      .set({ supersededByCorrectionRequestId: requestId })
      .where(
        and(
          eq(attendanceEvents.attendanceDayId, day.id),
          sql`${attendanceEvents.supersededByCorrectionRequestId} is null`,
        ),
      );
    let appliedEvents: AttendanceEventRecord[] = [];
    if (requestedEntries.length) {
      appliedEvents = await transaction
        .insert(attendanceEvents)
        .values(
          requestedEntries.map((entry) => ({
            attendanceDayId: day.id,
            correctionRequestId: requestId,
            employeeId: detail.request.employeeId,
            occurredAt: entry.occurredAt,
            organizationId: actor.organizationId,
            recordedByUserId: actor.userId,
            source: "correction",
            type: entry.type,
          })),
        )
        .returning({
          correctionRequestId: attendanceEvents.correctionRequestId,
          id: attendanceEvents.id,
          occurredAt: attendanceEvents.occurredAt,
          source: attendanceEvents.source,
          type: attendanceEvents.type,
        });
    }
    await recomputeAttendanceDay(transaction, day, appliedEvents);
    await transaction
      .update(attendanceDays)
      .set({ revision: sql`${attendanceDays.revision} + 1`, updatedAt: new Date() })
      .where(eq(attendanceDays.id, day.id));
    const [approved] = await transaction
      .update(attendanceCorrectionRequests)
      .set({
        attendanceDayId: day.id,
        reviewComment: comment || null,
        reviewedAt: new Date(),
        reviewerUserId: actor.userId,
        status: "approved",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(attendanceCorrectionRequests.id, requestId),
          eq(attendanceCorrectionRequests.status, "pending"),
        ),
      )
      .returning();
    if (!approved) throw new AttendanceCorrectionConflictError();
    await syncApprovalCaseStatus(transaction, {
      actorUserId: actor.userId,
      expectedStatus: "pending",
      expectedVersion: input.approvalCaseVersion,
      organizationId: actor.organizationId,
      reference: { attendanceCorrectionRequestId: requestId },
      reviewComment: comment || null,
      reviewerUserId: actor.userId,
      status: "approved",
    });
    const changes = correctionDiff(detail.entries).map(auditChange);
    await recordAudit(transaction, {
      action: "attendance_correction_approved",
      actorUserId: actor.userId,
      entityId: requestId,
      entityType: "attendance_correction",
      metadata: {
        changes,
        employeeId: detail.request.employeeId,
        workDate: detail.request.workDate,
      },
      organizationId: actor.organizationId,
    });
    await recordAudit(transaction, {
      action: "attendance_correction_applied",
      actorUserId: actor.userId,
      entityId: requestId,
      entityType: "attendance_correction",
      metadata: {
        changes,
        employeeId: detail.request.employeeId,
        workDate: detail.request.workDate,
      },
      organizationId: actor.organizationId,
    });
    return correctionDetail(transaction, requestId, actor.organizationId);
  });
}

export async function countOpenAttendanceCorrections(db: AppDatabase, organizationId: string) {
  const [result] = await db
    .select({ value: count() })
    .from(attendanceCorrectionRequests)
    .where(
      and(
        eq(attendanceCorrectionRequests.organizationId, organizationId),
        inArray(attendanceCorrectionRequests.status, ["pending", "returned"]),
      ),
    );
  return result.value;
}
