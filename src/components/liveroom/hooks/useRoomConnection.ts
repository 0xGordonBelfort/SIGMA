"use client";

// useRoomConnection — LiveKit session for the v2 room.
//
// WRAPS (zero re-implementation):
//   • POST /api/streams/[id]/token — the existing role-aware token mint
//     (hosts get canPublish; audience is subscribe-only, enforced by the
//     GRANTS, so a client-side bug can't put a listener on air).
//   • <LiveKitRoom> / RoomAudioRenderer from @livekit/components-react —
//     the same provider StreamRoom mounts today.
//
// CONTRACT: NewLiveRoomPreview mounts ONE provider (RoomAudioProvider);
// every stage/chat surface reads through it. Disconnect-on-unmount is
// <LiveKitRoom>'s own behaviour (it calls room.disconnect(), whose default
// stopTracks=true releases the microphone hardware).
//
// This hook owns the token lifecycle + the mic's USER-FACING state. The
// connection lifecycle belongs to <LiveKitRoom>, which reports back through
// onConnected / onDisconnected / onConnectError below, and the actual publish
// belongs to RoomMicBridge, which binds itself here via attachMicPublisher.
//
// ⚠️ WHY THE MIC IS NOT `<LiveKitRoom audio={micOn}>` ANY MORE. That is what
// this hook used to do, and it never worked. useLiveKitRoom applies the
// `audio` prop inside its RoomEvent.SignalConnected handler ONLY (see
// @livekit/components-react/dist/room-*.mjs — the handler is re-registered
// when `audio` changes but is never invoked again). So the value read at
// connect time was `false` — everyone starts muted — and every later toggle
// re-registered a listener for an event that had already fired. The button
// lit up, `micOn` flipped, and NOTHING was ever published: a dead mic that
// looked live. The mic is now driven imperatively at the moment of the click.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomMode } from "../types";
import { getLiveKitClientConfig } from "@/lib/livekit-config";
import { MIC_COPY } from "../audioCopy";

/** Publishes (or unpublishes) the local mic. Bound by RoomMicBridge, which is
 *  the only code with access to a LiveKit LocalParticipant. */
export type MicPublisher = (next: boolean) => Promise<void>;

export interface RoomConnection {
  /** "idle"        — no session is expected here (design preview / fixture space).
   *  "unavailable" — a session IS expected but LiveKit isn't configured.
   *  then LiveKit's own lifecycle. */
  status:
    | "idle"
    | "unavailable"
    | "connecting"
    | "connected"
    | "reconnecting"
    | "failed";
  /** True when this room should have real audio at all. Distinguishes "we
   *  deliberately don't connect here" from "we tried and it didn't work" —
   *  the room needs that difference to know whether silence is honest, and
   *  the speaking indicator needs it to know whether to fall back to the
   *  preview rotator. */
  expected: boolean;
  /** LiveKit server URL + JWT from the token route (null while idle). */
  token: string | null;
  serverUrl: string | null;
  /** REAL mic state, reported back from the LocalParticipant — not intent.
   *  A failed or denied publish therefore leaves the button OFF, which is
   *  the truth. Audience never reaches a publisher at all. */
  micOn: boolean;
  camOn: boolean;
  toggleMic: () => Promise<void>;
  toggleCam: () => Promise<void>; // VIDEO rooms only
  /** One honest sentence about why the LAST mic attempt didn't go on air.
   *  Auto-clears after 6s (same cadence as the legacy room's amber toast). */
  micError: string | null;
  dismissMicError: () => void;
  error: string | null;
  /** Set ONLY when `error === "SUBSCRIBER_ONLY"`. The token route returns
   *  the creator handle and monthly price alongside the code (see
   *  LiveKitAudioWrapper, which has read them since phase 3); this hook
   *  used to drop them one line after arrival, which is why the v2 room
   *  could show a denial sentence but never a price or a Subscribe CTA. */
  gate: { creatorUsername: string | null; priceUsd: number | null } | null;
  /** Re-mint the token after a successful subscribe — joins without a
   *  page reload, the same trick LiveKitAudioWrapper's retryNonce does. */
  retry: () => void;
  /** Wired to <LiveKitRoom> by RoomAudioProvider. */
  onConnected: () => void;
  onDisconnected: () => void;
  /** LiveKit is retrying the socket. Audio is DEAD while this is true,
   *  so the room must say so — see onReconnecting. */
  onReconnecting: () => void;
  onReconnected: () => void;
  onConnectError: (e: Error) => void;
  /** Wired by RoomMicBridge, which lives INSIDE <LiveKitRoom>. All three are
   *  referentially stable, so the bridge's effect runs once per Room. */
  attachMicPublisher: (fn: MicPublisher | null) => void;
  reportMicState: (on: boolean) => void;
  reportMicError: (message: string | null) => void;
}

export function useRoomConnection(
  streamId: string | null,
  mode: RoomMode,
  opts: { asHost?: boolean; enabled?: boolean } = {}
): RoomConnection {
  const { asHost = false, enabled = true } = opts;
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<RoomConnection["status"]>("idle");
  const [error, setError] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [gate, setGate] = useState<RoomConnection["gate"]>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);

  // ONE predicate for "does this environment have live audio at all", shared
  // with every other client call site. Null → we say so out loud rather than
  // rendering a room whose mic silently does nothing.
  const serverUrl = getLiveKitClientConfig()?.serverUrl ?? null;
  const expected = Boolean(enabled && streamId);

  // Bound by RoomMicBridge. A ref (not state) because binding it must not
  // re-render the room, and because toggleMic has to read the CURRENT
  // publisher without listing it as a dependency.
  const micPublisherRef = useRef<MicPublisher | null>(null);
  // Mirror of micOn for toggleMic, so the callback stays stable forever and
  // never toggles from a stale closure.
  const micOnRef = useRef(false);
  micOnRef.current = micOn;

  // Token fetch — mirrors StreamRoom's call exactly (POST + { asHost }) so
  // both rooms mint through one server code path.
  useEffect(() => {
    if (!enabled || !streamId) {
      // Deliberate silence: the standalone design preview and fixture
      // `space-<handle>` rooms have no Stream row to mint against.
      setToken(null);
      setStatus("idle");
      setError(null);
      return;
    }
    if (!serverUrl) {
      // Audio is expected here and CANNOT happen. Say so — the room renders
      // AUDIO_COPY.unconfigured rather than a mic button that does nothing.
      setToken(null);
      setError("LIVEKIT_NOT_CONFIGURED");
      setStatus("unavailable");
      return;
    }
    let cancelled = false;
    setStatus("connecting");
    setError(null);
    setGate(null);
    fetch(`/api/streams/${streamId}/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asHost }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.token) {
          setToken(d.token);
        } else {
          // Gated rooms return a bare code (SUBSCRIBER_ONLY,
          // ACCESS_REQUEST_REQUIRED, TOKEN_GATE_FAILED). Surface it; the
          // room shell maps it to a human message.
          setToken(null);
          setError(d.error ?? "TOKEN_FAILED");
          setStatus("failed");
          // SUBSCRIBER_ONLY carries the two fields the gate needs to sell.
          if (d.error === "SUBSCRIBER_ONLY") {
            setGate({
              creatorUsername: d.creatorUsername ?? null,
              priceUsd: d.priceUsd ?? null,
            });
          }
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setToken(null);
        setError(e instanceof Error ? e.message : String(e));
        setStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [streamId, asHost, enabled, serverUrl, retryNonce]);

  // Mic notices self-clear, so a one-off "permission blocked" can't sit over
  // the room forever. Same 6s the legacy room's amber toast uses.
  useEffect(() => {
    if (!micError) return;
    const t = window.setTimeout(() => setMicError(null), 6000);
    return () => window.clearTimeout(t);
  }, [micError]);

  // ── Bridge bindings (stable identities — the bridge depends on them) ──
  const attachMicPublisher = useCallback((fn: MicPublisher | null) => {
    micPublisherRef.current = fn;
  }, []);
  const reportMicState = useCallback((on: boolean) => {
    setMicOn((prev) => (prev === on ? prev : on));
  }, []);
  const reportMicError = useCallback((message: string | null) => {
    setMicError((prev) => (prev === message ? prev : message));
  }, []);
  const dismissMicError = useCallback(() => setMicError(null), []);

  // The mic button's handler. Publish happens through the bridge, at the
  // moment of the click — which is also the ONLY moment the browser's
  // microphone permission prompt can appear. Opening a room never asks.
  const toggleMic = useCallback(async () => {
    const publish = micPublisherRef.current;
    if (!publish) {
      // No LiveKit session bound: unconfigured env, still connecting, or a
      // room that deliberately has no audio. Never silently swallow the tap.
      setMicError(MIC_COPY.notReady);
      return;
    }
    await publish(!micOnRef.current);
  }, []);

  const toggleCam = useCallback(async () => {
    if (mode !== "VIDEO") return; // audio rooms have no camera leg
    setCamOn((v) => !v);
  }, [mode]);

  const onConnected = useCallback(() => {
    setStatus("connected");
    setError(null);
  }, []);
  const onDisconnected = useCallback(() => {
    // A drop AFTER we were live is a real failure the listener should see;
    // anything else (teardown, a disconnect racing a token swap) must not
    // clobber a "failed" we already surfaced.
    setStatus((s) => {
      if (s === "connected" || s === "reconnecting") return "failed";
      return s;
    });
    setError((prev) => prev ?? "CONNECTION_LOST");
    // The mic is down with the session — say so on the button immediately,
    // rather than leaving it lit over a socket that is gone.
    setMicOn(false);
    setCamOn(false);
  }, []);
  // ⚠️ RECONNECT WAS INVISIBLE. "reconnecting" was declared in the status
  // union but NEVER assigned, and nothing subscribed to RoomEvent.Reconnecting
  // — so during a real reconnect the audio was dead while the room presented
  // as working. Same class of untruth as an unconfigured room painting a live
  // broadcast bar, just transient. Now it is a first-class state.
  const onReconnecting = useCallback(() => {
    setStatus((s) => (s === "connected" ? "reconnecting" : s));
    // The published track does not survive the drop; do not leave the button
    // lit over a socket that is retrying.
    setMicOn(false);
  }, []);
  const onReconnected = useCallback(() => {
    setStatus((s) => (s === "reconnecting" ? "connected" : s));
    setError(null);
  }, []);
  const onConnectError = useCallback((e: Error) => {
    setError(e.message);
    setStatus("failed");
  }, []);

  // Memoised so RoomAudioProvider's context value is stable between renders —
  // consumers (the mic bridge) must not re-run their effects on every room
  // render, and the room re-renders constantly (chat, reactions, charts).
  return useMemo(
    () => ({
      status,
      expected,
      token,
      serverUrl,
      micOn,
      camOn,
      toggleMic,
      toggleCam,
      micError,
      dismissMicError,
      error,
      gate,
      retry,
      onConnected,
      onDisconnected,
      onReconnecting,
      onReconnected,
      onConnectError,
      attachMicPublisher,
      reportMicState,
      reportMicError,
    }),
    [
      status,
      expected,
      token,
      serverUrl,
      micOn,
      camOn,
      toggleMic,
      toggleCam,
      micError,
      dismissMicError,
      error,
      gate,
      retry,
      onConnected,
      onDisconnected,
      onReconnecting,
      onReconnected,
      onConnectError,
      attachMicPublisher,
      reportMicState,
      reportMicError,
    ]
  );
}
