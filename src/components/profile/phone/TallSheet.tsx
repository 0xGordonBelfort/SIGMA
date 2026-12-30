"use client";

// A drawer the height of the screen, for a list that runs on: the search
// sheet's glass (token/phone/tokenTabs.module.css), with whatever stands over
// the list handed in.

import { useEffect, type ReactNode, type UIEvent } from "react";
import { createPortal } from "react-dom";
import phone from "@/components/token/phone/phoneTrade.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import x from "@/components/token/phone/tokenTabs.module.css";
import { cn } from "@/lib/utils";
import { usePortalRoot } from "./layerRoot";
import p from "./people.module.css";

export function TallSheet({ label, over, room = 0, top, onEnd, foot, onClose, children }: { label: string; over: ReactNode; /** What the keyboard covers of it. */ room?: number; /** Where it starts, when not at the top of the screen. */ top?: string; /** The list is near its end. */ onEnd?: () => void; /** Stands under the list. */ foot?: ReactNode; onClose: () => void; children: ReactNode }) {
  const root = usePortalRoot();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const scrolled = (e: UIEvent<HTMLDivElement>) => {
    const box = e.currentTarget;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 400) onEnd?.();
  };
  return createPortal(
    <>
      <div className={x.linkScrim} onClick={onClose} aria-hidden="true" />
      <div className={x.linkSheet} style={top ? { top } : undefined} role="dialog" aria-modal="true" aria-label={label}>
        <section className={cn(phone.glass, x.linkGlass)}>
          <button type="button" className={p.grab} aria-label="Close" onClick={onClose}>
            <span className={phone.glassHandle} aria-hidden="true" />
          </button>
          {over}
          <div className={x.linkList} style={{ paddingBottom: room > 0 ? room + 12 : undefined }} onScroll={scrolled}>
            {children}
          </div>
          {foot}
        </section>
      </div>
      <ScrollLock />
    </>,
    root
  );
}
