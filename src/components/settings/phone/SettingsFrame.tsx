"use client";

// What the phone's three settings pages are built from: the way back and the page's name on one
// line, a few glass groups of plain rows under it, and the drawers over it.

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import nav from "@/components/nav/bottomNav.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { inter } from "@/lib/fonts/inter";
import { cn } from "@/lib/utils";
import { WaitingFrame } from "./SettingsPhone";
import s from "./settings.module.css";

export function SettingsFrame({ title, from, children }: { title: string; /** Where Back goes when the page was opened by its own address. */ from: string; children: ReactNode }) {
  const router = useRouter();
  useEffect(() => void WaitingFrame.warm(), []);
  const back = () => {
    if (window.history.length > 1) router.back();
    else router.replace(from);
  };
  return (
    <div className={cn(inter.variable, s.page)}>
      <PhoneGround />
      <header className={s.top}>
        <button type="button" className={cn(nav.glass, s.back)} aria-label="Back" onClick={back}>
          <ChevronLeft size={25} strokeWidth={2.6} aria-hidden="true" />
        </button>
        <h1 className={s.title}>{title}</h1>
      </header>
      {children}
    </div>
  );
}

/** `name` stands over it, where the groups of a page need telling apart. */
export function Group({ name, children }: { name?: string; children: ReactNode }) {
  return (
    <section className={s.part}>
      {name ? <h2 className={s.partName}>{name}</h2> : null}
      <div className={s.group}>{children}</div>
    </section>
  );
}

/** One that opens its page (`href`) or its drawer (`onClick`). */
export function Row({ mark, tile = false, name, value, red = false, href, onClick }: { mark: ReactNode; /** On a plate, among rows with pictures. */ tile?: boolean; name: string; /** How it stands now, in grey at the right. */ value?: ReactNode; red?: boolean; href?: string; onClick?: () => void }) {
  const inside = (
    <>
      <span className={cn(s.mark, tile && s.tile)} aria-hidden="true">
        {mark}
      </span>
      <span className={s.name}>{name}</span>
      <span className={s.value}>{value}</span>
      <ChevronRight className={s.chevron} size={18} aria-hidden="true" />
    </>
  );
  const look = cn(s.row, red && s.red);
  return href ? (
    <Link href={href} className={look}>
      {inside}
    </Link>
  ) : (
    <button type="button" className={look} aria-haspopup="dialog" onClick={onClick}>
      {inside}
    </button>
  );
}

/** What holds a drawer: it stands over the whole screen, and the page under it keeps still. */
export function Over({ children }: { children: ReactNode }) {
  return createPortal(
    <>
      {children}
      <ScrollLock />
    </>,
    document.body
  );
}
