// GET /api/launchpad/{mint}/live-rooms
//
// "How many LIVE rooms are talking about this token, and is its creator
// among them?" — the backend for the two header bubbles on the expanded
// token view (the pulsating "Creator is Live" pill + the "N live now"
// secondary count).
//
// Source of truth: the StreamToken index (maintained off each host's
// pinnedState in PUT /api/streams/{id}/pinned-state). A token "counts" for
// a room because the HOST explicitly surfaced it (trade-mode token, in-video
// overlay, or a pinned ticker) — never via title parsing or chat scraping.
// We filter that index to streams whose status is LIVE.
//
// Query params:
//   • ?creator=<@handle|username>  (optional) — the token's creator. When
//     supplied, the response flags whether that creator is hosting one of
//     these live rooms (drives the "Creator is Live" pill + its click
//     target) and exposes `othersCount` (the count minus the creator's room).
//     Resolved with a TARGETED query, so it's correct even when the creator's
//     room is buried under many bigger rooms (not limited to the rooms slice).
//
// Response:
//   {
//     mint, count, othersCount,
//     byRole: { trade, overlay, pinned },   // accurate + unbounded
//     creatorLive, creatorStreamId,
//     rooms: [{ streamId, title, role, startedAt, host:{ id, username, displayName, avatarUrl } }]
//   }
//
// Counting semantics: a pinned ticker counts the same as the active trade
// token, so a room with a big pinned watchlist counts toward each pinned
// mint. `byRole` is returned so the UI can choose a stricter rule (e.g. only
// count `trade`+`overlay`) without a backend change.
//
// Public read (aggregate over PUBLIC live rooms) — mirrors /api/launchpad/live.

import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { listParticipantsCached } from "@/lib/streams/liveParticipantsCache";
import { isValidMintParam } from "@/lib/launchpad/mintParam";

export const dynamic = "force-dynamic";

// Cap the embedded room list (the header only needs the count + a small list
// for the click-through). count + byRole are computed separately so they stay
// accurate past the cap.
const MAX_ROOMS = 12;
type RoleKey = "trade" | "overlay" | "pinned";

// ⚠️ USE THE SHARED HELPER. This carried its own base58-only regex, so every
// Robinhood token — whose mint IS its 0x contract address — was rejected here
// and served EMPTY: no live rooms, ever, on chain 4663. Four sibling [mint]
// routes were moved onto the shared validator and this fifth one was missed,
// which is the one-of-N shape; the gate that claimed to cover it only ever read
// the validator's own definition and never a single caller.
//
// A bad mint still has zero rooms, so rejecting early is still worth doing — it
// just has to reject the right things.
function looksLikeMint(s: string): boolean {
  return isValidMintParam(s);
}

const EMPTY = (mint: string) => ({
  mint,
  count: 0,
  featuredCount: 0,
  othersCount: 0,
  totalListeners: 0,
  byRole: { trade: 0, overlay: 0, pinned: 0 } as Record<RoleKey, number>,
  creatorLive: false,
  creatorStreamId: null as string | null,
  rooms: [] as unknown[],
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ mint: string }> }
) {
  const { mint } = await params;
  const creatorParam = new URL(req.url).searchParams.get("creator");

  if (!mint || !looksLikeMint(mint)) {
    return NextResponse.json(EMPTY(mint ?? ""));
  }

  // Only count rooms that are LIVE right now. unique [streamId, mint]
  // guarantees ≤ 1 StreamToken row per live stream for this mint.
  // Typed, not inferred: a bare object literal widens `status` to `string`,
  // which the enum filter then rejects once it is spread into a where clause.
  const liveFilter: Prisma.StreamTokenWhereInput = {
    mint,
    stream: { status: "LIVE" },
  };

  try {
    const creatorHandle = creatorParam?.replace(/^@/, "").trim();

    // All five reads in parallel:
    //  • three per-role count()s (count + relation filter IS supported — we
    //    deliberately avoid groupBy-on-a-relation). Sum = the true total.
    //  • the display slice of rooms (newest first) with host info.
    //  • a TARGETED creator-is-live lookup, independent of the slice.
    // Shapes are INFERRED from the client now that it knows StreamToken —
    // the hand-written tuple this used to carry only existed to describe the
    // `prisma as any` results, and it silently rotted with the schema.
    const [tradeN, overlayN, pinnedN, rows, creatorRoom] = await Promise.all([
      prisma.streamToken.count({ where: { ...liveFilter, role: "TRADE" } }),
      prisma.streamToken.count({ where: { ...liveFilter, role: "OVERLAY" } }),
      prisma.streamToken.count({ where: { ...liveFilter, role: "PINNED" } }),
      prisma.streamToken.findMany({
        // The "N live now" bubble counts only rooms actively FEATURING the
        // token (the active trade-mode token or the in-video overlay) — pinned
        // tickers are excluded (too noisy when a host pins many tokens).
        where: { ...liveFilter, role: { in: ["TRADE", "OVERLAY"] } },
        select: {
          role: true,
          stream: {
            select: {
              id: true,
              title: true,
              startedAt: true,
              roomName: true,
              mode: true,
              creatorId: true,
              creator: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatarUrl: true,
                },
              },
            },
          },
        },
        orderBy: { stream: { startedAt: "desc" } },
        take: MAX_ROOMS,
      }),
      creatorHandle
        ? prisma.stream.findFirst({
            where: {
              status: "LIVE",
              creator: {
                username: { equals: creatorHandle, mode: "insensitive" },
              },
              // Pill fires only when the creator is actively featuring the
              // token (trade/overlay) — same rule as the "N live now" count,
              // so othersCount = featuredCount − 1 is always exact.
              streamTokens: { some: { mint, role: { in: ["TRADE", "OVERLAY"] } } },
            },
            select: { id: true },
            orderBy: { startedAt: "desc" },
          })
        : Promise.resolve(null),
    ]);

    const byRole: Record<RoleKey, number> = {
      trade: tradeN,
      overlay: overlayN,
      pinned: pinnedN,
    };
    // `count` = all roles (kept for completeness/debugging). `featuredCount`
    // = trade + overlay, which is the basis for the "N live now" bubble.
    const count = tradeN + overlayN + pinnedN;
    const featuredCount = tradeN + overlayN;

    // Live listener/viewer counts per room — pulled from LiveKit in parallel.
    // Through the shared TTL cache, NOT raw: this endpoint is polled every 30s
    // per mounted useLiveRooms (an open trade view mounts it more than once for
    // the same mint) and fans out up to MAX_ROOMS calls each time, so the raw
    // path multiplied LiveKit quota by concurrent viewers. The cache also
    // dedupes the in-flight promise, which is what collapses those duplicate
    // pollers into one call per room per TTL.
    // `listLiveKitParticipants` underneath is resilient (returns [] when
    // LiveKit is unreachable/unconfigured), so this degrades to 0 rather than
    // failing.
    const liveCounts = await Promise.all(
      rows.map((r) =>
        listParticipantsCached(r.stream.roomName)
          .then((p) => p.length)
          .catch(() => 0)
      )
    );

    const rooms = rows.map((r, i) => ({
      streamId: r.stream.id,
      // LiveKit room name — lets a client embed the host's live camera
      // (HostCameraPreview) when overriding an ad with the creator's live feed.
      roomName: r.stream.roomName,
      title: r.stream.title,
      role: r.role.toLowerCase() as RoleKey,
      startedAt: r.stream.startedAt,
      // "audio" | "video" — drives the bubble's mic/camera icon + label.
      media: r.stream.mode === "VIDEO" ? "video" : "audio",
      // Live headcount in the room right now.
      listeners: liveCounts[i],
      host: {
        id: r.stream.creator?.id ?? r.stream.creatorId,
        username: r.stream.creator?.username ?? null,
        displayName: r.stream.creator?.displayName ?? null,
        avatarUrl: r.stream.creator?.avatarUrl ?? null,
      },
    }));
    // Total live listeners across the featured rooms (the badge number).
    const totalListeners = liveCounts.reduce((a, b) => a + b, 0);

    // creatorLive comes from the targeted query — correct regardless of how
    // many other rooms outrank the creator's in the display slice.
    const creatorStreamId = creatorRoom?.id ?? null;
    const creatorLive = creatorStreamId !== null;
    // "N live now" = OTHER rooms featuring the token: featuredCount minus the
    // creator's own featured room (the pill already represents that one).
    const othersCount = creatorStreamId
      ? Math.max(0, featuredCount - 1)
      : featuredCount;

    return NextResponse.json({
      mint,
      count,
      featuredCount,
      othersCount,
      totalListeners,
      byRole,
      creatorLive,
      creatorStreamId,
      rooms,
    });
  } catch (e) {
    console.error("[launchpad/live-rooms] query failed:", e);
    return NextResponse.json(
      { error: "QUERY_FAILED", message: (e as Error).message },
      { status: 500 }
    );
  }
}
