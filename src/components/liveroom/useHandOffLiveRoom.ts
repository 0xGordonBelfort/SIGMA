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

import { useCallback } from "react";
import { useOptionalLiveRoom } from "./LiveRoomController";

/**
 * Returns a function to call immediately BEFORE navigating away to a page that
 * has no Docking Station column. Collapses a live room to its floating bubble
 * so it survives the navigation instead of re-hosting itself as a modal over
 * the destination.
 */
export function useHandOffLiveRoom(): () => void {
  const room = useOptionalLiveRoom();
  return useCallback(() => {
    // No provider on this surface, or nothing playing → nothing to hand off.
    if (!room?.roomId) return;
    // Already a bubble. Calling minimize() again is harmless, but returning
    // early keeps this honest about being a no-op in the common case.
    if (room.surface === "minimized") return;
    room.minimize();
  }, [room]);
}
