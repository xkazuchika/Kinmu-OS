import { createHash, randomBytes } from "node:crypto";

import { and, count, eq, isNull, ne } from "drizzle-orm";

import { recordAudit } from "@/lib/audit";
import { AuthorizationError, requirePermission, type SessionActor } from "@/lib/authorization";
import type { AppDatabase } from "@/lib/db/client";
import {
  initialSetupLinks,
  organizations,
  userCredentials,
  userSessions,
  users,
} from "@/lib/db/schema";

const SETUP_LINK_LIFETIME_MS = 48 * 60 * 60 * 1_000;

export type ManagedUserRole = "approver" | "employee" | "hr_admin" | "owner";

export class UserManagementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserManagementError";
  }
}

/** The change would leave the organization without anyone who can manage it. */
export class LastOwnerError extends Error {
  constructor() {
    super("有効な所有者がいなくなるため変更できません。先に別の所有者を有効にしてください。");
    this.name = "LastOwnerError";
  }
}

function requiredValue(value: string, label: string) {
  const normalized = value.trim();

  if (!normalized) {
    throw new UserManagementError(`${label}を入力してください。`);
  }

  return normalized;
}

function normalizeEmail(value: string) {
  const email = requiredValue(value, "メールアドレス").toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new UserManagementError("メールアドレスの形式が正しくありません。");
  }

  return email;
}

/**
 * Issues a link that sets a password, and voids the unused ones before it.
 * The same link serves the first password and a forgotten one.
 */
export async function issueSetupLink(
  db: Pick<AppDatabase, "insert" | "update">,
  user: Readonly<{ id: string; organizationId: string }>,
) {
  await db
    .update(initialSetupLinks)
    .set({ usedAt: new Date() })
    .where(and(eq(initialSetupLinks.userId, user.id), isNull(initialSetupLinks.usedAt)));
  const setupToken = randomBytes(32).toString("base64url");
  await db.insert(initialSetupLinks).values({
    expiresAt: new Date(Date.now() + SETUP_LINK_LIFETIME_MS),
    organizationId: user.organizationId,
    tokenHash: createHash("sha256").update(setupToken).digest("hex"),
    userId: user.id,
  });
  return setupToken;
}

export async function createUserWithSetupLink(
  db: AppDatabase,
  input: Readonly<{
    displayName: string;
    email: string;
    organizationId: string;
    role: ManagedUserRole;
  }>,
) {
  const displayName = requiredValue(input.displayName, "氏名");
  const email = normalizeEmail(input.email);

  return db.transaction(async (transaction) => {
    const [existing] = await transaction
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.organizationId, input.organizationId), eq(users.email, email)))
      .limit(1);
    if (existing) {
      throw new UserManagementError(
        "このメールアドレスは登録済みです。利用者一覧から設定リンクを再発行できます。",
      );
    }
    const [user] = await transaction
      .insert(users)
      .values({
        displayName,
        email,
        organizationId: input.organizationId,
        role: input.role,
        status: "pending_setup",
      })
      .returning();
    const setupToken = await issueSetupLink(transaction, user);

    return { setupToken, user };
  });
}

/** Lets HR hand a new link to someone who missed the first one or forgot the password. */
export async function issueUserSetupLink(db: AppDatabase, actor: SessionActor, userId: string) {
  requirePermission(actor, "users:manage");
  return db.transaction(async (transaction) => {
    const [user] = await transaction
      .select()
      .from(users)
      .where(and(eq(users.id, userId), eq(users.organizationId, actor.organizationId)))
      .limit(1)
      .for("update");
    if (!user || (actor.role !== "owner" && user.role === "owner")) throw new AuthorizationError();
    if (user.status === "disabled") {
      throw new UserManagementError("無効な利用者です。再有効化してからリンクを発行してください。");
    }
    const passwordReset = user.status === "active";
    const setupToken = await issueSetupLink(transaction, user);
    await recordAudit(transaction, {
      action: "user_setup_link_issued",
      actorUserId: actor.userId,
      entityId: user.id,
      entityType: "user",
      metadata: { passwordReset },
      organizationId: user.organizationId,
    });
    return { passwordReset, setupToken };
  });
}

/**
 * For the operator of the server, when no owner can sign in any more. It works on owners only and
 * brings a disabled one back.
 */
export async function recoverOwner(db: AppDatabase, emailAddress: string) {
  const email = normalizeEmail(emailAddress);
  return db.transaction(async (transaction) => {
    const owners = await transaction
      .select()
      .from(users)
      .where(and(eq(users.email, email), eq(users.role, "owner")))
      .limit(2)
      .for("update");
    const [owner] = owners;
    if (!owner || owners.length > 1) {
      throw new UserManagementError("このメールアドレスの所有者が見つかりません。");
    }
    if (owner.status === "disabled") {
      const status = await statusWhenEnabled(transaction, owner.id);
      await transaction
        .update(users)
        .set({ status, updatedAt: new Date() })
        .where(eq(users.id, owner.id));
      await recordAudit(transaction, {
        action: "user_enabled",
        entityId: owner.id,
        entityType: "user",
        metadata: { enabled: true },
        organizationId: owner.organizationId,
      });
    }
    const setupToken = await issueSetupLink(transaction, owner);
    await recordAudit(transaction, {
      action: "user_setup_link_issued",
      entityId: owner.id,
      entityType: "user",
      metadata: { passwordReset: owner.status !== "pending_setup" },
      organizationId: owner.organizationId,
    });
    return { reenabled: owner.status === "disabled", setupToken };
  });
}

/** Someone who never set a password goes back to waiting for one. */
async function statusWhenEnabled(db: Pick<AppDatabase, "select">, userId: string) {
  const [credential] = await db
    .select({ userId: userCredentials.userId })
    .from(userCredentials)
    .where(eq(userCredentials.userId, userId))
    .limit(1);
  return credential ? ("active" as const) : ("pending_setup" as const);
}

/** Serializes changes to owners, so two of them cannot remove each other at the same time. */
async function assertAnotherOwner(
  db: Pick<AppDatabase, "select">,
  input: Readonly<{ organizationId: string; userId: string }>,
) {
  await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, input.organizationId))
    .for("no key update");
  const [target] = await db
    .select({ role: users.role, status: users.status })
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.organizationId, input.organizationId)))
    .limit(1);
  if (target?.role !== "owner" || target.status !== "active") return;
  const [others] = await db
    .select({ value: count() })
    .from(users)
    .where(
      and(
        eq(users.organizationId, input.organizationId),
        eq(users.role, "owner"),
        eq(users.status, "active"),
        ne(users.id, input.userId),
      ),
    );
  if (others.value === 0) throw new LastOwnerError();
}

export async function setUserEnabled(
  db: AppDatabase,
  input: Readonly<{ enabled: boolean; organizationId: string; userId: string }>,
) {
  return db.transaction(async (transaction) => {
    if (!input.enabled) await assertAnotherOwner(transaction, input);
    const status = input.enabled
      ? await statusWhenEnabled(transaction, input.userId)
      : ("disabled" as const);
    const [user] = await transaction
      .update(users)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(users.id, input.userId), eq(users.organizationId, input.organizationId)))
      .returning();

    if (!user) {
      throw new UserManagementError("利用者が見つかりません。");
    }

    if (!input.enabled) {
      await transaction
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.userId, user.id), isNull(userSessions.revokedAt)));
    }

    return user;
  });
}

export async function setUserRole(
  db: AppDatabase,
  input: Readonly<{ organizationId: string; role: ManagedUserRole; userId: string }>,
) {
  return db.transaction(async (transaction) => {
    if (input.role !== "owner") await assertAnotherOwner(transaction, input);
    const [user] = await transaction
      .update(users)
      .set({ role: input.role, updatedAt: new Date() })
      .where(and(eq(users.id, input.userId), eq(users.organizationId, input.organizationId)))
      .returning();

    if (!user) {
      throw new UserManagementError("利用者が見つかりません。");
    }

    return user;
  });
}
