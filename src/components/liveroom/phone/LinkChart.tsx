"use client";

// The host picks what the room's Chart tab shows (founder, 2026-12-27: "a 'link chart
// button' that lets them search tokens and link them to the live room chart tab"): the
// app's own search for a token, perps among them, over the room.

import { LinkTokenSheet } from "@/components/token/phone/LinkToken";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { showUnder } from "./openRoom";
import { link, useDesk, type Linked } from "./roomDesk";

export function LinkChart({ onDone, onClose }: { /** It is linked, and the room shows it. */ onDone: () => void; onClose: () => void }) {
  const desk = useDesk();
  const show = (next: Linked) => {
    link(next);
    showUnder("room");
    onDone();
  };
  return (
    <LinkTokenSheet
      linked={desk?.linked?.token ?? null}
      // No NFT collections: the tab is a chart to trade on.
      market
      real={desk !== null && !isDemoRoomId(desk.room)}
      onPick={(found) => {
        const { launch, opts } = found.open();
        show({ ticker: found.row.symbol, imageUrl: found.row.imageUrl, token: { chain: found.row.chain, address: found.row.tokenAddress }, page: { launch, opts } });
      }}
      onAsset={(asset) => show({ ticker: asset.ticker, imageUrl: asset.imageUrl, token: null, page: { coin: asset.key } })}
      onClose={onClose}
    />
  );
}
