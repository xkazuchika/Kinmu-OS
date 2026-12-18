"use client";

import { createContext, useContext, type ReactNode } from "react";

import { DEFAULT_ORGANIZATION_TIMEZONE } from "@/lib/date-format";

const OrganizationTimezoneContext = createContext<string>(DEFAULT_ORGANIZATION_TIMEZONE);
const CurrentUserIdContext = createContext<string | null>(null);

export function OrganizationTimezoneProvider({
  children,
  timezone,
  userId,
}: {
  children: ReactNode;
  timezone: string;
  userId?: string;
}) {
  return (
    <OrganizationTimezoneContext.Provider value={timezone}>
      <CurrentUserIdContext.Provider value={userId ?? null}>
        {children}
      </CurrentUserIdContext.Provider>
    </OrganizationTimezoneContext.Provider>
  );
}

/** The signed-in organization's IANA timezone, used for every displayed instant. */
export function useOrganizationTimezone() {
  return useContext(OrganizationTimezoneContext);
}

/** The signed-in user's id, for per-user browser preferences. */
export function useCurrentUserId() {
  return useContext(CurrentUserIdContext);
}
