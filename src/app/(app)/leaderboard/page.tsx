// Diamond Leaderboard — the consolidated points destination (the nav PTS
// pill routes here).
//
// DESIGN: this page is the page-scale twin of
// src/components/callouts/CalloutLeaderboardModal.tsx. The whole surface
// is ONE charcoal panel in that modal's grammar rather than a stack of
// decorated bands:
//
//   • frame  — rounded-3xl, border-ink-700, bg-ink-950 (the recessed
//     well), one soft black drop shadow. No green border, no glow, no
//     gradient, no corner brackets.
//   • header — a strip, not a boxed banner: icon tiles + mono uppercase
//     title at tracking-[0.18em] + one muted line, closed by a
//     border-b border-white/10 hairline. Three green icon tiles
//     (parachute / camera / clock) say what this board is about; the
//     copy deliberately does not re-explain them.
//   • sections — separated by the same white/10 hairline and labelled
//     with the modal's footer-strip micro-type, so the rhythm is
//     header → rule → content, top to bottom.
//   • rows    — the modal's row vocabulary, which was copied FROM this
//     page originally: medal tones for 1–3, viewer green ring + "You"
//     chip, Avatar 34 square-rounded. Unchanged.
//
// Green is now spent only where it means something: the header icons,
// the points values, and the viewer's own row. Every large surface is
// charcoal (ink-950 well / ink-800 surface / ink-700 structural border /
// white-10 hairline).
//
// Data sources are unchanged — the same resilient computePoints scan
// behind unstable_cache — nothing here is demo filler:
//   • Leaderboard : prisma.user.findMany + computePointsForUsers
//     (60s unstable_cache, matches the "Updates every minute" label).
//   • Viewer row  : the viewer's id matched against that same list.
//   • Countdown   : CountdownClock (halving target Apr 13 2028,
//     7 PM ET — same math the parlor used).

import Link from "next/link";
import { Camera, Clock } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { formatPoints } from "@/lib/points";
// The ranked scan lives in the shared lib now (Max AI's router
// answers leaderboard questions from the same query) — this page
// keeps the 60s-cached flavor it has always used.
import {
  getRankedLeaderboard,
  type RankedUser,
} from "@/lib/points-leaderboard";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { CountdownClock } from "./CountdownClock";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {
  const me = await getCurrentUser();

  // Resilient data fetch — wrapped so a DB blip can't 500 the entire
  // page. Falls back to an empty leaderboard and continues rendering
  // the panel + banner.
  let ranked: RankedUser[] = [];
  let dataFetchFailed = false;
  try {
    ranked = await getRankedLeaderboard();
  } catch (err) {
    console.error("[/leaderboard] leaderboard fetch failed:", err);
    dataFetchFailed = true;
  }
  const top = ranked.slice(0, 25);

  return (
    <div className="pb-10 mx-auto w-full max-w-2xl">
      {/* Data-fetch failure banner — visible only when the leaderboard
          query came back rejected. Sits OUTSIDE the panel: it is a
          page-level condition, not a section of the board. */}
      {dataFetchFailed && (
        <div className="mb-5 rounded-2xl border border-amber-400/40 bg-amber-400/5 px-4 py-3 text-sm text-amber-300">
          We&apos;re having trouble loading points right now. The
          leaderboard may be incomplete — try refreshing in a moment.
        </div>
      )}

      {/* ── THE PANEL ────────────────────────────────────────────
          One charcoal frame for the whole board, matching the callout
          modal's shell (rounded-3xl / border-ink-700 / bg-ink-950).
          The modal carries a faint green outer ring because it floats
          above a dimmed page; a full-page panel doesn't, so this one is
          pure shadow. */}
      <section
        className="overflow-hidden rounded-3xl border border-ink-700 bg-ink-950"
        style={{ boxShadow: "0 24px 60px rgba(0, 0, 0, 0.45)" }}
      >
        {/* ── HEADER STRIP ──────────────────────────────────────
            The reference's header, one-for-one: icon tile(s), mono
            uppercase title, one muted subtitle line, closed by a
            white/10 rule. Three tiles instead of one, in the SAME
            green treatment as the callout tile
            (border-green-400/30 / bg-green-500/10 / text-green-400):
            parachute, camera, clock — left to right, the three things
            this board is about. They are the hint; the copy stays out
            of their way. */}
        <div className="flex items-start gap-3 border-b border-white/10 px-5 py-4">
          <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
            {[
              { key: "points", node: <ParachuteGlyph size={15} />, label: "Points" },
              { key: "hosting", node: <Camera size={15} />, label: "Hosting" },
              { key: "halving", node: <Clock size={15} />, label: "Halving countdown" },
            ].map((i) => (
              <span
                key={i.key}
                title={i.label}
                aria-label={i.label}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400"
              >
                {i.node}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-200">
              Diamond Leaderboard
            </h1>
            <p className="mt-1 text-[11px] leading-snug text-ink-500">
              Build, post, host, refer — every point counts.
            </p>
          </div>
        </div>

        {/* ── SECTION 1 — the halving countdown ─────────────────
            Kept in full (it is the page's anchor: every point on the
            board is racing this clock), but restyled charcoal. The
            clock runs in its "neutral" variant — white digits in
            ink-800 cells with hairline borders — instead of the green
            glow, so the panel stays quiet and the ink-800 cells read
            as surfaces sitting in the ink-950 well. */}
        <SectionStrip
          icon={<BitcoinGlyph size={12} className="text-ink-400" />}
          title="Bitcoin Halving 2028"
          meta="Apr 13, 2028 · 7 PM ET"
        />
        <div
          className="px-5 py-5"
          aria-label="Bitcoin halving airdrop countdown"
        >
          <div className="mx-auto w-full max-w-lg">
            <CountdownClock variant="neutral" />
          </div>
          <p className="mx-auto mt-4 max-w-sm text-center text-[11px] leading-snug text-ink-500">
            Earn now, redeem at the halving.
          </p>
        </div>

        {/* ── SECTION 2 — the ranked board ──────────────────────── */}
        <SectionStrip title="Top 25" meta="Updates every minute" />
        <div className="px-4 py-4">
          {top.length === 0 ? (
            /* Empty state in the reference's shape — centered text in
               the body, not another bordered box. Copy unchanged. */
            <div className="px-6 py-10 text-center">
              <p className="text-sm text-ink-500">
                No engagement yet — be the first on the board.
              </p>
            </div>
          ) : (
            <RankedRows rows={top} viewerId={me?.id ?? null} />
          )}
        </div>

        {/* Footer strip — the reference's closing count. Real numbers
            (the board is the full user scan), so it only appears once
            there is something to count. */}
        {top.length > 0 && (
          <div className="border-t border-white/10 px-5 py-2.5 text-center font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-600">
            Top {top.length} of {ranked.length} ranked
          </div>
        )}
      </section>
    </div>
  );
}

/* ─── Ranked rows (1–25) ──────────────────────────────────────── */

/** Medal tints for ranks 1–3 — text color + a faint glow on the rank
 *  numeral only. Deliberately NOT a podium layout: the top three stay
 *  in the same rows as everyone else. */
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)" },
] as const;

function RankedRows({
  rows,
  viewerId,
}: {
  rows: RankedUser[];
  viewerId: string | null;
}) {
  return (
    <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
      <ul className="divide-y divide-ink-800">
        {rows.map((u, i) => {
          const medal = i < 3 ? MEDAL_TONES[i] : null;
          const isViewer = viewerId !== null && u.id === viewerId;
          return (
            <li key={u.id}>
              <Link
                href={`/profile/${u.username}`}
                className={cn(
                  "flex items-center gap-3 px-3.5 py-2.5 transition-colors",
                  // Viewer's own row — green tint + inset ring so the
                  // highlight survives the list's shared dividers.
                  isViewer
                    ? "bg-green-500/[0.07] ring-1 ring-inset ring-green-400/40 hover:bg-green-500/[0.1]"
                    : "hover:bg-green-500/[0.04]"
                )}
              >
                <span
                  className={cn(
                    "w-8 text-center font-extrabold text-[13px] tabular-nums shrink-0",
                    medal ? medal.rank : "text-ink-400"
                  )}
                  style={medal ? { textShadow: medal.shadow } : undefined}
                >
                  #{i + 1}
                </span>
                <Avatar
                  src={u.avatarUrl}
                  alt={u.username}
                  size={34}
                  className="!rounded-lg shrink-0"
                />
                <span className="flex-1 min-w-0 flex items-center gap-2">
                  <span className="min-w-0 truncate font-bold text-[13px]">
                    @{u.username}
                  </span>
                  {isViewer && (
                    <span className="shrink-0 inline-flex items-center px-1.5 py-px rounded-full border border-green-400/50 bg-green-500/10 text-[9px] uppercase tracking-[0.15em] font-bold text-green-300">
                      You
                    </span>
                  )}
                </span>
                <span
                  className="shrink-0 font-extrabold text-green-400 tabular-nums text-[13px]"
                  style={{
                    textShadow: "0 0 6px rgba(74, 222, 128, 0.55)",
                  }}
                >
                  {formatPoints(u.points)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── Building blocks ─────────────────────────────────────────── */

/** In-panel section rule — the divider between the panel's zones.
 *  Typography is the reference modal's footer strip (mono, 9px,
 *  extrabold, tracking-[0.14em]) so every label in the panel belongs to
 *  one type system, and the white/10 hairline is the same rule the
 *  header closes with. */
function SectionStrip({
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

/* ── ParachuteGlyph ──────────────────────────────────────────────
 * lucide-react 0.451.0 ships NO parachute icon (verified against
 * dist/lucide-react.d.ts — importing `Parachute` is a type error and an
 * undefined component at runtime), so this is a local inline SVG in
 * lucide's conventions: 24×24 viewBox, currentColor stroke, round caps
 * and joins. Same precedent as BitcoinGlyph below — page-local glyphs
 * live here rather than in components/ui until a second caller needs
 * them.
 *
 * Note the repo's "parachute" naming is otherwise vestigial: several
 * comments still describe the points pill as a parachute, but every one
 * of those surfaces renders DiamondGlyph. This is the first actual
 * parachute in the codebase. */
function ParachuteGlyph({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {/* Canopy dome, two ribs, then the shrouds converging on the load. */}
      <path d="M2 12a10 10 0 0 1 20 0" />
      <path d="M12 2v10" />
      <path d="M7.6 2.8 5.4 12" />
      <path d="M16.4 2.8 18.6 12" />
      <path d="M2 12 12 22 22 12" />
    </svg>
  );
}

/** Bitcoin ₿ glyph — inline SVG, no extra deps. Rendered in an ink tone
 *  inside the countdown's label strip: the halving tie-in is structural
 *  information, not an accent. */
function BitcoinGlyph({
  size = 14,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden
    >
      <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.18" />
      <path
        d="M9 6.5h5.5c1.5 0 2.5 1 2.5 2.5s-1 2.5-2.5 2.5H9V6.5zM9 11.5h6c1.6 0 2.7 1.1 2.7 2.7s-1.1 2.8-2.7 2.8H9v-5.5z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M11 4.5v3M11 16.5v3M13.5 4.5v3M13.5 16.5v3"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
