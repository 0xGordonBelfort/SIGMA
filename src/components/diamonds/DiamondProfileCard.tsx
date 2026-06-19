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
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Gem, Heart } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { formatCount } from "@/lib/streams/format";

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
  children,
}: {
  handle: string;
  verified?: boolean;
  diamonds?: number;
  className?: string;
  children: ReactNode;
}) {
  const diamondCount = diamonds ?? seed(handle, 17, 800, 40000);
  const rewards = useDiamondRewards();
  const triggerRef = useRef<HTMLDivElement>(null);
  const heartRef = useRef<HTMLButtonElement>(null);
  const diamondRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [following, setFollowing] = useState(false);
  const [hearted, setHearted] = useState(false);
  const [hearts, setHearts] = useState(() => seed(handle, 3, 80, 2400));

  // Anchor the popover to the hovered element (like the deck hover cards): directly
  // below it, horizontally centred on it + clamped to the viewport, flipping above
  // when there isn't room below.
  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const PH = 240; // approximate popover height
    const left = Math.min(Math.max(8, r.left + r.width / 2 - PW / 2), vw - PW - 8);
    const below = r.bottom + 8;
    const top = below + PH <= vh ? below : Math.max(8, r.top - PH - 8);
    setPos({ left, top });
  };
  const hide = () => {
    closeTimer.current = setTimeout(() => setPos(null), 120);
  };

  const onHeart = () => {
    if (!hearted) {
      setHearted(true);
      setHearts((c) => c + 1);
    }
    rewards?.rewardFromHeart({
      heartRect: heartRef.current!.getBoundingClientRect(),
      diamondRect: diamondRef.current?.getBoundingClientRect(),
      creatorRect: avatarRef.current?.getBoundingClientRect(),
      amount: 2,
      glyph: "heart",
    });
  };

  const avatarSrc = `https://picsum.photos/seed/${handle}-pfp/120/120`;
  const [h1, h2] = hues(handle);

  return (
    <div ref={triggerRef} onMouseEnter={show} onMouseLeave={hide} className={className}>
      {children}
      {pos &&
        createPortal(
          <div
            onMouseEnter={show}
            onMouseLeave={hide}
            style={{ position: "fixed", left: pos.left, top: pos.top, width: PW }}
            className="z-[200] animate-sigma-pop-in overflow-hidden rounded-xl border border-ink-700 bg-ink-950/95 p-3 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)] backdrop-blur-md"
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
                  {verified && <BadgeRow badges={VERIFIED_BADGES} size={13} max={2} />}
                </div>
                <div className="mt-1.5 flex items-center gap-3 text-[10px] leading-none text-ink-400">
                  <span>
                    <b className="font-extrabold text-white">{formatCount(seed(handle, 7, 200, 9000))}</b> followers
                  </span>
                  <span>
                    <b className="font-extrabold text-white">{formatCount(seed(handle, 11, 40, 900))}</b> following
                  </span>
                </div>
              </div>
            </div>

            {/* Follow toggle */}
            <button
              type="button"
              aria-pressed={following}
              onClick={() => setFollowing((f) => !f)}
              className={`mt-3 w-full rounded-lg px-3.5 py-1.5 text-[11px] font-bold transition-all duration-150 active:scale-[0.98] ${
                following
                  ? "bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/[0.16]"
                  : "bg-green-500 text-black shadow-[0_4px_14px_-4px_rgba(74,222,128,0.7)] hover:bg-green-400"
              }`}
            >
              {following ? "Following" : "Follow"}
            </button>

            {/* heart (left) + diamond (right) footer */}
            <div className="mt-3 flex items-center justify-between border-t border-ink-800 pt-2.5">
              <button
                ref={heartRef}
                type="button"
                onClick={onHeart}
                aria-label="Send a heart"
                className={`inline-flex items-center gap-1.5 text-[12px] font-bold tabular-nums transition active:scale-95 ${
                  hearted ? "text-rose-400" : "text-ink-300 hover:text-rose-400"
                }`}
              >
                <Heart size={15} fill={hearted ? "currentColor" : "none"} />
                {formatCount(hearts)}
              </button>
              <span ref={diamondRef} className="inline-flex items-center gap-1.5 text-[12px] font-bold tabular-nums text-green-300">
                <Gem size={15} />
                {formatCount(diamondCount)}
              </span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
