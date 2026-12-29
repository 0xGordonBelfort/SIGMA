// NOTE: deliberately NOT `import "server-only"` — reached from the plain Node
// sidecars in scripts/ through the router.

// What Jupiter is asked, and what its answer has to pass before anybody signs.
//
// There are two ways to trade through it, and both need this. Its builder hands
// over raw instructions, and the transaction is put together here (jupiter.ts).
// Its order desk hands over a finished one whose network fee it pays itself, for
// somebody who has dollars and no SOL (jupiterPaid.ts).

import {
  type AddressLookupTableAccount,
  Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { solanaRpcUrl } from "@/lib/execution/debridge";
import { assertJupiterRouteV2, type JupiterRouteV2 } from "@/lib/execution/solana/jupiterRouteV2";
import { accountFor, type MintFacts } from "@/lib/execution/solana/mints";
import { RouteWouldFailError } from "@/lib/execution/solana/spendBound";
import { USDC_MINT, WSOL_MINT } from "@/lib/execution/solana/venues";
import {
  NoRouteError,
  RoutePreflightUnavailableError,
  UnsafeRouteError,
  type BuiltRoute,
  type RouteQuote,
  type TradeIntent,
} from "@/lib/execution/types";

/* ───────────── the question ───────────── */

export const JUPITER_API = "https://api.jup.ag/swap/v2";
const TIMEOUT_MS = 8_000;

export const jupiterKey = (): Record<string, string> =>
  process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {};

/** Null when Jupiter did not answer; NoRouteError when it answered that there is
 *  no way. */
export async function askJupiter<T>(
  what: "build" | "order",
  question: Record<string, string>
): Promise<T | null> {
  const url = new URL(`${JUPITER_API}/${what}`);
  for (const [k, v] of Object.entries(question)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: jupiterKey(),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  const answer = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!res.ok) {
    // 400 is its way of saying no: "No routes found", "Not tradable". Anything
    // else (our key, the rate limit, a fault) is no answer at all.
    if (res.status === 400) {
      throw new NoRouteError(typeof answer?.error === "string" ? answer.error.slice(0, 200) : "HTTP 400");
    }
    return null;
  }
  return answer;
}

/** An answer, and when it came. */
export type Asked<A> = { answer: A; at: number };
type Planned = { routePlan?: Array<{ swapInfo?: { label?: string } }> };

const venuesOf = (a: Planned): string[] => [
  ...new Set((a.routePlan ?? []).map((s) => s.swapInfo?.label).filter((l): l is string => !!l)),
];

export const node = () =>
  new Connection(solanaRpcUrl(), {
    commitment: "confirmed",
    disableRetryOnRateLimit: true, // web3.js waits 7 seconds on a refusal
  });

export const amount = (v: unknown): bigint | null =>
  typeof v === "string" && /^[0-9]{1,20}$/.test(v) ? BigInt(v) : null;

/**
 * The quote for an answer that keeps this much of what goes in.
 *
 * One side is always the user's dollars, so its value is its amount. The other is
 * worth what Jupiter says the trade loses against its venues' own price. That is
 * Jupiter's word and nobody else's: whoever builds an order from it holds it
 * against a price from somewhere else (priceCheck.ts).
 */
export function priced(
  intent: TradeIntent,
  /** 1 is all of it, 0.99 loses one percent. */
  keeps: number,
  quote: Pick<RouteQuote, "estimatedOutRaw" | "buyDecimals" | "slippageBps" | "sol" | "payload">
): RouteQuote {
  const inRaw = intent.sell.amountRaw;
  const outRaw = quote.estimatedOutRaw;
  const kept = BigInt(Math.max(0, Math.round(keeps * 1_000_000)));
  let inUsdMicro: bigint;
  let outUsdMicro: bigint;
  if (intent.sell.token === USDC_MINT) {
    inUsdMicro = inRaw;
    outUsdMicro = (inRaw * kept) / 1_000_000n;
  } else if (intent.buy.token === USDC_MINT && kept > 0n) {
    outUsdMicro = outRaw;
    inUsdMicro = (outRaw * 1_000_000n) / kept;
  } else {
    throw new NoRouteError("neither side of the order is dollars, or the trade keeps nothing");
  }
  return {
    ...quote,
    provider: "SIGMA_SOLANA",
    netMicroUsd: outUsdMicro - inUsdMicro,
    feesMicroUsd: inUsdMicro > outUsdMicro ? inUsdMicro - outUsdMicro : 0n,
    requiredInRaw: inRaw,
    outUsdMicro,
    inUsdMicro,
    costBps: inUsdMicro > 0n ? Number(((inUsdMicro - outUsdMicro) * 10_000n) / inUsdMicro) : 0,
    estLatencyMs: 1_000,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

/* ───────────── the answer ───────────── */

/** How old an answer may be and still be built from. It carries a floor of its
 *  own, so an older one can fail but never fill worse. */
const FRESH_MS = 10_000;

/** Build an order from an answer, or from a newer one. */
export async function buildFrom<A extends Planned>(
  asked: Asked<A>,
  ask: (without: string[]) => Promise<Asked<A> | null>,
  build: (answer: A) => Promise<BuiltRoute>
): Promise<BuiltRoute> {
  const again = async (without: string[] = []): Promise<A> => {
    const now = await ask(without).catch((e: unknown) => {
      if (!(e instanceof NoRouteError)) throw e;
      // It had a way a moment ago.
      throw new RouteWouldFailError("price", `Jupiter has no way any more (${e.railMessage})`);
    });
    if (!now) throw new RoutePreflightUnavailableError("Jupiter did not answer the second question");
    return now.answer;
  };

  const first = Date.now() - asked.at < FRESH_MS ? asked.answer : await again();
  try {
    return await build(first);
  } catch (e) {
    // ── ONE BAD ROUTE IS NOT A COIN THAT CANNOT BE BOUGHT ──
    // Asked once more, unless what is missing is SOL in the wallet: another
    // route does not bring that. When a run failed the venue has moved on, and
    // is asked for as it stands now: most small coins trade in one place only
    // (16 of 24, 2026-12-29), and left out there would be no way at all. When
    // the route could not be read, its venues ARE left out, or the same step
    // comes back. If that is no better, the first refusal is the one told.
    if (!(e instanceof UnsafeRouteError)) throw e;
    const failed = e instanceof RouteWouldFailError;
    const venues = venuesOf(first);
    if (failed ? e.why === "sol" : venues.length === 0) throw e;
    console.warn(`[jupiter] ${venues.join(" > ")} refused, asking once more: ${e.message}`);
    return again(failed ? [] : venues).then(build).catch(theFirst(e));
  }
}

/** Another try that was no better leaves the first reason standing. */
export const theFirst = (told: unknown) => (second: unknown): never => {
  throw second instanceof UnsafeRouteError || second instanceof RoutePreflightUnavailableError ? told : second;
};

/** What a coin's account took to open before the network began to lower it
 *  (2,039,280 lamports in November, 754,475 on 2026-12-29). */
const MOST_RENT = 2_039_280n;

/**
 * Everything around the swap itself, held against the little there is reason
 * for: open one of the user's own token accounts that the swap goes through,
 * wrap exactly the SOL being sold, and unwrap what is left. An Approve, a
 * transfer to anybody, a program nobody named: refused.
 *
 * `paidBy` pays the network for the user, the opening of accounts included. The
 * one that wraps SOL is closed again, into the user's wallet, and then what it
 * cost goes back.
 */
export function checkSurroundings(
  instructions: TransactionInstruction[],
  swap: TransactionInstruction,
  intent: TradeIntent,
  paidBy?: PublicKey
): void {
  const owner = new PublicKey(intent.sender);
  const wrapped = getAssociatedTokenAddressSync(new PublicKey(WSOL_MINT), owner, true);
  const sellsSol = intent.sell.token === WSOL_MINT;
  const refuse = (why: string): never => {
    throw new UnsafeRouteError(`Jupiter's transaction ${why}`);
  };

  /** To give back at most: the wrapped account, when they paid for it. */
  let owed = 0n;
  for (const ix of instructions) {
    const at = (i: number) => ix.keys[i]?.pubkey;
    const op = ix.data[0];
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      const [payer, account, holder, mint, , program] = [0, 1, 2, 3, 4, 5].map(at);
      const known = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some((p) => program?.equals(p));
      if (
        op !== 1 ||
        ix.data.length !== 1 ||
        !known ||
        !payer?.equals(paidBy ?? owner) ||
        !holder?.equals(owner) ||
        !account?.equals(getAssociatedTokenAddressSync(mint, owner, true, program))
      ) {
        refuse("opens an account that is not the user's own");
      }
      // Each one costs the user its rent, and stays open.
      if (!swap.keys.some((k) => k.pubkey.equals(account!))) {
        refuse("opens an account the swap never uses");
      }
      if (paidBy && account!.equals(wrapped)) owed = MOST_RENT;
      continue;
    }
    if (ix.programId.equals(SystemProgram.programId)) {
      const lamports =
        ix.data.length === 12 && ix.data.readUInt32LE(0) === 2 && at(0)?.equals(owner)
          ? ix.data.readBigUInt64LE(4)
          : null;
      const wraps = sellsSol && at(1)?.equals(wrapped) && lamports === intent.sell.amountRaw;
      const givesBack = paidBy && at(1)?.equals(paidBy) && lamports !== null && lamports <= owed;
      if (!wraps && !givesBack) refuse("sends SOL somewhere the order does not");
      owed = 0n;
      continue;
    }
    if (ix.programId.equals(TOKEN_PROGRAM_ID) && ix.data.length === 1 && at(0)?.equals(wrapped)) {
      // SyncNative, after the wrap · CloseAccount, back into the wallet.
      if (op === 17) continue;
      if (op === 9 && at(1)?.equals(owner) && at(2)?.equals(owner)) continue;
    }
    refuse(`carries an instruction we do not sign (program ${ix.programId.toBase58()}, op ${op ?? "none"})`);
  }
}

/** An entry of a lookup table never moves, so a copy never becomes wrong. But the
 *  table grows: one that has fewer entries than are needed is read again. */
const TABLES = new Map<string, AddressLookupTableAccount>();
export async function readTables(
  connection: Connection,
  named: Array<{ address: string; needs: number }>
): Promise<AddressLookupTableAccount[]> {
  return Promise.all(
    named.map(async ({ address, needs }) => {
      const known = TABLES.get(address);
      if (known && known.state.addresses.length >= needs) return known;
      const { value } = await connection.getAddressLookupTable(new PublicKey(address));
      if (!value) throw new UnsafeRouteError(`lookup table ${address} is not on chain`);
      TABLES.set(address, value);
      return value;
    })
  );
}

/** The swap itself, read and held against the order. */
export function readSwap(
  swap: TransactionInstruction,
  intent: TradeIntent,
  coins: { sold: MintFacts; bought: MintFacts },
  minOut: bigint,
  /** Somebody else pays the network, and takes this much of what comes out. */
  paid?: { by: string; feeBps: number }
): JupiterRouteV2 {
  const { sold, bought } = coins;
  const owner = new PublicKey(intent.sender);
  try {
    const route = assertJupiterRouteV2(
      {
        programId: swap.programId.toBase58(),
        accounts: swap.keys.map((k) => ({ ...k, pubkey: k.pubkey.toBase58() })),
        data: swap.data,
      },
      {
        owner: intent.sender,
        source: accountFor(sold, owner).toBase58(),
        destination: accountFor(bought, new PublicKey(intent.recipient)).toBase58(),
        sourceMint: intent.sell.token,
        destinationMint: intent.buy.token,
        sourceTokenProgram: sold.program.toBase58(),
        destinationTokenProgram: bought.program.toBase58(),
        maxIn: intent.sell.amountRaw,
        minOut,
        maxSlippageBps: intent.slippageBps,
        destinationHasNoTransferFee: !bought.transferFee,
        ...(paid ? { platformFee: { bps: paid.feeBps, account: null }, paidBy: paid.by } : {}),
      }
    );
    if (route.inAmount !== intent.sell.amountRaw) {
      throw new Error(`Jupiter's bytes sell ${route.inAmount}, the order ${intent.sell.amountRaw}`);
    }
    return route;
  } catch (e) {
    throw new UnsafeRouteError(e instanceof Error ? e.message : String(e));
  }
}
