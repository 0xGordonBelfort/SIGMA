// Diamond Leaderboard — the consolidated points destination (the nav PTS
// pill routes here). Deliberately minimal: two visual zones in a single
// centered column, top to bottom:
//
//   1. Halving hero — full-width Bitcoin-halving countdown band. The
//      live ticking clock is the emotional anchor of the page: every
//      point on the board is racing the same clock.
//   2. Leaderboard list — one clean ranked top-25 list. Ranks 1–3 are
//      distinguished only by medal-tinted rank numerals (gold/silver/
//      bronze — no separate podium layout), and the signed-in viewer's
//      own row is highlighted with a green tint + "You" chip so
//      "where am I?" is answered in place.
//
// (The old standing card, podium, and right rail — rank search,
// Points Playbook, Store teaser — were removed 2026-07 when the page
// was slimmed to hero + list.)
//
// Data sources are unchanged — the same resilient computePoints scan
// behind unstable_cache — nothing here is demo filler:
//   • Leaderboard : prisma.user.findMany + computePointsForUsers
//     (60s unstable_cache, matches the "Updates every minute" label).
//   • Viewer row  : the viewer's id matched against that same list.
//   • Countdown   : CountdownClock (halving target Apr 13 2028,
//     7 PM ET — same math the parlor used).

import Link from "next/link";
import { Camera, Clock, Trophy } from "lucide-react";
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
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { CountdownClock } from "./CountdownClock";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {
  const me = await getCurrentUser();

  // Resilient data fetch — wrapped so a DB blip can't 500 the entire
  // page. Falls back to an empty leaderboard and continues rendering
  // the hero + banner.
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
      {/* ── PAGE HEADER ──────────────────────────────────────────
          Adopts CalloutLeaderboardModal's header grammar so the two
          leaderboards read as one family: an icon cluster, a mono
          uppercase title at tracking-[0.18em], and a small muted
          subtitle — replacing the lone text-3xl h1 this page used.

          CHARCOAL, not green. The tiles use the ink surface tokens
          (ink-950 well, ink-600 hairline) rather than the Callout's
          green-tinted tiles, so the header recedes and the green stays
          reserved for the points themselves further down the page.

          Three icons for the three things that earn a place here, left
          to right: the parachute (points), the camera (hosting and
          clips), the clock (the halving snapshot every point is racing
          — the countdown band directly below). */}
      <header className="mb-6 flex items-start gap-3 rounded-2xl border border-ink-700 bg-ink-800 px-5 py-4">
        <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
          {[
            { key: "points", node: <ParachuteGlyph size={15} />, label: "Points" },
            { key: "hosting", node: <Camera size={15} />, label: "Hosting" },
            { key: "halving", node: <Clock size={15} />, label: "Halving snapshot" },
          ].map((i) => (
            <span
              key={i.key}
              title={i.label}
              aria-label={i.label}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ink-600 bg-ink-950 text-ink-300"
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
            Build, post, host, refer — every point counts at the halving
            snapshot.
          </p>
        </div>
      </header>

      {/* Data-fetch failure banner — visible only when the leaderboard
          query came back rejected. */}
      {dataFetchFailed && (
        <div className="mb-5 rounded-2xl border border-amber-400/40 bg-amber-400/5 px-4 py-3 text-sm text-amber-300">
          We&apos;re having trouble loading points right now. The
          leaderboard may be incomplete — try refreshing in a moment.
        </div>
      )}

      {/* ── ZONE 1 — halving hero ──────────────────────────────── */}
      <HalvingHero />

      {/* ── ZONE 2 — the leaderboard list ──────────────────────── */}
      <section aria-label="Top 25 leaderboard" className="mt-6">
        <SectionHeader
          icon={<Trophy size={14} />}
          title="Top 25"
          subtitle="Updates every minute"
        />
        {top.length === 0 ? (
          <div className="rounded-2xl border border-ink-700 bg-black/40 px-6 py-14 text-center text-ink-400 text-sm">
            No engagement yet — be the first on the board.
          </div>
        ) : (
          <RankedRows rows={top} viewerId={me?.id ?? null} />
        )}
      </section>
    </div>
  );
}

/* ─── Zone 1: Halving hero ────────────────────────────────────── */

function HalvingHero() {
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black px-5 py-6 overflow-hidden"
      style={{
        boxShadow:
          "0 0 28px rgba(74, 222, 128, 0.18), inset 0 0 28px rgba(74, 222, 128, 0.06)",
      }}
      aria-label="Bitcoin halving airdrop countdown"
    >
      <CornerBrackets />

      {/* Faint radial wash behind the clock so the digits sit on a
          subtle glow rather than flat black. Pure decoration. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 60% 70% at 50% 0%, rgba(74, 222, 128, 0.09) 0%, rgba(0, 0, 0, 0) 70%)",
        }}
      />

      <div className="relative flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-green-400/60 bg-green-500/10 px-3 py-1 mb-4">
          <BitcoinGlyph size={13} className="text-green-400" />
          <span
            className="text-[11px] uppercase tracking-[0.18em] font-extrabold text-green-300"
            style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.7)" }}
          >
            Bitcoin Halving 2028
          </span>
        </div>

        <div className="w-full max-w-lg">
          <CountdownClock variant="bitcoin" />
        </div>

        <p className="text-[11px] text-ink-400 mt-4 leading-snug max-w-sm">
          Points snapshot at the halving. Earn now, redeem on epoch.
        </p>
      </div>
    </section>
  );
}

/* ─── Zone 2: Ranked rows (1–25) ──────────────────────────────── */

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

/** Section header — small icon + uppercase title + optional
 *  subtitle on the right. */
function SectionHeader({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 mb-3 px-1">
      <h2 className="text-[11px] uppercase tracking-[0.2em] font-extrabold text-white inline-flex items-center gap-2">
        <span className="text-green-400">{icon}</span>
        {title}
      </h2>
      {subtitle && (
        <span className="text-[10px] text-ink-500 italic shrink-0">
          {subtitle}
        </span>
      )}
    </div>
  );
}

/** Game-style corner bracket marks. Render four small L-shaped
 *  marks at the corners of a relative container via pseudo-styled
 *  spans. Pure decoration. */
function CornerBrackets() {
  const base =
    "pointer-events-none absolute w-3 h-3 border-green-400/55";
  return (
    <>
      <span className={`${base} top-2 left-2 border-t border-l`} />
      <span className={`${base} top-2 right-2 border-t border-r`} />
      <span className={`${base} bottom-2 left-2 border-b border-l`} />
      <span className={`${base} bottom-2 right-2 border-b border-r`} />
    </>
  );
}

/** Bitcoin ₿ glyph — inline SVG, no extra deps. */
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
