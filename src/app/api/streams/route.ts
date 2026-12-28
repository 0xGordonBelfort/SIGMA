// List + create streams
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { generateRoomName } from "@/lib/utils";
import { fanoutGoLive } from "@/lib/notifications";
import { onStreamLive } from "@/lib/max/bot-lifecycle";
import { startStreamEgress } from "@/lib/streams/egress";
import { endOtherLiveStreamsForHost } from "@/lib/streams/endStream";
import { isAgentCreator } from "@/lib/launchpad/agent";
import {
  getCreatorSubSettings,
  setStreamSubscriberGate,
} from "@/lib/creatorSubs";
import { parsePinnedState } from "@/lib/pinned-state";
import { syncStreamTokens } from "@/lib/stream/streamTokens";
import { PUBLIC_USER_SELECT } from "@/lib/streams/publicUser";
import { rateLimit, rateLimited, SOCIAL_LIMITS } from "@/lib/rateLimit";

// Solana mints are base58, 32–44 chars. Guard before we index a tag.
function looksLikeMint(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}

export async function GET() {
  // ── PROJECT, NEVER `include` A WHOLE ROW ──
  // This used to be a bare `include`, which ships EVERY Stream scalar and
  // every StreamHost scalar to any caller. That published, for every live
  // stream:
  //   superChatReceiverWallet / charityWalletAddress — where a host's money
  //     is sent, and a ready-made target for a spoofed "pay here" message;
  //   coPilotContext — the host's private AI co-pilot instructions;
  //   egressId, roomName, pinnedState, recordingUrl — internal plumbing;
  //   and via `hosts: { include: … }`, StreamHost.mutedAt — who has been
  //     force-muted, for every live room at once.
  //
  // That last one is the sharp part, because the sibling route ALREADY says
  // so: GET /api/streams/[id] projects hosts explicitly and its comment
  // (streams/[id]/route.ts:30-34) states that an `include` there "would
  // publish 'who has been force-muted in this space' to anyone who can guess
  // a stream id". The reasoning was written down, and the directory route —
  // which needs no guessing at all, it lists every live stream — kept the
  // `include`.
  //
  // Check C before narrowing: GET /api/streams has ZERO in-app readers. The
  // only reference to this path is NewStreamComposer.tsx:1020, which is the
  // POST below; every live-directory consumer (LiveSpacesGrid,
  // LiveSpacesModule) reads /api/streams/live instead. So no rendered surface
  // can regress, and nothing in the UI moves.
  const streams = await prisma.stream.findMany({
    where: { status: "LIVE" },
    select: {
      id: true,
      title: true,
      description: true,
      mode: true,
      status: true,
      backgroundUrl: true,
      thumbnailUrl: true,
      hlsUrl: true,
      spaceType: true,
      peakListenerCount: true,
      recordingEnabled: true,
      requestAccessRequired: true,
      subscriberGateEnabled: true,
      superChatsEnabled: true,
      // The token gate is advertised on purpose — a viewer has to be able to
      // see what they must hold. The RECEIVER wallets are not part of that.
      tokenGateEnabled: true,
      tokenGateChain: true,
      tokenGateMint: true,
      tokenGateMinAmount: true,
      showTradingViewDefault: true,
      startedAt: true,
      scheduledFor: true,
      createdAt: true,
      creatorId: true,
      creator: { select: PUBLIC_USER_SELECT },
      // Same projection as streams/[id], and for the same stated reason:
      // mutedAt is moderation state and does not belong in a public list.
      hosts: {
        select: {
          id: true,
          streamId: true,
          userId: true,
          slot: true,
          joinedAt: true,
          leftAt: true,
          user: { select: PUBLIC_USER_SELECT },
        },
      },
    },
    orderBy: { startedAt: "desc" },
    take: 50,
  });

  // ── A GATED ROOM'S PLAYBACK URL DOES NOT BELONG IN A PUBLIC DIRECTORY ──
  // This route is unauthenticated and lists 50 rooms at a time, and it selects
  // hlsUrl. The by-id route was hardened to withhold that from callers outside
  // a room's gate; the directory was not, so the same live-video URL for a
  // private, token-gated or subscriber-only space was still one list request
  // away — which makes the by-id gate decorative for anyone willing to read
  // this response instead.
  //
  // The gate FLAGS stay, deliberately: a viewer has to be able to see what a
  // room requires in order to be asked for it, and the surrounding comment
  // already makes that distinction for the token gate. Only the playback URL
  // is withheld.
  //
  // Deliberately a FLAG CHECK, not checkStreamAccess: evaluating the real gate
  // costs a token-balance RPC per room per caller, which on a 50-row public
  // directory is the amplification the community-gate TTL exists to avoid.
  // Withholding on "is this room gated at all" needs no session and no RPC, and
  // for a gated room the answer is the same either way — the entitled viewer
  // gets the URL from the by-id route, which does run the real gate.
  const listed = streams.map((s) =>
    s.requestAccessRequired || s.subscriberGateEnabled || s.tokenGateEnabled
      ? { ...s, hlsUrl: null }
      : s
  );
  return NextResponse.json({ streams: listed });
}

const CreateSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  mode: z.enum(["VIDEO", "AUDIO"]).default("AUDIO"),
  scheduledFor: z.string().datetime().optional(),
  goLive: z.boolean().default(false),
  backgroundUrl: z.string().url().nullable().optional(),
  recordingEnabled: z.boolean().default(false),
  shareToTimeline: z.boolean().default(false),
  requestAccessRequired: z.boolean().default(false),
  superChatsEnabled: z.boolean().default(true),
  // Optional per-stream override; null/empty falls back to the creator's
  // personal wallet at receive time.
  superChatReceiverWallet: z
    .string()
    .min(32)
    .max(64)
    .nullable()
    .optional(),
  // Optional charity wallet — surfaced in the host info dropdown and
  // offered as a Super Chat target alongside the host's own wallet so
  // viewers can choose where their tip lands.
  charityWalletAddress: z
    .string()
    .min(32)
    .max(64)
    .nullable()
    .optional(),
  // Token gate — defaults to off. When on, tokenGateChain + tokenGateMint
  // are required server-side at join time. Only SOLANA_SPL is wired today
  // (Beta — covers NFTs, meme coins, utility tokens, etc); BTC_INSCRIPTION
  // / DOGE_INSCRIPTION / ERC20 are reserved placeholders. We still accept
  // the legacy "SOLANA_NFT" value so streams created before the rename keep
  // working — the token endpoint treats them the same as SOLANA_SPL.
  // Creator subscriptions (phase 3): flag the room subscribers-only.
  // Requires the creator's subs to be enabled; enforced at token time,
  // written via the raw-SQL bridge (pre-migration it can't be set).
  subscriberGateEnabled: z.boolean().default(false),
  tokenGateEnabled: z.boolean().default(false),
  tokenGateChain: z
    .enum([
      "SOLANA_NFT",
      "SOLANA_SPL",
      "BTC_INSCRIPTION",
      "DOGE_INSCRIPTION",
      "ERC20",
    ])
    .nullable()
    .optional(),
  tokenGateMint: z.string().min(32).max(64).nullable().optional(),
  // Minimum holder balance for SPL fungibles (in human-readable / UI units).
  // Ignored for NFTs — those gate on "any positive balance".
  tokenGateMinAmount: z.number().positive().nullable().optional(),
  // Max AI Co-Pilot — when true, Max joins the live room as a co-host
  // and the optional context blurb scopes his replies to this space
  // only. Empty / whitespace context normalizes to null at write time
  // so the row stays clean.
  coPilotEnabled: z.boolean().default(false),
  coPilotContext: z.string().max(1000).nullable().optional(),
  // When true AND a token is tagged, a /streams card/hero click opens the live
  // room in Trading View by default; otherwise it opens in Video/Audio.
  showTradingViewDefault: z.boolean().default(false),
  // Live Spaces tagging (from the launchpad token drawer's "+"). When tagMint
  // is present we surface this room under that token's Live Spaces (via the
  // StreamToken index) and record whether it's a Creator or Community space.
  // spaceType is a CLAIM — the handler only honors CREATOR after verifying the
  // host is the tagged token's actual creator.
  spaceType: z.enum(["CREATOR", "COMMUNITY"]).default("COMMUNITY"),
  tagMint: z.string().min(32).max(64).nullable().optional(),
  tagTicker: z.string().max(20).nullable().optional(),
  tagName: z.string().max(120).nullable().optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  // ── CREATE LIMIT ──
  // Rooms are free to create, and each one carries its OWN per-stream Max
  // cooldown — so an unlimited create endpoint is what let a single account
  // multiply its billable LLM spend by the number of rooms it opened. The
  // per-user budget in max/respond.ts closes that directly; this closes the
  // multiplier. convoCreate's shape (20 / 10 min) fits: generous for anyone
  // genuinely hosting, closed to a loop.
  const gate = await rateLimit(`stream:create:${user.id}`, SOCIAL_LIMITS.convoCreate);
  if (!gate.ok) return rateLimited(gate.retryAfterMs);

  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let data: z.infer<typeof CreateSchema>;
  try {
    data = CreateSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }
  // Subscribers-only rooms require the creator's subs to be enabled
  // (same rule as subscriber-only posts; also false pre-migration, so
  // the flag honestly can't be set before the rollout).
  if (data.subscriberGateEnabled) {
    const settings = await getCreatorSubSettings(user.id);
    if (!settings?.enabled) {
      return NextResponse.json(
        { error: "CREATOR_SUBS_NOT_ENABLED" },
        { status: 403 }
      );
    }
  }

  const tmpId = `s_${Date.now().toString(36)}`;
  const roomName = generateRoomName(tmpId);

  // Background resolution waterfall:
  //   1. Explicit upload from the new-space form (`data.backgroundUrl`).
  //   2. The creator's profile picture. Founder, 2026-12-27, of a room's
  //      card on the timeline: "if they don't put in a graphic the
  //      application will instantly use your profile picture."
  //   3. Their profile banner (`user.bannerUrl`), for an account that has
  //      one and no picture.
  //   4. null — surfaces the dark gradient fallback in the existing
  //      card / modal renderers.
  // Snapshotted at creation time on purpose: if the user later changes
  // their picture the existing space keeps the original look so cards
  // posted to followers' timelines stay visually stable.
  const resolvedBackgroundUrl =
    data.backgroundUrl?.trim() || user.avatarUrl?.trim() || user.bannerUrl?.trim() || null;

  // Max AI Co-Pilot extras — split out so the Prisma `data` object
  // can keep its inferred types for the existing columns. The `as
  // Record<string, unknown>` is a temporary bridge: once `npx prisma
  // generate` runs on the user's machine (or in CI), the Prisma
  // client knows about `coPilotEnabled` / `coPilotContext` as real
  // scalar fields and the bridge can be removed. Context is only
  // persisted when the toggle is on; whitespace normalizes to null.
  // ── Live Spaces tagging + Creator/Community validation ──
  // CREATOR is only a claim from the form — honor it ONLY when the host is
  // verifiably the tagged token's creator (isAgentCreator). Untagged spaces,
  // non-creators, and bad mints all fall back to COMMUNITY.
  const tagMint =
    data.tagMint && looksLikeMint(data.tagMint.trim())
      ? data.tagMint.trim()
      : null;
  let spaceType: "CREATOR" | "COMMUNITY" = "COMMUNITY";
  if (data.spaceType === "CREATOR" && tagMint) {
    const launch = await prisma.tokenLaunch
      .findUnique({
        where: { mint: tagMint },
        select: { createdById: true, creatorAddress: true },
      })
      .catch(() => null);
    if (launch && isAgentCreator(launch, user)) spaceType = "CREATOR";
  }

  // Seed pinnedState with the tagged token as the room's trade token so it
  // hydrates in-room AND indexes into StreamToken (→ counts under the token's
  // Live Spaces). Minimal object — live prices refresh in-room from the mint.
  const taggedPinnedState = tagMint
    ? {
        tradeToken: {
          ticker: (data.tagTicker?.trim() || tagMint.slice(0, 4)).toUpperCase(),
          name: data.tagName?.trim() || data.tagTicker?.trim() || "Token",
          address: tagMint,
          priceUsd: 0,
          change24h: 0,
          marketCapUsd: 0,
          athUsd: 0,
        },
      }
    : null;

  const coPilotExtras = {
    coPilotEnabled: data.coPilotEnabled,
    coPilotContext: data.coPilotEnabled
      ? data.coPilotContext?.trim() || null
      : null,
    spaceType,
    // Only meaningful with a tagged token — a content stream has no Trading View.
    showTradingViewDefault: !!tagMint && data.showTradingViewDefault,
    ...(taggedPinnedState ? { pinnedState: taggedPinnedState } : {}),
  } as Record<string, unknown>;

  const stream = await prisma.stream.create({
    data: {
      title: data.title,
      description: data.description,
      mode: data.mode,
      backgroundUrl: resolvedBackgroundUrl,
      recordingEnabled: data.recordingEnabled,
      requestAccessRequired: data.requestAccessRequired,
      superChatsEnabled: data.superChatsEnabled,
      superChatReceiverWallet:
        data.superChatReceiverWallet?.trim() || null,
      charityWalletAddress:
        data.charityWalletAddress?.trim() || null,
      tokenGateEnabled: data.tokenGateEnabled,
      tokenGateChain: data.tokenGateEnabled
        ? data.tokenGateChain ?? "SOLANA_NFT"
        : null,
      tokenGateMint: data.tokenGateEnabled
        ? data.tokenGateMint?.trim() || null
        : null,
      tokenGateMinAmount:
        data.tokenGateEnabled && data.tokenGateChain === "SOLANA_SPL"
          ? data.tokenGateMinAmount ?? null
          : null,
      scheduledFor: data.scheduledFor ? new Date(data.scheduledFor) : null,
      status: data.goLive ? "LIVE" : "SCHEDULED",
      startedAt: data.goLive ? new Date() : null,
      roomName,
      creatorId: user.id,
      hosts: {
        create: { userId: user.id, slot: 0 },
      },
      ...coPilotExtras,
    },
    include: { hosts: true },
  });

  // Subscribers-only flag — written via the raw-SQL bridge (the stale
  // client doesn't know Stream.subscriberGateEnabled). Pre-migration
  // the write refuses and the room stays public — consistent with the
  // create form never offering the option then.
  if (data.subscriberGateEnabled) {
    const marked = await setStreamSubscriberGate(stream.id, true);
    if (!marked) {
      console.warn(
        `[streams] subscriberGateEnabled column not migrated — stream ${stream.id} created public`
      );
    }
  }

  // Index the tagged token into StreamToken so the launchpad counts this room
  // under the token's Live Spaces the moment it's LIVE (the count endpoint
  // filters StreamToken by status=LIVE). Fire-and-forget: a failed index just
  // means the host re-tags in-room; it must not block stream creation.
  if (taggedPinnedState) {
    syncStreamTokens(
      prisma,
      stream.id,
      parsePinnedState(taggedPinnedState)
    ).catch((e) => console.error("[create-stream] streamToken tag failed", e));
  }

  // Auto-share to timeline as a Post when requested OR whenever the stream
  // is actually starting LIVE — going live is a real event followers want
  // to see, so we don't make it opt-in. Scheduled streams still respect the
  // share-to-timeline toggle so creators can quietly test scheduling.
  if (data.shareToTimeline || data.goLive) {
    await prisma.post
      .create({
        data: {
          authorId: user.id,
          // Body is optional — the rendered card reads from the Stream.
          body: null,
          type: "TEXT",
          streamId: stream.id,
        },
      })
      .catch((e) => console.error("[share-to-timeline] post create failed", e));
  }

  // FOLLOW_LIVE notification fanout — only when actually starting the space.
  if (data.goLive) {
    // Enforce one live space per account: supersede any other still-LIVE stream
    // for this host (stale/ghost rows) so the /streams dedupe can't surface one
    // — e.g. a video row with no hlsUrl — instead of this new space. Awaited (a
    // fast DB flip); its egress/bot teardown runs fire-and-forget inside.
    await endOtherLiveStreamsForHost({
      creatorId: user.id,
      exceptStreamId: stream.id,
    });
    fanoutGoLive({ creatorId: user.id, streamId: stream.id }).catch(() => {});
    // Spawn Max-bot if this stream went LIVE on creation AND
    // coPilotEnabled is true. Fire-and-forget — see the goLive
    // hook in /api/streams/[id]/route.ts for the same pattern.
    onStreamLive({
      streamId: stream.id,
      roomName: stream.roomName,
      coPilotEnabled: stream.coPilotEnabled,
    }).catch(() => {});
    // Start the live HLS egress for VIDEO spaces so /streams cards get a live
    // per-card preview. No-op for AUDIO + when egress isn't provisioned.
    // Fire-and-forget — egress must not block the room going LIVE.
    startStreamEgress({
      streamId: stream.id,
      roomName: stream.roomName,
      mode: stream.mode,
    }).catch(() => {});
  }

  return NextResponse.json({ stream });
}
