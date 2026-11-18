// LiveCardReactions — the Diamond + Heart metric row at the bottom of a live
// card. Reuses the EXACT creator cue-card behavior via the app-wide DiamondRewards
// bus (mounted in AppShell): tapping the heart floats a heart up, explodes the
// diamond chip "+1", and (where a PTS counter is mounted) flies a diamond to it.
// Rate-limited once per hour per stream via localStorage (key sigma:heart:<id>).
//
// useDiamondRewards() returns null outside the provider and no-ops safely — so on
// surfaces that don't mount it the buttons still render + counts still bump, just
// without the portal animation. (The /dev preview wraps itself in the provider.)
"use client";

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { formatCount } from "@/lib/streams/format";

const HEART_COOLDOWN_MS = 60 * 60 * 1000;

export function LiveCardReactions({
  streamId,
  heartCount: heartCount0 = 0,
  diamondCount: diamondCount0 = 0,
  className,
  style,
  scale = 1,
}: {
  /** Stream id — the once-per-hour cooldown key (sigma:heart:<id>). */
  streamId: string;
  /** Starting counts (data-driven; the preview supplies demo seeds, prod fills
   *  from a real source — defaults to 0 when unknown rather than fabricating). */
  heartCount?: number;
  diamondCount?: number;
  className?: string;
  style?: CSSProperties;
  /** Block scale factor k from the host card (ReplayCard measures its own
   *  width). Every dimension below is design*k; 1 = the authored size, so
   *  callers that pass nothing (LiveCard) render exactly as before. */
  scale?: number;
}) {
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const [hearted, setHearted] = useState(false);
  const [heartCount, setHeartCount] = useState(heartCount0);
  const [diamondCount, setDiamondCount] = useState(diamondCount0);
  const [rewardPulse, setRewardPulse] = useState(0);
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  const heartKey = `sigma:heart:${streamId}`;

  // Hydrate the persisted last-heart time (filled heart if within cooldown).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) {
        setLastHeartAt(t);
        if (Date.now() - t < HEART_COOLDOWN_MS) setHearted(true);
      }
    } catch {
      /* localStorage unavailable — in-memory only */
    }
  }, [heartKey]);

  // Persist a +1 to the given reaction endpoint and reconcile the displayed total
  // UP to the server's authoritative aggregate (reflects everyone's taps). Never
  // down — so a DEMO card's seeded number isn't clobbered by the real (small) total
  // here, since this client component can't tell demo from prod. A failure keeps the
  // optimistic value and self-heals on the next page load.
  const persist = async (
    kind: "hearts" | "diamonds",
    setCount: (updater: (prev: number) => number) => void
  ) => {
    try {
      const res = await fetch(`/api/streams/${streamId}/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count: 1 }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { total?: number };
      if (typeof data.total === "number") {
        const total = data.total;
        setCount((prev) => (total >= prev ? total : prev));
      }
    } catch {
      /* network error — keep the optimistic value */
    }
  };

  const onHeartTap = (e: MouseEvent) => {
    // The row sits outside the card link, but guard anyway so a tap never
    // bubbles into navigation.
    e.preventDefault();
    e.stopPropagation();
    if (lastHeartAt && Date.now() - lastHeartAt < HEART_COOLDOWN_MS) return;
    const t = Date.now();
    setLastHeartAt(t);
    try {
      window.localStorage.setItem(heartKey, String(t));
    } catch {
      /* ignore persistence failure */
    }
    setHearted(true);
    setHeartCount((c) => c + 1);
    setDiamondCount((c) => c + 1);
    setRewardPulse((n) => n + 1);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    if (heartRect) rewards?.rewardFromHeart({ heartRect, diamondRect, amount: 1 });
    // Persist the heart + the earned diamond (one each; the once/hour cooldown
    // means at most one tap per stream per hour, so no batching is needed).
    void persist("hearts", setHeartCount);
    void persist("diamonds", setDiamondCount);
  };

  return (
    <div
      className={cn("flex items-center justify-between", className)}
      style={{ gap: 8 * scale, ...style }}
    >
      {/* Diamonds — bottom-left */}
      <span
        ref={diamondChipRef}
        className="relative inline-flex items-center font-extrabold tabular-nums text-green-300"
        style={{ gap: 4 * scale, fontSize: 13 * scale }}
        title={`${diamondCount.toLocaleString()} diamonds`}
      >
        <DiamondGlyph size={14 * scale} className="shrink-0" />
        <span key={diamondCount} className="sigma-count-pop">
          {formatCount(diamondCount)}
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

      {/* Heart — bottom-right */}
      <button
        type="button"
        ref={heartBtnRef}
        onClick={onHeartTap}
        aria-pressed={hearted}
        aria-label="Heart this stream to earn a diamond"
        title={`${heartCount.toLocaleString()} hearts · tap to earn ${hearted ? "another " : "a "}diamond`}
        style={{ gap: 4 * scale, fontSize: 13 * scale }}
        className={cn(
          // before: an invisible ~44 px-tall hit area around the 15–20 px-tall
          // counter (mobile tap target) — no visual change.
          "relative inline-flex items-center rounded font-extrabold tabular-nums transition-transform before:absolute before:-inset-x-2 before:-inset-y-3.5 before:content-[''] duration-150 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70",
          hearted ? "text-rose-200" : "text-rose-300 hover:text-rose-200"
        )}
      >
        <Heart
          size={14 * scale}
          fill="currentColor"
          strokeWidth={0}
          className={cn("shrink-0 transition-transform duration-150", hearted && "scale-110")}
        />
        <span key={heartCount} className="sigma-count-pop">
          {formatCount(heartCount)}
        </span>
      </button>
    </div>
  );
}
