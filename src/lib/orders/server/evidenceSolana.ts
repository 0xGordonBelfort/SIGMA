// Spot orders: proof of a fill on a Sigma launch on Solana. The reading; the
// judging is evidenceMatch.ts `judgeSolanaLaunchTx`.
//
// ── THE PROOF IS THE TRANSACTION, READ FROM THE CHAIN ──
// Always. A browser's report gives a signature to look at, the app's trade
// tapes give signatures to look at, and the chain's own list for the owner's
// token account gives signatures to look at; none of them is believed. Each
// signature is fetched from the app's own cluster and judged whole, and only
// that makes a fill.
//
// ── WITH NOTHING REPORTED (`discover`) ──
// A slide can end with no report (the tab closed after signing), or with a
// wrong one (the engine said "failed" for a trade that landed after its
// confirmation timed out). Then the server looks for the trade itself. It
// looks while the slide is in flight, and once more right before the order is
// slid again, which can be half an hour after that slide ended: so nothing
// here takes the slide's trade to be among the last things the owner did.
// Two lists name signatures to read:
//   1. The app's tapes: TokenTrade (the curve) and DexSwap (the pool), by
//      the owner's wallets, this token, this side. They are written by a
//      sidecar indexer (scripts/sigma-indexer.ts) within seconds WHEN IT IS
//      RUNNING, and a row's time is when it was written, not when the trade
//      happened: so a row only names a signature to read back and judge.
//   2. The chain, for the account each of the owner's wallets keeps THIS
//      TOKEN in. This needs no indexer, and it sees a trade as soon as the
//      chain does, which is what matters when the answer decides whether the
//      owner is offered a second slide.
// What they name for the time the slide went on is read back and gone through
// oldest first, and the answer is the first that proves and that the service
// takes for this order (evidenceMatch.ts `firstTaken`). Where there is more
// than one search may read, what the tapes name is read before the rest. "No
// such trade" is answered only when both lists were whole, the chain's was not
// a node's that is behind (`chainNow`), and all of it was read. Anything that
// could not be read makes the answer "nothing may be concluded", never "nothing
// there".
//
// ── WHY THE TOKEN'S ACCOUNT AND NOT THE WALLET ──
// A wallet's own list holds everything that so much as names it, its trades
// of every other token among them, and one search reads a limited number.
// Every trade Sigma's app makes names the trader's associated account for the
// token (useSigma.ts and useSigmaDex.ts derive no other, and the launchpad
// opens that one on a first buy), so that account's list holds every trade a
// slide can have made and little else. A sale made elsewhere from some other
// account of the owner's is not on it, and is not a slide's.
//
// ── WHAT ELSE IS ON THAT LIST ──
// Transactions the owner did not make are on it too (a transfer of the token
// to them, for one). None is ever taken for a trade of the owner's, and they
// are kept out of the way of one: the app's own tapes come first, and only
// the owner's trades are on those; what a list names from outside the slide's
// time is not read; what calls neither of Sigma's programs, or was signed by
// none of the owner's wallets, warns nobody and is read once, by whichever
// search meets it first; and one written in a newer form than the app writes
// is not one of ours.
//
// Nothing here throws and nothing here writes.

import "server-only";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey, SYSVAR_CLOCK_PUBKEY, type ConfirmedSignatureInfo } from "@solana/web3.js";
import { prisma } from "@/lib/prisma";
import { DEX_PROGRAM_ID, deriveDexPool } from "@/lib/solana/dexPrograms";
import { SIGMA_PROGRAM_ID } from "@/lib/solana/programs";
import { SOLANA_NETWORK } from "@/lib/solanaConfig";
import { FILL_EVIDENCE_SKEW_MS } from "../constants";
import { parseFillRef } from "../fill";
import type { EvidenceOrder, EvidenceResult } from "../ports";
import { inWhole } from "../units";
import {
  NOT_A_SIGMA_TRADE,
  NOT_RULED_OUT,
  NOT_SIGNED_BY_OWNER,
  SOURCE_UNREAD,
  firstTaken,
  isBehind,
  isSought,
  judgeSolanaLaunchTx,
  ownRecorded,
  quoteInUsd,
  type AcceptTrade,
  type SolanaLaunchJudgeArgs,
} from "./evidenceMatch";
import { RATE_FOR_A_PROOF_MS, clockSeconds, usdWithin } from "./pricesDecide";
import { solRate } from "./pricesSolana";
import { solanaNode } from "./solanaNode";
import { accountAddresses } from "./wallets";

const unavailable = (why: string): EvidenceResult => ({ state: "unavailable", why });
// The words are fixed on purpose: an error's own text can carry a node's
// address with a key in it, and these sentences are kept in an order's history.
const CHAIN_UNREAD: EvidenceResult = { ...SOURCE_UNREAD, why: "the Solana chain could not be read" };
const DATABASE_UNREAD: EvidenceResult = { ...SOURCE_UNREAD, why: "the database could not be read" };

/** SOL is counted in lamports: nine decimals. */
const SOL_DECIMALS = 9;

/** Rows read from each tape for one slide. An owner's trades of one token on
 *  one side since one slide are a handful. */
const TAPE_ROWS = 20;
/** The owner's wallets whose token accounts are listed. An account has one or
 *  two wallets; past this many the list counts as not all there. */
const MAX_WALLETS = 10;
/** Signatures listed per token account in one request, newest first: the most
 *  the chain gives, for the price of any other number ... */
const SIGNATURES_PER_PAGE = 1_000;
/** ... and the pages asked for before a list counts as not all there. Almost
 *  always one: the next is asked for only when a whole page is from after the
 *  slide. */
const MAX_PAGES = 3;
/** Transactions fetched and judged in one search, and how many at the same
 *  time. Past the first the search says it could not finish rather than going
 *  on: it runs inside a request and inside the watcher's minute. */
const MAX_READS = 30;
const READS_AT_ONCE = 5;
/** How many slots short of the node that gave the time a list may be: about
 *  ten seconds. The nodes behind one address are a slot or two apart, and a
 *  list refused over that would only be asked for again. (These seconds are
 *  spare: a transaction on this chain dies well before the rules stop waiting
 *  for it to land.) */
const SLOTS_APART = 25;

/**
 * What has been read and need not be read again, so that a search that ran out
 * of reads goes on where it stopped the next time:
 *   - a signature that calls neither of Sigma's programs. That holds for every
 *     order and for good (evidenceMatch.ts `NOT_A_SIGMA_TRADE`);
 *   - a signature together with the wallets that were not among its signers
 *     (`unsignedBy`). Who signed it never changes; the wallets on an account's
 *     record can, and then it is read again.
 * Per process, and bounded.
 */
const notOurs = new Set<string>();
const NOT_OURS_KEPT = 5_000;
function keepAsNotOurs(what: string) {
  if (notOurs.size >= NOT_OURS_KEPT) notOurs.delete(notOurs.values().next().value as string);
  notOurs.add(what);
}
const unsignedBy = (wallets: readonly string[], signature: string) => [signature, ...[...wallets].sort()].join(" ");

/**
 * The newest form of transaction the app itself writes: version 0, or the one
 * before versions. The chain is asked for no newer one and answers with an
 * error of its own for it, a signature it was asked for by name included. A
 * trade the app made is never that, so where only a public LIST named the
 * signature it is not one of ours. scripts/verify-orders.ts holds the app to
 * it.
 */
const NEWEST_VERSION = 0;
const isNewerThanOurs = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === -32015;

/** What a question needs beyond the transaction itself, read once. */
interface Ready {
  mint: PublicKey;
  /** What the judge is told of the owner and of Sigma's programs here. */
  told: Pick<SolanaLaunchJudgeArgs, "owners" | "launchpadProgram" | "dexProgram" | "dexPool">;
}

async function prepare(order: EvidenceOrder): Promise<{ ok: true; ready: Ready } | { ok: false; answer: EvidenceResult }> {
  // An order is proved on the cluster it was placed on. One database serves
  // more than one, and the same signature means nothing on another.
  if (order.cluster !== SOLANA_NETWORK) {
    return { ok: false, answer: unavailable("the order was placed on another Solana network") };
  }
  // An unset program id is the System Program's address, which every
  // transaction calls. Without the launchpad's real id nothing can be judged.
  if (SIGMA_PROGRAM_ID.equals(PublicKey.default)) {
    return { ok: false, answer: unavailable("the launchpad program is not set here") };
  }
  const dexSet = !DEX_PROGRAM_ID.equals(PublicKey.default);
  let mint: PublicKey;
  let dexPool: string | null = null;
  try {
    mint = new PublicKey(order.address);
    // The pool's address is made from the token's own, so the pool a swap
    // must name is known without reading anything.
    if (dexSet) dexPool = deriveDexPool(mint)[0].toBase58();
  } catch {
    return { ok: false, answer: unavailable("the token's address could not be read") };
  }

  let owners: string[];
  try {
    owners = (await accountAddresses(order.userId)).solana;
  } catch {
    return { ok: false, answer: DATABASE_UNREAD };
  }
  // No wallet on record is not "someone else's trade": a wallet made a moment
  // ago may not have been written down yet. Nothing is concluded.
  if (owners.length === 0) {
    return { ok: false, answer: unavailable("no Solana wallet is on this account's record yet") };
  }
  return {
    ok: true,
    ready: {
      mint,
      told: {
        owners,
        launchpadProgram: SIGMA_PROGRAM_ID.toBase58(),
        dexProgram: dexSet ? DEX_PROGRAM_ID.toBase58() : "",
        dexPool,
      },
    },
  };
}

/** Fetch one transaction and judge it. The one path every signature takes,
 *  whoever named it. */
async function readAndJudge(
  order: EvidenceOrder,
  signature: string,
  ready: Ready,
  /** Named by the chain's public list and by nobody else. */
  onlyListed = false
): Promise<EvidenceResult> {
  // What a SOL is worth, for the trade's dollars. Asked for BESIDE the
  // transaction and not after it, and for four seconds at most, so that a slow
  // answer cannot push a proof past the time its question has. With no rate the
  // dollars stay empty and the proof is as good as it was.
  const solUsd = usdWithin(solRate, RATE_FOR_A_PROOF_MS);
  let tx;
  try {
    tx = await (await solanaNode()).getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: NEWEST_VERSION,
    });
  } catch (e) {
    return onlyListed && isNewerThanOurs(e) ? NOT_A_SIGMA_TRADE : CHAIN_UNREAD;
  }
  const asked: SolanaLaunchJudgeArgs = { tx, order, ...ready.told, ref: `sig:${signature}` };
  const r = judgeSolanaLaunchTx(asked);
  if (r.state !== "confirmed" || !r.size) return r;
  const { lamports } = ownRecorded(asked);
  const usd = quoteInUsd(lamports, SOL_DECIMALS, await solUsd);
  return { ...r, size: { ...r.size, usd, coins: lamports === null ? null : inWhole(lamports, SOL_DECIMALS) } };
}

/**
 * Where the chain is, by its own clock: the slot a list must have got to, and
 * whether the node that says so is behind (evidenceMatch.ts `isBehind`). A list
 * says neither of itself, and another node may give it. So it is asked for with
 * that slot, and a node that has not got there refuses. A clock that could not
 * be read is one that is behind. Never throws.
 */
async function chainNow(): Promise<{ leastSlot?: number; behind: boolean }> {
  const askedAt = Date.now();
  try {
    const { context, value } = await (await solanaNode()).getAccountInfoAndContext(SYSVAR_CLOCK_PUBKEY, "confirmed");
    return { leastSlot: Math.max(0, context.slot - SLOTS_APART), behind: isBehind(askedAt, clockSeconds(value)) };
  } catch {
    return { behind: true };
  }
}

/** Is the reported trade this order's fill? */
export async function checkSolanaLaunch(order: EvidenceOrder, ref: string): Promise<EvidenceResult> {
  const named = parseFillRef(ref);
  // Not a Solana signature at all: no transaction it could name can be this
  // order's fill.
  if (!named || named.kind !== "sig") return { state: "rejected", why: "that is not a Solana trade's name" };
  const p = await prepare(order);
  if (!p.ok) return p.answer;
  const r = await readAndJudge(order, named.value, p.ready);
  // A node that has not got to it yet says the same of a trade that is there.
  return r.state === "not-found" && (await chainNow()).behind ? CHAIN_UNREAD : r;
}

/** A signature to read back, and a time to go through it by: when its trade
 *  was made as far as the list that named it knows. Milliseconds. */
interface Listed {
  signature: string;
  at: number;
}

/** What the app's own tapes name for this slide. */
async function tapedTrades(order: EvidenceOrder, owners: readonly string[], since: number): Promise<Listed[]> {
  const buying = order.side === "buy";
  const where = { mint: order.address, traderAddress: { in: [...owners] }, createdAt: { gte: new Date(since) } };
  const [curve, pool] = await Promise.all([
    prisma.tokenTrade.findMany({
      where: { ...where, side: buying ? "BUY" : "SELL" },
      select: { txHash: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: TAPE_ROWS,
    }),
    prisma.dexSwap.findMany({
      where: { ...where, solToToken: buying },
      select: { txSig: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: TAPE_ROWS,
    }),
  ]);
  return [
    ...curve.map((r) => ({ signature: r.txHash, at: r.createdAt.getTime() })),
    ...pool.map((r) => ({ signature: r.txSig, at: r.createdAt.getTime() })),
  ];
}

/** What the chain lists for one account back to `since`, newest first.
 *  `whole`: it reached that far, or the account's beginning. `failed`: it did
 *  not, because the node did not answer, or had not got to `minContextSlot`.
 *  Never throws. */
async function signaturesSince(
  account: PublicKey,
  since: number,
  minContextSlot: number | undefined
): Promise<{ all: ConfirmedSignatureInfo[]; whole: boolean; failed?: true }> {
  const all: ConfirmedSignatureInfo[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const before = all.length > 0 ? all[all.length - 1].signature : undefined;
    let got;
    try {
      got = await (await solanaNode()).getSignaturesForAddress(account, { limit: SIGNATURES_PER_PAGE, before, minContextSlot }, "confirmed");
    } catch {
      // What was listed before it is still worth going through.
      return { all, whole: false, failed: true };
    }
    all.push(...got);
    if (got.length < SIGNATURES_PER_PAGE) return { all, whole: true };
    // One with no time yet cannot say how far back the page reaches.
    const oldest = got[got.length - 1];
    if (oldest.blockTime != null && oldest.blockTime * 1000 < since) return { all, whole: true };
  }
  return { all, whole: false };
}

/**
 * What the chain itself lists, for the time the slide went on, for the
 * accounts these wallets keep the token in. `partial`: it may not be all there
 * is. `failed`: because the node did not answer for one of them. `behind`: it
 * is not from the present. Never throws.
 */
async function listedTrades(
  mint: PublicKey,
  wallets: readonly string[],
  since: number,
  until: number
): Promise<{ trades: Listed[]; partial: boolean; failed: boolean; behind: boolean }> {
  const { leastSlot, behind } = await chainNow();
  const trades: Listed[] = [];
  let partial = wallets.length > MAX_WALLETS;
  let failed = false;
  const accounts: PublicKey[] = [];
  for (const wallet of wallets.slice(0, MAX_WALLETS)) {
    let owner: PublicKey;
    try {
      owner = new PublicKey(wallet);
    } catch {
      // Not a key at all: it cannot have traded anything.
      continue;
    }
    // The address depends on which of the two token programs made the mint,
    // and launches exist under both. The one that is not this mint's has no
    // history, so asking for both costs a request and can be wrong about
    // nothing.
    for (const program of [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID]) {
      accounts.push(getAssociatedTokenAddressSync(mint, owner, true, program));
    }
  }
  await Promise.all(
    accounts.map(async (account) => {
      const listed = await signaturesSince(account, since, leastSlot);
      if (!listed.whole) partial = true;
      if (listed.failed) failed = true;
      for (const s of listed.all) {
        // A transaction that failed on chain traded nothing.
        if (s.err !== null) continue;
        // One with no time yet is the newest there is, and cannot be ruled out
        // by its time.
        const at = s.blockTime == null ? null : s.blockTime * 1000;
        if (at !== null && (at < since || at > until)) continue;
        trades.push({ signature: s.signature, at: at ?? Number.MAX_SAFE_INTEGER });
      }
    })
  );
  return { trades, partial, failed, behind };
}

/**
 * Of these signatures, the ones that do not already FILL another order, in
 * the order they came. One trade proves one order.
 *
 * Asked of `fillRef` alone, which nothing but a fill writes. What a browser
 * SAID of its slide is kept in a column of its own and is not looked at here,
 * on purpose: a report is a claim, and holds nothing until it is proved.
 */
async function notFilledElsewhere(order: EvidenceOrder, signatures: readonly string[]): Promise<string[]> {
  if (signatures.length === 0) return [];
  const filled = await prisma.spotOrder.findMany({
    where: { id: { not: order.id }, fillRef: { in: signatures.map((s) => `sig:${s}`) } },
    select: { fillRef: true },
  });
  const taken = new Set(filled.map((f) => f.fillRef));
  return signatures.filter((s) => !taken.has(`sig:${s}`));
}

/** With nothing reported: is there a trade that is this slide's? `stopAt`:
 *  no read is begun after this moment (evidence.ts says why). */
export async function discoverSolanaLaunch(
  order: EvidenceOrder,
  accept?: AcceptTrade,
  stopAt = Number.POSITIVE_INFINITY
): Promise<EvidenceResult> {
  // With no time for the slide there is no "since" to search from.
  if (!Number.isFinite(order.fillStartedAt)) return unavailable("the slide's own time is not known");
  const p = await prepare(order);
  if (!p.ok) return p.answer;
  const { ready } = p;
  const since = order.fillStartedAt - FILL_EVIDENCE_SKEW_MS;
  const until = order.notAfter ?? Number.POSITIVE_INFINITY;

  const [taped, listed] = await Promise.all([
    tapedTrades(order, ready.told.owners, since).catch(() => null),
    listedTrades(ready.mint, ready.told.owners, since, until),
  ]);
  if (taped === null) return DATABASE_UNREAD;

  // One entry per signature. The chain's own time for a trade is written over
  // the tape's, which is only when its row was (so it is never what rules a
  // trade out: a tape that fell behind writes its rows late).
  const when = new Map([...taped, ...listed.trades].map((t) => [t.signature, t.at]));
  const onTape = new Set(taped.map((t) => t.signature));
  const { owners } = ready.told;
  const readBefore = (signature: string) =>
    notOurs.has(signature) || (!onTape.has(signature) && notOurs.has(unsignedBy(owners, signature)));
  const oldestFirst = (a: string, b: string) => (when.get(a) as number) - (when.get(b) as number);
  let named: string[];
  try {
    named = await notFilledElsewhere(
      order,
      [...when.keys()].filter((signature) => parseFillRef(`sig:${signature}`) !== null && isSought(order, [`sig:${signature}`]) && !readBefore(signature))
    );
  } catch {
    return DATABASE_UNREAD;
  }
  // As many as one search may read, what the tapes name before the rest: those
  // are the owner's own trades, whatever else is on the list.
  const read = named
    .sort((a, b) => Number(onTape.has(b)) - Number(onTape.has(a)) || oldestFirst(a, b))
    .slice(0, MAX_READS);

  return firstTaken({
    candidates: read.sort(oldestFirst),
    judge: async (signature) => {
      const onlyListed = !onTape.has(signature);
      const r = await readAndJudge(order, signature, ready, onlyListed);
      if (r === NOT_A_SIGMA_TRADE) keepAsNotOurs(signature);
      if (onlyListed && r.state === "rejected" && r.why === NOT_SIGNED_BY_OWNER) {
        keepAsNotOurs(unsignedBy(owners, signature));
        return { ...r, traded: false };
      }
      // Something lists it and the chain could not show it: that is a trade
      // not ruled out, not a trade that is not there.
      return r.state === "not-found" ? NOT_RULED_OUT : r;
    },
    accept,
    limit: MAX_READS,
    atOnce: READS_AT_ONCE,
    outOfTime: () => Date.now() >= stopAt,
    partial: listed.partial || named.length > MAX_READS,
    failed: listed.failed,
    behind: listed.behind,
  });
}
