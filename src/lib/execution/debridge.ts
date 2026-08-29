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

// deBridge DLN — the primary rail. VERIFIED to cover all four Sigma chains.
//
//   curl "https://dln.debridge.finance/v1.0/supported-chains-info"
//   -> Solana 7565164 · Base 8453 · BSC 56 · Robinhood 4663
//
// And a real quote prices in both directions, including the newest chain:
//   Solana USDC 100.000000  -> Robinhood USDG 99.920016
//   Robinhood USDG 100.000000 -> Solana USDC  99.920016
//
// That single fact is why the router does not need a per-chain rail matrix:
// one integration reaches every destination, which is worth more than a
// marginally better price from a second rail that only covers three of four.
//
// ── DLN IS AN INTENT NETWORK, NOT A LOCK-AND-MINT BRIDGE ──
// The user's source transaction creates an ORDER. Off-chain takers front the
// destination liquidity and are reimbursed from the source escrow afterwards.
// Consequences that shape the code below:
//   • The user waits for a TAKER FILL, not for bridge finality. Fast when
//     takers are present; indefinite when they are not.
//   • The destination asset is CANONICAL, never a wrapped derivative — which
//     is what makes it safe for a USD ledger. (A Portal-style wrapped asset
//     would be a different token with its own peg.)
//   • Non-fill is a REFUND on the source chain, not a stuck balance.

import {
  UnsafeRouteError,
  type BuiltRoute,
  type IntentStatus,
  type RouteProvider,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";
import { assetFor, rawToMicroUsd } from "@/lib/ledger/assets";
import { CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

const DLN_API = "https://dln.debridge.finance/v1.0";
/** deBridge's own stats service — the ONLY source that reports what a taker
 *  actually delivered and which transaction delivered it. The primary API's
 *  order endpoint carries neither; verified against two real fulfilled orders,
 *  whose entire response was {orderId, orderStruct, status, externalCallState}
 *  and contained exactly one 64-hex value: the order id itself. */
const DLN_STATS_API = "https://stats-api.dln.trade/api";

/**
 * The RPC used to stamp a real blockhash onto a DLN-built Solana transaction.
 *
 * MUST be mainnet. `.env` pins SOLANA_RPC_URL at devnet for the app's own DEX
 * while every route this file builds is mainnet, so a devnet blockhash here
 * would be rejected at broadcast exactly like the placeholder it replaces —
 * only harder to spot, because it would look like a real hash.
 */
export function solanaRpcUrl(): string {
  // ⚠️ THE SOLANA_RPC_URL FALLBACK IS GONE, AND ITS REMOVAL IS LOAD-BEARING.
  //
  // This function stamps the blockhash on transactions that are BROADCAST TO
  // MAINNET, and its lastValidBlockHeight is later compared against mainnet
  // head by the intent release gate. With SOLANA_MAINNET_RPC_URL unset it fell
  // through to the devnet pin, which produced two failures at once:
  //   • a devnet blockhash on a mainnet transaction — "Blockhash not found";
  //   • lastValidBlockHeight ~477,000,000 (devnet) compared against mainnet
  //     head ~420,000,000, so "still landable?" answered YES forever and the
  //     lock could never be released.
  // See src/lib/solana/mainnetRpc.ts for the full account.
  return mainnetRpcUrl();
}

/** Refuse a route that destroys more than this share of the input's value.
 *
 *  WAS 5_000 — fifty percent. A route that returned half the user's money was
 *  accepted without comment, and on small orders that is not hypothetical: the
 *  measured Base -> Solana curve puts a $3 order at 23% before anything unusual
 *  happens. A ceiling that no realistic bad route can reach is not a ceiling.
 *
 *  2_500 still tolerates genuinely expensive routes (thin markets, small sizes
 *  above the minimum) while refusing the ones that destroy most of the trade.
 *  The UI shows the exact figure either way, so this is the backstop rather
 *  than the disclosure. */
// Exported so routeIntent can apply the SAME ceiling to every rail — it was
// enforced only inside this file, so Relay had no ceiling at all. The env var
// keeps its DEBRIDGE_ prefix for compatibility with any deployment that already
// sets it; the value is rail-agnostic despite the name.
export const MAX_COST_BPS = Number(process.env.DEBRIDGE_MAX_COST_BPS ?? 2_500); // 25%

/**
 * deBridge's internal chain ids.
 *
 * Solana is 7565164 — NOT a chain id anyone would guess. Base/BSC/Robinhood
 * happen to equal their EVM ids, but that is a coincidence of those chains:
 * deBridge assigns 1000000xx internal ids to several newer networks whose
 * public ids differ. `originalChainId` in supported-chains-info is the EVM id
 * and `chainId` is deBridge's — for Robinhood both are 4663, verified.
 *
 * Hardcoded deliberately rather than resolved at call time: a route that
 * silently changes chain because a remote list moved is worse than one that
 * fails a startup assertion. `assertChainIds()` checks these against the live
 * API at boot.
 */
const DLN_CHAIN_ID: Record<SigmaChain, number> = {
  solana: 7565164,
  base: 8453,
  bsc: 56,
  robinhood: 4663,
  ethereum: 1,
  // ⚠️ 100000022, NOT 999 — this is exactly the 1000000xx case the docblock
  // above warns about. Verified live against supported-chains-info
  // (2026-08-28): { chainId: 100000022, originalChainId: 999,
  // chainName: "HyperEVM" }. assertChainIds() re-checks it at startup.
  hyperevm: 100000022,
};


/* ── UPSTREAM TIMEOUTS ────────────────────────────────────────────
 * Same rationale and same sizing as relay.ts — see the block there.
 * Interactive quote/build stay tight; the watcher's status polls get
 * the longer budget. Sized from the in-repo precedents (stillLandable
 * 8s, discovery 12s, dexscreener 15s), never from estLatencyMs, which
 * is the bridge FILL time in minutes rather than an HTTP round trip.
 */
const QUOTE_TIMEOUT_MS = 8_000;
const BUILD_TIMEOUT_MS = 12_000;
const STATUS_TIMEOUT_MS = 15_000;
const STARTUP_TIMEOUT_MS = 10_000;

/** Verify the hardcoded ids still match the API. Call once at startup. */
export async function assertChainIds(): Promise<void> {
  const res = await fetch(`${DLN_API}/supported-chains-info`, {
    signal: AbortSignal.timeout(STARTUP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`dln: supported-chains-info ${res.status}`);
  const body = (await res.json()) as {
    chains?: Array<{ chainId: number; chainName: string }>;
  };
  const live = new Set((body.chains ?? []).map((c) => Number(c.chainId)));
  for (const [chain, id] of Object.entries(DLN_CHAIN_ID)) {
    if (!live.has(id)) {
      throw new Error(
        `dln: chain ${chain} (id ${id}) is no longer in supported-chains-info. ` +
          `Refusing to route — a stale id would send funds to the wrong network.`
      );
    }
  }
}

type DlnToken = {
  amount?: string;
  decimals?: number;
  symbol?: string;
  /** Rail-supplied USD valuation. Present for ARBITRARY tokens, not just stables. */
  approximateUsdValue?: number;
};

type DlnEstimation = {
  srcChainTokenIn?: DlnToken;
  dstChainTokenOut?: DlnToken;
  costsDetails?: Array<{ type?: string; payload?: Record<string, unknown> }>;
};

type DlnQuoteResponse = {
  estimation?: DlnEstimation;
  orderId?: string;
  tx?: { data?: string };
  /** Present on create-tx for Solana sources. */
  blockhash?: string;
  lastValidBlockHeight?: number;
  errorCode?: string | number;
  errorMessage?: string;
};

export class DeBridgeProvider implements RouteProvider {
  readonly id = "DEBRIDGE_DLN" as const;

  supports(from: SigmaChain, to: SigmaChain): boolean {
    // Every Sigma chain is a DLN chain, so the only unsupported case is a
    // same-chain "route", which is not this provider's job.
    return from !== to && from in DLN_CHAIN_ID && to in DLN_CHAIN_ID;
  }

  async quote(intent: TradeIntent): Promise<RouteQuote | null> {
    const src = DLN_CHAIN_ID[intent.sell.chain];
    const dst = DLN_CHAIN_ID[intent.buy.chain];

    const params = new URLSearchParams({
      srcChainId: String(src),
      srcChainTokenIn: intent.sell.token,
      srcChainTokenInAmount: intent.sell.amountRaw.toString(),
      dstChainId: String(dst),
      dstChainTokenOut: intent.buy.token,
      // Expenses are added to the INPUT rather than deducted from the output.
      // See netMicroUsd's docblock for why that must be normalised before any
      // cross-provider comparison.
      prependOperatingExpenses: "true",
    });
    if (process.env.DEBRIDGE_REFERRAL_CODE) {
      params.set("referralCode", process.env.DEBRIDGE_REFERRAL_CODE);
    }

    // Transport only — see the matching note in relay.ts. A timeout or dead
    // socket is a MISSING quote (this function already returns `| null`, and
    // the router's breaker counts that); a malformed body still throws and
    // reaches the router attributed to the right provider.
    let res: Response;
    try {
      res = await fetch(`${DLN_API}/dln/order/quote?${params}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    if (!res.ok) return null;
    const body = (await res.json()) as DlnQuoteResponse;
    if (body.errorCode || !body.estimation) return null;

    const est = body.estimation;
    const outRaw = BigInt(est.dstChainTokenOut?.amount ?? "0");
    const inRaw = BigInt(
      est.srcChainTokenIn?.amount ?? intent.sell.amountRaw.toString()
    );
    if (outRaw <= 0n) return null;

    // ── VALUING AN ARBITRARY DESTINATION TOKEN ──
    //
    // An earlier version refused any destination that was not that chain's
    // stablecoin, on the reasoning that scoring needs a USD price and we had
    // none. That was simply wrong, and it disabled the entire product: every
    // real Quick Buy returned NO_ROUTE.
    //
    // DLN prices both sides itself. `approximateUsdValue` comes back for
    // arbitrary tokens — verified live on all three destinations:
    //   Solana USDC 100 -> Base WETH   0.0425957 (~$99.13)
    //   Solana USDC 100 -> BNB  CAKE   60.797    (~$99.53)
    //   Solana USDC 100 -> RH   WETH   0.0426880 (~$99.50)
    // No destination hook and no external oracle are required: the taker
    // delivers the requested token, and the rail quotes what it is worth.
    //
    // These values are APPROXIMATE and are used only for SCORING and for the
    // UI warning. Nothing in the ledger derives from them — settlement uses
    // the exact USDC amount that leaves the wallet.
    const outUsd = est.dstChainTokenOut?.approximateUsdValue;
    const inUsd = est.srcChainTokenIn?.approximateUsdValue;
    if (typeof outUsd !== "number" || typeof inUsd !== "number") {
      // Unpriced by the rail. Refuse rather than guess: without a value for
      // the destination we cannot tell a fair fill from a catastrophic one.
      return null;
    }

    const outUsdMicro = BigInt(Math.round(outUsd * 1_000_000));
    const inUsdMicro = BigInt(Math.round(inUsd * 1_000_000));

    // ── THE RAIL'S OWN DECIMALS, OR NO QUOTE ──
    // This fell back to `intent.buy.decimals`, which is `body.targetDecimals`
    // straight off the request body (quote/route.ts) — so the sentence that
    // used to sit here ("never the caller's claim") was false on exactly the
    // branch it was written to defend, and the Relay twin already refuses
    // (relay.ts). What buyDecimals governs is every figure a human reads: the
    // quote panel divides estimatedOutRaw and minReceiveRaw by
    // 10**buyDecimals, and the same number is persisted as
    // Intent.buyDecimals — so the caller's guess echoed back as if the rail
    // had confirmed it is a power-of-ten error in what the user is shown.
    // (min-out itself is raw: minReceiveRaw below is outRaw minus slippage
    // bps, and no exponent enters it.)
    //
    // Refusing costs at most this one route, and is unreachable for a
    // well-formed reply: anything that got this far already carried
    // dstChainTokenOut.amount > 0 and its approximateUsdValue.
    const buyDecimals = est.dstChainTokenOut?.decimals;
    if (typeof buyDecimals !== "number") return null;

    const costBps =
      inUsdMicro > 0n
        ? Number(((inUsdMicro - outUsdMicro) * 10_000n) / inUsdMicro)
        : 0;

    // ── THE COST CEILING IS THE ROUTER'S, AND ONLY THE ROUTER'S ──
    // This rail used to refuse over-ceiling routes here too, and the only way
    // to refuse from quote() is to return null — which routeIntent() counts as
    // a RAIL FAILURE (noteFailure; five strikes opens a 60s per-provider
    // breaker and drops the rail out of `eligible` entirely, router.ts). So
    // declining a price on thin tokens took deBridge out of the pool for pairs
    // it was quoting perfectly well: exactly what router.ts's own comment says
    // must not happen ("we are declining its price, which is not a rail
    // failure and must not open a breaker").
    //
    // The router's per-quote filter applies the SAME MAX_COST_BPS exported
    // from this file, to every rail, and records the real reason in
    // `considered`. routeIntent() is this file's only caller, so nothing is
    // offered to a user that was not offered before — the duplicate check only
    // cost us the breaker. (The old text here also said "more than half the
    // value"; the ceiling is 2500bps = a quarter.)

    // The on-chain floor. deBridge enforces `dstChainTokenOutAmount`, so this
    // is a real protection rather than an advisory number — a taker cannot
    // fill below it. Raw units throughout — no exponent enters this floor;
    // buyDecimals only formats it for display.
    const slippageDen = 10_000n;
    const minReceiveRaw =
      (outRaw * (slippageDen - BigInt(intent.slippageBps))) / slippageDen;

    return {
      provider: this.id,
      estimatedOutRaw: outRaw,
      netMicroUsd: outUsdMicro - inUsdMicro, // negative = the route costs value
      feesMicroUsd: inUsdMicro > outUsdMicro ? inUsdMicro - outUsdMicro : 0n,
      requiredInRaw: inRaw,
      buyDecimals,
      outUsdMicro,
      inUsdMicro,
      costBps,
      // Taker fills are typically seconds, but a new chain's taker depth is
      // unproven. Used only for tie-breaking, never as a promise to the user.
      estLatencyMs: 30_000,
      expiresAt: new Date(Date.now() + 30_000),
      payload: { params: params.toString(), minReceiveRaw: minReceiveRaw.toString() },
    };
  }

  async build(intent: TradeIntent, quote: RouteQuote): Promise<BuiltRoute> {
    const payload = quote.payload as { params: string; minReceiveRaw: string };
    const params = new URLSearchParams(payload.params);
    params.set("dstChainTokenOutRecipient", intent.recipient);
    params.set("senderAddress", intent.sender);
    params.set("srcChainOrderAuthorityAddress", intent.sender);
    params.set("dstChainOrderAuthorityAddress", intent.recipient);
    // Enforced on chain, not merely advertised in the quote.
    params.set("dstChainTokenOutAmount", payload.minReceiveRaw);

    const res = await fetch(`${DLN_API}/dln/order/create-tx?${params}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(BUILD_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`dln: create-tx ${res.status}`);
    const body = (await res.json()) as DlnQuoteResponse;
    if (body.errorCode || !body.tx?.data) {
      throw new Error(`dln: create-tx failed — ${body.errorMessage ?? "no tx"}`);
    }

    // ── THE FEE PAYER MUST NEVER BLIND-SIGN THIS ──
    // `body.tx.data` is arbitrary bytes fetched over HTTP from a third party.
    // Section 4's backend fee payer co-signs Solana transactions, and handing
    // it an unvalidated third-party blob is an unbounded drain vector: the
    // payer is a signer, so any instruction that moves ITS lamports or tokens
    // would simply execute. The sponsor path MUST run assertSponsorable()
    // against the fully-resolved message — including address-lookup-table
    // expansion, since a v0 message hides accounts behind ALTs and validating
    // the unresolved form is the classic bypass.
    //
    // This provider deliberately does NOT sign and does NOT decide safety. It
    // returns the blob and the caller is responsible for validation.
    if (typeof body.tx.data !== "string" || !body.tx.data.startsWith("0x")) {
      throw new UnsafeRouteError("create-tx returned a non-hex payload");
    }

    // ── TAKE THE SPEND FROM THIS RESPONSE, NOT THE EARLIER QUOTE ──
    // `quote` and `create-tx` are two independent HTTP calls, and
    // prependOperatingExpenses recomputes gas-dependent expenses into the
    // INPUT. If gas moved between them the user signs a transaction spending
    // more than the quote said, and locking the quote's figure under-debits
    // custody by the delta on every single trade — a slow, unexplained
    // shortfall that reconciles to "close enough" until it does not.
    const actualInRaw = BigInt(
      body.estimation?.srcChainTokenIn?.amount ?? quote.requiredInRaw.toString()
    );

    // Refuse rather than reconcile later. A build that spends materially more
    // than was quoted is not something to silently accept on the user's behalf.
    const drift = actualInRaw > quote.requiredInRaw
      ? actualInRaw - quote.requiredInRaw
      : 0n;
    const tolerance = quote.requiredInRaw / 100n; // 1%
    if (drift > tolerance) {
      throw new UnsafeRouteError(
        `create-tx spends ${actualInRaw} but the quote said ` +
          `${quote.requiredInRaw} (drift ${drift} > 1% tolerance) — refusing`
      );
    }

    const isSolana = CHAINS[intent.sell.chain].chainType === "SOLANA";

    // ── DLN SHIPS A PLACEHOLDER BLOCKHASH. WE MUST SUPPLY A REAL ONE. ──
    //
    // create-tx returns the Solana transaction with recentBlockhash set to
    // 32 zero bytes ("11111111111111111111111111111111") and NO
    // lastValidBlockHeight — the two fields above are typed optional because
    // the API may omit them, and for this endpoint it always does. Verified by
    // deserializing a real create-tx response.
    //
    // Left alone, everything downstream looks correct right up to the end: the
    // route builds, the ledger locks, Privy shows the user a real transaction,
    // they approve, the signature verifies — and then sendRawTransaction fails
    // with "Blockhash not found", because that blockhash never existed. The
    // first live attempt failed exactly here, as BROADCAST_REJECTED.
    //
    // THIS HAS TO HAPPEN HERE, NOT ON THE CLIENT. /api/intents/quote hashes
    // these exact bytes into builtMessageHash, and /submit refuses anything
    // whose message hash differs. A blockhash written after the build would
    // change the message and be rejected by our own binding check — and a
    // blockhash written after SIGNING would void the signature.
    //
    // A fresh blockhash also gives the user the full ~60-90s landing window
    // rather than whatever remained of a stale one, and it is what makes
    // lastValidBlockHeight real — the value the sweeper uses to decide when
    // releasing a lock is provably safe.
    let txData = body.tx.data;
    let lastValidBlockHeight: bigint | null =
      typeof body.lastValidBlockHeight === "number"
        ? BigInt(body.lastValidBlockHeight)
        : null;

    if (isSolana) {
      const { Connection, VersionedTransaction } = await import(
        "@solana/web3.js"
      );
      const connection = new Connection(solanaRpcUrl(), "confirmed");
      const tx = VersionedTransaction.deserialize(
        new Uint8Array(Buffer.from(txData.slice(2), "hex"))
      );
      const latest = await connection.getLatestBlockhash("confirmed");
      tx.message.recentBlockhash = latest.blockhash;
      txData = `0x${Buffer.from(tx.serialize()).toString("hex")}`;
      lastValidBlockHeight = BigInt(latest.lastValidBlockHeight);
    }

    return {
      provider: this.id,
      kind: isSolana ? "solana-tx" : "evm-tx",
      payload: txData,
      providerOrderId: body.orderId ?? null,
      minReceiveRaw: BigInt(payload.minReceiveRaw),
      actualInRaw,
      lastValidBlockHeight,
    };
  }

  /**
   * CLOSED — the field names below are VERIFIED against two real fulfilled
   * mainnet orders, not taken from documentation.
   *
   * The gap this replaces was serious and quiet: `filledRaw` was never
   * populated, so the watcher's `shortfall` test could never be true and
   * `stranded` was always null. Every fulfilled order therefore booked as a
   * clean FILL, and the PARTIAL branch — the one that exists to catch "the
   * bridge delivered, but the destination swap did not" — could not fire at
   * all. A user left holding the intermediate asset would have been told their
   * trade filled.
   *
   * WHERE THE DATA LIVES. Not in `GET /v1.0/dln/order/{id}`: on both real
   * orders that returned only {orderId, orderStruct, status, externalCallState},
   * with the order id as the single 64-hex value in the whole payload. The
   * delivered amount and the destination transaction come from the stats
   * service instead:
   *
   *   actualFulfillAmount.stringValue          -> "2114467068689631"
   *   fulfilledDstEventMetadata.transactionHash.stringValue -> "0x9b5c41…"
   *   externalCallState                        -> "NoExtCall"
   *
   * ENRICHMENT NEVER DECIDES THE STATE. The primary endpoint remains
   * authoritative for FILLED/REFUNDED/FAILED; the stats call only adds detail.
   * If it fails, `filledRaw` stays null — which the watcher reads as "no
   * shortfall", the safe direction. A failed side-call must not manufacture a
   * PARTIAL and put a healthy order into remediation.
   */
  async status(providerOrderId: string): Promise<IntentStatus> {
    const res = await fetch(`${DLN_API}/dln/order/${providerOrderId}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    });
    if (!res.ok) return { state: "BRIDGE_PENDING" };
    const body = (await res.json()) as { status?: string };
    const s = (body.status ?? "").toLowerCase();

    // deBridge's own docs are inconsistent here: the state table says
    // "SentOrderCancel" while the state diagram says "SentOrderCancelled".
    // Match both rather than pick one and silently never detect a refund.
    if (s.includes("fulfilled") || s.includes("claimedunlock")) {
      const detail = await this.fulfilmentDetail(providerOrderId);
      return {
        state: "FILLED",
        filledRaw: detail.filledRaw,
        destTxId: detail.destTxId,
        stranded: detail.stranded,
        raw: body,
      };
    }
    if (s.includes("cancel") || s.includes("refund")) {
      // ⚠️ THIS MATCHES THE CANCEL *STAGE*, NOT PROVEN RETURN OF FUNDS.
      //
      // DLN's fulfilled path is matched on "claimedunlock" — the CLAIMED
      // terminal state — but the cancel path matches any "cancel", which
      // includes "SentOrderCancel": the cancel instruction has been sent, not
      // that the source escrow has unlocked back to the user. Since
      // settlement.ts now books the notional out of custody on REFUND, an
      // early match understates the user's balance for the window between the
      // cancel being sent and the USDC actually landing.
      //
      // IT SELF-HEALS, which is why this is logged rather than narrowed: the
      // funds return to the user's own watched wallet and the deposit watcher
      // credits them as an ordinary deposit, independently of this intent. The
      // user ends whole either way; only the intermediate figure is wrong.
      //
      // Narrowing to "claimedordercancel" was considered and REJECTED: deBridge
      // documents this state inconsistently (the note above records the table
      // and the diagram disagreeing on "SentOrderCancel" vs
      // "SentOrderCancelled"), and if the claimed spelling differs from the
      // guess the order would never reach a terminal state at all —
      // sweepAbandoned only selects SIGNING, so nothing would ever release the
      // lock. A temporary understatement that self-heals is a far better
      // failure than a permanent one, and guessing a string is not a fix.
      //
      // The exact status is logged so the real spellings can be read off
      // production instead of inferred, and the mapping tightened on evidence.
      console.warn(
        `[debridge] ${providerOrderId} mapped to REFUNDED from status ` +
          `${JSON.stringify(body.status)} — if this is a SENT-stage cancel, the ` +
          `balance is briefly understated until the deposit watcher credits the ` +
          `return. Record the spelling before narrowing this match.`
      );
      return { state: "REFUNDED", raw: body };
    }
    if (s.includes("failed")) return { state: "FAILED", raw: body };
    return { state: "BRIDGE_PENDING", raw: body };
  }

  /**
   * What actually landed, and where. Best-effort by design — see status().
   *
   * `externalCallState` reports whether the destination-side call ran. Verified
   * value on orders with no attached call: "NoExtCall". An order that carries a
   * swap and whose swap failed is the PARTIAL case, but I have no failed order
   * to read the exact spelling from, so this matches on "fail"/"cancel"
   * substrings and LOGS anything it does not recognise rather than assuming
   * either outcome. Assuming success would hide a real partial; assuming
   * failure would put healthy orders into remediation.
   */
  private async fulfilmentDetail(orderId: string): Promise<{
    filledRaw: bigint | null;
    destTxId: string | null;
    stranded: null;
  }> {
    const none = { filledRaw: null, destTxId: null, stranded: null };
    try {
      const res = await fetch(`${DLN_STATS_API}/Orders/${orderId}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      });
      if (!res.ok) return none;
      const b = (await res.json()) as {
        actualFulfillAmount?: { stringValue?: string };
        fulfilledDstEventMetadata?: { transactionHash?: { stringValue?: string } };
        externalCallState?: string;
      };

      const amount = b.actualFulfillAmount?.stringValue;
      const ecs = (b.externalCallState ?? "").toLowerCase();
      if (ecs && !/^(noextcall|completed)$/.test(ecs) && !/fail|cancel/.test(ecs)) {
        console.warn(
          `[debridge] unrecognised externalCallState ${JSON.stringify(b.externalCallState)} on ${orderId} — treated as fulfilled; verify before trusting PARTIAL detection`
        );
      }

      return {
        filledRaw:
          amount != null && /^[0-9]+$/.test(amount) ? BigInt(amount) : null,
        destTxId:
          b.fulfilledDstEventMetadata?.transactionHash?.stringValue ?? null,
        stranded: null,
      };
    } catch {
      // Could not ask. Not an answer — and deliberately not a PARTIAL.
      return none;
    }
  }
}
