"use client";

// What opens over somebody's page, and over their drawer: the people around them, the bell, the
// rest of what can be done, sending them money, their subscription.

import dynamic from "next/dynamic";
import { MoreCash } from "./MoreCash";
import { People } from "./People";
import type { PersonHead } from "./types";
import type { useVisitor } from "./useVisitor";
import { BellDrawer, VisitorMore } from "./VisitorMore";

const CreatorSubscribeModal = dynamic(() => import("@/components/profile/CreatorSubscribeModal").then((m) => m.CreatorSubscribeModal), { ssr: false });

export type VisitorDrawer = "menu" | "bell" | "send" | "subscription" | "followers" | "following";

export function VisitorDrawers({
  drawer,
  person,
  visitor,
  viewerUserId,
  viewerCashUsd,
  onSubscription,
  onClose,
}: {
  /** Anything else is not one of these. */
  drawer: string | null;
  person: PersonHead;
  visitor: ReturnType<typeof useVisitor>;
  viewerUserId: string | null;
  /** The reader's own sample cash, with the Demo switch on: what they send from. */
  viewerCashUsd: number | null;
  onSubscription: () => void;
  onClose: () => void;
}) {
  const { username, displayName, avatarUrl } = person;
  switch (drawer as VisitorDrawer | null) {
    case "followers":
    case "following":
      return <People username={username} start={drawer as "followers" | "following"} counts={{ followers: visitor.followers, following: person.followingCount }} viewerUserId={viewerUserId} onClose={onClose} />;
    case "bell":
      return <BellDrawer username={username} posts={visitor.posts} wallet={visitor.walletOn} onPosts={(on) => void visitor.bell(on)} onWallet={visitor.bellWallet} onClose={onClose} />;
    case "menu":
      return (
        <VisitorMore
          username={username}
          following={visitor.following}
          subscription={visitor.subscription}
          onMessage={() => void visitor.message()}
          onSend={visitor.send}
          onSubscription={onSubscription}
          onUnfollow={() => {
            onClose();
            void visitor.follow(false);
          }}
          onClose={onClose}
        />
      );
    case "send":
      return visitor.wallet ? <MoreCash cashUsd={viewerCashUsd} username={username} xHandle={null} to={{ username, displayName, avatarUrl, wallet: visitor.wallet }} onClose={onClose} /> : null;
    case "subscription":
      return <CreatorSubscribeModal open username={username} displayName={displayName} avatarUrl={avatarUrl} onClose={onClose} onChanged={visitor.subscription.reload} />;
    default:
      return null;
  }
}
