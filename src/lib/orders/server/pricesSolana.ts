// Spot orders: what a Sigma launch on Solana trades at right now, read from
// the chain. This file only FETCHES. Every decision (which venue, which gap,
// which time a reading is given) is a pure function in pricesDecide.ts, run
// branch by branch in pricesDecide.check.ts.
//
// ── WHAT IS READ ──
// For each mint, five accounts, and for each call the chain's clock, all in
// ONE getMultipleAccountsInfo:
//
//   the market        ["market", mint] on the launchpad: the curve's virtual
//                     reserves, and where the launch stands (open, sold out,
//                     graduated, moved to its pool)
//   its quote config  ["quote", mint]: holds data only on a market paired
//                     against another token
//   the pool          ["pool", mint] on the Sigma pool program: the reserves
//                     the pool keeps, once the market has moved there
//   the mint          for the token's own decimals
//   the pool's quote  ["pool_quote", mint]: holds data only on a paired pool
//   the clock         the chain's own time at the state these were read at
//
// One call means one moment: the node answers all of it from the same state,
// so a market that is moving to its pool cannot be read half before and half
// after. Never used: the price columns the boards read (a sweep refreshes
// them every few minutes), the last trade's price, and a graduated market's
// curve.
//
// ── HOW FRESH ──
// "confirmed" state, as every other reader of these accounts takes it: a
// block most of the stake has voted on. "processed" is a moment newer and
// can still be dropped, and a price from a block that never was is a guess.
// A reading's time is the chain's own time for the state it came from, which
// is one of the accounts in the same call (chainReadingTime says why). A node
// more than a minute behind is not believed at all.
//
// ── WHAT CAN GO WRONG, AND WHAT IT LEAVES ──
// A call that fails, or does not answer in time, leaves every mint in it
// "unreachable". With no dollar rate every priced mint is "no-rate"; the rate
// is asked of two sources (createRateCheck).
// Nothing here throws, and nothing falls back to an older figure.

import "server-only";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, SYSVAR_CLOCK_PUBKEY, type AccountInfo } from "@solana/web3.js";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { decodeDexPoolState, dexPoolStateKeys } from "@/lib/solana/dexPoolState";
import { isDexConfigured } from "@/lib/solana/dexPrograms";
import { decodeMarketAccount } from "@/lib/solana/marketDecode";
import { stockMarkKey, stockMarks } from "@/lib/stocks/stockPrices";
import {
  LAUNCH_TOKEN_DECIMALS,
  SIGMA_PROGRAM_ID,
  deriveSigmaMarket,
  deriveSigmaQuoteConfig,
  isSigmaConfigured,
} from "@/lib/solana/programs";
import { SOLANA_NETWORK } from "@/lib/solanaConfig";
import type { PricedAsset } from "../ports";
import { assetKey, type PriceRead } from "../types";
import {
  chainReadingTime,
  clockSeconds,
  createRateCheck,
  decideSolanaLaunch,
  errorKind,
  forEachLimited,
  inChunks,
  priceRead,
  settleWithin,
  solanaGapBeforeReading,
  type SolanaHere,
  type SolanaLaunchFacts,
  type VenueSpot,
} from "./pricesDecide";
import { solanaNode } from "./solanaNode";

const ACCOUNTS_PER_MINT = 5;
/** A node answers for at most 100 accounts in one call. Nineteen mints at
 *  five accounts each, and the clock, are 96. */
export const MINTS_PER_CALL = 19;
/** How many calls are out at once. A node asked for everything together
 *  refuses some of it, and a refusal here is a gap on a stop loss. */
const CALLS_AT_ONCE = 4;
/** How long one call is waited for. The client retries a rate-limited call
 *  by itself for much longer than a look can spare. */
const CALL_WAIT_MS = 8_000;
/** How long the whole read may take. The watcher looks every fifteen
 *  seconds; a read still going after this is of no use to that look. */
const READ_BUDGET_MS = 12_000;

export type Account = AccountInfo<Buffer> | null;

/** One mint to read: the key its answer goes under, and its five addresses. */
interface Wanted {
  key: string;
  mint: string;
  accounts: PublicKey[];
}

interface Judged {
  key: string;
  venue: VenueSpot;
  observedAt: number;
}

export function solanaHere(): SolanaHere {
  return {
    cluster: SOLANA_NETWORK,
    launchpadReady: isSigmaConfigured(),
    launchpadProgram: SIGMA_PROGRAM_ID.toBase58(),
    dexReady: isDexConfigured(),
    tokenDecimals: LAUNCH_TOKEN_DECIMALS,
  };
}

// Deriving the four program addresses of a mint is a search (a hash and a
// curve test per try), and the watcher asks for the same mints every fifteen
// seconds. An address never changes, so each mint's five are worked out once
// per process.
const ACCOUNTS_KEPT = 5_000;
const accountsOf = new Map<string, PublicKey[]>();

/** The five addresses of a mint, in read order, or null when the string is
 *  not a mint address at all. */
export function accountsFor(mint: string): PublicKey[] | null {
  const kept = accountsOf.get(mint);
  if (kept) return kept;
  let key: PublicKey;
  try {
    key = new PublicKey(mint);
  } catch {
    return null;
  }
  // The order's own spelling, or it is not the same address.
  if (key.toBase58() !== mint) return null;
  const [pool, mintAccount, poolQuote] = dexPoolStateKeys(key);
  const accounts = [deriveSigmaMarket(key)[0], deriveSigmaQuoteConfig(key)[0], pool, mintAccount, poolQuote];
  if (accountsOf.size >= ACCOUNTS_KEPT) accountsOf.clear();
  accountsOf.set(mint, accounts);
  return accounts;
}

/**
 * A mint's own decimals. The first 82 bytes of a mint are the same under
 * both token programs: an optional authority (36 bytes), the supply (8), the
 * decimals at byte 44 and "is initialised" at byte 45. Null for anything
 * that is not an initialised mint of one of the two.
 */
function mintDecimals(account: Account): number | null {
  if (!account) return null;
  if (!account.owner.equals(TOKEN_PROGRAM_ID) && !account.owner.equals(TOKEN_2022_PROGRAM_ID)) return null;
  if (account.data.length < 82 || account.data[45] !== 1) return null;
  return account.data[44];
}

/**
 * What those five say, whole: for the decision (decideSolanaLaunch), and for
 * whoever makes a trade of it. Throws where one of them cannot be read as what
 * it is.
 */
export function launchFacts(mint: string, five: readonly Account[], here: SolanaHere) {
  const [market, quoteConfig, pool, mintAccount, poolQuote] = five;
  return {
    mint,
    market: market ? { owner: market.owner.toBase58(), snapshot: decodeMarketAccount(market.data) } : null,
    quoteConfigHasData: !!quoteConfig && quoteConfig.data.length > 0,
    mintDecimals: mintDecimals(mintAccount),
    // decodeDexPoolState answers null unless the account is the pool
    // program's own. With no pool program set up here its address is a
    // stand-in, and nothing read at an address derived from it is a pool.
    pool: here.dexReady ? decodeDexPoolState(pool, mintAccount, poolQuote) : null,
  } satisfies SolanaLaunchFacts;
}

/** The gap for a read that did not happen. */
const notRead = (detail: string): Extract<VenueSpot, { ok: false }> => ({ ok: false, gap: "unreachable", detail });

/** One call: the clock and up to nineteen mints' accounts. Never throws. */
async function readTogether(group: Wanted[], here: SolanaHere, deadline: number): Promise<Judged[]> {
  const addresses: PublicKey[] = [SYSVAR_CLOCK_PUBKEY];
  for (const w of group) addresses.push(...w.accounts);

  // Taken BEFORE the call is sent: no reading is stamped later than this.
  const sentAt = Date.now();
  const all = (venue: VenueSpot): Judged[] => group.map((w) => ({ key: w.key, venue, observedAt: sentAt }));

  const got = await settleWithin(
    async () => (await solanaNode()).getMultipleAccountsInfo(addresses, "confirmed"),
    Math.min(CALL_WAIT_MS, deadline - sentAt)
  );
  if (!got.ok) {
    return all(notRead(got.why === "late" ? "the Solana node did not answer in time" : `the Solana node could not be read (${got.kind})`));
  }
  const accounts = got.value;
  if (!Array.isArray(accounts) || accounts.length !== addresses.length) {
    return all(notRead("the Solana node did not answer with the accounts asked for"));
  }

  const chainSeconds = clockSeconds(accounts[0]);
  const when = chainReadingTime(sentAt, chainSeconds);
  if (!when.ok) return all(when);
  const { observedAt } = when;
  const clocks = { wallSeconds: sentAt / 1000, chainSeconds };

  return group.map((w, i) => {
    const at = 1 + i * ACCOUNTS_PER_MINT;
    try {
      const facts = launchFacts(w.mint, accounts.slice(at, at + ACCOUNTS_PER_MINT), here);
      return { key: w.key, venue: decideSolanaLaunch(facts, here, clocks), observedAt };
    } catch (e) {
      return { key: w.key, venue: notRead(`the accounts did not read as a market (${errorKind(e)})`), observedAt };
    }
  });
}

const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/** What a SOL is worth in dollars: the app's oracle, held against the deepest
 *  dollar pool SOL trades in (the feed the stocks' prices come from) when it
 *  has moved, or when this process has nothing to compare it with. The one rate
 *  of every dollar here: a price, what a wallet holds, what a trade came to. */
export const solRate = createRateCheck({
  now: () => Date.now(),
  coin: "SOL",
  oracle: fetchSolUsd,
  pool: async () => (await stockMarks("solana", [WRAPPED_SOL])).get(stockMarkKey("solana", WRAPPED_SOL))?.priceUsd ?? null,
});

/**
 * One read per Solana launch asked for, keyed by assetKey. Never throws.
 */
export async function readSolanaLaunchPrices(assets: readonly PricedAsset[]): Promise<Map<string, PriceRead>> {
  const out = new Map<string, PriceRead>();
  const here = solanaHere();
  const wanted: Wanted[] = [];
  const asked = new Set<string>();

  for (const asset of assets) {
    const key = assetKey(asset);
    if (asked.has(key)) continue;
    asked.add(key);
    // Refused before anything is read: an order of another cluster, and a
    // deployment with no launchpad.
    const early = solanaGapBeforeReading(asset, here);
    if (early) {
      out.set(key, { ok: false, ...early });
      continue;
    }
    const accounts = accountsFor(asset.address);
    if (!accounts) {
      out.set(key, { ok: false, gap: "no-market" });
      continue;
    }
    wanted.push({ key, mint: asset.address, accounts });
  }
  if (wanted.length === 0) return out;

  const deadline = Date.now() + READ_BUDGET_MS;
  // Asked for alongside the chain, not after it: the rate is one cached
  // figure for every mint, and waiting for it last would only add its time
  // to the read's.
  const rate = solRate();
  const judged: Judged[] = [];
  await forEachLimited(inChunks(wanted, MINTS_PER_CALL), CALLS_AT_ONCE, async (group) => {
    try {
      judged.push(...(await readTogether(group, here, deadline)));
    } catch (e) {
      const at = Date.now();
      for (const w of group) {
        judged.push({ key: w.key, venue: notRead(`the Solana read failed (${errorKind(e)})`), observedAt: at });
      }
    }
  });

  const usd = await rate;
  for (const j of judged) out.set(j.key, priceRead(j.venue, usd, j.observedAt));
  return out;
}
