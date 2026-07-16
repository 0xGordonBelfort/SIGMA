// Pure market-display helpers for the cue cards — CLIENT-SAFE (no server
// imports; keep it that way). Shared by the server preview data mapper
// (lib/cuecards/data.ts) and the client Terminal adapters
// (components/cuecards/adapters.ts) so "ends 3d" reads identically on
// every surface.

/** Relative close label for a market: "3d" / "18h" / "42m" / "closing". */
export function endsLabel(closesAtIso: string): string {
  const ms = new Date(closesAtIso).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "closing";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** "CRYPTO" → "Crypto" for the cat · vol · ends line. */
export function titleCaseCategory(cat: string): string {
  if (!cat) return cat;
  return cat.charAt(0) + cat.slice(1).toLowerCase();
}
