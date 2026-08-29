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
    (sc as any).creatorWallet ||
    (stream as any).superChatReceiverWallet ||
    (stream.creator ? payoutWallet(stream.creator) : null) ||
    process.env.SOLANA_TREASURY_ADDRESS ||
    null;
  const platformWallet = process.env.SOLANA_TREASURY_ADDRESS ?? null;
  const charityWallet = (stream as any).charityWalletAddress ?? null;

  // Fail closed on rows with no recorded split (pre-split legacy rows) — a
  // zero expectation would verify against any successful transaction.
  if (sc.creatorAmountCents <= 0) {
    return NextResponse.json(
      { error: "PAYMENT_NOT_VERIFIED" },
      { status: 402 }
    );
  }

  const expected: { ownerAddress: string; minUsdc: number }[] = [];
  if (sc.platformAmountCents === 0) {
    if (!charityWallet) {
      return NextResponse.json(
        { error: "NO_RECEIVER_WALLET_CONFIGURED" },
        { status: 500 }
      );
    }
    expected.push({
      ownerAddress: charityWallet,
      minUsdc: sc.creatorAmountCents / 100,
    });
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
  }

  // ══════════════════════════════════════════════════════════════════════
  //  BIND THE PAYER. THIS WAS THE ONE USDC RAIL THAT DID NOT.
  // ══════════════════════════════════════════════════════════════════════
  // verifyUsdcTransfers checks only that the RECIPIENTS were credited, unless
  // it is given a `fromWallet` — and its own docblock says why that matters:
  // "a public treasury-crediting signature can't be replayed by a different
  // account as their own payment". Three sibling rails pass it; this one did
  // not, so ANY unclaimed on-chain transfer that credited the expected
  // recipient could be presented here and would mint a PAID super chat, with a
  // pinned broadcast and a creator payable, for a tipper who paid nothing.
  // claimUsdcSignature stops the SAME signature being reused twice; it does
  // nothing about a signature the caller never paid for in the first place.
  //
  // Bound to the sender's own registered wallets, matching the siblings. Any
  // one of them may be the signer — a user can tip from either their embedded
  // or their external wallet — so this tries each and accepts the first that
  // verifies, exactly like the dex/boosts verifier.
  //
  // KNOWN COST, stated rather than discovered later: a tip paid from a wallet
  // that is NOT linked to the account is now refused. That is the same rule the
  // other three USDC rails already impose, and the alternative is accepting a
  // payment nobody can attribute. The refusal says which wallet to link.
  const senderWallets = [user.embeddedWalletAddress, user.walletAddress].filter(
    (w): w is string => !!w && w.trim().length > 0
  );
  if (senderWallets.length === 0) {
    return NextResponse.json(
      {
        error: "NO_LINKED_WALLET",
        detail:
          "Link the wallet you paid from before confirming this tip — we can " +
          "only credit a payment we can attribute to your account.",
      },
      { status: 409 }
    );
  }

  let verified: boolean;
  try {
    verified = false;
    for (const payer of senderWallets) {
      if (await verifyUsdcTransfers(txHash, expected, payer)) {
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
