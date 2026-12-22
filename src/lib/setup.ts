import { sql } from "drizzle-orm";

import type { AppDatabase } from "@/lib/db/client";
import { organizations, payrollExportProfiles, users, workCalendarPatterns } from "@/lib/db/schema";
import { DEFAULT_PAYROLL_EXPORT_PROFILE_CONFIG } from "@/lib/payroll-export-profile";
import { currentWorkDate, TimeValidationError, validateOrganizationTimezone } from "@/lib/time";
import { issueSetupLink } from "@/lib/users";

const SETUP_LOCK_ID = 803_110;

export class InitialSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitialSetupError";
  }
}

export type InitialSetupInput = Readonly<{
  organizationName: string;
  ownerEmail: string;
  ownerName: string;
  timezone: string;
}>;

function normalizedRequired(value: string, label: string) {
  const normalized = value.trim();

  if (!normalized) {
    throw new InitialSetupError(`${label} is required.`);
  }

  return normalized;
}

function normalizedEmail(value: string) {
  const email = normalizedRequired(value, "Owner email").toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InitialSetupError("Owner email must be valid.");
  }

  return email;
}

export async function initializeOrganization(db: AppDatabase, input: InitialSetupInput) {
  const organizationName = normalizedRequired(input.organizationName, "Organization name");
  const ownerName = normalizedRequired(input.ownerName, "Owner name");
  const ownerEmail = normalizedEmail(input.ownerEmail);
  let timezone: string;

  try {
    timezone = validateOrganizationTimezone(input.timezone);
  } catch (error) {
    if (error instanceof TimeValidationError) {
      throw new InitialSetupError(error.message);
    }

    throw error;
  }

  return db.transaction(async (transaction) => {
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(${sql.raw(String(SETUP_LOCK_ID))})`);

    const existingOrganization = await transaction
      .select({ id: organizations.id })
      .from(organizations)
      .limit(1);

    if (existingOrganization.length > 0) {
      throw new InitialSetupError("Initial setup has already been completed.");
    }

    const [organization] = await transaction
      .insert(organizations)
      .values({
        name: organizationName,
        setupCompletedAt: new Date(),
        timezone,
      })
      .returning();
    const [owner] = await transaction
      .insert(users)
      .values({
        displayName: ownerName,
        email: ownerEmail,
        organizationId: organization.id,
        role: "owner",
      })
      .returning();
    await transaction.insert(workCalendarPatterns).values({
      createdByUserId: owner.id,
      effectiveFrom: currentWorkDate(timezone),
      organizationId: organization.id,
    });
    await transaction.insert(payrollExportProfiles).values({
      createdByUserId: owner.id,
      description: "締め済み勤怠を一人一行で出力する未公開の標準ドラフト",
      draftConfig: DEFAULT_PAYROLL_EXPORT_PROFILE_CONFIG,
      name: "汎用給与連携",
      organizationId: organization.id,
      updatedByUserId: owner.id,
    });
    return { setupToken: await issueSetupLink(transaction, owner) };
  });
}
