"use client";
// THE DIAMOND ANIMATION ON A PERPS FILL (founder, 2026-12-07: "Every fill
// earns diamonds … with the explosion animation trickling into the rank
// box").
//
// It is the app's ONE diamond animation, the rewards bus every heart and
// every buy already fires (components/rewards/DiamondRewards.tsx
// `rewardFromHeart`, glyph "none": a trade, not a like). Nothing is drawn
// here: this file only says when, from where, to whom and with what figure.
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
// THE FIGURE IS THE SERVER'S, OR THERE IS NONE (founder, 2026-12-07:
// "Internal testers keep every diamond they earned on testnet"). On a fill
// the page asks the server to look (POST /api/perps/fills/credit, which is
// sent nothing: the server reads the venue for the account itself, and
// credits only an account on the tester list). What it answers is the whole
// diamonds that credit ADDED to the balance:
//   • above zero → the animation carries it as `credit`: "+N" pops at the
//     rank bar and the bar's total rises by it, held apart from the session
//     `bonus` and taken off again as the server's own total catches up, so
//     it is never counted twice. ONE diamond flies whatever N is: the figure
//     never goes in as `amount`, which is how many fly.
//   • zero, or no answer in time, or a refusal (not a tester, the ledger not
//     applied yet, the venue not answering) → the animation runs
//     `uncredited`: the explosion and the flight, no "+N", the total
//     unmoved. A fill that earned under a whole diamond is recorded all the
//     same; its fraction shows with the fill that completes it.
// Every fill asks for itself. Two fills in one read are two requests, the
// server credits each venue trade once, and the one figure goes to whichever
// request wrote the rows.
//
// This file must never send an order, never say what filled to the server,
// and never show a figure the server did not give it.
import { useCallback } from "react";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { devMockFillCredited, isDevMockFill } from "./devMockFill";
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

/** How long the animation waits for the server's figure before running
 *  without one. The credit itself is not cancelled: what it writes shows in
 *  the total the next time the page is given one. */
const CREDIT_WAIT_MS = 5_000;

/** Asks the server to credit the account's new fills. Resolves to the whole
 *  diamonds that added to the balance, and to 0 for anything else. Never
 *  throws. */
async function creditNewFills(): Promise<number> {
  // The dev-only recorded fill is on no venue: the server is not asked, and
  // the door's own switch says whether to draw it as a credited one.
  if (isDevMockFill()) return devMockFillCredited() ? 1 : 0;
  try {
    const res = await fetch("/api/perps/fills/credit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!res.ok) return 0;
    const body = (await res.json()) as { ok?: unknown; eligible?: unknown; added?: unknown };
    const added = body.ok === true && body.eligible === true ? body.added : 0;
    return typeof added === "number" && Number.isSafeInteger(added) && added > 0 ? added : 0;
  } catch {
    return 0;
  }
}

/** Fires the animation once per fill of `account`. Draws nothing itself. */
export function FillDiamondFx({ account }: { account: TestnetAccount | null }) {
  const rewards = useDiamondRewards();
  const onFill = useCallback(() => {
    // No bus on this surface: no animation. The fill is still credited.
    const credit = Promise.race([
      creditNewFills(),
      new Promise<number>((resolve) => setTimeout(() => resolve(0), CREDIT_WAIT_MS)),
    ]);
    void credit.then((added) => {
      if (!rewards) return;
      // Measured now, not when the fill was heard of: the page may have moved.
      const heartRect = originRect();
      if (!heartRect) return;
      rewards.rewardFromHeart({
        heartRect,
        diamondRect: null,
        creatorRect: null,
        amount: 1,
        glyph: "none",
        ...(added > 0 ? { credit: added } : { uncredited: true }),
      });
    });
  }, [rewards]);
  useFillEvents(account, onFill);
  return null;
}
