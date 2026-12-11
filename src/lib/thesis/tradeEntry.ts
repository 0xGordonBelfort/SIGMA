import "server-only";
// The trade that opened Create Thesis, re-read on the server (founder,
// 2026-12-11: "Entry price always auto-fills from the triggering trade").
// Nothing here takes a figure from the client: the client names the trade
// (a Solana signature, a stock intent id) and the server reads it from its
// own records and the chain. A perp fill is re-read by order id in
// ./perpsFill.ts, as it always was.
//
//   SPOT   a Sigma token bought on the bonding curve or the DEX: the indexed
//          buy (TokenTrade or DexSwap, written by the indexer from the
//          program's own events) by signature, signed by one of the user's
//          Solana wallets. Entry = SOL in / tokens out × SOL/USD now. Not
//          indexed yet answers PENDING; the prompt asks again, and a post made
//          before it lands takes the server's own price, as a thesis without
//          a trade does.
//   STOCK  the user's own intent for that stock token. Size = the dollars it
//          spent. Entry = those dollars per token received, where the token
//          received is read from the swap's own transaction for a Solana stock
//          (the UI amount, which carries an xStock's scaled-UI multiplier, so
//          the entry is per share, as the market's oracle price is), and from
//          the rail's recorded fill for an EVM one. Not delivered yet: the
//          entry is unknown (PENDING), the size and the ownership are not.
//
// tradeRef is what makes it one thesis per trade (Callout.tradeRef is
// unique): "solana:<signature>", "intent:<id>"; a perp's is "hl-testnet:<oid>".

import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { getConnection } from "@/lib/solanaConfig";
import { caip2For, type SigmaChain } from "@/lib/wallets/chains";

const LAUNCH_TOKEN_DECIMALS = 6; // mirrors sigma-launchpad::TOKEN_DECIMALS
const LAMPORTS_PER_SOL = 1_000_000_000;

/** Intent states that never delivered the stock: never authorised, or ended
 *  without it. Every other state is the order on its way or arrived. */
const NOT_DELIVERED = new Set(["QUOTED", "REFUNDED", "EXPIRED", "FAILED"]);

export type TradeEntry =
  | {
      ok: true;
      /** The fill's price per unit in USD; null while it cannot be read yet. */
      entryUsd: number | null;
      /** The trade's size in USD; null when it cannot be read. */
      sizeUsd: number | null;
      /** True while the entry is still unknown (not indexed, not delivered). */
      pending: boolean;
      /** Set only once the trade is verified as this user's. */
      tradeRef: string | null;
    }
  | { ok: false; code: "TRADE_NOT_FOUND"; detail: string };

const NOT_FOUND = { ok: false, code: "TRADE_NOT_FOUND", detail: "That trade was not found on your account." } as const;

/** Every Solana address the user trades from: their Wallet rows (the Sigma
 *  wallet, and any wallet they linked) and the legacy User columns. */
async function solanaAddresses(userId: string): Promise<string[]> {
  const [rows, user] = await Promise.all([
    prisma.wallet.findMany({ where: { userId, caip2: caip2For("solana") }, select: { address: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { embeddedWalletAddress: true, walletAddress: true } }),
  ]);
  const all = [...rows.map((r) => r.address), user?.embeddedWalletAddress, user?.walletAddress];
  return [...new Set(all.filter((a): a is string => typeof a === "string" && a.length > 0))];
}

async function solUsdOrNull(): Promise<number | null> {
  try {
    const v = await fetchSolUsd();
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** A Sigma token bought by this user, by its signature. */
export async function readSpotBuy(userId: string, mint: string, signature: string): Promise<TradeEntry> {
  const wallets = await solanaAddresses(userId);
  if (wallets.length === 0) return NOT_FOUND;
  const select = { solLamports: true, tokensRaw: true } as const;
  const fill =
    (await prisma.tokenTrade.findFirst({
      where: { txHash: signature, mint, side: "BUY", traderAddress: { in: wallets } },
      select,
    })) ??
    (await prisma.dexSwap.findFirst({
      where: { txSig: signature, mint, solToToken: true, traderAddress: { in: wallets } },
      select,
    }));
  if (!fill) return { ok: true, entryUsd: null, sizeUsd: null, pending: true, tradeRef: null };
  const sol = Number(fill.solLamports) / LAMPORTS_PER_SOL;
  const tokens = Number(fill.tokensRaw) / 10 ** LAUNCH_TOKEN_DECIMALS;
  if (!(sol > 0) || !(tokens > 0)) return NOT_FOUND;
  const solUsd = await solUsdOrNull();
  return {
    ok: true,
    entryUsd: solUsd != null ? (sol / tokens) * solUsd : null,
    sizeUsd: solUsd != null ? sol * solUsd : null,
    pending: solUsd == null,
    tradeRef: `solana:${signature}`,
  };
}

/** The UI amount of `mint` a Solana transaction delivered to `owners`. */
async function solanaUiDelivered(signature: string, mint: string, owners: string[]): Promise<number | null> {
  try {
    const tx = await getConnection().getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    const meta = tx?.meta;
    if (!meta || meta.err) return null;
    type Bal = { mint: string; owner?: string; uiTokenAmount: { uiAmountString?: string; uiAmount: number | null } };
    const sum = (list: readonly Bal[] | null | undefined) =>
      (list ?? [])
        .filter((b) => b.mint === mint && b.owner != null && owners.includes(b.owner))
        .reduce((s, b) => s + Number(b.uiTokenAmount.uiAmountString ?? b.uiTokenAmount.uiAmount ?? 0), 0);
    const delivered = sum(meta.postTokenBalances as Bal[] | null | undefined) - sum(meta.preTokenBalances as Bal[] | null | undefined);
    return Number.isFinite(delivered) && delivered > 0 ? delivered : null;
  } catch {
    return null;
  }
}

/** A stock token bought by this user, by its intent. `stockKey` is the
 *  thesis's own "<chain>:<address>". */
export async function readStockBuy(userId: string, stockKey: string, intentId: string): Promise<TradeEntry> {
  const at = stockKey.indexOf(":");
  if (at < 1) return NOT_FOUND;
  const chain = stockKey.slice(0, at) as SigmaChain;
  const address = stockKey.slice(at + 1);
  let caip2: string;
  try {
    caip2 = caip2For(chain);
  } catch {
    return NOT_FOUND;
  }
  const intent = await prisma.crossChainIntent.findFirst({
    where: { id: intentId, userId },
    select: {
      state: true,
      buyCaip2: true,
      buyToken: true,
      buyDecimals: true,
      buyFilledRaw: true,
      notionalMicroUsd: true,
      sourceTxId: true,
    },
  });
  const sameToken =
    !!intent &&
    intent.buyCaip2 === caip2 &&
    (chain === "solana" ? intent.buyToken === address : intent.buyToken.toLowerCase() === address.toLowerCase());
  if (!intent || !sameToken || NOT_DELIVERED.has(intent.state)) return NOT_FOUND;
  const sizeUsd = Number(intent.notionalMicroUsd) / 1e6;
  let tokens: number | null = null;
  if (chain === "solana" && intent.sourceTxId) {
    tokens = await solanaUiDelivered(intent.sourceTxId, address, await solanaAddresses(userId));
  }
  if (tokens == null && intent.buyFilledRaw != null && intent.buyFilledRaw > BigInt(0)) {
    tokens = Number(intent.buyFilledRaw) / 10 ** intent.buyDecimals;
  }
  const entryUsd = tokens != null && tokens > 0 && sizeUsd > 0 ? sizeUsd / tokens : null;
  return {
    ok: true,
    entryUsd,
    sizeUsd: sizeUsd > 0 ? sizeUsd : null,
    pending: entryUsd == null,
    tradeRef: `intent:${intentId}`,
  };
}
