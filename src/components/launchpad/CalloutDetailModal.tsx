"use client";

// CalloutPopover — a lightweight FLOATING card shown when a user taps a PFP
// "callout" bubble on the chart. Unlike a modal it has NO backdrop / blur: it
// just appears next to the bubble (anchored to the click). Surfaces who made
// the call, when, the market cap at call, the caller's open position + P&L,
// their diamond count, and full social actions (heart / repost / quote). The
// caller's avatar links to their Sigma profile.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Heart,
  Megaphone,
  PictureInPicture2,
  Quote,
  Repeat2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { calloutHeartVerdict, postCalloutHeart } from "@/lib/hearts/postCalloutHeart";
import { toast } from "@/lib/ui/toast";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import type { ChartCallout } from "@/lib/launchpad/chartCallouts";

// Hearting a callout earns a diamond at most once per hour (matches the
// token Q-card rule — prevents farming by re-opening the popup).
const HEART_COOLDOWN_MS = 60 * 60 * 1000;

/** A callout merged with the chart-resolved market cap + timestamp + the
 *  bubble's viewport anchor (where to float the card). */
export type SelectedCallout = ChartCallout & {
  calledAtMc: number;
  atSec: number;
  anchorX: number;
  anchorY: number;
};

const CARD_W = 300;

function fmtUsdCompact(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`;
  return `${sign}$${Math.round(abs).toLocaleString()}`;
}

function fmtUsd2(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

function timeAgo(atSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - atSec));
  if (diff < 60) return "just now";
  const m = Math.floor(diff / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function CalloutPopover({
  callout,
  token,
  onClose,
  canPersist = false,
}: {
  callout: SelectedCallout | null;
  /** Token context for deriving since-call %, token amount, cost basis. */
  token: { ticker: string; priceUsd: number; marketCapUsd: number };
  onClose: () => void;
  /** True only when `callout.id` is a real Callout row. The procedural chart
   *  bubbles and the demo cohort match no row, so their heart animates here
   *  and is never posted. Off unless the caller says so. */
  canPersist?: boolean;
}) {
  const router = useRouter();
  const rewards = useDiamondRewards();
  const ref = useRef<HTMLDivElement>(null);
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const callerAvatarRef = useRef<HTMLButtonElement>(null);
  const repostWrapRef = useRef<HTMLDivElement>(null);

  // Seeded counts, and ONLY for the procedural fixture path (where `diamonds`
  // is a number). A REAL callout has no heart/repost/diamond aggregate — the
  // Callout table stores none and greenDiamonds is private — so those counts
  // stay null and the chips render without a number instead of showing a
  // hash-derived total for a real, named user.
  const seedHearts = useMemo(
    () => (callout && callout.diamonds != null ? 40 + (callout.diamonds % 460) : null),
    [callout]
  );
  const seedReposts = useMemo(
    () => (callout && callout.diamonds != null ? 3 + (callout.diamonds % 60) : null),
    [callout]
  );

  // Heart / diamond reward state (mirrors the token Q-card).
  const [hearted, setHearted] = useState(false);
  const [heartBump, setHeartBump] = useState(0);
  const [diamondBump, setDiamondBump] = useState(0);
  const [rewardPulse, setRewardPulse] = useState(0);
  // Repost state + the standard Repost / Quote Post / React menu.
  const [reposted, setReposted] = useState(false);
  const [repostBump, setRepostBump] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [quoteText, setQuoteText] = useState("");
  // React (camera over the subject, Clip Studio green-screen/PiP). Held in
  // state so the reference stays stable while the studio is open — the
  // studio's reset-on-open keys on the `reactionTo` identity.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );

  const heartKey = callout ? `sigma:callout-heart:${callout.id}` : "";
  // The callout on screen, for a heart's answer that arrives after the popover
  // has moved on to another one (or closed).
  const shownId = useRef<string | null>(null);

  // Close on outside pointerdown + Escape.
  useEffect(() => {
    if (!callout) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const t = window.setTimeout(() => {
      document.addEventListener("pointerdown", onPointer);
      window.addEventListener("keydown", onKey);
    }, 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [callout, onClose]);

  // Reset per-callout state + hydrate the persisted heart cooldown so a
  // re-open doesn't re-mint a diamond within the hour.
  useEffect(() => {
    setHeartBump(0);
    setDiamondBump(0);
    setRewardPulse(0);
    setReposted(false);
    setRepostBump(0);
    setMenuOpen(false);
    setQuoteOpen(false);
    setQuoteText("");
    let within = false;
    try {
      const raw = heartKey ? window.localStorage.getItem(heartKey) : null;
      const t = raw ? Number(raw) : NaN;
      within = Number.isFinite(t) && Date.now() - t < HEART_COOLDOWN_MS;
    } catch {
      /* ignore */
    }
    setHearted(within);
    shownId.current = callout?.id ?? null;
    return () => {
      shownId.current = null;
    };
  }, [callout?.id, heartKey]);

  // Close the repost menu on a click elsewhere (the popup's own outside-click
  // handles clicks outside the whole card).
  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (
        repostWrapRef.current &&
        !repostWrapRef.current.contains(e.target as Node)
      )
        setMenuOpen(false);
    };
    const t = window.setTimeout(
      () => document.addEventListener("pointerdown", onPointer),
      0
    );
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [menuOpen]);

  if (!callout) return null;

  const up = callout.pnlUsd >= 0;
  const sinceCallPct =
    callout.calledAtMc > 0
      ? ((token.marketCapUsd - callout.calledAtMc) / callout.calledAtMc) * 100
      : 0;
  const costBasisUsd = callout.positionUsd - callout.pnlUsd;
  const tokenAmount =
    token.priceUsd > 0 ? callout.positionUsd / token.priceUsd : 0;

  const heartCount = seedHearts != null ? seedHearts + heartBump : null;
  const diamondCount = callout.diamonds != null ? callout.diamonds + diamondBump : null;
  const repostCount = seedReposts != null ? seedReposts + repostBump : null;

  // Heart → user + token creator each earn a diamond, with the explode + fly
  // animation (same bus the Q-cards use). Once per hour per callout.
  const onHeart = (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t) && Date.now() - t < HEART_COOLDOWN_MS) return;
      window.localStorage.setItem(heartKey, String(Date.now()));
    } catch {
      /* ignore */
    }
    setHearted(true);
    setHeartBump((b) => b + 1);
    setDiamondBump((b) => b + 1); // the token's diamond bubble ticks up
    setRewardPulse((n) => n + 1);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect =
      callerAvatarRef.current?.getBoundingClientRect() ?? null;
    if (heartRect)
      rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1 });
    // M2: a real callout's heart is written through its own route, the one
    // that awards the diamond to both people (src/lib/hearts/postCalloutHeart.ts).
    // A seeded callout stops here: its heart is local and is never posted.
    if (!canPersist) return;
    const id = callout.id;
    const stampKey = heartKey;
    void postCalloutHeart(id).then((answer) => {
      const v = calloutHeartVerdict(answer);
      if (!v.undo) return;
      // Not recorded, so the reward's +1 comes back off the footer. The footer
      // is not the shown callout's: this does not wait for the check below.
      if (heartRect) rewards?.revokeBonus(1);
      if (v.clearStamp) {
        try {
          window.localStorage.removeItem(stampKey);
        } catch {
          /* storage unavailable: nothing was stamped either */
        }
      }
      if (v.message) toast(v.message);
      // The popover may show another callout by now; its numbers and its heart
      // are not this answer's to change.
      if (shownId.current !== id) return;
      // Not recorded, so the +1 comes off the numbers. The heart itself stays
      // lit after a refusal (it is a like) and is undone only when the save
      // can be retried.
      setHeartBump((b) => Math.max(0, b - 1));
      setDiamondBump((b) => Math.max(0, b - 1));
      if (!v.hearted) setHearted(false);
    });
  };

  const doRepost = () => {
    setMenuOpen(false);
    if (!reposted) {
      setReposted(true);
      setRepostBump((b) => b + 1);
    }
  };
  const doUndo = () => {
    setMenuOpen(false);
    setReposted(false);
    setRepostBump((b) => b - 1);
  };
  const submitQuote = () => {
    if (!reposted) {
      setReposted(true);
      setRepostBump((b) => b + 1);
    }
    setQuoteOpen(false);
    setQuoteText("");
  };
  /** React → the Clip Studio in reaction mode over this call. The caller's
   *  avatar is the static base layer and the call itself (who called what,
   *  at which market cap) is the quote-card text, so the reaction reads on
   *  its own once it leaves the chart. */
  const doReact = () => {
    setMenuOpen(false);
    setReactSource(
      makeReactionSource({
        id: `callout:${callout.id}`,
        title: `@${callout.handle} called $${token.ticker}`,
        thumbnailUrl: callout.avatarUrl,
        postText: `@${callout.handle} called $${token.ticker} at ${fmtUsdCompact(
          callout.calledAtMc
        )} MC`,
        author: { username: callout.handle, avatarUrl: callout.avatarUrl },
      })
    );
  };

  // Only REAL callers have a profile — procedural chart bubbles use
  // invented handles, and navigating there abandoned the trading view for
  // a 404. For those the avatar/name stay inert (the popover stays open).
  const canOpenProfile = callout.isReal === true;
  const goToProfile = () => {
    if (!canOpenProfile) return;
    onClose();
    router.push(`/profile/${callout.handle}`);
  };

  return (
    <>
    {createPortal(
    <div className="pointer-events-none fixed inset-0 z-[300] flex items-center justify-center p-4">
    <div
      ref={ref}
      role="dialog"
      aria-label={`Callout by ${callout.name}`}
      onClick={(e) => e.stopPropagation()}
      style={{ width: CARD_W }}
      className="pointer-events-auto rounded-2xl border border-violet-400/25 bg-ink-900/95 p-3 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.92)] backdrop-blur-xl animate-sigma-pop-in"
    >
      {/* Header. CHANGE #1: the close "X" moves to the TOP-LEFT; the "Callout"
          eyebrow shifts right (after the X) to make room; and the repost control
          moves up here to the TOP-RIGHT as a bordered-square icon with its count
          on the LEFT (its menu now opens downward). */}
      <div className="mb-2 flex items-center gap-2">
        {/* X close — TOP-LEFT now. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <X size={14} />
        </button>
        {/* "Callout" eyebrow — nudged right of the X. */}
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-violet-300">
          <Megaphone size={13} /> Callout
        </span>
        {/* Repost — TOP-RIGHT: the count sits to the LEFT of a square, rounded,
            bordered icon. */}
        <div ref={repostWrapRef} className="relative ml-auto">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((o) => !o);
            }}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-pressed={reposted}
            aria-label={
              reposted ? "Reposted — open repost options" : "Repost this callout"
            }
            title={repostCount != null ? `${repostCount.toLocaleString()} reposts` : "Repost"}
            className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tabular-nums transition active:scale-95"
          >
            {/* count to the LEFT of the icon */}
            <span
              key={repostCount}
              className={cn(
                "sigma-count-pop",
                reposted ? "text-green-400" : "text-ink-300"
              )}
            >
              {repostCount != null ? fmtCount(repostCount) : ""}
            </span>
            {/* square rounded-corner bordered icon */}
            <span
              className={cn(
                "inline-flex h-6 w-6 items-center justify-center rounded-md border transition",
                reposted
                  ? "border-green-400/60 bg-green-500/10 text-green-300"
                  : "border-ink-600 bg-ink-800 text-ink-300 hover:border-ink-400 hover:text-white"
              )}
            >
              <Repeat2 size={13} strokeWidth={2.2} />
            </span>
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="Repost options"
              className="absolute right-0 top-full z-[40] mt-1 w-40 rounded-xl border border-ink-700 bg-ink-800 p-1 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)] animate-sigma-pop-in"
            >
              {/* Repost / Quote Post / React — the platform's repost window,
                  the same three the PostCard RepostMenu and RepostEntryMenu
                  carry. Only the FIRST item is stateful: Quote Post and React
                  used to live inside the not-yet-reposted branch, so the
                  moment a user reposted, the menu collapsed to a lone "Undo
                  repost" and both of the other actions became unreachable on
                  this surface until they undid the repost. */}
              {reposted ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    doUndo();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-[#86efac] transition-colors hover:bg-white/[0.06]"
                >
                  <Repeat2 size={14} /> Undo repost
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    e.stopPropagation();
                    doRepost();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <Repeat2 size={14} /> Repost
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen(false);
                  setQuoteOpen(true);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <Quote size={14} /> Quote Post
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  e.stopPropagation();
                  doReact();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <PictureInPicture2 size={14} /> React
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Identity */}
      <div className="flex items-center gap-2.5">
        <button
          ref={callerAvatarRef}
          type="button"
          onClick={goToProfile}
          disabled={!canOpenProfile}
          aria-label={
            canOpenProfile
              ? `Open @${callout.handle}'s profile`
              : `@${callout.handle}`
          }
          className={cn(
            "shrink-0 rounded-xl ring-1 ring-inset ring-white/15 transition",
            canOpenProfile
              ? "hover:ring-[#4ade80]/60 active:scale-95"
              : "cursor-default"
          )}
        >
          {/* A REAL caller may simply have no avatar set. Render their initial
              rather than substituting a stock photo of a stranger. */}
          {callout.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={callout.avatarUrl}
              alt={callout.name}
              className="h-11 w-11 rounded-xl object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1e221e] text-[16px] font-bold uppercase text-white/80"
            >
              {(callout.name || callout.handle || "?").slice(0, 1)}
            </span>
          )}
        </button>
        <div className="min-w-0">
          <button
            type="button"
            onClick={goToProfile}
            disabled={!canOpenProfile}
            className={cn(
              "block truncate text-left text-[14px] font-extrabold text-white",
              canOpenProfile ? "hover:underline" : "cursor-default"
            )}
          >
            {callout.name}
          </button>
          <div className="truncate text-[11px] text-ink-400">
            @{callout.handle} · Called {timeAgo(callout.atSec)}
          </div>
        </div>
      </div>

      {/* Since-call / at-call */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <StatBox label="Since call">
          <span
            className={cn(
              "font-extrabold",
              sinceCallPct >= 0 ? "text-green-400" : "text-rose-400"
            )}
          >
            {sinceCallPct >= 0 ? "+" : ""}
            {sinceCallPct.toFixed(sinceCallPct === 0 ? 0 : 1)}%
          </span>
        </StatBox>
        <StatBox label="At call">
          <span className="text-white">{fmtUsdCompact(callout.calledAtMc)}</span>
        </StatBox>
      </div>

      {/* Caller position + P&L */}
      <div className="mt-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-ink-500">
            Caller position
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                callout.hasPosition ? "bg-green-400" : "bg-ink-600"
              )}
            />
          </span>
          {callout.hasPosition && (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums",
                up
                  ? "bg-green-500/15 text-green-400"
                  : "bg-rose-500/15 text-rose-400"
              )}
            >
              {up ? "▲" : "▼"} {Math.abs(callout.pnlPct).toFixed(2)}%
            </span>
          )}
        </div>
        {callout.hasPosition ? (
          <>
            <div
              className={cn(
                "mt-1.5 text-[20px] font-extrabold tabular-nums",
                up ? "text-green-400" : "text-rose-400"
              )}
            >
              {up ? "+" : ""}
              {fmtUsd2(callout.pnlUsd)}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-ink-400">
              {tokenAmount.toLocaleString(undefined, { maximumFractionDigits: 4 })}{" "}
              <span className="font-bold text-ink-300">{token.ticker}</span>
            </div>
            <div className="text-[11px] tabular-nums text-ink-500">
              Cost basis {fmtUsd2(costBasisUsd)}
            </div>
          </>
        ) : (
          <div className="mt-1 text-[12px] font-semibold text-ink-500">
            No open position — call only.
          </div>
        )}
      </div>

      {/* Social actions + diamonds. POLISH PASS (#4/#5):
            • Diamonds moved to the LEFT, Hearts to the RIGHT.
            • Both stripped of their pill — no bg / ring / rounded / padding —
              leaving just the glyph + a BOLDER (font-black), slightly larger count.
            • Repost restyled to the app's STANDARD borderless Repeat2 control
              (idle ink → hover/reposted green, no pill), matching PostCard etc. */}
      <div className="mt-2.5 flex items-center justify-between">
        {/* Diamond — LEFT now. Borderless; bolder number. (ref kept so the
            heart→balance reward animation still targets it.) */}
        <span
          ref={diamondChipRef}
          className="relative inline-flex items-center gap-1.5 text-[12px] font-black tabular-nums text-green-300"
          title={
            diamondCount != null
              ? `${diamondCount.toLocaleString()} diamond reward points`
              : "Diamond reward points"
          }
        >
          <DiamondGlyph size={14} glow />
          <span key={diamondCount} className="sigma-count-pop">
            {diamondCount != null ? fmtCount(diamondCount) : ""}
          </span>
          {rewardPulse > 0 && (
            <span
              key={`pulse-${rewardPulse}`}
              aria-hidden
              className="sigma-bond-reward pointer-events-none absolute -top-3 left-1/2 -translate-x-1/2 text-[11px] font-extrabold text-green-300"
              style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
            >
              +1
            </span>
          )}
        </span>

        {/* Heart — RIGHT. Borderless; bolder number. Still earns a diamond for
            the user + the token creator (ref/onHeart unchanged). CHANGE #1: the
            repost control moved UP to the header's top-right, so the bottom row
            is now just Diamond (left) · Heart (right). */}
        <button
          type="button"
          ref={heartBtnRef}
          onClick={onHeart}
          aria-pressed={hearted}
          aria-label="Heart this callout to earn a diamond"
          title={
            heartCount != null
              ? `${heartCount.toLocaleString()} hearts · tap to earn a diamond`
              : "Tap to earn a diamond"
          }
          className={cn(
            "inline-flex items-center gap-1.5 text-[12px] font-black tabular-nums transition-all duration-150 active:scale-90",
            hearted ? "text-rose-300" : "text-rose-400 hover:text-rose-300"
          )}
        >
          <Heart
            size={15}
            fill="currentColor"
            strokeWidth={0}
            className={cn("transition-transform", hearted && "scale-110")}
          />
          <span key={heartCount} className="sigma-count-pop">
            {heartCount != null ? fmtCount(heartCount) : ""}
          </span>
        </button>
      </div>
    </div>
    </div>,
      document.body
    )}

      {/* Quote Post composer — the standard centered compose modal. */}
      {quoteOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[320] flex items-center justify-center p-4"
            onClick={(e) => {
              e.stopPropagation();
              setQuoteOpen(false);
            }}
          >
            <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" />
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-[440px] rounded-2xl border border-white/10 bg-ink-900/95 p-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="inline-flex items-center gap-2 text-[14px] font-extrabold text-white">
                  <Quote size={15} className="text-[#86efac]" /> Quote Post
                </div>
                <button
                  type="button"
                  onClick={() => setQuoteOpen(false)}
                  aria-label="Close"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.06] text-ink-300 transition hover:bg-white/10 hover:text-white"
                >
                  <X size={15} />
                </button>
              </div>
              <textarea
                autoFocus
                value={quoteText}
                onChange={(e) => setQuoteText(e.target.value)}
                placeholder="Add a comment…"
                rows={3}
                className="w-full resize-none rounded-xl border border-ink-700 bg-ink-800 px-3 py-2.5 text-[14px] text-white placeholder:text-ink-500 focus:border-[#4ade80]/55 focus:outline-none"
              />
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setQuoteOpen(false)}
                  className="rounded-xl px-3 py-2 text-[13px] font-bold text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={submitQuote}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#22c55e] px-4 py-2 text-[13px] font-extrabold text-white transition hover:bg-[#4ade80] active:scale-95"
                >
                  <Quote size={14} /> Quote Post
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Clip Studio in reaction mode — portals itself to <body> and stays
          unmounted (so its editor chunk never downloads) until the first
          React. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </>
  );
}

function StatBox({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
      <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
        {label}
      </div>
      <div className="mt-0.5 text-[14px] font-extrabold tabular-nums">
        {children}
      </div>
    </div>
  );
}
