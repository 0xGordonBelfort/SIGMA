// Spot orders: how many shares one token of a registry stock stands for, by
// the token's own word.
//
// ── WHY NOT THE APP'S COUNT ──
// The app's prices are for one share, and each of its processes keeps the
// counts that takes (src/lib/stocks/stockShares.ts): for ten minutes, and from
// a table when no node answers. That is as it should be for a price on a
// screen. A level is kept for weeks, by every process at once, so an order is
// put into new shares only by what its token says at that moment. Two
// processes with two counts would otherwise pass it back and forth between
// them, and it would never have been seen at its level twice.
//
// ── WHAT IS READ ──
// On Solana the token's scaled-UI-amount extension, on Base and on Robinhood
// `uiMultiplier()`. Both announce a change ahead of its hour, and say the hour:
// the count is the one that holds now. A token with no such extension is one
// share. Where the node does not answer there is no word (null), and the order
// stays in the shares it is in (evaluate.ts, rule 6).

import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { createPublicClient, http } from "viem";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { stockTokenFor } from "@/lib/stocks/spotEquities";
import { ROBINHOOD_IS_TESTNET } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import type { PricedAsset } from "../ports";
import { SHARES_BUDGET_MS } from "./pricesDecide";

/** The count that holds now: `next` from its hour on (`from`, in seconds),
 *  `now` until then, and where no change was announced. */
function countNow(now: unknown, next: unknown, from: unknown): number | null {
  const figure = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const at = Number.isFinite(Number(from)) ? Number(from) : 0;
  return Date.now() / 1000 >= at ? (figure(next) ?? figure(now)) : figure(now);
}

async function onSolana(mint: string): Promise<number | null> {
  const conn = new Connection(mainnetRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(SHARES_BUDGET_MS) }),
  });
  const { value } = await conn.getParsedAccountInfo(new PublicKey(mint));
  const data = value?.data;
  if (!data || !("parsed" in data)) return null;
  const extensions = (data.parsed?.info?.extensions ?? []) as { extension?: string; state?: Record<string, unknown> }[];
  const scaled = extensions.find((e) => e.extension === "scaledUiAmountConfig");
  if (!scaled) return 1;
  return scaled.state ? countNow(scaled.state.multiplier, scaled.state.newMultiplier, scaled.state.newMultiplierEffectiveTimestamp) : null;
}

const MULTIPLIER = (["uiMultiplier", "newUIMultiplier", "effectiveAt"] as const).map((name) => ({
  type: "function" as const,
  name,
  stateMutability: "view" as const,
  inputs: [],
  outputs: [{ type: "uint256" as const }],
}));

async function onEvm(chain: "base" | "robinhood", address: string): Promise<number | null> {
  // The stock tokens are on the main network, and a deployment pointed at the
  // test one has no node to ask.
  if (chain === "robinhood" && ROBINHOOD_IS_TESTNET) return null;
  const client = createPublicClient({ transport: http(evmRpcUrl(chain), { timeout: SHARES_BUDGET_MS, retryCount: 0, batch: true }) });
  const [now, next, from] = await Promise.all(
    MULTIPLIER.map((f, i) => {
      const said = client.readContract({ address: address as `0x${string}`, abi: MULTIPLIER, functionName: f.name });
      // (Not every token announces a change. Each says its count.)
      return i === 0 ? said : said.catch(() => null);
    })
  );
  return countNow(Number(now) / 1e18, next === null ? null : Number(next) / 1e18, from);
}

/** Null where the token does not say, and for what is not a registry stock.
 *  May reject where its node does not answer: the caller takes that for null. */
export async function readSharesPerToken(asset: Pick<PricedAsset, "chain" | "address">): Promise<number | null> {
  const stock = stockTokenFor(asset.chain, asset.address);
  if (!stock) return null;
  return stock.chain === "solana" ? onSolana(stock.address) : onEvm(stock.chain, stock.address);
}
