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

type State =
  | { phase: "loading" }
  | { phase: "connected"; token: string }
  | { phase: "blocked"; note: string | null };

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

export function LiveKitAudioWrapper({
  streamId,
  children,
}: {
  streamId: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<State>({ phase: "loading" });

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
        else setState({ phase: "blocked", note: noteForError(d?.error ?? "") });
      })
      .catch(() => {
        if (!cancelled) setState({ phase: "blocked", note: null });
      });
    return () => {
      cancelled = true;
    };
  }, [streamId]);

  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL;

  if (state.phase !== "connected" || !serverUrl) {
    return (
      <div className="relative h-full">
        {children}
        {state.phase === "blocked" && state.note && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold text-white backdrop-blur">
            {state.note}
          </div>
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
