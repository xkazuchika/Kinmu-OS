import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as setupLinkPost } from "@/app/api/users/[userId]/setup-link/route";
import { PATCH as userPatch } from "@/app/api/users/[userId]/route";
import { POST as usersPost } from "@/app/api/users/route";
import { expectAuditLogsFullyDescribed } from "@/lib/__tests__/audit-log-coverage";
import {
  activateSetupLink,
  authenticateWithPassword,
  createSession,
  SESSION_COOKIE_NAME,
  sessionForToken,
} from "@/lib/auth";
import { closeDatabase, createDatabaseClient } from "@/lib/db/client";
import { auditLogs, organizations, users } from "@/lib/db/schema";
import {
  createUserWithSetupLink,
  LastOwnerError,
  type ManagedUserRole,
  recoverOwner,
  setUserEnabled,
  setUserRole,
} from "@/lib/users";

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeDatabase = databaseUrl ? describe : describe.skip;
const PASSWORD = "first-long-password";
const NEW_PASSWORD = "second-long-password";

describeDatabase("setup links and owner recovery", () => {
  const client = createDatabaseClient(
    databaseUrl ?? "postgresql://kinmu:kinmu@127.0.0.1:5432/kinmu_test",
  );
  const db = client.db;
  let organizationId: string;

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE organizations CASCADE`);
    await closeDatabase();
    const [organization] = await db.insert(organizations).values({ name: "復旧組織" }).returning();
    organizationId = organization.id;
  });
  afterEach(async () => {
    vi.useRealTimers();
    await expectAuditLogsFullyDescribed(db);
  });
  afterAll(async () => {
    await closeDatabase();
    await client.close();
  });

  const email = (name: string) => `recovery-${name}@example.com`;
  async function person(name: string, role: ManagedUserRole, activated = true) {
    const { setupToken, user } = await createUserWithSetupLink(db, {
      displayName: name,
      email: email(name),
      organizationId,
      role,
    });
    if (activated) await activateSetupLink(db, setupToken, PASSWORD);
    return { ...user, setupToken };
  }
  async function call(
    handler: typeof userPatch,
    actorId: string,
    userId: string,
    body: Record<string, unknown> = {},
  ) {
    const { token } = await createSession(db, actorId);
    const response = await handler(
      new Request("http://localhost/api/users/x", {
        body: JSON.stringify(body),
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        method: "POST",
      }),
      { params: Promise.resolve({ userId }) },
    );
    return { body: (await response.json()) as Record<string, string>, status: response.status };
  }
  const tokenOf = (setupUrl: string) => setupUrl.split("/").at(-1)!;
  const signIn = (name: string, password: string) =>
    authenticateWithPassword(db, email(name), password);

  it("replaces an expired link of someone who never set a password", async () => {
    const hr = await person("hr", "hr_admin");
    const newcomer = await person("newcomer", "employee", false);
    vi.useFakeTimers({ now: Date.now() + 49 * 60 * 60 * 1000, toFake: ["Date"] });
    await expect(activateSetupLink(db, newcomer.setupToken, PASSWORD)).rejects.toThrow("期限切れ");

    const { token } = await createSession(db, hr.id);
    const again = await usersPost(
      new Request("http://localhost/api/users", {
        body: JSON.stringify({ displayName: "新人", email: newcomer.email, role: "employee" }),
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
        method: "POST",
      }),
    );
    expect(again.status).toBe(422);
    expect(((await again.json()) as { error: string }).error).toContain("登録済み");

    const first = await call(setupLinkPost, hr.id, newcomer.id);
    const second = await call(setupLinkPost, hr.id, newcomer.id);
    expect([first.status, second.status, second.body.passwordReset]).toEqual([201, 201, false]);
    await expect(activateSetupLink(db, tokenOf(first.body.setupUrl), PASSWORD)).rejects.toThrow(
      "無効",
    );
    await activateSetupLink(db, tokenOf(second.body.setupUrl), PASSWORD);
    await expect(signIn("newcomer", PASSWORD)).resolves.toMatchObject({ userId: newcomer.id });

    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "user_setup_link_issued"));
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ actorUserId: hr.id, entityId: newcomer.id });
    expect(JSON.stringify(logs)).not.toContain(tokenOf(second.body.setupUrl));
  });

  it("resets a forgotten password and ends the sessions of the old one", async () => {
    const hr = await person("hr", "hr_admin");
    const employee = await person("employee", "employee");
    const before = await signIn("employee", PASSWORD);
    const { body } = await call(setupLinkPost, hr.id, employee.id);
    expect(body.passwordReset).toBe(true);
    // Nothing changes until the link is used.
    await expect(sessionForToken(db, before.token)).resolves.toBeDefined();
    await signIn("employee", PASSWORD);

    const after = await activateSetupLink(db, tokenOf(body.setupUrl), NEW_PASSWORD);
    await expect(sessionForToken(db, before.token)).resolves.toBeUndefined();
    await expect(sessionForToken(db, after.token)).resolves.toBeDefined();
    await expect(signIn("employee", PASSWORD)).rejects.toThrow();
    await expect(signIn("employee", NEW_PASSWORD)).resolves.toBeDefined();
    await expect(activateSetupLink(db, tokenOf(body.setupUrl), PASSWORD)).rejects.toThrow();
  });

  it("keeps owner links to owners and refuses employees and disabled users", async () => {
    const owner = await person("owner", "owner");
    const hr = await person("hr", "hr_admin");
    const employee = await person("employee", "employee");
    expect((await call(setupLinkPost, hr.id, owner.id)).status).toBe(403);
    expect((await call(setupLinkPost, employee.id, employee.id)).status).toBe(403);
    expect((await call(setupLinkPost, owner.id, owner.id)).status).toBe(201);
    await setUserEnabled(db, { enabled: false, organizationId, userId: employee.id });
    expect((await call(setupLinkPost, owner.id, employee.id)).status).toBe(422);

    const [other] = await db.insert(organizations).values({ name: "別組織" }).returning();
    const [stranger] = await db
      .insert(users)
      .values({ displayName: "他社", email: "x@example.com", organizationId: other.id })
      .returning();
    expect((await call(setupLinkPost, owner.id, stranger.id)).status).toBe(403);
  });

  it("returns someone without a password to waiting for one when enabled again", async () => {
    await person("owner", "owner");
    const newcomer = await person("newcomer", "employee", false);
    const enable = (enabled: boolean) =>
      setUserEnabled(db, { enabled, organizationId, userId: newcomer.id });
    await enable(false);
    await expect(enable(true)).resolves.toMatchObject({ status: "pending_setup" });
  });

  it("never leaves the organization without an active owner", async () => {
    const owner = await person("owner", "owner");
    await person("waiting", "owner", false);
    expect(await call(userPatch, owner.id, owner.id, { enabled: false })).toMatchObject({
      body: { error: expect.stringContaining("有効な所有者がいなくなる") },
      status: 409,
    });
    expect((await call(userPatch, owner.id, owner.id, { role: "employee" })).status).toBe(409);
    expect((await call(userPatch, owner.id, owner.id, { role: "owner" })).status).toBe(200);

    const second = await person("second", "owner");
    const results = await Promise.allSettled([
      setUserEnabled(db, { enabled: false, organizationId, userId: owner.id }),
      setUserRole(db, { organizationId, role: "employee", userId: second.id }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: expect.any(LastOwnerError),
    });
  });

  it("recovers owners from the server, and only owners", async () => {
    const owner = await person("owner", "owner");
    await person("hr", "hr_admin");
    const lost = await recoverOwner(db, ` ${email("owner").toUpperCase()} `);
    expect(lost.reenabled).toBe(false);
    await activateSetupLink(db, lost.setupToken, NEW_PASSWORD);

    // Only a direct change to the database, or a version before v0.11.3, gets here.
    await db.update(users).set({ status: "disabled" }).where(eq(users.id, owner.id));
    const locked = await recoverOwner(db, email("owner"));
    expect(locked.reenabled).toBe(true);
    await activateSetupLink(db, locked.setupToken, PASSWORD);
    await expect(signIn("owner", PASSWORD)).resolves.toMatchObject({ userId: owner.id });

    const count = async () => (await db.select().from(auditLogs)).length;
    const before = await count();
    await expect(recoverOwner(db, email("hr"))).rejects.toThrow("見つかりません");
    await expect(recoverOwner(db, "nobody@example.com")).rejects.toThrow("見つかりません");
    expect(await count()).toBe(before);
  });
});
