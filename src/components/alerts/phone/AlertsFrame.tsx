"use client";

// The alerts page around its lists: the front page's header and the three tabs.

import type { ReactNode } from "react";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { PageTop } from "@/components/pools/phone/PageTop";
import p from "@/components/pools/phone/pools.module.css";
import { BELL_TABS, type BellTab } from "./alerts";
import a from "./alerts.module.css";

/** `maxUnlocked`: the server's answer for the orb, as on the front page. `waiting`: the tabs with
 *  something unread. */
export function AlertsFrame({ tab, onTab, maxUnlocked, waiting, children }: { tab: BellTab; onTab: (tab: BellTab) => void; maxUnlocked: boolean; waiting?: readonly BellTab[]; children: ReactNode }) {
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <PageTop banners={false} maxUnlocked={maxUnlocked} />
        <div className={p.head} role="tablist" aria-label="Alerts">
          {BELL_TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={h.view} onClick={() => onTab(key)}>
              <span className={a.tab}>
                {label}
                {waiting?.includes(key) ? <span className={a.tabDot} role="img" aria-label="Something new" /> : null}
              </span>
            </button>
          ))}
        </div>
        {children}
      </div>
    </>
  );
}
