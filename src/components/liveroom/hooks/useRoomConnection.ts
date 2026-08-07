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
// <LiveKitRoom>'s own behaviour.
//
// This hook owns the token lifecycle + publish intent. The connection
// lifecycle belongs to <LiveKitRoom>, which reports back through the
// onConnected / onDisconnected / onConnectError callbacks below.

import { useCallback, useEffect, useState } from "react";
import type { RoomMode } from "../types";

export interface RoomConnection {
  /** "idle" until the token arrives, then LiveKit's lifecycle. */
  status: "idle" | "connecting" | "connected" | "reconnecting" | "failed";
  /** LiveKit server URL + JWT from the token route (null while idle). */
  token: string | null;
  serverUrl: string | null;
  /** Local publish controls — no-ops for audience (grants enforce it). */
  micOn: boolean;
  camOn: boolean;
  toggleMic: () => Promise<void>;
  toggleCam: () => Promise<void>; // VIDEO rooms only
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
  onConnectError: (e: Error) => void;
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
  const [camOn, setCamOn] = useState(false);
  const [gate, setGate] = useState<RoomConnection["gate"]>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const retry = useCallback(() => setRetryNonce((n) => n + 1), []);

  const serverUrl = process.env.NEXT_PUBLIC_LIVEKIT_URL ?? null;

  // Token fetch — mirrors StreamRoom's call exactly (POST + { asHost }) so
  // both rooms mint through one server code path.
  useEffect(() => {
    if (!enabled || !streamId || !serverUrl) {
      setToken(null);
      setStatus("idle");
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

  // Publish intent. <LiveKitRoom audio={micOn} video={camOn}> applies these.
  // For audience the server grants deny publish, so flipping them locally
  // cannot promote a listener.
  const toggleMic = useCallback(async () => {
    setMicOn((v) => !v);
  }, []);
  const toggleCam = useCallback(async () => {
    if (mode !== "VIDEO") return; // audio rooms have no camera leg
    setCamOn((v) => !v);
  }, [mode]);

  const onConnected = useCallback(() => setStatus("connected"), []);
  const onDisconnected = useCallback(() => {
    // Only downgrade from a live state — a disconnect fired during teardown
    // must not clobber a "failed" we already surfaced.
    setStatus((s) => (s === "connected" || s === "reconnecting" ? "idle" : s));
    setMicOn(false);
    setCamOn(false);
  }, []);
  const onConnectError = useCallback((e: Error) => {
    setError(e.message);
    setStatus("failed");
  }, []);

  return {
    status,
    token,
    serverUrl,
    micOn,
    camOn,
    toggleMic,
    toggleCam,
    error,
    gate,
    retry,
    onConnected,
    onDisconnected,
    onConnectError,
  };
}
