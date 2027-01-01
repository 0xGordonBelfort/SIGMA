// What both of the desktop's boards are drawn with (page.tsx and PreLaunchBoard.tsx): the rule
// between the parts of a panel, the place of a row, and the mark on the viewer's own.

import { cn } from "@/lib/utils";

/** What the rows lie in. */
export const CARD = "rounded-2xl border border-ink-700 bg-ink-800";

/** In-panel section rule — the divider between the panel's zones.
 *  Typography is the reference modal's footer strip (mono, 9px,
 *  extrabold, tracking-[0.14em]) so every label in the panel belongs to
 *  one type system, and the white/10 hairline is the same rule the
 *  header closes with. */
export function SectionStrip({
  icon,
  title,
  meta,
}: {
  icon?: React.ReactNode;
  title: string;
  meta?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.02] px-5 py-2.5">
      <h2 className="inline-flex min-w-0 items-center gap-2 font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-300">
        {icon && <span className="shrink-0">{icon}</span>}
        <span className="truncate">{title}</span>
      </h2>
      {meta && (
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-600">
          {meta}
        </span>
      )}
    </div>
  );
}

/** Medal tints for ranks 1–3 — text color + a faint glow on the rank
 *  numeral only. Deliberately NOT a podium layout: the top three stay
 *  in the same rows as everyone else. */
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

export function PlaceNumber({ place }: { place: number }) {
  const medal = place <= 3 ? MEDAL_TONES[place - 1] : null;
  return (
    <span
      className={cn(
        "min-w-8 text-center font-extrabold text-[13px] tabular-nums shrink-0",
        medal ? medal.rank : "text-ink-400"
      )}
      style={medal ? { textShadow: medal.shadow } : undefined}
    >
      #{place.toLocaleString("en-US")}
    </span>
  );
}

export function YouChip() {
  return (
    <span className="shrink-0 inline-flex items-center px-1.5 py-px rounded-full border border-green-400/50 bg-green-500/10 text-[9px] uppercase tracking-[0.15em] font-bold text-green-300">
      You
    </span>
  );
}
