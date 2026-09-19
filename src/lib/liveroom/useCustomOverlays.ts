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
// New saves are capped at MAX_OVERLAYS (= the number of preset slots) so the
// localStorage budget stays tiny — we store only the hosted image URL, never
// the bytes.
//
// ⚠️ THE CAP DROPPED FROM 5 TO 4 (the Overlays menu now shows exactly four
// slots, one per OCV channel). READING NO LONGER TRUNCATES. It used to
// `.slice(0, MAX_OVERLAYS)` on the way in, which would have SILENTLY DELETED a
// 5th overlay saved under the old cap the first time anything wrote back. So:
//   • READ keeps every valid entry (bounded only by STORAGE_HARD_CAP);
//   • ADD refuses past MAX_OVERLAYS, so nothing can create a 5th from here on;
//   • the room's Overlays menu renders MAX_OVERLAYS slots, so a legacy 5th is
//     not selectable — but it is still listed, nameable and DELETABLE in the
//     create-a-space form's Advanced → Custom Overlays list, which maps the
//     whole array. Invisible in one place, recoverable in the other, destroyed
//     nowhere.

import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "sigma:custom-overlays";

/** Preset slots in the live-room Overlays menu (Preset 1..N), and the ceiling
 *  on NEW saves. One per OCV channel. */
export const MAX_OVERLAYS = 4;

/** Absolute ceiling on what may sit in storage, whatever put it there. Higher
 *  than MAX_OVERLAYS purely so entries saved under an older, larger cap
 *  survive; it exists to bound a hand-written or legacy value, never to trim a
 *  host's data down to the current cap. */
const STORAGE_HARD_CAP = 12;

/* ── The overlay canvas: VECTOR-FIRST, authored 1:1 with the panel ─────────
 *
 *  THE BASE REFERENCE. The room's video panel is `width: 100%` of the locked
 *  520px room shell with a FIXED 288px height (ContentSlot PANEL_HEIGHT_PX).
 *  It measures 486 × 288 CSS px in BOTH the dock and the modal — exactly 27:16
 *  (1.6875) — and because the shell width is locked, it never changes shape.
 *  That measurement IS the recommendation, so an overlay is authored at the
 *  coordinates it will be displayed at: 1 unit in the file is 1 CSS px on the
 *  panel, edge-to-edge, no letterbox and no bleed.
 *
 *  VECTOR FIRST. For an SVG the 486 × 288 is the VIEWBOX — the authoring grid,
 *  not a pixel ceiling. Vector art has no pixel grid to lose, so the browser
 *  rasterises it at whatever size it is painted at, times the device pixel
 *  ratio: crisp at 486 wide in the dock, crisp at ~1672 wide in fullscreen,
 *  crisp on a Retina panel at either. No raster export can do that — a PNG has
 *  a fixed grid and fullscreen upscales it ~3.4×, which is exactly the
 *  "softness" complaint. Hence SVG is the headline format and the retina
 *  guidance below applies ONLY to raster.
 *
 *  RASTER STILL WORKS. PNG / JPG / WebP keep rendering unchanged — overlays
 *  already saved must not break — and for those the 2× export (972 × 576) is
 *  still the right advice.
 */
const BASE_WIDTH = 486;
const BASE_HEIGHT = 288;

/** The panel's aspect and the authoring grid's aspect: 27:16 = 1.6875 exactly. */
export const OVERLAY_BASE_ASPECT = BASE_WIDTH / BASE_HEIGHT;

export const OVERLAY_RECOMMENDED = {
  /** Base reference canvas / SVG viewBox. 1 unit = 1 CSS px on the modal and
   *  dock panel. Also the export size used by the bench fixtures. */
  width: BASE_WIDTH,
  height: BASE_HEIGHT,
  aspect: OVERLAY_BASE_ASPECT,
  ratio: "27:16",
  label: "SVG on a 486 × 288 viewBox (27:16)",
  /** The format that actually satisfies "sharp at every scale". */
  preferredFormat: "svg",
  /** `accept` for the upload input — SVG first, raster kept for compatibility.
   *  `.svg` is listed alongside the MIME type because some OS file pickers
   *  match on extension only. */
  accept: "image/svg+xml,.svg,image/png,image/jpeg,image/webp",
  hint: "Recommended: SVG drawn on a 486 × 288 (27:16) viewBox — vector has no pixel grid, so it stays sharp at the 486 × 288 modal and dock panel and again when fullscreen scales it ~3.4×. PNG, JPG and WebP still work; export those at 2× (972 × 576), since a raster overlay is the one that softens when it is blown up. At 27:16 the overlay fills the modal and dock panel edge-to-edge with no letterbox, and on a differently-shaped fullscreen it still fills edge-to-edge, cropping only the outer bleed — so keep logos and text inside the middle 90%.",
  /** RASTER ONLY: a 2× export of the same canvas — identical aspect, but it
   *  survives the fullscreen upscale. Meaningless for SVG. */
  retinaWidth: BASE_WIDTH * 2,
  retinaHeight: BASE_HEIGHT * 2,
  /** Fraction of the canvas guaranteed visible in every presentation. Anything
   *  outside this is BLEED: on a screen whose shape differs from 27:16 the
   *  renderer fills edge-to-edge and the bleed is what gets cropped. */
  safeAreaPct: 90,
} as const;

/* ── The fit rule ─────────────────────────────────────────────────────────
 *
 *  A fixed-aspect asset cannot fill a varying-aspect box without letterboxing,
 *  cropping, or stretching. Stretching is never acceptable (it is visible
 *  distortion), so the choice is letterbox (`contain`) or crop (`cover`), and
 *  it depends on HOW different the two shapes are:
 *
 *    • Same shape (modal 1.6875, dock 1.6875, and any screen that matches):
 *      `contain` and `cover` are IDENTICAL — the asset fills exactly 1:1, zero
 *      letterbox, zero crop. This is the common case and it is free.
 *    • Moderately different (most real screens — 16:9 is 1.7778 vs 1.6875, a
 *      5.1% crop; the measured 1680 × 1000 fullscreen is 1.675, a 0.7% crop):
 *      `cover`, so it fills edge-to-edge with NO letterbox and the few percent
 *      lost is bleed the safe area already told authors not to use.
 *    • Wildly different (a 21:9 ultrawide at 2.333 would crop 27.7% of the
 *      height with `cover` — that eats a whole lower third): `contain`.
 *      A letterbox is honest; butchering the art is not.
 *
 *  THE THRESHOLD IS NOT A TASTE CALL — it is safeAreaPct. The safe area is the
 *  centred middle 90%, so the outer 10% is declared-disposable bleed, split
 *  5% per edge. `cover` crops symmetrically, so it stays inside the promise
 *  exactly while the total cropped fraction is ≤ 10%. Past that it would start
 *  eating content the author was told was safe, so it flips to `contain`.
 *
 *  For the 27:16 base that budget spans target aspects 1.519 → 1.875, which
 *  covers 16:10 (1.6), the measured fullscreen (1.675), 27:16 (exact) and 16:9
 *  (1.778) — i.e. essentially every laptop and monitor — and excludes only the
 *  genuinely extreme shapes, which is the intent.
 */

export type OverlayFit = "cover" | "contain";

/** Fraction of the asset `cover` may crop before the safe area is at risk. */
export const OVERLAY_CROP_BUDGET = (100 - OVERLAY_RECOMMENDED.safeAreaPct) / 100;

/** How much of the asset `cover` would crop, 0..1, filling a box of
 *  `targetAspect` with art of `assetAspect`. The crop lands on ONE axis: the
 *  height when the box is wider than the art, the width when it is taller. */
export function overlayCropFraction(
  assetAspect: number,
  targetAspect: number
): number {
  if (!Number.isFinite(assetAspect) || !Number.isFinite(targetAspect)) return 0;
  if (assetAspect <= 0 || targetAspect <= 0) return 0;
  return 1 - Math.min(assetAspect, targetAspect) / Math.max(assetAspect, targetAspect);
}

/** The object-fit to paint an overlay with. `cover` (fills edge-to-edge, no
 *  letterbox) while the crop stays within the bleed budget, `contain`
 *  (letterboxed but whole) once it would not. Degenerate inputs — an image
 *  that has not reported a size, a box with no height — score 0 crop and so
 *  return `cover`, the correct answer for a compliant asset; a real mismatch
 *  is caught on the next measurement, once the sizes are known. */
export function overlayObjectFit(
  assetAspect: number,
  targetAspect: number
): OverlayFit {
  return overlayCropFraction(assetAspect, targetAspect) <= OVERLAY_CROP_BUDGET
    ? "cover"
    : "contain";
}

/** True for a vector overlay (hosted `.svg` or an inline SVG data URI). Used
 *  to label presets and to skip raster-only advice — NOT to choose the fit,
 *  which depends on shape, not format. */
export function isVectorOverlayUrl(url: string): boolean {
  const u = url.trim().toLowerCase();
  if (u.startsWith("data:")) return u.startsWith("data:image/svg+xml");
  // Ignore any query string / hash on a hosted asset.
  return u.split(/[?#]/, 1)[0].endsWith(".svg");
}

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
    // NOT sliced to MAX_OVERLAYS — see the cap note in the header. Anything
    // already saved comes back whole.
    return parsed.filter(isOverlay).slice(0, STORAGE_HARD_CAP);
  } catch {
    return [];
  }
}

function writeStorage(list: CustomOverlay[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      // Write back exactly what the caller holds (bounded by the hard cap).
      // Slicing to MAX_OVERLAYS here is what would delete a legacy 5th on the
      // next unrelated rename.
      JSON.stringify(list.slice(0, STORAGE_HARD_CAP))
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
  /** The host's saved overlays, oldest first. Normally ≤ MAX_OVERLAYS; may be
   *  longer if entries were saved under an older, larger cap — reading never
   *  discards those (see the header). */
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

  /* ⚠️ WHY A REF AND NOT `setState(prev => …)` — the same bug useObsScenes
   * documents at length. `add` RETURNS the overlay it created, and computing
   * that inside a setState updater is wrong: React only runs an updater
   * eagerly when the fibre has no work queued, so straight after any other
   * state change the updater is DEFERRED to render and the caller reads back
   * `null` for an overlay that was in fact saved. (It also meant writeStorage
   * ran inside the updater — i.e. during render, twice under StrictMode.)
   *
   * So the ref is the synchronous source of truth for every WRITE: mutators
   * read `ref.current`, compute the next list, persist it, update the ref, and
   * hand the same value to setState purely to trigger a re-render. */
  const ref = useRef<CustomOverlay[]>(overlays);

  const commit = useCallback((next: CustomOverlay[]) => {
    ref.current = next;
    writeStorage(next);
    setOverlays(next);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => {
      const fresh = readStorage();
      ref.current = fresh;
      setOverlays(fresh);
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const add = useCallback(
    (url: string, name?: string): CustomOverlay | null => {
      const prev = ref.current;
      if (prev.length >= MAX_OVERLAYS) return null;
      // Store only a real custom name — NOT a slot-index auto-name. The slot
      // label "Preset N" is derived from the live index wherever it's shown,
      // so it stays correct after a middle overlay is removed (no drift).
      const created: CustomOverlay = {
        id: newId(),
        name: (name ?? "").trim(),
        url,
      };
      commit([...prev, created]);
      return created;
    },
    [commit]
  );

  const remove = useCallback(
    (id: string) => {
      commit(ref.current.filter((o) => o.id !== id));
    },
    [commit]
  );

  const rename = useCallback(
    (id: string, name: string) => {
      // Store the raw value (may be empty while the host edits) — the live-room
      // menu falls back to the slot label "Preset N" for display.
      commit(ref.current.map((o) => (o.id === id ? { ...o, name } : o)));
    },
    [commit]
  );

  const clear = useCallback(() => {
    commit([]);
  }, [commit]);

  return {
    overlays,
    isFull: overlays.length >= MAX_OVERLAYS,
    add,
    remove,
    rename,
    clear,
  };
}
