"use client";

// TerminalModule — THE DOCK'S TERMINAL VIEW: the Terminal board's dense
// horizontal banner bubbles (bonding-ring art + contract chip + name/$TICKER
// + ◆♥⋮ + creator/age/24h + MC/VOL/HOLDERS + T10/gauge/socials + Fast Buy)
// stacked vertically in the 520px column, with a New / Rising / Graduated
// selector in the dock strip's top right.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHERE THIS CODE CAME FROM, AND WHY IT MOVED (founder 2026-10-09)
// ─────────────────────────────────────────────────────────────────────────────
// Every line below — the TerminalTokenRow stack and the whole Fast Buy flow —
// used to BE `LiveTokensModule`. The founder's docking-station pass split that
// one view in two:
//
//   • "Live Tokens" must render like the MIDDLE COLUMN — a simple token icon
//     with metrics beside it, NOT terminal rectangles. That is now the
//     card-style view in LiveTokensModule.tsx.
//   • The terminal rectangles are still wanted, under their own name, with
//     their own bucket dropdown. That is this file.
//
// ⚠️ ID DISCIPLINE — WHY THIS IS A NEW MODULE ID AND NOT A RENAME.
// GET /api/me/dock re-filters a stored layout through isDockModuleId and
// SILENTLY DROPS any id it no longer recognises, so changing an existing
// DockModuleId string wipes that view out of every saved UserDockConfig
// without a word. `live-tokens` therefore keeps its id AND its "Live Tokens"
// title (it is still the view those users saved, just drawn in the card
// grammar now), and the terminal view arrives as the NEW id `terminal`. New
// ids are additive and safe; a retitle would have been safe too, but there
// was no existing id free to carry this view without renaming what
// `live-tokens` means to the people who saved it.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE BUCKETS, AND WHICH PART OF THEM IS REAL
// ─────────────────────────────────────────────────────────────────────────────
// The three options are the TERMINAL BOARD'S OWN vocabulary, not a new one:
// TerminalBucket ("new" | "mid" | "graduated") and TERMINAL_BUCKET_LABELS
// ("New" / "Rising" / "Graduated") from components/launchpad/terminalData.ts.
// Reusing them is what keeps the dock's dropdown and the board's columns
// describing the same three things.
//
// ASSIGNMENT IS DERIVED FROM REAL FIELDS ONLY:
//   graduated ← status GRADUATED / phase "graduated".          REAL.
//   new       ← live, and launchedAt within the last 24 hours.  REAL
//               (serializeForCard stamps it from liveAt ?? createdAt).
//   mid       ← live, and older than that.                      REAL.
//
// ⚠️ THE OPENING BUCKET IS SEEDED FROM THE DATA, NOT HARDCODED. It used to be
// a literal "new", which opened the Terminal — the dock's ONLY Fast Buy
// surface — on an empty panel: under DEMO_MODE the fixture set is six live
// launches stamped months ago, so bucketForRow puts all six in "mid" and
// "new" has nothing in it. The first bucket of new → mid → graduated that
// actually has rows wins, ONCE. After that the user's own pick stands even
// when it is empty: an empty bucket the user chose is a true answer, an empty
// bucket chosen for them is a bug.
//
// ⚠️ WHY NOT THE BONDING FILL, which is what the board itself splits New from
// Rising on. /api/launchpad/live serializes `raisedSol: null` for every FAIR
// launch (it is populated for PUMP_MAX only), so this payload carries no
// measured raise — splitting on it here would mean splitting on
// terminalData's SEEDED bonding percentage, i.e. bucketing real tokens by a
// hash of their mint. Age is a fact this payload actually has.
//
// ⚠️ The bonding RING each row draws is still terminalData's seeded figure,
// as it was before this split — that derivation is owned by terminalData.ts
// and is unchanged here. What changed is that a <24h row now seeds its ring
// from the "new" range instead of the "mid" one. NO MONEY FIGURE MOVES: the
// lifecycle fee resolves off `bucket` only as graduated-vs-curve (fees.ts
// prices "new" and "mid" identically at 1.30%), so the New/Rising line cannot
// reprice a trade.
//
// DATA (unchanged): /api/launchpad/live?kind=fair (volume-desc, createdAt-desc
// — the same ordering /dex renders), through the shared module cache that
// LiveTokensModule.tsx owns: N mounted consumers produce at most ONE fetch
// per 45s window.
//
// Row clicks land on the Terminal's ?v2= TradeView. Fast Buy runs the SAME
// real on-chain path the Terminal board does (LaunchpadPageLayout.handleFastBuy
// — quoteBuy → slippage guard → buy, house-toast feedback); mock/unconfigured
// entries get the honest demo toast instead of a purchase.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Terminal as TerminalIcon } from "lucide-react";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { launchTradeChain, solanaTradeBlock } from "@/lib/launchpad/tradeChainGuard";
import { useQuickBuy } from "@/lib/quickbuy";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { useSigmaDex } from "@/lib/solana/useSigmaDex";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { readSolUsdSync } from "@/lib/launchpad/useSolUsd";
import {
  liveFairLaunches,
  type FakeSigmaLaunch,
} from "@/components/launchpad/fakeLaunches";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
  TERMINAL_BUCKET_LABELS,
  type TerminalBucket,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { useDockStripControls } from "@/components/dock/DockStripControlsContext";
import { useLiveLaunches } from "./LiveTokensModule";
import {
  DockEmptyState,
  DockErrorBanner,
  DockSampleBanner,
  DockStripSelect,
} from "./DockListRow";

/** The dropdown's options, IN THE BOARD'S ORDER (New → Rising → Graduated)
 *  and with the board's labels. Built from TERMINAL_BUCKET_LABELS so a label
 *  change in terminalData.ts reaches this dropdown rather than leaving the
 *  dock describing the lifecycle differently from the board. */
const BUCKET_OPTIONS = (["new", "mid", "graduated"] as const).map((id) => ({
  id,
  label: TERMINAL_BUCKET_LABELS[id],
}));

/** How recently a live launch counts as NEW. One day, chosen because it is
 *  the window the 24h figures on the row itself already describe — a row
 *  whose "24h" numbers cover its entire life is new by any reading. */
const NEW_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Rows per bucket. The dock column scrolls internally, so this is a
 *  render-cost cap rather than a product decision. */
const MAX_ROWS = 12;

/** Lifecycle bucket from REAL fields only — see the header. */
function bucketForRow(row: FakeSigmaLaunch & { status?: string }): TerminalBucket {
  if (row.status === "GRADUATED" || row.phase === "graduated") return "graduated";
  const at = Date.parse(row.launchedAt ?? "");
  // An unparseable timestamp is UNKNOWN, not new: "Rising" is the view's
  // broad middle, so an undated row lands where it is least likely to be a
  // false claim about the token's age.
  if (!Number.isFinite(at)) return "mid";
  return Date.now() - at <= NEW_WINDOW_MS ? "new" : "mid";
}

export function TerminalModule() {
  const { launches, failed, retry } = useLiveLaunches();
  const router = useRouter();
  const demo = useDemoMode();
  // "new" is only the PRE-DATA placeholder — the seeding effect below moves it
  // to the first bucket that actually has rows, once, before the user has
  // touched the selector. See the header.
  const [bucket, setBucket] = useState<TerminalBucket>("new");

  // ⚠️ Latched the moment the bucket stops being ours to choose: either the
  // user picked one, or we already seeded from the first batch of rows. A ref,
  // not state — it gates the seed, and nothing renders from it, so flipping it
  // must not cost a render pass of the row stack.
  const bucketSettled = useRef(false);
  const chooseBucket = useCallback((next: TerminalBucket) => {
    bucketSettled.current = true;
    setBucket(next);
  }, []);

  // ── The bucket selector, in the STRIP'S TOP RIGHT ─────────────────
  // The founder asked for it "in the top right" rather than inside the panel,
  // on the view name's eye line — the same place the swaps Buys/Sells pair
  // lives, except parked at the far edge. DockStripSelect carries the
  // `ml-auto` that does that (see its note); the module owns the state, the
  // dock owns the line it is drawn on.
  const setStripControls = useDockStripControls();
  useEffect(() => {
    setStripControls(
      <DockStripSelect
        label="Lifecycle"
        icon={<TerminalIcon size={11} />}
        value={bucket}
        options={BUCKET_OPTIONS}
        onChange={chooseBucket}
      />
    );
    return () => setStripControls(null);
  }, [setStripControls, bucket, chooseBucket]);

  // ── Fast Buy — verbatim the Terminal's quick-buy flow ────────────
  // Mirrors LaunchpadPageLayout.handleFastBuy line-for-line (the amount read
  // from the shared quick-buy store — no per-column toolbar here): venue
  // routing by phase, an in-flight latch per mint, then a real on-chain buy
  // ONLY when the venue's env is configured AND the entry is a real DB-backed
  // launch (mock-dataset entries have no market). Otherwise the demo stub says
  // so via the house toast. On the curve the slippage guard reaches the chain
  // as min_tokens_out (the curve quote scaled by the ACTIVE trade preset's
  // tolerance); the AMM derives its own min-out from the same slippagePct.
  /* The saved quick-buy amount, app-wide. Read here rather than hardcoded:
     this value is SPENT by handleFastBuy below, so a stale copy is an
     overspend, not a cosmetic mismatch. The `QUICK_BUY_USD = 100` that used
     to sit in this flow displayed AND SPENT $100 whatever the user saved. */
  const quickBuyUsd = useQuickBuy().amountUsd;
  const sigma = useSigma();
  // VENUE ROUTING — this module reads ?kind=fair, which the API answers with
  // status IN (LIVE, GRADUATED). Routing every row through the bonding curve
  // was therefore wrong for a real slice of the feed: the curve program
  // requires `status == Active && !finalized`, so a graduated mint quotes off
  // frozen reserves and then always fails on-chain with NotActive.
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
      // A REAL Robinhood launch is not a demo row. Without this, an 0x mint
      // with the Solana venue unconfigured fell into the stub branch below and
      // was called a "demo board"; with it configured, the user got a Solana
      // wallet connect and a "Buying…" toast before the chain guard refused.
      // Phase 1 trades Robinhood on the token page only — say so, up front.
      if (!isMockEntry && launchTradeChain(entry.launch.mint) === "evm") {
        flashItemToast(
          `Fast Buy $${entry.launch.ticker} — trading a Robinhood token here isn’t available yet. Open the token page to trade it.`
        );
        return;
      }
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
        // onBuy): not connected → open the connect flow, don't fire a buy
        // that is guaranteed to throw NoWalletError.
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
        flashItemToast(`Buy confirmed — $${usdAmount} of $${entry.launch.ticker}`);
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

  // Row data — FakeSigmaLaunch shape (serializeForCard rows satisfy it; the
  // demo path uses the fixture set directly), adapted to the board's
  // TerminalEntry through the SAME terminalEntryFromLaunch the rails use, with
  // the bucket derived above so the lifecycle fee and gauge read right.
  //
  // ⚠️ `usingFixtures` is DERIVED from the branch that produced the rows, not
  // tracked beside them — a separate boolean is how a "sample data" label
  // drifts out of step with the screen.
  const { entries, usingFixtures } = useMemo<{
    entries: TerminalEntry[] | null;
    usingFixtures: boolean;
  }>(() => {
    if (launches === null) return { entries: null, usingFixtures: false };
    // Same demo-fallback guard as before: fixtures ONLY when the API resolved
    // empty with the viewer's demo switch on. A FAILED fetch never falls
    // through to fixtures — see the error branch below.
    const fromFixture = launches.length === 0;
    const rows: FakeSigmaLaunch[] = fromFixture
      ? liveFairLaunches(demo)
      : (launches as unknown as FakeSigmaLaunch[]);
    return {
      entries: rows.map((l) =>
        terminalEntryFromLaunch(l, demo, bucketForRow(l as FakeSigmaLaunch & { status?: string }))
      ),
      usingFixtures: fromFixture && rows.length > 0,
    };
  }, [launches, demo]);

  // ── OPENING BUCKET, SEEDED FROM THE ROWS ─────────────────────────
  // One shot: the first time rows exist, point the selector at the first
  // bucket (board order, New → Rising → Graduated) that HAS any, so the view
  // never opens on a bucket that is empty by construction. Nothing happens
  // once `bucketSettled` is latched, which is what keeps a user's explicit
  // pick — empty or not — from being overwritten by the next 45s refetch.
  // An entries array that is still null or wholly empty leaves the latch
  // open, so a later batch can still seed.
  useEffect(() => {
    if (bucketSettled.current) return;
    if (!entries || entries.length === 0) return;
    bucketSettled.current = true;
    const seeded = BUCKET_OPTIONS.find((o) =>
      entries.some((e) => e.bucket === o.id)
    );
    if (seeded) setBucket(seeded.id);
  }, [entries]);

  const shown = useMemo(
    () => (entries ?? []).filter((e) => e.bucket === bucket).slice(0, MAX_ROWS),
    [entries, bucket]
  );

  if (entries === null && failed) {
    return (
      <DockErrorBanner text="Couldn't load the terminal board." onRetry={retry} />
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

  return (
    <div className="pt-3" data-testid="dock-terminal-module">
      {usingFixtures && (
        <DockSampleBanner
          text="Sample board — no live launches indexed yet"
          onRetry={retry}
        />
      )}
      {shown.length === 0 ? (
        /* A TRUE ANSWER ABOUT THE SELECTED BUCKET, not a blank panel. Empty is
           the normal state for two of the three on a quiet board, so the copy
           names the bucket rather than implying the feed is broken. */
        <DockEmptyState
          title={`Nothing ${TERMINAL_BUCKET_LABELS[bucket].toLowerCase()} right now`}
          body={
            bucket === "new"
              ? "New covers launches that went live in the last 24 hours."
              : bucket === "graduated"
                ? "Graduated covers launches that have migrated off the bonding curve."
                : "Rising covers live launches older than 24 hours."
          }
        />
      ) : (
        <div className="flex flex-col gap-2 px-3 pb-3">
          {shown.map((entry) => (
            <TerminalTokenRow
              key={entry.launch.mint}
              entry={entry}
              quickBuyUsd={quickBuyUsd}
              // Dock density: one age per row (the creator line's green age
              // stays; the right-edge CueAgeStamp goes) and a compact Fast Buy
              // pill sized for the ~456px rows.
              dense
              // Rows land on the Terminal's ?v2= TradeView — the destination
              // the board's own rows use.
              onOpen={(e) =>
                router.push(`/launchpad?tab=dex&v2=${e.launch.mint}`, {
                  scroll: false,
                })
              }
              onFastBuy={handleFastBuy}
            />
          ))}
        </div>
      )}
    </div>
  );
}
