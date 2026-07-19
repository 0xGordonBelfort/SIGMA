"use client";

// LiveKitAudioWrapper — adds REAL remote audio to the Voice Chat tab without
// rebuilding the room. It fetches a listener token for the stream, mounts a
// minimal <LiveKitRoom> (publish off) + <RoomAudioRenderer/>, and renders
// `children` (the existing SigmaVoiceCenter grid) inside it — so the designed UI
// stays and only the audio transport is added (mirrors StreamRoom's connect
// recipe, minus the heavy AudioSpaceLayout).
//
// Not-connected cases render the grid VISUAL-ONLY (no room mount):
//   • real access/gate block (401/403) → a soft "sign in / request access /
//     hold the token to listen" note over the grid.
//   • demo or not-found stream id (404) / transient error / LiveKit url unset →
//     silent visual grid (no scary note — demo cards have no real room).
//
// Mount this ONLY while the voice tab is active so switching tabs / closing the
// modal unmounts <LiveKitRoom> → disconnects. The token fetch is guarded with a
// cancelled flag so a late resolve after unmount never sets state.
import { useEffect, useState, type ReactNode } from "react";
import { LiveKitRoom, RoomAudioRenderer } from "@livekit/components-react";
import "@livekit/components-styles";
import { Lock } from "lucide-react";
import { CreatorSubscribeModal } from "@/components/creator-subs/CreatorSubscribeModal";

type State =
  | { phase: "loading" }
  | { phase: "connected"; token: string }
  | {
      phase: "blocked";
      note: string | null;
      /** SUBSCRIBER_ONLY — the creator's username for the Subscribe
       *  CTA overlay (creator subs, phase 3). */
      subscribeTo?: string | null;
      priceUsd?: number | null;
    };

/** Map a token-endpoint error code to a viewer-facing CTA, or null to stay
 *  silent (not-found / demo / transient — the grid just shows muted). */
function noteForError(code: string): string | null {
  switch (code) {
    case "UNAUTHORIZED":
      return "Sign in to listen";
    case "ACCESS_REQUEST_REQUIRED":
      return "Request access to listen";
    case "TOKEN_GATE_NO_WALLET":
    case "TOKEN_GATE_FAILED":
      return "Hold the token to listen";
    default:
      return null;
  }
}

/** The subscribers-only lock overlay — blurred cover + lock card +
 *  Subscribe CTA. Exported so the dev preview gallery can render the
 *  exact production overlay over a mock room cover. */
export function SubscriberGateOverlay({
  username,
  priceUsd,
  onSubscribeClick,
}: {
  username: string;
  priceUsd: number | null;
  onSubscribeClick: () => void;
}) {
  return (
    <div className="absolute inset-0 z-30 bg-black/55 backdrop-blur-md rounded-[inherit] flex flex-col items-center justify-center gap-2.5 px-6 text-center">
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-green-400/50 bg-green-400/10 text-green-300">
        <Lock size={17} />
      </span>
      <div className="text-[14px] font-extrabold text-white">
        Subscribers-only live room
        {priceUsd != null && (
          <span className="text-green-300"> · ${priceUsd}/mo</span>
        )}
      </div>
      <p className="text-[12px] text-ink-300 max-w-[32ch]">
        @{username} streams this room for their subscribers.
      </p>
      <button
        type="button"
        onClick={onSubscribeClick}
        className="h-9 px-4 rounded-full bg-green-500 hover:bg-green-400 text-black text-[13px] font-extrabold transition active:scale-[0.97]"
      >
        Subscribe to @{username}
      </button>
    </div>
  );
}

export function LiveKitAudioWrapper({
  streamId,
  children,
}: {
  streamId: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<State>({ phase: "loading" });
  // Bumped after a successful subscribe so the token fetch re-runs and
  // the room connects without a manual reload.
  const [retryNonce, setRetryNonce] = useState(0);
  const [subModalOpen, setSubModalOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState({ phase: "loading" });
    fetch(`/api/streams/${streamId}/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asHost: false }),
    })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (ok && d?.token) setState({ phase: "connected", token: d.token });
        else if (d?.error === "SUBSCRIBER_ONLY") {
          // Subscriber-gated room — full lock overlay with the
          // Subscribe CTA rather than a passive note.
          setState({
            phase: "blocked",
            note: null,
            subscribeTo: d.creatorUsername ?? null,
            priceUsd: d.priceUsd ?? null,
          });
        } else {
          setState({ phase: "blocked", note: noteForError(d?.error ?? "") });
        }
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "blocked", note: null });
      });
    return () => {
      cancelled = true;
    };
  }, [streamId, retryNonce]);

  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  if (state.phase !== "connected" || !serverUrl) {
    const subscribeTo =
      state.phase === "blocked" ? state.subscribeTo ?? null : null;
    return (
      <div className="relative h-full">
        {children}
        {state.phase === "blocked" && state.note && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold text-white backdrop-blur">
            {state.note}
          </div>
        )}
        {/* Subscriber gate — blurred cover over the room visual + the
            lock card w/ Subscribe CTA (the gated-post wall's sibling). */}
        {subscribeTo && (
          <>
            <SubscriberGateOverlay
              username={subscribeTo}
              priceUsd={state.phase === "blocked" ? state.priceUsd ?? null : null}
              onSubscribeClick={() => setSubModalOpen(true)}
            />
            <CreatorSubscribeModal
              creator={{ username: subscribeTo }}
              open={subModalOpen}
              onClose={() => setSubModalOpen(false)}
              onSubscribed={() => {
                setSubModalOpen(false);
                setRetryNonce((n) => n + 1); // re-mint the token → join
              }}
            />
          </>
        )}
      </div>
    );
  }

  return (
    <LiveKitRoom
      token={state.token}
      serverUrl={serverUrl}
      connect
      // Listener: subscribe to remote audio only, never publish.
      audio={false}
      video={false}
      className="h-full"
    >
      <RoomAudioRenderer />
      {children}
    </LiveKitRoom>
  );
}
