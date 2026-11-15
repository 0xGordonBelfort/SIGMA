// USDC super-chat confirmation. The client signs and submits the transfer
// with the connected Phantom/MetaMask wallet, then POSTs the resulting tx
// signature here. We verify on-chain that the signature actually credited
// each expected recipient with its share of the split before marking the
// SuperChat row PAID and broadcasting it.
//
// A separate cron/webhook can re-validate the on-chain transfer and flip the
// row to FAILED / REFUNDED if confirmation never lands.
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { payoutWallet } from "@/lib/referralCore";
import { broadcastSuperChat } from "@/lib/super-chats";
import { verifyUsdcTransfers } from "@/lib/solana";
import {
  usdcSignatureAlreadyUsed,
  claimUsdcSignature,
  releaseUsdcSignature,
} from "@/lib/usdcReplay";

const ConfirmSchema = z.object({
  txHash: z.string().min(20).max(200),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; scid: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id: streamId, scid } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let txHash: string;
  try {
    ({ txHash } = ConfirmSchema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const sc = await prisma.superChat.findUnique({ where: { id: scid } });
  if (!sc || sc.streamId !== streamId) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (sc.senderId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (sc.method !== "USDC") {
    return NextResponse.json({ error: "WRONG_METHOD" }, { status: 400 });
  }
  // A settled row is final. Re-confirming a PAID row with the SAME signature
  // is an idempotent retry (the client retries on lag); anything else — a
  // different signature on a PAID row, or any non-PENDING row — is refused,
  // so a recorded txHash can never be swapped and the tip never re-broadcast.
  if (sc.status !== "PENDING") {
    if (sc.status === "PAID" && sc.txHash === txHash) {
      const row = await prisma.superChat.findUnique({
        where: { id: sc.id },
        include: {
          sender: { select: { id: true, username: true, avatarUrl: true } },
        },
      });
      return NextResponse.json({ superChat: row });
    }
    return NextResponse.json({ error: "ALREADY_SETTLED" }, { status: 409 });
  }

  // One on-chain payment funds at most one super chat…
  const reused = await prisma.superChat.findFirst({
    where: { txHash, status: "PAID", NOT: { id: sc.id } },
    select: { id: true },
  });
  if (reused) {
    return NextResponse.json({ error: "TX_ALREADY_USED" }, { status: 409 });
  }
  // …and at most one thing ANYWHERE: a signature the badge/org/creator
  // checkouts already redeemed can't double as a super chat (all these
  // surfaces can credit the same treasury — see usdcReplay.ts).
  if (await usdcSignatureAlreadyUsed(txHash)) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  const stream = await prisma.stream.findUnique({
    where: { id: streamId },
    include: {
      creator: {
        select: { id: true, embeddedWalletAddress: true, walletAddress: true },
      },
    },
  });
  if (!stream) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  // Re-derive the recipients the POST route handed the client. CHARITY tips
  // record platformAmountCents = 0 and route 100% to the charity wallet;
  // HOST tips split creator/platform (75/25 web, mobile split on iOS/Android).
  // Creator leg: embedded Sigma Wallet first, legacy external fallback
  // (payoutWallet, the house rule), treasury ONLY when the creator has no
  // wallet at all — MUST stay in lockstep with the create route.
  // Prefer the destination RECORDED at creation (sc.creatorWallet): that is
  // the address the viewer was actually given, so a creator who links or
  // changes a wallet mid-flight can no longer turn a valid payment into
  // PAYMENT_NOT_VERIFIED. Rows created before that column existed fall back
  // to re-deriving, which is the previous behavior verbatim.
  const creatorWallet =
    sc.creatorWallet ||
    stream.superChatReceiverWallet ||
    (stream.creator ? payoutWallet(stream.creator) : null) ||
    process.env.SOLANA_TREASURY_ADDRESS ||
    null;
  const platformWallet = process.env.SOLANA_TREASURY_ADDRESS ?? null;
  const charityWallet = stream.charityWalletAddress ?? null;

  // Fail closed on rows with no recorded split (pre-split legacy rows) — a
  // zero expectation would verify against any successful transaction.
  if (sc.creatorAmountCents <= 0) {
    return NextResponse.json(
      { error: "PAYMENT_NOT_VERIFIED" },
      { status: 402 }
    );
  }

  // Each entry is one acceptable recipient set; the payment verifies if it
  // satisfies ANY of them. Only legacy CHARITY rows (below) carry two.
  const expectedSets: { ownerAddress: string; minUsdc: number }[][] = [];
  const expected: { ownerAddress: string; minUsdc: number }[] = [];
  if (sc.platformAmountCents === 0) {
    // Verify against the charity destination QUOTED at creation (recorded on
    // the row's creatorWallet), never the stream's live value — a host edit
    // in between must neither strand a valid payment nor retarget it.
    //
    // LEGACY ROWS: before that change, POST wrote the HOST-side resolution
    // into creatorWallet for every USDC tip, charity included, while the
    // money went to the charity wallet. Such a row's recorded value equals
    // the host-side wallet, not where the viewer paid. When that's the case
    // (or nothing was recorded) the live charity wallet is also accepted —
    // otherwise those PENDING rows could never confirm.
    const hostSide =
      stream.superChatReceiverWallet ||
      (stream.creator ? payoutWallet(stream.creator) : null) ||
      process.env.SOLANA_TREASURY_ADDRESS ||
      null;
    const recorded = sc.creatorWallet || null;
    const candidates: string[] = [];
    if (recorded) candidates.push(recorded);
    if (
      charityWallet &&
      charityWallet !== recorded &&
      (!recorded || recorded === hostSide)
    ) {
      candidates.push(charityWallet);
    }
    if (candidates.length === 0) {
      return NextResponse.json(
        { error: "NO_RECEIVER_WALLET_CONFIGURED" },
        { status: 500 }
      );
    }
    for (const ownerAddress of candidates) {
      expectedSets.push([
        { ownerAddress, minUsdc: sc.creatorAmountCents / 100 },
      ]);
    }
  } else {
    if (!creatorWallet || !platformWallet) {
      return NextResponse.json(
        { error: "NO_RECEIVER_WALLET_CONFIGURED" },
        { status: 500 }
      );
    }
    expected.push({
      ownerAddress: creatorWallet,
      minUsdc: sc.creatorAmountCents / 100,
    });
    expected.push({
      ownerAddress: platformWallet,
      minUsdc: sc.platformAmountCents / 100,
    });
    expectedSets.push(expected);
  }

  // ══════════════════════════════════════════════════════════════════════
  //  NO PAYER BINDING HERE, AND THAT IS A KNOWN, DELIBERATE GAP.
  // ══════════════════════════════════════════════════════════════════════
  // verifyUsdcTransfers can bind a `fromWallet` (it requires that wallet to
  // have SIGNED the tx), and three sibling USDC rails pass one. This one does
  // not, so it verifies only that the expected RECIPIENTS were credited. An
  // unclaimed on-chain transfer to those recipients can therefore be presented
  // by someone who did not pay for it — claimUsdcSignature stops the SAME
  // signature being spent twice, but not a signature the caller never funded.
  //
  // ⚠️ A BINDING WAS ADDED HERE AND HAD TO BE REVERTED. It bound to the
  // sender's registered wallets, copying the siblings. That broke the rail
  // OUTRIGHT: those siblings sign with the PRIVY EMBEDDED wallet, so their
  // binding is satisfied by construction, while this rail signs with the
  // connected PHANTOM extension — which this file's own first line has always
  // said ("The client signs and submits the transfer with the connected
  // Phantom/MetaMask wallet"). The Phantom key is never written to
  // embeddedWalletAddress or walletAddress by any surface in the app, so every
  // genuine tip was refused — AFTER the transfer had already landed on chain,
  // leaving the tipper's USDC gone and the row PENDING forever. Worse than the
  // hole it closed.
  //
  // THE REAL FIX IS A FEATURE, NOT A GUARD: the connected external wallet has
  // to be registered against the account first (the Wallet table exists but its
  // only writer hard-codes provider PRIVY_EMBEDDED, and the connect surface
  // persists to localStorage only). Once an external wallet is a first-class
  // linked wallet, this route can bind to it exactly like the siblings do.
  // Binding to a payer the CLIENT declares would be theatre — an attacker
  // replaying a stranger's transfer would simply declare that stranger.
  //
  // Exposure while this stands: the Solana config is devnet
  // (NEXT_PUBLIC_SOLANA_NETWORK), so no real funds are reachable today; this
  // becomes real money the moment that flag flips, and it should be closed
  // before it does.
  let verified = false;
  try {
    for (const set of expectedSets) {
      if (await verifyUsdcTransfers(txHash, set)) {
        verified = true;
        break;
      }
    }
  } catch {
    // Fail closed — an RPC outage must never mint a PAID super chat.
    return NextResponse.json(
      { error: "VERIFICATION_UNAVAILABLE" },
      { status: 502 }
    );
  }
  if (!verified) {
    return NextResponse.json(
      { error: "PAYMENT_NOT_VERIFIED" },
      { status: 402 }
    );
  }

  /* ── CROSS-SURFACE CLAIM ─────────────────────────────────────────────────
     The SERIALIZABLE transaction below already makes this signature safe
     against ANOTHER SUPER CHAT — but only against another super chat. It
     cannot see the Matrix-sub, org-checkout or creator-sub flows, which credit
     entirely different tables and would have passed their own probes during
     the slow RPC verification that just finished above.
     After verification (never burn a signature for an unpaid claim), before
     any credit. */
  if (!(await claimUsdcSignature(txHash, "super_chat", user.id))) {
    return NextResponse.json(
      { error: "SIGNATURE_ALREADY_USED" },
      { status: 409 }
    );
  }

  // The fast-path reuse check above races with concurrent confirms across
  // the slow RPC verification (N PENDING rows + one payment, fired in
  // parallel). Re-check + mark PAID atomically under SERIALIZABLE so only
  // one row can ever claim a given signature.
  const TX_REUSED = new Error("TX_REUSED");
  let updated;
  try {
    updated = await prisma.$transaction(
      async (tx) => {
        const dupe = await tx.superChat.findFirst({
          where: { txHash, status: "PAID", NOT: { id: sc.id } },
          select: { id: true },
        });
        if (dupe) throw TX_REUSED;
        return tx.superChat.update({
          where: { id: sc.id },
          data: {
            status: "PAID",
            txHash,
            paidAt: new Date(),
          },
          include: {
            sender: { select: { id: true, username: true, avatarUrl: true } },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (err) {
    if (err === TX_REUSED) {
      // Another super-chat row owns it. We claimed it a moment ago and are
      // not going to credit, so hand it back rather than burning it.
      await releaseUsdcSignature(txHash, "super_chat");
      return NextResponse.json({ error: "TX_ALREADY_USED" }, { status: 409 });
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2034"
    ) {
      // Serialization conflict. If it was a double-confirm of THIS row the
      // winner already marked it PAID with the same signature — treat as
      // success (idempotent); anything else is a reuse attempt.
      const row = await prisma.superChat.findUnique({
        where: { id: sc.id },
        include: {
          sender: { select: { id: true, username: true, avatarUrl: true } },
        },
      });
      if (row && row.status === "PAID" && row.txHash === txHash) {
        return NextResponse.json({ superChat: row });
      }
      return NextResponse.json({ error: "TX_ALREADY_USED" }, { status: 409 });
    }
    throw err;
  }

  // ── PROJECT TO THE SAME SHAPE THE GET RETURNS ──
  // `updated` is a raw row from an `include`, so passing it whole put the fee
  // split, the creator wallet and the tx hash onto two PUBLIC channels — the
  // exact fields the REST listing was narrowed to withhold. A subscriber with
  // no session receives them in a subscriber-only room.
  await broadcastSuperChat(streamId, {
    id: updated.id,
    amountUsd: updated.amountUsd,
    message: updated.message,
    paidAt: updated.paidAt,
    createdAt: updated.createdAt,
    sender: updated.sender
      ? {
          id: updated.sender.id,
          username: updated.sender.username,
          avatarUrl: updated.sender.avatarUrl,
        }
      : null,
  });

  return NextResponse.json({ superChat: updated });
}
