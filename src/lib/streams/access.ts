// Room access gate — the privacy / token-gate / subscriber-gate checks a
// caller must pass before it may read or write anything that belongs to a
// stream's room (chat transcript, message sends).
//
// POST /api/streams/[id]/token runs the same three gates inline before
// minting a LiveKit join token. Anything else that exposes room-private
// data has to run them too, otherwise a viewer who was 403'd out of the
// join can still reach the room's contents through the side door. Keep the
// two in sync: a gate added to the token route belongs here as well.
import "server-only";
import { prisma } from "@/lib/prisma";
import { walletHoldsSplMint } from "@/lib/solana";
import { getCreatorSubSettings, isSubscriber } from "@/lib/creatorSubs";

/** The fields of the current user the gates actually read. */
export interface StreamAccessViewer {
  id: string;
  walletAddress: string | null;
  embeddedWalletAddress: string | null;
}

export type StreamAccessResult =
  | { ok: true }
  | { ok: false; status: number; body: Record<string, unknown> };

const ALLOW: StreamAccessResult = { ok: true };

function deny(status: number, body: Record<string, unknown>): StreamAccessResult {
  return { ok: false, status, body };
}

/**
 * Resolve whether `viewer` may access room-private content of `streamId`.
 *
 * Error bodies + status codes mirror POST /api/streams/[id]/token so a
 * client can reuse one denial renderer across join and chat.
 *
 * `viewer` may be null: an UNGATED room stays readable without a session
 * (that is the existing contract for public spaces), while any gated room
 * refuses an anonymous caller with a 401.
 */
export async function checkStreamAccess(
  streamId: string,
  viewer: StreamAccessViewer | null
): Promise<StreamAccessResult> {
  const stream = await prisma.stream.findUnique({
    where: { id: streamId },
    select: {
      id: true,
      creatorId: true,
      requestAccessRequired: true,
      subscriberGateEnabled: true,
      tokenGateEnabled: true,
      tokenGateChain: true,
      tokenGateMint: true,
      tokenGateMinAmount: true,
      hosts: { select: { userId: true } },
    },
  });
  // Unknown stream — there is no gate to enforce. Callers that need a 404
  // decide that for themselves; denying here would change their contract.
  if (!stream) return ALLOW;

  const gated =
    stream.requestAccessRequired ||
    stream.tokenGateEnabled ||
    stream.subscriberGateEnabled;
  if (!gated) return ALLOW;

  if (!viewer) return deny(401, { error: "UNAUTHORIZED" });

  const verifiedHost =
    stream.creatorId === viewer.id ||
    stream.hosts.some((h) => h.userId === viewer.id);
  if (verifiedHost) return ALLOW;

  // Privacy gate — private spaces need an approved access request (host
  // approval writes status PROMOTED, see requests/[reqId]/route.ts).
  if (stream.requestAccessRequired) {
    const approved = await prisma.speakRequest.findFirst({
      where: {
        streamId: stream.id,
        userId: viewer.id,
        kind: "SPEAK", // reused as ACCESS until a dedicated kind is added
        status: "PROMOTED",
      },
      select: { id: true },
    });
    if (!approved) return deny(403, { error: "ACCESS_REQUEST_REQUIRED" });
  }

  // Token gate — the viewer's legacy OR embedded wallet must hold the
  // configured mint. Both are checked because holders buy into the
  // embedded Sigma Wallet, same as checkCommunityAccessForUser.
  if (stream.tokenGateEnabled) {
    const chain = stream.tokenGateChain;
    const mint = stream.tokenGateMint;
    if (!mint) return deny(500, { error: "TOKEN_GATE_MISCONFIGURED" });

    if (chain === "SOLANA_NFT" || chain === "SOLANA_SPL") {
      const wallets = [viewer.embeddedWalletAddress, viewer.walletAddress].filter(
        (w): w is string => !!w
      );
      if (wallets.length === 0) return deny(403, { error: "TOKEN_GATE_NO_WALLET" });
      const minAmount =
        chain === "SOLANA_SPL" ? Number(stream.tokenGateMinAmount) || 1 : 1;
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
        return deny(403, { error: "TOKEN_GATE_FAILED", mint, minAmount, chain });
      }
    } else if (
      chain === "BTC_INSCRIPTION" ||
      chain === "DOGE_INSCRIPTION" ||
      chain === "ERC20"
    ) {
      // Coming-soon placeholders — refuse cleanly so we never silently
      // grant access while the on-chain check isn't wired.
      return deny(501, { error: "TOKEN_GATE_NOT_IMPLEMENTED", chain });
    } else {
      return deny(500, { error: "TOKEN_GATE_UNKNOWN_CHAIN", chain });
    }
  }

  // Subscriber gate (creator subs, phase 3) — ACTIVE/GRACE subscribers
  // only. The 403 payload carries the creator + price so the client can
  // render the Subscribe CTA without extra round-trips.
  if (stream.subscriberGateEnabled) {
    if (!(await isSubscriber(viewer.id, stream.creatorId))) {
      const [creator, settings] = await Promise.all([
        prisma.user.findUnique({
          where: { id: stream.creatorId },
          select: { username: true },
        }),
        getCreatorSubSettings(stream.creatorId),
      ]);
      return deny(403, {
        error: "SUBSCRIBER_ONLY",
        creatorUsername: creator?.username ?? null,
        priceUsd: settings?.enabled ? settings.priceUsdCents / 100 : null,
      });
    }
  }

  return ALLOW;
}
