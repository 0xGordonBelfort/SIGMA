import { after, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import {
  routeIntent,
  providerFor,
  dispatchFor,
  type RouteDecision,
} from "@/lib/execution/router";
import {
  InsufficientSellBalanceError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
} from "@/lib/execution/types";
import { orderWithin } from "@/lib/execution/allIn";
import { conversionKey, isNativeCoin } from "@/lib/execution/conversion";
import { builtHashOf } from "@/lib/execution/landedScan";
import { priceCheck } from "@/lib/execution/priceCheck";
import { noRoute, notBuilt, notOutside, type Ordered } from "@/lib/execution/refusal";
import { marketOf, type CoinMarket } from "@/lib/execution/solana/outsideCoin";
import { assetFor, microUsdToRaw, rawToMicroUsd } from "@/lib/ledger/assets";
import {
  BPS_DENOMINATOR,
  computeCrossChainFeeMicroUsd,
  crossChainFeeLabel,
  feeLabel,
  resolveFeeTier,
} from "@/lib/launchpad/fees";
import { availableBalance } from "@/lib/ledger/accounts";
import { resolveWallet } from "@/lib/wallets/resolve";
import { closeIfShared, lockForIntent, lockExists } from "@/lib/execution/settlement";
import { solvencyBlock } from "@/lib/ledger/reconcile";
import { caip2For, canonicalAddress, CHAINS, MONEY_CHAINS, SIGMA_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { Connection, PublicKey } from "@solana/web3.js";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import { readOnChainCustody } from "@/lib/ledger/custodyReader";
import { TRADE_MIN_USD } from "@/lib/trading/minimum";
import { MAX_SLIPPAGE_BPS as PLATFORM_MAX_SLIPPAGE_BPS } from "@/lib/trading/slippage";
import { spotEquityForMint, stockTokenFor } from "@/lib/stocks/spotEquities";
import { catchUp } from "@/lib/execution/advanceIntent";

// POST /api/intents/quote — price a cross-chain Quick Buy and build the tx.
//
// ── THIS IS THE QUICK BUY SEAM ──
// The existing Quick Buy UI speaks ONE language: "spend N SOL on this token,
// with S% slippage". That contract does not change. A coin launched on Sigma
// never comes through here: it is bought on its own curve or pool by
// useTokenTrade().buy(), exactly as before. This route is for everything else a
// dollar balance buys: any token on the EVM chains, a tokenized stock, and a
// Solana coin Sigma makes no market in. And for the SOL or the ETH that such a
// launch is then bought with (`conversion`, lib/execution/conversion.ts).
//
// Two conversions happen here rather than on the client, deliberately:
//
//  1. SOL → USD, FOR AN `amountSol` BODY ONLY. Quick Buy's amount is
//     denominated in SOL (see src/lib/quickbuy.ts: `amountSol`), but a
//     cross-chain buy is funded from the USD balance. Doing the conversion
//     server-side keeps ONE oracle (fetchSolUsd, 60s cached) as the source of
//     truth and stops a client proposing its own exchange rate — which would
//     otherwise be a way to spend more of the ledger than the UI displayed.
//     An `amountMicroUsd` body states the notional directly: there is no rate
//     to propose, so there is nothing to defend, and such an order is NOT
//     refused when the oracle is unreachable. The fetch lives inside the
//     branch that needs it — see the conversion site below.
//
//  2. Slippage %, → bps, clamped. The client may request; it may not exceed
//     the server's ceiling.
//
// The response is exactly what useSignAndSubmit() consumes. This route does
// NOT sign, and it does not broadcast.

/** Control-flow marker so the rent check can opt out without the catch below
 *  mistaking that for an RPC failure. */
class SkipRentCheck extends Error {}

// The platform ceiling (src/lib/trading/slippage.ts). It was 10%, which
// silently clamped the 20% default every chain now uses down to 10%.
const MAX_SLIPPAGE_BPS = PLATFORM_MAX_SLIPPAGE_BPS;
// ── 30s WAS SHORTER THAN THE HUMAN STEP IT HAS TO OUTLAST ──
// Privy's signing modal does not resolve when the user approves: it shows a
// "Transaction signed!" success screen and the promise settles only once they
// dismiss it. So the window has to cover read + approve + close, and the first
// live attempt spent 63 seconds there — the sweeper reclaimed the lock before
// the client ever reached /submit, and the intent died ABANDONED_BEFORE_SIGNING
// with a perfectly valid signature in hand.
//
// 90s is not an arbitrary bump. It is bounded ABOVE by the Solana blockhash
// stamped in DeBridgeProvider.build (~150 slots, 60-90s), which is the real
// ceiling and is enforced independently: /submit's broadcast fails and the
// sweeper's release gate reads lastValidBlockHeight, not this clock.
//
// It costs no safety. This TTL governs PRICE staleness only — the amount
// debited is fixed at build time (actualInRaw, already locked) and the fill is
// floored on-chain by buyMinRaw. A staler quote can therefore fail, but it
// cannot fill worse than the floor the user was shown.
const QUOTE_TTL_MS = 90_000;

const BodySchema = z.object({
  targetChain: z.enum(SIGMA_CHAINS as unknown as [SigmaChain, ...SigmaChain[]]),
  /** Destination token contract (EVM) — lowercased server-side. */
  targetToken: z.string().min(3).max(64),
  /** HINT ONLY. The authoritative value comes back from the rail — see below. */
  targetDecimals: z.number().int().min(0).max(36).optional(),
  /** Quick Buy's own unit. Converted here, never on the client. */
  /** Quick Buy's unit. Supply this OR amountMicroUsd — exactly one. */
  amountSol: z.number().positive().max(100).optional(),
  /** ── SPENDING DOLLARS, NAMED IN DOLLARS ──
   *  The balance funding this trade is a USD ledger, so a surface that spends
   *  from it should be able to say how many DOLLARS to spend rather than
   *  back-converting through SOL. That back-conversion was the actual hazard:
   *  a client dividing by its own SOL price, which the server then multiplies
   *  by a different one, silently sizes the trade wrong in a way nobody sees.
   *  Naming dollars directly removes the round-trip — and the server is still
   *  the only thing that decides what the trade is worth.
   *
   *  LENGTH-CAPPED, not value-capped: decimal BigInt() parsing is superlinear
   *  in digit count, so an unbounded digit string is CPU the caller chooses
   *  for us — and on dryRun (where blockers are recorded, not returned) the
   *  absurd notional would go on to reach routeIntent and both rails' quote
   *  APIs as a real request. 20 digits is $99 trillion in micro-USD, past any
   *  balance this ledger can hold, so nothing reachable is refused. Both
   *  senders stringify a bigint (useCrossChainBuy.ts, useQuickBuyTrade.ts). */
  amountMicroUsd: z.string().regex(/^[0-9]+$/).max(20).optional(),
  /** The amount is everything this may cost, Sigma's fee included, so a screen
   *  with one slide charges exactly what was typed (allIn.ts). Without it the
   *  fee comes on top. */
  amountIsTotal: z.boolean().optional(),
  slippagePct: z.number().min(0).max(50),
  /** Not a purchase: dollars into the coin the network itself is paid in, for a
   *  trade that is settled in it (conversion.ts). That coin and no other. Names
   *  the wallet that trade is paid from: nothing is converted into another. */
  conversion: z.string().min(32).max(64).optional(),
  /** Client-supplied dedup key so a double-tap of the bolt is one order. */
  idempotencyKey: z.string().min(8).max(128),
  /** ── PRICE IT, DO NOT TAKE IT ──
   *  A normal quote is not a preview: it creates the intent row and atomically
   *  moves the dollars USER_AVAILABLE -> USER_LOCKED before returning, and the
   *  only release is the 90s TTL. That is correct for a confirm step and fatal
   *  for a one-tap Quick Buy, which must be able to show a price — or grey a
   *  token out — without touching anyone's balance.
   *
   *  With dryRun the route stops after ROUTING: same numbers, no intent row, no
   *  lock, and no provider build (which would register an order on the rail).
   *  Conditions that would fail a real quote come back as `blockers` instead of
   *  an error status, so one call answers both "what does it cost" and "would
   *  it go through". */
  dryRun: z.boolean().optional(),
})
  .refine((b) => (b.amountSol == null) !== (b.amountMicroUsd == null), {
    message: "Supply exactly one of amountSol or amountMicroUsd",
  })
  .refine((b) => !b.conversion || isNativeCoin(b.targetChain, b.targetToken), {
    message: "Only the network's own coin is converted into",
  });

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED",
        detail:
          "You need to be signed in to trade." }, { status: 401 });
  }

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY",
        detail:
          "That order was malformed and wasn't placed. Nothing was charged." }, { status: 400 });
  }

  // Conditions that would fail a real quote. On a dry run they are REPORTED;
  // on a real quote the first one still returns its error status as before.
  const blockers: Array<{ code: string; detail: string }> = [];
  const dryRun = body.dryRun === true;
  /** Fail for real, or record and continue when previewing. */
  const blocked = (
    code: string,
    detail: string,
    status: number,
    extra?: Record<string, unknown>
  ): NextResponse | null => {
    if (dryRun) {
      blockers.push({ code, detail });
      return null;
    }
    return NextResponse.json({ error: code, detail, ...extra }, { status });
  };

  // ══════════════════════════════════════════════════════════════════════
  //  THE MONEY GATE APPLIES TO BRIDGING TOO, NOT JUST THE EXIT.
  // ══════════════════════════════════════════════════════════════════════
  // ChainMeta.moneyEnabled's docblock names "deposits/withdrawals/bridging"
  // as what the flag forbids, and a cross-chain buy is bridging: it debits the
  // unified USD balance and delivers value onto targetChain. Only the picker
  // enforced it (CrossChainBuy derives its list from MONEY_CHAINS); this route
  // accepted any SIGMA_CHAINS value.
  //
  // It matters asymmetrically now that POST /api/withdrawals enforces the same
  // gate: a disabled chain has a CLOSED EXIT, so an ungated buy could park a
  // user's dollars on a chain they can no longer withdraw from. Refusing the
  // buy is the value-preserving direction.
  //
  // NO LIVE EXPOSURE TODAY — all six chains are moneyEnabled as of 2026-08-28,
  // so this rejects nothing until a human pulls the breaker. Refused BEFORE
  // the idempotency lookup, before routing and long before lockForIntent, so
  // nothing is locked and no rail order exists.
  if (!(MONEY_CHAINS as readonly SigmaChain[]).includes(body.targetChain)) {
    return NextResponse.json(
      {
        error: "CHAIN_NOT_MONEY_ENABLED",
        chain: body.targetChain,
        detail:
          `Buying on ${CHAINS[body.targetChain].label} is turned off right ` +
          `now. Nothing was charged — your balance is untouched.`,
      },
      { status: 400 }
    );
  }

  // ── Scope the client's key to the USER, server-side ──
  // CrossChainIntent.idempotencyKey is globally unique, and the client's key is
  // (chain, token, one-of-five-presets, 10s bucket) — no user in it. Two users
  // tapping the same preset on the same trending token in the same window
  // collided, and the second got a nonsensical 404. Prefixing here means a
  // client can never construct a key that reaches another user's row.
  //
  // Looked at before anything else is asked: a second tap whose first already
  // reserved the dollars must not be told "nothing was charged" because a
  // question about the coin went unanswered.
  const scopedKey = `${user.id}:${body.conversion ? conversionKey(body.idempotencyKey) : body.idempotencyKey}`;
  const existing = await prisma.crossChainIntent.findUnique({
    where: { idempotencyKey: scopedKey },
  });
  if (existing) {
    // A replay is only useful while the original is still signable. Once it has
    // been swept or has failed, handing back its dead payload guarantees a 409
    // at /submit and leaves the user unable to retry until the bucket rolls.
    if (
      existing.state !== "SIGNING" ||
      existing.quoteExpiresAt.getTime() < Date.now()
    ) {
      return NextResponse.json({ error: "QUOTE_STALE_RETRY",
        detail:
          "Prices moved while this was being prepared. Nothing was charged — try again.", state: existing.state },
        { status: 409 }
      );
    }
    // SIGNING is not the same question as "is the money reserved".
    // The row is created ~100 lines below BEFORE lockForIntent runs, and the
    // custody preflight between them can return 503 without moving the row out
    // of SIGNING. A replay arriving in that window used to be handed back a
    // fully signable payload for an intent with no ledger lock — the user
    // could sign it, /submit would broadcast it, real custody would leave the
    // chain, and resolveIntent would post NOTHING on settle (settlement.ts:299
    // short-circuits when no lock exists). Balance intact, tokens delivered,
    // nothing debited.
    //
    // Ask the ledger directly. lockExists() reads the POSTED transfer, not
    // CrossChainIntent.lockTransferId, because that column is a denormalised
    // mirror written in a second statement.
    if (!(await lockExists(existing.id))) {
      return NextResponse.json({ error: "QUOTE_STALE_RETRY",
          detail:
            "Prices moved while this was being prepared. Nothing was charged — try again.", state: existing.state },
        { status: 409 }
      );
    }
    // ── HARDCODED, AND ONLY HONEST WHILE THE SELL SIDE IS SOLANA-ONLY ──
    // These two are literals where the fresh response below uses the real
    // values (`chain: sellChain, kind: built.kind`) and the stored row carries
    // `quote.kind`. They agree TODAY only because this route's sell side is
    // `const sellChain: SigmaChain = "solana"` and both providers emit kind
    // "solana-tx" for a Solana source — BuiltRoute.kind already admits
    // "evm-tx" (src/lib/execution/types.ts), and useCrossChainBuy reads `kind`
    // to decide how to sign, so the day an EVM sell side lands a replay would
    // tell the signer to sign an EVM payload as a Solana transaction.
    // Whoever parameterises sellChain must read `chain` off the row's
    // sellCaip2 (chainForCaip2) and `kind` off `quote.kind` HERE and in
    // replayOnKeyConflict below — the two replay paths must never answer
    // differently.
    return NextResponse.json({
      intentId: existing.id,
      chain: "solana",
      kind: "solana-tx",
      payload: (existing.quote as { payload?: string })?.payload ?? "",
      expiresAt: existing.quoteExpiresAt.toISOString(),
      replayed: true,
    });
  }

  const mainnet = new Connection(solanaRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true, // web3.js waits 7 seconds on a refusal
  });

  // A coin Sigma makes the market in must never be bought here: its own curve
  // or pool is the existing DEX's job. Refuse loudly.
  //
  // ── EXCEPT A TOKENIZED STOCK, BY EXACT MINT ──
  // xStocks / Backpack equities trade only on external Solana venues; Sigma
  // has no pool for them, so "the existing DEX" can only fail. They are bought
  // here instead, same chain: Solana USDC from the USD balance in, the stock
  // out, into the user's own wallet (router.ts Dispatch "solana-spot-equity").
  // The registry hands back its canonical mint string, which is what the
  // intent carries — never the client's spelling.
  //
  // ── AND EXCEPT A COIN SIGMA HAS NO MARKET FOR ──
  // The same way, for the same reason ("solana-outside-coin"). No registry can
  // list every coin, so it is looked up each time, and a lookup that could not
  // be made buys nothing.
  const spotEquity =
    body.targetChain === "solana" ? spotEquityForMint(body.targetToken) : null;
  let outsideCoin = false;
  if (body.targetChain === "solana" && !spotEquity) {
    let market: CoinMarket;
    try {
      market = await marketOf(body.targetToken, mainnet);
    } catch (e) {
      console.warn("[intents/quote] could not look the coin up:", e);
      return NextResponse.json({ error: "ROUTING_UNAVAILABLE",
          detail:
            "This coin couldn't be looked up just now. Nothing was charged — try again in a moment." },
        { status: 503 }
      );
    }
    if (market !== "outside") {
      const no = notOutside(market, "buy");
      return NextResponse.json({ error: no.code, detail: no.detail }, { status: no.status });
    }
    outsideCoin = true;
  }
  /** One transaction on Solana, dollars on one side of it. */
  const sameChain = spotEquity !== null || outsideCoin;
  /** The refusals below name the kind of order the user actually placed. */
  const orderNoun = spotEquity ? "Stock orders" : outsideCoin ? "Orders" : "Cross-chain orders";
  /** Any registry stock on any chain (a Solana equity, or a Base / Robinhood
   *  stock token bought cross-chain) — only so a refusal can name it. It
   *  changes no routing and no fee: those follow `spotEquity` (same-chain)
   *  or stay the cross-chain path. */
  const stock = stockTokenFor(body.targetChain, body.targetToken);

  // ── SOL → micro-USD, SERVER-SIDE, AND ONLY WHEN THERE IS SOL TO CONVERT ──
  // The comment on this block already said "a dollar amount needs no oracle at
  // all — it IS the notional", and the fetch above it ran unconditionally and
  // 503'd the request when CoinGecko was down. So an `amountMicroUsd` order —
  // what portfolio/CrossChainBuy.tsx sends, and what useQuickBuyTrade sends
  // whenever opts.amountMicroUsd is set — was refused by an oracle it never
  // used. The true sentence was sitting above code that contradicted it.
  //
  // FAIL-CLOSED IS UNCHANGED WHERE IT EARNS ITS KEEP: a SOL-denominated order
  // still refuses rather than guessing a rate. points.ts can afford a fallback
  // constant because it is scoring; sizing a real trade cannot.
  //
  // Every OTHER use of solUsd in this route is reporting, not sizing — the
  // dryRun response, the intent row's `quote` JSON, and the real response —
  // and no caller reads any of them (QuickBuyQuote in useQuickBuyTrade.ts and
  // BuyQuote in useCrossChainBuy.ts both omit the field; the row's JSON is
  // only ever read for `payload`, at the replay branch above). On a dollar
  // order it is honestly null, because no conversion happened. Do NOT
  // "restore" it with a best-effort fetch: that puts a 4s upstream deadline
  // back on a path with no use for the answer.
  let solUsd: number | null = null;
  /** What the user named, before it is known whether our fee is in it. */
  let askedMicroUsd: bigint;
  if (body.amountMicroUsd != null) {
    askedMicroUsd = BigInt(body.amountMicroUsd);
  } else {
    let rate: number;
    try {
      rate = await fetchSolUsd();
    } catch {
      return NextResponse.json({ error: "ORACLE_UNAVAILABLE",
          detail:
            "Couldn't get a reliable price just now. Nothing was charged — try again shortly." }, { status: 503 });
    }
    solUsd = rate;
    // Round DOWN: never size a trade larger than the oracle supports.
    askedMicroUsd = BigInt(Math.floor(body.amountSol! * rate * 1_000_000));
  }
  // ── WHY THIS IS $2 AND NOT $5 ──
  // The original $5 existed because deBridge DLN charges a FIXED protocol fee
  // per order — measured ~$1.08 on this route — which swallows a small trade:
  //
  //     via deBridge:   $5 order -> $1.078 cost (17.8%)
  //     via Relay:      $5 order -> $0.022 cost ( 0.44%)
  //                     $2 order -> $0.021 cost ( 1.07%)
  //
  // With Relay as the default rail the flat cost fell ~40x, so the reason for a
  // $5 floor went away with it. At $2 the platform fee is $0.10 — the flat
  // band below $5 in CROSS_CHAIN_BANDS (src/lib/launchpad/fees.ts), NOT a
  // percentage and NOT a "$0.05 floor", which has never existed in that table;
  // $0.09 with a referral code. Against a $0.021 rail cost that is ~79%
  // margin, so a $2 trade is genuinely worth doing rather than subsidised.
  //
  // What protects a small order if Relay were down, MEASURED rather than
  // assumed: deBridge returns NO QUOTE AT ALL below about $4 (verified at $2
  // and $3), so the old economics are unreachable at these sizes regardless of
  // this floor.
  //
  // Do NOT rely on MAX_COST_BPS for that. It is real, and it is enforced in
  // routeIntent() for every rail (no longer inside debridge.quote(), where
  // refusing meant returning null and tripping that rail's breaker) — but it
  // measures cost against what the user actually
  // SPENDS, not against the order size, and prependOperatingExpenses inflates
  // the input. A $4 order costing $1.07 is 26.9% of the order but only ~21% of
  // the $5.07 input, so it passes the 25% ceiling. Between roughly $4 and $5 a
  // deBridge fallback would therefore still be offered at a quarter of the
  // trade. Relay wins on price by ~40x, so this is a degraded-mode edge rather
  // than the normal path — but it is not a case the ceiling closes.
  //
  // A PRODUCT choice, not a law of the rail; override with
  // INTENT_MIN_NOTIONAL_MICRO_USD. It is the trade's: what is still missing for
  // one may well be less (`conversion`).
  const MIN_NOTIONAL_MICRO_USD = BigInt(
    process.env.INTENT_MIN_NOTIONAL_MICRO_USD ?? TRADE_MIN_USD * 1_000_000
  );
  if (askedMicroUsd <= 0n) {
    return NextResponse.json({ error: "AMOUNT_TOO_SMALL",
        detail:
          "That amount rounds to nothing. Enter a larger amount." }, { status: 400 });
  }
  if (!body.conversion && askedMicroUsd < MIN_NOTIONAL_MICRO_USD) {
    const r = blocked(
      "BELOW_MINIMUM",
      `${orderNoun} have a minimum of $${(Number(MIN_NOTIONAL_MICRO_USD) / 1e6).toFixed(2)} — ` +
        `below that the fixed costs are too large a share of the trade. ` +
        `Nothing has been charged.`,
      400,
      {
        minimumMicroUsd: MIN_NOTIONAL_MICRO_USD.toString(),
        requestedMicroUsd: askedMicroUsd.toString(),
      }
    );
    if (r) return r;
  }

  // ── SIGMA'S CROSS-CHAIN FEE ──
  // A separate tier from the Solana DEX/launchpad economics, which are set
  // on-chain and untouched by any of this (see npm run verify:fees). The
  // schedule is BANDED, not a single rate — CROSS_CHAIN_BANDS in fees.ts is
  // the source of truth: a flat $0.10 below $5, 2% to $47.50, a flat $0.95 to
  // $190, then 0.50% (the headline rate) above it. A referral code takes 10%
  // off every band, flat ones included. It is banded, rather than one rate
  // with a floor, because the rail cost is nearly flat and a pure percentage
  // either loses money on small orders or overcharges large ones.
  //
  // `referredByCode` is set at signup and never expires, so a referred user is
  // discounted on every cross-chain order rather than just their first.
  const referred = Boolean(
    (
      await prisma.user.findUnique({
        where: { id: user.id },
        select: { referredByCode: true },
      })
    )?.referredByCode
  );
  // ── A SWAP ON ONE CHAIN IS NOT A BRIDGE, SO IT IS NOT BRIDGE-PRICED ──
  // The bands above are the BRIDGE's schedule, and the fee model says so in
  // as many words: a trade quoted from cross_chain is "charging bridge
  // economics for a swap" (scripts/verify-fee-invariants.ts). Buying an xStock
  // or an outside coin with Solana USDC never leaves Solana — it is Sigma
  // routing someone else's pair, which is what the non-platform tier exists for
  // (fees.ts nonplatform_solana, 0.70%, reached through resolveFeeTier with
  // isPlatformLaunch:false). A $2 stock buy at bridge bands would cost 5%.
  //
  // ⚠️ The tier's 20 bps referral leg has no payout leg on the rail: the
  // whole fee books to PLATFORM_FEE at settle (settlement.ts), as the bridge
  // fee does. Paying referrers on rail buys is a separate decision.
  const swapTier = sameChain
    ? resolveFeeTier({ isPlatformLaunch: false, chain: "solana" })
    : null;
  const feeOn = (order: bigint): bigint =>
    body.conversion
      ? 0n
      : swapTier
        ? (order * BigInt(swapTier.totalBps)) / BigInt(BPS_DENOMINATOR)
        : computeCrossChainFeeMicroUsd(order, { referred });
  const notionalMicroUsd = body.amountIsTotal ? orderWithin(askedMicroUsd, feeOn) : askedMicroUsd;
  const feeMicroUsd = feeOn(notionalMicroUsd);
  /** The effective rate for THIS order, as every surface prints it. */
  const sigmaFeeLabel = body.conversion
    ? feeLabel(0)
    : swapTier
      ? feeLabel(swapTier.totalBps)
      : crossChainFeeLabel(notionalMicroUsd, referred);

  // ── Can they afford it? ──
  // The fee is part of what this order costs them, so it is part of what they
  // must have. Checking only the notional would pass a user who cannot cover
  // the fee, and the shortfall would surface at lock time instead.
  //
  // ⚠️ THIS CHECKS THE NOTIONAL. THE LOCK RESERVES MORE.
  // The reservation below is taken against `built.actualInRaw`, not this
  // figure (see "It locks `sellRaw`" at the lock), and deBridge's
  // prependOperatingExpenses makes actualInRaw LARGER than the notional. It
  // cannot be checked here: routeIntent() and build() have not run yet, so
  // actualInRaw does not exist at this point in the request. A user holding
  // exactly notional+fee can therefore pass here and still be refused by the
  // lock — the safe direction (the lock never under-reserves, and nothing is
  // charged), but it means this gate is a floor, not a promise. That is why
  // the 402 at the lock must not tell the user their balance changed.
  //
  // ── WHAT AN EARLIER ORDER LEFT BEHIND ──
  // One closed at the signing prompt keeps its dollars reserved until its bytes
  // are dead, and what a sale brought is spendable about 13 seconds after it
  // landed. Both are this user's to spend by now, so a balance that falls short
  // is brought up to date and read once more. One that does not is brought up
  // to date after the answer.
  let available = await availableBalance(user.id);
  if (available < notionalMicroUsd + feeMicroUsd) {
    await catchUp(user.id, mainnet, 4_000);
    available = await availableBalance(user.id);
  } else {
    after(() => catchUp(user.id, mainnet));
  }
  if (available < notionalMicroUsd + feeMicroUsd) {
    const r = blocked(
      "INSUFFICIENT_BALANCE",
      `This order needs $${(Number(notionalMicroUsd + feeMicroUsd) / 1e6).toFixed(2)} ` +
        `(including the $${(Number(feeMicroUsd) / 1e6).toFixed(2)} fee) and your balance is ` +
        `$${(Number(available) / 1e6).toFixed(2)}.`,
      402,
      {
        availableMicroUsd: available.toString(),
        requiredMicroUsd: (notionalMicroUsd + feeMicroUsd).toString(),
        feeMicroUsd: feeMicroUsd.toString(),
      }
    );
    if (r) return r;
  }

  // ── Where does the value come from, and where does it land? ──
  // Sell side is Solana USDC (the funding base). Buy side is the user's own
  // wallet on the destination chain.
  const sellChain: SigmaChain = "solana";
  const sellAsset = assetFor(sellChain);
  const [sender, recipient] = await Promise.all([
    resolveWallet(user.id, sellChain),
    resolveWallet(user.id, body.targetChain),
  ]);
  if (!sender) {
    return NextResponse.json({ error: "NO_SOLANA_WALLET",
        detail:
          "This spends from your Solana wallet, and there isn't one linked to your account yet." }, { status: 409 });
  }
  // ── A LEGACY-ONLY WALLET CAN BE QUOTED BUT NEVER SUBMITTED ──
  // resolveWallet falls back to the legacy User columns, but /submit only
  // accepts a signer that is a linked Wallet row (SIGNER_NOT_A_LINKED_WALLET),
  // and the sweeper's landed scan has no sender to search for such a row. So
  // an order from a legacy-only account would LOCK the user's dollars here and
  // could never be sent — the lock then waits on a scan that cannot run.
  // Refusing before anything is locked is the only direction that costs
  // nothing.
  if (sender.legacy) {
    return NextResponse.json({ error: "NO_SOLANA_WALLET",
        detail:
          "Your Solana wallet still needs to finish linking to your account. Open your wallet once, then try again. Nothing was charged." }, { status: 409 });
  }
  if (!recipient) {
    // The destination wallet is provisioned by Privy and linked by
    // EmbeddedWalletLinker. Absent means provisioning has not completed.
    return NextResponse.json({ error: "NO_DESTINATION_WALLET",
        detail:
          "Your wallet on that chain is still being set up. Try again in a moment.", chain: body.targetChain },
      { status: 409 }
    );
  }
  const own = (address: string) => canonicalAddress(body.targetChain, address);
  if (body.conversion && own(body.conversion) !== own(recipient.address)) {
    return NextResponse.json({ error: "OTHER_WALLET",
        detail:
          "Your balance is kept in another wallet than the one that trades here. Nothing was charged." }, { status: 409 });
  }

  const slippageBps = Math.min(
    MAX_SLIPPAGE_BPS,
    Math.round(body.slippagePct * 100)
  );

  const intent = {
    userId: user.id,
    sell: {
      chain: sellChain,
      token: sellAsset.address,
      decimals: sellAsset.decimals,
      amountRaw: microUsdToRaw(notionalMicroUsd, sellAsset.decimals),
    },
    buy: {
      chain: body.targetChain,
      // ── LOWERCASE ONLY AN EVM ADDRESS ──
      // EVM addresses are hex and case-insensitive, so folding is harmless.
      // Solana mints are BASE58 and case-SIGNIFICANT — lowercasing
      // Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh yields a different string
      // that decodes to a different key, or to nothing.
      //
      // The Solana refusal above used to narrow targetChain to EVM chains and
      // said whoever lifted it must make this conditional in the same change.
      // It is lifted for registry stocks and outside coins, so: a stock takes
      // the registry's canonical mint, a coin the address that was looked up,
      // both verbatim; every other target is EVM and is folded.
      token: spotEquity
        ? spotEquity.mint
        : outsideCoin
          ? body.targetToken
          : body.targetToken.toLowerCase(),
      // Required by `Asset`, and read by nothing: both rails take the
      // destination exponent from their own reply and refuse the quote when it
      // is absent, so `body.targetDecimals` reaches no persisted field and no
      // floor. Do NOT re-introduce a `?? intent.buy.decimals` fallback in a
      // rail — that is exactly the defect this replaced.
      decimals: body.targetDecimals ?? spotEquity?.decimals ?? 18,
    },
    slippageBps,
    recipient: recipient.address,
    sender: sender.address,
    ...(outsideCoin ? { outsideCoin: true as const } : {}),
  };

  if (dispatchFor(intent).kind === "solana-native") {
    return NextResponse.json({ error: "USE_EXISTING_DEX",
        detail:
          "This coin has its own market on Sigma and is traded there directly." }, { status: 400 });
  }

  const order: Ordered = { side: "buy", symbol: stock?.symbol ?? null, sameChain };
  const checkPrice = priceCheck({ chain: body.targetChain, token: intent.buy.token, side: "buy" });
  const routeReport: { considered?: RouteDecision["considered"] } = {};
  const decision = await routeIntent(intent, routeReport);
  if (!decision) {
    // ── A REFUSAL SAYS WHICH THING WENT WRONG ──
    // The founder's rule for the stock boards: a failed route or thin liquidity
    // is flagged per token, never a silent error. routeIntent keeps what every
    // rail said, and refusal.ts tells the answers apart. A token on another chain
    // that is no stock of ours keeps the one general sentence.
    const considered = routeReport.considered ?? [];
    const no =
      stock || outsideCoin
        ? noRoute(considered, order)
        : {
            status: 422,
            code: "NO_ROUTE",
            detail:
              "No route to that token right now — it may be too new, too thinly traded, or not tradeable on that chain. Nothing was charged.",
          };
    return NextResponse.json({ error: no.code, detail: no.detail, chain: body.targetChain,
        ...(stock ? { symbol: stock.symbol, token: stock.address } : {}),
        // What the rail itself said, for support — the UI shows `detail`.
        railReason: considered.map((c) => c.rejected).find((r): r is string => !!r) ?? null },
      { status: no.status }
    );
  }

  // ── "ALTOGETHER" IS A PROMISE ABOUT THE RAIL TOO ──
  // The order was sized to leave room for Sigma's fee. A rail that adds its own
  // cost to what is SOLD (deBridge) takes more than the order, so what it takes
  // is held against what was typed: here, and again once it is built.
  const costsMore = (inRaw: bigint): NextResponse | null =>
    body.amountIsTotal &&
    rawToMicroUsd(inRaw, sellAsset.decimals) + feeMicroUsd > askedMicroUsd
      ? blocked(
          "ROUTE_TOO_COSTLY",
          `The only way to ${stock?.symbol ?? "this coin"} right now costs more than the ` +
            `$${(Number(askedMicroUsd) / 1e6).toFixed(2)} you entered. Nothing was charged — try again shortly.`,
          422
        )
      : null;
  const more = costsMore(decision.best.requiredInRaw);
  if (more) return more;

  // ── IS THAT A PRICE? ──
  // The rail's word, held against the market's (priceCheck.ts). A stock may from
  // here on slip no further than its price stays confirmed.
  const price = await checkPrice({
    usdMicro: notionalMicroUsd,
    raw: decision.best.estimatedOutRaw,
    decimals: decision.best.buyDecimals,
  });
  if (!price.ok) {
    const r = blocked(price.no.code, price.no.detail, price.no.status);
    if (r) return r;
  } else if (price.roomBps !== null) {
    intent.slippageBps = Math.min(intent.slippageBps, price.roomBps);
  }

  // ── CAN THEY PAY THE SOLANA RENT? ──
  // Affording the trade in USD is not the same as being able to place it. A DLN
  // order creates accounts on Solana and the SENDER funds their rent, in SOL,
  // which the unified USD balance does not cover and gas sponsorship does not
  // pay (policy.ts keeps it off — users pay their own).
  //
  // MEASURED, not guessed, from this user's two real mainnet orders:
  //   $5.06 order -> 0.020172 SOL   (0.017116 order state + 0.002039 ATA
  //                                  + 0.001002 + 0.000015 fee)
  //   $1.49 order -> 0.019170 SOL
  // Most of it comes BACK: the order account and the ATA are closed on fill,
  // returning ~0.0182 SOL, so the true net cost is ~0.002 SOL. But the full
  // amount must be HELD up front or the transaction cannot be built.
  //
  // Without this check the failure lands AFTER lockForIntent has already moved
  // the user's dollars to USER_LOCKED — they would watch their balance drop and
  // the trade fail, for a reason no message explained. The withdrawal path
  // learned this first (withdrawals/route.ts:365); this is the same guard.
  //
  // Scoped to a Solana sell side. It reads a SOLANA address and a SOLANA rent
  // cost, so on an EVM source it would be both meaningless and fatal:
  // new PublicKey() on a 0x address throws, the catch below turns that into a
  // 503, and every quote would fail. `sellChain` is hardcoded to solana today,
  // but this guard must not be what breaks the day that changes.
  // ── THE REQUIREMENT DEPENDS ON WHICH RAIL WINS ──
  // deBridge opens an order account and an ATA on the source side; Relay
  // escrows through a single instruction. Applying deBridge's figure to a Relay
  // order would refuse users who can comfortably transact — a guard becoming
  // the blocker, which this file has already done once.
  //
  // deBridge: MEASURED from two real mainnet orders (see above).
  // Relay:    ESTIMATED — transaction fee plus one rent-exempt account
  //           (0.00204 SOL) plus headroom. No Relay order has executed yet;
  //           re-measure from the first real one and tighten this.
  // Jupiter:  the rail has looked (`best.sol`). Null: nothing at all, Jupiter
  //           pays the network for this wallet (jupiterPaid.ts). Otherwise the
  //           least any such order takes there, which is less for somebody who
  //           has the coin already (holding.ts). build() runs the finished
  //           transaction against the wallet and has the last word.
  try {
    const { sol } = decision.best;
    if (sellChain !== "solana" || sol === null) throw new SkipRentCheck();
    let senderLamports: bigint;
    let requiredLamports: bigint;
    if (sol) {
      ({ have: senderLamports, need: requiredLamports } = sol);
    } else {
      requiredLamports = decision.best.provider === "DEBRIDGE_DLN" ? 21_000_000n : 5_000_000n;
      senderLamports = BigInt(
        // sender is a ResolvedWallet, NOT a string. Passing the object here threw
        // "Assertion failed" at runtime — PublicKey's PublicKeyInitData union is
        // wide enough that the compiler accepted it — and the catch below dressed
        // that up as a 503, so every cross-chain quote failed from the moment this
        // guard shipped. A pre-flight check must never be the thing that blocks.
        await mainnet.getBalance(new PublicKey(sender.address), "confirmed")
      );
    }
    if (senderLamports < requiredLamports) {
      const r = blocked(
        "INSUFFICIENT_SOL_FOR_RENT",
            // A swap on Solana keeps the token account it creates (that is
            // where the shares or the coins live), so "most of it comes back"
            // would be false for it — that refund is a property of the bridge
            // order's accounts.
            (sameChain
              ? `Buying ${spotEquity?.symbol ?? "this coin"} needs at least ${(Number(requiredLamports) / 1e9).toFixed(6)} SOL in your Solana wallet ` +
                `to pay the network. `
              : `A cross-chain order needs about ${(Number(requiredLamports) / 1e9).toFixed(3)} SOL on Solana to open it — ` +
                `most of which is returned to you when the order fills. `) +
            `This wallet holds ${(Number(senderLamports) / 1e9).toFixed(6)} SOL. ` +
            `Nothing has been charged and your balance has not been touched.`,
        402,
        {
          requiredLamports: requiredLamports.toString(),
          haveLamports: senderLamports.toString(),
        }
      );
      if (r) return r;
    }
  } catch (e) {
    if (e instanceof SkipRentCheck) {
      // Not a Solana source, or not theirs to pay — nothing to check, and
      // nothing to report.
    } else {
    // Could not ASK. That is not "they have no SOL" — refuse to guess in either
    // direction, and say which it is. Proceeding would risk the very
    // lock-then-fail this guard exists to prevent.
    console.error("[intents/quote] SOL rent preflight failed:", e);
    return NextResponse.json(
      {
        error: "RENT_PREFLIGHT_UNAVAILABLE",
        detail:
          "Couldn't reach Solana to check whether this wallet can cover the order's rent. Nothing was charged — please try again shortly.",
      },
      { status: 503 }
    );
    }
  }

  // ── CUSTODY, FOR THE PREVIEW ──
  // The real path checks custody after build(), against built.actualInRaw,
  // because that is what will actually be spent. A preview stops before build,
  // so it uses the routing quote's requiredInRaw instead — the same figure one
  // step earlier and close enough to answer "is the money on the right chain",
  // which is the blocker a Quick Buy most needs to know about. Skipping it here
  // would make a preview say "fine" and the real quote then fail.
  if (dryRun) {
    try {
      const custodyMicroUsd = await readOnChainCustody(sellChain, [sender.address]);
      const needMicroUsd = rawToMicroUsd(
        decision.best.requiredInRaw,
        sellAsset.decimals
      );
      if (custodyMicroUsd < needMicroUsd) {
        blockers.push({
          code: "INSUFFICIENT_CUSTODY_ON_CHAIN",
          detail:
            `This order spends ${sellAsset.symbol} on ${CHAINS[sellChain].label}, and that wallet holds ` +
            `$${(Number(custodyMicroUsd) / 1e6).toFixed(2)} of the ` +
            `$${(Number(needMicroUsd) / 1e6).toFixed(2)} it needs. Your balance is fine — the money is ` +
            `just on another chain.`,
        });
      }
    } catch {
      // Could not ask. Report it rather than implying custody is fine.
      blockers.push({
        code: "CUSTODY_PREFLIGHT_UNAVAILABLE",
        detail: `Couldn't check your ${CHAINS[sellChain].label} balance just now.`,
      });
    }
  }

  // ── DRY RUN STOPS HERE ──
  // Everything above is pricing and preflight; everything below COMMITS — a
  // provider build (which registers an order on the rail), an intent row, and
  // the lock. A preview must do none of it.
  //
  // minReceiveRaw is derived here rather than read from the build, using the
  // same slippage formula every provider applies to its own quote. It is an
  // estimate of the floor, and the real quote's build is still authoritative.
  if (dryRun) {
    const slipDen = 10_000n;
    const slip = Math.min(intent.slippageBps, decision.best.slippageBps ?? intent.slippageBps);
    const minReceiveRaw =
      (decision.best.estimatedOutRaw * (slipDen - BigInt(slip))) / slipDen;
    return NextResponse.json({
      dryRun: true,
      // No intentId and no payload on purpose: there is nothing to submit, and
      // handing back an id would invite a caller to try.
      quote: {
        notionalMicroUsd: notionalMicroUsd.toString(),
        sigmaFeeMicroUsd: feeMicroUsd.toString(),
        sigmaFeeLabel,
        feesMicroUsd: decision.best.feesMicroUsd.toString(),
        minReceiveRaw: minReceiveRaw.toString(),
        estimatedOutRaw: decision.best.estimatedOutRaw.toString(),
        buyDecimals: decision.best.buyDecimals,
        outUsdMicro: decision.best.outUsdMicro.toString(),
        costBps: decision.best.costBps,
        provider: decision.best.provider,
        solUsd,
      },
      // Empty means a real quote would go through right now.
      blockers,
    });
  }

  // ── A PROVIDER'S BUILD-TIME REFUSAL IS A STRUCTURED ANSWER, NOT A 500 ──
  // build() runs chain reads of its own (Relay simulates the bytes and bounds
  // the sender's spend). No row and no lock exist yet, so every refusal here
  // is "nothing was charged". Map each one to a code the client renders;
  // anything else is a real bug and still propagates.
  let built: Awaited<ReturnType<ReturnType<typeof providerFor>["build"]>>;
  try {
    built = await providerFor(decision.best.provider).build(intent, decision.best);
  } catch (e) {
    if (e instanceof InsufficientSellBalanceError) {
      const haveMicroUsd = rawToMicroUsd(e.haveRaw, sellAsset.decimals);
      const needMicroUsd = rawToMicroUsd(e.needRaw, sellAsset.decimals);
      return NextResponse.json(
        {
          error: "INSUFFICIENT_CUSTODY_ON_CHAIN",
          detail:
            `This order spends ${sellAsset.symbol} on ${CHAINS[sellChain].label}, and that wallet holds ` +
            `$${(Number(haveMicroUsd) / 1e6).toFixed(2)} of the ` +
            `$${(Number(needMicroUsd) / 1e6).toFixed(2)} it needs. Nothing has been charged.`,
          chain: sellChain,
          haveMicroUsd: haveMicroUsd.toString(),
          needMicroUsd: needMicroUsd.toString(),
        },
        { status: 409 }
      );
    }
    if (e instanceof RoutePreflightUnavailableError) {
      console.warn("[intents/quote] route preflight unavailable", e.message);
      return NextResponse.json(
        {
          error: "CUSTODY_PREFLIGHT_UNAVAILABLE",
          detail: `Couldn't check this order on ${CHAINS[sellChain].label} just now. Nothing has been charged — try again in a moment.`,
        },
        { status: 503 }
      );
    }
    if (e instanceof UnsafeRouteError) {
      console.error("[intents/quote] provider route refused", decision.best.provider, e.message);
      const no = notBuilt(e, order);
      return NextResponse.json({ error: no.code, detail: no.detail }, { status: no.status });
    }
    throw e;
  }
  const evenMore = costsMore(built.actualInRaw);
  if (evenMore) return evenMore;

  // ── Bind the built bytes to the intent ──
  // The submit route re-derives this from whatever it is handed and refuses a
  // mismatch. Hashing the MESSAGE (not the whole transaction) is what makes it
  // stable across the user adding their signature.
  const builtMessageHash = builtHashOf(built);

  // ── TWO TAPS, ONE KEY: THE LOSER MUST NOT 500 ──
  // The replay check at the top of this route is a findUnique and this is the
  // create — a TOCTOU. useQuickBuyTrade's key is deterministic
  // (`qb:<chain>:<token>:<amountSol>:<10s bucket>`, useQuickBuyTrade.ts:197),
  // and the work in between — routing, the rail's build(), a Solana RPC
  // round-trip — takes seconds, so two taps of the bolt inside one bucket both
  // pass the replay check and both arrive here. One row is created; the other
  // throws P2002 on idempotencyKey and, uncaught, became an opaque 500 on a
  // request that did nothing wrong.
  //
  // NO MONEY IS AT RISK EITHER WAY, and that is worth stating so nobody
  // escalates this: the loser never reaches lockForIntent, so there is no
  // second lock, and neither provider's build() commits anything on chain
  // (DLN create-tx and Relay's re-quote both return unsigned bytes). What this
  // fixes is the error contract.
  //
  // WHAT THE LOSER IS TOLD IS NOT A FREE CHOICE. Handing back the winner's
  // payload the moment the row exists would rebuild the exact hole the replay
  // branch above closes: the row is created BEFORE lockForIntent runs, so a
  // payload returned inside that window is signable against an intent with no
  // ledger lock — the user signs, /submit broadcasts, custody leaves the chain,
  // and settlement posts nothing. So the same three questions are asked here,
  // in the same order, lockExists() included. Only a row that is genuinely
  // signable AND genuinely reserved is replayed; everything else gets the same
  // 409 the replay branch returns, which callers already handle.
  //
  // Deliberately a duplicate of that branch rather than a shared helper: this
  // is a money path, the two must never answer differently, and leaving the
  // primary branch byte-for-byte untouched is the cheaper guarantee. If either
  // changes, change both.
  const replayOnKeyConflict = async (
    e: unknown
  ): Promise<{ conflict: NextResponse }> => {
    if ((e as { code?: string } | null)?.code !== "P2002") throw e;
    const winner = await prisma.crossChainIntent.findUnique({
      where: { idempotencyKey: scopedKey },
    });
    // idempotencyKey is the ONLY @unique on CrossChainIntent (schema.prisma),
    // so a P2002 with no row under this key is not the collision we mean —
    // rethrow rather than dress an unknown constraint failure up as a replay.
    if (!winner) throw e;
    const signable =
      winner.state === "SIGNING" &&
      winner.quoteExpiresAt.getTime() >= Date.now() &&
      (await lockExists(winner.id));
    if (!signable) {
      return {
        conflict: NextResponse.json(
          {
            error: "QUOTE_STALE_RETRY",
            detail:
              "Prices moved while this was being prepared. Nothing was charged — try again.",
            state: winner.state,
          },
          { status: 409 }
        ),
      };
    }
    return {
      conflict: NextResponse.json({
        intentId: winner.id,
        // Hardcoded for the same reason the replay branch above hardcodes them,
        // and the reason /api/withdrawals could NOT: this route's sell side is
        // `const sellChain: SigmaChain = "solana"` and both providers emit kind
        // "solana-tx" for a Solana source. Whoever makes the sell side a
        // parameter must read these off the row in both places.
        chain: "solana",
        kind: "solana-tx",
        payload: (winner.quote as { payload?: string })?.payload ?? "",
        expiresAt: winner.quoteExpiresAt.toISOString(),
        replayed: true,
      }),
    };
  };

  const expiresAt = new Date(Date.now() + QUOTE_TTL_MS);
  const created = await prisma.crossChainIntent.create({
    data: {
      userId: user.id,
      // Recorded from the DECISION, never hardcoded — the row must say which
      // rail actually won, or support, analytics and the status poller all
      // read a provider that was never used.
      provider: decision.best.provider,
      state: "SIGNING",
      sellCaip2: caip2For(sellChain),
      sellToken: intent.sell.token,
      sellDecimals: intent.sell.decimals,
      sellRaw: built.actualInRaw,
      notionalMicroUsd,
      feeMicroUsd,
      buyCaip2: caip2For(body.targetChain),
      buyToken: intent.buy.token,
      // TRUE decimals from the rail, not the client's claim: both rails read
      // it from their OWN reply and return null rather than fall back to
      // `body.targetDecimals` (debridge.ts, relay.ts). It is the exponent
      // every displayed amount is rendered with; buyMinRaw below is raw units
      // and does not depend on it.
      buyDecimals: decision.best.buyDecimals,
      buyMinRaw: built.minReceiveRaw,
      providerOrderId: built.providerOrderId,
      quote: {
        payload: built.payload,
        kind: built.kind,
        netMicroUsd: decision.best.netMicroUsd.toString(),
        feesMicroUsd: decision.best.feesMicroUsd.toString(),
        solUsd,
        amountSol: body.amountSol ?? null,
        considered: decision.considered.map((c) => ({
          provider: c.provider,
          netMicroUsd: c.netMicroUsd?.toString() ?? null,
          rejected: c.rejected ?? null,
        })),
      },
      quoteExpiresAt: expiresAt,
      builtMessageHash,
      lastValidBlockHeight: built.lastValidBlockHeight,
      idempotencyKey: scopedKey,
    },
    select: { id: true },
  }).catch(replayOnKeyConflict);
  if ("conflict" in created) return created.conflict;
  const row = created;
  if (built.providerOrderId && (await closeIfShared({ id: row.id, userId: user.id, builtMessageHash }))) {
    return NextResponse.json({ error: "QUOTE_STALE_RETRY",
        detail:
          "Prices moved while this was being prepared. Nothing was charged — try again." }, { status: 409 });
  }

  // ── RESERVE THE FUNDS BEFORE THE USER CAN SIGN ──
  // The balance check above is advisory: it is a read, and two concurrent
  // quotes would both pass it. THIS is the enforcement — an atomic
  // USER_AVAILABLE -> USER_LOCKED transfer whose floor guard rejects the
  // second of two overlapping trades against the same dollars.
  //
  // It locks `sellRaw` (what actually leaves the wallet), not the headline
  // notional: deBridge's prependOperatingExpenses makes those differ, and
  // locking the smaller figure would let a signed trade spend more than was
  // reserved.
  // ── HAVING THE DOLLARS IS NOT THE SAME AS HAVING THEM *HERE* ──
  // USER_AVAILABLE is a single unscoped account: the ledger records how many
  // dollars a user has and never which chain backs them (chain identity lives
  // in USER_PENDING and is discarded at promotion). So the affordability check
  // above can pass while the stablecoin sits somewhere the sell side cannot
  // reach.
  //
  // Without this, a user with $10.73 in the ledger — $7.63 on Solana, $3.10 on
  // Base — could place a $9 order. The ledger check passes, the lock succeeds,
  // and the transaction fails at BROADCAST with a token-balance error that says
  // nothing about chains, after their balance has already dropped. That is a
  // real, reachable state on this branch right now.
  //
  // Checked against actualInRaw, not the notional: prependOperatingExpenses
  // makes what leaves the wallet larger than what was asked for, and the
  // smaller figure is exactly the one that would pass and then fail.
  try {
    const custodyMicroUsd = await readOnChainCustody(sellChain, [sender.address]);
    const needMicroUsd = rawToMicroUsd(built.actualInRaw, sellAsset.decimals);
    if (custodyMicroUsd < needMicroUsd) {
      if (!dryRun) {
        await prisma.crossChainIntent.updateMany({
          where: { id: row.id, state: "SIGNING" },
          data: { state: "FAILED", failureCode: "INSUFFICIENT_CUSTODY_ON_CHAIN", terminalAt: new Date() },
        });
      }
      const r = blocked(
        "INSUFFICIENT_CUSTODY_ON_CHAIN",
            `This order spends ${sellAsset.symbol} on ${CHAINS[sellChain].label}, and that wallet holds ` +
            `$${(Number(custodyMicroUsd) / 1e6).toFixed(2)} of the ` +
            `$${(Number(needMicroUsd) / 1e6).toFixed(2)} it needs. Your balance is fine — the money is ` +
            `just on another chain. Nothing has been charged.`,
        409,
        {
          chain: sellChain,
          haveMicroUsd: custodyMicroUsd.toString(),
          needMicroUsd: needMicroUsd.toString(),
        }
      );
      if (r) return r;
    }
  } catch (e) {
    // Could not ASK where the money is. Refuse rather than lock optimistically:
    // the whole point of this check is to avoid a lock that cannot be spent.
    //
    // Refusing is not enough on its own: the row already exists (created above)
    // and already carries a signable payload, so returning 503 here without
    // moving it left a SIGNING intent with no lock behind it. The branch 20
    // lines up flips to FAILED for exactly this reason; this one did not, and
    // the asymmetry was the whole window. Mirror it.
    //
    // No `if (!dryRun)` guard, deliberately, even though the sibling has one:
    // dryRun returns at the early exit above, before the row is created at all,
    // so this path is unreachable with dryRun set. Guarding on it here would
    // read as though a dryRun row could exist.
    await prisma.crossChainIntent
      .updateMany({
        where: { id: row.id, state: "SIGNING" },
        data: {
          state: "FAILED",
          failureCode: "CUSTODY_PREFLIGHT_UNAVAILABLE",
          terminalAt: new Date(),
        },
      })
      .catch(() => {
        // Best effort. If this write fails the row stays SIGNING, and the
        // replay guard above plus the /submit guard still refuse it — the
        // sweeper then closes it as ABANDONED_BEFORE_SIGNING. Never let a
        // bookkeeping failure turn a 503 into a 500.
      });
    console.error("[intents/quote] custody preflight failed:", e);
    return NextResponse.json(
      {
        error: "CUSTODY_PREFLIGHT_UNAVAILABLE",
        detail: `Couldn't check your ${CHAINS[sellChain].label} balance just now. Nothing was charged — please try again shortly.`,
      },
      { status: 503 }
    );
  }

  // ── THE SECOND PLACE VALUE LEAVES ──
  // /api/withdrawals refuses before taking a lock when the ledger fails its
  // own consistency check (withdrawals/route.ts:187). This route takes a lock
  // too, and then real custody is spent on the source chain and bridged — so
  // it is an exit in exactly the same sense, and it was not gated.
  //
  // The claim that it was gated is written down in scripts/intent-watcher.ts:
  // "the halt is enforced where value actually leaves — /api/withdrawals calls
  // solvencyBlock()". That sentence is why the gap survived: it names ONE exit
  // and reads as though it enumerated them all. Corrected there too.
  //
  // Placement is deliberate on both sides. AFTER the dryRun return above, so a
  // price preview still works during an accounting incident — a quote moves
  // nothing. BEFORE lockForIntent, because once the lock is posted the money
  // is committed and refusing is no longer free. Same 503 shape as the
  // withdrawal path so a client already handling LEDGER_UNHEALTHY needs no
  // change.
  //
  // solvencyBlock is the LOCAL gate on purpose (reconcile.ts:267-277): two
  // indexed queries, no RPC. The custody check is excluded there precisely so
  // an RPC outage cannot block money that is perfectly well backed.
  const unhealthy = await solvencyBlock();
  if (unhealthy) {
    console.error(
      `[intents/quote] REFUSED — ${unhealthy.check}: ${unhealthy.detail}`
    );
    // The row already exists (created above) and already carries a signable
    // payload, so returning 503 without moving it would leave exactly the
    // lockless SIGNING row that 0dd6a83 closed — this refusal is a third
    // instance of the same shape as the custody-preflight catch below. Flip it
    // terminally for the same reason, and best-effort for the same reason:
    // the replay guard and the /submit lock gate both refuse it anyway, and
    // the sweeper closes it as ABANDONED_BEFORE_SIGNING, so a failed
    // bookkeeping write must never turn this 503 into a 500.
    await prisma.crossChainIntent
      .updateMany({
        where: { id: row.id, state: "SIGNING" },
        data: {
          state: "FAILED",
          failureCode: "LEDGER_UNHEALTHY",
          terminalAt: new Date(),
        },
      })
      .catch(() => {});
    return NextResponse.json(
      {
        error: "LEDGER_UNHEALTHY",
        detail:
          "Trading is paused: the ledger failed an internal consistency " +
          "check. This is deliberate — funds are not at risk, but nothing " +
          "moves until it is explained.",
        check: unhealthy.check,
      },
      { status: 503 }
    );
  }

  const lock = await lockForIntent({
    id: row.id,
    userId: user.id,
    sellRaw: built.actualInRaw,
    sellDecimals: intent.sell.decimals,
    feeMicroUsd,
  });
  if (!lock.ok && lock.reason === "ORDER_CLOSED") {
    // Closed while it was being prepared, so nothing was reserved for it.
    return NextResponse.json({ error: "QUOTE_STALE_RETRY",
        detail:
          "Prices moved while this was being prepared. Nothing was charged — try again." }, { status: 409 });
  }
  if (!lock.ok) {
    // Roll the intent forward to a terminal state rather than leaving a
    // SIGNING row the user could still submit against.
    // No lock was taken, so there is nothing to release — but the row must not
    // stay SIGNING or the user could still submit against it.
    await prisma.crossChainIntent.updateMany({
      where: { id: row.id, state: "SIGNING" },
      data: {
        state: "FAILED",
        failureCode: "INSUFFICIENT_BALANCE_AT_LOCK",
        terminalAt: new Date(),
      },
    });
    // Deliberately does NOT assert which of the two causes it was. The reserve
    // is taken against actualInRaw while the affordability gate above tested
    // the notional, so this fires both when the balance genuinely moved and
    // when it did not and the route simply costs more than the headline.
    // Naming only the first was wrong in the second case.
    return NextResponse.json({ error: "INSUFFICIENT_BALANCE",
        detail:
          "There wasn't enough to reserve for this order. Either your balance " +
          "changed while it was being placed, or this route's actual input is " +
          "larger than the amount shown — some bridges add their operating cost " +
          "to what you sell. Nothing was charged." }, { status: 402 });
  }

  return NextResponse.json({
    intentId: row.id,
    chain: sellChain,
    kind: built.kind,
    payload: built.payload,
    expiresAt: expiresAt.toISOString(),
    quote: {
      notionalMicroUsd: notionalMicroUsd.toString(),
      // Sigma's own fee, separate from the rail's. The UI shows ONE number to
      // the user; this is the part of it that is ours.
      sigmaFeeMicroUsd: feeMicroUsd.toString(),
      sigmaFeeLabel,
      feesMicroUsd: decision.best.feesMicroUsd.toString(),
      minReceiveRaw: built.minReceiveRaw.toString(),
      // What the user actually receives, and what it is worth — so the UI can
      // show "≈ 0.0426 WETH (~$99.13)" and warn when costBps is ugly.
      estimatedOutRaw: decision.best.estimatedOutRaw.toString(),
      buyDecimals: decision.best.buyDecimals,
      outUsdMicro: decision.best.outUsdMicro.toString(),
      costBps: decision.best.costBps,
      provider: decision.best.provider,
      solUsd,
    },
  });
}
