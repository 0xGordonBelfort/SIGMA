// POST /api/diamonds/rewards/grant — admin award of Green Diamonds ("Diamond Reward
// points"), the currency spent in The Vault.
//
// Gated on `User.canGiftPoints` (the same trusted-operator pool as the engagement-point
// gifter). Atomically credits the recipient's `User.greenDiamonds` and writes an immutable
// DiamondReward audit row. Mirrors POST /api/points/gift.
//
// Body: { recipientId: string, amount: 1..100_000, context?: string }
// Returns: { ok: true, reward: { id, amount, recipientId }, recipientBalance }
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

const Schema = z.object({
  recipientId: z.string().min(1).max(64),
  // Green Diamonds are spent on scans that award real cNFTs (1,000 = one scan at the cheapest
  // rate), so the per-grant cap is deliberately modest (100 scans). Larger seeds = multiple
  // audited grants.
  amount: z.number().int().min(1).max(100_000),
  context: z.string().max(200).optional(),
});

// Rolling 24h ceiling on how much ONE operator can mint. The per-call cap above
// bounds a single grant but nothing bounded how MANY: a compromised operator
// account could loop this endpoint and mint unbounded Vault currency, and the
// no-self-grant rule is trivially sidestepped by two operators granting each
// other. The DiamondReward rows make that detectable after the fact — this
// bounds the blast radius while it's happening. 1M = 1,000 scans/day/operator,
// far above any real seeding run; the @@index([senderId, createdAt]) on
// DiamondReward is what makes the lookback cheap. Raise it here, not per call.
const DAILY_GRANT_CEILING = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Result of the atomic ceiling+credit transaction (step 7+8 below). */
type GrantOutcome =
  | { ok: true; balance: bigint; reward: { id: string; amount: number; recipientId: string } }
  | { ok: false; grantedLast24h: number };

export async function POST(req: Request) {
  // 1. Auth.
  let sender;
  try {
    sender = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // 2. Privilege — same gate as point gifting (admins don't auto-inherit it).
  if (!sender.canGiftPoints) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  // 3. Flood gate — a real operator issues a handful of grants in a sitting.
  const gate = await rateLimit(`diamonds:grant:${sender.id}`, {
    max: 20,
    windowMs: 60 * 60 * 1000,
  });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // 4. Validate.
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof z.ZodError ? err.issues[0]?.message ?? "Invalid request" : "Invalid request" },
      { status: 400 }
    );
  }

  // 5. No self-grants — an operator must not be able to mint themselves Vault currency
  //    (which converts 1:1 into real cNFT awards). Mirrors points/gift's CANNOT_GIFT_SELF.
  if (body.recipientId === sender.id) {
    return NextResponse.json({ error: "CANNOT_GRANT_SELF" }, { status: 400 });
  }

  // 6. Recipient must exist and not be frozen.
  const recipient = await prisma.user.findUnique({
    where: { id: body.recipientId },
    select: { id: true, frozenAt: true },
  });
  if (!recipient) {
    return NextResponse.json({ error: "RECIPIENT_NOT_FOUND" }, { status: 404 });
  }
  if (recipient.frozenAt) {
    return NextResponse.json({ error: "RECIPIENT_FROZEN" }, { status: 400 });
  }

  // 7+8. Rolling 24h mint ceiling, credit and audit — ONE transaction behind
  //      a per-operator advisory lock. Checked last so a bad recipient still
  //      reports its own error first.
  //
  //      The ceiling was check-then-act: aggregating the last 24h OUTSIDE the
  //      write let two concurrent grants from the same operator both read the
  //      same pre-grant total, both pass, and both mint — over the cap by up
  //      to (concurrency − 1) × the per-call max. Locking on the SENDER
  //      queues that operator's in-flight grants, so each aggregate observes
  //      every committed sibling.
  //
  //      pg_advisory_XACT_lock, not the session variant: DATABASE_URL points
  //      at PgBouncer in transaction-pooling mode (:6543), where a session
  //      lock would be taken on a connection handed to someone else at
  //      COMMIT. Namespaced so it never queues behind another route's bare
  //      hashtext(userId) (callouts/route.ts takes exactly that).
  //
  //      Failure direction: a concurrent grant WAITS for the lock — it never
  //      mints past the cap — and a lock we cannot take fails the request
  //      rather than skipping the ceiling.
  const outcome = await prisma.$transaction(async (tx): Promise<GrantOutcome> => {
    const lockKey = `diamonds:grant:${sender.id}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const granted = await tx.diamondReward.aggregate({
      where: { senderId: sender.id, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
      _sum: { amount: true },
    });
    const grantedLast24h = granted._sum.amount ?? 0;
    if (grantedLast24h + body.amount > DAILY_GRANT_CEILING) {
      // Nothing has been written yet, so returning here (which COMMITS the
      // transaction) commits an empty one — the deny path moves no balance.
      return { ok: false, grantedLast24h };
    }

    const updated = await tx.user.update({
      where: { id: body.recipientId },
      data: { greenDiamonds: { increment: body.amount } },
      select: { greenDiamonds: true },
    });
    const reward = await tx.diamondReward.create({
      data: {
        senderId: sender.id,
        recipientId: body.recipientId,
        amount: body.amount,
        context: body.context ?? null,
      },
      select: { id: true, amount: true, recipientId: true },
    });
    return { ok: true, balance: updated.greenDiamonds, reward };
  });

  if (!outcome.ok) {
    return NextResponse.json(
      { error: "DAILY_GRANT_CAP", grantedLast24h: outcome.grantedLast24h, cap: DAILY_GRANT_CEILING },
      { status: 429 }
    );
  }

  // Number()-wrapped: BigInt post-migration; JSON can't carry BigInt.
  return NextResponse.json({
    ok: true,
    reward: outcome.reward,
    recipientBalance: Number(outcome.balance),
  });
}
