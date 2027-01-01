"use client";

// The top of a chat: the way back, who it is with, and what the chat has at its right end.
//
// Founder, 2026-12-30, of the way back: today's "36px arrow" is too small and dim, it is to be
// larger and of a higher contrast, and "stay on queue with our current branding". So it is the
// round glass button of the phone's other pages (post/phone/PhonePostPage), 44 wide.

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import nav from "@/components/nav/bottomNav.module.css";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { cn } from "@/lib/utils";
import s from "./chat.module.css";

/** A round button of the head's own glass: the way back, and at the right end a menu. */
export function HeadButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={cn(nav.glass, s.round)} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

export function ChatHead({
  onBack,
  picture,
  name,
  badges,
  under,
  href,
  onOpen,
  aside,
}: {
  onBack: () => void;
  /** 40 x 40. */
  picture: ReactNode;
  name: string;
  badges?: readonly UserBadge[];
  /** "@name", "12 members". */
  under?: ReactNode;
  /** The one person it is with: a link to /profile/<name> opens their drawer. */
  href?: string;
  /** Or what a tap on it opens: the members. */
  onOpen?: () => void;
  aside?: ReactNode;
}) {
  const who = (
    <>
      <span className={s.headPicture}>{picture}</span>
      <span className={s.headWords}>
        <span className={s.headName}>
          <b>{name}</b>
          {badges?.length ? <BadgeRow badges={[...badges]} size={16} max={2} /> : null}
        </span>
        {under ? <span className={s.headUnder}>{under}</span> : null}
      </span>
    </>
  );
  return (
    <header className={s.head}>
      <HeadButton label="Back" onClick={onBack}>
        <ChevronLeft size={25} strokeWidth={2.6} className={s.roundBack} aria-hidden="true" />
      </HeadButton>
      {href ? (
        <Link href={href} className={s.headWho}>
          {who}
        </Link>
      ) : onOpen ? (
        <button type="button" className={s.headWho} onClick={onOpen}>
          {who}
        </button>
      ) : (
        <div className={s.headWho}>{who}</div>
      )}
      {aside ? <div className={s.headAside}>{aside}</div> : null}
    </header>
  );
}
