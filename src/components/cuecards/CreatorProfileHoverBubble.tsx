"use client";

// CreatorProfileHoverBubble — wraps a cue card's creator @handle so hovering it
// reveals the PLATFORM-STANDARD X-style creator profile card (the exact
// Tv2ProfileHoverCard used on the Sigma Terminal / trade-view token rows):
// banner, framed avatar, name + blue @handle + badges, follower/following
// counts, dev-wallet chip, a Diamond Points row, and the green Follow toggle.
//
// The cue-card VM only carries the creator handle/avatar/badges, so the
// remaining profile fields (name, banner, followers, following, wallet) are
// derived deterministically from the handle — the same seeded-demo approach the
// diamond leaderboard's creator popover uses. The card is portalled to <body>
// with fixed positioning so the cue-card frame / feed row can't clip it.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import {
  Tv2ProfileHoverCard,
  type Tv2Profile,
} from "@/components/launchpad/tradeViewV2/TradeViewV2";
import { seedFrom } from "@/lib/cuecards/seeds";
import type { CueCreator } from "@/lib/cuecards/types";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Deterministic short base58-ish wallet ("Bx7q…9kF2") from the handle. */
function seededWallet(handle: string): string {
  const chunk = (salt: string) => {
    let x = seedFrom(handle + salt);
    let out = "";
    for (let i = 0; i < 4; i++) {
      out += B58[x % 58];
      x = Math.floor(x / 58) + 101;
    }
    return out;
  };
  return `${chunk("-w1")}…${chunk("-w2")}`;
}

function titleCase(h: string): string {
  return h ? h.charAt(0).toUpperCase() + h.slice(1) : h;
}

export function CreatorProfileHoverBubble({
  creator,
  diamonds,
  className,
  children,
}: {
  creator: CueCreator;
  diamonds?: number;
  className?: string;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const closeTimer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Build the platform Tv2Profile from the creator; unknown fields are seeded
  // deterministically from the handle so the demo reads as a real profile.
  const profile: Tv2Profile = useMemo(() => {
    const h = creator.handle;
    return {
      name: titleCase(h),
      handle: h,
      avatarUrl: creator.avatarUrl ?? null,
      bannerUrl: null, // Tv2Img paints a seeded gradient banner from the handle
      followers: 400 + (seedFrom(h + "-followers") % 48000),
      following: 40 + (seedFrom(h + "-following") % 900),
      wallet: seededWallet(h),
      badges: creator.badges,
    };
  }, [creator]);

  const openNow = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) {
      const PW = 300; // card width (Tv2ProfileHoverCard)
      const PH = 300; // approx card height (with the diamond row)
      const GAP = 8;
      const M = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const left = Math.min(Math.max(M, r.left), vw - PW - M);
      const below = r.bottom + GAP;
      const top = below + PH <= vh ? below : Math.max(M, r.top - PH - GAP);
      setPos({ left, top });
    }
    setOpen(true);
  };

  const scheduleClose = () => {
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    []
  );

  return (
    <span
      ref={triggerRef}
      className={className}
      onMouseEnter={openNow}
      onMouseLeave={scheduleClose}
    >
      {children}
      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-label={`@${creator.handle} profile`}
            className="fixed z-[200]"
            style={{ left: pos.left, top: pos.top }}
            onMouseEnter={openNow}
            onMouseLeave={scheduleClose}
          >
            <Tv2ProfileHoverCard p={profile} diamonds={diamonds} />
          </div>,
          document.body
        )}
    </span>
  );
}
