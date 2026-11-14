// Super Chats — paid, highlighted messages in a live space.
//
// POST creates a PENDING SuperChat row and returns the next step:
//  - For "CARD"  → a Stripe Checkout URL the client redirects to. The Stripe
//                  webhook flips status to PAID and broadcasts.
//  - For "USDC"  → the Solana destination wallet + amount; the client signs &
//                  sends the transfer with their connected wallet, then POSTs
//                  to /api/streams/[id]/super-chats/[scid]/confirm with the
//                  tx signature.
//
// GET lists PAID super chats for a stream so the chat sidebar can hydrate the
// pinned section.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser, getCurrentUser } from "@/lib/auth";
import { checkStreamAccess } from "@/lib/streams/access";
import { stripe } from "@/lib/stripe";
import { payoutWallet } from "@/lib/referralCore";
import {
  SUPER_CHAT_MIN_USD,
  SUPER_CHAT_MAX_USD,
  splitSuperChatCents,
  splitMobileSuperChatCents,
} from "@/lib/super-chats";

const CreateSchema = z.object({
  // Any whole-dollar amount from SUPER_CHAT_MIN_USD ($1) up to
  // SUPER_CHAT_MAX_USD ($5,000) is accepted. This is the BASE
  // (web-equivalent) amount — when `clientPlatform` is "ios" or
  // "android" the actual charge is `amountUsd * 1.15` (computed
  // server-side via `splitMobileSuperChatCents`). The composer
  // slider mirrors this range in $1 increments.
  amountUsd: z
    .number()
    .int()
    .min(SUPER_CHAT_MIN_USD)
    .max(SUPER_CHAT_MAX_USD),
  message: z.string().min(1).max(200),
  method: z.enum(["USDC", "CARD"]),
  // Recipient choice — defaults to HOST. CHARITY routes 100% of the
  // tip to the stream's charityWalletAddress (no platform fee, no
  // creator share); the API rejects CHARITY if the stream has no
  // charity wallet configured.
  recipient: z.enum(["HOST", "CHARITY"]).default("HOST"),
  // Origin platform of the request, used purely to decide whether
  // to apply the 15% mobile-app markup (Apple Pay / Google Play).
  // Trusting the client here is fine for the mockup; in production
  // we'd cross-check against a signed App Attest / Play Integrity
  // token. Defaults to "web" if missing.
  clientPlatform: z.enum(["web", "ios", "android"]).optional(),
});

export async function GET(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  // ── SAME ROOM GATE AS THE CHAT TRANSCRIPT ──
  // This listed a gated room's PAID super chats to anyone who knew the stream
  // id, while GET /api/streams/[id]/chat 401/403s the same caller. Stream ids
  // are weak secrets: GET /api/streams lists LIVE rooms ungated. checkStream
  // Access is the module whose header says every surface exposing room-private
  // data must run these gates, "otherwise a viewer who was 403'd out of the
  // join can still reach the room's contents through the side door".
  const viewer = await getCurrentUser().catch(() => null);
  const access = await checkStreamAccess(id, viewer);
  if (!access.ok) return NextResponse.json(access.body, { status: access.status });

  // ── EXPLICIT SELECT ──
  // `include` shipped every scalar, so a listing carried creatorAmountCents,
  // platformAmountCents, creatorWallet, txHash and stripePaymentId — the fee
  // split and payment identifiers — to anyone who could read the room. The
  // sidebar never used them: SuperChatsPanel's own `interface SuperChat`
  // already declares exactly the subset below, so nothing renders differently.
  const superChats = await prisma.superChat.findMany({
    where: { streamId: id, status: "PAID" },
    orderBy: { paidAt: "desc" },
    take: 50,
    select: {
      id: true,
      amountUsd: true,
      message: true,
      paidAt: true,
      // Declared by SuperChatsPanel's own interface. Neither it nor paidAt is
      // rendered today, but both are non-sensitive and keeping them means the
      // response still satisfies the shape the client declares — a narrowing
      // that silently drops a declared field is how a runtime undefined ships.
      createdAt: true,
      sender: { select: { id: true, username: true, avatarUrl: true } },
    },
  });

  // Composer facts, so the sheet only shows what will actually happen:
  //  - cardEnabled: the CARD rail is kill-switched below (503
  //    CARD_CHECKOUT_DISABLED) unless SUPER_CHAT_CARD_ENABLED=1.
  //  - hostPayoutConfigured: whether a HOST tip's creator leg has a host
  //    destination at all (false = the host has no payout wallet and POST
  //    routes the creator leg to the platform treasury). Same resolution
  //    order as POST (keep in lockstep). A BOOLEAN only: the per-stream
  //    superChatReceiverWallet is host-private (GET /api/streams/[id]
  //    redacts it for non-hosts), so the address itself is not listed here.
  const streamRow = await prisma.stream.findUnique({
    where: { id },
    select: {
      superChatReceiverWallet: true,
      creator: {
        select: { id: true, embeddedWalletAddress: true, walletAddress: true },
      },
    },
  });
  const hostPayoutConfigured = !!(
    streamRow?.superChatReceiverWallet ||
    (streamRow?.creator ? payoutWallet(streamRow.creator) : null)
  );
  return NextResponse.json({
    superChats,
    cardEnabled: process.env.SUPER_CHAT_CARD_ENABLED === "1",
    hostPayoutConfigured,
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const { id: streamId } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof CreateSchema>;
  try {
    body = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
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
    return NextResponse.json({ error: "STREAM_NOT_FOUND" }, { status: 404 });
  }
  // Host turned off Super Chats for this stream — refuse new ones up front.
  if (stream.superChatsEnabled === false) {
    return NextResponse.json(
      { error: "SUPER_CHATS_DISABLED" },
      { status: 403 }
    );
  }
  // A tip only means something while the space is running. On a SCHEDULED or
  // ENDED stream there is no live room for it to surface in, yet the CARD path
  // below would still open a real Stripe Checkout against it — refuse before
  // any row is written or any payment is initiated. (The confirm route is
  // deliberately NOT gated this way: a USDC tip signed while live must still be
  // confirmable after the host ends the space.)
  if (stream.status !== "LIVE") {
    return NextResponse.json({ error: "STREAM_NOT_LIVE" }, { status: 409 });
  }

  // Resolve the CREATOR-side destination wallet for USDC super chats.
  //   1. Per-stream override (e.g. host promoting a charity)
  //   2. Creator's payout wallet — embedded Sigma Wallet first, legacy
  //      external fallback (payoutWallet, the house rule; same order as
  //      referral + creator-subs payouts)
  //   3. Platform treasury fallback ONLY when the creator has no wallet at
  //      all (so payments can still complete)
  // NOTE: the confirm route re-derives this identically — keep in lockstep.
  const creatorWallet =
    stream.superChatReceiverWallet ||
    (stream.creator ? payoutWallet(stream.creator) : null) ||
    process.env.SOLANA_TREASURY_ADDRESS ||
    null;
  // Platform-side destination is always the treasury.
  const platformWallet = process.env.SOLANA_TREASURY_ADDRESS ?? null;
  const charityWallet = stream.charityWalletAddress ?? null;

  // Destination check moved UP (was ~line 248, i.e. AFTER superChat.create).
  // A stream with no configured receiver wallet had a PENDING SuperChat row
  // written first and then 500'd, orphaning a row that could never resolve —
  // it just sat in the sender's history as a tip that never happened.
  // Nothing is persisted until we know where the money would go.
  {
    const dest =
      body.recipient === "CHARITY" ? charityWallet : creatorWallet;
    if (!dest || (body.recipient === "HOST" && !platformWallet)) {
      return NextResponse.json(
        { error: "NO_RECEIVER_WALLET_CONFIGURED" },
        { status: 500 }
      );
    }
  }

  // Reject CHARITY tips when the stream has no charity wallet configured —
  // a UI-side guard already hides the toggle, but defense in depth.
  if (body.recipient === "CHARITY" && !charityWallet) {
    return NextResponse.json(
      { error: "NO_CHARITY_WALLET_CONFIGURED" },
      { status: 400 }
    );
  }

  // Compute the split.
  //   - CHARITY tips: 100% to the charity wallet, no platform fee, no
  //     creator share, no markup. We pass through the user's chosen
  //     amount as-is so the donation is unambiguous.
  //   - HOST tips on web (or unknown platform): standard 75/25 of the
  //     base amount.
  //   - HOST tips on native iOS/Android: the user is forced through
  //     Apple Pay / Google Play Billing, so we mark up the gross by
  //     15% (Apple takes ~30% off the top), the platform takes a
  //     flat 15% of the base, and the creator gets whatever's left
  //     after the store fee + platform cut. See
  //     `splitMobileSuperChatCents` for the exact math.
  const baseCents = body.amountUsd * 100;
  const isMobileApp =
    body.clientPlatform === "ios" || body.clientPlatform === "android";

  let grossCents: number;
  let creatorCents: number;
  let platformCents: number;

  if (body.recipient === "CHARITY") {
    grossCents = baseCents;
    creatorCents = baseCents;
    platformCents = 0;
  } else if (isMobileApp && body.method === "CARD") {
    // The 15% markup and mobile split exist to cover the Apple/Google store
    // fee, which only the CARD rail (in-app billing) pays. An on-chain USDC
    // transfer has no store in the middle: applying the mobile split to it
    // recorded 115% of base on the row while only 80.5% moved on chain and
    // the creator got 65.5% instead of 75%. USDC always takes the web split.
    const mobile = splitMobileSuperChatCents(baseCents);
    grossCents = mobile.grossCents;
    creatorCents = mobile.creatorCents;
    platformCents = mobile.platformCents;
  } else {
    grossCents = baseCents;
    const split = splitSuperChatCents(grossCents);
    creatorCents = split.creatorCents;
    platformCents = split.platformCents;
  }

  // The persisted `amountUsd` is the user-facing GROSS — what we
  // actually billed. On web/charity that equals the base; on mobile
  // it's `base × 1.15`. We round to the nearest whole dollar for the
  // column (it's a rough display value); the cents-precise figures
  // live on `creatorAmountCents` + `platformAmountCents` and on
  // Stripe / on-chain receipts.
  const recordedAmountUsd = Math.round(grossCents / 100);

  // ══════════════════════════════════════════════════════════════════════
  //  ⛔ THE CARD RAIL TAKES MONEY AND FULFILS NOTHING. KILL-SWITCHED.
  // ══════════════════════════════════════════════════════════════════════
  // This route's header promises "the Stripe webhook flips status to PAID and
  // broadcasts". No such branch exists. processStripeEvent handles exactly
  // checkout.session.completed / invoice.paid / customer.subscription.
  // {deleted,updated}, and its completed-session case reads
  // `session.subscription` and does `if (!subId) break` BEFORE it ever looks at
  // metadata.kind. A Checkout session created here is mode: "payment", so
  // subscription is null and the handler returns immediately.
  // `metadata.kind === "super_chat"` is written by this file and read by
  // nothing.
  //
  // So an honest payer is charged up to $5,000 (or $5,750 on the mobile markup
  // path) and the row stays PENDING forever: no paidAt, no Payment, no pinned
  // broadcast, no creator accrual, no in-app refund. They are returned to
  // `?sc=ok`, which nothing reads.
  //
  // The sibling merch rail has this EXACT shape and is already kill-switched
  // behind MERCH_CHECKOUT_ENABLED, citing the same `if (!subId) break`. Super
  // Chats shipped the same hole without the switch — and its USDC rail works,
  // which is what made the gap easy to miss.
  //
  // Refused BEFORE the SuperChat row is created, deliberately: a gate placed
  // after the insert would need to delete the row to avoid leaving a phantom
  // PENDING tip in the creator's studio, and nothing in this pass deletes
  // records. Writing the missing webhook branch is a real feature (fulfilment,
  // idempotency against Stripe retries, refunds), not an audit fix — set
  // SUPER_CHAT_CARD_ENABLED=1 only once processStripeEvent actually flips these
  // rows to PAID. The USDC rail is unaffected and stays open.
  if (body.method === "CARD" && process.env.SUPER_CHAT_CARD_ENABLED !== "1") {
    return NextResponse.json(
      {
        error: "CARD_CHECKOUT_DISABLED",
        detail:
          "Card tips are temporarily unavailable. Nothing has been charged — " +
          "use the USDC option instead.",
      },
      { status: 503 }
    );
  }

  const superChat = await prisma.superChat.create({
    data: {
      streamId,
      senderId: user.id,
      amountUsd: recordedAmountUsd,
      creatorAmountCents: creatorCents,
      platformAmountCents: platformCents,
      message: body.message,
      method: body.method,
      status: "PENDING",
      // Record the creator-side destination this tip is quoted AGAINST, so
      // confirm verifies the transfer landed where the viewer was told to
      // send it — not wherever the wallet resolves to minutes later.
      // USDC only; the card path has no on-chain destination.
      // CHARITY tips record the CHARITY destination here (the only leg), so
      // a host editing the charity wallet between this quote and confirm
      // can no longer strand a valid payment, nor redirect what confirm
      // verifies against.
      creatorWallet:
        body.method === "USDC"
          ? body.recipient === "CHARITY"
            ? charityWallet
            : creatorWallet
          : null,
    },
  });

  if (body.method === "CARD") {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: user.email,
      client_reference_id: user.id,
      line_items: [
        {
          price_data: {
            currency: "usd",
            // Show the BASE amount in the product name so the line
            // item reads naturally on the receipt; the marked-up
            // gross is what Stripe actually charges via unit_amount.
            product_data: {
              name: isMobileApp
                ? `Sigma Super Chat — $${body.amountUsd} (mobile)`
                : `Sigma Super Chat — $${body.amountUsd}`,
            },
            unit_amount: grossCents,
          },
          quantity: 1,
        },
      ],
      metadata: {
        kind: "super_chat",
        superChatId: superChat.id,
        streamId,
        userId: user.id,
      },
      success_url: `${process.env.NEXT_PUBLIC_APP_URL}/streams/${streamId}?sc=ok`,
      cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/streams/${streamId}?sc=cancel`,
    });

    await prisma.superChat.update({
      where: { id: superChat.id },
      data: { stripePaymentId: session.id },
    });

    return NextResponse.json({
      superChat: { ...superChat, stripePaymentId: session.id },
      checkoutUrl: session.url,
    });
  }

  // USDC path — for HOST tips we return BOTH destinations so the client
  // signs ONE tx with two SPL transfers (atomic 75/25 split). For CHARITY
  // tips we collapse to a single destination since 100% goes to the
  // charity wallet — the client can use the legacy single-destination
  // payload path.
  const usdcDestination =
    body.recipient === "CHARITY" ? charityWallet! : creatorWallet;
  // Backstop only — the same condition is checked before the row is created
  // (see above). Retained so a future refactor that moves the create earlier
  // still can't hand the client a null destination.
  if (!usdcDestination || (body.recipient === "HOST" && !platformWallet)) {
    return NextResponse.json(
      { error: "NO_RECEIVER_WALLET_CONFIGURED" },
      { status: 500 }
    );
  }
  // USDC has 6 decimals — convert cents to atomic units (cents * 10_000).
  // The legacy `amountAtomic` field reflects the GROSS the user is
  // sending; on mobile that's `base × 1.15` cents converted to atomic.
  const creatorAtomic = creatorCents * 10_000;
  const platformAtomic = platformCents * 10_000;
  return NextResponse.json({
    superChat,
    usdc: {
      mint: process.env.NEXT_PUBLIC_USDC_MINT,
      // `amountUsd` mirrors the recorded gross dollar value so older
      // clients show the right total on the receipt screen.
      amountUsd: recordedAmountUsd,
      // Legacy single-destination fields — used by the CHARITY path
      // (100% to one wallet) and for back-compat with older clients.
      destination: usdcDestination,
      amountAtomic: grossCents * 10_000,
      // Split-aware fields — only meaningful for HOST tips. CHARITY tips
      // set platformCents=0 so the second leg is a no-op; clients that
      // honor `split` will still sign a valid transaction.
      split: {
        creator: {
          wallet: usdcDestination,
          cents: creatorCents,
          atomic: creatorAtomic,
        },
        platform: {
          wallet: platformWallet ?? usdcDestination,
          cents: platformCents,
          atomic: platformAtomic,
        },
      },
      recipient: body.recipient,
    },
  });
}
