"use client";

// The leaderboard's page around its lists: the front page's header and carousel, and the
// three tabs. Founder, 2026-12-30: "put our banner [carousel] at the top ... There are many
// leaderboards on sigma so the first tab in our 3 main tab system will read Leaderboard."

import type { ReactNode } from "react";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { PageTop } from "@/components/pools/phone/PageTop";
import p from "@/components/pools/phone/pools.module.css";
import { BOARD_TABS, type BoardTab } from "./board";

/** `maxUnlocked`: the server's answer for the orb, as on the front page. */
export function BoardFrame({ tab, onTab, maxUnlocked, children }: { tab: BoardTab; onTab: (tab: BoardTab) => void; maxUnlocked: boolean; children: ReactNode }) {
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <PageTop banners maxUnlocked={maxUnlocked} />
        <div className={p.head} role="tablist" aria-label="Leaderboards">
          {BOARD_TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={h.view} onClick={() => onTab(key)}>
              {label}
            </button>
          ))}
        </div>
        {children}
      </div>
    </>
  );
}
