"use client";

// The viewer's demo switch on the CLIENT. TEMPORARY beta control
// (2026-10-19): delete this folder, src/lib/demoModeServer.ts and the call
// sites pinned by scripts/verify-beta-controls.ts to remove it.
//
// The (app) layout reads the cookie on the server and hands it in as a prop,
// so server-rendered client components and the hydrating client see the SAME
// value — no hydration mismatch, no flash of demo content.
//
// A flip applies with a FULL RELOAD, deliberately. The layout (and this
// provider) persist across soft navigation, the open room seeds its state
// once per mount, the live-chat store is module state and the dock poller
// holds its last fetch; router.refresh() would leave all of those stale.
//
// ⚠️ SO THE PROVIDER SERVES THE VALUE THE PAGE FIRST RENDERED WITH, for the
// life of the page. router.refresh() (RefreshOnFocus on /streams, the auction
// settle poll, CommunityPage) re-renders the (app) layout on the server,
// which re-reads the cookie and hands this provider a NEW `on` prop: served
// as-is, that is exactly the soft flip above — the open room drops its demo
// furniture and empties its chat while keeping the seeded stage. A new prop,
// or a cookie another tab (or the 12 h expiry) changed, is never served; it
// schedules a reload instead.
//
// THAT RELOAD WAITS while it would destroy something: an open live room (a
// host's LiveKit session, the listeners on it) or feedback-pad notes that
// only live in memory because this browser is not saving them. It re-checks
// when the tab comes back into view, on window focus, when the prop changes
// and when the room closes. The explicit switch (BetaDemoSwitch) asks first
// in the same two cases instead of waiting.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEMO_COOKIE,
  DEMO_COOKIE_MAX_AGE_S,
  DEMO_MODE,
} from "@/lib/demoMode";
import { unsavedFeedback } from "@/lib/beta/feedbackNotes";

/** On <html> while a live room is open — LiveRoomProvider sets it whenever
 *  its roomId is non-null (minimized included). This provider sits ABOVE
 *  LiveRoomProvider (it wraps AppShell from the layout), so it cannot read
 *  the room context; the document is the shared ground. */
export const LIVEROOM_OPEN_ATTR = "data-liveroom-open";
/** Dispatched on window when the open room closes (roomId back to null), so
 *  a reload that waited for the room runs as soon as it can. */
export const LIVEROOM_CLOSED_EVENT = "sigma:liveroom-closed";

function liveRoomIsOpen(): boolean {
  try {
    return document.documentElement.hasAttribute(LIVEROOM_OPEN_ATTR);
  } catch {
    return false;
  }
}

/** Set on <html> by the demo switch right before an accepted reload, so the
 *  composer's beforeunload guard does not ask a second time (the switch's
 *  own warning already named the post it discards). */
export const DEMO_RELOAD_ACCEPTED_ATTR = "data-demo-reload-accepted";

/** Set on <html> by CreatePostModal while it holds an unsaved post. */
const UNSAVED_POST_ATTR = "data-unsaved-post";

function unsavedPostOpen(): boolean {
  try {
    return document.documentElement.hasAttribute(UNSAVED_POST_ATTR);
  } catch {
    return false;
  }
}

/** What a reload would throw away right now. Empty means a reload is safe. */
export function reloadLosses(): {
  room: boolean;
  notes: number;
  draft: boolean;
  post: boolean;
} {
  const fb = unsavedFeedback();
  return {
    room: liveRoomIsOpen(),
    notes: fb.notes,
    draft: fb.draft,
    post: unsavedPostOpen(),
  };
}

function reloadWouldLoseWork(): boolean {
  const l = reloadLosses();
  return l.room || l.notes > 0 || l.draft || l.post;
}

interface DemoModeValue {
  /** Demo content ON for this viewer (build ceiling AND cookie). */
  on: boolean;
  /** Render the beta header controls (demo switch + feedback pad). */
  controls: boolean;
}

const Ctx = createContext<DemoModeValue | null>(null);

export function DemoModeProvider({
  on,
  controls,
  children,
}: {
  on: boolean;
  controls: boolean;
  children: ReactNode;
}) {
  // The value this page first rendered with. A state initializer, so it is
  // captured once per mount and never follows the prop.
  const [firstOn] = useState(on);
  // The newest prop, for the re-checks below (written in an effect, never
  // during render).
  const latestOn = useRef(on);

  // Reload when the prop or the cookie disagrees with what this page
  // rendered — unless that would close an open room or lose unsaved notes;
  // then the next trigger tries again.
  const settle = useCallback(() => {
    if (!DEMO_MODE) return;
    if (document.visibilityState !== "visible") return;
    if (latestOn.current === firstOn && readDemoCookieClient() === firstOn) {
      return;
    }
    if (reloadWouldLoseWork()) return;
    window.location.reload();
  }, [firstOn]);

  // A soft refresh handed down a different value. Only a real change
  // triggers: the mount itself never reloads (the server just read the same
  // cookie), so no reading quirk can turn into a reload loop on load.
  useEffect(() => {
    latestOn.current = on;
    if (on !== firstOn) settle();
  }, [on, firstOn, settle]);

  // Another tab flipped the switch, or the cookie expired. visibilitychange
  // covers tab switches; focus covers switching between two visible windows
  // (which is also when RefreshOnFocus fires); the room-closed event runs a
  // reload that waited for the room.
  useEffect(() => {
    if (!DEMO_MODE) return;
    document.addEventListener("visibilitychange", settle);
    window.addEventListener("focus", settle);
    window.addEventListener(LIVEROOM_CLOSED_EVENT, settle);
    return () => {
      document.removeEventListener("visibilitychange", settle);
      window.removeEventListener("focus", settle);
      window.removeEventListener(LIVEROOM_CLOSED_EVENT, settle);
    };
  }, [settle]);

  return (
    <Ctx.Provider value={{ on: firstOn, controls }}>{children}</Ctx.Provider>
  );
}

/** Is demo content ON for this viewer? Outside the (app) layout (dev
 *  previews, benches, cue-card review) there is no provider and the build
 *  flag decides, exactly as before. */
export function useDemoMode(): boolean {
  const c = useContext(Ctx);
  return c ? c.on : DEMO_MODE;
}

/** Non-null only where the beta header controls may render: a beta build,
 *  inside the (app) layout, signed in. */
export function useBetaControls(): { demoOn: boolean } | null {
  const c = useContext(Ctx);
  if (!c || !c.controls || !DEMO_MODE) return null;
  return { demoOn: c.on };
}

export function readDemoCookieClient(): boolean {
  try {
    return document.cookie
      .split(";")
      .some((part) => part.trim() === `${DEMO_COOKIE}=1`);
  } catch {
    return false;
  }
}

/** Flip the switch and reload. A no-op on a build without the demo flag. */
export function setDemoModeAndReload(on: boolean): void {
  if (!DEMO_MODE) return;
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${DEMO_COOKIE}=${on ? "1" : ""}; Path=/; Max-Age=${
      on ? DEMO_COOKIE_MAX_AGE_S : 0
    }; SameSite=Lax${secure}`;
  } catch {
    return;
  }
  window.location.reload();
}
