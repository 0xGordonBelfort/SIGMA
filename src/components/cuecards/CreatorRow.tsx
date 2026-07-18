"use client";

// CreatorRow — the locked creator line under a cue card: 20px
// square-rounded pfp + @handle → the creator's real /profile page (demo
// creators toast instead). The pfp span is the DiamondRewards flight
// target, so the parent passes a ref through.

import { forwardRef, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { seedFrom } from "@/lib/cuecards/seeds";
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
  }
>(function CreatorRow(
  { creator, onDemoProfile, className, truncateHandle, trailing },
  pfpRef
) {
  const shownHandle =
    truncateHandle && creator.handle.length > truncateHandle
      ? `${creator.handle.slice(0, truncateHandle)}…`
      : creator.handle;
  const pfp: ReactNode = creator.avatarUrl ? (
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
  );

  const pfpBox = (
    <span
      ref={pfpRef}
      className="block h-5 w-5 shrink-0 overflow-hidden rounded-[5px] ring-1 ring-inset ring-white/10"
    >
      {pfp}
    </span>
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
            href={`/profile/${creator.handle}`}
            className="min-w-0 truncate text-[12px] font-semibold text-ink-300 transition hover:text-white hover:underline hover:underline-offset-2"
          >
            @{shownHandle}
          </Link>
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
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDemoProfile(creator.handle);
            }}
            className="min-w-0 truncate text-left text-[12px] font-semibold text-ink-300 transition hover:text-white hover:underline hover:underline-offset-2"
          >
            @{shownHandle}
          </button>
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
