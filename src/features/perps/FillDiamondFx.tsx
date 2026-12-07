"use client";
// THE DIAMOND ANIMATION ON A PERPS FILL (founder, 2026-12-07: "Every fill
// earns diamonds … with the explosion animation trickling into the rank
// box").
//
// It is the app's ONE diamond animation, the rewards bus every heart and
// every buy already fires (components/rewards/DiamondRewards.tsx
// `rewardFromHeart`, glyph "none": a trade, not a like). Nothing is drawn
// here: this file only says when, from where and to whom.
//   • WHEN: on a fill the venue reports for the account (useFillEvents), never
//     on a button press or a send's reply.
//   • FROM: the order button, the point of action. With the ticket scrolled
//     out of view, the pair of senders, then the middle of the page.
//   • TO THE TRADER: the bus's own counter, which on this page is the rank
//     bar under Create (AccountSwitcherFooter registers it).
//   • TO THE CREATOR: nobody. A perps market is the venue's; none has a
//     Sigma-side creator, so there is no avatar to fly to and no leg is
//     drawn. The DEX rocket's rule ("the animation always runs, the creator
//     side only with a Sigma creator"), which the bus keeps by skipping a
//     null `creatorRect`. Whose the second diamond is, is the founder's.
//
// NOTHING IS CLAIMED. A perps fill is not recorded as diamonds anywhere yet
// (perps trade on the test network, with free funds; what a fill earns there
// is the founder's decision), so the reward is sent as `uncredited`: the
// explosion and the flight run, no "+1" pops and the rank bar's count does
// not move. The day a fill is credited, the count it shows must be the
// recorded one, and it must NOT go in as `amount`: the bus flies one diamond
// per unit of `amount`, and fillDiamonds.ts's figure runs to hundreds.
//
// This file must never send, read the network, or show a figure.
import { useCallback } from "react";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { devMockFillCredited } from "./devMockFill";
import { useFillEvents } from "./useFillEvents";
import type { TestnetAccount } from "./useTestnet";

/** The places the explosion may start from, first one on screen wins. */
const ORIGINS = ["[data-order-button]", "[data-senders]", "[data-perps-pane]"] as const;

function originRect(): DOMRect | null {
  for (const selector of ORIGINS) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      const onScreen =
        r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
      if (onScreen) return r;
    }
  }
  return null;
}

/** Fires the animation once per fill of `account`. Draws nothing itself. */
export function FillDiamondFx({ account }: { account: TestnetAccount | null }) {
  const rewards = useDiamondRewards();
  const onFill = useCallback(() => {
    // No bus on this surface, or nowhere to start from: no animation.
    if (!rewards) return;
    const heartRect = originRect();
    if (!heartRect) return;
    rewards.rewardFromHeart({
      heartRect,
      diamondRect: null,
      creatorRect: null,
      amount: 1,
      glyph: "none",
      // Credited only behind the dev-only recorded-fill door's own switch
      // (devMockFill.ts), to look at the "+1": never for a real fill.
      uncredited: !devMockFillCredited(),
    });
  }, [rewards]);
  useFillEvents(account, onFill);
  return null;
}
