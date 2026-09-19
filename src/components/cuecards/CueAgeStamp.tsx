"use client";

// CueAgeStamp — round 24: the pump.fun-style age on every cue card's
// ticker line (right side, under the ⋮): "2m" / "17m" / "2h" / "3d" from
// the item's created time. GREEN inside the first hour, gray after.

export function CueAgeStamp({
  createdAt,
  // Font-size utility for the stamp. Defaults to the standard 11px used on
  // every cue card; the prominent DEX row passes a larger size for legibility.
  sizeClass = "text-[11px]",
  // Color for the post-first-hour ("stale") state. Defaults to the standard
  // dim ink-500; the prominent DEX row passes a brighter ink for legibility.
  staleClass = "text-ink-500",
}: {
  createdAt?: string | null;
  sizeClass?: string;
  staleClass?: string;
}) {
  if (!createdAt) return null;
  const ms = Date.now() - new Date(createdAt).getTime();
  if (!Number.isFinite(ms)) return null;
  const mins = Math.max(0, Math.floor(ms / 60_000));
  const label =
    mins < 60
      ? `${mins}m`
      : mins < 48 * 60
        ? `${Math.floor(mins / 60)}h`
        : `${Math.floor(mins / 1440)}d`;
  const fresh = ms < 3_600_000;
  return (
    <span
      data-testid="cue-age"
      data-fresh={fresh ? "true" : "false"}
      // Relative-to-now content can never hydrate byte-identical: the
      // client render happens seconds after SSR (and preview fixtures mint
      // createdAt relative to now), so React logged a mismatch on every
      // board load. Suppression is the sanctioned fix for timestamps —
      // the client value is the correct one.
      suppressHydrationWarning
      title={new Date(createdAt).toLocaleString()}
      className={
        "shrink-0 font-bold tabular-nums " +
        sizeClass +
        " " +
        (fresh ? "text-green-400" : staleClass)
      }
    >
      {label}
    </span>
  );
}
