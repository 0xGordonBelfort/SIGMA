// The phone's /feed on its way, the DEX or the timeline: the header as it stands before the
// balance is known, an empty banner, and rows that are waiting. So nothing moves when the page
// comes. Which of its tabs is coming is not known here (a loading file is not told the
// address), and none is named.

import { Search } from "lucide-react";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import s from "./home.module.css";

export function HomeWait() {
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
      <div className={s.banners} aria-hidden="true">
        <div className={s.waitSlide}>
          <div className={s.card} />
        </div>
      </div>
      <div className={cn(s.head, s.waitHead)} aria-hidden="true" />
      <div className={s.waitList}>
        <WaitingRows />
      </div>
    </div>
  );
}
