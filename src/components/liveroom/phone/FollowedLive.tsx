"use client";

// The live bubble with the rooms of the people the reader follows in it. Nothing
// where none of them is live.

import { useEffect } from "react";
import { useRead } from "@/components/token/phone/useRead";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { LiveBubble } from "./LiveBubble";
import { roomPage } from "./roomLazy";
import { useEnterRoom } from "./useEnterRoom";

const AGAIN_MS = 30_000;

/** A development build's way to see a room as its host sees it: `?host=1` on the front
 *  page's address (HomeBalanceHeader's `?maxOrb=` is the precedent). Once a visit. */
let hosted = false;
const hosting = () => process.env.NODE_ENV === "development" && !hosted && new URLSearchParams(window.location.search).get("host") === "1";

export function FollowedLive() {
  const { data } = useRead<{ rooms: FollowedRoom[] }>("/api/streams/live/following", AGAIN_MS);
  const enter = useEnterRoom();
  const first = data?.rooms[0];
  useEffect(() => {
    if (!first) return;
    void roomPage.warm().then(() => {
      if (!hosting()) return;
      hosted = true;
      enter(first, true);
    });
  }, [first, enter]);
  return <LiveBubble rooms={data?.rooms ?? []} onOpen={enter} />;
}
