// Points Parlor — desktop page (full-width layout inside AppShell's
// main column). Three visual zones, top to bottom:
//
//   1. Hero band — page title + "Your standing" card + Bitcoin
//      halving countdown card. Side-by-side at lg+; stacks below.
//   2. Two-column grid — at lg+ the middle column (2/3) carries the
//      Points Playbook then the Points Store (with 3D loot-box
//      teaser), and the right column (1/3) carries the Top 25
//      leaderboard + rank search. Below lg both columns stack.
//
// AppShell already supplies the left navigation; the right rail is
// not used by this page — we keep the leaderboard inside <main>'s
// 3-column grid so the page reads as one coherent layout at all
// breakpoints, instead of disappearing on viewports below xl where
// AppShell's right-rail slot doesn't render.
//
// The same data fetch the prior version used (resilient
// computePoints + leaderboard) is preserved; only the layout +
// chrome changed.

import Link from "next/link";
import { unstable_cache } from "next/cache";
import {
  Trophy,
  BookOpen,
  ShoppingBag,
  Coins,
  Shirt,
  Lock,
  Sparkles,
  Calendar,
  Layers,
  Camera,
  ArrowUpRight,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import {
  computePointsForUser,
  computePointsForUsers,
  formatPoints,
  POINTS_PLAYBOOK,
} from "@/lib/points";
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
  ["parlor-leaderboard"],
  { revalidate: 60 }
);

export default async function ParlorPage() {
  const me = await getCurrentUser();

  // Resilient data fetch — each Prisma call wrapped so a DB blip
  // can't 500 the entire page. Falls back to empty leaderboard +
  // 0 points and continues rendering the rest of the chrome.
  let ranked: RankedUser[] = [];
  let dataFetchFailed = false;
  try {
    ranked = await getRankedLeaderboard();
  } catch (err) {
    console.error("[/parlor] leaderboard fetch failed:", err);
    dataFetchFailed = true;
  }
  const top = ranked.slice(0, 25);
  const myRank = me ? ranked.findIndex((u) => u.id === me.id) + 1 : null;
  let myPoints = 0;
  if (me) {
    try {
      myPoints = await computePointsForUser(me.id);
    } catch (err) {
      console.error("[/parlor] my-points fetch failed:", err);
      dataFetchFailed = true;
    }
  }

  return (
    <div className="pb-10">
      {/* ── PAGE HEADER ────────────────────────────────────────── */}
      <header className="mb-6">
        <h1 className="text-3xl font-extrabold tracking-tight flex items-center gap-2.5">
          <Trophy size={28} className="text-green-400" />
          Points Parlor
        </h1>
        <p className="text-sm text-ink-400 mt-1.5">
          Build, post, host, refer — earn points toward the airdrop.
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

      {/* ── HERO BAND — standing + halving side by side ────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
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
        <HalvingCard />
      </div>

      {/* ── TWO-COLUMN GRID — Playbook+Store / Leaderboard ─────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* MIDDLE — Playbook + Store */}
        <div className="lg:col-span-2 space-y-6">
          <PlaybookSection />
          <StoreSection />
        </div>

        {/* RIGHT — Leaderboard + Search */}
        <div className="space-y-6">
          <LeaderboardSection top={top} />
          <RankSearchSection />
        </div>
      </div>
    </div>
  );
}

/* ─── Hero: Standing card ─────────────────────────────────────── */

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
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black p-5 overflow-hidden"
      style={{
        boxShadow:
          "0 0 24px rgba(74, 222, 128, 0.18), inset 0 0 24px rgba(74, 222, 128, 0.06)",
      }}
      aria-label="Your standing"
    >
      {/* Decorative bracket marks — game-style HUD corners. */}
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
            <div className="inline-flex items-center gap-1.5 mt-2 px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-[11px]">
              <Trophy size={10} className="text-yellow-300" />
              <span className="font-bold text-white tabular-nums">
                #{myRank.toLocaleString()}
              </span>
              <span className="text-ink-400">
                of {totalUsers.toLocaleString()}
              </span>
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div
            className="points-shimmer text-4xl font-extrabold text-green-400 leading-none tabular-nums"
          >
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

/* ─── Hero: Halving card ──────────────────────────────────────── */

function HalvingCard() {
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black p-5 overflow-hidden"
      style={{
        boxShadow:
          "0 0 24px rgba(74, 222, 128, 0.18), inset 0 0 24px rgba(74, 222, 128, 0.06)",
      }}
      aria-label="Bitcoin halving airdrop countdown"
    >
      <CornerBrackets />

      <div className="flex items-center justify-between gap-3 mb-3.5">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-green-400/60 bg-green-500/10 px-2.5 py-1">
          <BitcoinGlyph size={13} className="text-green-400" />
          <span
            className="text-[11px] uppercase tracking-[0.18em] font-extrabold text-green-300"
            style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.7)" }}
          >
            Bitcoin Halving 2028
          </span>
        </div>
        <div
          className="flex items-center gap-2.5 shrink-0 text-green-300"
          style={{
            filter:
              "drop-shadow(0 0 5px rgba(74, 222, 128, 0.85)) drop-shadow(0 0 10px rgba(74, 222, 128, 0.45))",
          }}
        >
          <DiamondGlyph size={18} glow={false} />
          <ParachuteIcon size={20} strokeWidth={1.6} />
          <Camera size={18} strokeWidth={1.8} />
        </div>
      </div>

      <CountdownClock variant="bitcoin" />

      <p className="text-[11px] text-ink-400 mt-3 leading-snug">
        Points snapshot at the halving. Earn now, redeem on epoch.
      </p>
    </section>
  );
}

/* ─── Middle: Points Playbook ─────────────────────────────────── */

function PlaybookSection() {
  return (
    <section aria-label="Points Playbook">
      <SectionHeader
        icon={<BookOpen size={14} />}
        title="Points Playbook"
        subtitle="Every action on Sigma earns points"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
        <div className="divide-y divide-ink-800">
          {POINTS_PLAYBOOK.map((row) => (
            <div
              key={row.action}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-green-500/[0.03] transition-colors"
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

/* ─── Middle: Points Store with 3D loot box ───────────────────── */

function StoreSection() {
  return (
    <section aria-label="Points Store">
      <SectionHeader
        icon={<ShoppingBag size={14} />}
        title="Points Store"
        subtitle="Five redemption tracks at launch"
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
        {/* Hero — 3D loot box centered above the reward grid. */}
        <div className="relative px-6 pt-8 pb-4 flex flex-col items-center text-center">
          <LootBox3D size={170} />
          <div
            className="absolute top-3 left-3 inline-flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-[0.2em] text-ink-400 px-2 py-1 rounded-md border border-white/10 bg-black/40"
          >
            <Lock size={10} />
            Locked
          </div>
          <h3
            className="mt-6 text-lg font-extrabold tracking-tight text-white"
            style={{ textShadow: "0 0 12px rgba(74, 222, 128, 0.5)" }}
          >
            The Store is loading…
          </h3>
          <p className="text-[12px] text-ink-400 mt-1 max-w-md leading-snug">
            Spend points on real-world rewards. The vault opens at the
            2028 halving snapshot.
          </p>
        </div>

        {/* Reward grid — five redemption tracks. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-4 pt-2">
          <RewardTile
            icon={<Coins size={14} className="text-green-300" />}
            title="Tokens"
            subtitle="SOL, USDC, partners"
          />
          <RewardTile
            icon={<Shirt size={14} className="text-pink-300" />}
            title="Merch"
            subtitle="Sigma drops & swag"
          />
          <RewardTile
            icon={<Calendar size={14} className="text-purple-300" />}
            title="Events"
            subtitle="Token-gated rooms & dinners"
          />
          <RewardTile
            icon={<Layers size={14} className="text-blue-300" />}
            title="Trading cards"
            subtitle="Limited-edition collectibles"
          />
          <RewardTile
            icon={<Sparkles size={14} className="text-yellow-300" />}
            title="Special perks"
            subtitle="Early access, priority features"
            full
          />
        </div>
      </div>
    </section>
  );
}

/* ─── Right: Leaderboard ──────────────────────────────────────── */

function LeaderboardSection({
  top,
}: {
  top: Array<{
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    points: number;
  }>;
}) {
  return (
    <section aria-label="Top 25 leaderboard">
      <SectionHeader
        icon={<Trophy size={14} />}
        title="Top 25"
        subtitle="Updates every minute"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
        {top.length === 0 ? (
          <div className="px-6 py-12 text-center text-ink-400 text-sm">
            No engagement yet — be the first.
          </div>
        ) : (
          <ul className="divide-y divide-ink-800">
            {top.map((u, i) => (
              <li key={u.id}>
                <Link
                  href={`/profile/${u.username}`}
                  className="flex items-center gap-2.5 px-3 py-2 hover:bg-green-500/[0.04] transition-colors"
                >
                  <RankBadge rank={i + 1} />
                  <Avatar
                    src={u.avatarUrl}
                    alt={u.username}
                    size={32}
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
        )}
      </div>
    </section>
  );
}

/* ─── Right: Rank search ──────────────────────────────────────── */

function RankSearchSection() {
  return (
    <section aria-label="Find your rank">
      <SectionHeader
        icon={<ArrowUpRight size={14} />}
        title="Find your rank"
        subtitle="Search any handle"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 p-3">
        <RankSearch />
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

/** Compact "Coming Soon" pill — re-used on the Store section. */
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

/** Reward tile — used in the Store grid. `full` spans both columns
 *  on the 2-col grid for the odd-one-out fifth track. */
function RewardTile({
  icon,
  title,
  subtitle,
  full = false,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  full?: boolean;
}) {
  return (
    <div
      className={
        "rounded-xl border border-ink-700 bg-ink-900/40 px-3 py-2 transition-colors hover:border-green-400/35 " +
        (full ? "sm:col-span-2" : "")
      }
    >
      <div className="flex items-center gap-1.5 text-[13px] font-bold text-white">
        {icon}
        {title}
      </div>
      <div className="text-[11px] text-ink-400 mt-0.5">{subtitle}</div>
    </div>
  );
}

/** Rank badge — colored differently for top-3 vs everyone else. */
function RankBadge({ rank }: { rank: number }) {
  const tone =
    rank === 1
      ? "text-yellow-400"
      : rank === 2
        ? "text-zinc-200"
        : rank === 3
          ? "text-amber-600"
          : "text-ink-400";
  return (
    <span
      className={`w-7 text-center font-extrabold text-[13px] tabular-nums shrink-0 ${tone}`}
      style={
        rank <= 3
          ? { textShadow: "0 0 6px rgba(255, 220, 130, 0.5)" }
          : undefined
      }
    >
      #{rank}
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
