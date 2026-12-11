import { NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { Connection, VersionedTransaction } from "@solana/web3.js";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { LEDGER_WALLET_WHERE } from "@/lib/wallets/custody";
import { releaseWithdrawal } from "@/lib/execution/withdrawalSettlement";
import { mainnetRpcUrl } from "@/lib/solana/mainnetRpc";

// POST /api/withdrawals/[id]/submit — BROADCAST ONLY. Never signs.
//
// ══════════════════════════════════════════════════════════════════════════
//  THERE IS NO SIGNING KEY IN THIS FILE, AND THERE MUST NEVER BE ONE.
// ══════════════════════════════════════════════════════════════════════════
// Identical posture to /api/intents/[id]/submit, and identical reasoning: not
// signing removes the drain vector on our keys, but accepting a submission
// still MOVES THE LEDGER, so the bytes must be proven to be the ones we built.
//
// Four checks before anything is broadcast:
//   1. the withdrawal belongs to the caller
//   2. it is in a state where a submission is meaningful
//   3. it has not expired
//   4. the signed bytes carry the SAME message we built, signed by a wallet we
//      know belongs to this user
//
// Settlement does NOT happen here. A broadcast is not a confirmation — the
// transaction can still fail to land. The watcher confirms it on chain and
// only then moves USER_LOCKED → EXTERNAL_WORLD. Settling here would book the
// dollars as gone on the strength of a transaction that might never confirm.

const BodySchema = z.union([
  /** Solana: the user signed locally and we broadcast. */
  z.object({ signedTx: z.string().min(2).max(400_000) }),
  /**
   * EVM: Privy already broadcast and handed back only a hash.
   *
   * ⚠︎ THE PRE-BROADCAST BINDING DOES NOT EXIST ON THIS PATH. We never see the
   * signed bytes, so a client could report a hash belonging to any transaction
   * at all. Verification therefore moves AFTER the fact: the withdrawal watcher
   * re-fetches this hash and refuses to settle unless the landed transaction's
   * to/input/value are exactly what we built. Recording the hash here does NOT
   * move money — only the watcher's confirmation does.
   */
  z.object({ evmTxHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/) }),
]);

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) {
    throw new Error("MALFORMED_HEX");
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// Mainnet RPC comes from @/lib/solana/mainnetRpc — see the import.
//
// This file used to carry its own resolver that ended
// `?? SOLANA_RPC_URL ?? NEXT_PUBLIC_SOLANA_RPC_URL ?? <public mainnet>`.
// That trailing devnet pair is precisely what mainnetRpc.ts exists to forbid:
// .env pins SOLANA_RPC_URL to DEVNET for the app's own launchpad and DEX, so
// on any host where it is set, this money path silently resolved to the wrong
// cluster. Four copies of that resolver had drifted apart; this is one of them.


export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  }
  const { id } = await ctx.params;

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
  if (w.state !== "SIGNING") {
    return NextResponse.json(
      { error: "WRONG_STATE", state: w.state },
      { status: 409 }
    );
  }
  if (w.quoteExpiresAt.getTime() < Date.now()) {
    // Attempt the release — but it is GATED, and on this path it usually must
    // refuse. "The quote expired" is never on its own evidence that the
    // transfer is dead: the 90s TTL and a Solana blockhash (~60-90s) overlap by
    // design, and on EVM Privy has ALREADY broadcast before this route is ever
    // called. Releasing here unconditionally was a user-triggerable
    // double-spend — see releaseWithdrawal's docblock.
    //
    // Writing EXPIRED directly is still wrong for the original reason: it moves
    // the row out of SIGNING, the only state the sweeper selects, leaving the
    // funds committed with no code path able to return them. A refused release
    // leaves the row exactly where the sweeper will find it.
    const released = await releaseWithdrawal(w, ["SIGNING"], "EXPIRED", "QUOTE_EXPIRED");
    return NextResponse.json(
      {
        error: "QUOTE_EXPIRED",
        balanceReleased: released.ok,
        detail: released.ok
          ? "This withdrawal expired before it was submitted, so the amount was returned to your balance. Start a new one to try again."
          : "This withdrawal expired before it was submitted. The amount stays reserved until we can confirm the transfer did not go through — that usually takes about a minute.",
      },
      { status: 409 }
    );
  }

  // ── Branch on the WITHDRAWAL'S CHAIN, never on the request body's shape ──
  // Choosing the EVM path with `if ("evmTxHash" in parsed)` would let a caller
  // POST {evmTxHash:"0x00…"} against a Solana withdrawal and skip the message
  // binding, the signature check and the signer-ownership check entirely.
  const isSolana = w.caip2.startsWith("solana:");
  if (("evmTxHash" in parsed) === isSolana) {
    return NextResponse.json(
      { error: "SUBMIT_KIND_MISMATCH", caip2: w.caip2 },
      { status: 400 }
    );
  }

  if ("evmTxHash" in parsed) {
    // Nothing to broadcast — Privy already did. Record the hash and let the
    // watcher decide whether it is real, matching, and successful.
    const claimed = await prisma.withdrawal.updateMany({
      where: { id, state: "SIGNING" },
      data: { state: "SUBMITTED", txId: parsed.evmTxHash },
    });
    if (claimed.count === 0) {
      return NextResponse.json(
        { error: "RESOLVED_CONCURRENTLY", txId: parsed.evmTxHash },
        { status: 409 }
      );
    }
    return NextResponse.json({ txId: parsed.evmTxHash, state: "SUBMITTED" });
  }

  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(hexToBytes(parsed.signedTx));
  } catch {
    return NextResponse.json({ error: "UNPARSEABLE_TX" }, { status: 400 });
  }

  // (4a) Byte-identical message. `message.serialize()` excludes signatures, so
  // signing does not perturb it — the client can add a signature and cannot
  // change a single lamport, account or instruction without this diverging.
  const submittedHash = createHash("sha256")
    .update(Buffer.from(tx.message.serialize()))
    .digest("hex");
  if (!w.builtMessageHash || submittedHash !== w.builtMessageHash) {
    console.warn(
      `[withdrawals] ${id}: submitted message hash ${submittedHash.slice(0, 16)} ` +
        `does not match built ${String(w.builtMessageHash).slice(0, 16)} — refusing`
    );
    return NextResponse.json(
      { error: "TX_DOES_NOT_MATCH_WITHDRAWAL" },
      { status: 400 }
    );
  }

  // (4b) A real signature from the account the transaction itself designates.
  const required = tx.message.header.numRequiredSignatures;
  const signerKeys = tx.message.staticAccountKeys.slice(0, required);
  const signed = tx.signatures
    .slice(0, required)
    .every((sig) => sig.some((b) => b !== 0));
  if (!signed) {
    return NextResponse.json({ error: "TX_NOT_SIGNED" }, { status: 400 });
  }

  // (4c) The signer must be a wallet WE know belongs to this user. Without
  // this, a caller could submit a validly-signed transaction from someone
  // else's wallet and have it settle against their own ledger balance.
  // LEDGER_WALLET_WHERE: a ledger withdrawal is signed by a ledger wallet,
  // never one linked from outside (src/lib/wallets/custody.ts).
  const owned = await prisma.wallet.findFirst({
    where: {
      ...LEDGER_WALLET_WHERE,
      userId: user.id,
      caip2: w.caip2,
      address: { in: signerKeys.map((k) => k.toBase58()) },
    },
    select: { id: true },
  });
  if (!owned) {
    return NextResponse.json(
      { error: "SIGNER_NOT_A_LINKED_WALLET" },
      { status: 403 }
    );
  }

  const connection = new Connection(mainnetRpcUrl(), "confirmed");
  let signature: string;
  try {
    // skipPreflight false so an obviously-doomed transaction fails here with a
    // useful error rather than silently never landing.
    signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false,
      maxRetries: 3,
    });
  } catch (e) {
    // Log it: the detail goes back in the response body, but a 502 in the
    // browser console shows only the status, so the one string saying WHY the
    // chain refused would otherwise be visible nowhere on the server.
    console.error(`[withdrawals] ${id} broadcast rejected:`, e);
    // Release, but GATED — a rejection is not proof the transaction is dead.
    // A lagging node, a transient RPC error or a "Blockhash not found" all
    // leave bytes the user already holds and can re-broadcast to any public
    // RPC; releasing on that alone hands back money that then leaves. If the
    // gate refuses, the row stays SIGNING and the sweeper returns the lock once
    // the blockhash is provably dead, so nothing is stranded either way.
    const released = await releaseWithdrawal(w, ["SIGNING"], "FAILED", "BROADCAST_REJECTED");
    return NextResponse.json(
      {
        error: "BROADCAST_REJECTED",
        detail: String(e).slice(0, 300),
        balanceReleased: released.ok,
      },
      { status: 502 }
    );
  }

  // Guarded: the sweeper may have released this row during the seconds the
  // broadcast took. Overwriting EXPIRED with SUBMITTED would resurrect a
  // withdrawal whose lock had already been returned — a live on-chain transfer
  // backed by nothing.
  const claimed = await prisma.withdrawal.updateMany({
    where: { id, state: "SIGNING" },
    data: { state: "SUBMITTED", txId: signature },
  });
  if (claimed.count === 0) {
    console.error(
      `[withdrawals] ${id} was broadcast as ${signature} but the row is no ` +
        `longer SIGNING — it was resolved concurrently. The transfer IS live ` +
        `on chain with no lock held. Needs operator reconciliation.`
    );
    await prisma.withdrawal.updateMany({
      where: { id },
      data: { txId: signature, failureCode: "BROADCAST_AFTER_RESOLVE" },
    });
    return NextResponse.json(
      { error: "RESOLVED_CONCURRENTLY", txId: signature },
      { status: 409 }
    );
  }

  return NextResponse.json({ txId: signature, state: "SUBMITTED" });
}
