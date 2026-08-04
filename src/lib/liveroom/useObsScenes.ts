"use client";

// useObsScenes — localStorage-backed store for a host's OBS browser-source
// URLs ("scenes") plus which one is currently selected.
//
// WHAT THIS IS FOR. A host who already runs OBS has a finished scene — cameras,
// cuts, their own overlays — and would rather pipe THAT into the live room than
// rebuild it here. OBS exposes such a scene as a browser source URL. The room's
// ⋯ → OBS Capture page lets the host paste one, name it, keep several (many
// creators have a "Just Chatting" scene, a "Gameplay" scene, …) and select
// which is the intended primary feed.
//
// ⚠️⚠️ WHERE THE LINE FALLS — READ THIS BEFORE BELIEVING THE UI.
// Everything in this module is REAL: the URL is validated, saved, named,
// listed, selected, removed, and it survives a reload. What does NOT exist
// anywhere in this repo is the media-ingest step — nothing pulls that URL,
// decodes it and publishes it as the room's video track. So selecting a scene
// records an INTENT; the video panel does not change. The OBS Capture page
// says exactly that on screen, and the select action flashes the house toast
// saying it too. Do not read `activeId` as "the room is showing OBS".
//
// STORAGE. Mirrors useCustomOverlays exactly — same two-channel sync (a custom
// event for other mounts in this tab, the native "storage" event across tabs),
// same defensive parse, same swallow-on-quota write, same lazy initializer so
// SSR never touches storage. One difference: the value is an OBJECT
// `{scenes, activeId}` rather than a bare array, because the selection has to
// persist alongside the list and one key keeps the two atomic. A legacy bare
// array is still accepted on read so an early value can never crash the room.
//
// Storage key: "sigma:obs-scenes".
// Value: {"scenes":[{id,name,url}],"activeId":string|null}.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const STORAGE_KEY = "sigma:obs-scenes";

/** How many OBS scenes a host may keep. Generous enough for a real scene
 *  collection, small enough that the localStorage budget stays trivial (we
 *  store a URL and a short name, never any media). */
export const MAX_OBS_SCENES = 6;

/** Max characters kept for a scene name — keeps the menu row on one line and
 *  bounds what a paste can put into storage. */
export const MAX_OBS_NAME_LEN = 40;

// In-tab sync (one mount's change re-renders the others); cross-tab sync is the
// native "storage" event. Same two-channel approach as useCustomOverlays.
const SYNC_EVENT = "sigma:obs-scenes:sync";

export interface ObsScene {
  id: string;
  /** Host-facing label. Never empty — falls back to the URL's host on save. */
  name: string;
  /** The OBS browser source URL, already validated by parseObsSourceUrl. */
  url: string;
}

export interface ObsScenesState {
  scenes: ObsScene[];
  /** Selected scene id, or null for "not capturing". */
  activeId: string | null;
}

/* ── URL validation ───────────────────────────────────────────────────────
 *
 * An OBS browser source is a WEB PAGE the host points OBS at, so the only
 * shapes worth accepting are http: and https:. Rejecting everything else is
 * not pedantry — `javascript:` and `data:` URLs are the ones that would turn a
 * pasted string into an injection the day this value reaches an <iframe src>,
 * and validating at the door means the store can never hold one. Anything the
 * URL parser cannot parse is rejected outright rather than half-fixed.
 */

export type ObsUrlResult =
  | { ok: true; url: string; host: string; secure: boolean }
  | { ok: false; reason: string };

export function parseObsSourceUrl(raw: string): ObsUrlResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: false, reason: "Paste an OBS browser source URL." };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      reason: "That is not a full URL — include http:// or https://.",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: `Only http:// and https:// sources are allowed (got ${parsed.protocol}).`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, reason: "That URL has no host." };
  }
  return {
    ok: true,
    url: parsed.toString(),
    host: parsed.hostname,
    secure: parsed.protocol === "https:",
  };
}

/** A sensible default name for a pasted URL — the host, or the last path
 *  segment when the host is a bare localhost/IP (which is what OBS's own
 *  local sources look like). */
export function suggestObsSceneName(url: string): string {
  const parsed = parseObsSourceUrl(url);
  if (!parsed.ok) return "OBS scene";
  const seg = new URL(parsed.url).pathname
    .split("/")
    .filter(Boolean)
    .pop();
  const isLocal =
    parsed.host === "localhost" ||
    parsed.host === "127.0.0.1" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(parsed.host);
  const base = isLocal ? (seg ?? parsed.host) : parsed.host.replace(/^www\./, "");
  return base.slice(0, MAX_OBS_NAME_LEN) || "OBS scene";
}

/* ── Storage ──────────────────────────────────────────────────────────── */

const EMPTY: ObsScenesState = { scenes: [], activeId: null };

function isScene(x: unknown): x is ObsScene {
  return (
    !!x &&
    typeof x === "object" &&
    typeof (x as ObsScene).id === "string" &&
    typeof (x as ObsScene).name === "string" &&
    typeof (x as ObsScene).url === "string" &&
    // Re-validate on READ too: a URL that fails the door check now (hand-edited
    // localStorage, or a rule we tightened since) must not come back to life.
    parseObsSourceUrl((x as ObsScene).url).ok
  );
}

function normalize(scenes: ObsScene[], activeId: unknown): ObsScenesState {
  const capped = scenes.slice(0, MAX_OBS_SCENES);
  // A dangling activeId (its scene was removed, or never existed) collapses to
  // null rather than pointing at nothing.
  const id =
    typeof activeId === "string" && capped.some((s) => s.id === activeId)
      ? activeId
      : null;
  return { scenes: capped, activeId: id };
}

function readStorage(): ObsScenesState {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    // Legacy / hand-written bare array — accept, with no selection.
    if (Array.isArray(parsed)) {
      return normalize(parsed.filter(isScene), null);
    }
    if (!parsed || typeof parsed !== "object") return EMPTY;
    const obj = parsed as { scenes?: unknown; activeId?: unknown };
    const list = Array.isArray(obj.scenes) ? obj.scenes.filter(isScene) : [];
    return normalize(list, obj.activeId);
  } catch {
    return EMPTY;
  }
}

function writeStorage(state: ObsScenesState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(normalize(state.scenes, state.activeId))
    );
    // Microtask (not synchronous) so other mounted instances re-render on the
    // next tick rather than mid-handler — avoids the "update a component while
    // rendering another" warning. Same rationale as useCustomOverlays.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode — the UI degrades to "scenes don't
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
  return `obs-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export interface ObsScenesApi {
  /** The host's saved scenes (≤ MAX_OBS_SCENES), oldest first. */
  scenes: ObsScene[];
  /** Selected scene id, or null for "not capturing". */
  activeId: string | null;
  /** The selected scene object, or null. */
  activeScene: ObsScene | null;
  /** True when every slot is used. */
  isFull: boolean;
  /** Validate + save a pasted URL. Returns the scene, or an error string.
   *  Re-selecting an already-saved URL returns the existing scene instead of
   *  duplicating it. */
  add: (url: string, name?: string) => { scene: ObsScene } | { error: string };
  /** Remove a scene. If it was selected, the selection clears. */
  remove: (id: string) => void;
  /** Rename a scene. An empty name falls back to the URL-derived default. */
  rename: (id: string, name: string) => void;
  /** Select a scene (or null to stop capturing). Unknown ids are ignored. */
  select: (id: string | null) => void;
  /** Remove every scene and clear the selection. */
  clear: () => void;
}

export function useObsScenes(): ObsScenesApi {
  // Lazy initializer so we never touch storage during SSR.
  const [state, setState] = useState<ObsScenesState>(() => readStorage());

  /* ⚠️ WHY A REF AND NOT `setState(prev => …)`.
   *
   * `add` has to RETURN what it did, so the caller can show the saved scene's
   * name or the reason it refused. Computing that inside a setState updater
   * looks natural and is WRONG: React only runs an updater eagerly when the
   * fibre has no work queued, so straight after any other state change (an
   * error message, say) the updater is DEFERRED to render and the value the
   * caller reads back is whatever was there before. That bug shipped for
   * exactly one browser round here — the scene was written to localStorage and
   * the UI simultaneously said "Could not save that scene."
   *
   * So the ref is the synchronous source of truth for every WRITE: mutators
   * read `ref.current`, compute the next value, persist it, update the ref,
   * and hand the same value to setState purely to trigger a re-render. Reads
   * still come from `state` so React drives rendering normally, and the
   * storage/sync listener refreshes both together. */
  const ref = useRef<ObsScenesState>(state);

  const commit = useCallback((next: ObsScenesState) => {
    ref.current = next;
    writeStorage(next);
    setState(next);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => {
      const fresh = readStorage();
      ref.current = fresh;
      setState(fresh);
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const add = useCallback(
    (url: string, name?: string): { scene: ObsScene } | { error: string } => {
      const parsed = parseObsSourceUrl(url);
      if (!parsed.ok) return { error: parsed.reason };
      const prev = ref.current;
      // Saving a URL that is already saved SELECTS it rather than duplicating
      // it — a host re-pasting the same link means "use this one".
      const existing = prev.scenes.find((s) => s.url === parsed.url);
      if (existing) {
        if (prev.activeId !== existing.id) {
          commit({ ...prev, activeId: existing.id });
        }
        return { scene: existing };
      }
      if (prev.scenes.length >= MAX_OBS_SCENES) {
        return {
          error: `You can keep ${MAX_OBS_SCENES} scenes — remove one first.`,
        };
      }
      const clean = (name ?? "").trim().slice(0, MAX_OBS_NAME_LEN);
      const scene: ObsScene = {
        id: newId(),
        name: clean || suggestObsSceneName(parsed.url),
        url: parsed.url,
      };
      commit({
        scenes: [...prev.scenes, scene],
        // First scene saved becomes the selected one — the host pasted it
        // because they want to use it; any later one they select explicitly.
        activeId: prev.scenes.length === 0 ? scene.id : prev.activeId,
      });
      return { scene };
    },
    [commit]
  );

  const remove = useCallback(
    (id: string) => {
      const prev = ref.current;
      if (!prev.scenes.some((s) => s.id === id)) return;
      commit(normalize(prev.scenes.filter((s) => s.id !== id), prev.activeId));
    },
    [commit]
  );

  const rename = useCallback(
    (id: string, name: string) => {
      const prev = ref.current;
      if (!prev.scenes.some((s) => s.id === id)) return;
      commit({
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === id
            ? {
                ...s,
                name:
                  name.trim().slice(0, MAX_OBS_NAME_LEN) ||
                  suggestObsSceneName(s.url),
              }
            : s
        ),
      });
    },
    [commit]
  );

  const select = useCallback(
    (id: string | null) => {
      const prev = ref.current;
      if (id !== null && !prev.scenes.some((s) => s.id === id)) return;
      if (prev.activeId === id) return;
      commit({ ...prev, activeId: id });
    },
    [commit]
  );

  const clear = useCallback(() => commit(EMPTY), [commit]);

  const activeScene = useMemo(
    () => state.scenes.find((s) => s.id === state.activeId) ?? null,
    [state.scenes, state.activeId]
  );

  return {
    scenes: state.scenes,
    activeId: state.activeId,
    activeScene,
    isFull: state.scenes.length >= MAX_OBS_SCENES,
    add,
    remove,
    rename,
    select,
    clear,
  };
}
