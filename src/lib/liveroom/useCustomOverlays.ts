"use client";

// useCustomOverlays — localStorage-backed store for a host's preloaded video
// overlays (branded frames / lower-thirds shown over the live-room video).
//
// The create-a-space form (Advanced → Custom Overlays) uploads images and saves
// them here; the live room's ⋯ → Overlays menu reads the SAME store so each
// saved overlay shows up as a selectable "Preset". Because it is plain
// localStorage keyed on the origin, the create page and the room page share the
// list with zero backend — trivially upgradeable to a Prisma `StreamOverlay`
// table later (this hook's public API stays identical, the swap is contained).
//
// Storage key: "sigma:custom-overlays". Value: JSON array of {id,name,url}.
// Capped at MAX_OVERLAYS (= the number of preset slots) so the localStorage
// budget stays tiny — we store only the hosted image URL, never the bytes.

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "sigma:custom-overlays";

/** Preset slots in the live-room Overlays menu (Preset 1..N). */
export const MAX_OVERLAYS = 5;

/** Recommended overlay canvas.
 *
 *  WHY NOT 16:9. The old recommendation was 1920 × 1080, which does NOT match
 *  the surface it lands on. The room's video panel is `width: 100%` of the
 *  520px room shell with a FIXED 288px height (ContentSlot PANEL_HEIGHT_PX),
 *  which measures 486 × 288 in both the dock and the modal — exactly 27:16
 *  (1.6875). A 16:9 source (1.7778) is 5.4% too wide for that box, so every
 *  1920 × 1080 overlay lost a strip off its left and right edges.
 *
 *  27:16 is the ONE aspect that is stable across presentations: the room shell
 *  is a locked 520px wide, so the panel never changes shape. FULLSCREEN is the
 *  exception — it fills the viewport, so its aspect is whatever the viewer's
 *  screen is (measured 1678 × 998 ≈ 1.681 on a 1680 × 1000 desktop, but 1.778
 *  on a 16:9 monitor and wider still on an ultrawide). Nothing can fill a
 *  variable-aspect box edge-to-edge without cropping or stretching, which is
 *  precisely why the renderer uses `object-contain` (see ContentSlot): the art
 *  is never cut off and never distorted, and at 27:16 it fills the panel
 *  exactly in the surface hosts actually use most.
 *
 *  2160 × 1280 is 27:16 to the pixel — 4.4× the panel's CSS size, so it stays
 *  sharp on high-DPR screens and when blown up to fullscreen.
 *
 *  SAFE AREA: fullscreen letterboxes by a few percent on non-27:16 screens, so
 *  keep logos and text inside the middle ~90% and let decorative frame edges
 *  run to the bleed. */
export const OVERLAY_RECOMMENDED = {
  width: 2160,
  height: 1280,
  ratio: "27:16",
  label: "2160 × 1280 px (27:16)",
  hint: "Recommended: 2160 × 1280 px (27:16), transparent PNG — the exact shape of the room's video screen, so it fills it edge-to-edge. It scales to fullscreen without stretching or cropping; keep logos and text inside the middle 90% so nothing is clipped on wider screens.",
  /** Fraction of the canvas guaranteed visible in every presentation. Anything
   *  outside this is bleed and may letterbox away in fullscreen. */
  safeAreaPct: 90,
} as const;

export interface CustomOverlay {
  id: string;
  /** Host-facing label, e.g. "Preset 1" or a custom name. */
  name: string;
  /** Hosted image URL (from the upload endpoint). */
  url: string;
}

// In-tab sync (one mount's change re-renders the others); cross-tab sync is the
// native "storage" event. Same two-channel approach as useLocalFavorites.
const SYNC_EVENT = "sigma:custom-overlays:sync";

function isOverlay(x: unknown): x is CustomOverlay {
  return (
    !!x &&
    typeof x === "object" &&
    typeof (x as CustomOverlay).id === "string" &&
    typeof (x as CustomOverlay).name === "string" &&
    typeof (x as CustomOverlay).url === "string"
  );
}

function readStorage(): CustomOverlay[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isOverlay).slice(0, MAX_OVERLAYS);
  } catch {
    return [];
  }
}

function writeStorage(list: CustomOverlay[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(list.slice(0, MAX_OVERLAYS))
    );
    // Microtask (not synchronous) so other mounted instances re-render on the
    // next tick rather than mid-handler — avoids the "update a component while
    // rendering another" warning. See useLocalFavorites for the rationale.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode — the UI degrades to "overlays don't
       persist" rather than crashing */
  }
}

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through */
  }
  return `ovl-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export interface CustomOverlaysApi {
  /** The host's saved overlays (≤ MAX_OVERLAYS), oldest first. */
  overlays: CustomOverlay[];
  /** True when every preset slot is filled. */
  isFull: boolean;
  /** Save a newly-uploaded overlay with an optional custom name (empty → the
   *  slot label "Preset N" is used at display time). No-op (returns null) once
   *  MAX_OVERLAYS is reached. */
  add: (url: string, name?: string) => CustomOverlay | null;
  /** Remove an overlay by id. */
  remove: (id: string) => void;
  /** Rename an overlay. Empty names fall back to its slot label "Preset N". */
  rename: (id: string, name: string) => void;
  /** Remove every overlay. */
  clear: () => void;
}

export function useCustomOverlays(): CustomOverlaysApi {
  // Lazy initializer so we never touch storage during SSR.
  const [overlays, setOverlays] = useState<CustomOverlay[]>(() =>
    readStorage()
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setOverlays(readStorage());
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const add = useCallback(
    (url: string, name?: string): CustomOverlay | null => {
      let created: CustomOverlay | null = null;
      setOverlays((prev) => {
        if (prev.length >= MAX_OVERLAYS) return prev;
        // Store only a real custom name — NOT a slot-index auto-name. The slot
        // label "Preset N" is derived from the live index wherever it's shown,
        // so it stays correct after a middle overlay is removed (no drift).
        created = { id: newId(), name: (name ?? "").trim(), url };
        const next = [...prev, created];
        writeStorage(next);
        return next;
      });
      return created;
    },
    []
  );

  const remove = useCallback((id: string) => {
    setOverlays((prev) => {
      const next = prev.filter((o) => o.id !== id);
      writeStorage(next);
      return next;
    });
  }, []);

  const rename = useCallback((id: string, name: string) => {
    // Store the raw value (may be empty while the host edits) — the live-room
    // menu falls back to the slot label "Preset N" for display.
    setOverlays((prev) => {
      const next = prev.map((o) => (o.id === id ? { ...o, name } : o));
      writeStorage(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setOverlays(() => {
      writeStorage([]);
      return [];
    });
  }, []);

  return {
    overlays,
    isFull: overlays.length >= MAX_OVERLAYS,
    add,
    remove,
    rename,
    clear,
  };
}
