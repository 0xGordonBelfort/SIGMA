"use client";

// useHandOffLiveRoom — "I am about to navigate somewhere the room can't live."
//
// THE PROBLEM IT SOLVES. The live room is a SINGLE persistent instance owned by
// LiveRoomController and mounted up in AppShell, so a client-side navigation
// does not unmount it — which is the whole point: the audio keeps playing while
// you move around the app. But its surface is chosen by what the destination
// page offers. The Docking Station column registers itself via
// registerDockSlot(), and when no dock column is visible the controller falls
// back to the MODAL surface — a full-bleed sheet with a backdrop.
//
// So navigating from For You (dock column present, room docked) to the expanded
// trading view (no dock column) silently promoted the room from a docked panel
// to a modal sitting on top of the trading view the user just asked for. It
// looked like the room had "taken over" the page.
//
// THE FIX IS ONE CALL, AND IT IS DELIBERATELY `minimize`, NEVER `close`:
//   • minimize() → the floating bubble. The room instance stays mounted, the
//     audio keeps playing, and one tap restores it. This is a HAND-OFF.
//   • close()    → unmounts the room and leaves the space for real.
// The founder's requirement is explicit — "The live space must stay running and
// not be terminated" — so `close` must never appear in this path. If you are
// reading this because you want the room gone on navigate, you want minimize.
//
// Safe to call unconditionally: it no-ops when no room is open, when the room
// is already minimized, and when there is no LiveRoomProvider above at all
// (useOptionalLiveRoom returns null on surfaces that never mount one, e.g.
// standalone preview routes).
//
// ── IT ALSO ANSWERS A QUESTION (2026-08-05) ───────────────────────────────
// The return value is not decoration: the For You Creators grid BRANCHES on
// it. Tapping a creator cue card there either populates the Docking Station
// with the semi-expanded trade ticket, or — when a live room is already
// occupying that column — routes straight to the full trading view. Those are
// the same two states this hook already had to distinguish in order to decide
// whether to minimize, so it reports them rather than making every caller
// re-derive them from useOptionalLiveRoom():
//
//   TRUE  — there WAS a room on a real surface (dock or modal) and we just
//           collapsed it to the bubble. Read it as "the dock column is spoken
//           for; do not try to put anything else in it."
//   FALSE — no provider, no room, or the room is ALREADY a floating bubble.
//           Read it as "the dock column is free."
//
// Note the deliberate asymmetry: an already-minimized room returns FALSE even
// though a room exists. A bubble does not occupy the dock column, so the semi
// view can take it — and there is nothing to hand off, which is what this hook
// is named after.

import { useCallback } from "react";
import { useOptionalLiveRoom } from "./LiveRoomController";

/**
 * Returns a function to call immediately BEFORE navigating away to a page that
 * has no Docking Station column — or before claiming the dock column for
 * something else. Collapses a live room to its floating bubble so it survives
 * the navigation instead of re-hosting itself as a modal over the destination.
 *
 * @returns `true` when a room was actually occupying a surface and has just
 *          been handed off to the bubble; `false` when there was nothing to
 *          hand off (no room, or it was already minimized).
 */
export function useHandOffLiveRoom(): () => boolean {
  const room = useOptionalLiveRoom();
  return useCallback(() => {
    // No provider on this surface, or nothing playing → nothing to hand off.
    if (!room?.roomId) return false;
    // Already a bubble. Calling minimize() again is harmless, but returning
    // early keeps this honest about being a no-op in the common case — and
    // FALSE is the correct answer for the branching callers: a bubble is not
    // sitting in the dock column, so the column is still available.
    if (room.surface === "minimized") return false;
    room.minimize();
    return true;
  }, [room]);
}
