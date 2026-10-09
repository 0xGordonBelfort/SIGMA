"use client";

// LiveTokensModule — dock module: the most active fair-launch tokens as
// the EXACT Quick Trade cue-card rows (round 32, item 11): the REAL
// TerminalTokenRow — the Terminal board's dense horizontal banner bubble
// (bonding-ring art + contract chip + name/$TICKER + ◆♥⋮ + creator/age/24h
// + MC/VOL/HOLDERS + T10/gauge/socials + Fast Buy, every hover state) —
// REUSED, not cloned, stacked vertically 5–6 rows. The row is w-full
// fluid and the Terminal board runs it in ~310–420px columns, so the
// dock's wider ~470px inner column needs NO size adaptation — only this
// stacked container. The row owns its own ♥→diamond bus wiring and the
// standardized ⋮ menu, so r30's DeckHeartContext bridge + menu clone are
// gone with the drawer bubbles. Row clicks land on the Terminal's ?v2=
// TradeView (the Quick Trade destination); Fast Buy runs the SAME real
// on-chain quick-buy path the Terminal board does
// (LaunchpadPageLayout.handleFastBuy — quoteBuy → slippage guard → buy,
// house-toast feedback; mock/unconfigured entries get the honest demo
// toast instead of a purchase).
//
// Data (UNCHANGED): /api/launchpad/live?kind=fair (volume-desc,
// createdAt-desc — same ordering /dex renders). Polled on a 45s interval
// through a module-level shared cache (the useSolUsd pattern): N mounted
// consumers produce at most ONE fetch per window, and one interval runs
// while ANY consumer is mounted.

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { useQuickBuy } from "@/lib/quickbuy";
import { RotateCw } from "lucide-react";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { DEMO_MODE } from "@/lib/demoMode";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import type { LaunchCardData } from "@/lib/launchpad/serialize";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { DockDensityContext } from "./DockCueBands";

const REFRESH_MS = 45_000;
// Round 32 (item 11): 5–6 quick-trade rows stacked vertically.
const MAX_CARDS = 6;
/* The hardcoded `QUICK_BUY_USD = 100` that used to sit here is gone. It
   "mirrored TerminalBoard's toolbar initial value" — which was itself a
   hardcoded 100 that never read the saved setting — so this module displayed
   AND SPENT $100 no matter what the user saved. Both now read the one store
   (src/lib/quickbuy.ts); there is no dock-local amount to drift. */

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
 *  every mounted consumer). Exported so the Tokens / Pre-Sales modules ride
 *  the SAME real feed instead of rendering fixtures. */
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

export function LiveTokensModule() {
  const { launches, failed, retry } = useLiveLaunches();
  const router = useRouter();
  const { moduleCount } = useContext(DockDensityContext);

  // ── Fast Buy — verbatim the Terminal's quick-buy flow ────────────
  // Mirrors LaunchpadPageLayout.handleFastBuy line-for-line (the amount
  // amount read from the shared quick-buy store — no per-column toolbar here):
  // venue routing by phase, an in-flight latch per mint, then a real
  // on-chain buy ONLY when the venue's env is configured AND the entry
  // is a real DB-backed launch (mock-dataset entries have no market).
  // Otherwise the demo stub says so via the house toast. On the curve
  // the slippage guard reaches the chain as min_tokens_out (the curve
  // quote scaled by the ACTIVE trade preset's tolerance, tradePresets
  // store); the AMM derives its own min-out from the same slippagePct.
  /* The saved quick-buy amount, app-wide. Read here rather than hardcoded:
     this value is SPENT by handleFastBuy below, so a stale copy is an
     overspend, not a cosmetic mismatch. */
  const quickBuyUsd = useQuickBuy().amountUsd;
  const sigma = useSigma();
  // VENUE ROUTING — this module fetches ?kind=fair, which the API answers with
  // status IN (LIVE, GRADUATED), and the entries memo below already tags those
  // rows "graduated". Routing every one of them through the bonding curve was
  // therefore wrong for a real slice of the feed: the curve program requires
  // `status == Active && !finalized`, so a graduated mint quotes off frozen
  // reserves and then always fails on-chain with NotActive.
  const dex = useSigmaDex();
  // Mints with a wallet buy already in flight. Fast Buy is fire-and-forget and
  // the row's zap pill has no pending/disabled state, so without this latch a
  // double-tap submits two REAL purchases. A ref, not state: it gates
  // submission only, and re-rendering the stack on every tap would churn the
  // row list mid-click.
  const fastBuyInFlight = useRef<Set<string>>(new Set());
  const handleFastBuy = useCallback(
    (entry: TerminalEntry) => {
      const usdAmount = quickBuyUsd;
      const isMockEntry = getTerminalEntryByMint(entry.launch.mint) !== null;
      const isAmm = entry.launch.phase === "graduated";
      const venue = isAmm ? dex : sigma;
      if (!venue.configured || isMockEntry || !(usdAmount > 0)) {
        // Quick buy — stubbed for mock mints (no server buy path). Honest
        // on-screen feedback via the house bottom-center toast (the same
        // flashItemToast the board rows use for unwired ⋮ actions).
        flashItemToast(
          `Fast Buy $${entry.launch.ticker} — demo board, trading not live yet`
        );
        return;
      }
      if (fastBuyInFlight.current.has(entry.launch.mint)) {
        flashItemToast(
          `Fast Buy $${entry.launch.ticker} — purchase already in progress`
        );
        return;
      }
      // USD-first: size the on-chain leg at the LIVE rate; no rate ⇒ no
      // trade (never a guessed conversion on a money path).
      const rate = readSolUsdSync();
      if (rate == null) {
        flashItemToast("Live price unavailable — try again in a moment.");
        return;
      }
      const solAmount = usdAmount / rate;
      fastBuyInFlight.current.add(entry.launch.mint);
      void (async () => {
        // Same wallet gate as the DEX screener's quick-buy row (DexScreener
        // onBuy): not connected → open the connect flow, don't fire a
        // buy that is guaranteed to throw NoWalletError.
        if (!venue.ready) {
          // The click is consumed by the connect flow — no buy happens on
          // this tap. Previously that was SILENT: the user pressed Fast Buy,
          // approved a wallet connection, and nothing was purchased with no
          // explanation. Deliberately NOT auto-firing the buy after connect:
          // that would move real money on a tap the user made before the
          // wallet existed. Tell them, and let them confirm.
          await venue.connect();
          flashItemToast(
            `Wallet connected — tap Buy again to purchase $${entry.launch.ticker}`
          );
          return;
        }
        flashItemToast(`Buying $${usdAmount} of $${entry.launch.ticker}…`);
        // Chain gate, said out loud. This parse WAS the gate: an 0x address
        // threw here — after the "Buying $X of $TICKER…" toast had already
        // fired — and surfaced as "Fast Buy failed — Non-base58 character".
        const blocked = solanaTradeBlock(entry.launch.mint, entry.launch.ticker);
        if (blocked) {
          flashItemToast(blocked.message);
          return;
        }
        const mint = new PublicKey(entry.launch.mint);
        const slippagePct = getActivePreset().slippagePct;
        if (isAmm) {
          await dex.swap(
            mint,
            BigInt(Math.round(solAmount * LAMPORTS_PER_SOL)),
            true,
            { slippagePct }
          );
        } else {
          const quote = await sigma.quoteBuy(mint, solAmount);
          const minTokensOut = applySlippage(quote, slippagePct);
          await sigma.buy(mint, solAmount, { minTokensOut });
        }
        flashItemToast(
          `Buy confirmed — $${usdAmount} of $${entry.launch.ticker}`
        );
      })()
        .catch((err) => {
          console.error("[Dock] Fast buy failed:", err);
          // Failure copy mirrors the V2 trade panel's error branching
          // (NoWalletError / TxError / Error) — surfaced as the house toast.
          flashItemToast(
            err instanceof NoWalletError
              ? "Fast Buy failed — wallet not ready. Reconnect and try again."
              : err instanceof TxError
                ? `Fast Buy failed — ${err.code}: ${err.message}`
                : err instanceof Error && err.message
                  ? `Fast Buy failed — ${err.message}`
                  : "Fast Buy failed — trade failed."
          );
        })
        .finally(() => {
          fastBuyInFlight.current.delete(entry.launch.mint);
        });
    },
    [sigma, dex, quickBuyUsd]
  );

  // Row data — FakeSigmaLaunch shape (serializeForCard rows satisfy it;
  // the demo path uses the fixture set directly), adapted to the board's
  // TerminalEntry through the SAME terminalEntryFromLaunch the rails use.
  // Graduated rows keep their bucket so the lifecycle fee/gauge read right.
  const entries = useMemo<TerminalEntry[] | null>(() => {
    if (launches === null) return null;
    // Same demo-fallback guard as before: fixtures only when the API
    // resolved empty under DEMO_MODE.
    const rows: FakeSigmaLaunch[] =
      launches.length === 0
        ? DEMO_MODE
          ? liveFairLaunches()
          : []
        : (launches as unknown as FakeSigmaLaunch[]);
    return rows
      .slice(0, MAX_CARDS)
      .map((l) =>
        terminalEntryFromLaunch(
          l,
          (l as { status?: string }).status === "GRADUATED"
            ? "graduated"
            : "mid"
        )
      );
  }, [launches]);

  if (entries === null && failed) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="text-[11px] text-ink-400">
          Couldn&apos;t load live tokens.
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 inline-flex items-center gap-1 px-2.5 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
        >
          <RotateCw size={10} />
          Retry
        </button>
      </div>
    );
  }

  if (entries === null) {
    return (
      <div className="flex flex-col gap-2 p-3 animate-pulse" aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-ink-800 p-2"
          >
            <div className="h-16 w-16 shrink-0 rounded-xl bg-ink-700" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-28 rounded-full bg-ink-700" />
              <div className="h-2.5 w-40 rounded-full bg-ink-700/70" />
            </div>
            <div className="h-8 w-20 shrink-0 rounded-lg bg-ink-700" />
          </div>
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-[11px] text-ink-400">
        Nothing live right now.
      </p>
    );
  }

  return (
    // Round 32 (item 9): with ≥2 modules docked the stack caps its height
    // and scrolls INTERNALLY (the dock column itself never grows); a lone
    // module has the vertical room for all 5–6 rows uncapped.
    <div
      className={
        "flex flex-col gap-2 p-3 " +
        (moduleCount >= 2 ? "max-h-[320px] overflow-y-auto overscroll-contain" : "")
      }
      data-testid="dock-live-tokens-rows"
    >
      {entries.map((entry) => (
        <TerminalTokenRow
          key={entry.launch.mint}
          entry={entry}
          quickBuyUsd={quickBuyUsd}
          // Round 35 (item 2): dock density — one age per row (the creator
          // line's green age stays; the right-edge CueAgeStamp goes) and a
          // compact Fast Buy pill sized for the 456px rows.
          dense
          // Rows land on the Terminal's ?v2= TradeView — the same
          // destination Quick Trade board rows use (was the community
          // page in the r30 bubble treatment).
          onOpen={(e) =>
            router.push(`/launchpad?tab=dex&v2=${e.launch.mint}`, {
              scroll: false,
            })
          }
          // The Terminal board's REAL quick-buy flow (see handleFastBuy
          // above) — was a silent console stub that no-oped on the real
          // launches this module fetches.
          onFastBuy={handleFastBuy}
        />
      ))}
    </div>
  );
}
