"use client";

// Points Parlor modal — opens when the user taps the glowing green
// PTS pill in the AccountSwitcherFooter. Two-column desktop layout
// that ties Sigma's points system to Bitcoin halving culture:
//
//   ┌─────────────────────────────┬───────────────────┐
//   │ CENTER COLUMN               │ RIGHT COLUMN      │
//   │  • Profile card             │  • Points         │
//   │  • Bitcoin halving airdrop  │     Playbook      │
//   │  • Top 25 leaderboard       │  • Points Store   │
//   │  • Find a user search       │     (Coming Soon) │
//   └─────────────────────────────┴───────────────────┘
//
// On viewports below `lg` (1024px) the layout collapses to a
// single column with the right-column cards stacked under the
// leaderboard.
//
// Leaderboard data is fetched from `/api/points/leaderboard?limit=25`
// on first open and cached in component state — no refetch on
// re-open within the same session unless the modal is unmounted.
// User search uses the existing `<RankSearch>` client component
// (which calls `/api/points/search`).
//
// Mounted via createPortal to document.body so it sits above every
// other surface (live room modal, presale panel, etc.) regardless
// of the parent's transform / containing-block context.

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
  X,
  Loader2,
} from "lucide-react";
import { POINTS_PLAYBOOK, formatPoints } from "@/lib/points";
import { CountdownClock } from "@/app/(app)/parlor/CountdownClock";
import { RankSearch } from "@/app/(app)/parlor/RankSearch";
import { ParachuteIcon } from "@/app/(app)/parlor/ParachuteIcon";
import { Card } from "@/components/ui/Card";
import { Avatar } from "@/components/ui/Avatar";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";

interface ParlorModalProps {
  open: boolean;
  onClose: () => void;
  /** Viewer's points balance — same value already passed to the
   *  PTS pill so we don't have to refetch on open. */
  points: number;
  /** Viewer identity for the standing card at the top. */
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
  // Leaderboard fetch — runs the first time the modal is opened.
  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (leaderboard) return; // already fetched this session
    let cancelled = false;
    setLoading(true);
    fetch("/api/points/leaderboard?limit=25")
      .then((res) => res.json())
      .then((data: LeaderboardResponse) => {
        if (!cancelled) setLeaderboard(data);
      })
      .catch(() => {
        // Network error / not signed in — leave leaderboard null and
        // the section will render its own empty state.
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
        className="absolute inset-0 bg-black/70 backdrop-blur-sm cursor-default"
      />

      {/* Modal frame — matches the Live Room modal exactly:
            • max-w-[520px]  (phone-shaped portrait frame)
            • height: min(960px, 96vh)
            • same border + box-shadow + rounded-3xl
          All Sigma modals are standardizing on this footprint, so
          opening the Parlor from the green PTS pill feels like
          opening any other room overlay. The 2-column desktop
          layout the page uses can't fit at 520px wide, so the
          modal collapses to a single scrollable column with the
          right-column cards (Playbook, Store) stacked at the
          bottom under the search box. */}
      <div
        className="relative w-full max-w-[520px] rounded-3xl border border-ink-600 bg-black overflow-hidden flex flex-col"
        style={{
          maxWidth: 520,
          height: "min(960px, 96vh)",
          boxShadow:
            "0 24px 60px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(74, 222, 128, 0.15)",
        }}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 lg:px-7 pt-4 pb-3 border-b border-ink-700/60">
          <div>
            <h2 className="text-xl lg:text-2xl font-extrabold tracking-tight flex items-center gap-2">
              <Trophy size={22} className="text-green-400" /> Points Parlor
            </h2>
            <p className="text-[11px] text-ink-400 mt-0.5">
              Build, post, host, refer — earn points toward the airdrop.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="h-9 w-9 rounded-full inline-flex items-center justify-center bg-ink-900 border border-ink-700 hover:bg-ink-800 text-white transition shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable body — single-column stack to fit the narrow
            phone-frame footprint shared with the Live Room modal.
            Sections stack in reading order: standing → halving →
            leaderboard → search → playbook → store. The /parlor
            page keeps the wider 2-column layout for desktop deep-
            linkers; this is the modal's compact variant. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
          <div className="space-y-4">
              {/* Profile card */}
              <Card className="p-4 border border-ink-600">
                <div className="flex items-center gap-3">
                  <Avatar
                    src={avatarUrl ?? null}
                    alt={username}
                    size={56}
                    className="!rounded-2xl"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-[10px] text-ink-400 font-bold uppercase tracking-widest">
                      Your standing
                    </div>
                    <div className="font-bold text-base truncate">
                      {displayName ?? username}
                    </div>
                    <div className="text-[12px] text-ink-400 truncate">
                      @{username}
                    </div>
                    {myRank != null && totalUsers != null && (
                      <div className="text-[11px] text-ink-300 mt-0.5">
                        Rank{" "}
                        <span className="font-bold text-white tabular-nums">
                          #{myRank.toLocaleString()}
                        </span>{" "}
                        of {totalUsers.toLocaleString()}
                      </div>
                    )}
                  </div>
                  <div className="text-right">
                    <div
                      className="text-3xl font-extrabold text-green-400 leading-none tabular-nums"
                      style={{
                        textShadow:
                          "0 0 8px rgba(74, 222, 128, 0.85), 0 0 16px rgba(74, 222, 128, 0.5)",
                      }}
                    >
                      {formatPoints(points)}
                    </div>
                    <div className="text-[9px] uppercase tracking-widest text-ink-400 font-bold mt-1">
                      Points
                    </div>
                  </div>
                </div>
              </Card>

              {/* Bitcoin Halving Airdrop — orange Bitcoin theme */}
              <BitcoinHalvingCard />

              {/* Leaderboard — Top 25 */}
              <section>
                <div className="flex items-baseline justify-between gap-3 mb-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-300 flex items-center gap-2">
                    <Trophy size={12} /> Top 25
                  </h3>
                  <span className="text-[10px] text-ink-400 italic">
                    Updates every minute
                  </span>
                </div>
                <div className="rounded-2xl border border-ink-600 overflow-hidden">
                  <div className="flex items-center gap-3 px-3 py-2 bg-ink-900/60 border-b border-ink-700 text-[9px] font-bold uppercase tracking-widest text-ink-400">
                    <span className="w-7 text-center">#</span>
                    <span className="w-9" />
                    <span className="flex-1">User</span>
                    <span>Points</span>
                  </div>
                  {loading ? (
                    <div className="flex justify-center py-12">
                      <Loader2
                        size={20}
                        className="animate-spin text-ink-400"
                      />
                    </div>
                  ) : leaderboard?.top.length ? (
                    leaderboard.top.map((u, i) => (
                      <Link
                        key={u.id}
                        href={`/profile/${u.username}`}
                        onClick={onClose}
                        className="flex items-center gap-3 px-3 py-2 hover:bg-ink-800/60 transition border-b border-ink-700 last:border-0"
                      >
                        <span
                          className={
                            "w-7 text-center font-extrabold text-[13px] tabular-nums " +
                            (i === 0
                              ? "text-yellow-400"
                              : i === 1
                                ? "text-zinc-200"
                                : i === 2
                                  ? "text-amber-700"
                                  : "text-ink-400")
                          }
                          style={
                            i < 3
                              ? {
                                  textShadow:
                                    "0 0 6px rgba(255, 220, 130, 0.5)",
                                }
                              : undefined
                          }
                        >
                          #{i + 1}
                        </span>
                        <Avatar
                          src={u.avatarUrl}
                          alt={u.username}
                          size={32}
                          className="!rounded-xl"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-[13px] truncate">
                            @{u.username}
                          </div>
                        </div>
                        <div
                          className="font-bold text-[13px] text-green-400 tabular-nums"
                          style={{
                            textShadow:
                              "0 0 6px rgba(74, 222, 128, 0.6)",
                          }}
                        >
                          {formatPoints(u.points)}
                        </div>
                      </Link>
                    ))
                  ) : (
                    <div className="px-6 py-10 text-center text-ink-400 text-[13px]">
                      No engagement yet — be the first.
                    </div>
                  )}
                </div>
              </section>

              {/* Find a user — search box. */}
              <section>
                <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-300 mb-2">
                  Find your rank
                </h3>
                <RankSearch />
              </section>

              {/* Points Playbook — collapsible. Header row carries
                  the same uppercase label + icon; chevron on the
                  right toggles the body. */}
              <CollapsibleSection
                header={
                  <div className="text-[11px] font-bold uppercase tracking-widest text-ink-300 flex items-center gap-2">
                    <BookOpen size={11} /> Points Playbook
                  </div>
                }
              >
                <div className="rounded-2xl border border-ink-600 px-3 py-2 space-y-1.5">
                  {POINTS_PLAYBOOK.map((row) => (
                    <div
                      key={row.action}
                      className="flex items-center justify-between gap-2 text-[12px] py-0.5"
                    >
                      <span className="text-ink-200 truncate">
                        {row.action}
                      </span>
                      <span
                        className="font-extrabold text-green-400 tabular-nums shrink-0"
                        style={{
                          textShadow: "0 0 5px rgba(74, 222, 128, 0.7)",
                        }}
                      >
                        +{row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </CollapsibleSection>

              {/* Points Store — collapsible, "Coming Soon" badge
                  stays inside the header so it's still visible
                  when the section is closed. */}
              <CollapsibleSection
                header={
                  <div className="text-[11px] font-bold uppercase tracking-widest text-ink-300 flex items-center gap-2">
                    <ShoppingBag size={11} /> Points Store
                    <span
                      className="text-[8px] uppercase font-bold tracking-wide px-1.5 py-0.5 rounded-full border border-green-400 text-green-400 bg-transparent"
                      style={{
                        textShadow: "0 0 6px rgba(74, 222, 128, 0.8)",
                        boxShadow: "0 0 6px rgba(74, 222, 128, 0.45)",
                      }}
                    >
                      Coming Soon
                    </span>
                  </div>
                }
              >
                <Card className="p-3 border border-ink-600 bg-gradient-to-b from-ink-900/30 to-black/60 relative">
                  <div className="absolute top-3 right-3 inline-flex items-center gap-1.5 text-[9px] uppercase font-bold tracking-widest text-ink-400">
                    <Lock size={9} />
                    Locked
                  </div>
                  <p className="text-[12px] text-ink-200 pr-16 mb-3">
                    Spend points on real-world rewards. Five redemption
                    tracks at launch:
                  </p>
                  <div className="space-y-1.5">
                    <RewardTile
                      icon={<Coins size={12} className="text-green-300" />}
                      title="Tokens"
                      subtitle="SOL, USDC, partner tokens"
                    />
                    <RewardTile
                      icon={<Shirt size={12} className="text-pink-300" />}
                      title="Merch"
                      subtitle="Sigma drops & swag"
                    />
                    <RewardTile
                      icon={
                        <Calendar size={12} className="text-purple-300" />
                      }
                      title="Exclusive events"
                      subtitle="Token-gated rooms & founder dinners"
                    />
                    <RewardTile
                      icon={<Layers size={12} className="text-blue-300" />}
                      title="Trading cards"
                      subtitle="Limited-edition Sigma collectibles"
                    />
                    <RewardTile
                      icon={
                        <Sparkles size={12} className="text-yellow-300" />
                      }
                      title="Special perks"
                      subtitle="Early access, priority features"
                    />
                  </div>
                </Card>
              </CollapsibleSection>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}

/* ─── Bitcoin Halving Airdrop card ─────────────────────────────────
 * Sized to match the profile-standing card above it. Green-glow
 * chrome matches the rest of the app's points identity. Header is
 * just the "Bitcoin Halving 2028" chip on the left and two icon
 * marks on the right (parachute = airdrop, camera = snapshot at
 * the halving epoch). Explanatory copy was removed — the icons +
 * countdown carry the meaning without any text to read. */
function BitcoinHalvingCard() {
  return (
    <section
      className="relative rounded-2xl border border-green-500/55 bg-black/80 p-4"
      style={{
        boxShadow:
          "0 0 14px rgba(74, 222, 128, 0.20), inset 0 0 14px rgba(74, 222, 128, 0.06)",
      }}
    >
      {/* Header row — chip on the left, icons on the right. */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-green-400/60 bg-green-500/10 px-2 py-0.5">
          <BitcoinGlyph size={11} className="text-green-400" />
          <span
            className="text-[10px] uppercase tracking-widest font-extrabold text-green-300"
            style={{
              textShadow: "0 0 5px rgba(74, 222, 128, 0.7)",
            }}
          >
            Bitcoin Halving 2028
          </span>
        </div>
        {/* Three-icon group — Sigma diamond, parachute (airdrop),
            camera (snapshot). All three share the same green tint
            and a matching soft drop-shadow glow applied via the
            parent's filter so they read as one icon family. */}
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

      {/* Larger countdown digits — `size="sm"` (text-2xl) so the
          numbers pop without the card growing taller than the
          standing card above it. */}
      <CountdownClock variant="bitcoin" size="sm" />
    </section>
  );
}

/* ─── Compact reward tile (Points Store) ───────────────────────── */
function RewardTile({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/40 px-2.5 py-2">
      <div className="flex items-center gap-1.5 text-[12px] font-bold text-white">
        {icon}
        {title}
      </div>
      <div className="text-[10px] text-ink-400 mt-0.5">{subtitle}</div>
    </div>
  );
}

/* ─── Bitcoin ₿ glyph (inline SVG, no extra deps) ──────────────── */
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
