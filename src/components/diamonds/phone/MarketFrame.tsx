"use client";

// The marketplace's page around its lists: the front page's header and carousel, and the
// three tabs (pools/phone/PageTop.tsx).

import type { ReactNode } from "react";
import h from "@/components/feed/home/home.module.css";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { PageTop } from "@/components/pools/phone/PageTop";
import p from "@/components/pools/phone/pools.module.css";
import type { MarketTab } from "./desk";

const TABS: readonly (readonly [key: MarketTab, label: string])[] = [
  ["diamonds", "Diamonds"],
  ["collections", "Collections"],
  ["vault", "Vault"],
];

/** `maxUnlocked`: the server's answer for the orb, as on the front page. */
export function MarketFrame({
  tab,
  onTab,
  maxUnlocked,
  carousel,
  children,
}: {
  tab: MarketTab;
  onTab: (tab: MarketTab) => void;
  maxUnlocked: boolean;
  /** Over this tab, in place of the coins that trend. */
  carousel?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <PhoneGround />
      <div className={p.page}>
        <PageTop banners={tab !== "vault"} maxUnlocked={maxUnlocked} carousel={carousel} />
        <div className={p.head} role="tablist" aria-label="Marketplace">
          {TABS.map(([key, label]) => (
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
