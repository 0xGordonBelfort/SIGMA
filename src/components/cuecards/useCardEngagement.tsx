"use client";

// useCardEngagement — lifted heart/diamond state for a page of cue cards
// (one tap updates every card showing the same asset), riding the REAL
// app-wide DiamondRewards bus with the app-standard once-per-hour
// per-asset cooldown (sigma:heart:<id> localStorage convention) and the
// house bottom-center toast. Extracted from the communities redesign's
// CommunitiesView so all locked-grammar pages behave identically.
//
// Persistence: heart taps write the CueHeart ledger (POST /api/cue-hearts)
// and page loads hydrate real totals + the caller's server-side cooldown
// (GET batch) — counts survive reload, cooldown holds across devices.
// Signed-out surfaces (401) keep the original local-optimistic behavior.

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
import { CARD_STAR_EVENT } from "@/lib/launchpad/cardStarEvent";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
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

  // Real ledger totals per subject (additive over the baseline — launch
  // baselines are honest 0s outside demo, so base + ledger = the truth).
  const [ledger, setLedger] = useState<Record<string, number>>({});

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

  // Hydrate the REAL ledger: totals + the caller's server-side cooldown
  // stamps (folded into heartedAt so the 1h window holds across devices).
  // Chunked to the route's MAX_BATCH (120): discovery can serve up to 200
  // rows, and a single over-cap request silently left cards 121+ without
  // ledger counts OR their cross-device cooldown.
  useEffect(() => {
    const ids = items.map((i) => i.id).filter(Boolean);
    if (!ids.length) return;
    let cancelled = false;
    const BATCH = 120; // mirror MAX_BATCH in /api/cue-hearts
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      chunks.push(ids.slice(i, i + BATCH));
    }
    for (const chunk of chunks) {
      fetch(`/api/cue-hearts?ids=${encodeURIComponent(chunk.join(","))}`)
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (data: {
            counts?: Record<string, number>;
            heartedRecently?: { id: string; at: string }[];
          } | null) => {
            if (cancelled || !data) return;
            if (data.counts) {
              setLedger((prev) => ({ ...prev, ...data.counts }));
            }
            if (Array.isArray(data.heartedRecently)) {
              setHeartedAt((prev) => {
                const next = { ...prev };
                for (const e of data.heartedRecently!) {
                  const t = new Date(e.at).getTime();
                  if (Number.isFinite(t) && (next[e.id] == null || t > next[e.id])) {
                    next[e.id] = t;
                  }
                }
                return next;
              });
            }
          }
        )
        .catch(() => {
          // Hydration only: the cards keep their baselines, and a tap still
          // asks the ledger.
        });
    }
    return () => {
      cancelled = true;
    };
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
    (id: string, fallback: number) =>
      counts[id]?.hearts ?? fallback + (ledger[id] ?? 0),
    [counts, ledger]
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
          // Baseline + real ledger + this tap (the ledger is folded into
          // the un-tapped display via heartsOf).
          hearts: (prev[id]?.hearts ?? base.hearts + (ledger[id] ?? 0)) + 1,
          diamonds: (prev[id]?.diamonds ?? base.diamonds) + 1,
        },
      }));
      // Persist to the CueHeart ledger. 401 (signed-out preview surfaces)
      // deliberately keeps the local-optimistic behavior — but every OTHER
      // failure must not lie: the old fire-and-forget let a 429/5xx/network
      // failure keep the heart visually landed AND leave the localStorage
      // stamp, locking the user out for an hour with nothing persisted
      // (the heart then vanished on reload — "hearts don't stick").
      fetch("/api/cue-hearts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      })
        .then(async (res) => {
          if (res.ok || res.status === 401) return;
          // Revert the optimistic bump — this tap did not land.
          setCounts((prev) => {
            const cur = prev[id];
            if (!cur) return prev;
            return {
              ...prev,
              [id]: {
                hearts: Math.max(0, cur.hearts - 1),
                diamonds: Math.max(0, cur.diamonds - 1),
              },
            };
          });
          if (res.status === 429) {
            // Server-side 1h cooldown (localStorage was cleared or another
            // device hearted). Re-align the local stamp to the SERVER's
            // remaining window so the local gate agrees with it.
            const data = (await res.json().catch(() => ({}))) as {
              remainingMs?: number;
            };
            const remaining = Math.min(
              HEART_COOLDOWN_MS,
              Math.max(0, data.remainingMs ?? HEART_COOLDOWN_MS)
            );
            const stampAt = Date.now() - (HEART_COOLDOWN_MS - remaining);
            setHeartedAt((prev) => ({ ...prev, [id]: stampAt }));
            try {
              window.localStorage.setItem(heartKey(id), String(stampAt));
            } catch {
              /* ignore */
            }
            const mins = Math.ceil(remaining / 60_000);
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
          // 5xx / anything else: clear the stamp so the user can retry.
          setHeartedAt((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          try {
            window.localStorage.removeItem(heartKey(id));
          } catch {
            /* ignore */
          }
          showToast(
            <>
              <Heart size={14} className="shrink-0 text-rose-300" />
              <span>Couldn&apos;t save that heart — try again.</span>
            </>
          );
        })
        .catch(() => {
          // Network failure — same retryable revert as 5xx.
          setCounts((prev) => {
            const cur = prev[id];
            if (!cur) return prev;
            return {
              ...prev,
              [id]: {
                hearts: Math.max(0, cur.hearts - 1),
                diamonds: Math.max(0, cur.diamonds - 1),
              },
            };
          });
          setHeartedAt((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
          try {
            window.localStorage.removeItem(heartKey(id));
          } catch {
            /* ignore */
          }
          showToast(
            <>
              <Heart size={14} className="shrink-0 text-rose-300" />
              <span>Couldn&apos;t save that heart — try again.</span>
            </>
          );
        });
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
    [baseline, heartedAt, ledger, rewards, showToast]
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
      // Tell the ITEM'S engagement row (the ◆ the flying diamond below is
      // actually aimed at on a timeline/Discover card, which is not this
      // store's counter — see CARD_STAR_EVENT). Dispatched here, past the
      // cooldown gate, so a star that minted nothing moves nothing. On grid
      // surfaces no engagement row is listening and this is a no-op.
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CARD_STAR_EVENT, { detail: id }));
      }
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
          <b className="text-sky-400">@{handle}</b>{" "}
          {phoneLayoutNow() ? "has no profile yet" : "is a demo creator — no profile yet"}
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
            // bottom-6 alone paints this over BottomMobileNav (lg:hidden,
            // fixed bottom-0, ~56px tall). Every cue grid and /communities
            // mount this hook, so the toast would hide the mobile nav on
            // most of the app. Desktop keeps bottom-6.
            className="pointer-events-none fixed inset-x-0 bottom-[calc(1.5rem+3.5rem+0.75rem+env(safe-area-inset-bottom))] lg:bottom-6 z-[600] flex justify-center px-4"
            role="status"
          >
            <div className="animate-sigma-pop-in flex max-w-[88vw] items-center gap-2 rounded-xl border border-ink-600 bg-ink-800 px-4 py-2.5 text-[12.5px] font-semibold text-white shadow-2xl">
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
