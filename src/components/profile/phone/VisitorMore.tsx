"use client";

// Somebody else's profile: what the bell tells the reader about, and the rest of
// what can be done there. The plane beside Follow opens it (Send, a message, their
// subscription), and once they are followed the person beside Send does (a
// message, their subscription, and the way out of following them).

import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Mail, SendHorizontal, Star, UserMinus } from "lucide-react";
import { FilterSwitch } from "@/components/filters/primitives/FilterSwitch";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import f from "./funds.module.css";
import { usePortalRoot } from "./layerRoot";
import { monthly, type Subscription } from "./useSubscription";
import { Way } from "./Way";

function Over({ children }: { children: ReactNode }) {
  return createPortal(
    <>
      {children}
      <ScrollLock />
    </>,
    usePortalRoot()
  );
}

/** Founder, 2026-12-26: "Post and replies and follow wallet", because "this whole
 *  app is about copy trading socially". */
export function BellDrawer({
  username,
  posts,
  wallet,
  onPosts,
  onWallet,
  onClose,
}: {
  username: string;
  posts: boolean;
  wallet: boolean;
  onPosts: (on: boolean) => void;
  /** Absent where nothing would ring for it. */
  onWallet?: (on: boolean) => void;
  onClose: () => void;
}) {
  return (
    <Over>
    <ChartSheet title="Notifications" under={`From @${username}`} onClose={onClose} wide>
      <div className={f.rings}>
        <label className={f.ring} htmlFor="ring-posts">
          <span className={f.words}>
            <span className={f.name}>Posts and replies</span>
          </span>
          <FilterSwitch id="ring-posts" checked={posts} onChange={onPosts} ariaLabel="Posts and replies" box="h-11 w-12" />
        </label>
        {onWallet ? (
          <label className={f.ring} htmlFor="ring-wallet">
            <span className={f.words}>
              <span className={f.name}>Follow wallet</span>
            </span>
            <FilterSwitch id="ring-wallet" checked={wallet} onChange={onWallet} ariaLabel="Follow wallet" box="h-11 w-12" />
          </label>
        ) : null}
      </div>
    </ChartSheet>
    </Over>
  );
}

export function VisitorMore({
  username,
  following,
  subscription,
  onMessage,
  onSend,
  onSubscription,
  onUnfollow,
  onClose,
}: {
  username: string;
  following: boolean;
  subscription: Subscription;
  onMessage: () => void;
  onSend: () => void;
  onSubscription: () => void;
  onUnfollow: () => void;
  onClose: () => void;
}) {
  return (
    <Over>
    <ChartSheet title={`@${username}`} onClose={onClose} wide>
      <div className={f.ways}>
        {/* Once they are followed the page's own button is Send. */}
        {following ? null : <Way mark={<SendHorizontal size={19} strokeWidth={2.2} />} name="Send" onClick={onSend} />}
        <Way mark={<Mail size={19} strokeWidth={2.2} />} name="Message" onClick={onMessage} />
        {subscription.has || subscription.sells ? <Way mark={<Star size={19} strokeWidth={2.2} />} name={subscription.has ? "Your subscription" : "Subscribe"} under={subscription.has ? "Manage or cancel" : monthly(subscription.priceUsd)} onClick={onSubscription} /> : null}
        {following ? <Way mark={<UserMinus size={19} strokeWidth={2.2} />} name="Unfollow" onClick={onUnfollow} /> : null}
      </div>
    </ChartSheet>
    </Over>
  );
}
