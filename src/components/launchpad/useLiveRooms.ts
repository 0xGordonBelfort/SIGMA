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
    let alive = true;
    const url =
      `/api/launchpad/${encodeURIComponent(mint)}/live-rooms` +
      (creator ? `?creator=${encodeURIComponent(creator)}` : "");

    const load = async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok || !alive) return;
        const d = await res.json();
        if (!alive) return;
        setInfo({
          creatorLive: !!d.creatorLive,
          creatorStreamId: d.creatorStreamId ?? null,
          othersCount: Number(d.othersCount ?? 0),
          featuredCount: Number(d.featuredCount ?? 0),
          totalListeners: Number(d.totalListeners ?? 0),
          rooms: Array.isArray(d.rooms) ? (d.rooms as LiveRoom[]) : [],
          count: Number(d.count ?? 0),
        });
      } catch {
        /* network hiccup — keep the last good value */
      }
    };

    load();
    const t = window.setInterval(load, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [mint, creator]);

  return info;
}
