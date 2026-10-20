"use client";

// LiveTokensModule — dock module: the most active fair-launch tokens, drawn
// in THE MIDDLE COLUMN'S CARD GRAMMAR (founder 2026-10-09): a square token
// icon with its metrics beside it, NOT terminal rectangles.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT CHANGED, AND WHY IT IS A DATA-SHAPE DECISION RATHER THAN CSS
// ─────────────────────────────────────────────────────────────────────────────
// This module used to render the Terminal board's TerminalTokenRow bubbles.
// Those moved to TerminalModule.tsx — along with the entire Fast Buy flow,
// which is a trading control and belongs with the trading view. This file
// keeps its ID (`live-tokens`), its title, and its data; only the row changed.
//
// ⚠️ THE TWO ROWS CONSUME DIFFERENT SHAPES, so "render like the middle column"
// could not be done by pointing this module at that component:
//
//   middle column  TokenRow  ← BoardToken: DexScreener market rows keyed
//                              `chain:address`, carrying liquidityUsd, chain,
//                              chainLabel, dexUrl and a `sample` flag.
//   this module              ← LaunchCardData from /api/launchpad/live: SIGMA
//                              launch rows keyed by MINT, carrying
//                              phase / bonding / creator — and carrying no
//                              liquidityUsd and no chainLabel at all.
//
// THE CHOICE MADE, AND WHY: a dock-local row in the SAME VISUAL GRAMMAR,
// not an adapter onto TokenRow's props.
//   • An adapter would have to MANUFACTURE the BoardToken fields this payload
//     does not have — a `chainLabel` string, a `liquidityUsd`, a `key` in
//     another surface's `chain:address` spelling — to satisfy a type whose
//     renderer ignores most of them. Inventing fields to pass a type check is
//     how a fabricated figure gets a seat on a money surface.
//   • TokenRow's onOpen hands back a BoardToken; this view has to route by
//     MINT to the Terminal's ?v2= trade view. The adapter would have to be
//     reversed again on the way out.
//   • TokenRow could not be changed to accept the launch shape — it is the
//     middle column's row and was outside this pass's file ownership.
//   • So the GRAMMAR is shared instead of the component: ./DockListRow holds
//     the geometry (measured off CollectionsModule's row, the founder's
//     reference for this style) and every dock list view draws from it. One
//     definition, four views, no invented fields.
//
// ⚠️ NO CHAIN BADGE — A STANDING FOUNDER DECISION, FLAGGED NOT OVERRIDDEN.
// TokenRow.tsx:43 records it: "NO CHAIN BADGE, BY FOUNDER DECISION
// (2026-08-28) ... the whole point is FOMO-style trading where you don't care
// what chain the token is on. No full words, no icons." These launch rows DO
// carry a real `chain` (serializeForCard stamps it from the column), so a
// chain mark was available and is deliberately absent: adopting the card
// style means adopting its absences. The tension between "card style" and
// "the card style has no chain mark" was reported to the founder rather than
// settled here.
//
// ─────────────────────────────────────────────────────────────────────────────
// FAIL CLOSED, AND WHERE THE ZEROES COME FROM
// ─────────────────────────────────────────────────────────────────────────────
// ⚠️ serializeForCard COLLAPSES NULL TO 0 on the wire: `marketCapUsd:
// row.marketCapUsd ? Number(...) : 0` and the same for change24h. So an
// unindexed market cap arrives here as the number 0, which money() would
// happily print as "$0.00" — a confident claim that a live token is
// worthless. This view therefore treats a non-positive market cap as UNKNOWN
// and hands money() a null, so it withholds an em dash.
//
// The 24h change gets the same treatment, with the trade-off stated: exactly
// 0 is indistinguishable on this wire from "never indexed", and a genuinely
// flat token reading "—" is a smaller lie than an unindexed one reading
// "+0.00%". The real fix is serialize.ts preserving null the way it already
// does for athUsd / diamondReward / heartCount; that file was outside this
// pass and the narrowing is recorded rather than worked around silently.
//
// DATA (UNCHANGED): /api/launchpad/live?kind=fair (volume-desc,
// createdAt-desc — the same ordering /dex renders). Polled on a 45s interval
// through a module-level shared cache (the useSolUsd pattern): N mounted
// consumers produce at most ONE fetch per window, and one interval runs while
// ANY consumer is mounted. `useLiveLaunches` stays exported from THIS path —
// TokensModule and PresalesModule both ride it.

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import { compactMoney, pct } from "@/lib/marketplace/money";
import {
  DockEmptyState,
  DockErrorBanner,
  DockListHeader,
  DockListRow,
  DockRowArt,
  DockRowSkeleton,
  DockSampleBanner,
} from "./DockListRow";

const REFRESH_MS = 45_000;
/** Rows drawn. The card row is a third the height of the old terminal
 *  bubble, so the same column holds far more of them; the dock scrolls
 *  internally past this. */
const MAX_CARDS = 12;
/* The hardcoded `QUICK_BUY_USD = 100` that used to sit here is gone with the
   Fast Buy flow, which moved to TerminalModule.tsx. It "mirrored
   TerminalBoard's toolbar initial value" — itself a hardcoded 100 that never
   read the saved setting — so this module once displayed AND SPENT $100 no
   matter what the user saved. The one store is src/lib/quickbuy.ts and the
   only dock view that spends now reads it there. */

/* ── shared module cache (one fetch per window across all mounts) ── */

interface CacheState {
  launches: LaunchCardData[] | null;
  /** True only when a load failed AND we have no previous good list —
   *  a failed refresh keeps serving the stale list instead. */
  failed: boolean;
}

/** Feed kind — the dock's Tokens tile rides "fair", Pre-Sales rides
 *  "presale". One cache + one poller PER KIND, shared by every consumer. */
export type LiveFeedKind = "fair" | "presale";

interface KindState {
  cache: CacheState;
  fetchedAt: number;
  inflight: Promise<void> | null;
  timer: ReturnType<typeof setInterval> | null;
  listeners: Set<(s: CacheState) => void>;
}

const feeds = new Map<LiveFeedKind, KindState>();
function feed(kind: LiveFeedKind): KindState {
  let f = feeds.get(kind);
  if (!f) {
    f = {
      cache: { launches: null, failed: false },
      fetchedAt: 0,
      inflight: null,
      timer: null,
      listeners: new Set(),
    };
    feeds.set(kind, f);
  }
  return f;
}

async function fetchLaunches(kind: LiveFeedKind): Promise<LaunchCardData[] | null> {
  try {
    const res = await fetch(`/api/launchpad/live?kind=${kind}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { launches?: LaunchCardData[] };
    return Array.isArray(body.launches) ? body.launches : null;
  } catch {
    return null;
  }
}

function refresh(kind: LiveFeedKind): Promise<void> {
  const f = feed(kind);
  if (!f.inflight) {
    f.inflight = fetchLaunches(kind)
      .then((launches) => {
        if (launches !== null) {
          f.cache = { launches, failed: false };
          f.fetchedAt = Date.now();
        } else {
          f.cache = {
            launches: f.cache.launches,
            failed: f.cache.launches === null,
          };
        }
        for (const notify of f.listeners) notify(f.cache);
      })
      .finally(() => {
        f.inflight = null;
      });
  }
  return f.inflight;
}

/** Shared live-launch feed for the dock (module-scoped cache + 1 poller for
 *  every mounted consumer). Exported so the Tokens / Pre-Sales / Terminal
 *  modules ride the SAME real feed instead of rendering fixtures. */
export function useLiveLaunches(
  kind: LiveFeedKind = "fair"
): CacheState & { retry: () => void } {
  const [state, setState] = useState<CacheState>(() => feed(kind).cache);

  useEffect(() => {
    const f = feed(kind);
    f.listeners.add(setState);
    setState(f.cache);
    if (f.timer === null) {
      f.timer = setInterval(() => void refresh(kind), REFRESH_MS);
    }
    if (f.cache.launches === null || Date.now() - f.fetchedAt >= REFRESH_MS) {
      void refresh(kind);
    }
    return () => {
      f.listeners.delete(setState);
      if (f.listeners.size === 0 && f.timer !== null) {
        clearInterval(f.timer);
        f.timer = null;
      }
    };
  }, [kind]);

  return { ...state, retry: () => void refresh(kind) };
}

/* ── rows ─────────────────────────────────────────────────────── */

/** One card row's content, drained of the API's zero-for-null habit.
 *  Built here rather than inline so the un-collapsing of 0 → null happens
 *  in exactly one place per figure. */
interface LiveTokenCard {
  mint: string;
  ticker: string;
  name: string;
  /** The TOKEN's artwork, never the creator's face: `logoUrl` is the token
   *  graphic and `imageUrl` is the person broadcasting (FakeSigmaLaunch's own
   *  distinction). Real serialized rows only ever populate imageUrl today, so
   *  it is the fallback rather than the first choice. */
  art: string | null;
  emoji: string | null;
  /** null = unknown, never 0 — see the header note on serializeForCard. */
  marketCapUsd: number | null;
  change24hPct: number | null;
}

function toCard(l: FakeSigmaLaunch): LiveTokenCard {
  const mc = Number(l.marketCapUsd);
  const ch = Number(l.change24h);
  return {
    mint: l.mint,
    ticker: l.ticker,
    name: l.name,
    art: l.logoUrl ?? l.imageUrl ?? null,
    emoji: l.emoji ?? null,
    marketCapUsd: Number.isFinite(mc) && mc > 0 ? mc : null,
    // Exactly 0 is the serializer's null. See the header for why the em dash
    // wins the ambiguity.
    change24hPct: Number.isFinite(ch) && ch !== 0 ? ch : null,
  };
}

export function LiveTokensModule() {
  const { launches, failed, retry } = useLiveLaunches();
  const router = useRouter();
  const demo = useDemoMode();

  // ⚠️ `usingFixtures` is DERIVED from the branch that produced the rows,
  // not tracked beside them — a separate boolean is how a "sample data"
  // label drifts out of step with the screen.
  const { cards, usingFixtures } = useMemo<{
    cards: LiveTokenCard[] | null;
    usingFixtures: boolean;
  }>(() => {
    if (launches === null) return { cards: null, usingFixtures: false };
    // Fixtures ONLY when the API resolved EMPTY with the viewer's demo
    // switch on. A FAILED fetch never falls through to them — it takes the
    // error branch below, because sample rows carrying market caps on a
    // surface that opens a trade view is the failure this split exists to
    // prevent.
    const fromFixture = launches.length === 0;
    const rows: FakeSigmaLaunch[] = fromFixture
      ? liveFairLaunches(demo)
      : (launches as unknown as FakeSigmaLaunch[]);
    return {
      cards: rows.slice(0, MAX_CARDS).map(toCard),
      usingFixtures: fromFixture && rows.length > 0,
    };
  }, [launches, demo]);

  if (cards === null && failed) {
    return <DockErrorBanner text="Couldn't load live tokens." onRetry={retry} />;
  }

  if (cards === null) {
    return (
      <div className="pt-2 pb-2" aria-busy="true">
        <DockListHeader left="Token" right="Market cap" />
        {Array.from({ length: 6 }, (_, i) => (
          <DockRowSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="pt-2" data-testid="dock-live-tokens-rows">
      {usingFixtures && (
        <DockSampleBanner
          text="Sample rows — no live launches indexed yet"
          onRetry={retry}
        />
      )}
      <DockListHeader
        left={
          <>
            Token
            {cards.length > 0 && (
              <span className="ml-1.5 font-bold normal-case tracking-normal text-ink-600 tabular-nums">
                {cards.length}
              </span>
            )}
          </>
        }
        right="Market cap"
      />
      {cards.length === 0 ? (
        <DockEmptyState
          title="Nothing live right now"
          body="Fair launches appear here the moment one goes live."
        />
      ) : (
        <div className="pb-2">
          {cards.map((c) => (
            <DockListRow
              key={c.mint}
              art={<DockRowArt src={c.art} initials={c.ticker} glyph={c.emoji} />}
              name={c.ticker}
              sub={c.name}
              value={compactMoney(c.marketCapUsd, "USD")}
              valueSub={pct(c.change24hPct, 2)}
              valueSubTone={
                c.change24hPct == null
                  ? "muted"
                  : c.change24hPct >= 0
                    ? "up"
                    : "down"
              }
              valueSubTitle={
                c.change24hPct == null
                  ? "No indexed 24h change for this launch."
                  : undefined
              }
              ariaLabel={`Open ${c.ticker} — ${c.name}`}
              // Rows land on the Terminal's ?v2= TradeView, the same
              // destination the terminal rows use. A fixture mint has no
              // TokenLaunch row behind it, but that resolver is in-page and
              // answers for fixtures too, so the click is still real.
              onOpen={() =>
                router.push(`/launchpad?tab=dex&v2=${c.mint}`, { scroll: false })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
