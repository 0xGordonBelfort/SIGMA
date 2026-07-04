// Diamond Leaderboard — the consolidated points destination. Replaces
// both the old /parlor page AND the ParlorModal overlay (the nav PTS
// pill now routes here). Four visual zones, top to bottom:
//
//   1. Halving hero — full-width Bitcoin-halving countdown band. The
//      live ticking clock is the emotional anchor of the page: every
//      point on the board is racing the same clock.
//   2. Standing strip — the viewer's own rank/points card, directly
//      under the hero so "where am I?" is answered before the podium.
//   3. Podium + ranked rows — top 3 get a podium treatment (champion
//      raised in the center, silver left, bronze right), ranks 4–25
//      continue as compact rows beneath.
//   4. Right rail — find-your-rank search, the Points Playbook (how
//      to earn), and the Points Store teaser carried over from the
//      parlor so the earn→redeem loop stays visible.
//
// Data sources are carried over 1:1 from the parlor page — the same
// resilient computePoints scan behind unstable_cache — nothing here
// is demo filler:
//   • Leaderboard + total members : prisma.user.findMany +
//     computePointsForUsers (60s unstable_cache, matches the
//     "Updates every minute" label).
//   • Viewer rank                 : position in that same ranked list.
//   • Viewer points               : computePointsForUser(me.id).
//   • Rank search                 : RankSearch → /api/points/search.
//   • Playbook                    : POINTS_PLAYBOOK from lib/points.
//   • Countdown                   : CountdownClock (halving target
//     Apr 13 2028, 7 PM ET — same math the parlor used).

import Link from "next/link";
import { unstable_cache } from "next/cache";
import {
  Trophy,
  BookOpen,
  ShoppingBag,
  Lock,
  Camera,
  Crown,
  Search,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  computePointsForUser,
  computePointsForUsers,
  formatPoints,
  POINTS_PLAYBOOK,
} from "@/lib/points";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { LootBox3D } from "@/components/ui/LootBox3D";
import { CountdownClock } from "./CountdownClock";
import { RankSearch } from "./RankSearch";
import { ParachuteIcon } from "./ParachuteIcon";

export const dynamic = "force-dynamic";

type RankedUser = {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
};

// Global leaderboard — identical for every viewer, and the UI label
// promises "Updates every minute", so cache the all-users points scan
// for 60s instead of recomputing it on every request. Errors thrown
// inside aren't cached, so the page's resilient fallback still works.
// (Same query + cache window the old /parlor page used; only the
// cache key changed with the route.)
const getRankedLeaderboard = unstable_cache(
  async (): Promise<RankedUser[]> => {
    const allUsers = await prisma.user.findMany({
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
      },
    });
    const pointsMap = await computePointsForUsers(
      allUsers.map((u) => u.id)
    );
    return allUsers
      .map((u) => ({ ...u, points: pointsMap.get(u.id) ?? 0 }))
      .sort(
        (a, b) =>
          b.points - a.points || a.username.localeCompare(b.username)
      );
  },
  ["leaderboard-ranked"],
  { revalidate: 60 }
);

export default async function LeaderboardPage() {
  const me = await getCurrentUser();

  // Resilient data fetch — each Prisma call wrapped so a DB blip
  // can't 500 the entire page. Falls back to empty leaderboard +
  // 0 points and continues rendering the rest of the chrome.
  let ranked: RankedUser[] = [];
  let dataFetchFailed = false;
  try {
    ranked = await getRankedLeaderboard();
  } catch (err) {
    console.error("[/leaderboard] leaderboard fetch failed:", err);
    dataFetchFailed = true;
  }
  const top = ranked.slice(0, 25);
  const podium = top.slice(0, 3);
  const rows = top.slice(3);
  const myRank = me ? ranked.findIndex((u) => u.id === me.id) + 1 : null;
  let myPoints = 0;
  if (me) {
    try {
      myPoints = await computePointsForUser(me.id);
    } catch (err) {
      console.error("[/leaderboard] my-points fetch failed:", err);
      dataFetchFailed = true;
    }
  }

  return (
    <div className="pb-10">
      {/* ── PAGE HEADER ────────────────────────────────────────── */}
      <header className="mb-6">
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
          <DiamondGlyph size={26} className="text-green-400" glow />
          Diamond Leaderboard
        </h1>
        <p className="text-sm text-ink-400 mt-1.5">
          Build, post, host, refer — every point counts at the halving
          snapshot.
        </p>
      </header>

      {/* Data-fetch failure banner — visible only when the leaderboard
          or my-points query came back rejected. */}
      {dataFetchFailed && (
        <div className="mb-5 rounded-2xl border border-amber-400/40 bg-amber-400/5 px-4 py-3 text-sm text-amber-300">
          We&apos;re having trouble loading points right now. The
          leaderboard may be incomplete — try refreshing in a moment.
        </div>
      )}

      {/* ── ZONE 1 + 2 — halving hero, standing strip ──────────── */}
      <HalvingHero />
      {me && (
        <StandingCard
          avatarUrl={me.avatarUrl}
          username={me.username}
          displayName={me.displayName}
          myPoints={myPoints}
          myRank={myRank}
          totalUsers={ranked.length}
        />
      )}

      {/* ── ZONE 3 + 4 — leaderboard (2/3) + rail (1/3) ────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-6">
        <div className="lg:col-span-2 space-y-6">
          <section aria-label="Top 25 leaderboard">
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
              <>
                <Podium podium={podium} />
                {rows.length > 0 && <RankedRows rows={rows} />}
              </>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <RankSearchSection />
          <PlaybookSection />
          <StoreTeaser />
        </div>
      </div>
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
        <div className="flex items-center gap-3 mb-1">
          <div
            className="flex items-center gap-2.5 text-green-300"
            style={{
              filter:
                "drop-shadow(0 0 5px rgba(74, 222, 128, 0.85)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.45))",
            }}
          >
            <DiamondGlyph size={18} glow={false} />
            <ParachuteIcon size={22} strokeWidth={1.6} />
            <Camera size={18} strokeWidth={1.8} />
          </div>
        </div>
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

/* ─── Zone 2: Standing card ───────────────────────────────────── */

function StandingCard({
  avatarUrl,
  username,
  displayName,
  myPoints,
  myRank,
  totalUsers,
}: {
  avatarUrl: string | null;
  username: string;
  displayName: string | null;
  myPoints: number;
  myRank: number | null;
  totalUsers: number;
}) {
  // "Top N%" chip — only shown once the viewer is actually ranked.
  const topPct =
    myRank && myRank > 0 && totalUsers > 0
      ? Math.max(1, Math.ceil((myRank / totalUsers) * 100))
      : null;
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black p-5 overflow-hidden mt-4"
      style={{
        boxShadow:
          "0 0 24px rgba(74, 222, 128, 0.18), inset 0 0 24px rgba(74, 222, 128, 0.06)",
      }}
      aria-label="Your standing"
    >
      <CornerBrackets />

      <div className="flex items-center gap-4">
        <Avatar
          src={avatarUrl}
          alt={username}
          size={64}
          className="!rounded-2xl shrink-0 ring-1 ring-green-400/40"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-[0.2em] text-green-300/70 font-bold">
            Your standing
          </div>
          <div className="font-extrabold text-lg leading-tight truncate mt-0.5">
            {displayName ?? username}
          </div>
          <div className="text-[12px] text-ink-400 truncate">
            @{username}
          </div>
          {myRank && myRank > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-[11px]">
                <Trophy size={10} className="text-yellow-300" />
                <span className="font-bold text-white tabular-nums">
                  #{myRank.toLocaleString()}
                </span>
                <span className="text-ink-400">
                  of {totalUsers.toLocaleString()}
                </span>
              </span>
              {topPct !== null && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full border border-green-400/40 bg-green-500/10 text-[11px] font-bold text-green-300 tabular-nums">
                  Top {topPct}%
                </span>
              )}
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="points-shimmer text-4xl font-extrabold text-green-400 leading-none tabular-nums">
            {formatPoints(myPoints)}
          </div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-ink-400 font-bold mt-1.5">
            Points
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Zone 3: Podium (top 3) ──────────────────────────────────── */

/** Per-medal chrome — border/glow tone, avatar ring, and the height
 *  offset that makes the champion physically taller than the
 *  runners-up (the actual "podium" read). */
const PODIUM_TONES = [
  {
    // #1 — gold
    card: "border-yellow-400/60",
    glow: "0 0 26px rgba(250, 204, 21, 0.22), inset 0 0 22px rgba(250, 204, 21, 0.06)",
    ring: "ring-yellow-400/70",
    rank: "text-yellow-400",
    rankShadow: "0 0 8px rgba(250, 204, 21, 0.7)",
  },
  {
    // #2 — silver
    card: "border-zinc-300/40",
    glow: "0 0 18px rgba(228, 228, 231, 0.14), inset 0 0 18px rgba(228, 228, 231, 0.04)",
    ring: "ring-zinc-300/60",
    rank: "text-zinc-200",
    rankShadow: "0 0 8px rgba(228, 228, 231, 0.6)",
  },
  {
    // #3 — bronze
    card: "border-amber-600/50",
    glow: "0 0 18px rgba(217, 119, 6, 0.16), inset 0 0 18px rgba(217, 119, 6, 0.05)",
    ring: "ring-amber-600/60",
    rank: "text-amber-500",
    rankShadow: "0 0 8px rgba(217, 119, 6, 0.6)",
  },
] as const;

function Podium({ podium }: { podium: RankedUser[] }) {
  if (podium.length === 0) return null;
  // Classic podium order: silver | gold | bronze. With fewer than 3
  // ranked users we just render what exists in rank order.
  const arranged =
    podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;
  return (
    <div
      className={cn(
        "grid gap-3 mb-4 items-end",
        podium.length === 3
          ? "grid-cols-3"
          : podium.length === 2
            ? "grid-cols-2"
            : "grid-cols-1"
      )}
    >
      {arranged.map((u) => {
        const rank = podium.findIndex((p) => p.id === u.id) + 1;
        const tone = PODIUM_TONES[rank - 1];
        const champion = rank === 1;
        return (
          <Link
            key={u.id}
            href={`/profile/${u.username}`}
            className={cn(
              "relative rounded-2xl border bg-gradient-to-b from-ink-900/80 to-black overflow-hidden",
              "flex flex-col items-center text-center transition-transform duration-150 hover:-translate-y-0.5",
              tone.card,
              // The champion card is taller — extra vertical padding
              // lifts the whole column since the grid is items-end.
              champion ? "px-3 pt-7 pb-6" : "px-3 pt-5 pb-4"
            )}
            style={{ boxShadow: tone.glow }}
          >
            {champion && (
              <Crown
                size={18}
                className="absolute top-2 text-yellow-400"
                style={{
                  filter: "drop-shadow(0 0 6px rgba(250, 204, 21, 0.7))",
                }}
              />
            )}
            <span
              className={cn(
                "absolute top-2 left-2.5 font-extrabold tabular-nums text-[13px]",
                tone.rank
              )}
              style={{ textShadow: tone.rankShadow }}
            >
              #{rank}
            </span>
            <Avatar
              src={u.avatarUrl}
              alt={u.username}
              size={champion ? 72 : 56}
              className={cn(
                "!rounded-2xl ring-2 mt-1",
                tone.ring,
                champion && "mt-3"
              )}
            />
            <span
              className={cn(
                "w-full truncate font-extrabold mt-2.5",
                champion ? "text-[14px]" : "text-[13px]"
              )}
            >
              @{u.username}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 font-extrabold text-green-400 tabular-nums mt-1",
                champion ? "text-[16px]" : "text-[14px]"
              )}
              style={{ textShadow: "0 0 8px rgba(74, 222, 128, 0.55)" }}
            >
              <DiamondGlyph
                size={champion ? 14 : 12}
                className="text-green-400"
                glow={false}
              />
              {formatPoints(u.points)}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/* ─── Zone 3: Ranked rows (4–25) ──────────────────────────────── */

function RankedRows({ rows }: { rows: RankedUser[] }) {
  return (
    <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
      <ul className="divide-y divide-ink-800">
        {rows.map((u, i) => (
          <li key={u.id}>
            <Link
              href={`/profile/${u.username}`}
              className="flex items-center gap-3 px-3.5 py-2.5 hover:bg-green-500/[0.04] transition-colors"
            >
              {/* Ranks here start at 4 — the podium above owns 1–3. */}
              <span className="w-8 text-center font-extrabold text-[13px] tabular-nums shrink-0 text-ink-400">
                #{i + 4}
              </span>
              <Avatar
                src={u.avatarUrl}
                alt={u.username}
                size={34}
                className="!rounded-lg shrink-0"
              />
              <span className="flex-1 min-w-0 truncate font-bold text-[13px]">
                @{u.username}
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
        ))}
      </ul>
    </div>
  );
}

/* ─── Rail: Rank search ───────────────────────────────────────── */

function RankSearchSection() {
  return (
    <section aria-label="Find your rank">
      <SectionHeader
        icon={<Search size={14} />}
        title="Find your rank"
        subtitle="Search any handle"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 p-3">
        <RankSearch />
      </div>
    </section>
  );
}

/* ─── Rail: Points Playbook ───────────────────────────────────── */

function PlaybookSection() {
  return (
    <section aria-label="Points Playbook">
      <SectionHeader
        icon={<BookOpen size={14} />}
        title="Points Playbook"
        subtitle="What earns what"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
        <div className="divide-y divide-ink-800">
          {POINTS_PLAYBOOK.map((row) => (
            <div
              key={row.action}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-green-500/[0.03] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-white truncate">
                  {row.action}
                </div>
                <div className="text-[11px] text-ink-500 mt-0.5 truncate">
                  {row.description}
                </div>
              </div>
              <span
                className="shrink-0 inline-flex items-center px-2.5 py-1 rounded-lg border border-green-400/45 bg-green-500/10 text-green-300 font-extrabold tabular-nums text-[13px]"
                style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.7)" }}
              >
                +{row.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ─── Rail: Points Store teaser ───────────────────────────────── */

function StoreTeaser() {
  return (
    <section aria-label="Points Store">
      <SectionHeader
        icon={<ShoppingBag size={14} />}
        title="Points Store"
        subtitle="Opens at the halving"
        rightBadge={<ComingSoonBadge />}
      />
      <div
        className="relative rounded-2xl border border-green-500/35 overflow-hidden"
        style={{
          background:
            "radial-gradient(ellipse 90% 55% at 50% 0%, rgba(74, 222, 128, 0.10) 0%, rgba(10, 13, 12, 0) 70%), linear-gradient(180deg, #050907 0%, #02050a 100%)",
          boxShadow: "inset 0 0 40px rgba(74, 222, 128, 0.05)",
        }}
      >
        <CornerBrackets />
        <div className="relative px-4 pt-7 pb-5 flex flex-col items-center text-center">
          <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 text-[9px] uppercase font-bold tracking-[0.18em] text-ink-400 px-1.5 py-0.5 rounded-md border border-white/10 bg-black/40">
            <Lock size={9} />
            Locked
          </div>
          <LootBox3D size={120} />
          <h3
            className="mt-5 text-[14px] font-extrabold tracking-tight text-white"
            style={{ textShadow: "0 0 10px rgba(74, 222, 128, 0.5)" }}
          >
            The Store is loading…
          </h3>
          <p className="text-[11px] text-ink-400 mt-1 max-w-[280px] leading-snug">
            Spend points on tokens, merch, events, trading cards &amp;
            perks. The vault opens at the 2028 halving snapshot.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ─── Building blocks ─────────────────────────────────────────── */

/** Section header — small icon + uppercase title + optional
 *  subtitle on the right + optional right-side badge slot. */
function SectionHeader({
  icon,
  title,
  subtitle,
  rightBadge,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  rightBadge?: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 mb-3 px-1">
      <h2 className="text-[11px] uppercase tracking-[0.2em] font-extrabold text-white inline-flex items-center gap-2">
        <span className="text-green-400">{icon}</span>
        {title}
        {rightBadge}
      </h2>
      {subtitle && (
        <span className="text-[10px] text-ink-500 italic shrink-0">
          {subtitle}
        </span>
      )}
    </div>
  );
}

/** Compact "Coming Soon" pill — re-used on the Store teaser. */
function ComingSoonBadge() {
  return (
    <span
      className="ml-1 text-[8px] uppercase font-bold tracking-[0.15em] px-1.5 py-0.5 rounded-full border border-green-400 text-green-400 bg-transparent"
      style={{
        textShadow: "0 0 6px rgba(74, 222, 128, 0.8)",
        boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
      }}
    >
      Coming Soon
    </span>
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
