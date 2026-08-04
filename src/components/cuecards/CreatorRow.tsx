"use client";

// CreatorRow — the locked creator line under a cue card: 20px
// square-rounded pfp + @handle → the creator's real /profile page (demo
// creators toast instead). The pfp span is the DiamondRewards flight
// target, so the parent passes a ref through.

import { forwardRef, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { seedFrom } from "@/lib/cuecards/seeds";
import { BadgeRow } from "@/components/org/BadgeIcon";
import type { CueCreator } from "@/lib/cuecards/types";

/** Deterministic 20px initial tile for demo creators (mockup paintAvatar
 *  look: hue-tinted gradient + 900-weight initial). */
function InitialPfp({ handle }: { handle: string }) {
  const hue = 100 + (seedFrom(handle) % 140);
  return (
    <span
      aria-hidden
      className="flex h-full w-full items-center justify-center text-[10px] font-black leading-none"
      style={{
        background: `linear-gradient(135deg, hsl(${hue},22%,18%), hsl(${hue},18%,9%))`,
        color: `hsla(${hue},65%,62%,0.9)`,
      }}
    >
      {handle.charAt(0).toUpperCase()}
    </span>
  );
}

/** Round 23 — the cue-card avatar presentation, extracted so OTHER card
 *  surfaces (the market card's top-left art pfp) reuse the EXACT same
 *  20px square-rounded box + ring instead of forking it. */
export function CreatorPfp({
  creator,
  className,
}: {
  creator: CueCreator;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "block h-5 w-5 shrink-0 overflow-hidden rounded-[5px] ring-1 ring-inset ring-white/10",
        className
      )}
    >
      {creator.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={creator.avatarUrl}
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <InitialPfp handle={creator.handle} />
      )}
    </span>
  );
}

export const CreatorRow = forwardRef<
  HTMLSpanElement,
  {
    creator: CueCreator;
    onDemoProfile: (handle: string) => void;
    className?: string;
    /** Round 22: display-only handle cap (e.g. 10) — long handles render
     *  "@abcdefghij…" while links/callbacks keep the REAL handle. */
    truncateHandle?: number;
    /** Round 22: far-right slot on the same row (the creator card's
     *  launch-contract + USDC icons). */
    trailing?: ReactNode;
    /** Optional presentation overrides so a surface can restyle the identity
     *  without forking the row. `pfpClassName` sizes the avatar box (default
     *  h-5 w-5); `handleClassName` recolours the @handle (default ink-300). */
    pfpClassName?: string;
    handleClassName?: string;
    /** Inline slot rendered immediately AFTER the @handle, on the same
     *  eyeline (e.g. the timeline card's low-opacity "creator" badge). */
    afterHandle?: ReactNode;
    /** The @HANDLE element itself (founder 2026-08-03: the star reward's
     *  creator diamond flies to the handle, not to the avatar or the card
     *  art). Separate from the forwarded pfp ref — that one is the ♥
     *  reward's long-standing avatar target and must not change. Both
     *  identity branches (real link / demo button) fill it. */
    handleRef?: React.RefObject<HTMLElement | null>;
  }
>(function CreatorRow(
  {
    creator,
    onDemoProfile,
    className,
    truncateHandle,
    trailing,
    pfpClassName,
    handleClassName,
    afterHandle,
    handleRef,
  },
  pfpRef
) {
  const shownHandle =
    truncateHandle && creator.handle.length > truncateHandle
      ? `${creator.handle.slice(0, truncateHandle)}…`
      : creator.handle;
  // The ref wrapper is the DiamondRewards flight target; the visual box
  // itself is the shared CreatorPfp (round 23 — one presentation, no forks).
  const pfpBox: ReactNode = (
    <span
      ref={pfpRef}
      className={cn("block shrink-0", pfpClassName ?? "h-5 w-5")}
    >
      <CreatorPfp creator={creator} />
    </span>
  );
  // Shared @handle typography; the colour is overridable per surface.
  const handleClass = cn(
    "min-w-0 truncate text-[12px] font-semibold transition hover:underline hover:underline-offset-2",
    handleClassName ?? "text-ink-300 hover:text-white"
  );

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-[7px] px-0.5",
        className
      )}
    >
      {creator.isReal ? (
        <>
          <Link
            href={`/profile/${creator.handle}`}
            aria-label={`@${creator.handle}'s profile`}
            className="shrink-0 transition hover:-translate-y-px"
          >
            {pfpBox}
          </Link>
          <Link
            ref={handleRef as React.Ref<HTMLAnchorElement> | undefined}
            href={`/profile/${creator.handle}`}
            className={handleClass}
          >
            @{shownHandle}
          </Link>
          {afterHandle}
          {creator.badges && creator.badges.length > 0 && (
            <BadgeRow badges={creator.badges} size={12} />
          )}
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDemoProfile(creator.handle);
            }}
            aria-label={`@${creator.handle}'s profile`}
            className="shrink-0 transition hover:-translate-y-px"
          >
            {pfpBox}
          </button>
          <button
            ref={handleRef as React.Ref<HTMLButtonElement> | undefined}
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDemoProfile(creator.handle);
            }}
            className={cn("text-left", handleClass)}
          >
            @{shownHandle}
          </button>
          {afterHandle}
          {creator.badges && creator.badges.length > 0 && (
            <BadgeRow badges={creator.badges} size={12} />
          )}
        </>
      )}
      {trailing && (
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {trailing}
        </span>
      )}
    </div>
  );
});
