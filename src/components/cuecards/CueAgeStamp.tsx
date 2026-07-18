"use client";

// CueAgeStamp — round 24: the pump.fun-style age on every cue card's
// ticker line (right side, under the ⋮): "2m" / "17m" / "2h" / "3d" from
// the item's created time. GREEN inside the first hour, gray after.

export function CueAgeStamp({ createdAt }: { createdAt?: string | null }) {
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
      title={new Date(createdAt).toLocaleString()}
      className={
        "shrink-0 text-[11px] font-bold tabular-nums " +
        (fresh ? "text-green-400" : "text-ink-500")
      }
    >
      {label}
    </span>
  );
}
