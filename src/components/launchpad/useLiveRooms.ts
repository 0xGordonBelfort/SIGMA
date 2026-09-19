"use client";

// useLiveRooms — fetches the per-token live-room signal from
// GET /api/launchpad/{mint}/live-rooms?creator=<handle> and keeps it fresh on
// a light poll. Drives the "Voice chat" button on the expanded token view:
//   • featuredCount                 → the green pulsing count badge (creator
//                                      room + community rooms talking about it)
//   • creatorLive / creatorStreamId → the hover's "Creator is live" row + deep link
//   • othersCount                   → the hover's "N community rooms" row
//     (other LIVE rooms featuring this token as their trade/overlay token)

import { useEffect, useState } from "react";

/** A single LIVE room featuring this token, as returned by the endpoint. */
export interface LiveRoom {
  streamId: string;
  /** LiveKit room name — used to embed the host's live camera feed. */
  roomName?: string;
  title: string;
  role: "trade" | "overlay" | "pinned";
  /** Broadcast medium — drives the bubble's mic/camera icon + label. */
  media: "audio" | "video";
  /** Live headcount in the room right now (from LiveKit). */
  listeners: number;
  host: {
    id: string;
    username: string | null;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

export interface LiveRoomsInfo {
  /** Is the token's creator hosting a LIVE room featuring this token? */
  creatorLive: boolean;
  /** That room's id (the pill's click target / deep link). */
  creatorStreamId: string | null;
  /** Other LIVE rooms featuring this token (trade/overlay), excl. the creator's. */
  othersCount: number;
  /** Combined count of LIVE rooms featuring this token as their trade/overlay
   *  token — the creator's own room + every community room. */
  featuredCount: number;
  /** Total live listeners across the featured rooms (the badge number). */
  totalListeners: number;
  /** The featured rooms themselves (host + media + listeners), for the drawer. */
  rooms: LiveRoom[];
  /** All LIVE rooms attached to this token (any role) — for completeness. */
  count: number;
}

const EMPTY: LiveRoomsInfo = {
  creatorLive: false,
  creatorStreamId: null,
  othersCount: 0,
  featuredCount: 0,
  totalListeners: 0,
  rooms: [],
  count: 0,
};

const POLL_MS = 30_000;

// Module-level poller store — ONE fetch loop per endpoint URL no matter how
// many components subscribe. An open TradeViewV2 mounts this hook at least
// twice for the same mint (TradeViewV2 + Tv2AdPanel), and each mount used to
// run its own 30s interval, multiplying the server's LiveKit fan-out.
// Refcounted: the first subscriber starts the loop, the last one tears it
// down and drops the cache entry.
type StoreEntry = {
  info: LiveRoomsInfo;
  subs: Set<(i: LiveRoomsInfo) => void>;
  timer: number;
  inFlight: boolean;
};
const store = new Map<string, StoreEntry>();

async function pollUrl(url: string, initial = false) {
  const entry = store.get(url);
  if (!entry || entry.inFlight) return;
  // Hidden tab → skip the INTERVAL round-trips (house poller rule); the
  // interval keeps ticking and fetching resumes on the first tick after
  // refocus. The initial fetch goes through regardless — a background tab
  // (cmd-clicked open) must still have data when the user switches to it.
  if (!initial && typeof document !== "undefined" && document.hidden) return;
  entry.inFlight = true;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const d = await res.json();
    const cur = store.get(url);
    if (!cur) return; // last subscriber left while the fetch was in flight
    cur.info = {
      creatorLive: !!d.creatorLive,
      creatorStreamId: d.creatorStreamId ?? null,
      othersCount: Number(d.othersCount ?? 0),
      featuredCount: Number(d.featuredCount ?? 0),
      totalListeners: Number(d.totalListeners ?? 0),
      rooms: Array.isArray(d.rooms) ? (d.rooms as LiveRoom[]) : [],
      count: Number(d.count ?? 0),
    };
    cur.subs.forEach((fn) => fn(cur.info));
  } catch {
    /* network hiccup — keep the last good value */
  } finally {
    const cur = store.get(url);
    if (cur) cur.inFlight = false;
  }
}

function subscribeLiveRooms(
  url: string,
  fn: (i: LiveRoomsInfo) => void
): () => void {
  let entry = store.get(url);
  if (!entry) {
    entry = {
      info: EMPTY,
      subs: new Set(),
      timer: window.setInterval(() => void pollUrl(url), POLL_MS),
      inFlight: false,
    };
    store.set(url, entry);
    void pollUrl(url, true);
  } else if (entry.info !== EMPTY) {
    fn(entry.info); // late subscriber gets the cached value immediately
  }
  entry.subs.add(fn);
  return () => {
    const cur = store.get(url);
    if (!cur) return;
    cur.subs.delete(fn);
    if (cur.subs.size === 0) {
      window.clearInterval(cur.timer);
      store.delete(url);
    }
  };
}

export function useLiveRooms(
  mint: string | null | undefined,
  creator?: string | null
): LiveRoomsInfo {
  const [info, setInfo] = useState<LiveRoomsInfo>(EMPTY);

  useEffect(() => {
    if (!mint) {
      setInfo(EMPTY);
      return;
    }
    const url =
      `/api/launchpad/${encodeURIComponent(mint)}/live-rooms` +
      (creator ? `?creator=${encodeURIComponent(creator)}` : "");
    return subscribeLiveRooms(url, setInfo);
  }, [mint, creator]);

  return info;
}
