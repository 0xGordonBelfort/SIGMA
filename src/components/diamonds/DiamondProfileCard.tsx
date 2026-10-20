"use client";

// DiamondProfileCard — a profile hover-card/popover shown when hovering a leaderboard
// entry or a Recent Reveals row. Mirrors the app's creator popover (gradient banner,
// framed avatar, @handle + badges, follower stats, a Follow toggle) and adds a footer
// with a heart (left) + diamond (right). Tapping the heart fires the app-wide standard
// reward via useDiamondRewards().rewardFromHeart — a heart floats up, the diamond pill
// explodes, and a diamond flies to BOTH the creator's avatar and the viewer's counter.
//
// Rendered in a portal + positioned from the trigger's rect so it's never clipped by
// the leaderboard marquee's overflow. Front-end only; the hook no-ops without a provider.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Gem, Heart } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { cohortIdentity, demoDiamondHolding } from "@/lib/diamonds/demoCohort";
import { formatCount } from "@/lib/streams/format";
import { useDemoMode } from "@/components/beta/DemoModeContext";

const VERIFIED_BADGES: UserBadge[] = [
  { kind: "FOUNDER", orgSlug: "_verified", orgName: "Verified", badgeUrl: null, goldCheck: true },
  { kind: "ORG", orgSlug: "delta", orgName: "Delta", badgeUrl: null },
];

const PW = 244; // popover width (px)

// Deterministic per-handle pseudo-values (no Math.random → no hydration drift).
function seed(handle: string, salt: number, min: number, max: number): number {
  let h = salt >>> 0;
  for (let i = 0; i < handle.length; i++) h = (Math.imul(h, 33) + handle.charCodeAt(i)) >>> 0;
  return min + (h % (max - min));
}
function hues(handle: string): [number, number] {
  const h = seed(handle, 5, 0, 360);
  return [h, (h + 38) % 360];
}

export function DiamondProfileCard({
  handle,
  verified = false,
  diamonds,
  className,
  onOpenChange,
  openOn = "hover",
  demo = false,
  children,
}: {
  handle: string;
  verified?: boolean;
  diamonds?: number;
  className?: string;
  /** Fired when the popover opens/closes — e.g. the leaderboard pauses its
   *  marquee while a card's popover is up so the card can't scroll away. */
  onOpenChange?: (open: boolean) => void;
  /** How the card opens: "hover" (Top-10 leaderboard) or "click" (Recent Reveals,
   *  where the row/avatar must be clicked to reveal the card). */
  openOn?: "hover" | "click";
  /** Demo/fixture handle — no real user row exists, so /profile/<handle> would
   *  land on the app's 404. When set, clicks never navigate (the popover still
   *  opens; hearts celebrate locally like every demo surface). */
  demo?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  // The viewer's demo switch (not the `demo` prop above, which only says this
  // handle has no real profile to navigate to). With it off, nothing on this
  // card is invented: no seeded counts, no stock face, no fallback badges and
  // no local-only Follow — an unknown number is hidden or "—".
  const demoOn = useDemoMode();
  // Who this handle actually is, when it belongs to the shared demo cohort
  // (null off-cohort and always null with the switch off, so a real account
  // that happens to share a name never inherits a fixture identity).
  //
  // WHY: this popover used to derive EVERYTHING from a hash of the handle — a
  // different avatar, different follower counts and a different diamond
  // balance than the very row it opened off. Hovering @tobimakes on the Top-10
  // rail showed one face at 48,920 diamonds and a stranger's face at some
  // other number inside the card.
  const identity = cohortIdentity(handle, demoOn);
  const diamondCount: number | null =
    diamonds ??
    demoDiamondHolding(handle, demoOn) ??
    (demoOn ? seed(handle, 17, 800, 40000) : null);
  const rewards = useDiamondRewards();
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const heartRef = useRef<HTMLButtonElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Always call the latest onOpenChange without making the effects below depend
  // on its identity (parents often pass an inline callback).
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [following, setFollowing] = useState(false);
  const [hearted, setHearted] = useState(false);
  // Seeded only in demo; with the switch off there is no real heart count to
  // show, so the slot stays empty (the heart still fills when tapped).
  const [hearts, setHearts] = useState<number | null>(() =>
    demoOn ? seed(handle, 3, 80, 2400) : null
  );

  // Position the popover relative to the trigger (like the deck hover cards):
  // directly below it, horizontally centred + clamped to the viewport, flipping
  // above when there isn't room below.
  const computePos = (): { left: number; top: number } | null => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const PH = 240; // approximate popover height
    const left = Math.min(Math.max(8, r.left + r.width / 2 - PW / 2), vw - PW - 8);
    const below = r.bottom + 8;
    const top = below + PH <= vh ? below : Math.max(8, r.top - PH - 8);
    return { left, top };
  };
  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    const p = computePos();
    if (p) setPos(p);
  };
  const hide = () => {
    closeTimer.current = setTimeout(() => setPos(null), 120);
  };
  const close = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setPos(null);
  };
  // Navigate to the user's profile (click on the card body, or on the trigger in
  // hover mode). Front-end route is /profile/<handle>. Demo handles have no real
  // profile row — navigating would 404, so the gate no-ops for them.
  const goToProfile = () => {
    if (demo) return;
    router.push(`/profile/${handle}`);
  };

  const open = pos !== null;

  // Click-to-open mode (Recent Reveals): clicking elsewhere closes the card. (Hover
  // mode closes on mouse-leave instead, so no document listener there.)
  useEffect(() => {
    if (openOn !== "click" || !open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
      setPos(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openOn, open]);

  // Tell the parent when we open/close (symmetric — the cleanup also fires on
  // unmount so a pause counter never gets stranded).
  useEffect(() => {
    if (!open) return;
    onOpenChangeRef.current?.(true);
    return () => onOpenChangeRef.current?.(false);
  }, [open]);

  // While open, re-measure the trigger every frame so the popover stays glued to
  // it even as the carousel scrolls or the page moves. Returning the same object
  // when nothing changed lets React bail out, so a static trigger costs no renders.
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const tick = () => {
      const p = computePos();
      if (p) setPos((prev) => (prev && prev.left === p.left && prev.top === p.top ? prev : p));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onHeart = () => {
    if (!hearted) {
      setHearted(true);
      setHearts((c) => (c === null ? null : c + 1));
    }
    rewards?.rewardFromHeart({
      heartRect: heartRef.current!.getBoundingClientRect(),
      diamondRect: diamondRef.current?.getBoundingClientRect(),
      creatorRect: avatarRef.current?.getBoundingClientRect(),
      amount: 2,
      glyph: "heart",
    });
  };

  // Off-cohort with the switch off: the Avatar's initial tile, never a stock photo.
  const avatarSrc =
    identity?.avatarUrl ?? (demoOn ? `https://picsum.photos/seed/${handle}-pfp/120/120` : null);
  // Published follower/following counts for the eight hero personas; the
  // handle-seeded filler for everyone else in demo (the audience extras
  // publish none). Null with the switch off — the stats line is hidden.
  const followerCount = identity?.followers ?? (demoOn ? seed(handle, 7, 200, 9000) : null);
  const followingCount = identity?.following ?? (demoOn ? seed(handle, 11, 40, 900) : null);
  const cardBadges = identity?.badges ?? (demoOn ? VERIFIED_BADGES : []);
  const [h1, h2] = hues(handle);

  return (
    <div
      ref={triggerRef}
      onMouseEnter={openOn === "hover" ? show : undefined}
      onMouseLeave={openOn === "hover" ? hide : undefined}
      onClick={openOn === "hover" ? goToProfile : open ? close : show}
      className={className}
    >
      {children}
      {pos &&
        createPortal(
          <div
            ref={popoverRef}
            onMouseEnter={openOn === "hover" ? show : undefined}
            onMouseLeave={openOn === "hover" ? hide : undefined}
            onClick={goToProfile}
            style={{ position: "fixed", left: pos.left, top: pos.top, width: PW }}
            className={`z-[200] animate-sigma-pop-in ${demo ? "" : "cursor-pointer "}overflow-hidden rounded-xl border border-ink-700 bg-ink-950/95 p-3 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)] backdrop-blur-md`}
          >
            {/* gradient banner */}
            <div
              className="relative -mx-3 -mt-3 h-14"
              style={{ background: `linear-gradient(135deg, hsl(${h1} 70% 42%), hsl(${h2} 72% 26%))` }}
            >
              <div className="absolute inset-0 bg-gradient-to-t from-ink-950/85 via-ink-950/10 to-transparent" />
            </div>

            {/* avatar + identity */}
            <div className="relative -mt-6 flex items-end gap-2.5">
              <div ref={avatarRef} className="shrink-0">
                <Avatar src={avatarSrc} alt={handle} size={44} className="rounded-xl ring-2 ring-ink-950" />
              </div>
              <div className="min-w-0 flex-1 pb-0.5">
                <div className="flex items-center text-[13px] font-extrabold leading-none text-white">
                  <span className="truncate">@{handle}</span>
                  {verified && <BadgeRow badges={cardBadges} size={13} max={2} />}
                </div>
                {followerCount !== null && followingCount !== null && (
                  <div className="mt-1.5 flex items-center gap-3 text-[10px] leading-none text-ink-400">
                    <span>
                      <b className="font-extrabold text-white">{formatCount(followerCount)}</b> followers
                    </span>
                    <span>
                      <b className="font-extrabold text-white">{formatCount(followingCount)}</b> following
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Follow toggle — local-only (no follow is written), so demo only. */}
            {demoOn && (
              <button
                type="button"
                aria-pressed={following}
                onClick={(e) => {
                  e.stopPropagation();
                  setFollowing((f) => !f);
                }}
                className={`mt-3 w-full rounded-lg px-3.5 py-1.5 text-[11px] font-bold transition-all duration-150 active:scale-[0.98] ${
                  following
                    ? "bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/[0.16]"
                    : "bg-green-500 text-black hover:bg-green-400"
                }`}
              >
                {following ? "Following" : "Follow"}
              </button>
            )}

            {/* heart (left) + diamond (right) footer */}
            <div className="mt-3 flex items-center justify-between border-t border-ink-800 pt-2.5">
              <button
                ref={heartRef}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onHeart();
                }}
                aria-label="Send a heart"
                className={`inline-flex items-center gap-1.5 text-[12px] font-bold tabular-nums transition active:scale-95 ${
                  hearted ? "text-rose-400" : "text-ink-300 hover:text-rose-400"
                }`}
              >
                <Heart size={15} fill={hearted ? "currentColor" : "none"} />
                {hearts !== null && formatCount(hearts)}
              </button>
              <span ref={diamondRef} className="inline-flex items-center gap-1.5 text-[12px] font-bold tabular-nums text-green-300">
                <Gem size={15} />
                {diamondCount !== null ? formatCount(diamondCount) : "—"}
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
