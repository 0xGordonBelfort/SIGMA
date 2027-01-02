// NOTE: deliberately NOT `import "server-only"` — shared with the plain Node
// sidecar in scripts/intent-watcher.ts, same as withdrawalSettlement.ts.

// What the chain says about a cash-out, written into the books.
//
// ── WHO CALLS ──
// The request of somebody who asks what became of theirs (POST
// /api/withdrawals/[id]), the request that has just handed one in, and any order or
// cash-out of theirs that looks at what is still open first (catchUpWithdrawals).
// And scripts/intent-watcher.ts, which walks all of them on a timer. None is the only
// writer: every step is guarded on the state it starts from and commits with the dollars
// it moves (withdrawalSettlement.ts), so whoever comes second changes nothing.
//
// ── THREE KINDS OF ROW ──
//   nothing reserved  built, and never handed in. Nothing of it can have left through
//                     us, so the clock closes it.
//   our own bytes     the signed transaction stands on the row. Its id is known, and the
//                     last block it can be in (Solana) or the turn it takes (EVM), so the
//                     chain's answer about it is exact.
//   somebody else's   Privy, or a page from before 2027, sends it and tells us an id, or
//                     never does. An id is only a claim. What counts is the transfer: this
//                     asset, out of a wallet of theirs, to this address, this amount,
//                     since this row was made.
//
// ── DOLLARS COME BACK ONLY ON PROOF ──
// "It isn't there" is as often a word about a node as about the chain. Each path below
// that gives dollars back says what proves it, and whatever can't be read leaves the row
// as it is for the next look.
//
// ── AND EACH OF THEM ENDS, WHENEVER SOMEBODY LOOKS ──
// Also months later, when no node has the receipt any more. Then the blocks themselves are
// gone through (evmPast.ts), which may take a few looks: how far they have come stands on
// the row, in its payload.

import type { Withdrawal } from "@prisma/client";
import type { Connection } from "@solana/web3.js";
import { parseEventLogs, type Hex, type Log } from "viem";
import { prisma } from "@/lib/prisma";
import { handOver, networkAt, NotSent, offersTooLittle, tooEarly } from "@/lib/privy/quietSend";
import { askLater } from "@/lib/solana/askLater";
import { chainForCaip2, type SigmaChain } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { Forgotten, hasForgotten, Look, NoMoreQuestions, receiptFrom, sawItWait, TRANSFER, type Notes, type Transfer } from "@/lib/execution/evmPast";
import { chainHead, findLandedByMessageHash, LandedScanUnavailable, type ChainHead, type LandedMatch } from "@/lib/execution/landedScan";
import { closeUnreserved, lockForWithdrawal, rawAmountOf, releaseWithdrawal, settleWithdrawal, withdrawalLockExists } from "@/lib/execution/withdrawalSettlement";

const rest = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const onSolana = (w: Pick<Withdrawal, "caip2">) => w.caip2.startsWith("solana:");
const low = (s: string | null | undefined) => (s ?? "").toLowerCase();

/** The questions of one look on an EVM network that nobody's purchase waits for. */
const MANY = 80;

/* ─────────────────────────── writing it down ───────────────────────────── */

/** It arrived. False: that transfer is booked on another cash-out of theirs. */
async function settle(w: Withdrawal, txId: string): Promise<boolean> {
  if (!(await withdrawalLockExists(w.id))) {
    // Built by this server and sent by an older one, around a release: nobody has taken its dollars.
    const taken = await lockForWithdrawal(w, { txId, unreserved: true });
    if (!taken.ok && taken.reason === "ALREADY_ON_ITS_WAY") return false;
    if (!taken.ok && taken.reason === "INSUFFICIENT_BALANCE") {
      console.error(`[withdrawals] ${w.id} arrived (${txId}), nothing is reserved for it, and their balance doesn't cover it. Needs an operator.`);
      return true;
    }
  }
  const res = await settleWithdrawal(w, ["SUBMITTED"], txId);
  if (res.ok) console.log(`[withdrawals] ${w.id} arrived (${txId}); $${(Number(w.amountMicroUsd) / 1e6).toFixed(6)} settled to EXTERNAL_WORLD`);
  return res.ok || res.reason !== "BOOKED_ON_ANOTHER";
}

/** It did not go out and never will: whoever calls this has the proof. `asSeen`: a proof
 *  that holds only while nobody has sent the bytes again, or has seen more than this look. */
async function giveBack(w: Withdrawal, code: string, asSeen?: string): Promise<void> {
  const unsigned = w.state === "SIGNING";
  const res = await releaseWithdrawal(w, [w.state], unsigned ? "EXPIRED" : "FAILED", code, undefined, { provenDead: true, asSeen });
  if (res.ok) console.log(`[withdrawals] ${w.id} ${code}; lock released`);
}

/** Both of them, whichever it came to. `asSeen`: as for giveBack. */
async function endIt(w: Withdrawal, went: Went, asSeen?: string): Promise<void> {
  if ("never" in went) return giveBack(w, went.never, asSeen);
  if (await settle(w, went.hash)) return;
  if (low(w.txId) === went.hash) console.error(`[withdrawals] ${w.id}: its own transfer ${went.hash} is booked on another cash-out. Needs an operator.`);
}

const walletsOf = async (w: Pick<Withdrawal, "userId" | "caip2">): Promise<string[]> =>
  (await prisma.wallet.findMany({ where: { userId: w.userId, caip2: w.caip2 }, select: { address: true } })).map((one) => one.address);

/* ────────────── EVM: how far the looks at it have come ─────────────────── */

/** What stands on an EVM row, as JSON: the call that was built, and once its signed bytes
 *  are in our hands, these too. */
export interface OwnBytes {
  to: string;
  data: string;
  value: string;
  chainId: number;
  raw: Hex;
  nonce: number;
  from: Hex;
  /** When they were handed in, and when they were last sent. That is written down before
   *  it is done, so nobody takes for dead what somebody is just sending. */
  at: number;
  sentAt: number;
  /** When a try last got through, or may have: it counts as one that did from before it is
   *  made until a node has read it and said no. None: nobody has ever had them but us. */
  outAt?: number;
  /** A node has taken them or shown them. */
  taken?: true;
  /** Since when every try has been turned away, and since when in words that say why. */
  refusedAt?: number;
  unwantedAt?: number;
  /** Since when every try has heard that the turn before theirs has not come yet. */
  earlyAt?: number;
  /** Since when the wallet's turn is past theirs. */
  overtakenAt?: number;
  /** How far the blocks have been gone through for it. */
  looked?: Notes;
  /** Where somebody else sends it: when we were told under what id. */
  toldAt?: number;
}

const written = (w: Pick<Withdrawal, "payload">) => JSON.parse(w.payload ?? "{}") as Partial<OwnBytes>;

export function ownBytes(w: Pick<Withdrawal, "caip2" | "payload">): OwnBytes | null {
  if (!w.payload || onSolana(w)) return null;
  try {
    const on = written(w);
    return typeof on.raw === "string" && typeof on.nonce === "number" ? (on as OwnBytes) : null;
  } catch {
    // Not written by us in this form: it has none.
    return null;
  }
}

/** Adds to what is written on the row, if it still says what we read. Null: somebody else
 *  was first, or it is over. */
async function note(w: Withdrawal, more: Partial<OwnBytes>): Promise<Withdrawal | null> {
  const payload = JSON.stringify({ ...written(w), ...more });
  if (payload === w.payload) return w;
  const wrote = await prisma.withdrawal.updateMany({ where: { id: w.id, state: w.state, payload: w.payload }, data: { payload } });
  return wrote.count > 0 ? { ...w, payload } : null;
}

/** The same for what must not get lost: where somebody else has written meanwhile, it is added to that. */
async function keepIn(id: string, more: (now: Partial<OwnBytes>) => Partial<OwnBytes>): Promise<void> {
  for (let tries = 0; tries < 5; tries++) {
    const row = await prisma.withdrawal.findUnique({ where: { id } });
    if (!row || (row.state !== "SUBMITTED" && row.state !== "SIGNING")) return;
    if (await note(row, more(written(row)))) return;
  }
}

/** A node has them. */
export const nowTaken = (id: string): Promise<void> =>
  keepIn(id, () => ({ taken: true, refusedAt: undefined })).catch((e) => {
    // Then it stands there as one that may have got through, which holds its dollars too.
    console.warn(`[withdrawals] ${id}: can't write down that a node has it:`, e);
  });

/** Nobody had the time to read them, so nothing of them is out. */
export const unread = (w: Withdrawal) => note(w, { outAt: undefined });

/** It won't arrive, and its dollars wait only for the proof. Another transaction had its turn a
 *  minute ago, and the node doesn't show this one, which it would in its first half hour. Or
 *  nobody takes it, and it isn't sent any more. */
export function isOvertaken(w: Pick<Withdrawal, "caip2" | "payload">): boolean {
  const own = ownBytes(w);
  if (!own) return false;
  const now = Date.now();
  if (own.overtakenAt !== undefined) return now - own.overtakenAt >= 60_000 && now - own.at < 2 * OLD_ENOUGH_MS;
  return nobodyTakes(own) && now - own.sentAt < 2 * OLD_ENOUGH_MS;
}

/** Its transfer is out, under this id. Or it isn't and never will be, which is proven. */
type Went = { hash: Hex } | { never: string };

/**
 * How old a transfer must be before "it isn't there" gives dollars back.
 *
 * Not a tuning knob. An EVM transaction has no last block, so what is absent from the
 * chain may still wait in a mempool, and the 90 s of a quote say nothing about that.
 */
export const OLD_ENOUGH_MS = 15 * 60_000;
/** Three clocks meet here: the row's is the database's, the blocks' is the chain's. */
const CLOCKS_MS = 120_000;
/** So long after it was built nobody sends one any more, and none still waits that no look has
 *  seen waiting: a page signs within two minutes of the slide (cashOutAttempt.ts), and whoever
 *  pays the network for it sends it at once. */
const SENT_WITHIN_MS = 24 * 60 * 60_000;
/** What a node has thrown away it is not asked for again until then. By that time there may
 *  be another node. */
const FORGOTTEN_MS = 60 * 60_000;

/** Goes on through the blocks from where the last look stopped, and writes down how far it
 *  has come. "waits": it can still arrive. Null: nobody can say yet. */
async function goOn(w: Withdrawal, look: (notes: Notes, keep: () => Promise<void>) => Promise<Went | "waits" | null>): Promise<Went | "waits" | null> {
  const notes: Notes = { ...written(w).looked };
  if (Date.now() - (notes.forgottenAt ?? 0) < FORGOTTEN_MS) return null;
  let row: Withdrawal | null = w;
  const keep = async () => {
    row = row && (await note(row, { looked: notes }));
    if (row || !notes.most) return;
    // Another look was first, and its way through the blocks stands. But it may not have seen
    // what this one saw waiting.
    const { most, waited, quiet } = notes;
    await keepIn(w.id, ({ looked }) => ({ looked: { ...(waited && !quiet ? sawItWait(looked) : looked), most: higher(most, looked?.most) } }));
  };
  let went: Went | "waits" | null = null;
  try {
    went = await look(notes, keep);
  } catch (e) {
    // A node that can't answer is no evidence of anything, and the next look goes on here.
    if (e instanceof Forgotten) notes.forgottenAt = Date.now();
    if (!(e instanceof NoMoreQuestions)) console.warn(`[withdrawals] ${w.id}: can't look through ${w.caip2}; holding`, e);
  }
  if (went === null || went === "waits") await keep();
  return went;
}

const higher = (a: Record<string, number>, b: Record<string, number> = {}): Record<string, number> =>
  Object.fromEntries([...new Set([...Object.keys(b), ...Object.keys(a)])].map((wallet) => [wallet, Math.max(a[wallet] ?? 0, b[wallet] ?? 0)]));

/* ─────────────────────────── EVM: our own bytes ────────────────────────── */

/** Before the same bytes go out again. */
export const AGAIN_MS = 10_000;
/** Turned away for so long by everybody asked, they don't go out any more: in words that say
 *  why, and in any others. */
const UNWANTED_MS = 60_000;
const REFUSED_MS = 3 * 60_000;

/** What a node has had may still wait somewhere, and a no of another one says little then. And where the turn before it
 *  has not come for so long, there is none: a node had counted one too many as it was signed. */
export function nobodyTakes({ taken, sentAt, refusedAt = Infinity, unwantedAt = Infinity, earlyAt = Infinity }: Pick<OwnBytes, "taken" | "sentAt" | "refusedAt" | "unwantedAt" | "earlyAt">): boolean {
  if (sentAt - earlyAt >= OLD_ENOUGH_MS) return true;
  if (taken) return sentAt - refusedAt >= OLD_ENOUGH_MS;
  return sentAt - unwantedAt >= UNWANTED_MS || sentAt - refusedAt >= REFUSED_MS;
}

async function followOwnBytes(w: Withdrawal, own: OwnBytes, chain: SigmaChain, look: Look): Promise<boolean> {
  const hash = w.txId as Hex;
  const past = look.on(chain);
  const { node } = past;
  let forgotten = false;
  // Asked of one node in one go, the turn first: one that counts it as used then knows what
  // used it.
  const [next, shown] = await Promise.all([
    node.getTransactionCount({ address: own.from, blockTag: "latest" }),
    receiptFrom(node, hash).catch((e: unknown) => {
      // BNB's has one and the same answer for "too long ago" and for "never heard of it".
      if (!hasForgotten(e)) throw e;
      forgotten = true;
      return null;
    }),
  ]);
  const receipt = shown ?? (forgotten && next > own.nonce ? await past.kept(hash) : null);
  if (receipt) {
    // One that fails has used its turn up, and moves nothing.
    await endIt(w, receipt.status === "0x1" ? { hash } : { never: "TX_REVERTED" });
    return false;
  }
  const now = Date.now();

  if (next > own.nonce) {
    // Another transaction had its turn, and then this one never lands. Or it was this very
    // one, and the node counts it before it shows it, or has thrown its receipt away. No
    // receipt says nothing of which it is. The blocks do.
    const overtakenAt = own.overtakenAt ?? now;
    const row = await note(w, { overtakenAt });
    if (row && now - own.at >= OLD_ENOUGH_MS) await whoHadItsTurn(row, { ...own, overtakenAt }, chain, look);
    return false;
  }

  if (nobodyTakes(own)) return waitOut(w, own, chain);

  // Its turn is still to come, so it can land, and a node may have dropped it or never got
  // it: the same bytes again, however often. They are one transaction.
  if (now - own.sentAt < AGAIN_MS) return true;
  const sending = await note(w, { sentAt: now, outAt: now, unwantedAt: undefined });
  if (!sending) return true;
  const refused = await handOver(own.raw, own, networkAt(evmRpcUrl(chain)), rest, [0], () => nowTaken(w.id)).then(
    () => null,
    (e: unknown) => {
      if (!(e instanceof NotSent)) throw e;
      return e;
    }
  );
  if (!refused || refused.unread) {
    // Where a node has just taken them, that is written down already, and this finds another row.
    const earlyAt = tooEarly(refused) ? (own.earlyAt ?? now) : undefined;
    await note(sending, { refusedAt: undefined, earlyAt, ...(refused ? { outAt: own.outAt } : {}) });
    return true;
  }
  if (refused.late) {
    // Not turned away: that node knows of a transaction that had its turn. As above.
    await note(sending, { overtakenAt: own.overtakenAt ?? now });
    return false;
  }
  if (own.taken && offersTooLittle(refused)) {
    // The network asks for more than it offers, for now. It can land as soon as that is over.
    await note(sending, { refusedAt: undefined });
    return true;
  }
  // Turned away by a node that read it (the wallet can't pay the network, say). That is one
  // machine's word, so it goes out a few times more.
  const refusedAt = own.refusedAt ?? now;
  const then = await note(sending, refused.unknown ? { refusedAt } : { refusedAt, outAt: own.outAt, unwantedAt: own.unwantedAt ?? now });
  const has = then && ownBytes(then);
  return has && nobodyTakes(has) ? waitOut(then, has, chain) : refused.unknown || own.taken === true;
}

/** They don't go out any more. A try that got through without our hearing of it can still land,
 *  so the dollars come back once no node has shown them for a quarter of an hour. Where every
 *  try was read and turned away, there is none. */
async function waitOut(w: Withdrawal, own: OwnBytes, chain: SigmaChain): Promise<boolean> {
  if (await networkAt(evmRpcUrl(chain)).has(w.txId as Hex)) {
    await nowTaken(w.id);
    return true;
  }
  if (Date.now() - (own.outAt ?? 0) >= OLD_ENOUGH_MS) await giveBack(w, "BROADCAST_REJECTED", w.payload ?? undefined);
  return false;
}

/**
 * The wallet's turn is past this one's, and no node has a receipt for it.
 *
 * Dollars come back once the transaction that did have the turn has been seen in its block.
 * Where the way to that block is long and the node can't show it, every transfer since the
 * bytes were handed in is read instead, up to a block by which the turn was over. This one
 * is among them, or it never lands. And where the node can't show those any more, another
 * one that keeps every receipt has none of it, in two looks some minutes apart.
 */
async function whoHadItsTurn(w: Withdrawal, own: OwnBytes & { overtakenAt: number }, chain: SigmaChain, look: Look): Promise<void> {
  const hash = w.txId as Hex;
  const since = own.at - CLOCKS_MS;
  const went = await goOn(w, async (notes) => {
    const past = look.on(chain);
    if (notes.end === undefined) {
      const { sure } = await past.blocks();
      const sent = await past.sentBy(own.from, sure.n);
      // A node that can't say it of a block has said it of the time that we asked.
      if (sent === null ? sure.ms < own.overtakenAt + CLOCKS_MS : sent <= own.nonce) return null;
      notes.end = sure.n;
    }
    // Once the transfers are being read, that is the way.
    const had = notes.next === undefined ? await past.hadTheTurn(own.from, own.nonce, since, notes) : null;
    if (had?.hash && had.hash !== hash) return { never: "TX_DROPPED" };
    if (!had && notes.between) return null;
    const of = { asset: w.asset as Hex, wallets: [own.from], to: w.destination as Hex };
    if (!had) notes.next ??= (await past.before(since, (await past.blocks()).latest)).n;
    // Where no transaction of theirs had it, something that they only signed has used it up, in
    // somebody else's transaction. The blocks beside that one are read too then.
    const its = had ? past.transfers(of, { next: had.block - 1 }, had.block + 1) : past.transfers(of, notes as Notes & { next: number }, notes.end);
    try {
      for await (const one of its) if (one.transactionHash === hash) return { hash };
    } catch (e) {
      if (had || !(await past.isNowhere({ hash, from: own.from, nonce: own.nonce }, notes.next as number))) throw e;
      notes.nowhere ??= Date.now();
      return Date.now() - notes.nowhere >= CLOCKS_MS ? { never: "TX_DROPPED" } : null;
    }
    if (!had?.hash) return { never: "TX_DROPPED" };
    // It is in that block itself.
    if (!notes.silent) noReceipt(w, had.block);
    notes.silent = true;
    return null;
  });
  if (went && went !== "waits") await endIt(w, went);
}

/** It is in that block, and neither its receipt nor its transfer is shown. Most likely it failed there, but that is for
 *  its receipt to say: a node that has lost that may have lost the transfer too. Each look asks for it first. */
const noReceipt = (w: Withdrawal, block: number) =>
  console.error(`[withdrawals] ${w.id}: ${w.txId} is in block ${block}, and no node shows what came of it. Needs an operator, if it stays open.`);

/* ────────────────────────── EVM: somebody else's ───────────────────────── */

/** This cash-out's transfer, going by what it moved and between whom. Logs exist only for
 *  what succeeded, and whoever paid for the transaction or wrapped it makes no difference. */
function isThisOne(log: { address: string; args: { from?: string; to?: string; value?: bigint } }, w: Withdrawal, wallets: string[]): boolean {
  return (
    low(log.address) === low(w.asset) &&
    low(log.args.to) === low(w.destination) &&
    log.args.value === rawAmountOf(w) &&
    wallets.some((own) => low(own) === low(log.args.from))
  );
}

/**
 * What became of a transfer that somebody else sent, or never did.
 *
 * It can be found at any time. That it never went out gives dollars back (as `never`), so
 * that takes all of this:
 *   1. the row is old enough for a transfer to have been mined or dropped, by our clock
 *      and by the chain's, and so is what we were told of it;
 *   2. nothing of theirs is waiting. Two looks say so, some minutes apart, because a machine
 *      may not have what the next one has. And what any look has seen waiting does wait,
 *      until its turn is over;
 *   3. every transfer has been read, from before the row was made up to a block after which
 *      none can be its own: their wallets have sent nothing since, or, where a node can't say
 *      that of a block, by two minutes before it nothing of theirs was waiting, and nothing
 *      has gone out since. Where the reading takes more than one look, the block stays the
 *      same one, unless something has left them in between. But where no block can be told by
 *      what they have sent, those of a day are enough (SENT_WITHIN_MS): somebody who opens the
 *      app for a moment now and then would never get to the newest;
 *   4. none of them is this one, or may be.
 */
async function whereItWent(w: Withdrawal, chain: SigmaChain, look: Look, never: string): Promise<Went | "waits" | null> {
  const made = w.createdAt.getTime();
  const begun = written(w).toldAt ?? made;
  const old = Date.now() - begun >= OLD_ENOUGH_MS;
  const wallets = (await walletsOf(w)) as Hex[];
  if (wallets.length === 0 || rawAmountOf(w) === null) {
    console.warn(`[withdrawals] ${w.id}: ${wallets.length === 0 ? `no wallet on ${w.caip2} for its owner` : "its call doesn't move its dollars"}, so no transfer can be told to be its own; holding`);
    return null;
  }

  return goOn(w, async (notes, keep) => {
    const past = look.on(chain);
    const isIts = async (one: Transfer): Promise<boolean> => {
      const hash = one.transactionHash;
      if (!isThisOne(one, w, wallets) || (await isAnothers(w, hash))) return false;
      // Two cash-outs of the same amount to the same address look alike on chain, and when it
      // happened is all that tells this one's transfer from an earlier one's. Blocks say it in
      // whole seconds.
      const ms = await past.timeOf(one.blockNumber);
      if (hash === low(w.txId) || ms + 1_000 > made) return true;
      // A little older than the row, it may be its own even so: these are two clocks. Nobody
      // can tell, so its dollars are held.
      if (ms > made - CLOCKS_MS && !notes.early?.includes(hash)) {
        notes.early = [...(notes.early ?? []), hash];
        console.error(`[withdrawals] ${w.id}: ${hash} moved the same just before it was made. Needs an operator, if it stays open.`);
      }
      return false;
    };
    /** Reads on as far as `end`. `counted`: the wallets, where their own count shows whatever leaves them. */
    const readTo = async (end: number, counted: Hex[], from = notes as Notes & { next: number }): Promise<Went | null> => {
      for await (const one of past.transfers({ asset: w.asset as Hex, wallets, to: w.destination as Hex }, from, end, counted)) if (await isIts(one)) return { hash: one.transactionHash };
      return null;
    };

    // What the last look left unread comes first. It is known where that ends, so nothing has to be asked for it.
    const left = notes.end === undefined ? null : await readTo(notes.end, notes.sent === undefined ? [] : wallets);
    if (left) return left;

    const { latest, sure } = await past.blocks();
    notes.next ??= (await past.before(made - CLOCKS_MS, latest)).n;
    let waits = true;
    /** None that is after `sure` can be its own. */
    let over = false;
    /** And their count says so: nothing at all has gone out after it. */
    let nothingSince = false;
    /** Nor before it. */
    let nothingEver = false;
    let counted: Hex[] = [];
    let sentByNow: string | undefined;
    if (old) {
      // The chain stands still, or this node does. What was sent since is in nothing it shows.
      if (latest.ms < Date.now() - CLOCKS_MS) return null;
      // One that carries code can be moved by others, whose transactions are not in its count.
      const code = await Promise.all(wallets.map((address) => past.node.getCode({ address })));
      if (code.every((has) => !has || has === "0x")) counted = wallets;
      const count = (blockTag: "latest" | "pending") => Promise.all(wallets.map((address) => past.node.getTransactionCount({ address, blockTag })));
      // By a block's number wherever the node can: a machine that hasn't got there then says so,
      // where it would answer "the latest" with an older count.
      const countAt = async (n: number): Promise<number[] | null> => {
        const all: (number | null)[] = [];
        for (const wallet of counted) all.push(await past.sentBy(wallet, n));
        return all.length > 0 && !all.includes(null) ? (all as number[]) : null;
      };
      const exact = await countAt(latest.n);
      // The mined ones first: one that is mined between the two can then only look as if it
      // still waits, which holds. And the machine that has seen more of them is right.
      const mined = exact ?? (await count("latest"));
      const now = (await count("pending")).map((n, i) => Math.max(n, mined[i]));
      const most = (notes.most = higher(Object.fromEntries(now.map((n, i) => [low(wallets[i]), n])), notes.most));
      const sent = wallets.map((address) => most[low(address)]);
      waits = sent.some((n, i) => n > mined[i]);
      // At once: another look may be about to give its dollars back, and not have seen it.
      if (waits) {
        Object.assign(notes, sawItWait(notes));
        await keep();
      }
      if (counted.length > 0) sentByNow = sent.join();
      nothingEver = counted.length > 0 && sent.every((n) => n === 0);
      const bySure = exact && (await countAt(sure.n));
      nothingSince = bySure !== null && bySure.join() === sentByNow;
      if (!waits) {
        const quiet = (notes.quiet ??= { first: Date.now(), since: Date.now(), sent: sent.join() });
        if (quiet.sent !== sent.join()) notes.quiet = { first: quiet.first, since: Date.now(), sent: sent.join() };
        // What has been seen waiting may have arrived until the first look that saw nothing wait.
        const byThen = Math.max(begun + SENT_WITHIN_MS, notes.waited ? quiet.first + CLOCKS_MS : 0);
        if ((counted.length === 0 || !past.counts) && !nothingEver && sure.ms >= byThen) Object.assign(notes, { end: (await past.after(byThen, latest)).n, sent: undefined, last: true });
        over = Date.now() - quiet.first >= CLOCKS_MS && (nothingSince || notes.last === true || sure.ms - notes.quiet.since >= CLOCKS_MS);
      }
    }

    // They have never sent anything. Or all has been read up to `end`, and nothing has left
    // them since.
    const read = nothingEver || (over && notes.end !== undefined && sentByNow !== undefined && sentByNow === notes.sent);
    if (!read) {
      if (over && !notes.last) Object.assign(notes, { end: sure.n, sent: sentByNow });
      const it = await readTo(notes.last ? (notes.end as number) : sure.n, counted);
      if (it) return it;
    }
    if (!old || (over && !nothingSince && !notes.last)) {
      // It may have arrived just now. That these blocks don't show it means nothing yet, so
      // they count as unread.
      const it = await readTo(latest.n, [], { next: Math.max(notes.next, sure.n + 1) });
      if (it) return it;
    }
    for (const hash of notes.early ?? []) if (!(await isAnothers(w, hash))) return waits ? "waits" : null;
    return over ? { never } : waits ? "waits" : null;
  });
}

/**
 * Is that transfer another cash-out's?
 *
 * One that is settled on it has it. One that is only on its way has told us an id that
 * nobody checked, so it counts only where the transfer could be its own: the same wish
 * of the same person. Whatever else claims it is no reason to call this one unsent.
 */
async function isAnothers(w: Withdrawal, hash: string): Promise<boolean> {
  const { userId, caip2, asset, destination, amountMicroUsd } = w;
  const other = await prisma.withdrawal.findFirst({
    where: {
      id: { not: w.id },
      txId: { equals: hash, mode: "insensitive" },
      OR: [{ state: "CONFIRMED" }, { state: "SUBMITTED", userId, caip2, asset, destination, amountMicroUsd }],
    },
    select: { id: true },
  });
  return other !== null;
}

async function confirmReported(w: Withdrawal, chain: SigmaChain, look: Look): Promise<boolean> {
  const hash = w.txId as Hex;
  const past = look.on(chain);
  const { node } = past;
  // Not mined, not known here, or not said: either way the transfer itself is looked for.
  const [receipt, shown] = await Promise.all([
    receiptFrom(node, hash).catch((e: unknown) => (hasForgotten(e) ? past.kept(hash) : null)),
    node.request({ method: "eth_getTransactionByHash", params: [hash] }).catch(() => null),
  ]);
  if (receipt?.status === "0x1") {
    const wallets = await walletsOf(w);
    const moved = parseEventLogs({ abi: [TRANSFER], logs: receipt.logs as unknown as Log[] });
    if (moved.some((log) => isThisOne(log, w, wallets)) && (await settle(w, hash))) return false;
  }
  if (!receipt) {
    if (shown && !shown.blockNumber) {
      // It waits for its block, and can get into one until something else has had its turn.
      // The next machine may know nothing of it, so that is written down.
      const waiting = { from: shown.from, nonce: Number(shown.nonce) };
      await keepIn(w.id, ({ looked }) => ({ looked: { ...sawItWait(looked), waiting } }));
      return true;
    }
    // Not for so long that it can't simply be on its way.
    if (Date.now() - w.createdAt.getTime() < OLD_ENOUGH_MS) return true;
    const its = written(w).looked?.waiting;
    if (its && (await node.getTransactionCount({ address: its.from, blockTag: "latest" })) <= its.nonce) return true;
  }
  // The id we were told is not the answer: there is no such transaction, or it failed, or it
  // is another one. It says nothing about the transfer, which may be out under its own id.
  const went = await whereItWent(w, chain, look, receipt?.status === "0x0" ? "TX_REVERTED" : "TX_DROPPED");
  if (went && went !== "waits" && "never" in went && !receipt && shown?.blockNumber) {
    if (written(w).looked?.silent) return false;
    noReceipt(w, Number(shown.blockNumber));
    await keepIn(w.id, ({ looked }) => ({ looked: { ...looked, silent: true } }));
    return false;
  }
  if (went && went !== "waits") await endIt(w, went, w.payload ?? undefined);
  return went === "waits";
}

/* ─────────────────────────────── Solana ────────────────────────────────── */

/** The transaction that carries the message we built, whatever its id. Null: there is
 *  none. Undefined: can't tell. */
async function landedAs(w: Withdrawal, connection: Connection, head: ChainHead): Promise<LandedMatch | null | undefined> {
  if (!w.builtMessageHash) return null;
  try {
    return await findLandedByMessageHash(connection, await walletsOf(w), w, head);
  } catch (e) {
    if (!(e instanceof LandedScanUnavailable)) throw e;
    console.warn(`[withdrawals] ${w.id}: can't scan for a landed transfer; holding`, e);
    return undefined;
  }
}

async function confirmSolana(w: Withdrawal, connection: Connection): Promise<void> {
  const txId = w.txId as string;
  const { value } = await connection.getSignatureStatuses([txId], { searchTransactionHistory: true });
  const seen = value[0];
  // In a block that is still being voted on is not an answer yet, and not "never" either.
  if (seen && seen.confirmationStatus !== "confirmed" && seen.confirmationStatus !== "finalized") return;
  if (!seen && w.lastValidBlockHeight === null) return;
  const told = seen ? { landed: true as const, err: seen.err } : await askLater(connection, txId, Number(w.lastValidBlockHeight));
  if (!told) return;
  let landed: LandedMatch | null | undefined = told.landed ? { signature: txId, failed: told.err !== null } : null;
  if (!landed) {
    // Never, under this id. The same message can carry another signature, and with it
    // another id.
    landed = await landedAs(w, connection, await chainHead(connection));
    if (landed === undefined) return;
  }
  if (!landed) return giveBack(w, "TX_DROPPED");
  // It is there and failed: it moved nothing, and its signature is used up.
  if (landed.failed) return giveBack(w, "TX_REVERTED");
  // Two that were built on one blockhash are one transaction. Where it is booked on the
  // other one, nothing of this one went out, and nothing can any more.
  if (!(await settle(w, landed.signature))) await giveBack(w, "SENT_AS_ANOTHER");
}

async function sweepSolana(w: Withdrawal, connection: Connection, head: ChainHead): Promise<void> {
  // The clock does not say when a transaction is dead. A blockhash outlives the quote's
  // 90 s, and what is signed can land for as long as it lives.
  if (w.lastValidBlockHeight !== null && head.height <= w.lastValidBlockHeight) return;
  // That is about from now on. It may have landed inside the window that has just closed.
  const landed = await landedAs(w, connection, head);
  if (landed === undefined) return;
  if (landed && !landed.failed) {
    const taken = await lockForWithdrawal(w, { txId: landed.signature, outAlready: true });
    if (taken.ok || taken.reason !== "ALREADY_ON_ITS_WAY") return;
    // The one transaction is their other cash-out's: see confirmSolana.
  }
  await giveBack(w, "ABANDONED_BEFORE_SIGNING");
}

/* ───────────────────────────── one at a time ───────────────────────────── */

function evmChainOf(w: Withdrawal): SigmaChain | null {
  const chain = chainForCaip2(w.caip2);
  if (!chain) console.error(`[withdrawals] ${w.id}: unsupported chain ${w.caip2}`);
  return chain;
}

/** One that waits for its signature. True, here and below: on an EVM network, and going by
 *  this look it can still arrive. */
export async function sweepWithdrawal(w: Withdrawal, connection: Connection, head?: ChainHead, look = new Look(MANY)): Promise<boolean> {
  const over = w.quoteExpiresAt.getTime() <= Date.now();
  if (over && (await closeUnreserved(w.id, "EXPIRED", "ABANDONED_BEFORE_SIGNING"))) return false;
  if (onSolana(w)) {
    if (over) await sweepSolana(w, connection, head ?? (await chainHead(connection)));
    return false;
  }
  // Where it holds dollars somebody else may have sent it, without a word to us.
  if (!over && !(await withdrawalLockExists(w.id))) return false;
  const chain = evmChainOf(w);
  if (!chain) return false;
  const went = await whereItWent(w, chain, look, "ABANDONED_BEFORE_SIGNING");
  if (went && went !== "waits") {
    if ("hash" in went) await lockForWithdrawal(w, { txId: went.hash, outAlready: true });
    else await giveBack(w, went.never, w.payload ?? undefined);
  }
  return went === "waits";
}

/** One that is on its way. */
export async function confirmWithdrawal(w: Withdrawal, connection: Connection, look = new Look(MANY)): Promise<boolean> {
  if (!w.txId) {
    // Both are written in one statement, so nothing of ours leaves a row like this.
    console.error(`[withdrawals] ${w.id} is SUBMITTED with no txId — needs an operator`);
    return false;
  }
  if (onSolana(w)) {
    await confirmSolana(w, connection);
    return false;
  }
  const chain = evmChainOf(w);
  if (!chain) return false;
  const own = ownBytes(w);
  return own ? followOwnBytes(w, own, chain, look) : confirmReported(w, chain, look);
}

/** One of them, whichever way it needs to go. */
export async function bringWithdrawalUpToDate(w: Withdrawal, connection: Connection, look = new Look(MANY)): Promise<boolean> {
  let row: Withdrawal | null = w;
  let canArrive = false;
  if (row.state === "SIGNING") {
    canArrive = await sweepWithdrawal(row, connection, undefined, look);
    row = await prisma.withdrawal.findUnique({ where: { id: w.id } });
  }
  return row?.state === "SUBMITTED" ? confirmWithdrawal(row, connection, look) : canArrive;
}

/** Written down before they are looked at: one whose look never ends would be the first for good. */
export const lookingAt = (rows: readonly Withdrawal[]) => prisma.withdrawal.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { updatedAt: new Date() } });

/** Everything of one person's that is still open, with so many questions to an EVM network
 *  for all of it. Returns how many have ended. Never throws. */
export async function catchUpWithdrawals(userId: string, connection: Connection, questions = MANY): Promise<number> {
  try {
    const rows = await prisma.withdrawal.findMany({
      where: { userId, OR: [{ state: "SUBMITTED" }, { state: "SIGNING", quoteExpiresAt: { lt: new Date() } }] },
      // The one that was looked at longest ago comes first. Some can't end for now, and would hide
      // the others for good.
      orderBy: { updatedAt: "asc" },
      take: 20,
    });
    const look = new Look(questions);
    for (const [i, row] of rows.entries()) {
      // The first of the next look, then. Were it begun now and got nowhere, it would count as looked
      // at, and with the same ones before it each time it would never get anywhere.
      if (look.over) break;
      // One on Solana costs none of them.
      if (look.done && !onSolana(row)) continue;
      try {
        await lookingAt([row]);
        await look.share(rows.length - i, () => bringWithdrawalUpToDate(row, connection, look));
      } catch (e) {
        console.error(`[withdrawals] ${row.id} could not be brought up to date:`, e);
      }
    }
    if (rows.length === 0) return 0;
    return await prisma.withdrawal.count({ where: { id: { in: rows.map((row) => row.id) }, state: { in: ["CONFIRMED", "FAILED", "EXPIRED"] } } });
  } catch (e) {
    console.warn(`[withdrawals] could not bring ${userId}'s cash-outs up to date:`, e);
    return 0;
  }
}

/** One that has just been handed in, looked after until it is over, for as long as a
 *  request may run on behind its answer. The page it came from may be closed by now. */
export async function seeThrough(id: string, connection: Connection, ms = 40_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await rest(5_000);
    try {
      const row = await prisma.withdrawal.findUnique({ where: { id } });
      if (row?.state !== "SUBMITTED") return;
      await confirmWithdrawal(row, connection);
    } catch (e) {
      console.warn(`[withdrawals] ${id}: looked at again in a moment:`, e);
    }
  }
}
