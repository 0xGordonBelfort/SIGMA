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

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Coins, Crown, Plus, Swords, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PAYOUT_MIN_VERIFIED,
  verifiedMemberCount,
  type FratBoardRowVM,
} from "@/lib/frats/demo";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { Avatar } from "@/components/ui/Avatar";
import { CommunityArt } from "@/components/communities/CommunityArt";
import {
  formatPnlUsd,
  payoutsMonthUsd,
  pct24hFor,
  pnlForTimeframe,
  SYNDICATE_TIMEFRAMES,
  volumePoolUsdAt,
  type SyndicateTimeframe,
  type SyndicateVM,
} from "@/lib/syndicates/demo";

// Same gold/silver/bronze family as /leaderboard, DiamondLeaderboardPanel
// and the callout board. crownGlow is a double drop-shadow (dark seat +
// color halo) for the podium crowns — filter, since textShadow can't
// reach an SVG; textGlow is the matching placement-text treatment.
const MEDAL_TONES = [
  {
    rank: "text-yellow-400",
    label: "1ST",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(250,204,21,0.6))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(250,204,21,0.6)",
  },
  {
    rank: "text-zinc-200",
    label: "2ND",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(228,228,231,0.5))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(228,228,231,0.5)",
  },
  {
    rank: "text-amber-500",
    label: "3RD",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(217,119,6,0.55))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(217,119,6,0.55)",
  },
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

/** No P&L was ever read for this row (a server frat — no P&L pipeline
 *  yet): its 0 is a placeholder, so the row prints "— PNL", takes the
 *  neutral money grammar (no "New" chip) and is never crowned on it. */
function isUntracked(s: FratBoardRowVM) {
  return s.pnlUntracked === true;
}

/** The PNL figure, or "—" when it was never measured. */
function pnlText(s: FratBoardRowVM, value: number) {
  return isUntracked(s) ? "\u2014" : formatPnlUsd(value);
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
            // !rounded-[3px]: Avatar's inline borderRadius has an 8px
            // floor, which rounds a 16px avatar into a circle — the
            // !important class wins over the inline style (the house
            // override pattern, see DiamondLeaderboardPanel's
            // !rounded-lg) and keeps the cluster square-rounded.
            className={cn("!rounded-[3px] ring-2", ringClass)}
          />
        </span>
      ))}
      {extra > 0 && (
        <span
          className={cn(
            "-ml-1.5 grid place-items-center rounded-[3px] bg-ink-700 font-bold text-ink-200 ring-2",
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

/** Ticker-style 24h delta beside a row's PNL. Kills the parent money
 *  glow (textShadow inherits) so a red day never wears a green halo. */
function Delta24h({ s, isNew }: { s: SyndicateVM; isNew: boolean }) {
  if (isNew) {
    return (
      <span
        className="ml-1.5 text-[11px] font-semibold text-ink-500"
        style={{ textShadow: "none" }}
      >
        —
      </span>
    );
  }
  const pct = pct24hFor(s);
  const up = pct >= 0;
  return (
    <span
      className={cn(
        "ml-1.5 text-[11px] font-extrabold tabular-nums",
        up ? "text-green-300" : "text-rose-300"
      )}
      style={{ textShadow: "none" }}
      title="24h change"
    >
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%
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

/* ── Live 0.15% volume pool box — elongated, ticking (founder v3) ─────
 * Value derives from the wall clock every ~900ms (volumePoolUsdAt), so
 * it ticks up in real time and lands on the same figure for every
 * viewer. Renders nothing while gated off (the viewer's demo switch) —
 * and on the server/first client render, so SSR and hydration always
 * agree. */
function VolumePoolBox({ demo }: { demo: boolean }) {
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => {
    const update = () => setValue(volumePoolUsdAt(Date.now(), demo));
    update();
    const id = setInterval(update, 900);
    return () => clearInterval(id);
  }, [demo]);
  if (value == null) return null;
  return (
    <div className="flex min-w-[300px] flex-1 items-center gap-3 rounded-xl bg-green-500/[0.08] px-3.5 py-2 ring-1 ring-inset ring-green-400/25">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
        <Activity size={15} />
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 font-mono text-[9px] font-extrabold uppercase tracking-[0.16em] text-green-300/80">
          0.15% Volume Pool
          <span className="inline-flex items-center gap-1 rounded-full border border-green-400/40 bg-green-500/[0.07] px-1.5 py-px text-[8px] text-green-300">
            <span
              className="h-1 w-1 rounded-full bg-green-400 motion-safe:animate-pulse"
              style={{ boxShadow: "0 0 6px rgba(74,222,128,0.9)" }}
            />
            LIVE
          </span>
        </span>
        <span className="mt-0.5 flex items-baseline gap-2">
          <span
            className="font-mono text-[17px] font-extrabold leading-none tabular-nums text-green-300"
            style={{ textShadow: "0 0 12px rgba(74,222,128,0.5)" }}
          >
            ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          <span className="truncate text-[10px] font-semibold text-ink-400">
            split 50/50 · Callouts &amp; Frats
          </span>
        </span>
      </span>
    </div>
  );
}

/* ── Leaderboard row — ranks 1–3 wear the hollow crown + placement
      mark in the rank cell (founder v3: no separate Top-3 section);
      4+ keep the plain numeral. ─────────────────────────────────────── */
function BoardRow({
  s,
  rank,
  value,
  demo,
}: {
  s: FratBoardRowVM;
  rank: number;
  value: number;
  /** The viewer's demo switch — the mock cast's Verified attestation. */
  demo: boolean;
}) {
  const isNew = s.isLocal === true;
  // The neutral (unmeasured) money grammar: a fresh local crew, or a row
  // whose P&L was never read. Only a local crew wears the "New" chip.
  const neutral = isNew || isUntracked(s);
  const medal = rank <= 3 && !isUntracked(s) ? MEDAL_TONES[rank - 1] : null;
  return (
    <li>
      <Link
        href={`/sq/${s.id}`}
        className="flex items-center gap-3 py-2.5 pl-3.5 pr-4 transition-colors hover:bg-green-500/[0.04]"
      >
        {medal ? (
          <span
            className={cn(
              "flex w-10 shrink-0 flex-col items-center",
              medal.rank
            )}
          >
            <Crown
              size={16}
              strokeWidth={2.25}
              aria-hidden
              style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
            />
            <span
              className="mt-0.5 text-[9.5px] font-black italic leading-none tracking-[0.14em]"
              style={{ textShadow: medal.textGlow }}
            >
              {medal.label}
            </span>
          </span>
        ) : (
          <span className="w-10 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500">
            {rank}.
          </span>
        )}
        <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
          <CommunityArt
            ticker={s.artSeed}
            motif={s.motif}
            hue={s.hue}
            imageUrl={s.imageUrl ?? null}
            tag="lb"
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="min-w-0 truncate text-[13.5px] font-bold text-white">
              {s.name}
            </span>
            {verifiedMemberCount(s.members, demo) >= PAYOUT_MIN_VERIFIED && (
              <span
                title={`Payouts eligible — ${PAYOUT_MIN_VERIFIED}+ Verified members`}
                className="inline-flex shrink-0 items-center text-green-400"
              >
                <HollowCheckSeal size={14} strokeWidth={2.5} />
              </span>
            )}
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
              pnlClasses(value, neutral)
            )}
            style={pnlGlow(value, neutral)}
          >
            {/* "PNL" rides INSIDE the money span so it is pixel-identical
                in size, font and color to the amount (founder spec). */}
            {pnlText(s, value)} PNL
            <Delta24h s={s} isNew={neutral} />
          </span>
          <span className="mt-1 flex justify-end">
            <MemberStack syndicate={s} size={16} max={3} ringClass="ring-ink-800" />
          </span>
        </span>
      </Link>
    </li>
  );
}

/* ── The board ────────────────────────────────────────────────────────── */
export function SyndicatesBoard({
  syndicates,
  onCreate,
}: {
  /** Already-merged (demo + locally created + server) list — any order. */
  syndicates: FratBoardRowVM[];
  onCreate: () => void;
}) {
  const [tf, setTf] = useState<SyndicateTimeframe>("7d");
  const demo = useDemoMode();
  const payoutsUsd = payoutsMonthUsd(demo);

  const ranked = useMemo(
    () =>
      syndicates
        .map((s) => ({ s, value: pnlForTimeframe(s, tf) }))
        // Unmeasured rows sit below every measured one (stable among
        // themselves) — a placeholder 0 never outranks a real figure.
        .sort(
          (a, b) =>
            Number(isUntracked(a.s)) - Number(isUntracked(b.s)) ||
            b.value - a.value
        ),
    [syndicates, tf]
  );

  // "My Syndicate" — the viewer's own (best-ranked locally created) crew,
  // surfaced above the board. Hidden entirely when they aren't in one.
  const mineIndex = ranked.findIndex((r) => r.s.isLocal);
  const mine = mineIndex >= 0 ? ranked[mineIndex] : null;

  if (ranked.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-[720px] flex-col items-center justify-center gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 py-16 text-center">
        <Swords size={32} className="text-ink-400" />
        <h2 className="font-semibold text-white">No Frats yet</h2>
        <p className="max-w-sm text-sm text-ink-400">
          Register your team and climb the combined PnL leaderboard —
          payouts unlock at {PAYOUT_MIN_VERIFIED} Verified members.
        </p>
        <button
          type="button"
          onClick={onCreate}
          className="mt-1 inline-flex h-10 items-center gap-1.5 rounded-full bg-green-500 px-5 text-sm font-bold text-black transition-all duration-150 will-change-transform hover:-translate-y-px hover:bg-green-400 active:scale-[0.97]"
        >
          <Plus size={15} strokeWidth={2.5} />
          Create Frat
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[960px]">
      {/* Head — title + New chip + timeframe pills (founder v3: the money
          boxes live on their own row below, so the head stays airy). */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-[20px] font-black leading-none tracking-tight text-white">
          Sigma Frats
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
        Frats ride together — every crew boards and accumulates combined
        P&amp;L. Payouts unlock at {PAYOUT_MIN_VERIFIED} Verified Matrix
        members.
      </p>

      {/* Money row — Total Payouts bubble + the live volume-pool box
          stretching beside it (founder v3). */}
      <div className="mt-3.5 flex flex-wrap items-stretch gap-3">
        {payoutsUsd != null && (
          <div className="inline-flex items-center gap-2.5 rounded-xl bg-green-500/[0.08] px-3.5 py-2 ring-1 ring-inset ring-green-400/25">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
              <Coins size={15} />
            </span>
            <span>
              <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.16em] text-green-300/80">
                Total Frat Payouts
              </span>
              <span className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className="font-mono text-[17px] font-extrabold leading-none tabular-nums text-green-300"
                  style={{ textShadow: "0 0 12px rgba(74,222,128,0.5)" }}
                >
                  ${payoutsUsd.toLocaleString("en-US")}
                </span>
                <span className="text-[10px] font-semibold text-ink-400">
                  this month
                </span>
              </span>
            </span>
          </div>
        )}
        <VolumePoolBox demo={demo} />
      </div>

      {/* My Frat — the viewer's crew, seated right above the field. */}
      {mine && (
        <section className="mt-3.5" aria-label="My Frat">
          <Link
            href={`/sq/${mine.s.id}`}
            className="flex items-center gap-3 rounded-2xl border border-green-400/40 bg-green-500/[0.07] px-3.5 py-3 transition-colors hover:bg-green-500/[0.1]"
          >
            <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[6px] bg-black ring-1 ring-ink-700">
              <CommunityArt
                ticker={mine.s.artSeed}
                motif={mine.s.motif}
                hue={mine.s.hue}
                imageUrl={mine.s.imageUrl ?? null}
                tag="lb"
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-[14px] font-extrabold tracking-tight text-white">
                  {mine.s.name}
                </span>
                {verifiedMemberCount(mine.s.members, demo) >= PAYOUT_MIN_VERIFIED && (
                  <span
                title={`Payouts eligible — ${PAYOUT_MIN_VERIFIED}+ Verified members`}
                className="inline-flex shrink-0 items-center text-green-400"
              >
                    <HollowCheckSeal size={14} strokeWidth={2.5} />
                  </span>
                )}
                {mine.s.isLocal && <NewChip />}
              </span>
              <span className="mt-0.5 block">
                <MembersLine count={mine.s.members.length} />
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block font-mono text-[10px] font-extrabold uppercase tracking-[0.14em] text-green-300">
                Rank #{mineIndex + 1}
              </span>
              <span
                className={cn(
                  "mt-0.5 block font-mono text-[13px] font-extrabold tabular-nums",
                  pnlClasses(mine.value, mine.s.isLocal === true || isUntracked(mine.s))
                )}
                style={pnlGlow(mine.value, mine.s.isLocal === true || isUntracked(mine.s))}
              >
                {pnlText(mine.s, mine.value)} PNL
              </span>
            </span>
          </Link>
        </section>
      )}

      {/* The board — ONE standard leaderboard, all ranks (founder v3: no
          separate Top-3 section; the crowns live in the rank cells). */}
      <ol className="mt-3.5 overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700">
        {ranked.map((r, i) => (
          <BoardRow key={r.s.id} s={r.s} rank={i + 1} value={r.value} demo={demo} />
        ))}
      </ol>
    </div>
  );
}
