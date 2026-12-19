// POST /api/marketing/resolve — @handles → the Solana wallet pre-launch
// marketing would PAY (founder, 2026-10-17; docs/pre-launch-marketing-
// 2026-10-17.md §3.5).
//
//   body    { handles?: string[], wallets?: string[] }   (≤ 20 COMBINED, "@" optional)
//   200     { results: [{ handle, wallet: string | null, self: boolean, userId: string | null, reason? }],
//             walletResults: [{ wallet, self: boolean }] }
//   400 INVALID_BODY · TOO_MANY_HANDLES   401 UNAUTHORIZED   429 RATE_LIMITED
//
// PASTED WALLETS (review [5]/[8]/[14], 2026-10-17). A Founder-curated slice
// can name a wallet directly, and the composer could compare a pasted
// address only with the ONE wallet connected — so the creator's second
// linked wallet passed, the server dropped its slice after the mint, and the
// browser published it on chain anyway. `wallets` asks exactly one question
// per address: is it one of the SIGNED-IN user's own wallets (`self`)? The
// composer blocks the row before any signature. Nothing else about a wallet
// is ever returned — not whether it has an owner, not who — so this cannot
// map an address to an account (the wallet-clustering oracle review [9]
// closed on the dashboard routes).
//
// The Founder-curated slice table and the dashboard's Whitelist add show the
// wallet beside each handle BEFORE anything is signed (§3.3 "Trust": handles
// are resolved by the server and shown before the founder signs). So the
// wallet here is resolved by the marketing pipeline's OWN rule —
// resolveWalletForUser(…, "solana"): the primary Wallet row, else the oldest,
// else the legacy embedded column — the wallet a snapshot pays. (The presale
// whitelist's /api/launchpad/whitelist/resolve reads a different pair of
// columns, for a different gate; reusing it here would show one wallet and
// pay another.)
//
// `self` is true when the handle is the caller, or resolves to ANY wallet the
// caller holds: the founder never takes a slice (the program refuses
// allocation.founder's claim; the server refuses the rest of the founder
// set), and the composer says so beside the handle instead of after a
// refusal. A handle with no account or no Solana wallet comes back with
// `wallet: null` and a sentence in `reason` — never dropped: a list that
// silently shrinks is worse than one that refuses. `userId` rides along
// (additive) so the dashboard's Whitelist add can stage EVERY wallet of the
// account (POST …/pre-launch/participants { userId }), not only the one shown.
//
// ⚠️ THIS MAPS @handles TO WALLETS, so it must not become a directory (the
// whitelist resolver's own warning). "Creator-authenticated" here is a
// signed-in session: the composer resolves its slice table WHILE the creator
// types, before any launch artefact exists (the grinded mint the whitelist
// resolver checks for is claimed only at submit), so a stricter gate would
// make Founder-curated unusable. What bounds enumeration instead: the
// whitelist resolver's rate (60 calls per 10 minutes per user) and a quarter
// of its batch (50 handles a call — a slice table or a dashboard add needs a
// handful), so a scripted walk costs a signed-in account and 3,000 handles an
// hour at most.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { resolveAllWalletsForUser, resolveWalletsForUsers } from "@/lib/marketing/campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 20, not 50, and 30 calls per 10 minutes, not 60 (lead, integration
// 2026-10-17): this route pairs a handle with the wallet it pays, the very
// enumeration surface /api/users/search refuses to expose. A curated slice
// table resolves a handful of handles as they are typed; 600 pairings per
// account per 10 minutes is ample for that and a fifth of the first cut's
// 3,000. Whether any signed-in account may call it at all is a founder
// question (docs/pre-launch-marketing-2026-10-17.md §5).
const MAX_HANDLES = 20;

export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "UNAUTHORIZED", message: "Sign in to resolve @handles." }, { status: 401 });

  const limit = await rateLimit(`marketing:resolve:${me.id}`, { max: 30, windowMs: 10 * 60 * 1000 });
  if (!limit.ok) return rateLimited(limit.retryAfterMs);

  let body: { handles?: unknown; wallets?: unknown };
  try {
    body = (await req.json()) as { handles?: unknown; wallets?: unknown };
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  const rawHandles = body?.handles === undefined ? [] : Array.isArray(body.handles) ? body.handles : null;
  const rawWallets = body?.wallets === undefined ? [] : Array.isArray(body.wallets) ? body.wallets : null;
  if (!rawHandles || !rawWallets || (body?.handles === undefined && body?.wallets === undefined)) {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // One cap for both lists: a pasted wallet costs the same lookup budget as
  // a handle, and the rate below bounds the calls.
  if (rawHandles.length + rawWallets.length > MAX_HANDLES) {
    return NextResponse.json({ error: "TOO_MANY_HANDLES" }, { status: 400 });
  }

  const handles = [
    ...new Set(
      rawHandles
        .filter((h): h is string => typeof h === "string")
        .map((h) => h.trim().replace(/^@+/, "").toLowerCase())
        .filter(Boolean)
    ),
  ];
  const pasted = [...new Set(rawWallets.filter((w): w is string => typeof w === "string").map((w) => w.trim()).filter(Boolean))];
  if (handles.length === 0 && pasted.length === 0) return NextResponse.json({ results: [], walletResults: [] });

  try {
    const users = handles.length
      ? await prisma.user.findMany({
          where: { username: { in: handles, mode: "insensitive" } },
          select: { id: true, username: true },
        })
      : [];
    const byHandle = new Map(users.map((u) => [u.username.toLowerCase(), u]));
    const [wallets, mine] = await Promise.all([
      resolveWalletsForUsers(users.map((u) => u.id), "solana"),
      resolveAllWalletsForUser(me.id, "solana"),
    ]);
    const myWallets = new Set(mine);

    const results = handles.map((handle) => {
      const u = byHandle.get(handle);
      if (!u) return { handle, wallet: null, self: false, userId: null, reason: `No Sigma account is @${handle}.` };
      const wallet = wallets.get(u.id) ?? null;
      const self = u.id === me.id || (wallet !== null && myWallets.has(wallet));
      if (!wallet) return { handle, wallet: null, self, userId: u.id, reason: `@${handle} has no Solana wallet on Sigma yet.` };
      return { handle, wallet, self, userId: u.id };
    });
    // The caller's own wallets only — the one bit the composer needs.
    const walletResults = pasted.map((wallet) => ({ wallet, self: myWallets.has(wallet) }));
    return NextResponse.json({ results, walletResults });
  } catch (e) {
    console.error("[marketing/resolve] failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "INTERNAL" }, { status: 500 });
  }
}
