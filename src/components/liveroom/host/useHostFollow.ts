"use client";

// useHostFollow — the Host Info modal's Follow button, made honest.
//
// It used to be a `useState(false)` in the room: tapping it flipped the pill
// to "Following" with no network call, and reopening the modal snapped it
// back. Nobody was ever followed.
//
// REAL SPACE (`handle` set, `demo` false): the follow API is the truth.
//   • Every open re-reads the viewer's own edge (GET …/follow). Until it
//     answers, `following` is null and the modal shows a disabled loading
//     button. Never a guessed "Follow".
//   • A tap does NOT flip the button. It POSTs / DELETEs with the button
//     still on its true label (busy, with a spinner), and only the server's
//     answer moves it. A refusal (blocked, private, rate-limited, signed out)
//     or a network failure leaves the edge as last read and says why, so a
//     refusal that lands after the sheet closed can't leave a false
//     "Following" behind.
//   • A read that fails, a handle that is not a user (404), or the viewer
//     themself → `toggle` is undefined, and the modal renders no Follow.
//   • Signed out (401) → the button shows "Follow" and a tap says to sign in.
//     It never flips.
// DEMO FURNITURE (`demo` true): a local flip, as before. No request ever:
// a fixture handle (@junodelta, @ashbuilds…) may belong to a real stranger.
// `handle` there is only the reset key, so a hand-off starts the next host
// at "Follow".
// NOTHING TO FOLLOW (`handle` null): `toggle` is undefined. No button.
//
// The follower is always the session user. The client sends a target handle,
// never a follower id. Self-follow, blocks, private profiles and the rate
// limit are all enforced by the route.

import { useCallback, useEffect, useRef, useState } from "react";

type FollowState =
  | { kind: "loading" }
  | { kind: "ready"; following: boolean }
  | { kind: "signedOut" }
  | { kind: "unavailable" };

export interface HostFollow {
  /** null while the server has not answered yet (render a loading state). */
  following: boolean | null;
  /** A follow / unfollow is in flight. */
  busy: boolean;
  /** Why the last tap did not save, or null. */
  error: string | null;
  /** Undefined when there is no Follow to offer. Then render no button. */
  toggle: (() => void) | undefined;
}

// Room copy for the follow route's refusals. It mirrors the profile header's
// mapper, except that a 404 here means the host's handle is not an account
// (not a "demo profile").
function followFailureMessage(status: number, code?: string): string {
  if (status === 429) return "Slow down — try again in a moment.";
  if (code === "PROFILE_PRIVATE")
    return "This account is private and isn't accepting new followers.";
  if (code === "BLOCKED") return "You can't follow this account.";
  if (status === 404) return "This account can't be followed.";
  if (status === 401) return "Sign in to follow.";
  return "That didn't save. Try again.";
}

const followUrl = (handle: string) =>
  `/api/users/${encodeURIComponent(handle)}/follow`;

export function useHostFollow({
  handle,
  active,
  demo,
}: {
  /** The host's REAL @handle (real space) or the fixture's handle (demo).
   *  null = nothing to follow (no real handle, or it is the viewer). */
  handle: string | null;
  /** The modal is open. Each open re-reads the edge. */
  active: boolean;
  /** Demo furniture: flip locally, never touch the network. */
  demo: boolean;
}): HostFollow {
  const [state, setState] = useState<FollowState>({ kind: "loading" });
  const [demoFollowing, setDemoFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The handle a response belongs to, and the handle a write is in flight
  // for. A late answer for the previous host, or a re-read that overlapped a
  // write (it may have read the row before the write committed), must not
  // repaint the button. The write's own answer does. `writeSeq` counts
  // writes, so a read that was in flight across ANY write is dropped even
  // when its answer lands after that write's finally cleared `writingRef`.
  const handleRef = useRef(handle);
  handleRef.current = handle;
  const writingRef = useRef<string | null>(null);
  const writeSeq = useRef(0);

  // A new host (hand-off, a different room) starts from scratch.
  useEffect(() => {
    setDemoFollowing(false);
    setError(null);
  }, [handle, demo]);

  useEffect(() => {
    if (demo || !handle) return;
    if (!active) {
      // Closed. The next open re-reads, so it never paints a stale edge.
      setState({ kind: "loading" });
      setError(null);
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    setError(null);
    // A read sent while a write for this handle is in flight, or one that a
    // write started after, never paints: the write's answer (or its failure
    // path) is what the button lands on.
    const seq = writeSeq.current;
    const overlapped = writingRef.current === handle;
    const stale = () =>
      cancelled ||
      overlapped ||
      writingRef.current === handle ||
      writeSeq.current !== seq;
    (async () => {
      try {
        const res = await fetch(followUrl(handle), { cache: "no-store" });
        if (stale()) return;
        if (res.status === 401) {
          setState({ kind: "signedOut" });
          return;
        }
        if (!res.ok) {
          setState({ kind: "unavailable" });
          return;
        }
        const j = (await res.json().catch(() => null)) as {
          following?: unknown;
          self?: unknown;
        } | null;
        if (stale()) return;
        if (!j || j.self === true || typeof j.following !== "boolean") {
          setState({ kind: "unavailable" });
          return;
        }
        setState({ kind: "ready", following: j.following });
      } catch {
        if (!stale()) setState({ kind: "unavailable" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handle, active, demo]);

  const toggleReal = useCallback(async () => {
    if (!handle || writingRef.current) return;
    if (state.kind === "signedOut") {
      setError("Sign in to follow.");
      return;
    }
    if (state.kind !== "ready") return;
    const next = !state.following;
    const forHandle = handle;
    // No optimistic flip: the button keeps its true label (busy) until the
    // server answers.
    setError(null);
    writeSeq.current++;
    writingRef.current = forHandle;
    setBusy(true);
    const fail = (reason: string) => {
      if (handleRef.current !== forHandle) return;
      // Nothing was flipped, so an open sheet already shows the last read
      // edge; leave it. Only a sheet that was closed / reopened mid-write
      // sits at "loading" (its overlapping re-read was dropped): land it on
      // that last server-read edge, which the refused write did not change.
      setState((s) =>
        s.kind === "loading" ? { kind: "ready", following: !next } : s
      );
      setError(reason);
    };
    try {
      const res = await fetch(followUrl(forHandle), {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) {
        const code = (
          (await res.json().catch(() => null)) as { error?: string } | null
        )?.error;
        fail(followFailureMessage(res.status, code));
        return;
      }
      // The server's answer is the only thing that moves the button.
      const j = (await res.json().catch(() => null)) as {
        following?: unknown;
      } | null;
      if (handleRef.current === forHandle)
        setState({
          kind: "ready",
          following: typeof j?.following === "boolean" ? j.following : next,
        });
    } catch {
      fail("Couldn't reach Sigma. Check your connection and try again.");
    } finally {
      writingRef.current = null;
      setBusy(false);
    }
  }, [handle, state]);

  if (demo) {
    return {
      following: handle ? demoFollowing : null,
      busy: false,
      error: null,
      toggle: handle ? () => setDemoFollowing((v) => !v) : undefined,
    };
  }
  if (!handle || state.kind === "unavailable") {
    return { following: null, busy: false, error: null, toggle: undefined };
  }
  return {
    following:
      state.kind === "ready"
        ? state.following
        : state.kind === "signedOut"
          ? false
          : null,
    busy,
    error,
    toggle: () => void toggleReal(),
  };
}
