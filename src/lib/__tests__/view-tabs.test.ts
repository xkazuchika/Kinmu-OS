import { describe, expect, it } from "vitest";

import { tabIndexForKey, viewFromSearch } from "@/lib/view-tabs";

describe("view tabs", () => {
  it("moves focus with arrow, Home and End keys and wraps around", () => {
    expect(tabIndexForKey("ArrowRight", 0, 2)).toBe(1);
    expect(tabIndexForKey("ArrowRight", 1, 2)).toBe(0);
    expect(tabIndexForKey("ArrowLeft", 0, 2)).toBe(1);
    expect(tabIndexForKey("Home", 1, 2)).toBe(0);
    expect(tabIndexForKey("End", 0, 2)).toBe(1);
    expect(tabIndexForKey("Enter", 0, 2)).toBeUndefined();
  });

  it("restores the view from the URL and ignores unknown views", () => {
    const views = ["apply", "history"] as const;
    expect(viewFromSearch(new URLSearchParams("view=history"), views)).toBe("history");
    expect(viewFromSearch(new URLSearchParams("view=other"), views)).toBe("apply");
    expect(viewFromSearch(new URLSearchParams(""), views)).toBe("apply");
  });
});
