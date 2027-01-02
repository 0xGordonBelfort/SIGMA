"use client";

// A result somebody shared into a conversation: the desktop's card (messages/ConversationThread,
// PnlCardBubble) at a phone's size, and the small one over the box before it is sent.

import type { MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import type { DMAttachment } from "@/lib/dmAttachment";
import { cn } from "@/lib/utils";
import s from "./thread.module.css";

const look = (card: DMAttachment, size: string) => cn(size, card.variant === "liquidity" && s.pool, !card.up && s.down);

export function ThreadCard({ card }: { card: DMAttachment }) {
  const router = useRouter();
  const body = (
    <>
      <span className={s.cardWho}>
        <Avatar src={card.avatarUrl ?? null} alt={card.username} size={30} className="!rounded-[8px]" />
        <span className={s.cardNames}>
          <b>{card.name}</b>
          <span>@{card.username}</span>
        </span>
      </span>
      <span className={s.cardTitle}>{card.title}</span>
      <span className={s.cardSum}>{card.primary}</span>
      {card.secondary ? <span className={s.cardMore}>{card.secondary}</span> : null}
      <span className={s.cardFoot}>
        <SigmaMark size={18} title="" />
        Sigma
      </span>
    </>
  );
  // One that was kept from before only such links were let in leads nowhere.
  if (!/^https?:\/\//i.test(card.url)) {
    return <span className={look(card, s.card)}>{body}</span>;
  }
  const open = (e: MouseEvent) => {
    const to = new URL(card.url);
    if (to.origin !== window.location.origin) return;
    e.preventDefault();
    router.push(`${to.pathname}${to.search}`);
  };
  return (
    <a href={card.url} target="_blank" rel="noopener noreferrer" className={look(card, s.card)} draggable={false} onClick={open}>
      {body}
    </a>
  );
}

/** Over the box, on its way out. */
export function SmallCard({ card }: { card: DMAttachment }) {
  return (
    <span className={look(card, s.small)}>
      <Avatar src={card.avatarUrl ?? null} alt={card.username} size={36} className="!rounded-[9px]" />
      <span className={s.smallWords}>
        <span>{card.title}</span>
        <b>
          {card.primary}
          {card.secondary ? <small>{card.secondary}</small> : null}
        </b>
      </span>
    </span>
  );
}
