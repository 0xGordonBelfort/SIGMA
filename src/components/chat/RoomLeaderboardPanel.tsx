"use client";

// RoomLeaderboardPanel — the Docking Station's "Leaderboard" tab for a
// chat room (founder 2026-08-18): the community's top holders or the
// syndicate's member PnL split, in the DiamondLeaderboardPanel row
// grammar (medal tones top-3, 34px square avatars, green value glow).
// Rows are supplied by the room — this component is pure presentation.

import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";

const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

export interface RoomLeaderRow {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** Right-aligned value, pre-formatted (e.g. "12.4%" / "+$402,061.07"). */
  value: string;
  /** Sub-label under the value (e.g. "held" / "7d PnL"). */
  valueSub?: string;
}

export function RoomLeaderboardPanel({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle: string;
  rows: RoomLeaderRow[];
}) {
  return (
    <section className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-3.5 pb-2.5 pt-3">
        <span className="text-[13px] font-extrabold tracking-tight text-white">
          {title}
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
          {subtitle}
        </span>
      </div>
      <ol className="min-h-0 flex-1 divide-y divide-ink-700/70 overflow-y-auto">
        {rows.map((r, i) => {
          const medal = i < 3 ? MEDAL_TONES[i] : null;
          return (
            <li
              key={r.handle}
              className="flex items-center gap-3 py-2.5 pl-3.5 pr-4 transition-colors hover:bg-green-500/[0.04]"
            >
              <span
                className={cn(
                  "w-8 shrink-0 text-center text-[13px] font-extrabold tabular-nums",
                  medal ? medal.rank : "text-ink-400"
                )}
                style={medal ? { textShadow: medal.shadow } : undefined}
              >
                #{i + 1}
              </span>
              <Avatar
                src={r.avatarUrl}
                alt={r.displayName}
                size={34}
                className="!rounded-lg shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold text-white">
                  {r.displayName}
                </span>
                <span className="block truncate text-[11px] font-semibold text-ink-500">
                  @{r.handle}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className="block text-[13px] font-extrabold tabular-nums text-green-400"
                  style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.55)" }}
                >
                  {r.value}
                </span>
                {r.valueSub && (
                  <span className="block text-[10px] font-semibold text-ink-500">
                    {r.valueSub}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
