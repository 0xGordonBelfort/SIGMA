import "server-only";

// readStockHoldings — the tokenized stocks a user holds, read from the chains
// they actually live on.
//
// ── WHY THE PORTFOLIO NEEDED ITS OWN READ ──
// /api/portfolio/holdings enumerates the wallet through getConnection(), which
// is the APP's cluster — devnet by default (solanaConfig.ts), because Sigma's
// launchpad and DEX are devnet programs. Every equity mint exists only on
// MAINNET, so a stock bought on the rail sat in the user's wallet and the
// portfolio could not see it. And the route kept only TokenLaunch mints, which
// no stock is. This reads the registry stocks on mainnet (Solana) and Base,
// and nothing else.
//
// ── AMOUNTS: THE RPC'S, NEVER RE-DERIVED ──
// Solana: the jsonParsed uiAmount of a Token-2022 account already applies the
// scaled-UI multiplier (verified live 2026-11-24: an SNDK account holding raw
// 74.416856 reads uiAmount 595.33487, ×8). So the displayed amount is the
// RPC's; the RAW amount is kept beside it for valuation.
// Base: an ERC-20 balance is raw, and the token's own multiplier makes it
// shares (stockShares.ts), so both chains read in the same unit.
//
// ── FAIL CLOSED, LEG BY LEG ──
// A chain that cannot be read makes the result `partial` — the caller tells
// the user that part of the portfolio could not be loaded — rather than a
// silent zero that reads as "you hold nothing".

import { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { createPublicClient, http } from "viem";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import {
  EVM_STOCK_TOKENS,
  spotEquityForMint,
  stockTokenFor,
  type StockToken,
} from "@/lib/stocks/spotEquities";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import { sharesPerToken } from "@/lib/stocks/stockShares";

export type StockHolding = {
  token: StockToken;
  /** Raw units held, summed across the user's wallets on that chain. */
  raw: bigint;
  /** What the user sees: shares (Solana: the RPC's uiAmount; EVM: raw /
   *  10^decimals × the token's own multiplier). */
  uiAmount: number;
  /** The shares held × the mark for one. Null = unpriced. */
  valueUsd: number | null;
  /** valueUsd per displayed unit (so it agrees with uiAmount). */
  priceUsd: number | null;
  change24hPct: number | null;
};

export type StockHoldingsResult = {
  holdings: StockHolding[];
  /** True when some chain could not be read — the list may be incomplete. */
  partial: boolean;
  /** Everything in the Solana wallets, by mint, in whole tokens. Null when it
   *  could not be read. */
  onSolana: ReadonlyMap<string, number> | null;
};

const ERC20_BALANCE = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "a", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

/** Multicall3 — the same address on every EVM chain it is deployed to,
 *  Base included. */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

/** One bounded attempt per chain read; a miss is `partial`, never a stall. */
const READ_TIMEOUT_MS = 4_000;

/**
 * Does the stock leg read (chain, token)? The ONE predicate /api/positions
 * uses to stand down for a holding this leg already counts — so a holding is
 * read by exactly one of the two, never both and never neither.
 */
export function stockLegReads(chain: string, token: string): boolean {
  const s = stockTokenFor(chain, token);
  return !!s && (s.chain === "solana" || s.chain === "base");
}

export async function readStockHoldings(args: {
  /** The user's Solana wallet addresses (Wallet rows, mainnet CAIP-2). */
  solanaOwners: string[];
  /** The user's Base wallet addresses (Wallet rows on Base). */
  baseOwners: string[];
}): Promise<StockHoldingsResult> {
  let partial = false;
  let onSolana: Map<string, number> | null = new Map();
  const held = new Map<string, { token: StockToken; raw: bigint; ui: number }>();
  const add = (token: StockToken, raw: bigint, ui: number) => {
    const k = stockMarkKey(token.chain, token.address);
    const prev = held.get(k);
    held.set(k, {
      token,
      raw: (prev?.raw ?? 0n) + raw,
      ui: (prev?.ui ?? 0) + ui,
    });
  };

  // ── SOLANA (mainnet) ──
  // Both token programs: every registry equity today is Token-2022, but the
  // registry is the authority on which mints count, not the program.
  //
  // BOUNDED: web3.js would otherwise wait on a stalled socket indefinitely and
  // retry every 429 with growing backoff, holding the whole holdings response
  // (and the portfolio page) behind a slow third party. One bounded attempt;
  // a miss is `partial`, which the page discloses.
  if (args.solanaOwners.length > 0) {
    try {
      const conn = new Connection(mainnetRpcUrl(), {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
        fetch: (input, init) =>
          fetch(input, { ...init, signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
      });
      for (const owner of args.solanaOwners) {
        const pk = new PublicKey(owner);
        const results = await Promise.all(
          [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID].map((programId) =>
            conn.getParsedTokenAccountsByOwner(pk, { programId })
          )
        );
        for (const res of results) {
          for (const acc of res.value) {
            const info = acc.account.data.parsed?.info as
              | { mint?: string; tokenAmount?: { amount?: string; uiAmount?: number | null } }
              | undefined;
            const mint = info?.mint;
            if (typeof mint !== "string") continue;
            const rawStr = info?.tokenAmount?.amount;
            const ui = info?.tokenAmount?.uiAmount;
            if (typeof ui === "number" && ui > 0) onSolana.set(mint, (onSolana.get(mint) ?? 0) + ui);
            if (!spotEquityForMint(mint)) continue;
            const token = stockTokenFor("solana", mint);
            if (!token || typeof rawStr !== "string" || !/^[0-9]+$/.test(rawStr)) continue;
            const raw = BigInt(rawStr);
            // Zero-balance accounts are left behind by routes that pass
            // through another stock; they are not holdings.
            if (raw <= 0n) continue;
            add(token, raw, typeof ui === "number" && Number.isFinite(ui) ? ui : 0);
          }
        }
      }
    } catch (e) {
      console.error("[stocks/holdings] Solana mainnet read failed:", e);
      partial = true;
      onSolana = null;
    }
  }

  // ── BASE ──
  // Only Base. Robinhood Chain's stock tokens CAN be bought (Relay refuses
  // them, but deBridge quoted CRCL from Solana USDC on 2026-11-24), and they
  // stay with the reader that already covers cross-chain buys there:
  // /api/positions, from the FILLED intent. That route skips exactly the
  // tokens THIS leg reads (stockLegReads below), so each holding is counted
  // once, by one reader.
  //
  // ONE multicall per wallet, not six sequential reads: public RPCs throttle
  // bursts, and the old one-call-per-token loop was the slowest thing on the
  // page. A token whose read fails marks the result partial rather than
  // reading as a zero balance.
  const baseTokens = EVM_STOCK_TOKENS.filter((t) => t.chain === "base");
  if (args.baseOwners.length > 0 && baseTokens.length > 0) {
    try {
      const client = createPublicClient({
        transport: http(evmRpcUrl("base"), { timeout: READ_TIMEOUT_MS, retryCount: 1 }),
      });
      const shares = await sharesPerToken("base");
      for (const owner of args.baseOwners) {
        const results = await client.multicall({
          multicallAddress: MULTICALL3,
          allowFailure: true,
          contracts: baseTokens.map((t) => ({
            address: t.address,
            abi: ERC20_BALANCE,
            functionName: "balanceOf" as const,
            args: [owner as `0x${string}`],
          })),
        });
        results.forEach((r, i) => {
          if (r.status !== "success") {
            partial = true;
            return;
          }
          const bal = r.result as bigint;
          if (bal <= 0n) return;
          const t = baseTokens[i];
          const token = stockTokenFor("base", t.address);
          if (!token) return;
          add(token, bal, (Number(bal) / 10 ** t.decimals) * shares(t.address));
        });
      }
    } catch (e) {
      console.error("[stocks/holdings] Base read failed:", e);
      partial = true;
    }
  }

  if (held.size === 0) return { holdings: [], partial, onSolana };

  // ── PRICE: one batched venue read per chain ──
  const byChain = { solana: [] as string[], base: [] as string[] };
  for (const { token } of held.values()) {
    if (token.chain === "solana") byChain.solana.push(token.address);
    if (token.chain === "base") byChain.base.push(token.address);
  }
  const [solMarks, baseMarks] = await Promise.all([
    byChain.solana.length ? stockMarks("solana", byChain.solana) : Promise.resolve(new Map()),
    byChain.base.length ? stockMarks("base", byChain.base) : Promise.resolve(new Map()),
  ]);

  const holdings: StockHolding[] = [];
  for (const [k, h] of held) {
    const mark = (h.token.chain === "solana" ? solMarks : baseMarks).get(k) ?? null;
    // From the raw amount, by the multiplier the mark itself was made with:
    // the two cannot be a dividend apart.
    const units = Number(h.raw) / 10 ** h.token.decimals;
    const valueUsd = mark ? units * mark.sharesPerToken * mark.priceUsd : null;
    const priceUsd =
      valueUsd !== null && h.ui > 0 ? valueUsd / h.ui : null;
    holdings.push({
      token: h.token,
      raw: h.raw,
      uiAmount: h.ui,
      valueUsd: valueUsd !== null && Number.isFinite(valueUsd) ? valueUsd : null,
      priceUsd: priceUsd !== null && Number.isFinite(priceUsd) ? priceUsd : null,
      change24hPct: mark?.change24hPct ?? null,
    });
  }
  return { holdings, partial, onSolana };
}
