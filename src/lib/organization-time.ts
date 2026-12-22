import { eq } from "drizzle-orm";

import type { AppDatabase } from "@/lib/db/client";
import { organizations } from "@/lib/db/schema";
import { currentMonth, currentWorkDate, TimeValidationError } from "@/lib/time";

type OrganizationQueryDatabase = Pick<AppDatabase, "select">;

export async function organizationTimezone(db: OrganizationQueryDatabase, organizationId: string) {
  const [organization] = await db
    .select({ timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!organization) throw new TimeValidationError("組織を確認できませんでした。");
  return organization.timezone;
}

/** Today's date in the organization, for requests that omit a date. */
export async function organizationToday(db: OrganizationQueryDatabase, organizationId: string) {
  return currentWorkDate(await organizationTimezone(db, organizationId));
}

/** The current month in the organization, for requests that omit a month. */
export async function organizationMonth(db: OrganizationQueryDatabase, organizationId: string) {
  return currentMonth(await organizationTimezone(db, organizationId));
}
