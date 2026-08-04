"use client";

// useSigmaOverlaysEnabled — the host's ON/OFF switch for Sigma overlays.
//
// WHAT IT GATES. When this is ON, the chat drawer's Requests panel shows the
// four OCV channel buttons directly under the BROADCAST header. When it is OFF
// they are NOT RENDERED AT ALL — no hidden nodes, no disabled buttons, nothing
// in the tab order. The switch itself lives in the room's ⋯ → Overlays page,
// which is already host-only, so the audience can reach neither the switch nor
// the buttons.
//
// ⚠️ IT SWITCHES A UI SECTION, NOT AN OVERLAY. The OCV buttons remain a
// scaffold (see ocvChannels) — turning this on reveals four controls that flash
// the house toast and change no room state. It does not composite anything over
// the video. The Overlays page says so on screen.
//
// DEFAULT: OFF. The founder's wording is "must only appear when the host has
// TOGGLED ON Sigma overlays", so a fresh room must start without them —
// otherwise the gate is invisible and unverifiable.
//
// WHY A STORE AND NOT A PROP FROM NewLiveRoomPreview. The room already keeps
// its overlay state this way: useCustomOverlays is read DIRECTLY by the ⋯ menu,
// by the room shell and by the create-a-space form, with no prop threading —
// the localStorage custom-event pair is what keeps those mounts in sync. This
// switch is read by exactly the same two surfaces (the ⋯ menu writes it, the
// chat drawer reads it), so it follows that pattern instead of adding a third
// prop chain through the room. It also persists for free, which is right: it is
// a host's broadcast preference, like their saved overlays and OBS scenes, not
// a per-session mode.
//
// STORAGE. Mirrors useObsScenes exactly — lazy initializer (SSR never touches
// storage), a ref as the synchronous source of truth for writes so a mutator's
// return value is truthful, two-channel sync (custom event in-tab, the native
// "storage" event across tabs), swallow-on-quota.
//
// Storage key: "sigma:sigma-overlays-enabled". Value: "1" | "0".

import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "sigma:sigma-overlays-enabled";

// In-tab sync (the ⋯ menu's write re-renders the mounted chat drawer);
// cross-tab sync is the native "storage" event.
const SYNC_EVENT = "sigma:sigma-overlays-enabled:sync";

/** Off until the host says otherwise. */
const DEFAULT_ENABLED = false;

function readStorage(): boolean {
  if (typeof window === "undefined") return DEFAULT_ENABLED;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_ENABLED;
    // Only the literal "1" means on. Anything else — including a stale value
    // from some other shape — reads as off, which is the safe direction.
    return raw === "1";
  } catch {
    return DEFAULT_ENABLED;
  }
}

function writeStorage(next: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    // Microtask (not synchronous) so other mounted instances re-render on the
    // next tick rather than mid-handler — avoids the "update a component while
    // rendering another" warning. Same rationale as useCustomOverlays.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode — the switch degrades to "doesn't persist"
       rather than crashing the room */
  }
}

export interface SigmaOverlaysApi {
  /** True when the host has switched Sigma overlays on. */
  enabled: boolean;
  /** Set the switch. Returns the value actually applied. */
  setEnabled: (next: boolean) => boolean;
  /** Flip the switch. Returns the NEW value — truthfully, because it is
   *  computed from the ref rather than inside a setState updater (that is the
   *  deferred-updater bug useObsScenes documents at length). */
  toggle: () => boolean;
}

export function useSigmaOverlaysEnabled(): SigmaOverlaysApi {
  // Lazy initializer so we never touch storage during SSR.
  const [enabled, setEnabledState] = useState<boolean>(() => readStorage());

  // The synchronous source of truth for writes — see useObsScenes' long note.
  const ref = useRef<boolean>(enabled);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => {
      const fresh = readStorage();
      ref.current = fresh;
      setEnabledState(fresh);
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const setEnabled = useCallback((next: boolean): boolean => {
    ref.current = next;
    writeStorage(next);
    setEnabledState(next);
    return next;
  }, []);

  const toggle = useCallback((): boolean => setEnabled(!ref.current), [
    setEnabled,
  ]);

  return { enabled, setEnabled, toggle };
}
