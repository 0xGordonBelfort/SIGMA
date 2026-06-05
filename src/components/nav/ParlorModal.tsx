"use client";

// Points Parlor modal — premium single-column variant. Same six
// sections the desktop page carries, restacked for the narrow phone-
// frame footprint shared by the Live Room modal (520px × 96vh):
//
//   1. Standing card (avatar + big glowing points number + rank chip)
//   2. Bitcoin halving countdown
//   3. Top 25 leaderboard
//   4. Find-a-user rank search
//   5. Points Playbook
//   6. Points Store (with a mini 3D loot box teaser)
//
// Visual polish over the prior modal:
//   - Cards use the same hero-style green-glow chrome as the desktop
//     page (radial gradient, inset glow, HUD-style corner brackets)
//     so the modal reads as "the Parlor in compact form" rather than
//     a separate-looking surface.
//   - Big points number uses the shared `.points-shimmer` keyframe
//     so it pulses subtly (same animation the desktop standing card
//     uses).
//   - Playbook + Store are open-by-default (no CollapsibleSection
//     wrapper) — the modal is a quick-glance surface and hiding
//     content behind chevrons added friction.
//   - Store carries a 110px LootBox3D so the user still gets the
//     game-y hook on mobile.
//
// Leaderboard is fetched on first open and cached for the session.
// Mounted via createPortal to <body> so it sits above every other
// surface (live room, etc.) regardless of parent transform context.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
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
  X,
  Loader2,
} from "lucide-react";
import { POINTS_PLAYBOOK, formatPoints } from "@/lib/points";
import { CountdownClock } from "@/app/(app)/parlor/CountdownClock";
import { RankSearch } from "@/app/(app)/parlor/RankSearch";
import { ParachuteIcon } from "@/app/(app)/parlor/ParachuteIcon";
import { Avatar } from "@/components/ui/Avatar";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { LootBox3D } from "@/components/ui/LootBox3D";

interface ParlorModalProps {
  open: boolean;
  onClose: () => void;
  /** Viewer's points balance — already in the PTS pill so we don't
   *  refetch on open. */
  points: number;
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}

interface LeaderboardEntry {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  points: number;
}
interface LeaderboardResponse {
  top: LeaderboardEntry[];
  totalUsers: number;
  me: { rank: number | null; points: number | null } | null;
}

export function ParlorModal({
  open,
  onClose,
  points,
  username,
  displayName,
  avatarUrl,
}: ParlorModalProps) {
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(
    null
  );
  const [loading, setLoading] = useState(false);

  // Lazy fetch on first open; session-cached.
  useEffect(() => {
    if (!open) return;
    if (leaderboard) return;
    let cancelled = false;
    setLoading(true);
    fetch("/api/points/leaderboard?limit=25")
      .then((res) => res.json())
      .then((data: LeaderboardResponse) => {
        if (!cancelled) setLeaderboard(data);
      })
      .catch(() => {
        /* network error / not signed in — section renders empty */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, leaderboard]);

  // Esc to close + body scroll lock.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  if (typeof document === "undefined") return null;

  const myRank = leaderboard?.me?.rank ?? null;
  const totalUsers = leaderboard?.totalUsers ?? null;

  const modal = (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-label="Points Parlor"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close Points Parlor"
        onClick={onClose}
        className="absolute inset-0 bg-black/75 backdrop-blur-sm cursor-default"
      />

      {/* Modal frame — same 520px × 96vh shell shared across the
          Live Room modal and other Sigma overlays. */}
      <div
        className="relative w-full max-w-[520px] rounded-3xl border border-green-500/25 bg-ink-800 overflow-hidden flex flex-col"
        style={{
          maxWidth: 520,
          height: "min(960px, 96vh)",
          boxShadow:
            "0 24px 80px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(74, 222, 128, 0.18), 0 0 40px -8px rgba(74, 222, 128, 0.25)",
        }}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-ink-800">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight flex items-center gap-2">
              <Trophy size={20} className="text-green-400" />
              Points Parlor
            </h2>
            <p className="text-[11px] text-ink-400 mt-0.5">
              Build, post, host, refer — earn toward the airdrop.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-white/[0.04] border border-white/10 text-ink-200 hover:bg-white/10 hover:border-white/25 hover:text-white hover:scale-105 active:scale-95 transition-all duration-150 shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable body — sections stack in reading priority:
            standing → halving → leaderboard → search → playbook →
            store. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
          <div className="space-y-4">
            <StandingCard
              avatarUrl={avatarUrl ?? null}
              username={username}
              displayName={displayName ?? null}
              myPoints={points}
              myRank={myRank}
              totalUsers={totalUsers}
            />
            <HalvingCard />
            <LeaderboardBlock
              loading={loading}
              top={leaderboard?.top ?? []}
              onLinkClick={onClose}
            />
            <SearchBlock />
            <PlaybookBlock />
            <StoreBlock />
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

/* ─── Standing card ───────────────────────────────────────────── */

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
  totalUsers: number | null;
}) {
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black p-4 overflow-hidden"
      style={{
        boxShadow:
          "0 0 18px rgba(74, 222, 128, 0.18), inset 0 0 18px rgba(74, 222, 128, 0.06)",
      }}
    >
      <CornerBrackets />
      <div className="flex items-center gap-3">
        <Avatar
          src={avatarUrl}
          alt={username}
          size={56}
          className="!rounded-2xl shrink-0 ring-1 ring-green-400/40"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-[0.2em] text-green-300/70 font-bold">
            Your standing
          </div>
          <div className="font-extrabold text-base leading-tight truncate mt-0.5">
            {displayName ?? username}
          </div>
          <div className="text-[12px] text-ink-400 truncate">
            @{username}
          </div>
          {myRank != null && totalUsers != null && (
            <div className="inline-flex items-center gap-1.5 mt-1.5 px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-[11px]">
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
          <div className="points-shimmer text-3xl font-extrabold text-green-400 leading-none tabular-nums">
            {formatPoints(myPoints)}
          </div>
          <div className="text-[9px] uppercase tracking-[0.2em] text-ink-400 font-bold mt-1.5">
            Points
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─── Halving card ────────────────────────────────────────────── */

function HalvingCard() {
  return (
    <section
      className="relative rounded-2xl border border-green-500/45 bg-gradient-to-br from-[#0a1410] via-black to-black p-4 overflow-hidden"
      style={{
        boxShadow:
          "0 0 18px rgba(74, 222, 128, 0.18), inset 0 0 18px rgba(74, 222, 128, 0.06)",
      }}
    >
      <CornerBrackets />
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-green-400/60 bg-green-500/10 px-2 py-0.5">
          <BitcoinGlyph size={11} className="text-green-400" />
          <span
            className="text-[10px] uppercase tracking-[0.18em] font-extrabold text-green-300"
            style={{ textShadow: "0 0 5px rgba(74, 222, 128, 0.7)" }}
          >
            Bitcoin Halving 2028
          </span>
        </div>
        <div
          className="flex items-center gap-2 shrink-0 text-green-300"
          style={{
            filter:
              "drop-shadow(0 0 4px rgba(74, 222, 128, 0.85)) drop-shadow(0 0 8px rgba(74, 222, 128, 0.45))",
          }}
        >
          <DiamondGlyph size={16} glow={false} />
          <ParachuteIcon size={16} strokeWidth={1.8} />
          <Camera size={15} strokeWidth={1.8} />
        </div>
      </div>
      <CountdownClock variant="bitcoin" size="sm" />
    </section>
  );
}

/* ─── Leaderboard ─────────────────────────────────────────────── */

function LeaderboardBlock({
  loading,
  top,
  onLinkClick,
}: {
  loading: boolean;
  top: LeaderboardEntry[];
  onLinkClick: () => void;
}) {
  return (
    <section>
      <ModalSectionHeader
        icon={<Trophy size={12} />}
        title="Top 25"
        subtitle="Updates every minute"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 size={20} className="animate-spin text-ink-400" />
          </div>
        ) : top.length === 0 ? (
          <div className="px-6 py-10 text-center text-ink-400 text-[13px]">
            No engagement yet — be the first.
          </div>
        ) : (
          <ul className="divide-y divide-ink-800">
            {top.map((u, i) => (
              <li key={u.id}>
                <Link
                  href={`/profile/${u.username}`}
                  onClick={onLinkClick}
                  className="flex items-center gap-2.5 px-3 py-2 hover:bg-green-500/[0.04] transition-colors"
                >
                  <RankBadge rank={i + 1} />
                  <Avatar
                    src={u.avatarUrl}
                    alt={u.username}
                    size={30}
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

/* ─── Find your rank ──────────────────────────────────────────── */

function SearchBlock() {
  return (
    <section>
      <ModalSectionHeader
        icon={<ArrowUpRight size={12} />}
        title="Find your rank"
        subtitle="Search any handle"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 p-3">
        <RankSearch />
      </div>
    </section>
  );
}

/* ─── Points Playbook ─────────────────────────────────────────── */

function PlaybookBlock() {
  return (
    <section>
      <ModalSectionHeader
        icon={<BookOpen size={12} />}
        title="Points Playbook"
        subtitle="What earns what"
      />
      <div className="rounded-2xl border border-ink-700 bg-black/40 overflow-hidden">
        <div className="divide-y divide-ink-800">
          {POINTS_PLAYBOOK.map((row) => (
            <div
              key={row.action}
              className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-green-500/[0.03] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-[12px] font-bold text-white truncate">
                  {row.action}
                </div>
                <div className="text-[10px] text-ink-500 mt-0.5 truncate">
                  {row.description}
                </div>
              </div>
              <span
                className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-md border border-green-400/45 bg-green-500/10 text-green-300 font-extrabold tabular-nums text-[12px]"
                style={{ textShadow: "0 0 5px rgba(74, 222, 128, 0.7)" }}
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

/* ─── Points Store ────────────────────────────────────────────── */

function StoreBlock() {
  return (
    <section>
      <ModalSectionHeader
        icon={<ShoppingBag size={12} />}
        title="Points Store"
        subtitle="Five tracks at launch"
        rightBadge={<ComingSoonBadge />}
      />
      <div
        className="relative rounded-2xl border border-green-500/35 overflow-hidden"
        style={{
          background:
            "radial-gradient(ellipse 90% 60% at 50% 0%, rgba(74, 222, 128, 0.10) 0%, rgba(10, 13, 12, 0) 70%), linear-gradient(180deg, #050907 0%, #02050a 100%)",
        }}
      >
        <CornerBrackets />
        <div className="relative px-4 pt-7 pb-3 flex flex-col items-center text-center">
          <div
            className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 text-[9px] uppercase font-bold tracking-[0.18em] text-ink-400 px-1.5 py-0.5 rounded-md border border-white/10 bg-black/40"
          >
            <Lock size={9} />
            Locked
          </div>
          <LootBox3D size={110} />
          <h3
            className="mt-5 text-[14px] font-extrabold tracking-tight text-white"
            style={{ textShadow: "0 0 10px rgba(74, 222, 128, 0.5)" }}
          >
            The Store is loading…
          </h3>
          <p className="text-[11px] text-ink-400 mt-1 max-w-[280px] leading-snug">
            Spend points on real-world rewards. Vault opens at the
            2028 halving snapshot.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-1.5 p-3 pt-1">
          <MiniRewardTile
            icon={<Coins size={12} className="text-green-300" />}
            title="Tokens"
          />
          <MiniRewardTile
            icon={<Shirt size={12} className="text-pink-300" />}
            title="Merch"
          />
          <MiniRewardTile
            icon={<Calendar size={12} className="text-purple-300" />}
            title="Events"
          />
          <MiniRewardTile
            icon={<Layers size={12} className="text-blue-300" />}
            title="Cards"
          />
          <MiniRewardTile
            icon={<Sparkles size={12} className="text-yellow-300" />}
            title="Perks"
            full
          />
        </div>
      </div>
    </section>
  );
}

/* ─── Shared building blocks ──────────────────────────────────── */

function ModalSectionHeader({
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
    <div className="flex items-baseline justify-between gap-3 mb-2 px-1">
      <h3 className="text-[10px] uppercase tracking-[0.2em] font-extrabold text-white inline-flex items-center gap-1.5">
        <span className="text-green-400">{icon}</span>
        {title}
        {rightBadge}
      </h3>
      {subtitle && (
        <span className="text-[9px] text-ink-500 italic shrink-0">
          {subtitle}
        </span>
      )}
    </div>
  );
}

function ComingSoonBadge() {
  return (
    <span
      className="ml-1 text-[7px] uppercase font-bold tracking-[0.15em] px-1.5 py-0.5 rounded-full border border-green-400 text-green-400 bg-transparent"
      style={{
        textShadow: "0 0 5px rgba(74, 222, 128, 0.8)",
        boxShadow: "0 0 5px rgba(74, 222, 128, 0.45)",
      }}
    >
      Coming Soon
    </span>
  );
}

function MiniRewardTile({
  icon,
  title,
  full = false,
}: {
  icon: React.ReactNode;
  title: string;
  full?: boolean;
}) {
  return (
    <div
      className={
        "rounded-lg border border-ink-700 bg-ink-900/40 px-2 py-1.5 transition-colors hover:border-green-400/35 " +
        (full ? "col-span-2" : "")
      }
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-white">
        {icon}
        {title}
      </div>
    </div>
  );
}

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

function CornerBrackets() {
  const base =
    "pointer-events-none absolute w-2.5 h-2.5 border-green-400/55";
  return (
    <>
      <span className={`${base} top-2 left-2 border-t border-l`} />
      <span className={`${base} top-2 right-2 border-t border-r`} />
      <span className={`${base} bottom-2 left-2 border-b border-l`} />
      <span className={`${base} bottom-2 right-2 border-b border-r`} />
    </>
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
