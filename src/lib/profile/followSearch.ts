// The in-list search the follow modals run (beta item 3), as one rule the
// routes apply to fixture rows and the gate executes: a case-insensitive
// substring match on the handle or the display name. The real rows get the
// same rule as a Prisma `contains` / `insensitive` filter in the route.
export function matchQuery<T extends { username: string; displayName: string | null }>(
  rows: T[],
  q: string
): T[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter(
    (r) =>
      r.username.toLowerCase().includes(needle) ||
      (r.displayName ?? "").toLowerCase().includes(needle)
  );
}
