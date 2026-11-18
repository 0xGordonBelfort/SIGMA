// /api/launchpad/live — Prisma-backed feed endpoint for /dex and
// /launchpad. Returns the live + presale launch lists in the shape
// the FakeSigmaLaunch UI types expect, so the layout components
// don't need to change.
//
// Query params:
//   • ?kind=fair    → only FAIR_LAUNCH rows (default for /dex)
//   • ?kind=presale → only PUMP_MAX presales
//   • (omit)        → both, merged
//   • ?handover=<mint>,<mint>,… → ONLY the handover flags for those mints
//     (at most 100): `{ handedOver: { [mint]: true | false | null } }`; a
//     mint that is not one of our Solana launches is null, never read. The
//     Terminal board's rows ask this once per page of rows, so a Split
//     popover knows a handed-over coin before anyone hovers it.
//
// HANDED OVER (fee sharing, 2026-11-17). Every Solana row's `features` carries
// `handedOver`: true when the launchpad's ["creator_handoff", mint] record
// exists — from then on the chain pays the whole creator leg to a fee sharing
// list, and the row's stored split describes the launch as CREATED, not what
// it pays. null when the chain did not answer in time (readHandoverFlags
// fails soft and never holds the feed up) or the row is not on Solana. A
// consumer that describes the split must not print it for `true`, and should
// not assert it for `null`.
//
// Behavior on empty/missing pool: returns `{ launches: [] }` with
// 200. The caller (server page) falls back to the fake static data
// only when there are zero on-chain launches AND the env flag
// `LAUNCHPAD_FALLBACK_FAKE=1` is set. Keeps prod from accidentally
// shipping fake tokens.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { serializeForCard } from "@/lib/launchpad/serialize";
import { ROBINHOOD_NETWORK_FILTER } from "@/lib/launchpad/evmNetwork";
import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import { readHandoverFlags } from "@/lib/feeSharing/handoverFlags";
import type { TokenLaunchKind, TokenLaunchStatus } from "@prisma/client";

export const dynamic = "force-dynamic";

/** The most the launch feed waits on the handover read (see below). */
const FEED_HANDOVER_BUDGET_MS = 300;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const kind = searchParams.get("kind"); // "fair" | "presale" | null

  const handoverParam = searchParams.get("handover");
  if (handoverParam !== null) {
    const mints = [...new Set(handoverParam.split(",").map((m) => m.trim()).filter(Boolean))];
    if (mints.length > 100) {
      return NextResponse.json({ error: "TOO_MANY_MINTS", message: "At most 100 mints." }, { status: 400 });
    }
    // Only OUR Solana launches are read: any other string answers null with
    // no RPC call, so this unauthenticated mode cannot be used to drive
    // arbitrary reads through the server's key-bearing endpoint.
    const answer: Record<string, boolean | null> = Object.fromEntries(mints.map((m) => [m, null]));
    try {
      const ours = await prisma.tokenLaunch.findMany({
        where: { mint: { in: mints }, chain: "solana" },
        select: { mint: true },
      });
      const flags = await readHandoverFlags(ours.map((r) => r.mint));
      for (const [m, v] of flags) answer[m] = v;
    } catch (e) {
      console.warn("[launchpad/live] handover lookup failed:", e instanceof Error ? e.message : e);
    }
    return NextResponse.json({ handedOver: answer });
  }

  // Filter map — different surface, different status set:
  //   • /dex shows status=LIVE | GRADUATED (graduated tokens still
  //     trade, just from the locked LP rather than the curve).
  //   • /launchpad shows status=PENDING | LIVE for presales (so the
  //     creator sees their pending launch render optimistically).
  let where:
    | { kind: TokenLaunchKind; status: { in: TokenLaunchStatus[] } }
    | { status: { in: TokenLaunchStatus[] } };
  if (kind === "fair") {
    where = {
      kind: "FAIR_LAUNCH",
      status: { in: ["LIVE", "GRADUATED"] },
    };
  } else if (kind === "presale") {
    // Presales are hidden app-wide while PRESALES_SURFACED is false
    // (presaleSurface.ts): the dedicated list answers empty, not hidden rows.
    if (!PRESALES_SURFACED) return NextResponse.json({ launches: [] });
    where = {
      kind: "PUMP_MAX",
      status: { in: ["PENDING", "LIVE"] },
    };
  } else if (!PRESALES_SURFACED) {
    // The merged feed minus PUMP_MAX while presales are hidden — 22 callers
    // merge this list, so a presale here would resurface on every one of them.
    where = {
      kind: "FAIR_LAUNCH",
      status: { in: ["PENDING", "LIVE", "GRADUATED"] },
    };
  } else {
    where = {
      status: { in: ["PENDING", "LIVE", "GRADUATED"] },
    };
  }

  try {
    const rows = await prisma.tokenLaunch.findMany({
      // The kind/status map above, plus: only the Robinhood rows of the ACTIVE
      // network (src/lib/launchpad/evmNetwork.ts) — beta and production share
      // the table. Solana rows pass untouched. Copied into a mutable array
      // because the fragment is `as const` and Prisma's `OR` is typed mutable.
      where: { ...where, AND: [{ OR: [...ROBINHOOD_NETWORK_FILTER.OR] }] },
      orderBy: [
        // Volume desc primarily — gainers and high-flow tokens float
        // to the top of /dex. createdAt as a stable secondary key.
        { volume24hUsd: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
      // Its PRESENCE is `features.marketing` — nothing on TokenLaunch itself
      // records an allocation, so without this include serializeForCard can
      // only say false. useDexRows joins the DEX screener's rows to THIS
      // payload by mint, so a real Marketing Allocation launch read as "no
      // allocation" there while the Terminal board (which includes it) showed
      // the Megaphone for the same mint. Spec §6.1: one data path, one answer.
      //
      // `community.chatEnabled` beside it (review fix, 2026-10-17): the
      // creator's chat toggle reaches the card as `chatEnabled` only when the
      // relation is loaded (serializeForCard), and TradeViewV2 opened by a
      // screener row offered "Join community" into a chat the creator turned
      // off. Loaded, a chat-off token's view offers the community page.
      include: {
        marketingCampaign: { select: { id: true } },
        community: { select: { chatEnabled: true } },
        // The creator's account (serializeForCard → creatorUsername /
        // creatorAvatarUrl): without it a ticket opened from this payload
        // could only show the creator WALLET, never their @handle.
        createdBy: { select: { username: true, avatarUrl: true } },
      },
    });
    const cards = rows.map(serializeForCard);
    // A short budget: the feed waits at most FEED_HANDOVER_BUDGET_MS for the
    // chain; a read still out keeps going and fills the cache for the next
    // request, and its rows say null (unknown) meanwhile.
    const flags = await readHandoverFlags(
      cards.filter((c) => c.chain === "solana").map((c) => c.mint),
      { timeoutMs: FEED_HANDOVER_BUDGET_MS }
    );
    return NextResponse.json({
      launches: cards.map((c) => ({
        ...c,
        features: { ...c.features, handedOver: c.chain === "solana" ? (flags.get(c.mint) ?? null) : null },
      })),
    });
  } catch (e) {
    console.error("[launchpad/live] query failed:", e);
    return NextResponse.json(
      // Generic text only — the raw Prisma message is internal detail an
      // anonymous caller has no business reading (it is logged above).
      { error: "QUERY_FAILED", message: "Could not load launches." },
      { status: 500 }
    );
  }
}

// `serializeForCard` lives in `@/lib/launchpad/serialize` so the
// /dex + /launchpad server components can import it too — Next.js
// route files can only export specific named handlers (POST, GET,
// etc.) so we can't host the helper here.
