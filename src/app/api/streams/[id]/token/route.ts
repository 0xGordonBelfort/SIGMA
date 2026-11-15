// Mint a LiveKit access token for the current user.
// In hybrid mode, this proxies to the standalone Express realtime server,
// which is the canonical token issuer. Falls back to local issuance if
// NEXT_PUBLIC_REALTIME_SERVER_URL or INTERNAL_API_KEY is unset (no
// service-role fallback — see src/lib/internalKey.ts).
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLiveKitToken } from "@/lib/livekit";
import { walletHoldsSplMint } from "@/lib/solana";
import { internalKey, internalUrl } from "@/lib/internalKey";
import {
  getCreatorSubSettings,
  getStreamSubscriberGates,
  isSubscriber,
} from "@/lib/creatorSubs";

const Schema = z.object({
  asHost: z.boolean().default(false),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id } = await params;
  // Malformed or invalid bodies are the client's fault — surface a 400
  // instead of letting the ZodError bubble up as an opaque 500.
  let asHost: boolean;
  try {
    ({ asHost } = Schema.parse(await req.json()));
  } catch {
    return NextResponse.json({ error: "INVALID_BODY" }, { status: 400 });
  }

  const stream = await prisma.stream.findUnique({
    where: { id },
    include: { hosts: true },
  });
  if (!stream) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  // An ENDED space is over for everyone. Minting here let a reopened stale
  // room (or a listener's reconnect after the host ended) bring a fresh
  // LiveKit room back up behind a space the app says has ended. The room
  // closes itself on its first read of the row; this keeps it off LiveKit
  // in the meantime.
  if (stream.status === "ENDED")
    return NextResponse.json({ error: "ENDED" }, { status: 409 });

  // ── BAN GATE — FIRST, AND ABOVE THE HOST CHECK ──────────────────────────
  // This is the choke point that makes a ban durable. Kicking someone only
  // drops the current LiveKit connection; without this they click rejoin and
  // this route hands them a fresh token half a second later.
  //
  // Deliberately ahead of every other gate, and NOT skipped for hosts:
  //   • ahead, because a banned user should be refused for being banned, not
  //     told to buy a subscription or connect a wallet first — and because a
  //     gate that runs after an on-chain balance check is a gate an attacker
  //     can make expensive.
  //   • not skipped for hosts, because banning is the only way to deal with a
  //     co-host who has gone rogue, and `hosts` is exactly the row a rogue
  //     co-host might still hold. The moderation route deletes the host row
  //     when it bans, so this is belt-and-braces for a row that was restored
  //     by some other path.
  // The creator is exempt: they cannot be banned from their own space (the
  // moderation route refuses to write such a row at all), and this makes a
  // corrupted row unable to lock an owner out of their own room.
  if (stream.creatorId !== user.id) {
    // ⚠️ THE try/catch IS NOT DEFENSIVE PADDING — it is a deliberate choice
    // about which way this gate degrades, and it is the ONLY place in this
    // route that swallows an error.
    //
    // This lookup runs on EVERY join. If it threw — a missing table in an
    // environment where the migration has not been applied yet, a pooler
    // blip, a failover — an unhandled rejection here would 500 the token
    // route and take down joining for EVERYONE, in every room, including
    // rooms with no bans at all. Weighed against that, a ban that goes
    // briefly unenforced during an infrastructure fault is the smaller harm:
    // "nobody is banned" is exactly the state this route was in before this
    // gate existed, and it is not a state an attacker can induce on demand.
    //
    // A found ban still refuses, loudly and unconditionally. Only the
    // INABILITY TO ASK is tolerated, and it is logged at error level so it
    // cannot pass unnoticed.
    try {
      const ban = await prisma.streamBan.findUnique({
        where: { streamId_userId: { streamId: stream.id, userId: user.id } },
        select: { reason: true },
      });
      if (ban) {
        return NextResponse.json(
          { error: "BANNED", reason: ban.reason ?? null },
          { status: 403 }
        );
      }
    } catch (e) {
      console.error(
        `[streams/token] ban check FAILED for stream=${stream.id} user=${user.id} — allowing the join. If this repeats, the StreamBan migration (prisma/sql/2026-08-15_stream_moderation.sql) has probably not been applied to this environment's database.`,
        e
      );
    }
  }

  const verifiedHost =
    stream.creatorId === user.id ||
    stream.hosts.some((h) => h.userId === user.id);

  // Privacy gate — for private spaces, only verified hosts and listeners
  // with an approved access request get a token (host approval writes
  // status PROMOTED, see requests/[reqId]/route.ts). Everyone else gets
  // a 403 with a clear code so the client can render the "Request
  // access" UI.
  if (stream.requestAccessRequired && !verifiedHost) {
    const approved = await prisma.speakRequest.findFirst({
      where: {
        streamId: stream.id,
        userId: user.id,
        kind: "SPEAK", // reused as ACCESS until a dedicated kind is added
        status: "PROMOTED",
      },
    });
    if (!approved) {
      return NextResponse.json(
        { error: "ACCESS_REQUEST_REQUIRED" },
        { status: 403 }
      );
    }
  }

  // Token gate — when set, the viewer's saved Solana wallet must hold ≥ 1
  // of the configured mint. Hosts skip this check. Currently only the
  // SOLANA_NFT chain is wired; ERC20 returns NOT_IMPLEMENTED so we don't
  // silently let anyone in.
  if ((stream as any).tokenGateEnabled && !verifiedHost) {
    const chain = (stream as any).tokenGateChain as string | null;
    const mint = (stream as any).tokenGateMint as string | null;
    if (!mint) {
      return NextResponse.json(
        { error: "TOKEN_GATE_MISCONFIGURED" },
        { status: 500 }
      );
    }
    // SOLANA_NFT — any positive balance grants entry.
    // SOLANA_SPL — must hold at least `tokenGateMinAmount` of the mint
    //              (defaults to 1 if creator forgot to set it).
    if (chain === "SOLANA_NFT" || chain === "SOLANA_SPL") {
      // BUG FIX: this used to check ONLY the legacy walletAddress —
      // holders whose tokens live in the embedded Sigma Wallet (the
      // wallet the app actually buys into) were locked out of gated
      // rooms. Resolve BOTH wallets and let any passing one grant
      // entry, exactly like the community gate
      // (checkCommunityAccessForUser in src/lib/communities/gate.ts).
      const wallets = [
        user.embeddedWalletAddress,
        user.walletAddress,
      ].filter((w): w is string => !!w);
      if (wallets.length === 0) {
        return NextResponse.json(
          { error: "TOKEN_GATE_NO_WALLET" },
          { status: 403 }
        );
      }
      const minAmount =
        chain === "SOLANA_SPL"
          ? Number((stream as any).tokenGateMinAmount) || 1
          : 1;
      let holds = false;
      for (const walletAddress of wallets) {
        if (
          await walletHoldsSplMint({ walletAddress, mintAddress: mint, minAmount })
        ) {
          holds = true;
          break;
        }
      }
      if (!holds) {
        return NextResponse.json(
          { error: "TOKEN_GATE_FAILED", mint, minAmount, chain },
          { status: 403 }
        );
      }
    } else if (
      chain === "BTC_INSCRIPTION" ||
      chain === "DOGE_INSCRIPTION" ||
      chain === "ERC20"
    ) {
      // Coming-soon placeholders — refuse cleanly so we never silently
      // grant access while the on-chain check isn't wired.
      return NextResponse.json(
        { error: "TOKEN_GATE_NOT_IMPLEMENTED", chain },
        { status: 501 }
      );
    } else {
      return NextResponse.json(
        { error: "TOKEN_GATE_UNKNOWN_CHAIN", chain },
        { status: 500 }
      );
    }
  }

  // Subscriber gate (creator subs, phase 3) — when the creator flagged
  // this room subscribers-only, only their ACTIVE/GRACE subscribers
  // (and hosts) get tokens. THE single enforcement choke point: every
  // join path mints its token here. Probe-gated: pre-migration the
  // column reads as off. 403 payload carries the creator + price so
  // the client can render the Subscribe CTA without extra round-trips.
  const subscriberGated = (
    await getStreamSubscriberGates([stream.id])
  ).has(stream.id);
  if (subscriberGated && !verifiedHost) {
    if (!(await isSubscriber(user.id, stream.creatorId))) {
      const [creator, settings] = await Promise.all([
        prisma.user.findUnique({
          where: { id: stream.creatorId },
          select: { username: true },
        }),
        getCreatorSubSettings(stream.creatorId),
      ]);
      return NextResponse.json(
        {
          error: "SUBSCRIBER_ONLY",
          creatorUsername: creator?.username ?? null,
          priceUsd: settings?.enabled ? settings.priceUsdCents / 100 : null,
        },
        { status: 403 }
      );
    }
  }

  // Token: hosts publish, viewers only subscribe.
  //
  // ── AND A FORCE-MUTED SPEAKER COMES BACK SILENT ────────────────────────
  // Without this clause a force-mute lasts exactly until the target presses
  // refresh: they still hold a StreamHost row, so `verifiedHost` is true and
  // this route would mint them a fresh publishing token, washing the mute
  // away. `mutedAt` is read from the SAME row the live projection derives
  // from (src/lib/streams/hostPermissions.ts), so the join-time gate and the
  // running-room state cannot disagree.
  //
  // The creator is exempt for the same reason they are exempt there: they
  // cannot be force-muted in their own space, so a stray row must never be
  // able to silence them.
  const forceMuted =
    stream.creatorId !== user.id &&
    stream.hosts.some((h) => h.userId === user.id && h.mutedAt != null);

  const allowPublish = asHost && verifiedHost && !forceMuted;

  // User metadata visible to all participants — avatar + displayName for rich UI
  const metadata = JSON.stringify({
    userId: user.id,
    avatarUrl: user.avatarUrl ?? null,
    displayName: user.displayName ?? null,
    isCreator: stream.creatorId === user.id,
  });

  // Optionally proxy to Express server. Both the URL and the shared secret
  // must be configured (and the URL must be https: or localhost in
  // production) — otherwise skip the proxy and issue locally, the same
  // known-quiet path as an unset NEXT_PUBLIC_REALTIME_SERVER_URL.
  const realtimeServer = internalUrl(
    process.env.NEXT_PUBLIC_REALTIME_SERVER_URL
  );
  const sidecarKey = internalKey();
  if (realtimeServer && sidecarKey) {
    try {
      const r = await fetch(`${realtimeServer}/livekit/token`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // INTERNAL_API_KEY only — the SUPABASE_SERVICE_ROLE_KEY fallback
          // is gone on both ends (see src/lib/internalKey.ts and
          // server/src/middleware/auth.ts). The service-role key bypasses
          // all row-level security and must never ride an HTTP header.
          "x-internal-key": sidecarKey,
        },
        body: JSON.stringify({
          identity: user.username,
          name: user.displayName ?? user.username,
          roomName: stream.roomName,
          canPublish: allowPublish,
          metadata,
        }),
      });
      if (r.ok) {
        const json = await r.json();
        return NextResponse.json({ token: json.token });
      }
    } catch {
      // Fall through to local issuance
    }
  }

  const token = await createLiveKitToken({
    identity: user.username,
    name: user.displayName ?? user.username,
    roomName: stream.roomName,
    canPublish: allowPublish,
    canSubscribe: true,
    // Data packets are a publisher capability too. Nothing in the app reads
    // the LiveKit data channel today (reactions/moderation ride the realtime
    // sidecar), so granting it to listeners only opened a spoofing surface
    // for whatever in-room feature adopts it first. If a listener-originated
    // data message is ever needed, validate the sender server-side rather
    // than re-widening this grant.
    canPublishData: allowPublish,
    metadata,
  });

  return NextResponse.json({ token });
}
