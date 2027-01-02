"use client";

// Spot orders: the owner's permission for their orders to fill by themselves, as
// a screen has it. The work is permit/browser.ts's; this hands it the app's wallet
// kit, the route and the clock, and says when there may be something to see to.
// useSpotOrders and useAccountOrders give it on as `permission`.
//
// ── WHAT A SCREEN SHOWS ──
// `of(wallet)`, for the wallet that the page trades with (`OrderDraft.wallet`):
//   null   not heard yet: a moment, after a page was opened
//   none   there is nothing to show or to ask. Orders do not fill by themselves
//          here right now, or not from this wallet (one that is not Sigma's own),
//          or not of this asset (a stock: its wallet is null)
//   new    the account has never been asked. ONE moment, before its first slide:
//          what it allows, in plain words, and then `allow()`
//   on     it has agreed: an order is placed as ever, and is set up behind it
//   off    it has turned it off. It may be offered again, never asked again at
//          every slide
//
// NOTHING WAITS FOR IT. An order is placed as its owner's to fill, and is made one
// that fills by itself a few seconds later (types.ts `fillsItself`), if its
// permission could be seen. So the slide that agrees begins that, and waits for its
// order alone, whatever becomes of the other:
//   const agreed = permission.allow(); // (says what became of it, and never throws)
//   const placed = await place(draft);
//
// ── ONE OF IT TO A PAGE ──
// Whatever screens are open, one errand runs at a time, and with other tabs of this
// browser it takes turns. Nothing at all is asked where orders do not fill by
// themselves (`system.fillsWhileAway`). Signing out, or into another account, loads
// a new page.

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { OrdersError, askPermission, givePermission, notDone, sendUntilAnswered, serverNow, tapTime, type NotDone } from "./client";
import { createErrand, inTime, inTurn, useErrand, type Followed } from "./errand";
import { createPermitPage, type PermitHands, type PermitView } from "./permit/browser";
import { heardThat } from "./permit/due";
import { RULES_VERSION, type PermitState, type PermitWallet } from "./permit/types";

/** The wallet kit is waited for no longer than this at a time. (What is signed later
 *  is not taken any more.) */
export const KIT_LIMIT_MS = 60_000;
/** How long this page waits for its turn. */
export const TURN_LIMIT_MS = 20_000;
const TURN = "sigma:orders:permission";

/** The app's wallet kit, once there is one that somebody is signed in to. */
let kit: PermitHands | null = null;
/** The work came to where it needs the kit, and there was none. */
let wanted = false;

const page = createPermitPage({
  ask(what) {
    const rules = RULES_VERSION;
    if (what.do === "ask") return askPermission({ do: "ask", rules, ...(what.keys ? { keys: true } : {}) });
    const at = what.askedAt === null ? {} : { askedAt: what.askedAt };
    return askPermission(what.do === "on" ? { do: "on", rules, ...at } : { do: "off", ...at });
  },
  give: (askId, signature) => givePermission(askId, signature),
  hands() {
    const its = kit;
    wanted = its === null;
    return (
      its && {
        putKeyOn: (...of) => inTime(its.putKeyOn(...of), KIT_LIMIT_MS),
        takeKeysOff: (...of) => inTime(its.takeKeysOff(...of), KIT_LIMIT_MS),
        signList: (...of) => inTime(its.signList(...of), KIT_LIMIT_MS),
      }
    );
  },
  now: serverNow,
  sleep: (ms) => new Promise((goOn) => setTimeout(goOn, ms)),
  random: Math.random,
  alone: (run) => inTurn(TURN, TURN_LIMIT_MS, run),
});
page.follow(() => {
  const { state, wallets } = page.view();
  if (state !== null) heardThat(state, wallets.map((w) => w.address));
});

/** (A permission is made to last anew while its owner still comes by.) */
const errand = createErrand(page.look);

/** For the app's shell, where it is time (permit/due.ts). */
export function renewPermission(hands: PermitHands): void {
  kit = hands;
  errand.visit();
}

const UNHEARD: PermitView = { state: null, wallets: [], busy: false };
const onServer = () => UNHEARD;
const isIts = (wallet: PermitWallet, address: string) => wallet.address === (wallet.chain === "solana" ? address : address.toLowerCase());

export type PermissionResult = { ok: true; state: PermitState } | NotDone;

export interface OrderPermission {
  /** What a screen shows (the head of usePermission.ts), for the wallet that the page
   *  trades with; null on a stock. */
  of: (wallet: string | null) => PermitState | null;
  /** It is being seen to right now. */
  busy: boolean;
  /** Its owner agrees that their orders fill by themselves, on all of them. Ok as
   *  soon as the server has heard it. */
  allow: () => Promise<PermissionResult>;
  /** They no longer do: from that moment none is begun. (One whose trade is on its
   *  way is seen to its end.) */
  turnOff: () => Promise<PermissionResult>;
}

/** `fills`: do orders fill by themselves here (`system.fillsWhileAway`)? Null: not
 *  heard yet. */
export function usePermission(fills: boolean | null, screen: Followed): OrderPermission {
  const { ready, authenticated, orderPermission } = usePrivySnapshot();
  const view = useSyncExternalStore(page.follow, page.view, onServer);

  const has = ready && authenticated ? orderPermission : null;
  useEffect(() => {
    kit = has;
    if (kit === null || !wanted) return;
    wanted = false;
    page.look();
  }, [has]);

  useErrand(errand, fills === true, screen);

  const { state, wallets, busy } = view;
  const of = useCallback(
    (wallet: string | null): PermitState | null => {
      if (fills === false) return "none";
      if (fills === null || state === null || state === "none") return fills && state;
      return wallet !== null && wallets.some((w) => isIts(w, wallet)) ? state : "none";
    },
    [fills, state, wallets]
  );
  const allow = useCallback(() => say("on"), []);
  const turnOff = useCallback(() => say("off"), []);
  return useMemo(() => ({ of, busy, allow, turnOff }), [of, busy, allow, turnOff]);
}

/** How often its owner has said something on this page, and what became of the last
 *  time. */
let words = 0;
let last: Promise<PermissionResult>;

/** Said until it is heard, or until they say something else: then that is what
 *  holds, and what both of them come to. */
function say(what: "on" | "off"): Promise<PermissionResult> {
  const mine = (words += 1);
  const askedAt = tapTime(null, null, false);
  const its = sendUntilAnswered(() => {
    if (mine !== words) throw new OrdersError({ code: "ABORTED", status: 0, message: "", unanswered: true });
    return page.say(what, askedAt);
  }).then((sent): PermissionResult | Promise<PermissionResult> => (mine !== words ? last : sent.ok ? { ok: true, state: sent.value } : notDone(sent)));
  last = its;
  return its;
}
