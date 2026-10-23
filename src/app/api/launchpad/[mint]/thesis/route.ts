// Post a THESIS on a token (founder 2026-10-23, beta item 27): a holder's
// written conviction, shown inline on their row in the Holders tab, hearted
// like a callout. "Only holders can post theses." — enforced HERE, on a live
// holding read, not in the UI.
//
// A thesis is a Callout row with a quote (the schema already calls `quote`
// "the caller's thesis"): it carries the call-time market cap, a heart
// count and the by-mint read every surface uses. It is written WITHOUT the
// callout's cooldown and diamond reward — a thesis is a statement, not a
// call for rewards — which is why it has its own route rather than the
// callouts one.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { checkCommunityAccessForUser } from "@/lib/communities/gate";

const Schema = z.object({
  quote: z.string().trim().min(3).max(280),
});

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
  const gate = rateLimit(`thesis:${user.id}`, SOCIAL_LIMITS.comment);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint: raw } = await params;
  const mint = decodeURIComponent(raw);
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

  // HOLDERS ONLY: the community gate's live holding read, "any holder"
  // (minHoldRaw 0 = hold at least one base unit), gated so the read happens.
  const access = await checkCommunityAccessForUser({
    userId: user.id,
    gateMint: launch.mint,
    minHoldRaw: BigInt(0),
    gated: true,
    fresh: true,
  });
  if (!access.allowed) {
    return NextResponse.json(
      { error: access.hasWallet ? "NOT_A_HOLDER" : "NO_WALLET" },
      { status: 403 }
    );
  }

  const created = await prisma.callout.create({
    data: {
      userId: user.id,
      subjectKind: "TOKEN",
      subjectId: launch.mint,
      subjectName: launch.ticker,
      quote: body.quote,
      calledAtMarketCapUsd: launch.marketCapUsd != null ? Number(launch.marketCapUsd) : 0,
      lastMultipleAwarded: 1,
    },
    select: { id: true, quote: true, heartCount: true, createdAt: true },
  });
  return NextResponse.json({ ok: true, thesis: created });
}
