"use client";

// Collections — the ONE shared heart-engagement hook. Every surface that can
// heart a collection (CollectionCard, trending cue card, table row) uses this
// so behavior can't drift: same 1/hour localStorage pre-gate (keyed per
// collection, so hearting a card and its table row share the cooldown), same
// DiamondRewards bus sequence (heart floats up, diamond burst, one diamond to
// the nav counter + one to the creator), same optimistic write + reconcile.
//
// Counts: state is seeded from the VM and reconciles UP when the VM's counts
// rise (e.g. the page lifts a heart from another surface via onChange), so
// two surfaces showing the same collection never disagree downward.

import { useEffect, useRef, useState } from "react";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import type { CollectionVM } from "@/lib/collections/types";

// Platform heart cooldown — same pre-gate as BountyCard / LiveCardReactions.
const HEART_COOLDOWN_MS = 60 * 60 * 1000;

export interface CollectionHeart {
  hearts: number;
  diamonds: number;
  /** Re-keys the "+1" pulse chip. */
  rewardPulse: number;
  /** Cooldown/error toast (1.8s), rendered by the caller near the heart. */
  note: string | null;
  onHeart: () => void;
  heartBtnRef: React.RefObject<HTMLButtonElement | null>;
  diamondChipRef: React.RefObject<HTMLSpanElement | null>;
  creatorRef: React.RefObject<HTMLSpanElement | null>;
}

export function useCollectionHeart(
  c: CollectionVM,
  onChange?: (id: string, hearts: number, diamonds: number) => void
): CollectionHeart {
  const rewards = useDiamondRewards();
  const heartBtnRef = useRef<HTMLButtonElement>(null);
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  const creatorRef = useRef<HTMLSpanElement>(null);
  const [hearts, setHearts] = useState(c.hearts);
  const [diamonds, setDiamonds] = useState(c.diamonds);
  const [rewardPulse, setRewardPulse] = useState(0);
  const [lastHeartAt, setLastHeartAt] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartKey = `sigma:heart:collection:${c.id}`;

  // Hydrate the persisted last-heart time (same pattern as LiveCardReactions).
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t)) setLastHeartAt(t);
    } catch {
      /* localStorage unavailable — in-memory only */
    }
  }, [heartKey]);

  // Reconcile UP from the VM so surfaces sharing a collection stay in sync.
  useEffect(() => {
    setHearts((prev) => (c.hearts > prev ? c.hearts : prev));
    setDiamonds((prev) => (c.diamonds > prev ? c.diamonds : prev));
  }, [c.hearts, c.diamonds]);

  useEffect(
    () => () => {
      if (noteTimer.current) clearTimeout(noteTimer.current);
    },
    []
  );

  function showNote(msg: string) {
    setNote(msg);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 1800);
  }

  async function onHeart() {
    if (c.viewerIsCreator && !c.demo) {
      showNote("Can't heart your own");
      return;
    }
    // Cooldown gate — re-read localStorage at CLICK time, not just the mounted
    // state: the marquee rails render duplicated instances of the same
    // collection (plus its table row), and each copy hydrates lastHeartAt only
    // once at mount. Without this re-read, hearting one instance leaves every
    // other already-mounted copy holding a stale null and happily accepting
    // another heart within the hour.
    let last = lastHeartAt;
    try {
      const raw = window.localStorage.getItem(heartKey);
      const t = raw ? Number(raw) : NaN;
      if (Number.isFinite(t) && (last === null || t > last)) last = t;
    } catch {
      /* localStorage unavailable — in-memory only */
    }
    if (last && Date.now() - last < HEART_COOLDOWN_MS) {
      if (last !== lastHeartAt) setLastHeartAt(last); // sync the stale copy
      showNote("1 heart per hour");
      return;
    }
    const t = Date.now();
    setLastHeartAt(t);
    try {
      window.localStorage.setItem(heartKey, String(t));
    } catch {
      /* ignore persistence failure */
    }
    const nextHearts = hearts + 1;
    const nextDiamonds = diamonds + 1;
    setHearts(nextHearts);
    setDiamonds(nextDiamonds);
    setRewardPulse((n) => n + 1);
    onChange?.(c.id, nextHearts, nextDiamonds);
    const heartRect = heartBtnRef.current?.getBoundingClientRect() ?? null;
    const diamondRect = diamondChipRef.current?.getBoundingClientRect() ?? null;
    const creatorRect = creatorRef.current?.getBoundingClientRect() ?? null;
    if (heartRect) rewards?.rewardFromHeart({ heartRect, diamondRect, creatorRect, amount: 1 });
    if (c.demo) return; // sample rows celebrate locally, no write
    try {
      const res = await fetch(`/api/collections/${c.id}/heart`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHearts((h) => Math.max(0, h - 1));
        setDiamonds((d) => Math.max(0, d - 1));
        if (res.status === 429) {
          showNote("1 heart per hour");
        } else {
          showNote(data.error === "OWN_COLLECTION" ? "Can't heart your own" : "Couldn't heart");
          setLastHeartAt(null);
          try {
            window.localStorage.removeItem(heartKey);
          } catch {
            /* ignore */
          }
        }
      } else if (typeof data.hearts === "number") {
        const total = data.hearts as number;
        setHearts((prev) => (total >= prev ? total : prev));
        setDiamonds((prev) => (total >= prev ? total : prev));
      }
    } catch {
      /* network error — keep the optimistic value, self-heals next load */
    }
  }

  return { hearts, diamonds, rewardPulse, note, onHeart, heartBtnRef, diamondChipRef, creatorRef };
}
