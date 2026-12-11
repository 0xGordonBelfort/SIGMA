import { NextResponse } from "next/server";
import { z } from "zod";
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { caip2For, MONEY_CHAINS, type SigmaChain } from "@/lib/wallets/chains";
import { assetFor, microUsdToRaw, rawToMicroUsd } from "@/lib/ledger/assets";
import { BPS_DENOMINATOR, feeLabel, resolveFeeTier } from "@/lib/launchpad/fees";
import { spotEquityForMint } from "@/lib/stocks/spotEquities";
import { dispatchFor, providerFor, routeIntent, type RouteDecision } from "@/lib/execution/router";
import {
  InsufficientSellBalanceError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type TradeIntent,
} from "@/lib/execution/types";
import { MAX_COST_BPS } from "@/lib/execution/debridge";
import { MAX_SLIPPAGE_BPS } from "@/lib/trading/slippage";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import {
  FEE_TREASURY_SOLANA_ENV,
  feeLegMint,
  forbiddenTreasuryReason,
  readSolanaFeeTreasury,
  treasuryTokenAccountProblem,
  treasuryUsdcAccount,
} from "@/lib/execution/feeLeg";
import {
  LINKED_BUY_MIN_LAMPORTS,
  LINKED_BUY_TTL_MS,
  canonicalSolanaAddress,
  linkedBuyClosedDetail,
  linkedBuyFeeRefusal,
  linkedBuyKey,
  messageHashHex,
  signLinkedBuyBinding,
} from "@/lib/wallets/linkedBuy";

// /api/wallets/linked-buy — a linked wallet buys a tokenized stock with its
// OWN USDC, and Sigma's fee rides in the same transaction.
//
//   GET  ?address=   the linked wallet's own USDC and SOL (mainnet), for the
//                    ticket's Balance and MAX.
//   POST             price (dryRun) or build the buy. Never signs, never
//                    broadcasts, never touches the USD ledger.
//   POST ./submit    relay the signed bytes (verified against the binding).
//   GET  ./status    has it landed.
//
// Founder, 2026-12-11: "own funds, external wallet pays its own USDC and gas,
// fee collected on-chain in the same transaction." What that means here, and
// why nothing is locked, booked or stored: src/lib/wallets/linkedBuy.ts.
//
// ── SCOPE: SOLANA STOCKS ONLY, FOR NOW ──
// The fee leg rides a Solana same-chain stock buy (feeLeg.ts). A cross-chain
// buy (a Base or Robinhood stock, any EVM token) is held back on the ledger
// rail until a live test proves Relay fills a deposit carrying the leg and a
// refund policy for the fee is decided; a linked wallet cannot book the fee
// instead, so those are refused here until then. A linked MetaMask's own EVM
// buys need an atomic batch (EIP-5792 wallet_sendCalls) to keep the fee in
// the same transaction — not built.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOLANA: SigmaChain = "solana";

function short(a: string): string {
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}

function usd(micro: bigint): string {
  return `$${(Number(micro) / 1e6).toFixed(2)}`;
}

/** The caller's linked (EXTERNAL) Solana wallet at this address, or null. A
 *  Sigma wallet is never this route's: it spends the USD balance instead. */
async function linkedSolanaWallet(userId: string, address: string) {
  return prisma.wallet.findFirst({
    where: { userId, provider: "EXTERNAL", caip2: caip2For(SOLANA), address },
    select: { id: true },
  });
}

/** The wallet's own mainnet USDC (the ledger registry's mint) and SOL. */
async function walletFunds(
  connection: Connection,
  owner: PublicKey
): Promise<{ usdcRaw: bigint; lamports: bigint }> {
  const usdc = feeLegMint();
  const ata = getAssociatedTokenAddressSync(usdc.mint, owner, false, TOKEN_PROGRAM_ID);
  const [lamports, info] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection.getAccountInfo(ata, "confirmed"),
  ]);
  // SPL token account: mint(32) owner(32) amount(u64 LE at 64).
  const usdcRaw =
    info && info.owner.equals(TOKEN_PROGRAM_ID) && info.data.length >= 72
      ? info.data.readBigUInt64LE(64)
      : 0n;
  return { usdcRaw, lamports: BigInt(lamports) };
}

/* ── CAN SIGMA'S FEE BE COLLECTED FROM A LINKED WALLET AT ALL? ──
   The checks the intents quote route makes before asking build() for a leg,
   less one: no intent watcher settles a linked-wallet buy (nothing is
   booked), so its lease is not consulted. Cached per instance for a minute;
   build() re-checks the treasury account in its own batch on every order. */
type ClosedReason =
  | "treasury_unset"
  | "treasury_invalid"
  | "treasury_forbidden"
  | "treasury_account_missing"
  | "treasury_account_invalid"
  | "fee_checks_unavailable";

const READY_TTL_MS = 60_000;
const readyCache = new Map<string, { at: number; problem: ClosedReason | null }>();

async function feeTreasuryReadiness(): Promise<
  { ok: true; treasury: PublicKey } | { ok: false; reason: ClosedReason }
> {
  const t = readSolanaFeeTreasury();
  if (t.status === "unset") return { ok: false, reason: "treasury_unset" };
  if (t.status === "invalid") {
    console.warn(`[linked-buy] ${FEE_TREASURY_SOLANA_ENV} is set but is not a Solana public key`);
    return { ok: false, reason: "treasury_invalid" };
  }
  const treasury = t.value;
  const collides = forbiddenTreasuryReason(treasury);
  if (collides) {
    console.error(`[linked-buy] ${FEE_TREASURY_SOLANA_ENV} equals ${collides}; refusing to collect there`);
    return { ok: false, reason: "treasury_forbidden" };
  }
  const address = treasury.toBase58();
  const now = Date.now();
  const hit = readyCache.get(address);
  if (hit && now - hit.at < READY_TTL_MS) {
    return hit.problem ? { ok: false, reason: hit.problem } : { ok: true, treasury };
  }
  try {
    // ANY Wallet row, EXTERNAL included (deliberately not the ledger fence):
    // a fee treasury that is someone's linked wallet is the wrong wallet.
    const row = await prisma.wallet.findFirst({ where: { address }, select: { id: true } });
    let problem: ClosedReason | null = row ? "treasury_forbidden" : null;
    if (!problem) {
      const info = await new Connection(mainnetRpcUrl(), "confirmed").getAccountInfo(
        treasuryUsdcAccount(treasury),
        "confirmed"
      );
      problem = treasuryTokenAccountProblem(info, { mint: feeLegMint().mint, treasuryOwner: treasury });
    }
    readyCache.set(address, { at: now, problem });
    return problem ? { ok: false, reason: problem } : { ok: true, treasury };
  } catch (e) {
    console.warn("[linked-buy] fee treasury readiness could not be checked", e);
    return { ok: false, reason: "fee_checks_unavailable" };
  }
}

/** routeIntent returned nothing: say which thing went wrong, by the stock's
 *  name (the stock boards' rule — never a silent error). The same reading of
 *  `considered` as the intents quote route, compacted. */
function noRoute(symbol: string, considered: RouteDecision["considered"] | undefined) {
  const list = considered ?? [];
  const RAIL_PREFIX = /^(NoRouteError: )?no route: /;
  const overCeiling = list.some((c) => (c.rejected ?? "").includes("ceiling"));
  const railSaid =
    list
      .map((c) => c.rejected ?? "")
      .find((r) => RAIL_PREFIX.test(r))
      ?.replace(RAIL_PREFIX, "") ?? null;
  let code = "ROUTING_UNAVAILABLE";
  let detail = `Routing for ${symbol} is unavailable right now — try again in a moment. Nothing was charged.`;
  if (overCeiling) {
    code = "ROUTE_TOO_COSTLY";
    detail =
      `${symbol} can't be bought at this size right now — the only route's quote comes in more than ` +
      `${Math.round(MAX_COST_BPS / 100)}% below what you'd pay, so it was refused. Nothing was charged.`;
  } else if (railSaid && /unsupported currency/i.test(railSaid)) {
    code = "NO_ROUTE";
    detail = `${symbol} isn't supported by the routing service yet. Nothing was charged.`;
  } else if (railSaid && /impact/i.test(railSaid)) {
    code = "ROUTE_TOO_COSTLY";
    detail = `${symbol} can't be filled at this size right now — the price impact is too high. Try a smaller amount. Nothing was charged.`;
  } else if (railSaid && /liquidity|no (routes?|quotes?) (found|available)/i.test(railSaid)) {
    code = "THIN_LIQUIDITY";
    detail = `${symbol} doesn't have enough liquidity for an order this size right now. Try a smaller amount. Nothing was charged.`;
  } else if (railSaid) {
    code = "NO_ROUTE";
    detail = `${symbol} can't be bought right now — the routing service refused it ("${railSaid.slice(0, 120)}"). Nothing was charged.`;
  }
  return NextResponse.json({ error: code, detail }, { status: 422 });
}

const NO_STORE = { "cache-control": "no-store" } as const;

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "Sign in first." }, { status: 401 });
  }
  const rl = rateLimit(`linked-buy:funds:${user.id}`, { max: 60, windowMs: 60_000 });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);
  const address = canonicalSolanaAddress(new URL(req.url).searchParams.get("address"));
  if (!address) {
    return NextResponse.json({ error: "INVALID_WALLET", detail: "That isn't a Solana address." }, { status: 400 });
  }
  if (!(await linkedSolanaWallet(user.id, address))) {
    return NextResponse.json(
      { error: "NOT_A_LINKED_WALLET", detail: "That wallet isn't connected to your account." },
      { status: 403 }
    );
  }
  try {
    const funds = await walletFunds(new Connection(mainnetRpcUrl(), "confirmed"), new PublicKey(address));
    return NextResponse.json(
      {
        address,
        usdcMicroUsd: rawToMicroUsd(funds.usdcRaw, feeLegMint().decimals).toString(),
        lamports: funds.lamports.toString(),
      },
      { headers: NO_STORE }
    );
  } catch (e) {
    console.warn("[linked-buy] wallet funds read failed", e);
    return NextResponse.json(
      { error: "FUNDS_UNAVAILABLE", detail: "Couldn't read this wallet's balance just now." },
      { status: 503 }
    );
  }
}

const BodySchema = z.object({
  /** The linked wallet that pays, signs and receives. */
  address: z.string().min(32).max(44),
  /** The stock's Solana mint (registry). */
  targetToken: z.string().min(32).max(44),
  /** The notional, micro-USD. Sigma's fee is charged on top. */
  amountMicroUsd: z.string().regex(/^[0-9]+$/).max(20),
  slippagePct: z.number().min(0).max(50),
  /** Price and preflight only: nothing is built. */
  dryRun: z.boolean().optional(),
});

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED", detail: "You need to be signed in to trade." }, { status: 401 });
  }
  const rl = rateLimit(`linked-buy:quote:${user.id}`, { max: 30, windowMs: 60_000 });
  if (!rl.ok) return rateLimited(rl.retryAfterMs);

  let body: z.infer<typeof BodySchema>;
  try {
    body = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: "INVALID_BODY", detail: "That order was malformed and wasn't placed. Nothing was charged." },
      { status: 400 }
    );
  }
  const dryRun = body.dryRun === true;
  // Per-order conditions: REPORTED on a dry run, refused on a real build —
  // the intents quote route's contract, so one preview answers both "what
  // does it cost" and "would it go through".
  const blockers: Array<{ code: string; detail: string }> = [];
  const blocked = (code: string, detail: string, status: number, extra?: Record<string, unknown>) => {
    if (dryRun) {
      blockers.push({ code, detail });
      return null;
    }
    return NextResponse.json({ error: code, detail, ...extra }, { status });
  };

  const address = canonicalSolanaAddress(body.address);
  if (!address) {
    return NextResponse.json({ error: "INVALID_WALLET", detail: "That isn't a Solana address. Nothing was charged." }, { status: 400 });
  }
  const stock = spotEquityForMint(body.targetToken);
  if (!stock) {
    return NextResponse.json(
      {
        error: "NOT_A_SOLANA_STOCK",
        detail:
          "Only Solana stocks can be bought from a connected wallet right now. Switch to your Sigma wallet to buy this from your balance. Nothing was charged.",
      },
      { status: 400 }
    );
  }
  const symbol = stock.symbol;
  if (!(MONEY_CHAINS as readonly SigmaChain[]).includes(SOLANA)) {
    return NextResponse.json(
      { error: "CHAIN_NOT_MONEY_ENABLED", detail: "Buying on Solana is turned off right now. Nothing was charged." },
      { status: 400 }
    );
  }
  if (!(await linkedSolanaWallet(user.id, address))) {
    return NextResponse.json(
      {
        error: "NOT_A_LINKED_WALLET",
        detail: "That wallet isn't connected to your account. Connect it again from the wallet menu. Nothing was charged.",
      },
      { status: 403 }
    );
  }

  // ── CLOSED, NOT PER ORDER: SAID BEFORE ANYTHING IS PRICED ──
  // No MAC key, or no fee treasury ready to receive the leg: no linked-wallet
  // buy can be built at all, so none is priced either.
  const key = linkedBuyKey();
  if (!key) {
    console.error("[linked-buy] PRIVY_APP_SECRET is unset; no binding can be issued");
    return NextResponse.json(
      { error: "LINKED_BUY_UNAVAILABLE", detail: linkedBuyClosedDetail(symbol) },
      { status: 503 }
    );
  }
  const ready = await feeTreasuryReadiness();
  if (!ready.ok) {
    return NextResponse.json(
      { error: "FEE_NOT_COLLECTABLE", reason: ready.reason, detail: linkedBuyClosedDetail(symbol) },
      { status: ready.reason === "fee_checks_unavailable" ? 503 : 409 }
    );
  }

  const notionalMicroUsd = BigInt(body.amountMicroUsd);
  if (notionalMicroUsd <= 0n) {
    return NextResponse.json(
      { error: "AMOUNT_TOO_SMALL", detail: "That amount rounds to nothing. Enter a larger amount." },
      { status: 400 }
    );
  }
  // The rail's own minimum (INTENT_MIN_NOTIONAL_MICRO_USD, $2 by default).
  const minMicroUsd = BigInt(process.env.INTENT_MIN_NOTIONAL_MICRO_USD ?? 2_000_000);
  if (notionalMicroUsd < minMicroUsd) {
    const r = blocked(
      "BELOW_MINIMUM",
      `Stock orders have a minimum of ${usd(minMicroUsd)}. Nothing was charged.`,
      400
    );
    if (r) return r;
  }

  // A same-chain stock swap is priced on the non-platform Solana tier (0.70%),
  // exactly as on the ledger rail; the fee is charged ON TOP of the notional.
  const tier = resolveFeeTier({ isPlatformLaunch: false, chain: "solana" });
  const feeMicroUsd = (notionalMicroUsd * BigInt(tier.totalBps)) / BigInt(BPS_DENOMINATOR);
  const sigmaFeeLabel = feeLabel(tier.totalBps);

  const usdc = assetFor(SOLANA);
  const intent: TradeIntent = {
    userId: user.id,
    sell: {
      chain: SOLANA,
      token: usdc.address,
      decimals: usdc.decimals,
      amountRaw: microUsdToRaw(notionalMicroUsd, usdc.decimals),
    },
    // The registry's canonical mint, never the client's spelling.
    buy: { chain: SOLANA, token: stock.mint, decimals: stock.decimals },
    slippageBps: Math.min(MAX_SLIPPAGE_BPS, Math.round(body.slippagePct * 100)),
    // The linked wallet pays and receives: the stock lands in it.
    recipient: address,
    sender: address,
  };
  if (dispatchFor(intent).kind !== "solana-spot-equity") {
    return NextResponse.json(
      { error: "NOT_A_SOLANA_STOCK", detail: `${symbol} can't be bought from a connected wallet. Nothing was charged.` },
      { status: 400 }
    );
  }

  const report: { considered?: RouteDecision["considered"] } = {};
  const decision = await routeIntent(intent, report);
  if (!decision) return noRoute(symbol, report.considered);
  if (decision.best.provider !== "RELAY") {
    // Only Relay's same-chain bytes are compiled by Sigma, so only they can
    // carry the leg.
    return NextResponse.json(
      { error: "ROUTE_REFUSED", detail: `${symbol} can't be bought from a connected wallet on this route right now. Nothing was charged.` },
      { status: 422 }
    );
  }

  // ── THE WALLET'S OWN FUNDS ──
  // USDC for the order and the fee (the leg moves the fee from the same
  // account), SOL for the network fee and the account the stock lands in.
  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  let funds: { usdcRaw: bigint; lamports: bigint };
  try {
    funds = await walletFunds(connection, new PublicKey(address));
  } catch (e) {
    console.warn("[linked-buy] wallet funds read failed", e);
    return NextResponse.json(
      { error: "PREFLIGHT_UNAVAILABLE", detail: "Couldn't read this wallet's balance just now. Nothing was charged — try again in a moment." },
      { status: 503 }
    );
  }
  const haveMicroUsd = rawToMicroUsd(funds.usdcRaw, usdc.decimals);
  const needMicroUsd = notionalMicroUsd + feeMicroUsd;
  if (haveMicroUsd < needMicroUsd) {
    const r = blocked(
      "INSUFFICIENT_FUNDS",
      `This wallet holds ${usd(haveMicroUsd)} of USDC and this order needs ${usd(needMicroUsd)}, ` +
        `including the ${usd(feeMicroUsd)} fee. Nothing was charged.`,
      402,
      { haveMicroUsd: haveMicroUsd.toString(), needMicroUsd: needMicroUsd.toString() }
    );
    if (r) return r;
  }
  if (funds.lamports < LINKED_BUY_MIN_LAMPORTS) {
    const r = blocked(
      "INSUFFICIENT_SOL_FOR_RENT",
      `Buying ${symbol} needs about ${(Number(LINKED_BUY_MIN_LAMPORTS) / 1e9).toFixed(3)} SOL in this wallet for the ` +
        `network fee and the token account the stock lands in. It holds ${(Number(funds.lamports) / 1e9).toFixed(6)} SOL. ` +
        `Nothing was charged.`,
      402
    );
    if (r) return r;
  }

  const quote = {
    notionalMicroUsd: notionalMicroUsd.toString(),
    sigmaFeeMicroUsd: feeMicroUsd.toString(),
    sigmaFeeLabel,
    feesMicroUsd: decision.best.feesMicroUsd.toString(),
    estimatedOutRaw: decision.best.estimatedOutRaw.toString(),
    buyDecimals: decision.best.buyDecimals,
    costBps: decision.best.costBps,
    provider: decision.best.provider,
  };
  if (dryRun) {
    return NextResponse.json({ dryRun: true, quote, blockers }, { headers: NO_STORE });
  }

  // ── BUILD, WITH THE FEE LEG ──
  // RelayProvider.build re-quotes, compiles Relay's instructions with the leg
  // LAST, simulates and bounds everything of the wallet's the bytes touch, and
  // reports on built.feeLeg whether the leg rode. reserveRaw is 0: nothing of
  // this wallet is reserved by Sigma, and a second order it signs is its own.
  let built: BuiltRoute;
  try {
    built = await providerFor("RELAY").build(intent, decision.best, {
      feeLeg: {
        feeRaw: microUsdToRaw(feeMicroUsd, usdc.decimals),
        treasuryOwner: ready.treasury,
        reserveRaw: 0n,
      },
    });
  } catch (e) {
    if (e instanceof InsufficientSellBalanceError) {
      const have = rawToMicroUsd(e.haveRaw, usdc.decimals);
      return NextResponse.json(
        {
          error: "INSUFFICIENT_FUNDS",
          detail: `This wallet holds ${usd(have)} of USDC and this order needs ${usd(needMicroUsd)}, including the ${usd(feeMicroUsd)} fee. Nothing was charged.`,
        },
        { status: 402 }
      );
    }
    if (e instanceof RoutePreflightUnavailableError) {
      console.warn("[linked-buy] route preflight unavailable", e.message);
      return NextResponse.json(
        { error: "PREFLIGHT_UNAVAILABLE", detail: "Couldn't check this route against the wallet just now. Nothing was charged — try again in a moment." },
        { status: 503 }
      );
    }
    if (e instanceof UnsafeRouteError) {
      console.error("[linked-buy] route refused", e.message);
      const rentShort = /insufficient(fundsforrent| lamports| funds)/i.test(e.message);
      return NextResponse.json(
        {
          error: rentShort ? "INSUFFICIENT_SOL_FOR_RENT" : "ROUTE_REFUSED",
          detail: rentShort
            ? `Buying ${symbol} needs a little more SOL in this wallet for the token accounts this route opens. Nothing was charged.`
            : `The route for ${symbol} came back in a shape we won't ask you to sign. Nothing was charged — try again shortly.`,
        },
        { status: rentShort ? 402 : 502 }
      );
    }
    throw e;
  }

  // ── THE FOUNDER'S RULE: THE FEE RIDES, OR NO BUY ──
  const refusal = linkedBuyFeeRefusal(built.feeLeg, symbol);
  if (refusal) {
    console.warn(`[linked-buy] ${symbol} for ${short(address)}: fee leg did not ride (${refusal.reason}); refused`);
    return NextResponse.json({ error: refusal.code, reason: refusal.reason, detail: refusal.detail }, { status: 409 });
  }

  if (built.kind !== "solana-tx") {
    return NextResponse.json(
      { error: "ROUTE_REFUSED", detail: `The route for ${symbol} came back in a shape we won't ask you to sign. Nothing was charged.` },
      { status: 502 }
    );
  }
  const hex = built.payload.startsWith("0x") ? built.payload.slice(2) : built.payload;
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error("relay returned a solana-tx payload that is not 0x-hex");
  }
  const tx = VersionedTransaction.deserialize(new Uint8Array(Buffer.from(hex, "hex")));
  if (tx.message.staticAccountKeys[0]?.toBase58() !== address) {
    return NextResponse.json(
      { error: "ROUTE_REFUSED", detail: `The route for ${symbol} names another fee payer. Nothing was charged.` },
      { status: 502 }
    );
  }
  const messageHash = messageHashHex(tx.message.serialize());
  const expiresAtMs = Date.now() + LINKED_BUY_TTL_MS;
  const binding = signLinkedBuyBinding(
    {
      v: 1,
      u: user.id,
      a: address,
      m: stock.mint,
      h: messageHash,
      n: notionalMicroUsd.toString(),
      f: feeMicroUsd.toString(),
      x: expiresAtMs,
    },
    key
  );
  console.info(
    `[linked-buy] built ${symbol} for ${short(address)}: notional ${notionalMicroUsd} fee ${feeMicroUsd} ` +
      `(on chain, ${built.feeLeg?.status}) message ${messageHash.slice(0, 16)}`
  );
  return NextResponse.json(
    {
      payload: built.payload,
      binding,
      expiresAt: new Date(expiresAtMs).toISOString(),
      lastValidBlockHeight: built.lastValidBlockHeight?.toString() ?? null,
      quote,
    },
    { headers: NO_STORE }
  );
}
