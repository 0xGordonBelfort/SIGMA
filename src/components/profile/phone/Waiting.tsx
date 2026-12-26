// The phone's profile before it is there: its own cover, picture, words, cash
// and carousel in the places they will have, so nothing moves when it comes.
// Drawn by the route's loading.tsx: no state, nothing read.

import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { cn } from "@/lib/utils";
import s from "./profile.module.css";

const Block = ({ className }: { className: string }) => <span className={cn("block bg-[#151815]", className)} />;

export function ProfileWaiting() {
  return (
    <div className={cn(s.root, "min-h-[100svh] animate-pulse")} style={{ background: "#000" }} role="status" aria-label="Loading">
      <PhoneGround />
      <div className={s.fit}>
        <div>
          <div className={s.cover} />
          <div className={s.edge}>
            <span className={s.face}>
              <Block className="h-[60px] w-[60px] rounded-[12px]" />
            </span>
            <Block className="h-[38px] w-[38px] rounded-[10px]" />
            <Block className="h-9 w-[105px] rounded-[10px]" />
          </div>
          <div className={s.who}>
            <Block className="mt-[3px] h-5 w-32 rounded-[6px]" />
            <Block className="mt-2 h-4 w-20 rounded-[5px]" />
            <Block className="mt-6 h-4 w-60 max-w-full rounded-[5px]" />
            <Block className="mt-5 h-3.5 w-52 rounded-[5px]" />
            <Block className="mb-1 mt-4 h-3 w-72 max-w-full rounded-[5px]" />
          </div>
          <div className={s.worth}>
            <div className={s.worthTop}>
              <Block className="mt-1 h-7 w-36 rounded-[6px]" />
              <Block className="mt-1 h-5 w-32 rounded-[6px]" />
            </div>
            <div className="h-[161px]" />
          </div>
          <div className={s.cash}>
            <Block className="h-[47px] w-[47px] rounded-[13px]" />
            <Block className="ml-[13px] h-8 w-24 rounded-[6px]" />
          </div>
        </div>
      </div>
      <div className={s.banner}>
        <div className={cn(s.bannerSpot, "rounded-[16px] bg-[#101210]")} />
      </div>
    </div>
  );
}
