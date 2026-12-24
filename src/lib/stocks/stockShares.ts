import "server-only";

// sharesPerToken — how many shares one raw stock token stands for.
//
// A tokenized stock keeps its raw amounts fixed and puts a dividend or a split
// into a multiplier on the token itself: Token-2022's scaled-UI-amount
// extension on Solana, `uiMultiplier()` on Base and Robinhood. SanDisk's is 8.
// Holding one raw SNDK is holding eight shares, and a wallet shows eight.
//
// ── WHY A PRICE NEEDS IT ──
// A pool trades raw tokens, so its price (and its candles) are for one raw
// token: eight shares of SanDisk. The Stocks list read $691 for a share that
// cost $86 (2026-12-24). Every price on screen is for one share, which is the
// pool's price divided by this; every amount on screen is in shares, which is
// the raw amount times it.
//
// ── WHERE IT COMES FROM ──
// The tokens themselves, a whole chain's registry in one read, kept ten
// minutes. A change is announced on the token ahead of its hour, so both sides
// of it are kept and the hour is looked at on every use. When no node answers,
// the last reading stands; before there is one, SCALES below, read off the
// chains on 2026-12-24.

import { Connection, PublicKey } from "@solana/web3.js";
import { createPublicClient, http } from "viem";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { ROBINHOOD_IS_TESTNET } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { EVM_STOCK_TOKENS, allSpotEquities, stockTokenFor, type StockToken } from "./spotEquities";

type StockChain = StockToken["chain"];

const KEEP_MS = 10 * 60_000;
/** After a read no node answered. */
const RETRY_MS = 60_000;
const READ_TIMEOUT_MS = 4_000;

/** `next` holds from `from` on (unix seconds), `now` before it. */
type Scale = { now: number; next: number; from: number };

const SCALES: Record<StockChain, Record<string, number>> = {
  solana: {
    APPLX: 1.003802, SPYX: 1.009765, GOOGLX: 1.002918, NVDAX: 1.00282, METAX: 1.003388, QQQX: 1.00468,
    MCDX: 1.026136, AVGOX: 1.007459, MSFTX: 1.007261, STRCX: 1.118751, KOX: 1.026514, GMEX: 1.005309,
    DFDVX: 1.014729, NKE: 1.007913, LLY: 1.000849, SKHY: 1.009368, SNDK: 8, MU: 1.000183,
    MRVL: 1.000122, IBM: 1.004808, JNJ: 1.003474, LMT: 1.004128, PFE: 1.010074, UPS: 1.010461,
    COST: 1.019988, DELL: 1.000927, WEN: 1.005338,
  },
  base: { NVDAc: 1.001251, SNDKc: 8, GOOGLc: 1.000848, METAc: 1.000712, AAPLc: 1.0005 },
  robinhood: {},
};

const idOf = (chain: StockChain, address: string) => (chain === "solana" ? address : address.toLowerCase());

const registryOf = (chain: StockChain): { address: string; symbol: string }[] =>
  chain === "solana"
    ? allSpotEquities().map((e) => ({ address: e.mint, symbol: e.symbol }))
    : EVM_STOCK_TOKENS.filter((t) => t.chain === chain).map((t) => ({ address: t.address, symbol: t.symbol }));

const table = (chain: StockChain): Map<string, Scale> =>
  new Map(
    registryOf(chain).map((t) => {
      const scale = SCALES[chain][t.symbol] ?? 1;
      return [idOf(chain, t.address), { now: scale, next: scale, from: 0 }];
    })
  );

/** A multiplier off the chain, or null when it is not one. */
function scale(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function scaleOf(now: unknown, next: unknown, from: unknown): Scale | null {
  const a = scale(now);
  const b = scale(next) ?? a;
  const t = Number(from);
  return a === null || b === null ? null : { now: a, next: b, from: Number.isFinite(t) ? t : 0 };
}

async function readSolana(): Promise<Map<string, Scale>> {
  const got = new Map<string, Scale>();
  const mints = registryOf("solana").map((t) => t.address);
  const conn = new Connection(mainnetRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
  });
  // A hundred accounts is the most one call takes; the registry is under it.
  for (let i = 0; i < mints.length; i += 100) {
    const part = mints.slice(i, i + 100);
    const { value } = await conn.getMultipleParsedAccounts(part.map((m) => new PublicKey(m)));
    value.forEach((account, k) => {
      const data = account?.data;
      if (!data || !("parsed" in data)) return;
      const extensions = (data.parsed?.info?.extensions ?? []) as { extension?: string; state?: Record<string, unknown> }[];
      const s = extensions.find((e) => e.extension === "scaledUiAmountConfig")?.state;
      const read = s ? scaleOf(s.multiplier, s.newMultiplier, s.newMultiplierEffectiveTimestamp) : { now: 1, next: 1, from: 0 };
      if (read) got.set(part[k], read);
    });
  }
  return got;
}

const UI_MULTIPLIER = ["uiMultiplier", "newUIMultiplier", "effectiveAt"].map((name) => ({
  type: "function" as const,
  name,
  stateMutability: "view" as const,
  inputs: [],
  outputs: [{ type: "uint256" as const }],
}));

async function readEvm(chain: "base" | "robinhood"): Promise<Map<string, Scale>> {
  const got = new Map<string, Scale>();
  // The stock tokens are on the main network. A deployment pointed at the
  // test one has no node to ask.
  if (chain === "robinhood" && ROBINHOOD_IS_TESTNET) return got;
  const client = createPublicClient({
    transport: http(evmRpcUrl(chain), { timeout: READ_TIMEOUT_MS, retryCount: 1, batch: { batchSize: 10 } }),
  });
  await Promise.all(
    registryOf(chain).map(async ({ address }) => {
      const [now, next, from] = await Promise.all(
        UI_MULTIPLIER.map((f) =>
          client
            .readContract({ address: address as `0x${string}`, abi: UI_MULTIPLIER, functionName: f.name })
            .then((v) => Number(v))
            .catch(() => null)
        )
      );
      const read = now === null ? null : scaleOf(now / 1e18, next === null ? null : next / 1e18, from ?? 0);
      if (read) got.set(idOf(chain, address), read);
    })
  );
  return got;
}

const kept = new Map<StockChain, { at: number; keep: number; scales: Map<string, Scale> }>();
const asking = new Map<StockChain, Promise<Map<string, Scale>>>();

async function scalesOf(chain: StockChain): Promise<Map<string, Scale>> {
  const had = kept.get(chain);
  if (had && Date.now() - had.at < had.keep) return had.scales;
  const already = asking.get(chain);
  if (already) return already;
  const reading = (chain === "solana" ? readSolana() : readEvm(chain))
    .catch(() => new Map<string, Scale>())
    .then((got) => {
      // Over what was known: a token the read missed keeps its last figure.
      const scales = new Map([...(had?.scales ?? table(chain)), ...got]);
      kept.set(chain, { at: Date.now(), keep: got.size > 0 ? KEEP_MS : RETRY_MS, scales });
      return scales;
    })
    .finally(() => asking.delete(chain));
  asking.set(chain, reading);
  return reading;
}

/**
 * Shares one raw token stands for, for any registry stock on `chain`. The
 * answer is a lookup by address: 1 for a token with no multiplier, and for one
 * that is not a registry stock. Never throws.
 */
export async function sharesPerToken(chain: StockChain): Promise<(address: string) => number> {
  const scales = await scalesOf(chain);
  const now = Date.now() / 1000;
  return (address) => {
    const s = scales.get(idOf(chain, address));
    return !s ? 1 : now >= s.from ? s.next : s.now;
  };
}

/** The same for any token at all: 1 unless it is a registry stock. */
export async function sharesOf(chain: string, address: string): Promise<number> {
  const stock = stockTokenFor(chain, address);
  return stock ? (await sharesPerToken(stock.chain))(stock.address) : 1;
}
