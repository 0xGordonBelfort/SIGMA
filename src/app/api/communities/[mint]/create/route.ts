// Create a community for a token (founder 2026-10-23, beta item 21).
//
// UNGATED — anyone signed in. "Community is a marketing surface, not a
// security boundary." Two cases:
//   · a Sigma launch (a TokenLaunch row): its Community already exists or is
//     back-filled by /c/[mint] on first visit — answer the page's href
//   · anything else the app can name (a MarketToken row — the DEX screener's
//     "chain:address" identity, or a bare address on one chain): an
//     ExternalCommunity row, one per mint, idempotent; the c-<mint> room is
//     then open to every signed-in user (the rooms API's external branch),
//     moderated by its creator
// A string the app cannot name as a token is refused: a room needs a subject.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";
import { resolveExternalToken, splitMint } from "@/lib/communities/externalCommunity";
import { safeDecodeURIComponent } from "@/lib/safeDecode";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  // A create is a create: the same cap as a group DM.
  const gate = await rateLimit(`community:create:${user.id}`, SOCIAL_LIMITS.convoCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  const { mint: raw } = await params;
  const mint = safeDecodeURIComponent(raw).trim();
  if (!mint || mint.length > 128) {
    return NextResponse.json({ error: "INVALID_MINT" }, { status: 400 });
  }

  // A Sigma launch keeps its real Community (holder gate and all) — found by
  // its mint OR by the bare address under a chain prefix: "solana:<mint>"
  // must never open a second, ungated room beside the gated one.
  const { address } = splitMint(mint);
  const launch = await prisma.tokenLaunch.findFirst({
    where: { mint: { in: address === mint ? [mint] : [mint, address] } },
    select: { mint: true },
  });
  if (launch) {
    return NextResponse.json({ href: `/c/${launch.mint}`, kind: "sigma" });
  }

  // Name the token: "chain:address" (the screener's identity) or a bare
  // address. The row is keyed on the canonical "chain:address" whichever
  // form arrived, so one token has one room, one moderator, one ban scope.
  const resolved = await resolveExternalToken(mint);
  if (!resolved) return NextResponse.json({ error: "TOKEN_NOT_FOUND" }, { status: 404 });
  const { key, token } = resolved;

  // Idempotent: the row that exists is the answer (whoever made it), and a
  // concurrent first press lands on the unique key and reads the same row.
  const existing = await prisma.externalCommunity.findUnique({
    where: { mint: key },
    select: { mint: true },
  });
  const row =
    existing ??
    (await prisma.externalCommunity.upsert({
      where: { mint: key },
      update: {},
      create: {
        mint: key,
        chain: token.chain,
        name: token.name,
        ticker: token.symbol,
        imageUrl: token.imageUrl,
        createdById: user.id,
      },
      select: { mint: true },
    }));
  return NextResponse.json({
    href: `/c/${encodeURIComponent(row.mint)}`,
    kind: "external",
    created: existing == null,
  });
}
