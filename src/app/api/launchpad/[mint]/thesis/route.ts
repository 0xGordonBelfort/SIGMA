// A THESIS on a token (founder 2026-10-23, beta item 27): a holder's
// written conviction, shown inline on their row in the Holders tab, hearted
// like a callout. "Only holders can post theses." — enforced HERE, on a live
// holding read, not in the UI.
//
//   GET  → may the viewer post one? The same live holding read the POST
//          makes, so the composer is offered to every holder — not only the
//          ones the top-holders sample happens to list (review 2026-10-23).
//   POST → post one.
//
// A thesis is a Callout row with a quote (the schema already calls `quote`
// "the caller's thesis"): it carries the call-time market cap, a heart
// count and the by-mint read every surface uses. It is a STATEMENT, NOT A
// CALL: it is written without the callout's cooldown, and it is stored
// already RESOLVED (resolvedAt = now) so the resolve cron never tracks a
// multiple on it and never mints a CalloutReward for it — N theses on one
// token earn nothing, however the token moves (review 2026-10-23). Which is
// why it has its own route rather than the callouts one.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";
import { safeDecodeURIComponent } from "@/lib/safeDecode";

const Schema = z.object({
  quote: z.string().trim().min(3).max(280),
});

/** HOLDERS ONLY: the community gate's live holding read, "any holder"
 *  (minHoldRaw 0 = hold at least one base unit), gated so the read happens. */
async function holderAccess(userId: string, gateMint: string) {
  return checkCommunityAccessForUser({
    userId,
    gateMint,
    minHoldRaw: BigInt(0),
    gated: true,
    fresh: true,
  });
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ signedIn: false, holder: false, hasWallet: false });
  }
  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw);
  if (!mint || mint.length > 128) {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }
  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { mint: true },
  });
  if (!launch) return NextResponse.json({ error: "LAUNCH_NOT_FOUND" }, { status: 404 });
  const access = await holderAccess(user.id, launch.mint);
  return NextResponse.json({
    signedIn: true,
    holder: access.allowed,
    hasWallet: access.hasWallet,
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const gate = await rateLimit(`thesis:${user.id}`, SOCIAL_LIMITS.comment);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw);
  if (!mint || mint.length > 128) {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }
  let body: z.infer<typeof Schema>;
  try {
    body = Schema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "VALIDATION" }, { status: 400 });
  }

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { mint: true, marketCapUsd: true, ticker: true },
  });
  if (!launch) return NextResponse.json({ error: "LAUNCH_NOT_FOUND" }, { status: 404 });

  const access = await holderAccess(user.id, launch.mint);
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.hasWallet ? "NOT_A_HOLDER" : "NO_WALLET" },
      { status: 403 }
    );
  }

  const now = new Date();
  const created = await prisma.callout.create({
    data: {
      userId: user.id,
      subjectKind: "TOKEN",
      subjectId: launch.mint,
      subjectName: launch.ticker,
      quote: body.quote,
      // A withheld market cap stays withheld: the column's default (0) is
      // what every reader already shapes to "unknown" — never a written 0.
      ...(launch.marketCapUsd != null
        ? { calledAtMarketCapUsd: Number(launch.marketCapUsd) }
        : {}),
      lastMultipleAwarded: 1,
      status: "RESOLVED",
      resolvedAt: now,
      createdAt: now,
    },
    select: { id: true, quote: true, heartCount: true, createdAt: true },
  });
  return NextResponse.json({ ok: true, thesis: created });
}
