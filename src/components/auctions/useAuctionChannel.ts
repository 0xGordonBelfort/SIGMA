"use client";

// Auctions — realtime hooks on the house Supabase BROADCAST pattern (the
// same channel discipline as DMs and notifications: browser client,
// .on("broadcast") subscribers, removeChannel cleanup — never
// postgres_changes). Two shapes:
//
//   useAuctionChannel(auctionId, onBid)  — one auction's live feed (the
//                                          bid modal's ladder)
//   useAuctionsBoard(onBid)              — the board-wide firehose (the
//                                          grid updates every card from ONE
//                                          subscription instead of N)
//
// Broadcasts are best-effort by design; callers pair these with the REST
// polling fallback (GET /api/auctions) so a dropped socket only ever means
// "slower", never "wrong".

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  auctionChannel,
  AUCTIONS_BOARD_CHANNEL,
  AUCTION_BID_EVENT,
  type AuctionBidEvent,
} from "@/lib/auctions/realtime";

function useBroadcast(channelName: string | null, onBid: (e: AuctionBidEvent) => void) {
  // Keep the latest callback without resubscribing per render.
  const cb = useRef(onBid);
  cb.current = onBid;

  useEffect(() => {
    if (!channelName) return;
    const supabase = createClient();
    const channel = supabase
      .channel(channelName)
      .on("broadcast", { event: AUCTION_BID_EVENT }, (msg) => {
        const e = msg.payload as AuctionBidEvent | undefined;
        if (e && typeof e.auctionId === "string") cb.current(e);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [channelName]);
}

/** Live bid feed for ONE auction (pass null to idle, e.g. demo rows). */
export function useAuctionChannel(auctionId: string | null, onBid: (e: AuctionBidEvent) => void) {
  useBroadcast(auctionId ? auctionChannel(auctionId) : null, onBid);
}

/** The board-wide feed — one subscription updates every visible card. */
export function useAuctionsBoard(onBid: (e: AuctionBidEvent) => void) {
  useBroadcast(AUCTIONS_BOARD_CHANNEL, onBid);
}
