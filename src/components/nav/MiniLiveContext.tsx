"use client";

// Tracks which live space (if any) is currently being "listened to" in
// the desktop right-sidebar mini player. Lives at the AppShell level
// so any surface — a profile page's Live Spaces card, the Trending
// rail's small live strip, the Live tab grid — can swap the rail's
// active room without a full page navigation.
//
// `activeSpaceId` semantics:
//   • null  → no mini player active; rail falls back to its
//             route-default content (suggested accounts, trending,
//             top clips, etc.).
//   • set   → rail renders <MiniLivePlayer spaceId={...} />.
//
// Production wiring (when real LiveKit rooms exist): the setter
// should also publish/unpublish the local audio track + connect to
// the Supabase channel for that room so the listener actually hears
// the space. The design-review version just renders mock chat +
// audience tiles; no real audio.

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

interface MiniLiveContextValue {
  /** Right-rail mini player target (Profile, For You, etc.). */
  activeSpaceId: string | null;
  setActiveSpaceId: (id: string | null) => void;
  /** Centered desktop modal target — overrides the rail entirely
   *  with a phone-shaped full live-room modal. Set by Live Space
   *  cards on Profile + anywhere we want the immersive desktop
   *  experience. */
  modalSpaceId: string | null;
  setModalSpaceId: (id: string | null) => void;
}

const Ctx = createContext<MiniLiveContextValue>({
  activeSpaceId: null,
  setActiveSpaceId: () => {},
  modalSpaceId: null,
  setModalSpaceId: () => {},
});

export function MiniLiveProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeSpaceId, setActiveSpaceIdState] = useState<string | null>(null);
  const [modalSpaceId, setModalSpaceIdState] = useState<string | null>(null);
  const setActiveSpaceId = useCallback((id: string | null) => {
    setActiveSpaceIdState(id);
  }, []);
  const setModalSpaceId = useCallback((id: string | null) => {
    setModalSpaceIdState(id);
  }, []);
  // Memoize the context value so consumers don't re-render every
  // time MiniLiveProvider's parent (AppShell) re-renders. AppShell
  // re-runs on every navigation (usePathname), compose-modal
  // toggle, and mobile-drawer toggle — without this memo, the
  // un-stable value object was triggering full re-renders of every
  // useMiniLive consumer (DesktopLiveRoomModal, MiniLivePlayer,
  // RightSidebar, every Live Space card), which is what was making
  // sidebar navigation feel sluggish. Setters are already useCallback-
  // stable so the dependency array only needs the two state slices.
  const value = useMemo(
    () => ({
      activeSpaceId,
      setActiveSpaceId,
      modalSpaceId,
      setModalSpaceId,
    }),
    [activeSpaceId, setActiveSpaceId, modalSpaceId, setModalSpaceId]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useMiniLive() {
  return useContext(Ctx);
}
