// LP positions of a set of wallets in graduated Sigma DEX pools.
//
// One valuation, two callers:
//   • GET /api/portfolio/lp — the viewer's own wallets (session-scoped). This
//     code was lifted out of that route and answers it exactly as before.
//   • GET /api/launchpad/[mint]/creator-holdings — the launch creator's wallet
//     (M1), which has already read the creator's token accounts under both
//     token programs and hands the balances in, so no wallet is read twice.
//
// WHOSE wallets are read is each caller's decision and never this module's:
// nothing here reads a session, a query string or a request.
//
// For each graduated launch the wallets hold LP in, the pool state is read
// on-chain and the position value + pool share derived. feesEarnedUsd / aprPct
// are NULL — per-position fee accrual isn't tracked yet (would need an
// LP-events indexer), and a row renders "—" rather than a confident
// "$0 fees · APR 0.0%"; value + share are real.
import "server-only";
import { PublicKey } from "@solana/web3.js";
import type { AccountInfo, ParsedAccountData } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getConnection } from "@/lib/solanaConfig";
import { prisma } from "@/lib/prisma";
import { fetchSolUsd } from "@/lib/launchpad/solUsdOracle";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import { decodePoolAccount } from "@/lib/solana/dexPoolDecode";
import { lpPositionValueUsd } from "@/lib/launchpad/lpValuation";
import type { LpPositionVM } from "@/lib/portfolio/types";

function tintFor(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${40 + ((h >>> 0) % 180)},${40 + ((h >>> 8) % 180)},${40 + ((h >>> 16) % 180)}`;
}

/** Raw token balances by mint, summed over every account added. */
export type TokenBalances = Map<string, bigint>;

/**
 * Adds token accounts to `into`: the `value` of a parsed
 * getParsedTokenAccountsByOwner answer, for either token program.
 *
 * WHICH PROGRAM HOLDS A POOL'S LP. sigma-dex creates the LP mint under the
 * pool's own token program: `token_program` is the token interface on both
 * InitPool and ModifyLiquidity (programs/sigma-dex/src/lib.rs), and the LP
 * account is opened under the same one. That is Token-2022 for the pool of a
 * Token-2022 launch mint, which every current launch is, and the classic
 * program for an older pool. So a wallet's LP balances are complete only when
 * the accounts of BOTH programs have been added. An LP mint belongs to one
 * program, so adding both never counts a balance twice.
 *
 * Balances are added as they are met, so an account that cannot be read (its
 * amount is not a number) throws with the accounts before it already counted.
 */
export function addTokenBalances(
  into: TokenBalances,
  accounts: readonly { account: AccountInfo<ParsedAccountData> }[]
): void {
  for (const acc of accounts) {
    const info = acc.account.data.parsed?.info;
    const mint = info?.mint;
    const raw = info?.tokenAmount?.amount;
    if (typeof mint === "string" && typeof raw === "string") {
      into.set(mint, (into.get(mint) ?? 0n) + BigInt(raw));
    }
  }
}

// ── A LAUNCH'S ADDRESSES ON THE DEX, DERIVED ONCE PER INSTANCE ──
// readLpPositions asks of EVERY graduated launch "do the wallets hold this
// pool's LP?", and it needs the launch's LP mint address to ask. Deriving a
// program address is slow and synchronous, and an address never changes: it is
// a pure function of the launch mint and DEX_PROGRAM_ID, which is fixed for
// the life of the process. So each address is derived once and kept here, and
// on a later read the scan is a Map hit per launch.
//
// ONLY addresses are kept, never a balance, a pool's state or a price: those
// are read every time, so keeping these changes no answer and no call.
//
// The LP mint is derived for every launch (the scan needs it). The pool and
// its quote marker are needed only to READ a pool, so they are derived when
// the wallets are first found to hold that pool's LP.
//
// Bounded: at most MAX_KEPT_POOL_ADDRESSES launches. Nothing kept is ever
// dropped to make room. The scan walks every launch on every read, so dropping
// the oldest entry of a full store would drop one the same scan is about to
// ask for, and nothing would stay kept. A launch past the bound is derived on
// each read.
type PoolAddresses = { lpMint: string; pool?: PublicKey; poolQuote?: PublicKey };
const MAX_KEPT_POOL_ADDRESSES = 20_000;
const poolAddressesByMint = new Map<string, PoolAddresses>();

/** A launch's kept addresses, with its LP mint derived on first sight. Throws
 *  for a mint that is not a key, which is never kept. */
function poolAddressesOf(mint: string): PoolAddresses {
  const kept = poolAddressesByMint.get(mint);
  if (kept) return kept;
  const [lpMint] = PublicKey.findProgramAddressSync(
    [Buffer.from("lp_mint"), new PublicKey(mint).toBuffer()],
    DEX_PROGRAM_ID
  );
  const addresses: PoolAddresses = { lpMint: lpMint.toBase58() };
  if (poolAddressesByMint.size < MAX_KEPT_POOL_ADDRESSES) poolAddressesByMint.set(mint, addresses);
  return addresses;
}

/** The two accounts a pool's read asks for: the pool, and its quote marker. */
function poolReadAddresses(mint: string, addresses: PoolAddresses): { pool: PublicKey; poolQuote: PublicKey } {
  if (!addresses.pool || !addresses.poolQuote) {
    const mintPk = new PublicKey(mint);
    [addresses.pool] = deriveDexPool(mintPk);
    // A pool's denomination is decided by the EXISTENCE of
    // ["pool_quote", token_mint] and by nothing else — not by the ticker, not
    // by a config table. Read with the pool, in ONE request rather than two
    // per pool.
    [addresses.poolQuote] = PublicKey.findProgramAddressSync(
      [Buffer.from("pool_quote"), mintPk.toBuffer()],
      DEX_PROGRAM_ID
    );
  }
  return { pool: addresses.pool, poolQuote: addresses.poolQuote };
}

/** Whose LP to state. */
export type LpWallets =
  /** Read each wallet's token accounts here, under the CLASSIC token program
   *  only: what the viewer's route has always read, kept as it is so that
   *  route answers as before. LP whose mint is a Token-2022 mint is not in
   *  this read (addTokenBalances says which pools those are). Reading the
   *  second program as well is one more chain call per wallet and changes
   *  that route's answers, so it is a change of its own. An unreadable wallet
   *  is skipped and its LP left out (see the note at that read). */
  | { owners: readonly string[] }
  /** Balances the caller has already read, under both token programs
   *  (addTokenBalances). `maxPools` bounds the pool reads: with LP in more
   *  pools than that, nothing is read and `tooManyPools` says so. */
  | { balances: ReadonlyMap<string, bigint>; maxPools?: number };

export interface LpPositionsRead {
  /** One position per pool, most valuable first, unvalued last. */
  lpPositions: LpPositionVM[];
  /** How many pools the wallets hold LP in. A pool whose read throws, whose
   *  account is missing or does not decode, or that reports no LP supply is
   *  counted here and is NOT in the list: the viewer's own route has always
   *  left those out without a word. A caller that must not present a partial
   *  list as a complete one compares this with the list's length. */
  heldPools: number;
  /** A SOL pool in the list carries `valueUsd: null` because the SOL price
   *  could not be read just now. A read that failed, where a quote pool's null
   *  is a figure withheld by rule. */
  solPriceMissing: boolean;
  /** The wallets hold LP in more pools than `maxPools`: no pool was read and
   *  the list is empty. */
  tooManyPools: boolean;
}

const nothing = (): LpPositionsRead => ({
  lpPositions: [],
  heldPools: 0,
  solPriceMissing: false,
  tooManyPools: false,
});

/** Is any balance above zero? */
function holdsAnything(balances: ReadonlyMap<string, bigint>): boolean {
  for (const raw of balances.values()) if (raw !== 0n) return true;
  return false;
}

export async function readLpPositions(wallets: LpWallets): Promise<LpPositionsRead> {
  // Balances handed in with none above zero: no LP anywhere, so nothing below
  // could list a position and nothing is read.
  if ("balances" in wallets && !holdsAnything(wallets.balances)) return nothing();

  // Solana-only by construction: every row goes straight into new PublicKey /
  // the sigma-dex PDAs below, so a Robinhood (0x) row could only ever hit the
  // per-pool catch. Said in the query instead of discovered by the throw.
  const launches = await prisma.tokenLaunch.findMany({
    where: { status: "GRADUATED", chain: "solana" },
    select: { mint: true, ticker: true },
  });
  if (launches.length === 0) return nothing();

  const conn = getConnection();
  // Oracle down = the dollar value is UNKNOWN, not zero. null propagates into
  // valueUsd below (USD-first law: "—", never a fabricated $0). The position
  // itself is still real and still listed — sharePct needs no oracle.
  const solUsd = await fetchSolUsd().catch(() => null);

  // ── ONE TOKEN-ACCOUNT READ PER WALLET, NOT ONE PER (WALLET × POOL) ──
  // This used to live inside the per-launch loop as
  // getParsedTokenAccountsByOwner(owner, { mint: lpMint }), so one cheap GET
  // cost owners × graduatedLaunches SERIAL RPC round-trips and grew linearly
  // with every graduation. Each wallet's SPL accounts are read once here and
  // the per-pool lookup below becomes a Map hit. This read is of the classic
  // token program only (LpWallets says what that leaves out); a caller that
  // hands balances in has read both programs.
  //
  // Failure direction: an unreadable wallet is skipped and its LP is left out —
  // exactly what the per-pool catch below does with the same failure. Turning
  // that into a 502 is a separate decision about the portfolio loader, not a
  // side effect of a performance fix.
  let lpByMint: ReadonlyMap<string, bigint>;
  if ("balances" in wallets) {
    lpByMint = wallets.balances;
  } else {
    const read: TokenBalances = new Map();
    for (const owner of wallets.owners) {
      try {
        const accounts = await conn.getParsedTokenAccountsByOwner(
          new PublicKey(owner),
          { programId: TOKEN_PROGRAM_ID }
        );
        addTokenBalances(read, accounts.value);
      } catch {
        // Unreadable wallet — skipped, same as the per-pool catch below.
      }
    }
    lpByMint = read;
  }

  // Which pools do the wallets hold LP in? Kept addresses and Map hits only
  // (a derivation the first time a launch is seen), in launch order: no chain
  // call is made until the count is known.
  const held: {
    launch: { mint: string; ticker: string };
    pool: PublicKey;
    poolQuote: PublicKey;
    walletLp: bigint;
  }[] = [];
  for (const l of launches) {
    try {
      const addresses = poolAddressesOf(l.mint);

      // Wallet's LP-token balance — a Map hit off the single per-wallet read
      // above. Still one position per pool, summed across the account's wallets:
      // two wallets in the same pool is one LP position, not two.
      const walletLp = lpByMint.get(addresses.lpMint) ?? 0n;
      if (walletLp === 0n) continue;

      held.push({ launch: l, ...poolReadAddresses(l.mint, addresses), walletLp });
    } catch {
      // skip this pool on any derivation error (a row whose mint is not a key)
    }
  }
  if ("balances" in wallets && wallets.maxPools != null && held.length > wallets.maxPools) {
    return { ...nothing(), heldPools: held.length, tooManyPools: true };
  }

  const lpPositions: LpPositionVM[] = [];
  let solPriceMissing = false;

  for (const { launch: l, pool, poolQuote, walletLp } of held) {
    try {
      // Pool reserves + total LP supply, and WHICH ASSET those reserves are in.
      //
      // ⚠️ `Pool.sol_reserves` IS NOT ALWAYS LAMPORTS, AND THE ROUTE THIS CAME
      //    FROM USED TO ASSUME IT WAS. It read
      //    `(Number(p.solReserves) / 1e9) * solUsd` on every pool. On a
      //    quote-denominated pool that field counts the PAIR ASSET's base units
      //    at that mint's decimals, so the figure was wrong twice — a 1e9
      //    divisor for a possibly-6-decimal mint, and SOL's price for an asset
      //    that might be USDC or a tokenised stock. A USDC pool holding 85,000
      //    USDC reported roughly $15,300 against a true ~$170,000.
      const [info, quoteInfo] = await conn.getMultipleAccountsInfo([pool, poolQuote]);
      if (!info) continue;
      const p = decodePoolAccount(info.data);
      if (!p || p.lpSupply === 0n) continue;
      // The program's own test (`!pool_quote.data_is_empty()`), as
      // src/lib/solana/dexPoolState.ts has it: a marker is an account that
      // holds data. An address that was only sent lamports has an account and
      // no data, and anyone can send lamports to an address, so the account
      // being there is not the test.
      const isQuotePool = quoteInfo != null && quoteInfo.data.length > 0;

      const share = Number(walletLp) / Number(p.lpSupply);
      const position: LpPositionVM = {
        poolId: l.mint,
        ticker: l.ticker,
        colorRgb: tintFor(l.mint),
        // Both legs ≈ equal value in an AMM, hence the doubling inside.
        // null when the oracle is down AND when the pool is quote-denominated:
        // the LP balance and pool share are on-chain facts we still publish, the
        // USD figure is not, and $0 would understate the portfolio headline while
        // reading like an answer. See lpValuation.ts for why a quote pool
        // withholds rather than converting.
        valueUsd: lpPositionValueUsd({
          walletLp,
          lpSupply: p.lpSupply,
          reserves: p.solReserves,
          assetUsd: solUsd ?? null,
          assetDecimals: 9,
          isQuotePool,
        }),
        sharePct: share * 100,
        feesEarnedUsd: null,
        aprPct: null,
      };
      lpPositions.push(position);
      if (position.valueUsd == null && !isQuotePool) solPriceMissing = true;
    } catch {
      // skip this pool on any read/decode error
    }
  }

  // Unvalued positions sort last. With the oracle down every value is null,
  // the comparator is a no-op, and rows keep DB order — no NaN ordering.
  lpPositions.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return { lpPositions, heldPools: held.length, solPriceMissing, tooManyPools: false };
}
