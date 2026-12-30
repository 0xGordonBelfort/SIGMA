// NOTE: deliberately NOT `import "server-only"`.
//
// This module is shared between Next.js server code AND the plain Node sidecar
// in scripts/ (the deposit watcher imports it directly). `server-only` resolves
// to a module that THROWS outside a React Server Component, so importing it
// here made `npm run watch:deposits` die at startup with MODULE_NOT_FOUND /
// "cannot be imported from a Client Component". `tsc --noEmit` did not catch
// it: the types resolve, only the runtime import fails.
//
// Client-side protection comes from the transitive `@/lib/prisma` import, which
// cannot resolve in a browser bundle. Modules that are genuinely Next-only
// (src/lib/privy/server.ts, src/lib/wallets/resolve.ts) DO keep `server-only`.

// The router. Picks a rail for an intent, or refuses.
//
// ── THE DISPATCH RULE THAT PROTECTS THE EXISTING APP ──
// A trade whose sell and buy are BOTH on Solana never reaches this module. It
// goes to the existing Sigma DEX (`useSigmaDex` / `useSigma`), unchanged, with
// no bridge, no intent row and no new fees. The multi-chain work is ADDITIVE:
// the launchpad, bonding curves and DEX behave exactly as they did.
//
// TWO EXCEPTIONS, both for something Sigma makes no market in, so the "existing
// DEX" branch could only fail:
//   • a registry tokenized stock, BY EXACT MINT (xStocks, Backpack equities —
//     src/lib/stocks/spotEquities.ts). See Dispatch["solana-spot-equity"];
//   • a coin the server has looked up and found neither a launch nor a pool of
//     ours for (solana/outsideCoin.ts). See Dispatch["solana-outside-coin"].
// Both are paid from the dollar balance and paid back into it.
//
// `dispatchFor()` is the single place that decision is made, so it cannot drift
// into a dozen call sites.
//
// ── ALL FOUR CHAINS ARE PEERS ──
// Solana, Base, BNB and Robinhood are equal destinations. There is no per-chain
// branch in this file and no chain-specific fallback: providers declare what
// they support via `supports()`, and every pair is routed the same way. That is
// possible because deBridge DLN covers all four (verified against the live API,
// including a real Solana→Robinhood quote at 100.000000 USDC → 99.920016 USDG).

import { DeBridgeProvider, MAX_COST_BPS } from "@/lib/execution/debridge";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  type ProviderId,
  type RouteProvider,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";
import type { SigmaChain } from "@/lib/wallets/chains";
import { JupiterProvider } from "@/lib/execution/jupiter";
import { RelayProvider } from "@/lib/execution/relay";
import { isSpotEquityMint } from "@/lib/stocks/spotEquities";

/** Rails, in preference order. Between two chains that only breaks a tie:
 *  scoring decides. On one chain it is the order they are asked in. */
// Both bridges stay registered. routeIntent() scores every eligible provider by
// netMicroUsd and picks the best, with a per-provider circuit breaker — so an
// outage or a repricing on either one degrades to the other instead of taking
// cross-chain buys down. On measured prices Relay wins nearly always: 40x
// cheaper at $5, 26x at $100 (see relay.ts).
const PROVIDERS: RouteProvider[] = [
  new JupiterProvider(),
  new RelayProvider(),
  new DeBridgeProvider(),
];

export type Dispatch =
  | { kind: "solana-native"; reason: string }
  // ── A TOKENIZED STOCK: SAME CHAIN, BUT NOT SIGMA'S MARKET ──
  // xStocks / Backpack equities trade only on external Solana venues. Sigma
  // has no pool for them and cannot launch one, so "the existing Sigma DEX
  // handles this" is false for exactly these mints: sending them to
  // useTokenTrade() fails against a bonding curve that does not exist. They
  // go to the rail instead — USDC in, the stock out, one Solana transaction.
  // The allowlist is an exact-mint registry (src/lib/stocks/spotEquities.ts),
  // so a Sigma-launched token can never take this branch around its own pool.
  | { kind: "solana-spot-equity"; reason: string }
  // ── A COIN SIGMA MAKES NO MARKET IN ──
  // The same rail and the same way as a stock, but no registry can name every
  // coin, so the server looks before it says so (TradeIntent.outsideCoin). A
  // caller that has not looked gets "solana-native", which refuses.
  | { kind: "solana-outside-coin"; reason: string }
  | { kind: "cross-chain" };

/**
 * Where does this trade execute?
 *
 * Deliberately NOT "is the destination Solana" — it is "are both sides Solana".
 * A Solana→Base trade and a Base→Solana trade are both cross-chain, and neither
 * may touch the existing DEX path.
 *
 * Either side may be the stock or the coin: one is bought with dollars and sold
 * for them the same way.
 */
export function dispatchFor(intent: TradeIntent): Dispatch {
  if (intent.sell.chain === "solana" && intent.buy.chain === "solana") {
    if (isSpotEquityMint(intent.buy.token) || isSpotEquityMint(intent.sell.token)) {
      return {
        kind: "solana-spot-equity",
        reason:
          "a registry tokenized stock — no Sigma pool exists for it, so it is " +
          "traded on the rail, same chain, in the user's own wallet",
      };
    }
    if (intent.outsideCoin) {
      return {
        kind: "solana-outside-coin",
        reason:
          "a coin with neither a launch nor a pool on Sigma, so it is traded " +
          "on the rail, same chain, in the user's own wallet",
      };
    }
    return {
      kind: "solana-native",
      reason:
        "both sides are Solana — the existing Sigma DEX handles this, unchanged",
    };
  }
  return { kind: "cross-chain" };
}

export type RouteDecision = {
  best: RouteQuote;
  considered: Array<{
    provider: ProviderId;
    netMicroUsd: bigint | null;
    rejected?: string;
  }>;
};

/** Per-provider circuit breaker. Module-level: see the caveat below. */
type Breaker = { failures: number; openedAt: number | null };
const breakers = new Map<ProviderId, Breaker>();
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 60_000;

// ⚠︎ This breaker is PER PROCESS. It protects against a provider that is down
// for this instance; it does NOT enforce a global quota across a serverless
// fleet, where each instance keeps its own counter. If a provider imposes a
// hard cross-fleet rate limit, this must move to Postgres or Redis before it
// can be relied on. Stated rather than implied, because a breaker that looks
// global and is not is worse than none.
function breakerOpen(id: ProviderId): boolean {
  const b = breakers.get(id);
  if (!b?.openedAt) return false;
  if (Date.now() - b.openedAt > BREAKER_COOLDOWN_MS) {
    breakers.set(id, { failures: 0, openedAt: null });
    return false;
  }
  return true;
}

function noteFailure(id: ProviderId) {
  const b = breakers.get(id) ?? { failures: 0, openedAt: null };
  b.failures += 1;
  if (b.failures >= BREAKER_THRESHOLD) b.openedAt = Date.now();
  breakers.set(id, b);
}

function noteSuccess(id: ProviderId) {
  breakers.set(id, { failures: 0, openedAt: null });
}

/**
 * Price an intent across every rail that supports the pair, and pick the best.
 *
 * On ONE chain the rails are asked in order instead, and the first good answer
 * is taken: they all go through the same venues, the first takes nothing for
 * it, and every question to another one counts against a limit it needs for the
 * trades only it can do.
 *
 * Scoring is on `netMicroUsd` — value delivered minus everything the user
 * actually spends — NOT on the headline output amount. Providers disagree about
 * whether fees come off the output or get added to the input, and comparing
 * outputs across those conventions systematically favours whichever rail hides
 * its fee on the input side. See RouteQuote.netMicroUsd.
 *
 * Returns null when no rail can serve the pair. That is a legitimate answer and
 * the caller must surface it as "no route", never as a failure to try.
 */
export async function routeIntent(
  intent: TradeIntent,
  /** Optional out-param: receives `considered` even when the answer is null,
   *  so a caller can say WHY there is no route (no rail answered, or every
   *  answer was over the cost ceiling — thin liquidity) instead of a bare
   *  "no route". Additive: the return contract is unchanged. */
  report?: { considered?: RouteDecision["considered"] }
): Promise<RouteDecision | null> {
  if (dispatchFor(intent).kind === "solana-native") {
    throw new Error(
      "routeIntent called for a same-chain Solana trade — use the existing DEX"
    );
  }

  const eligible = PROVIDERS.filter(
    (p) => p.supports(intent.sell.chain, intent.buy.chain) && !breakerOpen(p.id)
  );

  const considered: RouteDecision["considered"] = [];
  const quotes: RouteQuote[] = [];

  // ── askFor MUST BE TOTAL, OR THE PROVIDER'S IDENTITY IS LOST ──
  // This used to be `async (p) => ({ id: p.id, quote: await p.quote(intent) })`.
  // When quote() THREW, the object was never constructed, so `p.id` went with
  // it and the rejected branch below had nothing to attribute the failure to.
  // It hardcoded "DEBRIDGE_DLN". Two consequences, and the second is the
  // serious one:
  //
  //   1. Every thrown quote was recorded against deBridge. `considered` is
  //      persisted on the intent row, so a Relay parse error read back as a
  //      deBridge failure — evidence pointing at the wrong rail.
  //   2. noteFailure(id) was never called on a throw, so a rail that fails by
  //      THROWING never trips its circuit breaker. It stayed eligible and was
  //      re-queried on every single quote, forever. Only a rail that politely
  //      returned null was ever breakered.
  //
  // Throwing is not hypothetical here: RelayProvider.quote parses the upstream
  // body with `BigInt(outC.amount ?? "0")` (relay.ts:188) and
  // `BigInt(inC.amount ?? …)` (relay.ts:189). fetchQuote only null-checks
  // currencyOut.amount (relay.ts:178), so a PRESENT but unparseable value —
  // "1.5", "1e18", anything non-integer — throws, and currencyIn.amount has no
  // guard upstream at all.
  //
  // Catching inside askFor keeps `id` attached to the failure.
  type QuoteAttempt = {
    id: ProviderId;
    quote: RouteQuote | null;
    failure?: string;
    /** Not an outage of the rail: it answered "no route" (NoRouteError), or it
     *  was our own chain read that failed (RoutePreflightUnavailableError). */
    blameless?: boolean;
  };
  const askFor = async (p: RouteProvider): Promise<QuoteAttempt> => {
    try {
      return { id: p.id, quote: await p.quote(intent) };
    } catch (e) {
      return {
        id: p.id,
        quote: null,
        failure: String(e).slice(0, 200),
        blameless: e instanceof NoRouteError || e instanceof RoutePreflightUnavailableError,
      };
    }
  };

  const weigh = ({ id, quote, failure, blameless }: QuoteAttempt): void => {
    if (!quote) {
      // A rail that ANSWERED "no route" is healthy; only a missing answer
      // (timeout, 5xx, 429, unparseable body) counts toward its breaker.
      if (!blameless) noteFailure(id);
      considered.push({
        provider: id,
        netMicroUsd: null,
        rejected: failure ?? "no quote",
      });
      return;
    }
    noteSuccess(id);

    // ── THE COST CEILING BELONGS TO THE ROUTER, NOT TO ONE RAIL ──
    // MAX_COST_BPS was applied only inside debridge.quote(), so Relay — the
    // rail that usually WINS — had no ceiling at all. A route that destroyed
    // most of the trade was refused if deBridge offered it and accepted if
    // Relay did. Enforcing here means any rail added later inherits it
    // without having to remember to.
    //
    // deBridge no longer checks internally, and must not again: quote() can
    // only refuse by returning null, and the branch above turns every null
    // into noteFailure() — so its own ceiling was opening this rail's breaker
    // for quotes it had answered correctly, defeating the invariant stated
    // below. One ceiling, here, applied to every rail.
    //
    // ⚠️ FILTERED PER QUOTE, NOT CHECKED ON THE WINNER. Rejecting the trade
    // when `best.costBps` is over the ceiling would kill the whole quote even
    // when a cheaper, compliant rail was sitting right behind it — costBps and
    // netMicroUsd are different metrics, so the winner on net is not
    // necessarily the cheapest. Dropping the offending quote lets the
    // compliant one win, and only an empty list becomes NO_ROUTE.
    //
    // Recorded in `considered` with its real net AND the reason, because that
    // array is persisted on the intent row and returned to the client — a
    // refusal with no server-side explanation is how these become unfalsifiable
    // later. noteSuccess still fires: the rail answered correctly, we are
    // declining its price, which is not a rail failure and must not open a
    // breaker.
    if (quote.costBps > MAX_COST_BPS) {
      considered.push({
        provider: id,
        netMicroUsd: quote.netMicroUsd,
        rejected: `cost ${quote.costBps}bps exceeds the ${MAX_COST_BPS}bps ceiling`,
      });
      return;
    }

    considered.push({ provider: id, netMicroUsd: quote.netMicroUsd });
    quotes.push(quote);
  };

  if (intent.sell.chain === intent.buy.chain) {
    for (const p of eligible) {
      weigh(await askFor(p));
      if (quotes.length > 0) break;
    }
  } else {
    // Parallel: rails are independent and a slow one must not gate a fast one.
    (await Promise.all(eligible.map(askFor))).forEach(weigh);
  }

  if (report) report.considered = considered;
  if (quotes.length === 0) return null;

  quotes.sort((a, b) => {
    if (a.netMicroUsd !== b.netMicroUsd) return a.netMicroUsd > b.netMicroUsd ? -1 : 1;
    return a.estLatencyMs - b.estLatencyMs; // tie-break on speed
  });

  return { best: quotes[0], considered };
}

/** Look up a provider instance by id, for build/status after a decision. */
export function providerFor(id: ProviderId): RouteProvider {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`no provider ${id}`);
  return p;
}

/** Every destination chain reachable from `from`. Drives the UI's chain picker. */
export function reachableFrom(from: SigmaChain, all: SigmaChain[]): SigmaChain[] {
  return all.filter(
    (to) => to === from || PROVIDERS.some((p) => p.supports(from, to))
  );
}
