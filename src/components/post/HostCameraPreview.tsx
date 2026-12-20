"use client";

// Live camera preview for an embedded LiveSpaceCardOverlay.
//
// Behavior:
//   - Polls /api/streams/[id]/camera-status every ~15 seconds so the
//     card flips between graphic and live feed in near-realtime as the
//     host turns their camera on/off.
//   - When the host's camera is on, lazily opens a LiveKit room
//     subscription (token minted via /api/streams/[id]/token) and
//     attaches the host's camera VideoTrack to a <video> element.
//   - Uses an IntersectionObserver so cards offscreen don't open a
//     LiveKit connection — limits resource use on long timelines.
//   - When the host turns the camera off (or the card scrolls offscreen)
//     the connection is torn down and we fall back to the parent's
//     graphic background.
//
// This is intentionally a lightweight component — it never renders chat,
// audio, controls, or other LiveKit niceties; it's purely a camera tile.

import { useEffect, useMemo, useRef, useState } from "react";
import { Room, Track, RoomEvent, RemoteVideoTrack } from "livekit-client";

interface Props {
  streamId: string;
  /** LiveKit room name. Stable for the lifetime of a stream. */
  roomName: string;
  /** LiveKit identity of the host whose camera we want to subscribe to.
      Comes from shapePosts initially; refreshed by the polling loop in
      case the broadcaster role moves between hosts. */
  initialHostIdentity: string | null;
  /** Whether the host had their camera on at server-render time. The
      preview starts hidden if false and waits for the polling loop to
      say otherwise. */
  initialHostCameraOn: boolean;
  /** When true, don't actually open the LiveKit subscription — used so
      a card that's wrapped in a Link can defer the connection until
      the user actually scrolls the card into view. */
  enabled: boolean;
}

const POLL_INTERVAL_MS = 15_000;

export function HostCameraPreview({
  streamId,
  roomName,
  initialHostIdentity,
  initialHostCameraOn,
  enabled,
}: Props) {
  const [hostCameraOn, setHostCameraOn] = useState(initialHostCameraOn);
  const [hostIdentity, setHostIdentity] = useState(initialHostIdentity);
  const [attached, setAttached] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const roomRef = useRef<Room | null>(null);

  // ── Polling loop ─────────────────────────────────────────────────
  // Always running while enabled — kept independent of the LiveKit
  // connection so the card can re-evaluate even when no preview is
  // currently mounted.
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    async function tick() {
      try {
        const res = await fetch(`/api/streams/${streamId}/camera-status`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (stopped) return;
        setHostCameraOn(!!data.hostCameraOn);
        setHostIdentity(data.cameraHostIdentity ?? null);
      } catch {
        /* network blip — keep last known state */
      }
    }
    const t = setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [streamId, enabled]);

  // ── LiveKit connection lifecycle ─────────────────────────────────
  // Open a connection only when (enabled && hostCameraOn && hostIdentity).
  // Close it whenever any of those flips off so we don't leak rooms.
  const shouldConnect = enabled && hostCameraOn && !!hostIdentity;

  useEffect(() => {
    if (!shouldConnect) return;
    let cancelled = false;

    async function connect() {
      try {
        // Mint a viewer token. Reusing the existing /token endpoint
        // means privacy + token-gate logic still applies.
        const res = await fetch(`/api/streams/${streamId}/token`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ asHost: false }),
        });
        if (!res.ok) return;
        const { token, url } = await res.json();
        if (cancelled || !token || !url) return;

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
        });
        roomRef.current = room;

        // Attach the host's camera track when it lands. Robust to the
        // host enabling/disabling camera while we're connected.
        const tryAttach = (track: RemoteVideoTrack, identity: string) => {
          if (identity !== hostIdentity) return;
          if (videoRef.current) {
            track.attach(videoRef.current);
            setAttached(true);
          }
        };

        room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
          if (track.kind === Track.Kind.Video) {
            tryAttach(track as RemoteVideoTrack, participant.identity);
          }
        });
        room.on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
          if (
            track.kind === Track.Kind.Video &&
            participant.identity === hostIdentity
          ) {
            try {
              track.detach();
            } catch {
              // The track is already detached.
            }
            setAttached(false);
          }
        });

        await room.connect(url, token);

        // The host may already be publishing by the time we connect —
        // walk the existing participants once to attach.
        for (const [, participant] of room.remoteParticipants) {
          if (participant.identity !== hostIdentity) continue;
          for (const [, pub] of participant.videoTrackPublications) {
            if (pub.track && pub.source === Track.Source.Camera) {
              tryAttach(pub.track as RemoteVideoTrack, participant.identity);
            }
          }
        }
      } catch {
        /* connection failed — card silently falls back to graphic */
      }
    }
    connect();

    return () => {
      cancelled = true;
      const room = roomRef.current;
      roomRef.current = null;
      setAttached(false);
      if (room) {
        room.disconnect().catch(() => {
          // Teardown: the preview is unmounting and has nothing left to show.
        });
      }
    };
  }, [shouldConnect, streamId, hostIdentity]);

  // Hidden when nothing's attached so the parent's graphic shows through.
  // Once a track attaches we fade the video in on top of the graphic.
  return (
    <video
      ref={videoRef}
      autoPlay
      muted
      playsInline
      className={
        "absolute inset-0 h-full w-full object-cover transition-opacity duration-200 " +
        (attached ? "opacity-100" : "opacity-0")
      }
      aria-hidden={!attached}
    />
  );
}

/**
 * Tiny helper hook — wraps an IntersectionObserver so a card can lazy-
 * mount the LiveKit connection only when it's on screen. Used by the
 * LiveSpaceCardOverlay wrapper to gate the HostCameraPreview's `enabled`
 * prop without coupling the preview to viewport detection logic.
 */
export function useInViewport<T extends Element>(): {
  ref: (node: T | null) => void;
  inView: boolean;
} {
  const [inView, setInView] = useState(false);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const nodeRef = useRef<T | null>(null);

  // Memoize the ref callback so React doesn't reattach on every render.
  const setRef = useMemo(
    () => (node: T | null) => {
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
      nodeRef.current = node;
      if (!node || typeof IntersectionObserver === "undefined") return;
      const obs = new IntersectionObserver(
        (entries) => {
          for (const e of entries) setInView(e.isIntersecting);
        },
        { rootMargin: "200px 0px" }
      );
      obs.observe(node);
      observerRef.current = obs;
    },
    []
  );

  useEffect(() => {
    return () => observerRef.current?.disconnect();
  }, []);

  return { ref: setRef, inView };
}
