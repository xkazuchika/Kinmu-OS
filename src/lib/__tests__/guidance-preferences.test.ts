import { describe, expect, it } from "vitest";

import {
  guidanceStorageKey,
  readGuidanceCollapsed,
  writeGuidanceCollapsed,
  type GuidanceStorage,
} from "@/lib/guidance-preferences";

function memoryStorage(): GuidanceStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, value),
    values,
  };
}

describe("guidance collapse preferences", () => {
  it("starts expanded for a screen the user has never collapsed", () => {
    const storage = memoryStorage();
    expect(readGuidanceCollapsed(storage, guidanceStorageKey("user-1", "attendance"))).toBe(false);
  });

  it("remembers the collapsed state per user and per screen", () => {
    const storage = memoryStorage();
    const attendance = guidanceStorageKey("user-1", "attendance");
    writeGuidanceCollapsed(storage, attendance, true);

    expect(readGuidanceCollapsed(storage, attendance)).toBe(true);
    expect(readGuidanceCollapsed(storage, guidanceStorageKey("user-1", "leave"))).toBe(false);
    expect(readGuidanceCollapsed(storage, guidanceStorageKey("user-2", "attendance"))).toBe(false);

    writeGuidanceCollapsed(storage, attendance, false);
    expect(readGuidanceCollapsed(storage, attendance)).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  it("falls back to expanded when storage is unavailable", () => {
    const broken: GuidanceStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readGuidanceCollapsed(broken, "key")).toBe(false);
    expect(() => writeGuidanceCollapsed(broken, "key", true)).not.toThrow();
    expect(readGuidanceCollapsed(undefined, "key")).toBe(false);
  });
});
