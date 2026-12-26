// A person's picture on the phone, with a border only while they are in a live
// room. Founder, 2026-12-26: "get rid of the [border] around the profile graphic,
// if they are in a live room it can glow a [thin] green [border] ... If it's the
// host or 1/3 co host they should have a red thin [border] with a live badge
// across the bottom right like X does".

import type { ReactNode } from "react";
import type { LiveAt } from "@/lib/streams/livePeople";
import { cn } from "@/lib/utils";
import s from "./LiveFace.module.css";

export function LiveFace({ at, big = false, children }: { at: LiveAt | null; /** The profile's own. */ big?: boolean; children: ReactNode }) {
  return (
    <span className={cn(s.face, big && s.big, at && (at.host ? s.hosting : s.inside))} data-live={at ? (at.host ? "host" : "in") : undefined}>
      {children}
      {at?.host ? <span className={s.badge}>LIVE</span> : null}
      {at && !at.host ? <span className="sr-only">In a live room</span> : null}
    </span>
  );
}
