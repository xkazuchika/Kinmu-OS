/**
 * Per-user, per-screen memory of whether the "完了の目安" guidance is collapsed.
 * Stored in the browser only; the server never sees it.
 */
export type GuidanceStorage = Pick<Storage, "getItem" | "removeItem" | "setItem">;

const PREFIX = "kinmu:guidance";

export function guidanceStorageKey(userId: string | null, screenId: string) {
  return `${PREFIX}:${userId ?? "anonymous"}:${screenId}`;
}

/** Guidance is expanded unless this user collapsed it on this screen before. */
export function readGuidanceCollapsed(storage: GuidanceStorage | undefined, key: string) {
  try {
    return storage?.getItem(key) === "collapsed";
  } catch {
    return false;
  }
}

export function writeGuidanceCollapsed(
  storage: GuidanceStorage | undefined,
  key: string,
  collapsed: boolean,
) {
  try {
    if (collapsed) storage?.setItem(key, "collapsed");
    else storage?.removeItem(key);
  } catch {
    // Private browsing or a full quota: keep the in-memory state only.
  }
}
