"use client";

// useLiveAds — localStorage-backed store for a host's advertisements (video or
// image) played in the live room. Mirrors useCustomOverlays exactly: the
// create-a-space form (Advanced → Advertisements) uploads ads here, and the
// live room reads the SAME store, so an ad saved on the create page is available
// in the room with zero backend round-trip. Trivially upgradeable to a Prisma
// `StreamAd` table later — this hook's public API stays identical.
//
// Storage key: "sigma:live-ads". Value: JSON array of {id,name,url,kind,enabled}.
// We persist only the hosted media URL (from the upload endpoint), never bytes.

import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "sigma:live-ads";
/** Room-level ad-playback policy (skippable + skip-gate seconds). Persisted
 *  separately from the ad list so the create-space choice carries to the room. */
const CONFIG_KEY = "sigma:live-ads:config";

/** Max ads a host can save (keeps the localStorage budget tiny). */
export const MAX_ADS = 8;

export type LiveAdKind = "video" | "image";

export interface LiveAd {
  id: string;
  /** Host-facing label (empty → "Advertisement N" is used at display time). */
  name: string;
  /** Hosted media URL (from the upload endpoint). */
  url: string;
  /** Video vs image — drives the player (video plays to its end, image auto-
   *  dismisses after a fixed window). */
  kind: LiveAdKind;
  /** Enabled → the green "Play Advertisement" dot shows in the room's top bar. */
  enabled: boolean;
}

/** Room-level ad-playback policy, chosen by the creator in the space's
 *  Advanced → Advertisements settings and read by the live room. */
export interface LiveAdConfig {
  /** true → viewers get a Skip button after `skipAfterSec`; false → the ad is
   *  fully forced (no skip control). */
  skippable: boolean;
  /** Seconds a viewer must watch before the Skip button appears (skippable
   *  only; clamped to [SKIP_AFTER_MIN, SKIP_AFTER_MAX]). */
  skipAfterSec: number;
}

export const DEFAULT_AD_CONFIG: LiveAdConfig = {
  // Ads are UNSKIPPABLE by default. A host who has gone to the trouble of
  // uploading a spot almost always wants it watched; the previous default
  // quietly handed every viewer a Skip button five seconds in. Hosts who
  // prefer the softer behaviour turn the toggle on, which is a deliberate
  // choice rather than the silent one.
  skippable: false,
  skipAfterSec: 5,
};
/** Bounds for the "Skip after N seconds" field.
 *
 *  The ceiling used to be 30 SECONDS, which quietly made this a bumper-only
 *  feature: a host could upload a full-length ad, an intro or an outro, but
 *  could never require more than half a minute of it be watched. 30 MINUTES
 *  is the cap now, so the whole runtime of a real advertisement can be
 *  covered. Anything longer than the media itself is harmless — the overlay
 *  ends with the video, so the skip timer simply never elapses. */
export const SKIP_AFTER_MIN = 0;
export const SKIP_AFTER_MAX = 30 * 60;

/** m:ss for a second count. Lives here, beside the bounds it renders, because
 *  BOTH the composer field and the in-room countdown need it — putting it in
 *  either component would make the other import a UI module it has no other
 *  reason to load. */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// In-tab sync (one mount's change re-renders the others); cross-tab sync is the
// native "storage" event. Same two-channel approach as useCustomOverlays.
const SYNC_EVENT = "sigma:live-ads:sync";

function isAd(x: unknown): x is LiveAd {
  const a = x as LiveAd;
  return (
    !!a &&
    typeof a === "object" &&
    typeof a.id === "string" &&
    typeof a.name === "string" &&
    typeof a.url === "string" &&
    (a.kind === "video" || a.kind === "image") &&
    typeof a.enabled === "boolean"
  );
}

function readStorage(): LiveAd[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isAd).slice(0, MAX_ADS);
  } catch {
    return [];
  }
}

function writeStorage(list: LiveAd[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(list.slice(0, MAX_ADS))
    );
    // Microtask (not synchronous) so other mounted instances re-render on the
    // next tick rather than mid-handler — avoids the "update a component while
    // rendering another" warning. See useCustomOverlays for the rationale.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore quota / private-mode — the UI degrades to "ads don't persist" */
  }
}

function clampSkip(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_AD_CONFIG.skipAfterSec;
  return Math.min(SKIP_AFTER_MAX, Math.max(SKIP_AFTER_MIN, Math.round(n)));
}

function readConfig(): LiveAdConfig {
  if (typeof window === "undefined") return DEFAULT_AD_CONFIG;
  try {
    const raw = window.localStorage.getItem(CONFIG_KEY);
    if (!raw) return DEFAULT_AD_CONFIG;
    const p = JSON.parse(raw) as Partial<LiveAdConfig>;
    return {
      skippable:
        typeof p.skippable === "boolean"
          ? p.skippable
          : DEFAULT_AD_CONFIG.skippable,
      skipAfterSec: clampSkip(
        Number(p.skipAfterSec ?? DEFAULT_AD_CONFIG.skipAfterSec)
      ),
    };
  } catch {
    return DEFAULT_AD_CONFIG;
  }
}

function writeConfig(cfg: LiveAdConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(SYNC_EVENT)));
  } catch {
    /* ignore — the UI degrades to "config resets on reload" */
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
  return `ad-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export interface LiveAdsApi {
  /** The host's saved ads (≤ MAX_ADS), oldest first. */
  ads: LiveAd[];
  /** True when MAX_ADS is reached. */
  isFull: boolean;
  /** Save a newly-uploaded ad. New ads are ENABLED by default, so the green
   *  "Play Advertisement" dot appears immediately. No-op (null) once full. */
  add: (url: string, kind: LiveAdKind, name?: string) => LiveAd | null;
  /** Remove an ad by id. */
  remove: (id: string) => void;
  /** Enable / disable an ad (only enabled ads show the green dot in the room). */
  setEnabled: (id: string, enabled: boolean) => void;
  /** Rename an ad. Empty names fall back to "Advertisement N" at display time. */
  rename: (id: string, name: string) => void;
  /** Remove every ad. */
  clear: () => void;

  // ── Playback policy (creator's Advanced → Advertisements settings) ──
  /** Skippable + skip-gate seconds (persisted; read by the room's player). */
  adConfig: LiveAdConfig;
  /** Patch the ad-playback policy. */
  setAdConfig: (patch: Partial<LiveAdConfig>) => void;

  // ── Playback queue (ephemeral, room-scoped — NOT persisted) ──
  /** The ad playing right now (front of the queue), or null. */
  activeAd: LiveAd | null;
  /** Position of the active ad within the current queue, or null when idle.
   *  `index` is 0-based; drives the "Ad 2 of 3" chip in the player. */
  queuePosition: { index: number; total: number } | null;
  /** Ads still queued AFTER the active one. */
  queueRemaining: number;
  /** Start a back-to-back playback queue from a list of ad ids. */
  playQueue: (ids: string[]) => void;
  /** Convenience: play a single ad (queue of one). */
  playAd: (id: string) => void;
  /** Advance to the next queued ad; clears playback when the queue drains.
   *  Call this from the player's onEnded (video ended / image window / skip). */
  advanceQueue: () => void;
  /** Stop playback immediately and clear the queue. */
  stopAds: () => void;
}

export function useLiveAds(): LiveAdsApi {
  // Lazy initializer so we never touch storage during SSR.
  const [ads, setAds] = useState<LiveAd[]>(() => readStorage());
  const [config, setConfig] = useState<LiveAdConfig>(() => readConfig());
  // Ephemeral playback queue — live session state, deliberately NOT persisted
  // (a reload should not resume a half-played ad break).
  const [queue, setQueue] = useState<{ ids: string[]; index: number }>({
    ids: [],
    index: 0,
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => {
      setAds(readStorage());
      setConfig(readConfig());
    };
    window.addEventListener("storage", refresh);
    window.addEventListener(SYNC_EVENT, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SYNC_EVENT, refresh);
    };
  }, []);

  const add = useCallback(
    (url: string, kind: LiveAdKind, name?: string): LiveAd | null => {
      let created: LiveAd | null = null;
      setAds((prev) => {
        if (prev.length >= MAX_ADS) return prev;
        created = {
          id: newId(),
          name: (name ?? "").trim(),
          url,
          kind,
          enabled: true,
        };
        const next = [...prev, created];
        writeStorage(next);
        return next;
      });
      return created;
    },
    []
  );

  const remove = useCallback((id: string) => {
    setAds((prev) => {
      const next = prev.filter((a) => a.id !== id);
      writeStorage(next);
      return next;
    });
  }, []);

  const setEnabled = useCallback((id: string, enabled: boolean) => {
    setAds((prev) => {
      const next = prev.map((a) => (a.id === id ? { ...a, enabled } : a));
      writeStorage(next);
      return next;
    });
  }, []);

  const rename = useCallback((id: string, name: string) => {
    setAds((prev) => {
      const next = prev.map((a) => (a.id === id ? { ...a, name } : a));
      writeStorage(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setAds(() => {
      writeStorage([]);
      return [];
    });
  }, []);

  const setAdConfig = useCallback((patch: Partial<LiveAdConfig>) => {
    setConfig((prev) => {
      const next: LiveAdConfig = {
        skippable: patch.skippable ?? prev.skippable,
        skipAfterSec:
          patch.skipAfterSec != null
            ? clampSkip(patch.skipAfterSec)
            : prev.skipAfterSec,
      };
      writeConfig(next);
      return next;
    });
  }, []);

  const playQueue = useCallback((ids: string[]) => {
    setQueue({ ids, index: 0 });
  }, []);

  const playAd = useCallback((id: string) => {
    setQueue({ ids: [id], index: 0 });
  }, []);

  const advanceQueue = useCallback(() => {
    setQueue((q) => {
      const nextIdx = q.index + 1;
      // Past the end → the ad break is over; return to the live feed.
      if (nextIdx >= q.ids.length) return { ids: [], index: 0 };
      return { ids: q.ids, index: nextIdx };
    });
  }, []);

  const stopAds = useCallback(() => {
    setQueue({ ids: [], index: 0 });
  }, []);

  const currentId = queue.ids[queue.index] ?? null;
  const activeAd = currentId
    ? ads.find((a) => a.id === currentId) ?? null
    : null;
  const queuePosition =
    queue.ids.length > 0
      ? { index: queue.index, total: queue.ids.length }
      : null;
  const queueRemaining = Math.max(0, queue.ids.length - queue.index - 1);

  return {
    ads,
    isFull: ads.length >= MAX_ADS,
    add,
    remove,
    setEnabled,
    rename,
    clear,
    adConfig: config,
    setAdConfig,
    activeAd,
    queuePosition,
    queueRemaining,
    playQueue,
    playAd,
    advanceQueue,
    stopAds,
  };
}
