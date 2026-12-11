// A linked wallet's own stock order, start to finish — the plain functions
// behind useLinkedStockBuy (lib/wallet/linkedStockBuy.ts), kept free of React
// so scripts/verify-wallet-link.ts can drive a whole order offline.
//
// Founder, 2026-12-11: "own funds, external wallet pays its own USDC and gas,
// fee collected on-chain in the same transaction." The server half is
// /api/wallets/linked-buy (src/lib/wallets/linkedBuy.ts says why nothing is
// locked, booked or stored). The steps here:
//   1. build   POST /api/wallets/linked-buy — priced, routed and compiled on
//              the server, Sigma's fee leg LAST in the same transaction;
//   2. check   the total is the one the person confirmed, or nothing is signed;
//   3. sign    the linked wallet signs its own bytes, for mainnet;
//   4. relay   POST ./submit — Sigma broadcasts only the bytes it built;
//   5. watch   GET ./status — the chain, not the broadcast, says "filled".
// Nothing is reserved anywhere: the wallet's USDC moves only if the signed
// bytes land.

import bs58 from "bs58";
import { VersionedTransaction } from "@solana/web3.js";
import type { StockToken } from "@/lib/stocks/spotEquities";
import type { StockBuyOutcome, StockLateOutcome, StockPreview } from "@/lib/stocks/useStockBuy";
import type { ActiveWallet } from "@/lib/wallet/activeWallet";
import { signSolanaWithLinkedWallet, walletMeta, WalletLinkError } from "@/lib/wallet/externalWallets";

/** The stock rail is mainnet only (the ledger registry's mainnet USDC). */
export const LINKED_STOCK_CHAIN = "solana:mainnet";

/** How long a trigger waits for the chain before answering "pending". */
const CONFIRM_WINDOW_MS = 45_000;
/** How long a background watch keeps asking after that. */
const BACKGROUND_WINDOW_MS = 5 * 60_000;
/** One request may not hang the loop. */
const POLL_TIMEOUT_MS = 8_000;

/** Stocks with a linked-wallet order between its build and its answer. */
const IN_FLIGHT = new Set<string>();

export type LinkedSolana = { kind: "phantom" | "backpack"; address: string };

/** The trading Solana wallet when it is a linked external one, else null —
 *  a Sigma (Privy) wallet buys from the USD balance instead. */
export function linkedSolana(active: ActiveWallet | undefined | null): LinkedSolana | null {
  if (!active || (active.kind !== "phantom" && active.kind !== "backpack")) return null;
  return { kind: active.kind, address: active.address };
}

const asBigStr = (v: unknown) => (typeof v === "string" && /^[0-9]+$/.test(v) ? BigInt(v) : null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length === 0 || h.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(h)) throw new Error("not hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

/** The server's sentence when there is one; otherwise one that names the
 *  stock and promises only what is true before anything was signed. */
function refusal(
  stock: StockToken,
  status: number,
  j: { error?: unknown; detail?: unknown } | null
): { code: string; detail: string } {
  const code = typeof j?.error === "string" ? j.error : `HTTP_${status}`;
  if (typeof j?.detail === "string" && j.detail) return { code, detail: j.detail };
  if (status === 401) return { code, detail: `Sign in to buy ${stock.symbol}.` };
  return { code, detail: `Couldn't price ${stock.symbol} just now. Nothing was charged — try again.` };
}

/** A Base or Robinhood stock token is a cross-chain buy: its fee leg is not
 *  proven yet, and a linked wallet cannot book the fee instead. */
function notSolanaStock(stock: StockToken): { code: string; detail: string } {
  return {
    code: "NOT_A_SOLANA_STOCK",
    detail: `${stock.symbol} can't be bought from a connected wallet yet. Switch to your Sigma wallet to buy it from your balance. Nothing was charged.`,
  };
}

/** /submit's refusals that come BEFORE it broadcasts: nothing went out. */
const PRE_BROADCAST = new Set([
  "INVALID_BODY",
  "LINKED_BUY_UNAVAILABLE",
  "BINDING_INVALID",
  "QUOTE_EXPIRED",
  "UNPARSEABLE_TX",
  "TX_DOES_NOT_MATCH",
  "TX_NOT_SIGNED",
  "NOT_A_LINKED_WALLET",
  "UNAUTHENTICATED",
]);

type Terminal = "filled" | "failed" | "expired";

async function readStatus(sig: string, lvbh: string | null): Promise<Terminal | "pending" | null> {
  try {
    const q = new URLSearchParams({ sig });
    if (lvbh) q.set("lvbh", lvbh);
    const r = await fetch(`/api/wallets/linked-buy/status?${q.toString()}`, {
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { phase?: unknown };
    return j.phase === "filled" || j.phase === "failed" || j.phase === "expired" || j.phase === "pending"
      ? j.phase
      : null;
  } catch {
    return null;
  }
}

/** Ask until terminal or `untilMs`; null if the window closed first. */
async function watch(sig: string, lvbh: string | null, untilMs: number, firstWaitMs: number): Promise<Terminal | null> {
  let wait = firstWaitMs;
  while (Date.now() < untilMs) {
    await sleep(wait);
    const p = await readStatus(sig, lvbh);
    if (p === "filled" || p === "failed" || p === "expired") return p;
    wait = Math.min(Math.max(wait, 1_000) * 1.5, 4_000);
  }
  return null;
}

function failedSentence(symbol: string): string {
  return `The ${symbol} order failed on chain — only the network fee was spent.`;
}

function expiredSentence(symbol: string): string {
  return `That ${symbol} order didn't go through, so nothing was charged.`;
}

/** What a caller may replace — the gate does; the app takes the defaults. */
export type LinkedOrderDeps = {
  /** The wallet signs. Default: the linked extension, for mainnet. */
  sign?: (linked: LinkedSolana, transaction: Uint8Array) => Promise<Uint8Array>;
  /** Something moved (or may have): re-read balances, tell portfolios. */
  moved?: () => void;
  /** Before the first status read. Default 1.5 s. */
  firstPollMs?: number;
  confirmWindowMs?: number;
};

const defaultSign = (linked: LinkedSolana, transaction: Uint8Array) =>
  signSolanaWithLinkedWallet(linked.kind, linked.address, transaction, LINKED_STOCK_CHAIN);

type BuildJson = {
  error?: string;
  detail?: string;
  payload?: string;
  binding?: string;
  lastValidBlockHeight?: string | null;
  quote?: {
    notionalMicroUsd?: string;
    sigmaFeeMicroUsd?: string;
    sigmaFeeLabel?: string;
    costBps?: number;
  };
  blockers?: Array<{ code: string; detail: string }>;
};

function bodyFor(linked: LinkedSolana, stock: StockToken, amountUsd: number, slippagePct: number, dryRun: boolean) {
  return {
    address: linked.address,
    targetToken: stock.address,
    // Dollars to micro-dollars, rounded DOWN: never larger than chosen.
    amountMicroUsd: String(Math.floor(amountUsd * 1_000_000)),
    slippagePct,
    ...(dryRun ? { dryRun: true } : {}),
  };
}

/** Price the order and report what would stop it. Builds nothing. */
export async function previewLinkedStock(
  linked: LinkedSolana,
  stock: StockToken,
  amountUsd: number,
  slippagePct: number
): Promise<StockPreview> {
  if (stock.chain !== "solana") return { ok: false, ...notSolanaStock(stock) };
  try {
    const res = await fetch("/api/wallets/linked-buy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(bodyFor(linked, stock, amountUsd, slippagePct, true)),
    });
    const j = (await res.json().catch(() => null)) as BuildJson | null;
    if (!res.ok || !j?.quote) return { ok: false, ...refusal(stock, res.status, j) };
    const first = (j.blockers ?? [])[0];
    if (first) return { ok: false, code: first.code, detail: first.detail };
    const notional = asBigStr(j.quote.notionalMicroUsd);
    const fee = asBigStr(j.quote.sigmaFeeMicroUsd);
    if (notional === null || fee === null) {
      return {
        ok: false,
        code: "QUOTE_INCOMPLETE",
        detail: `Couldn't price ${stock.symbol} fully just now. Nothing was charged — try again.`,
      };
    }
    return {
      ok: true,
      notionalMicroUsd: notional,
      sigmaFeeMicroUsd: fee,
      sigmaFeeLabel: String(j.quote.sigmaFeeLabel ?? "—"),
      costBps: Number(j.quote.costBps ?? 0),
    };
  } catch {
    return { ok: false, code: "NETWORK", detail: `Couldn't reach Sigma to price ${stock.symbol}. Nothing was charged.` };
  }
}

/**
 * Build, check, sign, relay and watch one order. Every answer is honest about
 * what happened: `prelock: true` only while nothing signed can land.
 */
export async function buyLinkedStock(
  linked: LinkedSolana,
  stock: StockToken,
  amountUsd: number,
  slippagePct: number,
  opts?: {
    onLate?: (outcome: StockLateOutcome) => void;
    expectTotalMicroUsd?: bigint;
  },
  deps: LinkedOrderDeps = {}
): Promise<StockBuyOutcome> {
  if (stock.chain !== "solana") return { ok: false, ...notSolanaStock(stock), prelock: true };
  if (IN_FLIGHT.has(stock.address)) {
    return {
      ok: false,
      code: "IN_FLIGHT",
      detail: `An order for ${stock.symbol} is already in progress. Nothing new was charged.`,
      prelock: true,
    };
  }
  IN_FLIGHT.add(stock.address);
  const symbol = stock.symbol;
  const walletName = walletMeta(linked.kind).name;
  const sign = deps.sign ?? defaultSign;
  const moved = deps.moved ?? (() => {});
  const firstPollMs = deps.firstPollMs ?? 1_500;
  const lateWatch = (sig: string, lvbh: string | null) => {
    void watch(sig, lvbh, Date.now() + BACKGROUND_WINDOW_MS, firstPollMs).then((late) => {
      if (!late) return; // still unresolved after 5 minutes — say nothing new
      moved();
      opts?.onLate?.(
        late === "filled"
          ? { ok: true }
          : { ok: false, detail: late === "failed" ? failedSentence(symbol) : expiredSentence(symbol) }
      );
    });
  };
  try {
    // ── 1. BUILD: priced, routed and compiled on the server, fee leg last ──
    let q: BuildJson;
    try {
      const res = await fetch("/api/wallets/linked-buy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(bodyFor(linked, stock, amountUsd, slippagePct, false)),
      });
      const j = (await res.json().catch(() => null)) as BuildJson | null;
      if (!res.ok || !j?.payload || !j?.binding) {
        return { ok: false, ...refusal(stock, res.status, j), prelock: true };
      }
      q = j;
    } catch {
      return {
        ok: false,
        code: "NETWORK",
        detail: `Couldn't reach Sigma to place the ${symbol} order. Nothing was charged.`,
        prelock: true,
      };
    }

    // ── 2. NEVER SIGN AN ORDER THAT IS NOT THE ONE CONFIRMED ──
    const qNotional = asBigStr(q.quote?.notionalMicroUsd);
    const qFee = asBigStr(q.quote?.sigmaFeeMicroUsd);
    if (
      qNotional === null ||
      qFee === null ||
      (opts?.expectTotalMicroUsd != null && qNotional + qFee > opts.expectTotalMicroUsd)
    ) {
      return {
        ok: false,
        code: "TOTAL_CHANGED",
        detail: `The total for ${symbol} changed after it was checked. Nothing was signed — price it again to see the new total.`,
        prelock: true,
      };
    }

    // ── 3. THE WALLET SIGNS ITS OWN BUY ──
    let signed: Uint8Array;
    let txId: string;
    try {
      signed = await sign(linked, hexToBytes(q.payload!));
      // The id is the first signature, known before the relay answers — so a
      // lost answer can still be watched.
      const sig = VersionedTransaction.deserialize(signed).signatures[0];
      if (!sig || sig.every((b) => b === 0)) throw new WalletLinkError(`${walletName} returned no signature.`, "NO_SIGNATURE");
      txId = bs58.encode(sig);
    } catch (e) {
      return {
        ok: false,
        code: e instanceof WalletLinkError ? e.code : "SIGN_FAILED",
        detail: e instanceof WalletLinkError ? e.message : `${walletName} couldn't sign the ${symbol} order.`,
        prelock: true,
      };
    }

    // ── 4. RELAY: Sigma broadcasts only the bytes it built ──
    const lvbh = q.lastValidBlockHeight ?? null;
    try {
      const res = await fetch("/api/wallets/linked-buy/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ signedTx: bytesToHex(signed), binding: q.binding }),
      });
      const j = (await res.json().catch(() => null)) as { txId?: string; error?: string; detail?: string } | null;
      if (!res.ok || !j?.txId) {
        if (j?.error && PRE_BROADCAST.has(j.error)) {
          return { ok: false, ...refusal(stock, res.status, j), prelock: true };
        }
        throw new Error(j?.error ?? `HTTP_${res.status}`);
      }
      txId = j.txId;
    } catch {
      // ── SIGNED, THEN NO CLEAR ANSWER ──
      // The bytes may be on chain (refused after the RPC saw them, or an
      // answer lost). Never "nothing was sent": watch the signature and
      // report the outcome when it comes.
      lateWatch(txId, lvbh);
      return {
        ok: false,
        code: "UNCONFIRMED",
        detail: `Couldn't confirm the ${symbol} order — check ${walletName} before buying again.`,
        prelock: false,
      };
    }

    // ── 5. WAIT FOR THE CHAIN, NOT THE BROADCAST ──
    const final = await watch(txId, lvbh, Date.now() + (deps.confirmWindowMs ?? CONFIRM_WINDOW_MS), firstPollMs);
    if (final === "filled") {
      moved();
      return { ok: true, state: "filled", txId };
    }
    if (final === "failed") {
      moved();
      return { ok: false, code: "FAILED", detail: failedSentence(symbol), prelock: false };
    }
    if (final === "expired") {
      return { ok: false, code: "EXPIRED", detail: expiredSentence(symbol), prelock: true };
    }
    lateWatch(txId, lvbh);
    return { ok: true, state: "pending", txId };
  } finally {
    IN_FLIGHT.delete(stock.address);
  }
}

/** The linked wallet's own mainnet USDC, micro-USD. Throws when unknown —
 *  never a confident zero. */
export async function readLinkedUsdc(address: string): Promise<bigint> {
  const r = await fetch(`/api/wallets/linked-buy?address=${encodeURIComponent(address)}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  const j = (await r.json().catch(() => null)) as { usdcMicroUsd?: unknown; detail?: unknown } | null;
  const micro = asBigStr(j?.usdcMicroUsd);
  if (!r.ok || micro === null) throw new Error(typeof j?.detail === "string" ? j.detail : `HTTP_${r.status}`);
  return micro;
}
