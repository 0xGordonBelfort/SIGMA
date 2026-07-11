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
}

export function useLiveAds(): LiveAdsApi {
  // Lazy initializer so we never touch storage during SSR.
  const [ads, setAds] = useState<LiveAd[]>(() => readStorage());

  useEffect(() => {
    if (typeof window === "undefined") return;
    const refresh = () => setAds(readStorage());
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

  return {
    ads,
    isFull: ads.length >= MAX_ADS,
    add,
    remove,
    setEnabled,
    rename,
    clear,
  };
}
