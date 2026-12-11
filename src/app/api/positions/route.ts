import { NextResponse } from "next/server";
import { createPublicClient, http } from "viem";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { priceTokenInUsd, type PriceEstimate } from "@/lib/execution/priceEvmToken";
import { assetFor } from "@/lib/ledger/assets";
import {
  CHAINS,
  chainForCaip2,
  isNativeEvmToken,
  type SigmaChain,
} from "@/lib/wallets/chains";
import { LEDGER_WALLET_WHERE } from "@/lib/wallets/custody";
import { UNISWAP } from "@/lib/execution/sameChainSwap";
import { stockLegReads } from "@/lib/stocks/stockHoldings";

/** One rule for "can this position be sold", shared with /api/positions/sell:
 *  that route refuses a chain with no Uniswap deployment (NO_DEX_ON_CHAIN) and
 *  a chain the deposit watcher does not scan (CHAIN_NOT_DEPOSIT_WATCHED). */
function isSellableChain(chain: SigmaChain): boolean {
  return !!UNISWAP[chain] && CHAINS[chain].depositsWatched;
}

// GET /api/positions — what the user actually holds from cross-chain buys.
//
// ══════════════════════════════════════════════════════════════════════════
//  DERIVED FROM FILLED INTENTS, NOT FROM A NEW DATA SOURCE.
// ══════════════════════════════════════════════════════════════════════════
// There is no multi-chain token model in this codebase — TokenLaunch.mint is a
// Solana pubkey and TerminalEntry has no chain at all. Building "positions"
// from a token list or an indexer would be a whole feature.
//
// But CrossChainIntent ALREADY records exactly what was bought and where:
// buyCaip2 + buyToken on every FILLED row. That is a precise, bounded list of
// the only assets a user can currently acquire off Solana, and it needs no new
// pipeline. The live BALANCE still comes from the chain, because the intent
// says what was bought, not what is still held after a sell or a transfer.
//
// ── VALUATION: AN ESTIMATE, REPORTED AS ONE ──
// Each position carries `valueMicroUsd`, or NULL when it could not be valued —
// never a zero. The response also carries a `totals` rollup with an explicit
// `unvaluedCount`, because a caller that sums these into a headline MUST be able
// to say "this figure excludes N positions". A total that quietly omits a
// holding is worse than one that admits it is incomplete: it looks authoritative
// and is wrong, and this branch has already shipped that bug once.
//
// The value is REALIZABLE (quoted at the actual position size, price impact
// included), not a mid-market mark — see src/lib/execution/priceEvmToken.ts.
//
// ── WHY buyFilledRaw IS STILL NOT USED ──
// It is now populated (the provider reports the delivered amount, and history
// was backfilled), but it is the wrong number for THIS route: it records what
// arrived once, not what is held now. A user who has since sold, transferred or
// spent the token would still show the original fill. balanceOf is the truthful
// answer to "what do you have", which is the question this endpoint answers.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ERC20 = [
  { type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view",
    inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view",
    inputs: [], outputs: [{ type: "string" }] },
] as const;

/** ERC-20 decimals + symbol for a (chain, token). Both are constants of the
 *  token, so caching them can only save a round-trip — it can never change an
 *  answer the way caching a balance or a price would. Module-level and per
 *  server instance, the same shape as the tier/price caches in
 *  src/lib/execution/priceEvmToken.ts. TTL'd anyway, because an upgradeable
 *  proxy CAN re-point `symbol`, and a stale label is the only thing at stake.
 *
 *  Why it exists: the reads below are deliberately SEQUENTIAL (see the note at
 *  the call site), so two of the four round-trips every position costs were
 *  being spent re-reading two constants on every portfolio open. */
const META_TTL_MS = 60 * 60 * 1000;
const metaCache = new Map<
  string,
  { at: number; decimals: number; symbol: string }
>();

/** Turn a price result into the two wire fields, so every call site shapes an
 *  unknown value identically. A failure NEVER becomes 0 here. */
function valueFields(p: PriceEstimate) {
  return p.ok
    ? { valueMicroUsd: p.estimateMicroUsd.toString(), valueUnavailable: undefined }
    : {
        valueMicroUsd: null,
        valueUnavailable: { reason: p.reason, detail: p.detail },
      };
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  // ── FILLED IS NOT THE ONLY STATE THAT LEAVES A USER HOLDING SOMETHING ──
  // A PARTIAL means the bridge delivered but the destination swap did not: the
  // ledger is square (the stablecoin genuinely left custody) and the user is
  // holding the INTERMEDIATE asset on the far side instead of what they bought.
  // Their dollars are gone and, until now, nothing in the app showed where the
  // value went. NEEDS_REVIEW is worse still — the rail failed and WHERE the
  // money ended up is unknown.
  //
  // Both are money the user paid for. Reading only FILLED meant the app could
  // show a confident, complete-looking list of holdings while silently omitting
  // the one case where a person most needs to see something.
  const [intents, wallets] = await Promise.all([
    prisma.crossChainIntent.findMany({
      where: { userId: user.id, state: { in: ["FILLED", "PARTIAL", "NEEDS_REVIEW"] } },
      select: {
        state: true, buyCaip2: true, buyToken: true, createdAt: true,
        strandedCaip2: true, strandedToken: true, strandedRaw: true,
        notionalMicroUsd: true, id: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    // LEDGER_WALLET_WHERE: fills land in the ledger wallet, never in a wallet
    // linked from outside, so the `?? onChain[0]` fallback below must not
    // pick one. See src/lib/wallets/custody.ts.
    prisma.wallet.findMany({
      where: { ...LEDGER_WALLET_WHERE, userId: user.id },
      select: { caip2: true, address: true, isPrimary: true },
    }),
  ]);

  const positions = [];

  // ── NEEDS_REVIEW: PAID FOR, WHEREABOUTS UNKNOWN ──
  // There is no chain and no token to read, because that is exactly what is not
  // known. Emitting nothing would be the one dishonest option: the user paid.
  // It is surfaced with no balance and no value, which puts it in unvaluedCount
  // and forces the headline to disclose it.
  for (const i of intents) {
    if (i.state !== "NEEDS_REVIEW") continue;
    const chain = chainForCaip2(i.strandedCaip2 ?? i.buyCaip2) ?? "base";
    positions.push({
      chain,
      chainLabel: CHAINS[chain].label,
      token: i.strandedToken ?? i.buyToken,
      symbol: null,
      decimals: null,
      balanceRaw: null,
      valueMicroUsd: null,
      valueUnavailable: {
        reason: "UNDER_REVIEW" as const,
        detail: `A $${(Number(i.notionalMicroUsd) / 1e6).toFixed(2)} order failed in a way that left it unclear where the funds ended up. It is being investigated — nothing further is charged, and this is not a valuation of zero.`,
      },
      firstBought: i.createdAt.toISOString(),
      kind: "review" as const,
      sellable: false,
      reason: "This order is under review — support can see it too.",
    });
  }

  // One entry per (chain, token) — a user who bought the same token three
  // times holds ONE position, not three.
  const seen = new Map<
    string,
    { chain: SigmaChain; token: string; firstBought: Date; stranded: boolean }
  >();
  for (const i of intents) {
    if (i.state === "NEEDS_REVIEW") continue; // already emitted above
    const stranded = i.state === "PARTIAL";
    // A PARTIAL's holding is the asset it got STUCK as, which is generally not
    // the token that was ordered. Keying on buyToken would look up a balance
    // the user does not have and report the position as gone.
    const caip2 = stranded ? (i.strandedCaip2 ?? i.buyCaip2) : i.buyCaip2;
    const rawToken = stranded ? (i.strandedToken ?? i.buyToken) : i.buyToken;
    const chain = chainForCaip2(caip2);
    if (!chain || chain === "solana") continue; // Solana positions are the existing DEX's job
    // A stock token the portfolio's STOCK LEG reads (the Base "c" stocks) is
    // a holding listed by /api/portfolio/holdings straight from the wallet
    // (src/lib/stocks/stockHoldings.ts). Counting it here as well would put
    // the same dollars in the headline twice — once under Tokens, once under
    // "Other chains". Decided by TOKEN, whatever the intent's state: the
    // stock leg reads the wallet's whole balance of it, and a PARTIAL with no
    // stranded asset reported keeps the stock as its token. Stock tokens the
    // leg does NOT read (Robinhood Chain's) stay here, so nothing is dropped.
    if (stockLegReads(chain, rawToken)) continue;
    const key = `${chain}:${rawToken.toLowerCase()}`;
    const prev = seen.get(key);
    if (!prev || i.createdAt < prev.firstBought) {
      seen.set(key, {
        chain,
        token: rawToken.toLowerCase(),
        firstBought: i.createdAt,
        // Sticky: if ANY intent left this holding stranded, say so.
        stranded: stranded || (prev?.stranded ?? false),
      });
    } else if (stranded && prev) {
      prev.stranded = true;
    }
  }
  for (const { chain, token, firstBought, stranded } of seen.values()) {
    // ── A DROPPED CHAIN IS A LIE THE ROLLUP CANNOT SEE ──
    // This used to `continue` when no wallet on the chain was marked primary,
    // pushing no row at all — so the holding appeared in neither valuedCount
    // nor unvaluedCount, and the headline rendered "nothing is missing" while
    // omitting an entire chain. Wallet rows are CREATED with isPrimary false
    // and only promoted by a conditional UPDATE that no-ops when a primary
    // already exists (api/wallets/link/route.ts:160-179), and a row with
    // isPrimary=false exists in production data today — so this is reachable,
    // not theoretical.
    //
    // Prefer the primary, fall back to any wallet we hold on that chain, and if
    // there is genuinely none, DISCLOSE it rather than vanish it.
    const onChain = wallets.filter((w) => w.caip2 === CHAINS[chain].caip2);
    const owner = (onChain.find((w) => w.isPrimary) ?? onChain[0])?.address;
    if (!owner) {
      positions.push({
        chain,
        chainLabel: CHAINS[chain].label,
        token,
        symbol: null,
        decimals: null,
        balanceRaw: null,
        valueMicroUsd: null,
        valueUnavailable: {
          reason: "NO_WALLET" as const,
          detail: `You bought this on ${CHAINS[chain].label}, but no wallet on that chain is linked to your account, so its balance cannot be read.`,
        },
        firstBought: firstBought.toISOString(),
        kind: "token" as const,
        sellable: false,
        reason: `No ${CHAINS[chain].label} wallet is linked, so this cannot be read or sold.`,
      });
      continue;
    }

    const stable = assetFor(chain);
    // The chain's own stablecoin is the BALANCE, not a position — buying USDC
    // on Base is a rebalance, and it already shows up in the USD figure.
    if (token === stable.address.toLowerCase()) continue;

    const client = createPublicClient({ transport: http(evmRpcUrl(chain)) });

    // ── THE GAS TOKEN, WHICH IS A HOLDING BUT NOT A TRADE ──
    // A real row here is native ETH on Base, bought to pay for the very
    // transactions that make the rest of this work. It is the user's money and
    // it must be shown — but it is deliberately NOT sellable, because selling
    // the gas token is a door that locks behind you: no gas means no approve,
    // no swap and no withdrawal, on a chain where every exit costs gas.
    if (isNativeEvmToken(token)) {
      try {
        const bal = await client.getBalance({ address: owner as `0x${string}` });
        if (bal <= 0n) continue;
        const priced = await priceTokenInUsd({ chain, token, amountRaw: bal });
        positions.push({
          ...valueFields(priced),
          chain,
          chainLabel: CHAINS[chain].label,
          token,
          symbol: CHAINS[chain].nativeSymbol,
          decimals: 18,
          balanceRaw: bal.toString(),
          firstBought: firstBought.toISOString(),
          kind: "gas" as const,
          sellable: false,
          reason: `${CHAINS[chain].nativeSymbol} pays for transactions on ${CHAINS[chain].label} — selling it would leave nothing to pay the fee to get anything else out.`,
        });
      } catch (e) {
        positions.push({
          chain,
          chainLabel: CHAINS[chain].label,
          token,
          symbol: CHAINS[chain].nativeSymbol,
          decimals: null,
          balanceRaw: null,
          valueMicroUsd: null,
          valueUnavailable: {
            reason: "BALANCE_UNREADABLE" as const,
            detail: `Could not read ${CHAINS[chain].label} to value this.`,
          },
          firstBought: firstBought.toISOString(),
          kind: "gas" as const,
          sellable: false,
          error: `UNREADABLE: ${String(e).slice(0, 80)}`,
        });
      }
      continue;
    }

    try {
      // Sequential, not concurrent: public RPCs rate-limit bursts, and a
      // throttled read here would look like a zero balance — i.e. like the
      // position vanished. Same lesson as the swap quote.
      const balance = (await client.readContract({
        address: token as `0x${string}`, abi: ERC20,
        functionName: "balanceOf", args: [owner as `0x${string}`],
      })) as bigint;
      if (balance <= 0n) continue; // sold or moved — not a position any more

      // decimals + symbol are ERC-20 constants: read once per token per server
      // instance instead of on every portfolio open, which halves the serial
      // round-trips a position costs without touching the deliberate
      // serialization above. Written only AFTER a successful read, so an RPC
      // failure still falls into the catch below and is reported as UNREADABLE
      // rather than being remembered as an answer.
      const metaKey = `${chain}:${token}`;
      const metaHit = metaCache.get(metaKey);
      let decimals: number;
      let symbol: string;
      if (metaHit && Date.now() - metaHit.at < META_TTL_MS) {
        decimals = metaHit.decimals;
        symbol = metaHit.symbol;
      } else {
        decimals = (await client.readContract({
          address: token as `0x${string}`, abi: ERC20, functionName: "decimals",
        })) as number;
        symbol = (await client.readContract({
          address: token as `0x${string}`, abi: ERC20, functionName: "symbol",
        })) as string;
        metaCache.set(metaKey, { at: Date.now(), decimals, symbol });
      }

      // Safe inside this try only because priceTokenInUsd is total — it
      // returns `ok: false` and never rejects. If that ever changes, a pricing
      // failure would land in the catch below and rewrite a balance we read
      // perfectly well as "UNREADABLE".
      const priced = await priceTokenInUsd({ chain, token, amountRaw: balance });
      positions.push({
        ...valueFields(priced),
        chain,
        chainLabel: CHAINS[chain].label,
        token,
        symbol,
        decimals,
        balanceRaw: balance.toString(),
        firstBought: firstBought.toISOString(),
        kind: stranded ? ("stranded" as const) : ("token" as const),
        /** The SAME rule /api/positions/sell enforces: an exchange to sell
         *  into (UNISWAP) AND a deposit watcher to credit the proceeds. */
        sellable: isSellableChain(chain),
        reason: stranded
          ? `Your order bridged but the final swap didn't run, so you're holding this on ${CHAINS[chain].label} instead of what you ordered. Selling it back to your balance is the fastest way out.`
          : !UNISWAP[chain]
            ? `No exchange has deployed on ${CHAINS[chain].label} yet, so there is nothing here to sell into.`
            : !CHAINS[chain].depositsWatched
              ? `Selling on ${CHAINS[chain].label} is paused: proceeds there can't be credited to your balance yet.`
              : undefined,
      });
    } catch (e) {
      // NEVER drop a position because a read failed — that reads as "your
      // holding disappeared". Report it as unreadable and let the UI say so.
      positions.push({
        chain,
        chainLabel: CHAINS[chain].label,
        token,
        symbol: null,
        decimals: null,
        balanceRaw: null,
        valueMicroUsd: null,
        valueUnavailable: {
          reason: "BALANCE_UNREADABLE" as const,
          detail: `Could not read ${CHAINS[chain].label} to value this.`,
        },
        firstBought: firstBought.toISOString(),
        kind: "token" as const,
        sellable: false,
        error: `UNREADABLE: ${String(e).slice(0, 80)}`,
      });
    }
  }

  // ── THE ROLLUP A HEADLINE NEEDS ──
  // valuedMicroUsd is the sum of what we COULD value. unvaluedCount is the
  // number of real holdings not in that sum. A caller must show both, or show
  // neither — the sum alone reads as a complete net worth when it is not.
  let valued = 0n;
  let sellable = 0n;
  let valuedCount = 0;
  let unvaluedCount = 0;
  for (const p of positions) {
    if (p.valueMicroUsd != null) {
      valued += BigInt(p.valueMicroUsd);
      // ── NOT ALL VALUE CAN BE TURNED BACK INTO MONEY ──
      // The gas token is priced and counted (it IS the user's money and belongs
      // in net worth), but it is deliberately unsellable — selling it strands
      // them with no way to pay for any exit. Splitting the sum lets a surface
      // say "worth $X, of which $Y you can actually get out" instead of
      // implying the whole figure is liquid.
      if (p.sellable) sellable += BigInt(p.valueMicroUsd);
      valuedCount++;
    } else {
      unvaluedCount++;
    }
  }

  return NextResponse.json({
    positions,
    totals: {
      valuedMicroUsd: valued.toString(),
      sellableMicroUsd: sellable.toString(),
      valuedCount,
      unvaluedCount,
    },
  });
}
