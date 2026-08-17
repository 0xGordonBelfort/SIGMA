"use client";

// SyndicatesBoard — the Syndicates tab on /communities: a competitive
// leaderboard of 3–8 member verified-only crews ranked by combined PnL.
//
// Structure follows the founder's FOMO "Clans" reference (2026-08-17):
// title + New chip + timeframe pills (24H/7D/30D/ALL), a one-line
// descriptor, the Top 3 as a grid of larger square-art cards (info
// stacked BELOW the art, not overlaid), a "Your rank" strip, then the
// rest of the field as a flat dense list — rank · art · name over
// "members" · full-precision green PnL over a tiny member-avatar
// cluster. All of it in Sigma's ink/green language: CommunityArt tiles,
// MEDAL_TONES ranks (the /leaderboard family recipe, redeclared locally
// per the house pattern), house Avatar stacks and mono tabular money.
//
// 7D is the canonical ranking window per the spec; the other windows are
// deterministic derivations (see pnlForTimeframe) so switching re-ranks
// believably. A podium at all is a deliberate, founder-directed departure
// from the other boards' "deliberately not a podium" rule — Syndicates
// only.

import { useMemo, useState } from "react";
import { Medal, Plus, Swords, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { CommunitySpark } from "@/components/communities/CommunitySpark";
import {
  formatPnlUsd,
  pnlForTimeframe,
  SYNDICATE_MAX_MEMBERS,
  SYNDICATE_TIMEFRAMES,
  type SyndicateTimeframe,
  type SyndicateVM,
} from "@/lib/syndicates/demo";

// Same tones as /leaderboard, DiamondLeaderboardPanel and the callout
// board (gold / silver / bronze); drop is the icon-glow variant since
// textShadow can't reach an SVG stroke.
const MEDAL_TONES = [
  { rank: "text-yellow-400", shadow: "0 0 8px rgba(250, 204, 21, 0.7)", drop: "drop-shadow(0 0 5px rgba(250,204,21,0.55))" },
  { rank: "text-zinc-200", shadow: "0 0 8px rgba(228, 228, 231, 0.6)", drop: "drop-shadow(0 0 5px rgba(228,228,231,0.4))" },
  { rank: "text-amber-500", shadow: "0 0 8px rgba(217, 119, 6, 0.6)", drop: "drop-shadow(0 0 5px rgba(217,119,6,0.5))" },
] as const;

const GREEN_GLOW = { textShadow: "0 0 10px rgba(74,222,128,0.45)" } as const;
const ROSE_GLOW = { textShadow: "0 0 10px rgba(251,113,133,0.3)" } as const;

function pnlClasses(value: number, isNew: boolean) {
  return isNew
    ? "text-ink-300"
    : value >= 0
      ? "text-green-300"
      : "text-rose-300";
}

function pnlGlow(value: number, isNew: boolean) {
  return isNew ? undefined : value >= 0 ? GREEN_GLOW : ROSE_GLOW;
}

/** Overlapping member avatar cluster (square-rounded house Avatar). */
function MemberStack({
  syndicate,
  size = 16,
  max = 3,
  ringClass = "ring-ink-900",
}: {
  syndicate: SyndicateVM;
  size?: number;
  max?: number;
  ringClass?: string;
}) {
  const shown = syndicate.members.slice(0, max);
  const extra = syndicate.members.length - shown.length;
  return (
    <span className="flex items-center" aria-hidden>
      {shown.map((m, i) => (
        <span
          key={m.handle}
          className={cn("relative block", i > 0 && "-ml-1.5")}
          style={{ zIndex: shown.length - i }}
        >
          <Avatar
            src={m.avatarUrl}
            alt={m.displayName}
            size={size}
            className={cn("ring-2", ringClass)}
          />
        </span>
      ))}
      {extra > 0 && (
        <span
          className={cn(
            "-ml-1.5 grid place-items-center rounded-md bg-ink-700 font-bold text-ink-200 ring-2",
            ringClass
          )}
          style={{ width: size, height: size, fontSize: Math.max(7, size * 0.44) }}
        >
          {extra}+
        </span>
      )}
    </span>
  );
}

function NewChip() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-green-400/50 bg-green-500/10 px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.15em] text-green-300">
      New
    </span>
  );
}

function MembersLine({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-ink-500">
      <Users size={11} strokeWidth={2.5} />
      {count} members
    </span>
  );
}

/* ── Top-3 card — square art, info stacked below (reference grammar) ── */
function PodiumCard({
  s,
  rank,
  value,
  tfLabel,
}: {
  s: SyndicateVM;
  rank: 1 | 2 | 3;
  value: number;
  tfLabel: string;
}) {
  const medal = MEDAL_TONES[rank - 1];
  const isNew = s.isLocal === true;
  return (
    <article
      className="group relative min-w-0 rounded-2xl border border-ink-700 bg-ink-800 p-3 transition-all duration-200 ease-out will-change-transform hover:-translate-y-1 hover:border-green-400/40 hover:shadow-[0_18px_44px_-18px_rgba(0,0,0,0.8),0_0_18px_-8px_rgba(74,222,128,0.18)]"
      aria-label={`#${rank} — ${s.name}`}
    >
      {/* Square-rounded graphic with rank + members chips */}
      <div className="relative aspect-square overflow-hidden rounded-xl bg-black ring-1 ring-ink-700">
        <div className="absolute inset-0 transition-transform duration-300 ease-out group-hover:scale-[1.05]">
          <CommunityArt
            ticker={s.artSeed}
            motif={s.motif}
            hue={s.hue}
            imageUrl={null}
            tag="podium"
          />
        </div>
        <CommunitySpark ticker={s.artSeed} change24hPct={s.pnl7dPct} />
        <span
          className={cn(
            "absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[11px] font-extrabold backdrop-blur-md",
            medal.rank
          )}
          style={{ filter: medal.drop }}
        >
          <Medal size={12} strokeWidth={2.5} />#{rank}
        </span>
        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur-md">
          <Users size={10} strokeWidth={2.5} />
          {s.members.length}/{SYNDICATE_MAX_MEMBERS}
        </span>
      </div>

      {/* Identity + money, off the art */}
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5">
        <h3 className="min-w-0 truncate text-[15px] font-extrabold leading-tight tracking-tight text-white">
          {s.name}
        </h3>
        {isNew && <NewChip />}
      </div>
      <div className="mt-0.5">
        <MembersLine count={s.members.length} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[9px] font-extrabold uppercase tracking-[0.16em] text-ink-500">
            {tfLabel} PnL
          </div>
          <div
            className={cn(
              "mt-0.5 truncate font-mono text-[16.5px] font-extrabold leading-none tabular-nums",
              pnlClasses(value, isNew)
            )}
            style={pnlGlow(value, isNew)}
          >
            {formatPnlUsd(value)}
          </div>
        </div>
        <MemberStack syndicate={s} size={18} max={4} ringClass="ring-ink-800" />
      </div>
    </article>
  );
}

/* ── Flat list row — ranks 4+ (reference density) ─────────────────────── */
function BoardRow({
  s,
  rank,
  value,
}: {
  s: SyndicateVM;
  rank: number;
  value: number;
}) {
  const isNew = s.isLocal === true;
  return (
    <li>
      <div className="flex items-center gap-3 rounded-xl px-2.5 py-2 transition-colors hover:bg-white/[0.04]">
        <span className="w-7 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500">
          {rank}.
        </span>
        <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[9px] bg-black ring-1 ring-ink-700">
          <CommunityArt
            ticker={s.artSeed}
            motif={s.motif}
            hue={s.hue}
            imageUrl={null}
            tag="lb"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[13.5px] font-bold text-white">
              {s.name}
            </span>
            {isNew && <NewChip />}
          </span>
          <span className="mt-0.5 block">
            <MembersLine count={s.members.length} />
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span
            className={cn(
              "block font-mono text-[13px] font-extrabold tabular-nums",
              pnlClasses(value, isNew)
            )}
            style={pnlGlow(value, isNew)}
          >
            {formatPnlUsd(value)}
          </span>
          <span className="mt-1 flex justify-end">
            <MemberStack syndicate={s} size={16} max={3} />
          </span>
        </span>
      </div>
    </li>
  );
}

/* ── The board ────────────────────────────────────────────────────────── */
export function SyndicatesBoard({
  syndicates,
  onCreate,
}: {
  /** Already-merged (demo + locally created) list — any order. */
  syndicates: SyndicateVM[];
  onCreate: () => void;
}) {
  const [tf, setTf] = useState<SyndicateTimeframe>("7d");
  const tfLabel =
    SYNDICATE_TIMEFRAMES.find((t) => t.key === tf)?.label ?? "7D";

  const ranked = useMemo(
    () =>
      syndicates
        .map((s) => ({ s, value: pnlForTimeframe(s, tf) }))
        .sort((a, b) => b.value - a.value),
    [syndicates, tf]
  );
  const podium = ranked.slice(0, 3);
  const rest = ranked.slice(3);

  // "Your rank" — the best-placed syndicate created in this browser.
  const yourIndex = ranked.findIndex((r) => r.s.isLocal);
  const yours = yourIndex >= 0 ? ranked[yourIndex] : null;

  if (ranked.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
        <Swords size={32} className="text-ink-400" />
        <h2 className="font-semibold text-white">No Syndicates yet</h2>
        <p className="max-w-sm text-sm text-ink-400">
          Form a crew of 3–8 Verified Badge holders and climb the combined
          PnL leaderboard together.
        </p>
        <button
          type="button"
          onClick={onCreate}
          className="mt-1 inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
        >
          <Plus size={15} strokeWidth={2.5} />
          Create Syndicate
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[920px]">
      {/* Head — title + New chip + timeframe pills */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-[20px] font-black leading-none tracking-tight text-white">
          Syndicates
        </h2>
        <NewChip />
        <span className="flex-1" />
        <div
          role="tablist"
          aria-label="PnL timeframe"
          className="inline-flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-850 p-1"
        >
          {SYNDICATE_TIMEFRAMES.map((t) => {
            const active = t.key === tf;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTf(t.key)}
                className={cn(
                  "h-7 rounded-lg px-2.5 font-mono text-[11px] font-extrabold tracking-wide transition",
                  active
                    ? "bg-ink-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.04)]"
                    : "text-ink-400 hover:bg-ink-800/40 hover:text-white"
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-1.5 max-w-[62ch] text-[12.5px] leading-snug text-ink-400">
        Syndicates are crews of 3–8 Verified traders who ride together —
        ranked by everyone&apos;s combined profit and loss.
      </p>

      {/* Top 3 — larger square-art cards */}
      <div className="mt-4 grid grid-cols-1 gap-3 min-[640px]:grid-cols-3">
        {podium.map((r, i) => (
          <PodiumCard
            key={r.s.id}
            s={r.s}
            rank={(i + 1) as 1 | 2 | 3}
            value={r.value}
            tfLabel={tfLabel}
          />
        ))}
      </div>

      {/* Your rank strip */}
      <div className="mt-3 flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/60 px-3 py-2.5">
        <Avatar src={null} alt="You" size={32} />
        <span className="min-w-0 flex-1">
          <span className="block text-[10.5px] font-bold uppercase tracking-wide text-ink-400">
            Your rank
          </span>
          <span className="mt-px block font-mono text-[13px] font-extrabold tabular-nums text-white">
            # {yours ? yourIndex + 1 : "–"}
          </span>
        </span>
        {yours ? (
          <span className="shrink-0 text-right">
            <span className="block text-[10.5px] font-bold uppercase tracking-wide text-ink-400">
              PnL
            </span>
            <span
              className={cn(
                "mt-px block font-mono text-[13px] font-extrabold tabular-nums",
                pnlClasses(yours.value, yours.s.isLocal === true)
              )}
            >
              {formatPnlUsd(yours.value)}
            </span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-green-500 px-3.5 text-[12px] font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
          >
            <Plus size={13} strokeWidth={2.5} />
            Start one
          </button>
        )}
      </div>

      {/* The rest of the field — flat dense list */}
      {rest.length > 0 && (
        <ol className="mt-2 space-y-0.5">
          {rest.map((r, i) => (
            <BoardRow key={r.s.id} s={r.s} rank={i + 4} value={r.value} />
          ))}
        </ol>
      )}
    </div>
  );
}
