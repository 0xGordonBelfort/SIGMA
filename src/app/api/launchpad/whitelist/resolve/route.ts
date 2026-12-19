import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// POST /api/launchpad/whitelist/resolve — @handles → Solana wallet addresses.
//
// The launch creator picks whitelist members by @handle, but the on-chain
// allowlist is a merkle tree of WALLETS: curve::whitelist_leaf hashes
// `ctx.accounts.user.key()`, the pubkey that signs the buy. Something has to
// map one to the other before the create transaction is signed, and it has to
// be the server, because a client cannot read other users' wallet addresses.
//
// WHICH ADDRESS: embeddedWalletAddress, falling back to the legacy
// walletAddress — deliberately the SAME pair, in the same order, that
// /api/launchpad/whitelist/check uses to resolve a buyer back to a username.
// If these two ever disagree, a creator whitelists one address while the gate
// checks another, and the allowlist silently excludes the person it named.
//
// Handles that resolve to no user, or to a user with no Solana wallet, are
// returned in `unresolved` rather than dropped. A whitelist that silently
// shrinks is worse than one that refuses: the creator would sign a root that
// omits people they listed and only find out when those buyers are rejected.

const MAX_HANDLES = 200;

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const limit = await rateLimit(`whitelist:resolve:${user.id}`, {
    max: 60,
    windowMs: 10 * 60 * 1000,
  });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: { handles?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const raw = Array.isArray(body.handles) ? body.handles : null;
  if (!raw) return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  if (raw.length > MAX_HANDLES) {
    return NextResponse.json({ error: "TOO_MANY_HANDLES" }, { status: 400 });
  }

  const handles = Array.from(
    new Set(
      raw
        .filter((h): h is string => typeof h === "string")
        .map((h) => h.trim().replace(/^@/, "").toLowerCase())
        .filter(Boolean)
    )
  );
  if (handles.length === 0) {
    return NextResponse.json({ wallets: [], unresolved: [] });
  }

  // ⚠️ THIS ENDPOINT MAPS @handles TO WALLET ADDRESSES, so it must not become a
  // general-purpose directory. requireUser alone would let any signed-in
  // account bulk-resolve 200 handles per call and link real people to on-chain
  // balances — an enumeration surface the app does not otherwise expose.
  //
  // The caller must therefore hold an unconsumed grinded mint, i.e. actually be
  // mid-launch. That is cheap to check, cannot be forged (the pool marks
  // claimedBy on hand-out), and is rate-limited above on top.
  const claim = await prisma.grindedMint.findFirst({
    where: { claimedBy: user.id },
    select: { id: true },
  });
  if (!claim) {
    return NextResponse.json(
      {
        error: "NOT_LAUNCHING",
        message: "Start a launch before resolving a whitelist.",
      },
      { status: 403 }
    );
  }

  const users = await prisma.user.findMany({
    where: { username: { in: handles, mode: "insensitive" } },
    select: {
      username: true,
      embeddedWalletAddress: true,
      walletAddress: true,
    },
  });

  const byHandle = new Map(users.map((u) => [u.username.toLowerCase(), u]));
  const wallets: { handle: string; wallet: string }[] = [];
  const unresolved: { handle: string; reason: "NO_USER" | "NO_WALLET" }[] = [];

  for (const h of handles) {
    const u = byHandle.get(h);
    if (!u) {
      unresolved.push({ handle: h, reason: "NO_USER" });
      continue;
    }
    const w = (u.embeddedWalletAddress || u.walletAddress || "").trim();
    if (!w) {
      unresolved.push({ handle: h, reason: "NO_WALLET" });
      continue;
    }
    wallets.push({ handle: h, wallet: w });
  }

  return NextResponse.json({ wallets, unresolved });
}
