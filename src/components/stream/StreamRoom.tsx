"use client";

// Live spaces are audio-first. The AudioSpaceLayout handles per-host camera
// toggling — when a host turns their camera on, their tile expands into a
// video feed. There is no longer a separate "video room" mode.

import { useEffect, useRef, useState } from "react";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import "@livekit/components-styles";
import {
  AudioSpaceLayout,
  type PinMaxResponseInput,
} from "./AudioSpaceLayout";
import type { PinnedStateSnapshot } from "@/lib/pinned-state";
import type { UserBadge } from "@/components/org/BadgeIcon";
// Max AI chat overlay — opens when the user taps the Max co-host tile
// from inside the live room. StreamRoom owns the open-state here
// rather than AudioSpaceLayout because AudioSpaceLayout has multiple
// early-return branches (TRADE / PODCAST / AUDIO), and parking the
// modal at this layer guarantees it renders no matter which branch
// the layout takes.
// In-room cohost tap → drawer (was fullscreen MaxAIModal). The
// fullscreen modal lives at the sidebar entry; inside a live room
// the drawer feels right (matches ChatDrawer + PresalePanel chrome
// and keeps the audience grid visible above the slide-up panel).
import { MaxCoPilotDrawer } from "@/components/max/MaxCoPilotDrawer";
import { MaxStageChatDrawer } from "@/components/max/MaxStageChatDrawer";

interface HostInfo {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isCreator: boolean;
  badges?: UserBadge[];
}

interface PendingInvite {
  id: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface SpeakRequestRow {
  id: string;
  kind: "HAND" | "SPEAK";
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  isMine: boolean;
}

export interface StreamRoomProps {
  streamId: string;
  roomName: string;
  title: string;
  backgroundUrl: string | null;
  isHost: boolean;
  isCreator: boolean;
  initialHosts: HostInfo[];
  initialPendingInvites: PendingInvite[];
  initialSpeakRequests: SpeakRequestRow[];
  currentUser: {
    id: string;
    username: string;
    displayName?: string | null;
    /** Optional avatar URL — surfaced on the user's chat bubbles
     *  inside the MaxCoPilotDrawer. Undefined falls back to the
     *  Avatar component's initial-letter rendering. */
    avatarUrl?: string | null;
  };
  /** Stream creator's affiliate code + Solana wallet — shown in the
   *  host info panel so viewers can DM, follow, or send tips off-app. */
  hostReferralCode: string;
  hostWalletAddress: string | null;
  /** Stream creator's Ethereum receive address — shown in the host info
   *  panel below the Solana wallet. Optional. */
  hostEthereumAddress?: string | null;
  hostUsername: string;
  /** Per-stream charity wallet (Solana). Surfaced in the host info
   *  dropdown and offered as a Super Chat target. */
  charityWalletAddress: string | null;
  /** Whether the host has earned the gold verification check. */
  hostIsVerified: boolean;
  /** Affiliate badges the host wears. */
  hostBadges: { orgSlug: string; orgName: string; badgeUrl: string | null }[];
  initialHeartTotal: number;
  /** Snapshot of the live-room layout state (pinned tickers + the
   *  actually-pinned subset + in-video overlay + TRADE-mode token)
   *  pulled from `Stream.pinnedState` on the server. AudioSpaceLayout
   *  seeds its four useStates from this so a viewer who joins
   *  mid-stream sees the host's existing pins / overlay on first
   *  paint, instead of starting empty until the next host action.
   *  Always populated (the server uses `parsePinnedState` to coerce
   *  null / malformed columns into the empty shape). */
  initialPinnedState: PinnedStateSnapshot;
  /** Max AI Co-Pilot — set at create time by the stream's creator
   *  via the "Enable Co-Pilot (Max AI)" toggle on the new-space form.
   *  When true, Max joins as a co-host: SpacesView renders a special
   *  <MaxCoHostTile /> at the head of the audience grid, and tapping
   *  it opens the in-room MaxAIModal owned by this component. */
  coPilotEnabled?: boolean;
  /** Free-form intent the host seeded for Max in this space (max 500
   *  chars). Threaded through so future enhancements can scope Max's
   *  replies to the room's conversation. Not rendered in chrome. */
  coPilotContext?: string | null;
  /** Initial view-mode override — set by the server when the page
   *  was opened via the LaunchDetailModal bridge with `?mode=video`
   *  (→ "STAGE"), `?mode=audio` (→ "AUDIO"), or `?mode=trade`
   *  (→ "TRADE", the live trading room). When undefined,
   *  AudioSpaceLayout falls back to its built-in default ("AUDIO").
   *  Only honored on first render; subsequent realtime layout
   *  broadcasts can still change the mode. */
  initialViewMode?: "AUDIO" | "STAGE" | "TRADE";
  /** When true, the embedded MobileLiveLayout's in-room ActionBar
   *  is fully suppressed. The LaunchDetailModal sets this when it
   *  mounts StreamRoom inside its Voice Chat view — the modal owns
   *  its own permanent 5-button ActionBar across all view modes, so
   *  the in-room bar would otherwise double up at the bottom edge.
   *  Default false (the standalone /streams/[id] route never sets
   *  this and keeps the in-room bar). */
  suppressInRoomActionBar?: boolean;
}

export function StreamRoom({
  streamId,
  roomName,
  title,
  backgroundUrl,
  isHost,
  isCreator,
  initialHosts,
  initialPendingInvites,
  initialSpeakRequests,
  currentUser,
  hostReferralCode,
  hostWalletAddress,
  hostEthereumAddress,
  hostUsername,
  charityWalletAddress,
  hostIsVerified,
  hostBadges,
  initialHeartTotal,
  initialPinnedState,
  coPilotEnabled = false,
  coPilotContext = null,
  initialViewMode,
  suppressInRoomActionBar,
}: StreamRoomProps) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // In-room Max AI chat overlay state. Lifted here so the modal lives
  // outside AudioSpaceLayout's multi-branch returns and stays
  // available regardless of viewMode (TRADE / PODCAST / AUDIO).
  // MaxAIModal portals to <body> so its placement here in the tree
  // is purely organizational — the overlay paints above everything.
  const [maxChatOpen, setMaxChatOpen] = useState(false);

  // Pin-bridge between MaxCoPilotDrawer and AudioSpaceLayout.
  // AudioSpaceLayout owns the pinned-state + broadcaster, but the
  // drawer mounts at this level. On AudioSpaceLayout mount it
  // registers its handler into this ref via the
  // `registerPinMaxResponseHandler` prop; when the user picks
  // "Pin response" inside the drawer, we forward through the ref.
  // null when AudioSpaceLayout hasn't mounted yet (or has unmounted).
  const pinMaxResponseHandlerRef = useRef<
    ((msg: PinMaxResponseInput) => void) | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/streams/${streamId}/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asHost: isHost }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.token) setToken(d.token);
        else setError(d.error ?? "Failed to get token");
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [streamId, isHost]);

  // The token route answers gated rooms with a bare CODE. Printing it raw
  // gave anyone opening a shared /streams/[id] link a dead end reading
  // "Error: SUBSCRIBER_ONLY" — no explanation and no way forward, on the
  // room's canonical URL. Map the codes the route actually returns; anything
  // unrecognised still shows the raw value for debugging.
  if (error) {
    const friendly =
      error === "SUBSCRIBER_ONLY"
        ? "This space is for the host's subscribers."
        : error === "ACCESS_REQUEST_REQUIRED"
          ? "This space is request-only — ask the host for access to listen."
          : error === "TOKEN_GATE_FAILED"
            ? "You need the required token in your wallet to enter this space."
            : null;
    return (
      <div className="p-8 text-center">
        <p className="font-bold text-white">
          {friendly ? "Can't join this space" : "Couldn't join this space"}
        </p>
        <p className="mt-2 text-sm text-ink-400">{friendly ?? `Error: ${error}`}</p>
      </div>
    );
  }
  if (!token) return <div className="p-8 text-ink-400">Connecting…</div>;

  return (
    <>
      <LiveKitRoom
        token={token}
        serverUrl={process.env.NEXT_PUBLIC_LIVEKIT_URL}
        connect
        // Hosts come in muted; they choose to enable mic/cam in the action bar
        audio={false}
        video={false}
        data-lk-theme="default"
        // `h-full` (was `h-[calc(100vh-3.5rem)]`) — the LiveKitRoom
        // now fills whichever container it lands in. On mobile that's
        // the full-bleed wrapper at /streams/[id] (which itself sizes
        // to `100dvh - 3.5rem`); on desktop it's the centered phone-
        // frame overlay (520×min(960px,96vh)). Hard-coding the
        // viewport height made the live room overflow the desktop
        // modal frame and stretch off the visible area; `h-full`
        // delegates sizing to the parent and works in both contexts.
        className="h-full"
      >
        <RoomAudioRenderer />
        <AudioSpaceLayout
          streamId={streamId}
          title={title}
          backgroundUrl={backgroundUrl}
          isCreator={isCreator}
          isHost={isHost}
          initialHosts={initialHosts}
          initialPendingInvites={initialPendingInvites}
          initialSpeakRequests={initialSpeakRequests}
          currentUser={currentUser}
          hostReferralCode={hostReferralCode}
          hostWalletAddress={hostWalletAddress}
          hostEthereumAddress={hostEthereumAddress}
          hostUsername={hostUsername}
          charityWalletAddress={charityWalletAddress}
          hostIsVerified={hostIsVerified}
          hostBadges={hostBadges}
          initialHeartTotal={initialHeartTotal}
          initialPinnedState={initialPinnedState}
          initialViewMode={initialViewMode}
          coPilotEnabled={coPilotEnabled}
          coPilotContext={coPilotContext}
          onOpenMaxCoPilotChat={() => setMaxChatOpen(true)}
          // True only when the SHARED stage drawer is up (host /
          // cohost / speaker path). Listeners get the private
          // MaxCoPilotDrawer which keeps the action bar visible.
          // Used downstream to hide the in-room action bar so the
          // drawer's own composer + mic + minimize controls are
          // the only footer the user sees.
          stageChatOpen={isHost && maxChatOpen}
          // True only when the listener-side private MaxCoPilotDrawer
          // is up. Distinct from `stageChatOpen` because the co-pilot
          // drawer is supposed to keep the action bar visible — only
          // the live chat / host-info / super-chat peer drawers need
          // to coordinate. Downstream MobileLiveLayout unmounts the
          // ChatDrawer subtree while this is true so the co-pilot
          // (z-30) isn't obscured by the live chat (z-200).
          coPilotDrawerOpen={!isHost && maxChatOpen}
          // Modal embed flag — when the LaunchDetailModal mounts this
          // room inline (Voice Chat view), the modal already owns its
          // own permanent ActionBar; suppress the in-room one so we
          // don't double the chrome at the bottom edge.
          suppressInRoomActionBar={suppressInRoomActionBar}
          // AudioSpaceLayout registers its pin handler here on
          // mount. Receives null on unmount so a stale handler
          // can't be invoked by the drawer.
          registerPinMaxResponseHandler={(h) => {
            pinMaxResponseHandlerRef.current = h;
          }}
        />
      </LiveKitRoom>
      {/* Max AI Co-Pilot drawer — slides up from the bottom (40%
          top inset, like ChatDrawer / PresalePanel) when the user
          taps the MaxCoHostTile in the speaker grid. Hosts the
          awakening orb on top + a scrollable LLM-backed chat
          below. The drawer reads PortalRootContext so it mounts
          INSIDE the live-room frame on desktop instead of
          escaping to document.body. Only mounts when open;
          otherwise returns null and costs nothing.
          `coPilotContext` is room-scoped — the host seeded it
          at create time so Max's replies stay relevant to the
          conversation. */}
      {/* Stage members (host / cohost / speaker) get the SHARED
          MaxStageChatDrawer — every stage participant sees the
          same conversation, with realtime sync over the
          `stream:{id}:max-stage` Supabase channel. Sender
          identity (name + role) is server-resolved on every POST
          so Max addresses them properly in the multi-party
          context. Listeners hit the existing 1:1 private path
          below. Branch on `isHost` which is the on-stage flag
          (creator OR any current host-roster member). */}
      {isHost ? (
        <MaxStageChatDrawer
          open={maxChatOpen}
          onClose={() => setMaxChatOpen(false)}
          streamId={streamId}
          // THE stage surface. This mount is already inside the
          // `isHost ?` branch — the server-derived on-stage flag from
          // loadStreamRoomData (creator OR host-roster member) — so it
          // is the one place that may subscribe to the private
          // back-channel topic. The audience-facing mount in
          // LaunchDetailModal.tsx:1658 deliberately does not pass this.
          stageMember
          currentUser={{
            id: currentUser.id,
            username: currentUser.username,
            displayName: currentUser.displayName ?? null,
            avatarUrl: currentUser.avatarUrl ?? null,
          }}
          // Build the avatar lookup from the room's host roster so
          // user-message rows render speaker PFPs without
          // round-tripping to the server. Stage chat is stage-
          // only — every sender is in this map. Listeners' chat
          // path is the 1:1 drawer below.
          hostAvatarLookup={
            new Map(
              initialHosts.map((h) => [h.userId, h.avatarUrl ?? null])
            )
          }
          // Same pattern for org-affiliate badges (paid Δ chips +
          // founder gold check). The host roster is server-hydrated
          // with each member's `badges` array via
          // `getBadgesForUsers` in /streams/[id]/page.tsx, so every
          // stage sender's affiliations are already in memory — we
          // pivot the array to a userId-keyed map so MessageRow can
          // look them up in O(1) without re-fetching on every
          // realtime broadcast. Consistent with how MobileLiveLayout
          // renders host badges next to @handles elsewhere in the
          // room — if a user purchased an org affiliation, their
          // delta chip displays everywhere their identity does.
          hostBadgeLookup={
            new Map(
              initialHosts.map((h) => [h.userId, h.badges ?? []])
            )
          }
        />
      ) : (
        <MaxCoPilotDrawer
          open={maxChatOpen}
          onClose={() => setMaxChatOpen(false)}
          spaceContext={coPilotContext ?? null}
          // Surface the viewer's identity so their PFP renders on
          // user-side chat bubbles in the drawer.
          currentUserAvatarUrl={currentUser.avatarUrl ?? null}
          currentUserDisplayName={currentUser.displayName ?? null}
          currentUserUsername={currentUser.username}
          // Bridge to AudioSpaceLayout's pin handler. When the user
          // picks "Pin response" from a Max bubble's 3-dot menu, we
          // forward the message+question pair through the ref.
          // Falls back to no-op if AudioSpaceLayout hasn't mounted
          // yet (which shouldn't happen — the drawer can only open
          // while the layout is mounted — but defensive).
          onPinMaxResponse={(msg) => {
            pinMaxResponseHandlerRef.current?.(msg);
          }}
        />
      )}
    </>
  );
}
