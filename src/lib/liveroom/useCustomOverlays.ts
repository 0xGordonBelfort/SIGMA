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

/** Recommended overlay canvas — MODAL-FIRST, 1:1 with the panel it lands on.
 *
 *  THE TARGET. The room's video panel is `width: 100%` of the locked 520px
 *  room shell with a FIXED 288px height (ContentSlot PANEL_HEIGHT_PX). It
 *  measures 486 × 288 CSS px in BOTH the dock and the modal — exactly 27:16
 *  (1.6875) — and because the shell width is locked, it never changes shape.
 *  The canvas is now that measurement verbatim, so an overlay is authored at
 *  the same coordinates it will be displayed at: 1px in the file is 1px on the
 *  panel, edge-to-edge, with no letterbox and no bleed. Nothing has to be
 *  scaled or reasoned about to know where a logo will land.
 *
 *  (The previous 2160 × 1280 was the same 27:16 ratio and already fit the panel
 *  with zero letterbox — this change is about authoring at true size, not about
 *  correcting a fit.)
 *
 *  WHY object-contain STAYS. The modal is a fixed 27:16, but FULLSCREEN fills
 *  the viewport, so its aspect is the viewer's screen — measured 1.675 on a
 *  1680 × 1000 desktop, 1.778 on a 16:9 monitor, wider on an ultrawide. No
 *  fixed image can fill a varying box edge-to-edge; `cover` would crop and
 *  `fill` would stretch. `contain` keeps the SAME upload correct at both
 *  sizes: exact in the modal, scaled up and centred in fullscreen, never
 *  distorted and never cut off.
 *
 *  SHARPNESS. 486 × 288 is 1× — pixel-exact on a standard display. Authoring a
 *  2× export (972 × 576) is the same canvas at the same aspect and stays
 *  pixel-perfect while looking crisper on a Retina panel and in fullscreen,
 *  where the art is scaled up ~3.4×. Stated in the hint rather than made the
 *  default, so the recommended number IS the panel's real size.
 *
 *  SAFE AREA: fullscreen letterboxes by a few percent on non-27:16 screens, so
 *  keep logos and text inside the middle ~90% and let decorative frame edges
 *  run to the bleed. */
export const OVERLAY_RECOMMENDED = {
  width: 486,
  height: 288,
  ratio: "27:16",
  label: "486 × 288 px (27:16)",
  hint: "Recommended: 486 × 288 px (27:16), transparent PNG — the exact size of the room's video screen, so it lands pixel-for-pixel edge-to-edge with no letterbox or bleed. Export at 2× (972 × 576) for a sharper result on Retina and fullscreen. The same file scales to fullscreen without stretching or cropping; keep logos and text inside the middle 90% so nothing is clipped on wider screens.",
  /** A 2× export of the same canvas — identical aspect, pixel-perfect, but
   *  sharper on high-DPR screens and when scaled up to fullscreen. */
  retinaWidth: 972,
  retinaHeight: 576,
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
