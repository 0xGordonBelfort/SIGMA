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
import { Coins, Crown, Plus, Swords, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { CommunitySpark } from "@/components/communities/CommunitySpark";
import {
  formatPnlUsd,
  payoutsMonthUsd,
  pct24hFor,
  pnlForTimeframe,
  SYNDICATE_MAX_MEMBERS,
  SYNDICATE_TIMEFRAMES,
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
            // !rounded-[4px]: Avatar's inline borderRadius has an 8px
            // floor, which rounds a 16px avatar into a circle — the
            // !important class wins over the inline style (the house
            // override pattern, see DiamondLeaderboardPanel's
            // !rounded-lg) and keeps the cluster square-rounded.
            className={cn("!rounded-[4px] ring-2", ringClass)}
          />
        </span>
      ))}
      {extra > 0 && (
        <span
          className={cn(
            "-ml-1.5 grid place-items-center rounded-[4px] bg-ink-700 font-bold text-ink-200 ring-2",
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

/* ── Top-3 card — square art, info stacked below (reference grammar) ── */
function PodiumCard({
  s,
  rank,
  value,
}: {
  s: SyndicateVM;
  rank: 1 | 2 | 3;
  value: number;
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
            imageUrl={s.imageUrl ?? null}
            tag="podium"
          />
        </div>
        <CommunitySpark ticker={s.artSeed} change24hPct={s.pnl7dPct} />
        {/* Placement mark — big tilted solid crown over bold "1ST/2ND/3RD"
            (founder-upgraded from the old boxed medal chip): floating on
            the art, seated by a dark drop-shadow + medal halo. */}
        <span
          className={cn(
            "pointer-events-none absolute left-2.5 top-2.5 flex flex-col items-start",
            medal.rank
          )}
        >
          {/* Hollow crown (outline only, founder pass 9) + italic-black
              placement type — the premium broadcast-graphics cut. */}
          <Crown
            size={30}
            strokeWidth={2}
            aria-hidden
            style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
          />
          <span
            className="ml-[3px] mt-1 text-[15px] font-black italic leading-none tracking-[0.16em]"
            style={{ textShadow: medal.textGlow }}
          >
            {medal.label}
          </span>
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
      {/* Money in the row grammar (founder: same style as the lower
          leaderboard rows) — "PNL" inside the money span so it is
          pixel-identical to the amount, 24h delta beside it, avatar
          cluster beneath. No micro-label: the rows carry none and the
          timeframe pills already name the window. */}
      <div className="mt-2">
        <div
          className={cn(
            "truncate font-mono text-[16.5px] font-extrabold leading-none tabular-nums",
            pnlClasses(value, isNew)
          )}
          style={pnlGlow(value, isNew)}
        >
          {formatPnlUsd(value)} PNL
          <Delta24h s={s} isNew={isNew} />
        </div>
        <div className="mt-2">
          <MemberStack syndicate={s} size={18} max={4} ringClass="ring-ink-800" />
        </div>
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
      <div className="flex items-center gap-3 py-2.5 pl-3.5 pr-4 transition-colors hover:bg-green-500/[0.04]">
        <span className="w-7 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500">
          {rank}.
        </span>
        <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[9px] bg-black ring-1 ring-ink-700">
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
            {/* "PNL" rides INSIDE the money span so it is pixel-identical
                in size, font and color to the amount (founder spec). */}
            {formatPnlUsd(value)} PNL
            <Delta24h s={s} isNew={isNew} />
          </span>
          <span className="mt-1 flex justify-end">
            <MemberStack syndicate={s} size={16} max={3} ringClass="ring-ink-800" />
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

  const ranked = useMemo(
    () =>
      syndicates
        .map((s) => ({ s, value: pnlForTimeframe(s, tf) }))
        .sort((a, b) => b.value - a.value),
    [syndicates, tf]
  );
  const podium = ranked.slice(0, 3);
  const rest = ranked.slice(3);

  // "My Syndicate" — the viewer's own (best-ranked locally created) crew,
  // surfaced in its own section at the top of the tab. Hidden entirely
  // when they aren't in one.
  const mineIndex = ranked.findIndex((r) => r.s.isLocal);
  const mine = mineIndex >= 0 ? ranked[mineIndex] : null;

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
    <div className="mx-auto w-full max-w-[1080px]">
      {/* My Syndicate — the viewer's crew, rank and PNL (viewer-strip
          green grammar from the diamond leaderboard). */}
      {mine && (
        <section className="mb-5" aria-label="My Syndicate">
          <div className="mb-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-ink-300">
            My Syndicate
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-green-400/40 bg-green-500/[0.07] px-3.5 py-3">
            <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-[9px] bg-black ring-1 ring-ink-700">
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
                  pnlClasses(mine.value, mine.s.isLocal === true)
                )}
                style={pnlGlow(mine.value, mine.s.isLocal === true)}
              >
                {formatPnlUsd(mine.value)} PNL
              </span>
            </span>
          </div>
        </section>
      )}

      {/* Head — title + New chip + timeframe pills */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-[20px] font-black leading-none tracking-tight text-white">
          Sigma Syndicates
        </h2>
        <NewChip />
        <span className="flex-1" />
        {/* Total payouts bubble — mock figure (payoutsMonthUsd, demo/dev
            only) in the BagWork hero-money grammar. */}
        {payoutsMonthUsd() != null && (
          <div className="inline-flex items-center gap-2.5 rounded-xl bg-green-500/[0.08] px-3.5 py-2 ring-1 ring-inset ring-green-400/25">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
              <Coins size={15} />
            </span>
            <span>
              <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.16em] text-green-300/80">
                Total Syndicate Payouts
              </span>
              <span className="mt-0.5 flex items-baseline gap-1.5">
                <span
                  className="font-mono text-[17px] font-extrabold leading-none tabular-nums text-green-300"
                  style={{ textShadow: "0 0 12px rgba(74,222,128,0.5)" }}
                >
                  ${payoutsMonthUsd()!.toLocaleString("en-US")}
                </span>
                <span className="text-[10px] font-semibold text-ink-400">
                  this month
                </span>
              </span>
            </span>
          </div>
        )}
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

      {/* Founder layout v2 (2026-08-17): the Top 3 stack VERTICALLY on
          the left — 1st on top, then 2nd, then 3rd — with the rest of the
          field (ranks 4+) to their right in the standard bordered
          leaderboard panel (the DiamondLeaderboardPanel shell). Collapses
          back to one column under 880px. */}
      <div className="mt-4 grid grid-cols-1 items-start gap-5 min-[880px]:grid-cols-[minmax(270px,330px)_minmax(0,1fr)]">
        <div className="grid gap-4">
          {podium.map((r, i) => (
            <PodiumCard
              key={r.s.id}
              s={r.s}
              rank={(i + 1) as 1 | 2 | 3}
              value={r.value}
            />
          ))}
        </div>
        {rest.length > 0 && (
          <ol className="overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 divide-y divide-ink-700">
            {rest.map((r, i) => (
              <BoardRow key={r.s.id} s={r.s} rank={i + 4} value={r.value} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
