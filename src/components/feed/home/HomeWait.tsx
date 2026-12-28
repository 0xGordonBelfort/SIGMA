"use client";

// The phone's /feed on its way: the header as it stands before the balance is known, an empty
// banner over the DEX or the live bubbles' place over the timeline, and rows that are waiting.
// So nothing moves when the page comes. None of the tabs is named.

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { homeTabOf } from "@/components/nav/dexView";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { keptRead } from "@/components/token/phone/useRead";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { FOLLOWED_ROOMS } from "@/lib/streams/followedRooms";
import { cn } from "@/lib/utils";
import s from "./home.module.css";

export function HomeWait() {
  const dex = homeTabOf(useSearchParams().get("tab")) === null;
  // As far as that has been read: nobody live, and nothing stands there.
  const [live] = useState(() => (keptRead<{ rooms: unknown[] }>(FOLLOWED_ROOMS)?.rooms.length ?? 0) > 0);
  return (
    <div className={s.wait}>
      <div className={s.balance} aria-hidden="true">
        <div className={s.markRow}>
          <span className={s.waitMark}>
            <SigmaMark size={34} title="" />
          </span>
          <span className={s.search}>
            <Search size={17} strokeWidth={2.25} />
          </span>
          <span className={s.live} />
          <span className={s.orb} />
        </div>
        <div className={s.balanceRow}>
          <div className={s.figure}>
            <p className={cn(s.amount, s.unknown)}>—</p>
            <p className={s.day}>24h —</p>
          </div>
          <span className={s.deposit}>Deposit</span>
        </div>
      </div>
      {dex ? (
        <div className={s.banners} aria-hidden="true">
          <div className={s.waitSlide}>
            <div className={s.card} />
          </div>
        </div>
      ) : live ? (
        <div className={s.waitLive} />
      ) : null}
      <div className={cn(s.head, s.waitHead)} aria-hidden="true" />
      <div className={s.waitList}>
        <WaitingRows />
      </div>
    </div>
  );
}
