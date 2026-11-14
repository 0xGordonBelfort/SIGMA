// USDC subscription payment-failed handler.
// Triggered by our Solana payment-watcher when a recurring USDC charge
// against a SOLANA-method subscription doesn't land. Opens a 24-hour
// grace window — the badge stays alive during that window. If the
// window passes without payment, the /freeze-overdue cron flips the
// sub to PAST_DUE — PERK-ONLY (the badge disappears; the account is
// never frozen — see the cron's header for the retired-relic note).
//
// Auth: this is an internal endpoint called by either the payment
// watcher or a manual admin trigger. We require the caller to present
// the SIGMA_INTERNAL_TOKEN env var as a Bearer token, falling back to
// admin-user auth so the founder can manually open a grace window if
// needed (e.g. to test the flow).
import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { isAdminUser } from "@/lib/admin";

function bearerTokenMatches(authHeader: string, token: string): boolean {
  const provided = Buffer.from(authHeader);
  const expected = Buffer.from(`Bearer ${token}`);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

const Schema = z.object({
  subscriptionId: z.string(),
  /** Optional explicit reason — surfaced in the notification body. */
  reason: z.string().max(200).optional(),
});

/** 24h grace window — flat, simple. */
const GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

export async function POST(req: Request) {
  // 1) Internal-token auth path (preferred for the watcher service).
  const authHeader = req.headers.get("authorization") ?? "";
  const internalToken = process.env.SIGMA_INTERNAL_TOKEN;
  const internalAuthed =
    !!internalToken && bearerTokenMatches(authHeader, internalToken);

  // 2) Admin fallback — useful for manual recovery.
  if (!internalAuthed) {
    const me = await getCurrentUser();
    if (!me || !isAdminUser(me)) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
  }

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const sub = await prisma.subscription.findUnique({
    where: { id: body.subscriptionId },
    include: { user: { select: { id: true } } },
  });
  if (!sub) {
    return NextResponse.json({ error: "SUBSCRIPTION_NOT_FOUND" }, { status: 404 });
  }
  if (sub.method !== "SOLANA") {
    return NextResponse.json(
      { error: "ONLY_USDC_SUBSCRIPTIONS_SUPPORTED" },
      { status: 400 }
    );
  }

  const gracePeriodEndsAt = new Date(Date.now() + GRACE_PERIOD_MS);

  // Only a LIVE (ACTIVE) sub can enter grace. Without this precondition a
  // watcher retry or a manual trigger against a CANCELED / EXPIRED /
  // PAST_DUE sub revived the badge (and the Bag Work + creator-sub
  // entitlements) for 24h and sent a bogus "payment failed" notice; a
  // repeat against a GRACE_PERIOD sub silently extended its window.
  const opened = await prisma.$transaction(async (tx) => {
    const flipped = await tx.subscription.updateMany({
      where: { id: sub.id, status: "ACTIVE" },
      data: {
        status: "GRACE_PERIOD",
        gracePeriodEndsAt,
      },
    });
    if (flipped.count === 0) return false;
    // Notify the user. We use the subscriber as both recipient and actor
    // (the schema requires both) since the action is system-driven; the
    // notifications UI handles SUBSCRIPTION_PAYMENT_FAILED specially so
    // the actor avatar is replaced with the platform mark.
    await tx.notification.create({
      data: {
        recipientId: sub.user.id,
        actorId: sub.user.id,
        type: "SUBSCRIPTION_PAYMENT_FAILED",
      },
    });
    return true;
  });
  if (!opened) {
    return NextResponse.json(
      { error: "SUBSCRIPTION_NOT_ACTIVE", status: sub.status },
      { status: 409 }
    );
  }

  return NextResponse.json({
    ok: true,
    gracePeriodEndsAt: gracePeriodEndsAt.toISOString(),
  });
}
