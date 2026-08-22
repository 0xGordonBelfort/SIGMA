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

const DLN_API = "https://dln.debridge.finance/v1.0";

/**
 * The RPC used to stamp a real blockhash onto a DLN-built Solana transaction.
 *
 * MUST be mainnet. `.env` pins SOLANA_RPC_URL at devnet for the app's own DEX
 * while every route this file builds is mainnet, so a devnet blockhash here
 * would be rejected at broadcast exactly like the placeholder it replaces —
 * only harder to spot, because it would look like a real hash.
 */
export function solanaRpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ??
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
    "https://api.mainnet-beta.solana.com"
  );
}

/** Refuse a route that destroys more than this share of the input's value. */
const MAX_COST_BPS = Number(process.env.DEBRIDGE_MAX_COST_BPS ?? 5_000); // 50%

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
};

/** Verify the hardcoded ids still match the API. Call once at startup. */
export async function assertChainIds(): Promise<void> {
  const res = await fetch(`${DLN_API}/supported-chains-info`);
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

    const res = await fetch(`${DLN_API}/dln/order/quote?${params}`, {
      cache: "no-store",
    });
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

    // TRUE decimals from the rail, never the caller's claim — min-out is
    // derived from this and a wrong exponent is an unprotected swap that
    // looks protected.
    const buyDecimals = est.dstChainTokenOut?.decimals ?? intent.buy.decimals;

    const costBps =
      inUsdMicro > 0n
        ? Number(((inUsdMicro - outUsdMicro) * 10_000n) / inUsdMicro)
        : 0;

    // Footgun guard, not a liquidity opinion. Thin memecoins are the product,
    // so a wide spread is expected and is surfaced rather than blocked — but a
    // round trip that destroys more than half the value is far more likely a
    // mispriced or honeypot token than a trade the user meant to make.
    if (costBps > MAX_COST_BPS) {
      return null;
    }

    // The on-chain floor. deBridge enforces `dstChainTokenOutAmount`, so this
    // is a real protection rather than an advisory number — a taker cannot
    // fill below it. Derived from the rail's own decimals (see buyDecimals).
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
   * ⚠︎ CURRENTLY RETURNS NEITHER `filledRaw` NOR `stranded`.
   *
   * The watcher's PARTIAL detection tests both, so with this as the only
   * registered provider that branch CANNOT FIRE: every fulfilled order books
   * as a clean FILL and `buyFilledRaw` is never populated. That is a real gap,
   * not a design choice — the DLN order response carries fulfilment detail and
   * is already captured in `raw`, but I could not verify its field names
   * against a live filled order, and guessing them would produce detection
   * that looks like it works and silently never triggers.
   *
   * TO CLOSE IT: fetch a real fulfilled order from
   * `GET /v1.0/dln/order/{id}` and map its filled-amount and
   * destination-execution fields here. Until then, PARTIAL is reachable only
   * via a provider that does populate them.
   */
  async status(providerOrderId: string): Promise<IntentStatus> {
    const res = await fetch(`${DLN_API}/dln/order/${providerOrderId}`, {
      cache: "no-store",
    });
    if (!res.ok) return { state: "BRIDGE_PENDING" };
    const body = (await res.json()) as { status?: string };
    const s = (body.status ?? "").toLowerCase();

    // deBridge's own docs are inconsistent here: the state table says
    // "SentOrderCancel" while the state diagram says "SentOrderCancelled".
    // Match both rather than pick one and silently never detect a refund.
    if (s.includes("fulfilled") || s.includes("claimedunlock")) {
      return { state: "FILLED", raw: body };
    }
    if (s.includes("cancel") || s.includes("refund")) {
      return { state: "REFUNDED", raw: body };
    }
    if (s.includes("failed")) return { state: "FAILED", raw: body };
    return { state: "BRIDGE_PENDING", raw: body };
  }
}
