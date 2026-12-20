"use client";

// Cue-card profile graphic + the expanded hover bubble for the Trending Now /
// Top Communities carousels.
//
// • CueCardAvatar — the small square avatar shown in the row.
// • CueHoverBubble — the large expanded bubble that appears on hover. The big
//   profile picture inside it carries three action overlays:
//       bottom-left  → diamond count (icon + green number)
//       top-right    → heart
//       bottom-right → watchlist star
//   Clicking the heart flutters a heart up; clicking the star toggles the
//   watchlist and flutters a star up. BOTH fire the shared diamond reward (chip
//   explodes "+1", one diamond to the creator, one to the user's footer
//   counter). Each diamond is rate-limited to once per hour per token
//   (localStorage), the same logic the rest of the app uses, so the reward
//   can't be farmed by spam-clicking. The bubble + a hover-bridge stay
//   interactive while hovered, so the mouse can travel from the row card into
//   the bubble to click the icons.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Heart, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { cueHeartKey, saveCueHeart } from "@/lib/hearts/postCueHeart";
import { toast } from "@/lib/ui/toast";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { seedDiamonds, seedHearts } from "./EngagementCounters";
import type { TerminalEntry } from "./terminalData";

function fmtCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toString();
}

/** The small square avatar shown in the cue-card row. */
export function CueCardAvatar({ entry }: { entry: TerminalEntry }) {
  const { launch } = entry;
  return (
    <span className="relative shrink-0">
      <span className="h-10 w-10 inline-flex items-center justify-center overflow-hidden rounded-lg bg-ink-950 ring-1 ring-inset ring-white/10">
        {launch.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={launch.imageUrl}
            alt=""
            aria-hidden
            className="h-full w-full object-cover"
          />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center text-[24px] leading-none"
            aria-hidden
          >
            {launch.emoji}
          </span>
        )}
      </span>
    </span>
  );
}

export const HEART_COOLDOWN_MS = 60 * 60 * 1000;

export function onCooldown(key: string): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    const t = raw ? Number(raw) : NaN;
    return Number.isFinite(t) && Date.now() - t < HEART_COOLDOWN_MS;
  } catch {
    return false;
  }
}
export function stamp(key: string) {
  try {
    window.localStorage.setItem(key, String(Date.now()));
  } catch {
    /* ignore persistence failure */
  }
}

/** The large expanded hover bubble (bigger art + full stats) with the three
 *  action overlays on the profile picture. Rendered inside a `group/cue` card;
 *  reveals + becomes interactive on hover, and a hover-bridge keeps it open
 *  while the cursor travels from the card to the bubble. */
export function CueHoverBubble({
  entry,
  rank,
  badgeClass,
  subline,
  stats,
  topLeft,
}: {
  entry: TerminalEntry;
  rank: number;
  /** Tailwind bg class for the rank pill (per-rail accent). */
  badgeClass: string;
  /** Right-of-name sub-label, e.g. "$TICKER" or "@creator". */
  subline: ReactNode;
  /** The 2×2 stats grid contents (built by the rail with its own Stat). */
  stats: ReactNode;
  /** Optional override for the top-left corner badge. When omitted the default
   *  rank pill (#N) renders; rails can pass e.g. a Boost Score badge instead. */
  topLeft?: ReactNode;
}) {
  const { launch } = entry;
  const rewards = useDiamondRewards();
  const favorites = useLocalFavorites();
  const starred = favorites.has(launch.mint);

  const imageRef = useRef<HTMLSpanElement>(null); // creator target + fallback origin
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const heartRef = useRef<HTMLSpanElement>(null);
  const starRef = useRef<HTMLSpanElement>(null);

  // Seeded counts only with the viewer's demo switch on (0 off).
  const demo = useDemoMode();
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(() => seedHearts(launch.mint, demo));
  const [diamondCount, setDiamondCount] = useState(() =>
    seedDiamonds(launch.mint, demo)
  );
  const [pulse, setPulse] = useState(0);

  const heartKey = cueHeartKey(launch.mint);
  const starKey = `sigma:star:${launch.mint}`;

  // Show the heart already-liked if it was hearted within the cooldown window.
  useEffect(() => {
    if (onCooldown(heartKey)) setHearted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heartKey]);

  // Award 1 diamond to the creator (the profile picture) AND 1 to the user
  // (flies to the footer counter); flutter the chosen glyph up from the trigger.
  // Answers whether the reward was started, for a heart that is then undone.
  const award = (glyph: "heart" | "star", triggerEl: HTMLSpanElement | null): boolean => {
    setDiamondCount((c) => c + 1);
    setPulse((n) => n + 1);
    const heartRect =
      triggerEl?.getBoundingClientRect() ??
      imageRef.current?.getBoundingClientRect() ??
      null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = imageRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1, glyph });
    return heartRect !== null;
  };

  const doHeart = () => {
    // Rate-limited: ignore taps inside the 1-hour window (no diamond farmed).
    if (onCooldown(heartKey)) return;
    setHearted(true);
    setHeartCount((c) => c + 1);
    stamp(heartKey);
    const rewarded = award("heart", heartRef.current);
    // M2: the heart is written to the CueHeart ledger, by useCardEngagement's
    // rules (src/lib/hearts/postCueHeart.ts). A saved heart, and a signed-out
    // one, stand as tapped; the count stays the bubble's own (seed plus taps),
    // never the ledger's raw total. A heart the ledger did not take comes off
    // the numbers: inside the hour it stays lit and the stamp moves to the
    // server's window; any other failure clears both so the tap can be retried.
    // Its reward comes off the footer as well, so a tap that is retried is
    // never paid twice.
    void saveCueHeart(launch.mint).then((v) => {
      if (!v.undo) return;
      if (rewarded) rewards?.revokeBonus(1);
      setHeartCount((c) => Math.max(0, c - 1));
      setDiamondCount((c) => Math.max(0, c - 1));
      setHearted(v.hearted);
      if (v.message) toast(v.message);
    });
  };
  const doStar = () => {
    // The watchlist toggle is always free; the diamond is rate-limited.
    favorites.toggle(launch.mint);
    if (onCooldown(starKey)) return;
    stamp(starKey);
    award("star", starRef.current);
  };

  const onHeartClick = (e: ReactMouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    doHeart();
  };
  const onStarClick = (e: ReactMouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    doStar();
  };
  const onHeartKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.stopPropagation();
      e.preventDefault();
      doHeart();
    }
  };
  const onStarKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.stopPropagation();
      e.preventDefault();
      doStar();
    }
  };

  // Clean icon controls — no border/bubble, just a drop-shadow for legibility
  // on the artwork; p-1 gives an easy hit area without a visible chip.
  const ICON_BTN =
    "absolute z-20 inline-flex items-center cursor-pointer p-1.5 transition-transform active:scale-90 [filter:drop-shadow(0_1px_3px_rgba(0,0,0,0.9))]";

  return (
    <>
      {/* Hover bridge — covers the gap so the group stays hovered while the
          cursor travels from the card down to the bubble. */}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-full z-40 h-3 w-[208px] -translate-x-1/2 group-hover/cue:pointer-events-auto"
      />

      {/* The expanded bubble — interactive while hovered. */}
      <span className="pointer-events-none absolute left-1/2 top-[calc(100%+8px)] z-50 w-[208px] -translate-x-1/2 scale-95 opacity-0 transition-all duration-150 origin-top group-hover/cue:scale-100 group-hover/cue:opacity-100 group-hover/cue:pointer-events-auto">
        <span className="block rounded-2xl border border-ink-700 bg-ink-950/95 backdrop-blur-md p-2.5 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]">
          {/* Big profile picture + the three action overlays. */}
          <span
            ref={imageRef}
            className="block h-28 w-full overflow-hidden rounded-xl bg-ink-900 ring-1 ring-inset ring-white/10 relative"
          >
            {launch.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={launch.imageUrl}
                alt=""
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <span
                className="absolute inset-0 flex items-center justify-center text-[56px]"
                aria-hidden
              >
                {launch.emoji}
              </span>
            )}

            {/* Subtle corner vignette so the action icons (star / heart /
                diamond) stay legible on bright or white profile pictures —
                sits ABOVE the image but BEHIND the icons. */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  "radial-gradient(ellipse 82% 82% at 50% 50%, transparent 50%, rgba(0,0,0,0.5) 100%)",
              }}
            />

            {/* Top-left — rank pill by default, or a rail-supplied override. */}
            {topLeft ? (
              <span className="absolute top-1.5 left-1.5 z-10">{topLeft}</span>
            ) : (
              <span
                className={cn(
                  "absolute top-1.5 left-1.5 h-4 min-w-4 px-1 inline-flex items-center justify-center rounded-full text-black text-[9px] font-black tabular-nums",
                  badgeClass
                )}
              >
                #{rank}
              </span>
            )}

            {/* Bottom-left — diamond count. Swallows its own clicks so the
                metric area never opens the expanded modal. */}
            <span
              ref={diamondChipRef}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              // text-green-400 drives the DiamondGlyph's currentColor stroke +
              // the count — the canonical vibrant Sigma diamond green.
              className="absolute bottom-1 left-1.5 z-20 inline-flex items-center gap-1 text-green-400 [filter:drop-shadow(0_1px_3px_rgba(0,0,0,0.95))]"
            >
              <DiamondGlyph size={13} glow />
              <span
                key={diamondCount}
                className="sigma-count-pop text-[12px] font-extrabold tabular-nums text-green-400"
              >
                {fmtCount(diamondCount)}
              </span>
              {pulse > 0 && (
                <span
                  key={`pulse-${pulse}`}
                  className="sigma-bond-reward pointer-events-none absolute -top-3.5 left-1/2 -translate-x-1/2 text-[12px] font-extrabold text-green-400"
                  style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
                >
                  +1
                </span>
              )}
            </span>

            {/* Top-right — watchlist star (clean icon; highlights when active). */}
            <span
              ref={starRef}
              role="button"
              tabIndex={0}
              aria-pressed={starred}
              aria-label={
                starred ? "Remove from watchlist" : "Add to watchlist — earns a diamond"
              }
              title={starred ? "On your watchlist" : "Watchlist + earn a diamond"}
              onClick={onStarClick}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={onStarKey}
              className={cn(
                ICON_BTN,
                "top-1 right-1",
                starred ? "text-yellow-300" : "text-white hover:text-yellow-200"
              )}
            >
              <Star size={16} fill={starred ? "currentColor" : "none"} strokeWidth={2} />
            </span>

            {/* Bottom-right — heart + small counter (clean icon). */}
            <span
              ref={heartRef}
              role="button"
              tabIndex={0}
              aria-pressed={hearted}
              aria-label="Heart — earns a diamond"
              title="Heart + earn a diamond"
              onClick={onHeartClick}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={onHeartKey}
              className={cn(
                ICON_BTN,
                // pb-0 drops the heart's content to the diamond-count eyeline
                // (the shared p-1.5 hit-area padding otherwise lifts it ~6px).
                "bottom-1 right-1.5 gap-1 pb-0",
                // Vibrant rose-400 — the canonical Sigma heart red (matches the
                // DEX-row heart); the count rides the same color, not white.
                hearted ? "text-rose-400" : "text-rose-400 hover:text-rose-300"
              )}
            >
              <Heart size={15} fill="currentColor" strokeWidth={0} />
              <span
                key={heartCount}
                className="sigma-count-pop text-[12px] font-extrabold tabular-nums text-rose-400"
                style={{ textShadow: "0 1px 3px rgba(0,0,0,0.95)" }}
              >
                {fmtCount(heartCount)}
              </span>
            </span>
          </span>

          {/* Name + sub-label. */}
          <span className="mt-2 flex items-center gap-1.5">
            <span className="truncate text-[12px] font-extrabold text-white">
              {launch.name}
            </span>
            <span className="shrink-0 text-[9px] font-bold text-ink-500">{subline}</span>
          </span>

          {/* Rail-specific 2×2 stats grid. */}
          <span className="mt-1.5 grid grid-cols-2 gap-1.5">{stats}</span>
        </span>
      </span>
    </>
  );
}
