"use client";

// The day in a few lines, pinned at the top of the phone's For You (founder's pictures of
// 2026-12-28). Unpinned, it is gone until the next day's.

import { useState } from "react";
import { Heart, Pin } from "lucide-react";
import type { Held } from "@/components/profile/phone/book";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import x from "@/components/token/phone/tokenTabs.module.css";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { BlackCheck } from "@/components/verification/BlackCheck";
import { cn } from "@/lib/utils";
import type { RecapData } from "./recapWords";
import s from "./homeFeed.module.css";

/** The last one that was unpinned. A `sigma:` key, so the sign-out sweep takes it too. */
const OFF_KEY = "sigma:feed:recap-off";
const lastOff = (): string | null => {
  try {
    return window.localStorage.getItem(OFF_KEY);
  } catch {
    return null;
  }
};
/** As many lines as stand there until it is opened. */
const SHUT = 2;

export function Recap({ data, onChart }: { data: RecapData; onChart: (on: Held) => void }) {
  // Asked while it is first drawn, which is never on the server: one that was unpinned does
  // not flash up, and nothing under it moves.
  const [off, setOff] = useState(lastOff);
  const [open, setOpen] = useState(false);
  const [liked, setLiked] = useState(false);
  const rewards = useDiamondRewards();
  if (off === data.id) return null;
  const unpin = () => {
    setOff(data.id);
    try {
      window.localStorage.setItem(OFF_KEY, data.id);
    } catch {
      /* storage blocked: it is gone for the visit */
    }
  };
  const heart = (button: HTMLElement) => {
    setLiked(!liked);
    if (liked) return;
    rewards?.rewardFromHeart({ heartRect: (button.querySelector("svg") ?? button).getBoundingClientRect(), uncredited: true, small: {} });
  };
  const lines = open ? data.lines : data.lines.slice(0, SHUT);
  return (
    <article className={x.post}>
      <span className={x.postPic}>
        <span className={s.recapPic}>
          <SigmaMark size={19} title="" />
        </span>
      </span>
      <div className={x.postBody}>
        <div className={s.top}>
          <span className={s.name}>Sigma</span>
          <BlackCheck size={14} title="Sigma" />
          <RelativeTime date={new Date(data.at).toISOString()} className={cn(x.tickWhen, s.when, "tabular-nums")} />
          <button type="button" className={s.unpin} onClick={unpin}>
            <Pin size={13} strokeWidth={2.2} aria-hidden="true" />
            Unpin
          </button>
        </div>
        <div className={s.recap}>
          <h3 className={s.recapHead}>{data.title}</h3>
          <ul>
            {lines.map((line, i) => (
              <li key={i}>
                {line.map((part, n) =>
                  typeof part === "string" ? (
                    part
                  ) : (
                    <button key={n} type="button" className={s.coin} onClick={() => onChart(part)}>
                      ${part.ticker}
                    </button>
                  )
                )}
                {i === lines.length - 1 && data.lines.length > SHUT ? (
                  <>
                    {" "}
                    <button type="button" className={s.more} aria-expanded={open} onClick={() => setOpen(!open)}>
                      {open ? "Show less" : "Read more"}
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
        <div className={x.acts}>
          <button type="button" className={cn(x.act, liked && x.actLit)} aria-label="Like" aria-pressed={liked} onClick={(ev) => heart(ev.currentTarget)}>
            <Heart size={16} strokeWidth={2} fill={liked ? "currentColor" : "none"} aria-hidden="true" />
            <span className="tabular-nums">{30 + (liked ? 1 : 0)}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
