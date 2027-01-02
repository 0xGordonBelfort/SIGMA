import { after, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import nacl from "tweetnacl";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import { keccak256, parseTransaction, recoverTransactionAddress, serializeTransaction, type Hex, type TransactionSerialized } from "viem";
import type { Withdrawal } from "@prisma/client";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canonicalAddress, chainForCaip2 } from "@/lib/wallets/chains";
import { evmRpcUrl } from "@/lib/wallets/evmRpc";
import { handOver, networkAt, NotSent, wentStale, within } from "@/lib/privy/quietSend";
import { refusedByNode, signatureOf } from "@/lib/solana/landSigned";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";
import { nowTaken, unread, type OwnBytes } from "@/lib/execution/advanceWithdrawal";
import { answerFor, broughtUpToDate, seeOwnThrough } from "@/lib/execution/ownCashOuts";
import { closeUnreserved, lockForWithdrawal, rawAmountOf, releaseWithdrawal, type HandedIn } from "@/lib/execution/withdrawalSettlement";

// POST /api/withdrawals/[id]/submit — BROADCAST ONLY. Never signs.
//
// ══════════════════════════════════════════════════════════════════════════
//  THERE IS NO SIGNING KEY IN THIS FILE, AND THERE MUST NEVER BE ONE.
// ══════════════════════════════════════════════════════════════════════════
// Identical posture to /api/intents/[id]/submit, and identical reasoning: not
// signing removes the drain vector on our keys, but accepting a submission
// still MOVES THE LEDGER, so the bytes must be proven to be the ones we built.
//
// ── THE ORDER IS THE WHOLE POINT ──
//   1. whose it is, and whether these bytes are the ones we built, signed by a wallet
//      of theirs
//   2. the bytes, their id and the dollars for them are written down, in ONE database
//      transaction (lockForWithdrawal), which refuses a second one of the same
//   3. only then they are sent
//
// So whatever breaks off, and wherever: before 2 nothing is held and nothing is out, and
// after it the row says exactly what may be out. The same bytes handed in again are the
// same transaction, and get the answer that got lost.
//
// Settlement does NOT happen here. A broadcast is not a confirmation — the transaction can
// still fail to land. What the chain says about it is read by whoever asks next
// (advanceWithdrawal.ts), which is also what runs on behind this answer.

/** The answer takes a second or two. What runs on behind it may take longer. */
export const maxDuration = 60;

/** From the slide to the row, at the most: a page has one built within two minutes, or not at
 *  all. */
const SLID_BEFORE_MS = 3 * 60_000;

const BodySchema = z.intersection(
  /** How long ago it was slid, by the page's own clock. */
  z.object({ sinceMs: z.number().min(0).default(0) }),
  z.union([
    /** Solana: the user signed locally and we broadcast. */
    z.object({ signedTx: z.string().min(2).max(400_000) }),
    /** EVM, the same. */
    z.object({ signedEvmTx: z.string().regex(/^0x[a-fA-F0-9]+$/).max(20_000) }),
    /**
     * EVM, where Privy or an older page has already broadcast it and has only the id.
     *
     * ⚠︎ THE PRE-BROADCAST BINDING DOES NOT EXIST ON THIS PATH. We never see the signed
     * bytes, so the id could be any transaction's. It is written down and believed in
     * nothing: what settles the row is the transfer itself, as the chain shows it.
     */
    z.object({ evmTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/) }),
  ])
);

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) {
    throw new Error("MALFORMED_HEX");
  }
  return new Uint8Array(Buffer.from(h, "hex"));
}

// Mainnet RPC comes from @/lib/solana/mainnetRpc, never from SOLANA_RPC_URL: .env pins
// that one to DEVNET for the app's own launchpad and DEX.

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const came = Date.now();

  let parsed: z.infer<typeof BodySchema>;
  try {
    parsed = BodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const w = await prisma.withdrawal.findUnique({ where: { id } });
  // Same answer for "does not exist" and "not yours" — never confirm the
  // existence of another user's withdrawal.
  if (!w || w.userId !== user.id) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  // ── Branch on the WITHDRAWAL'S CHAIN, never on the request body's shape ──
  // The two are checked differently, and only the row knows which it is.
  if (("signedTx" in parsed) !== w.caip2.startsWith("solana:")) {
    return NextResponse.json(
      { error: "SUBMIT_KIND_MISMATCH", caip2: w.caip2 },
      { status: 400 }
    );
  }

  // The bytes come before the row's state, so that the same ones again get their answer.
  const handed =
    "signedTx" in parsed
      ? await solanaBytes(w, parsed.signedTx)
      : "signedEvmTx" in parsed
        ? await evmBytes(w, parsed.signedEvmTx as Hex)
        : { txId: parsed.evmTxHash, outAlready: true, payload: toldNow(w, came) };
  if (handed instanceof NextResponse) return handed;

  if (w.state !== "SIGNING") return again(w, handed);

  // Nothing that was sent already is too late to be told.
  if (!handed.outAlready && w.quoteExpiresAt.getTime() < Date.now()) {
    if (await closeUnreserved(id, "EXPIRED", "QUOTE_EXPIRED")) {
      return closed("QUOTE_EXPIRED", { ...w, state: "EXPIRED" });
    }
    // Handed in by another request just now. Or its dollars were reserved when it was
    // built, by a page from before 2027, and then they stay so until the chain shows that
    // nothing of it went out. So that is looked at.
    let now = await rowNow(w);
    if (now.state === "SIGNING") now = await broughtUpToDate(now);
    return now.state === "SIGNING" ? closed("QUOTE_EXPIRED", now) : again(now, handed);
  }

  // What has arrived from another device since it was slid is this one. That was before it was
  // built, and not long before: a phone whose clock was set right in between says years.
  const made = w.createdAt.getTime();
  const since = new Date(Math.min(made, Math.max(came - parsed.sinceMs, made - SLID_BEFORE_MS)));
  const taken = await lockForWithdrawal(w, { ...handed, since });
  if (!taken.ok) {
    if (taken.reason === "INSUFFICIENT_BALANCE") {
      await closeUnreserved(id, "FAILED", "INSUFFICIENT_BALANCE_AT_LOCK");
      return closed("INSUFFICIENT_BALANCE", await rowNow(w), 402);
    }
    if (taken.reason === "ALREADY_ON_ITS_WAY") {
      await closeUnreserved(id, "FAILED", "ALREADY_ON_ITS_WAY");
      // One that had arrived before this was slid is another wish. It is in the way because
      // a node gave its blockhash out twice, and then the two are one transaction. Built
      // again, this is one of its own.
      if (taken.as.terminalAt && taken.as.terminalAt <= since) return closed("QUOTE_EXPIRED", await rowNow(w));
      return NextResponse.json(answerFor(taken.as));
    }
    // Handed in twice at once, or the clock was first.
    return again(await rowNow(w), handed);
  }

  // ── FROM HERE ON IT MAY BE OUT, AND THE ROW SAYS SO ──
  const onItsWay = { ...w, state: "SUBMITTED" as const, txId: handed.txId, payload: handed.payload ?? w.payload };
  const refused =
    "signedTx" in parsed
      ? await sendSolana(onItsWay)
      : "signedEvmTx" in parsed
        ? await sendEvm(onItsWay)
        : null;
  if (refused) return refused;
  after(() => seeOwnThrough(id));
  return NextResponse.json(answerFor(onItsWay));
}

const rowNow = async (w: Withdrawal) => (await prisma.withdrawal.findUnique({ where: { id: w.id } })) ?? w;

/** Not this one, and nothing of it went out. `sent` is null where that can't be said yet. */
function closed(error: string, w: Withdrawal, status = 409) {
  return NextResponse.json({ error, ...answerFor(w) }, { status });
}

/** What was handed in before, or is over. */
async function again(w: Withdrawal, handed: HandedIn): Promise<NextResponse> {
  if (w.state === "SUBMITTED" && w.txId === handed.txId) {
    // The answer got lost. A look at the chain first: for one that landed a while ago a
    // node finds only that its blockhash is too old. On EVM the look sends the bytes again
    // itself, when it is time to.
    const now = await broughtUpToDate(w);
    if (now.state === "SUBMITTED" && w.caip2.startsWith("solana:")) await sendSolana(now);
    return answered(now);
  }
  if (handed.outAlready && answerFor(w).sent !== null && w.txId?.toLowerCase() !== handed.txId.toLowerCase()) {
    // A page that slept says only now what was sent for it. The books have closed it without
    // that one, and whether its dollars have to be put right is for an operator to find out.
    console.error(`[withdrawals] ${w.id} is ${w.state}, and ${handed.txId} was sent for it. Needs an operator.`);
    await prisma.withdrawal.updateMany({ where: { id: w.id, txId: null }, data: { txId: handed.txId, failureCode: "BROADCAST_AFTER_RESOLVE" } });
  }
  return answered(w);
}

const answered = (w: Withdrawal) =>
  answerFor(w).sent === false ? closed("WRONG_STATE", w) : NextResponse.json(answerFor(w));

/* ───────────────────────── are these the bytes ─────────────────────────── */

async function isOwnWallet(w: Withdrawal, addresses: string[]): Promise<boolean> {
  // Without this, a caller could submit a validly-signed transaction from someone else's
  // wallet and have it settle against their own ledger balance.
  const owned = await prisma.wallet.findFirst({
    where: { userId: w.userId, caip2: w.caip2, address: { in: addresses } },
    select: { id: true },
  });
  return owned !== null;
}

async function solanaBytes(w: Withdrawal, signedTx: string): Promise<HandedIn | NextResponse> {
  let raw: Uint8Array;
  let tx: VersionedTransaction;
  try {
    raw = hexToBytes(signedTx);
    tx = VersionedTransaction.deserialize(raw);
    // The very bytes that were read are what is written down and sent.
    raw = tx.serialize();
  } catch {
    return NextResponse.json({ error: "UNPARSEABLE_TX" }, { status: 400 });
  }

  // Byte-identical message. `message.serialize()` excludes signatures, so signing does not
  // perturb it — the client can add a signature and cannot change a single lamport,
  // account or instruction without this diverging.
  const message = tx.message.serialize();
  const submittedHash = createHash("sha256").update(Buffer.from(message)).digest("hex");
  if (!w.builtMessageHash || submittedHash !== w.builtMessageHash) {
    console.warn(
      `[withdrawals] ${w.id}: submitted message hash ${submittedHash.slice(0, 16)} ` +
        `does not match built ${String(w.builtMessageHash).slice(0, 16)} — refusing`
    );
    return NextResponse.json({ error: "TX_DOES_NOT_MATCH_WITHDRAWAL" }, { status: 400 });
  }

  // Real signatures, by the accounts the transaction itself designates. Dollars are
  // reserved for these bytes, and ones that no network takes would only hold them.
  const signerKeys = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
  const txId = signatureOf(raw);
  if (!txId || !signerKeys.every((key, i) => tx.signatures[i]?.length === 64 && nacl.sign.detached.verify(message, tx.signatures[i], key.toBytes()))) {
    return NextResponse.json({ error: "TX_NOT_SIGNED" }, { status: 400 });
  }
  if (!(await isOwnWallet(w, signerKeys.map((key) => key.toBase58())))) {
    return NextResponse.json({ error: "SIGNER_NOT_A_LINKED_WALLET" }, { status: 403 });
  }
  return { txId, payload: `0x${Buffer.from(raw).toString("hex")}` };
}

/** Its id has come, and its quarter of an hour begins. It may have been sent only now, by a page that
 *  slept, so what was looked for before says nothing about it, but for what was seen waiting. */
function toldNow(w: Withdrawal, toldAt: number): string {
  const built = JSON.parse(w.payload ?? "{}") as Partial<OwnBytes>;
  const { most, waited } = built.looked ?? {};
  return JSON.stringify({ ...built, toldAt, looked: most && { most, waited } });
}

async function evmBytes(w: Withdrawal, raw: Hex): Promise<HandedIn | NextResponse> {
  const built = JSON.parse(w.payload ?? "{}") as Partial<OwnBytes>;
  let tx: ReturnType<typeof parseTransaction>;
  let from: Hex;
  try {
    tx = parseTransaction(raw as TransactionSerialized);
    // One transaction can be read from bytes that are written in another way too. The network
    // knows it by the id of the one proper way, so no other is followed here.
    if (serializeTransaction(tx as Parameters<typeof serializeTransaction>[0]) !== raw.toLowerCase()) throw new Error("not as the network writes it");
    from = (await recoverTransactionAddress({ serializedTransaction: raw as TransactionSerialized })).toLowerCase() as Hex;
  } catch {
    return NextResponse.json({ error: "UNPARSEABLE_TX" }, { status: 400 });
  }
  if (
    tx.type !== "eip1559" ||
    !built.to ||
    rawAmountOf(w) === null ||
    tx.chainId !== built.chainId ||
    tx.to?.toLowerCase() !== built.to.toLowerCase() ||
    tx.data?.toLowerCase() !== built.data?.toLowerCase() ||
    (tx.value ?? 0n) !== BigInt(built.value ?? "0")
  ) {
    console.warn(`[withdrawals] ${w.id}: the signed transaction is not the call that was built — refusing`);
    return NextResponse.json({ error: "TX_DOES_NOT_MATCH_WITHDRAWAL" }, { status: 400 });
  }
  const chain = chainForCaip2(w.caip2);
  if (!chain || !(await isOwnWallet(w, [canonicalAddress(chain, from)]))) {
    return NextResponse.json({ error: "SIGNER_NOT_A_LINKED_WALLET" }, { status: 403 });
  }
  const now = Date.now();
  const own: OwnBytes = {
    to: built.to,
    data: built.data as string,
    value: built.value as string,
    chainId: built.chainId as number,
    raw,
    nonce: tx.nonce ?? 0,
    from,
    at: now,
    sentAt: now,
    outAt: now,
  };
  return { txId: keccak256(raw), payload: JSON.stringify(own) };
}

/* ─────────────────────────── out with them ─────────────────────────────── */

/** Null: it is on its way, or may be. Otherwise the refusal to send back. */
async function sendSolana(w: Withdrawal): Promise<NextResponse | null> {
  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  const raw = hexToBytes(w.payload as string);
  for (let attempt = 0; ; attempt++) {
    try {
      // skipPreflight false so an obviously-doomed transaction fails here with a useful
      // error rather than silently never landing.
      await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 });
      return null;
    } catch (e) {
      const said = (e as { transactionError?: { message?: unknown } } | null)?.transactionError?.message;
      // It is there already, or its answer got lost: both are followed.
      if (typeof said !== "string" || !refusedByNode(said)) return null;
      // One node that is a little behind says no to what the next one takes.
      if (attempt === 0) {
        await new Promise((done) => setTimeout(done, 500));
        continue;
      }
      console.error(`[withdrawals] ${w.id} broadcast rejected:`, e);
      // The dollars stay reserved. A refusal is not proof that the bytes are dead: they can
      // land for as long as their blockhash lives, which is about a minute, and whoever asks
      // after that finds it closed.
      return NextResponse.json({ ...answerFor(w), error: "BROADCAST_REJECTED", sent: false }, { status: 502 });
    }
  }
}

/** The same on EVM, where a clear no gives the dollars back at once: nobody but us has the
 *  bytes, and a closed row is never sent again. */
async function sendEvm(w: Withdrawal): Promise<NextResponse | null> {
  const own = JSON.parse(w.payload as string) as OwnBytes;
  const chain = chainForCaip2(w.caip2);
  if (!chain) return null;
  const network = networkAt(evmRpcUrl(chain));
  const late = () => new Error("late");
  for (let attempt = 0; ; attempt++) {
    try {
      await within(handOver(own.raw, own, network, undefined, [0, 700, 1_500], () => nowTaken(w.id)), 12_000, late);
      return null;
    } catch (e) {
      // Late, or every node too busy to read it, or a no in words that nobody here knows: it
      // goes out again with the next look.
      if (e instanceof NotSent && e.unread) await unread(w);
      if (!(e instanceof NotSent) || e.unread || e.unknown) return null;
      // One that says no may have passed it on. So it says no to this as well, or it is followed.
      const shown = await within(network.has(w.txId as Hex), 4_000, late).catch(() => null);
      if (shown) await nowTaken(w.id);
      if (shown !== false) return null;
      // One node that is a little behind says no to what the next one takes, and one that did
      // pass it on knows it when it comes again.
      if (attempt === 0 && !wentStale(e)) {
        await new Promise((done) => setTimeout(done, 1_500));
        continue;
      }
      console.error(`[withdrawals] ${w.id} broadcast rejected:`, e.message);
      const back = await releaseWithdrawal(w, ["SUBMITTED"], "FAILED", "BROADCAST_REJECTED", undefined, {
        provenDead: true,
        asSeen: w.payload as string,
      });
      // Somebody has sent it again since. Then it is followed like any other.
      if (!back.ok) return null;
      return NextResponse.json(
        {
          ...answerFor({ ...w, state: "FAILED" }),
          error: /insufficient funds/i.test(e.message) ? "CANT_PAY_NETWORK" : "BROADCAST_REJECTED",
          // Its turn was taken or the fee moved since it was signed. A new one goes through.
          again: wentStale(e),
        },
        { status: 502 }
      );
    }
  }
}
