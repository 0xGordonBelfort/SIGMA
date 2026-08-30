import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import {
  buildWhitelistProof,
  buildWhitelistRoot,
  toHex,
} from "@/lib/launchpad/merkleWhitelist";

export const dynamic = "force-dynamic";

// GET /api/launchpad/whitelist/proof?mint=<base58>&wallet=<base58>
//
// The merkle proof a whitelisted buyer needs to pass `verify_merkle` in the
// program's `buy` (lib.rs:255-262). Without this, a PresaleWhitelist launch is
// unbuyable by everyone: an empty proof only verifies for a single-member
// tree, where the root IS the leaf.
//
// Public and unauthenticated BY DESIGN, exactly like the sibling
// /whitelist/check: the gate must be able to answer for a wallet before that
// wallet has signed in, and a merkle proof is not a secret — it is derivable
// by anyone who knows the membership set, and it proves nothing on its own.
// The program is the arbiter: a proof for a non-member simply fails on chain.
//
// Rebuilt on every request from the SAME entries the creator's root was built
// from, using the same builder — so proof and root can never come from
// different tree conventions.

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mint = searchParams.get("mint")?.trim();
  const wallet = searchParams.get("wallet")?.trim();
  if (!mint || !wallet) {
    return NextResponse.json({ error: "MISSING_PARAMS" }, { status: 400 });
  }
  // Shape-check both before touching the database. Unauthenticated by design
  // (the gate must answer before a wallet signs in), which is exactly why it
  // needs the same guards its sibling /whitelist/check has: without them any
  // string reaches a findUnique and an unbounded caller can hammer a
  // force-dynamic route that does two queries per hit.
  const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  if (!BASE58.test(mint) || !BASE58.test(wallet)) {
    return NextResponse.json({ error: "BAD_PARAMS" }, { status: 400 });
  }
  // Two buckets. Keying on the wallet ALONE is trivially bypassed — the caller
  // picks the wallet — so a per-MINT bucket bounds the total work any single
  // launch can be made to do regardless of how many wallets are cycled through.
  const perWallet = rateLimit(`whitelist:proof:w:${wallet}`, {
    max: 120,
    windowMs: 10 * 60 * 1000,
  });
  if (!perWallet.ok) return rateLimited(perWallet.retryAfterMs);
  const perMint = rateLimit(`whitelist:proof:m:${mint}`, {
    max: 600,
    windowMs: 10 * 60 * 1000,
  });
  if (!perMint.ok) return rateLimited(perMint.retryAfterMs);

  const launch = await prisma.tokenLaunch.findUnique({
    where: { mint },
    select: { whitelistBondingCurve: true, whitelistRoot: true },
  });
  if (!launch) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!launch.whitelistBondingCurve) {
    // Not a gated launch — the program takes an empty proof for FairLaunch and
    // PresaleFixed, so answer with one rather than 404ing a legitimate buy.
    return NextResponse.json({ gated: false, proof: [] });
  }

  const entries = await prisma.launchWhitelistEntry.findMany({
    where: { mint },
    select: { username: true, userId: true, wallet: true },
  });

  // PREFER THE STORED LEAF. `wallet` is the address the handle resolved to at
  // creation — the exact leaf that went into the immutable on-chain root.
  const stored = entries
    .map((e) => e.wallet?.trim())
    .filter((w): w is string => !!w);

  let wallets: string[];
  if (stored.length === entries.length && entries.length > 0) {
    wallets = stored;
  } else {
    // LEGACY ROWS ONLY (created before the wallet column existed). Re-resolve
    // by userId, then by username for handles that were unregistered at
    // creation. This CAN drift — if such a handle has registered since, the
    // rebuilt tree gains a leaf and no proof from it will match the on-chain
    // root — which is precisely why new launches store the leaf instead.
    const userIds = entries
      .map((e) => e.userId)
      .filter((id): id is string => !!id);
    const looseNames = entries.filter((e) => !e.userId).map((e) => e.username);
    const users = await prisma.user.findMany({
      where: {
        OR: [
          ...(userIds.length ? [{ id: { in: userIds } }] : []),
          ...(looseNames.length
            ? [{ username: { in: looseNames, mode: "insensitive" as const } }]
            : []),
        ],
      },
      select: { embeddedWalletAddress: true, walletAddress: true },
    });
    // Same address pair, same order, as /whitelist/resolve and /whitelist/check.
    wallets = users
      .map((u) => (u.embeddedWalletAddress || u.walletAddress || "").trim())
      .filter(Boolean);
  }

  const proof = await buildWhitelistProof(wallets, wallet);
  if (!proof) {
    return NextResponse.json({ gated: true, allowed: false, proof: [] });
  }
  const root = await buildWhitelistRoot(wallets);
  const rootHex = root ? toHex(root) : null;
  // Drift check. If the tree we just rebuilt does not hash to the root the
  // launch recorded at creation, this proof cannot verify on chain — say so
  // rather than handing back a proof that will fail in the wallet.
  if (launch.whitelistRoot && rootHex && launch.whitelistRoot !== rootHex) {
    console.error(
      "[whitelist/proof] membership drift for",
      mint,
      "stored",
      launch.whitelistRoot,
      "rebuilt",
      rootHex
    );
    return NextResponse.json(
      { gated: true, allowed: false, drift: true, proof: [] },
      { status: 409 }
    );
  }
  return NextResponse.json({
    gated: true,
    allowed: true,
    proof: proof.map((p) => toHex(p)),
    // Returned for diagnostics: a client can compare this against the root the
    // Market account actually stores to detect a membership set that has
    // drifted since creation (an entry edited after the root was signed can
    // never be reflected on chain — create_launch writes the root once).
    root: rootHex,
  });
}
