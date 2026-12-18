/** Index of the tab that should receive focus after a key press in a tab list, or undefined to ignore the key. */
export function tabIndexForKey(key: string, current: number, count: number): number | undefined {
  if (count <= 0) return undefined;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

/** Reads a view from the URL, falling back to the first allowed view. */
export function viewFromSearch<View extends string>(
  search: URLSearchParams,
  views: readonly View[],
): View {
  const requested = search.get("view");
  return views.find((view) => view === requested) ?? views[0];
}
