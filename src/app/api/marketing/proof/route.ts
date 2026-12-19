// GET /api/marketing/proof?ticker=<ticker>&wallet=<address>
//     (or ?hashtag=<hashtag>&wallet=<address> — 2026-10-17, additive)
//
// The merkle leaf + proof a wallet hands to `claim` (spec §2.3/§2.5):
//   { version, root, points, proof: hex[], totalPoints, participantCount,
//     index, published, publishedTx }
// or 404 NOT_IN_SNAPSHOT when the wallet has no leaf in the latest snapshot.
//
// Public and unauthenticated, like /api/launchpad/whitelist/proof and for the
// same reason: a proof is derivable by anyone holding the leaf set and proves
// nothing by itself — the program re-verifies it against the root it stores.
// Rate-limited per SOURCE only; `ticker` and `wallet` are caller-chosen, so a
// bucket keyed on either would let one client 429 a real claimant's proof.
//
// WHICH SNAPSHOT
// The chain pays against the root publish_snapshot last wrote, so the LATEST
// PUBLISHED row (publishedTx set) is the one a claim needs. The poll also
// writes rows it could not publish (no authority key configured); when no row
// was ever published the newest such row is returned with `published: false`
// so the panel can say "snapshot built, not yet on chain" instead of showing
// a Claim that must fail.
//
// The tree is REBUILT from the stored leaves with the same builder the poll
// used (src/lib/marketing/merkle.ts), and the rebuilt root is checked against
// the stored one — a mismatch is answered 409 DRIFT rather than handing back
// a proof the program will reject.
//
// FOUNDER-CURATED (2026-10-17, docs/pre-launch-marketing-2026-10-17.md §3.5)
// rows are written by the curated record (the dashboard, the composer, and
// every poll run — review [6]) only when the chain's root is the tree of the
// founder's slices, so the leaf `points` is the slice in bps of supply and
// `totalPoints` the allocation's own total_points (its bps) — exactly what
// claim_marketing_v2 verifies and divides by. WHICH row differs (review
// [6]): the founder signs its own publishes, and a record can land late, out
// of order, or without the signature it could not find — so "the newest row
// with publishedTx" can be a root the chain no longer holds, and a row
// without one can be the root it does. A curated proof is therefore served
// from the row whose root IS the chain's root, read from the allocation now;
// none → 404 NOT_RECORDED (published on chain, not yet recorded — the next
// poll records it); an RPC failure → 503 CHAIN_UNREADABLE, never a guess at
// a root the claim would be refused against. The rebuilt-root check below
// covers both modes.
//
// Node runtime: node:crypto (SHA-256) + Prisma.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { rateLimit, rateLimited } from "@/lib/rateLimit";
import { normalizeTicker, preLaunchSchemaReady } from "@/lib/marketing/campaigns";
import { readAllocation } from "@/lib/marketing/onchain/solana";
import { normalizeHashtag } from "@/lib/marketing/hashtag";
import { buildTree, leafEvm, leafSolana, toHex } from "@/lib/marketing/merkle";
import type { MarketingChain, SnapshotProof } from "@/lib/marketing/types";
import { canonicalAddress, isValidAddressFor } from "@/lib/wallets/chains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMarketingChain(c: string): c is MarketingChain {
  return c === "solana" || c === "robinhood";
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawTicker = searchParams.get("ticker")?.trim();
  const rawHashtag = searchParams.get("hashtag")?.trim();
  const rawWallet = searchParams.get("wallet")?.trim();
  if ((!rawTicker && !rawHashtag) || !rawWallet) {
    return NextResponse.json({ error: "MISSING_PARAMS" }, { status: 400 });
  }
  // A hashtag wins when both are sent — it is the campaign's key now.
  const hashtag = rawHashtag ? normalizeHashtag(rawHashtag) : null;
  const ticker = !rawHashtag && rawTicker ? normalizeTicker(rawTicker) : null;
  // Loose length bound before the chain is known; the per-chain format check
  // below is the real gate. Keeps a garbage string out of the campaign lookup.
  if ((!ticker && !hashtag) || rawWallet.length > 64) {
    return NextResponse.json({ error: "BAD_PARAMS" }, { status: 400 });
  }
  const label = hashtag ? `#${hashtag}` : ticker;

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const gate = await rateLimit(`marketing:proof:ip:${ip}`, { max: 120, windowMs: 60_000 });
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Before prisma/sql/2026-10-17-pre-launch-marketing.sql is applied no
  // campaign can hold a hashtag or a mode (the columns do not exist) —
  // NOT_FOUND for a hashtag, and every ticker row is what it was: farmed.
  const ready = await preLaunchSchemaReady();
  const select = { id: true, chain: true, mint: true } as const;
  const found = hashtag
    ? ready
      ? await prisma.marketingCampaign.findUnique({ where: { hashtag }, select: { ...select, mode: true } })
      : null
    : ready
      ? await prisma.marketingCampaign.findUnique({ where: { ticker: ticker as string }, select: { ...select, mode: true } })
      : await prisma.marketingCampaign.findUnique({ where: { ticker: ticker as string }, select });
  if (!found) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const campaign = { ...found, mode: "mode" in found ? found.mode : ("OPEN" as const) };
  if (!isMarketingChain(campaign.chain)) {
    return NextResponse.json({ error: "UNSUPPORTED_CHAIN" }, { status: 400 });
  }
  const chain = campaign.chain;
  const wallet = canonicalAddress(chain, rawWallet);
  if (!isValidAddressFor(chain, wallet)) {
    return NextResponse.json({ error: "BAD_WALLET" }, { status: 400 });
  }

  const snapSelect = { id: true, version: true, root: true, totalPoints: true, participantCount: true, publishedTx: true } as const;
  // Founder-curated: the row whose root the chain holds (header). The chain
  // holding it IS the publish, so it is served as published even when its
  // signature was never found.
  let chainHolds = false;
  let snapshot: { id: string; version: number; root: string; totalPoints: bigint; participantCount: number; publishedTx: string | null } | null;
  if (campaign.mode === "CURATED" && chain === "solana" && campaign.mint) {
    let chainRoot: string | null;
    try {
      const r = await readAllocation(campaign.mint);
      chainRoot = r && r.allocation.snapshotVersion > 0 ? r.allocation.snapshotRoot : null;
    } catch (e) {
      console.error(`[marketing/proof] ${label}: allocation read failed:`, e instanceof Error ? e.message : e);
      return NextResponse.json({ error: "CHAIN_UNREADABLE" }, { status: 503 });
    }
    if (!chainRoot) return NextResponse.json({ error: "NO_SNAPSHOT" }, { status: 404 });
    snapshot = await prisma.marketingSnapshot.findFirst({
      where: { campaignId: campaign.id, root: chainRoot },
      orderBy: { version: "desc" },
      select: snapSelect,
    });
    if (!snapshot) return NextResponse.json({ error: "NOT_RECORDED" }, { status: 404 });
    chainHolds = true;
  } else {
    snapshot =
      (await prisma.marketingSnapshot.findFirst({
        where: { campaignId: campaign.id, publishedTx: { not: null } },
        orderBy: { version: "desc" },
        select: snapSelect,
      })) ??
      (await prisma.marketingSnapshot.findFirst({
        where: { campaignId: campaign.id },
        orderBy: { version: "desc" },
        select: snapSelect,
      }));
  }
  if (!snapshot) return NextResponse.json({ error: "NO_SNAPSHOT" }, { status: 404 });

  const rows = await prisma.marketingSnapshotLeaf.findMany({
    where: { snapshotId: snapshot.id },
    select: { wallet: true, points: true, index: true },
    orderBy: { index: "asc" },
  });
  if (rows.length === 0) {
    // A snapshot row with no leaves cannot be rebuilt; say so, do not 404 as
    // "not in snapshot" — that would tell a participant they were left out.
    console.error(`[marketing/proof] snapshot ${snapshot.id} (${label} v${snapshot.version}) has no leaves`);
    return NextResponse.json({ error: "SNAPSHOT_EMPTY" }, { status: 409 });
  }

  let tree;
  try {
    tree = buildTree(rows.map((r) => (chain === "solana" ? leafSolana(r.wallet, r.points) : leafEvm(r.wallet, r.points))));
  } catch (err) {
    console.error(`[marketing/proof] rebuild failed for ${label} v${snapshot.version}:`, err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "SNAPSHOT_CORRUPT" }, { status: 409 });
  }
  const rootHex = toHex(tree.root);
  if (rootHex !== snapshot.root) {
    console.error(`[marketing/proof] drift for ${label} v${snapshot.version}: stored ${snapshot.root} rebuilt ${rootHex}`);
    return NextResponse.json({ error: "DRIFT" }, { status: 409 });
  }

  // Look up by BYTES, not by string: an EVM address stored checksummed and
  // queried lowercase is the same leaf.
  const probe = chain === "solana" ? leafSolana(wallet, 0n) : leafEvm(wallet, 0n);
  const index = tree.indexOf(probe.wallet);
  if (index < 0) return NextResponse.json({ error: "NOT_IN_SNAPSHOT" }, { status: 404 });
  const leaf = tree.leaves[index]!;

  const body: SnapshotProof & { index: number; published: boolean; publishedTx: string | null; chain: MarketingChain } = {
    version: snapshot.version,
    root: rootHex,
    points: leaf.points.toString(),
    proof: tree.proofFor(index).map(toHex),
    totalPoints: snapshot.totalPoints.toString(),
    participantCount: snapshot.participantCount,
    index,
    published: chainHolds || snapshot.publishedTx !== null,
    publishedTx: snapshot.publishedTx,
    chain,
  };
  return NextResponse.json(body);
}
