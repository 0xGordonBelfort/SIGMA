"use client";

// useCardEngagement — lifted heart/diamond state for a page of cue cards
// (one tap updates every card showing the same asset), riding the REAL
// app-wide DiamondRewards bus with the app-standard once-per-hour
// per-asset cooldown (sigma:heart:<id> localStorage convention) and the
// house bottom-center toast. Extracted from the communities redesign's
// CommunitiesView so all locked-grammar pages behave identically.
//
// TODO: persist heart taps to a real endpoint per asset type when they
// exist (markets have /engagement; launches have none yet — recon'd).

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Heart } from "lucide-react";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
// The shared star-cooldown helpers (sigma:star:<id> localStorage stamp,
// 1h window) — the ORIGINAL CueHoverBubble star implementation's rate
// limit, also what the DEX screener rows' star uses today.
import { onCooldown, stamp } from "@/components/launchpad/CueCardAvatar";
import type { HeartTapRects } from "./CueCardReactions";

const HEART_COOLDOWN_MS = 60 * 60 * 1000;
const heartKey = (id: string) => `sigma:heart:${id}`;
const starKey = (id: string) => `sigma:star:${id}`;

export interface EngagementBaseline {
  id: string;
  hearts: number;
  diamonds: number;
}

export function useCardEngagement(items: EngagementBaseline[]) {
  const rewards = useDiamondRewards();
  const [counts, setCounts] = useState<
    Record<string, { hearts: number; diamonds: number }>
  >({});
  const [heartedAt, setHeartedAt] = useState<Record<string, number>>({});
  const [toast, setToast] = useState<ReactNode | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Hydrate persisted heart cooldowns (client-only — SSR renders unhearted).
  useEffect(() => {
    try {
      const next: Record<string, number> = {};
      for (const it of items) {
        const raw = window.localStorage.getItem(heartKey(it.id));
        const t = raw ? Number(raw) : NaN;
        if (Number.isFinite(t)) next[it.id] = t;
      }
      setHeartedAt(next);
    } catch {
      /* localStorage unavailable — in-memory only */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.map((i) => i.id).join("|")]);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    []
  );

  const showToast = useCallback((node: ReactNode) => {
    setToast(node);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const baseline = useCallback(
    (id: string) => items.find((i) => i.id === id),
    [items]
  );

  const heartsOf = useCallback(
    (id: string, fallback: number) => counts[id]?.hearts ?? fallback,
    [counts]
  );
  const diamondsOf = useCallback(
    (id: string, fallback: number) => counts[id]?.diamonds ?? fallback,
    [counts]
  );
  const isHearted = useCallback(
    (id: string) => {
      const t = heartedAt[id];
      return t != null && Date.now() - t < HEART_COOLDOWN_MS;
    },
    [heartedAt]
  );

  const onHeart = useCallback(
    (id: string, rects: HeartTapRects, creatorRect?: DOMRect | null) => {
      const base = baseline(id);
      if (!base) return;
      const last = heartedAt[id];
      const now = Date.now();
      if (last != null && now - last < HEART_COOLDOWN_MS) {
        const mins = Math.ceil((last + HEART_COOLDOWN_MS - now) / 60_000);
        showToast(
          <>
            <Heart
              size={14}
              fill="currentColor"
              className="shrink-0 text-rose-300"
            />
            <span>
              One heart per hour — come back soon.{" "}
              <b className="tabular-nums">{mins >= 1 ? `${mins}m` : "<1m"}</b>
            </span>
          </>
        );
        return;
      }
      setHeartedAt((prev) => ({ ...prev, [id]: now }));
      try {
        window.localStorage.setItem(heartKey(id), String(now));
      } catch {
        /* ignore persistence failure */
      }
      setCounts((prev) => ({
        ...prev,
        [id]: {
          hearts: (prev[id]?.hearts ?? base.hearts) + 1,
          diamonds: (prev[id]?.diamonds ?? base.diamonds) + 1,
        },
      }));
      // App-standard reward sequence (heart float → diamond burst → flights
      // to the creator + PTS counter → "+1" pop) via the shared bus.
      if (rects.heartRect) {
        rewards?.rewardFromHeart({
          heartRect: rects.heartRect,
          diamondRect: rects.diamondRect,
          creatorRect: creatorRect ?? null,
          amount: 1,
        });
      }
    },
    [baseline, heartedAt, rewards, showToast]
  );

  // Star-ADD reward (round 17) — the recovered CueHoverBubble idiom on the
  // shared bus: floating ★ + diamond burst + point credit via the SAME
  // rewardFromHeart sequence, glyph "star". The CALLER only invokes this
  // when the watchlist toggle ADDED the token (un-star fires nothing — the
  // DEX screener's 784e176 refinement of the original always-on-toggle
  // bubble); the 1h sigma:star:<id> stamp stops remove/re-add farming.
  // The diamond count bumps WITHOUT touching hearts.
  const onStar = useCallback(
    (id: string, rects: HeartTapRects, creatorRect?: DOMRect | null) => {
      const base = baseline(id);
      if (!base) return;
      if (onCooldown(starKey(id))) return;
      stamp(starKey(id));
      setCounts((prev) => ({
        ...prev,
        [id]: {
          hearts: prev[id]?.hearts ?? base.hearts,
          diamonds: (prev[id]?.diamonds ?? base.diamonds) + 1,
        },
      }));
      if (rects.heartRect) {
        rewards?.rewardFromHeart({
          heartRect: rects.heartRect,
          diamondRect: rects.diamondRect,
          creatorRect: creatorRect ?? null,
          amount: 1,
          glyph: "star",
        });
      }
    },
    [baseline, rewards]
  );

  const onDemoProfile = useCallback(
    (handle: string) => {
      showToast(
        <span>
          <b className="text-sky-400">@{handle}</b> is a demo creator — no
          profile yet
        </span>
      );
    },
    [showToast]
  );

  // Bottom-center toast (house pattern — local portal, no library).
  const toastPortal =
    mounted && toast != null
      ? createPortal(
          <div
            className="pointer-events-none fixed inset-x-0 bottom-6 z-[600] flex justify-center px-4"
            role="status"
          >
            <div className="animate-sigma-fade-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl">
              {toast}
            </div>
          </div>,
          document.body
        )
      : null;

  return {
    heartsOf,
    diamondsOf,
    isHearted,
    onHeart,
    onStar,
    onDemoProfile,
    showToast,
    toastPortal,
  };
}
