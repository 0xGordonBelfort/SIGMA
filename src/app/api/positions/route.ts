import { NextResponse } from "next/server";
import { createPublicClient, http } from "viem";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { assetFor } from "@/lib/ledger/assets";
import {
  CHAINS,
  chainForCaip2,
  isNativeEvmToken,
  type SigmaChain,
} from "@/lib/wallets/chains";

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
// ── WHY buyFilledRaw IS NOT USED ──
// It is null on every FILLED row (a known gap: the watcher concludes FILLED
// from provider status without recording the delivered amount). Reading
// balanceOf is more truthful anyway — it reflects what is there NOW.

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

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }

  const [intents, wallets] = await Promise.all([
    prisma.crossChainIntent.findMany({
      where: { userId: user.id, state: "FILLED" },
      select: { buyCaip2: true, buyToken: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.wallet.findMany({
      where: { userId: user.id },
      select: { caip2: true, address: true, isPrimary: true },
    }),
  ]);

  // One entry per (chain, token) — a user who bought the same token three
  // times holds ONE position, not three.
  const seen = new Map<string, { chain: SigmaChain; token: string; firstBought: Date }>();
  for (const i of intents) {
    const chain = chainForCaip2(i.buyCaip2);
    if (!chain || chain === "solana") continue; // Solana positions are the existing DEX's job
    const key = `${chain}:${i.buyToken.toLowerCase()}`;
    const prev = seen.get(key);
    if (!prev || i.createdAt < prev.firstBought) {
      seen.set(key, { chain, token: i.buyToken.toLowerCase(), firstBought: i.createdAt });
    }
  }

  const positions = [];
  for (const { chain, token, firstBought } of seen.values()) {
    const owner = wallets.find(
      (w) => w.caip2 === CHAINS[chain].caip2 && w.isPrimary
    )?.address;
    if (!owner) continue;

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
        positions.push({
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

      const decimals = (await client.readContract({
        address: token as `0x${string}`, abi: ERC20, functionName: "decimals",
      })) as number;
      const symbol = (await client.readContract({
        address: token as `0x${string}`, abi: ERC20, functionName: "symbol",
      })) as string;

      positions.push({
        chain,
        chainLabel: CHAINS[chain].label,
        token,
        symbol,
        decimals,
        balanceRaw: balance.toString(),
        firstBought: firstBought.toISOString(),
        kind: "token" as const,
        /** Robinhood has no Uniswap deployment — the UI must not offer Sell. */
        sellable: chain !== "robinhood",
        reason:
          chain === "robinhood"
            ? "No exchange has deployed on Robinhood Chain yet, so there is nothing here to sell into."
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
        firstBought: firstBought.toISOString(),
        kind: "token" as const,
        sellable: false,
        error: `UNREADABLE: ${String(e).slice(0, 80)}`,
      });
    }
  }

  return NextResponse.json({ positions });
}
