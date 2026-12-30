"use client";

// ─────────────────────────────────────────────────────────────────────
//  DIAMOND REWARDS — client-side "fly a diamond to the PTS counter" bus
// ─────────────────────────────────────────────────────────────────────
//
// The problem this solves
// -----------------------
// Earning a diamond on a Quick-Trade Q card (heart tap in
// TerminalTokenRow) needs to bump the green "PTS" counter that lives in
// a COMPLETELY different component tree (AccountSwitcherFooter, inside
// the LeftSidebar). The footer's `points` is a server-computed prop with
// no client store behind it, so there's no shared state to increment.
//
// This provider is that shared state. It is mounted once high in the app
// shell so BOTH the cards and the footer sit inside it. It exposes:
//
//   • `bonus`            — a client-side delta the footer ADDS on top of
//                          its server `points`, so the counter reflects
//                          diamonds earned this session.
//   • `registerCounter`  — the footer registers its counter element so we
//                          know the on-screen target to fly diamonds to.
//   • `rewardFromHeart`  — the card calls this on a heart/star tap. The
//                          burst AND both flyers ORIGINATE at the POINT OF
//                          ACTION (the ♥/★ that was tapped); one flyer lands
//                          on the card's own ◆ counter and one on the footer
//                          counter, then bumps `bonus` + pops a "+N".
//
// The flying-diamond visual reuses the EXACT diamond design (DiamondGlyph)
// and the same double-rAF CSS-transition fly-to technique already used by
// EngagementCounters / the bonding-curve reward, plus the shared
// `sigma-bond-reward` keyframe for the "+N" pop. No framer-motion.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Heart, Star } from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { visualRect } from "@/features/perps/visualRect";
import { GONE_MS, HeartBurst, LANDS_MS, type HeartBurstAt } from "./phone/HeartBurst";

export interface Pt {
  x: number;
  y: number;
}

interface FlyingDiamond {
  id: string;
  from: Pt;
  to: Pt;
  size: number;
  delay: number;
  duration: number;
}

interface CounterPop {
  id: string;
  x: number;
  y: number;
  amount: number;
}

/** A heart (or star) that floats up + fades from the trigger on a like/star. */
interface HeartFloat {
  id: string;
  x: number;
  y: number;
  glyph: "heart" | "star" | "rocket";
}

/** A celebratory "burst" diamond that fans out from the heart on tap —
 *  driven by the SAME `sigma-celebrate-diamond` keyframe the bonding-curve
 *  graduation/milestone burst uses, so it reads big, slow, and prominent.
 *
 *  ⚠️ EXPORTED because this — `buildRewardBurst` + `RewardBurstParticle` — is
 *  THE app's regular green-diamond burst, and a second surface (the live
 *  room's Fast Buy bolt) now plays the identical field rather than growing a
 *  near-copy of it. What is shared is exactly the geometry and the glyph; the
 *  rest of this provider (the ❤️/★ float, the two flying diamonds, the `bonus`
 *  credit, the document.body portal) is deliberately NOT, because the room is
 *  a uniformly scaled 520/550/910 composition that must clip its own effects
 *  and cannot claim a balance it does not persist. */
export interface BurstDiamond {
  id: string;
  x: number;
  y: number;
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  size: number;
  delay: number;
  duration: number;
}

interface DiamondRewardsValue {
  /** Client-side diamonds earned this session — the footer adds this to
   *  its server `points` so the PTS counter reflects live taps. */
  bonus: number;
  /** Footer calls this with its counter element so we can fly to it.
   *  Returns an unregister function (call on unmount). The app mounts the
   *  footer TWICE — desktop LeftSidebar + mobile MobileNavDrawer — so the
   *  bus tracks ALL registered counters and flies to whichever is visible
   *  at fire time (see pickVisibleCounter). */
  registerCounter: (el: HTMLElement | null) => () => void;
  /** Heart tap → the app-wide standard reward animation (see HeartReward). */
  rewardFromHeart: (reward: HeartReward) => void;
  /** Takes back `amount` of `bonus` when the server refused the write the
   *  reward stood for (the DEX rocket's rollback) — the footer must not
   *  claim a diamond that was never recorded. The animation already ran. */
  revokeBonus: (amount: number) => void;
}

/** The standard heart-reward animation, consistent across every surface
 *  (Q-card, callout popup, header, …). EVERYTHING originates at the POINT
 *  OF ACTION — the ♥/★ the user actually tapped:
 *   • a heart (or star) icon floats up from that glyph,
 *   • the diamond explosion erupts from BEHIND that same glyph,
 *   • one diamond flies from it to the card's OWN ◆ counter,
 *   • one diamond flies from it to the user's footer PTS counter. */
export interface HeartReward {
  /** The ♥/★ button that was tapped — the POINT OF ACTION. The floating
   *  glyph, the burst and BOTH flying diamonds all originate here. */
  heartRect: DOMRect;
  /** The card's own ◆ counter — DESTINATION of the first flying diamond
   *  (the token/post's diamond total). Omit only on surfaces that have no
   *  card-level ◆ counter; that flight is then skipped (the footer flight
   *  still runs) rather than looping back onto the heart. */
  diamondRect?: DOMRect | null;
  /** The token/call creator's avatar/handle — a FLIGHT TARGET again
   *  (founder 2026-08-17: "one diamond trickling down to the counter, one
   *  going to the creator", drawer-wide). The earlier round that stood this
   *  leg down is superseded; every caller's plumbing survived untouched, so
   *  restoring the flight here lights it up everywhere at once. Null/absent
   *  → the leg is skipped, exactly as before. */
  creatorRect?: DOMRect | null;
  /** Diamonds sent to each destination (default 1). */
  amount?: number;
  /** Which cue floats up from the trigger — a heart (default) or a star.
   *  Lets a "star" action (e.g. watchlist) flutter a star instead of a heart
   *  while still firing the identical diamond reward. */
  glyph?: "heart" | "star" | "rocket" | "none";
  /* "none": a PURCHASE reward (bolt buys, diamond buys, vault wins) — the
     explosion and both diamond flights run, but no ♥/★ floats up: a heart
     over a buy would claim an action the user did not take. */
  /** The reward this animation stands for is NOT recorded anywhere: the
   *  explosion and the flights run, and nothing is claimed. No "+N" pops at
   *  a counter and `bonus` is left alone, so the footer's total stays the
   *  recorded one. Absent → credited, as for every caller before it. (A
   *  perps fill nothing was written for: features/perps/FillDiamondFx.tsx.) */
  uncredited?: boolean;
  /** This reward stands for a write to a ledger the server KEEPS (a tester's
   *  perps fill), and this is what that write reported. `added` (times the
   *  total's multiplier) is what pops as "+N" at the footer counter, in
   *  place of `amount`, which still says how many diamonds FLY: a credit of
   *  800 is one diamond in the air, not eight hundred. Nothing of it goes
   *  into `bonus`: when the diamond lands the ledger's balance is handed to
   *  KEPT DIAMONDS below, which adds to the footer's total exactly what the
   *  server's own total does not hold yet. */
  kept?: KeptCredit;
  /** A HEART ON A PHONE: a couple of small diamonds in the place of all of the
   *  above (phone/HeartBurst has the founder's words). None flies to the author
   *  or to the reader's own total, which is not on screen there: a credited one
   *  is added to it at once. `onLand` is called when the diamond is at the
   *  post's ◆ (at once, where there is none or the phone asks for less
   *  movement), for the count to go up then. */
  small?: { onLand?: () => void };
}

// ── KEPT DIAMONDS ─────────────────────────────────────────────────────
// Some diamonds are rows the server keeps in a ledger (a tester's perps
// fills: "PerpsFillLedger"), and the write that credits them answers with
// the ledger's whole balance. The footer's server `points` is a cached
// total that may not hold the newest of those rows yet, and its other terms
// move by themselves (a meme trade re-priced, an un-like, a subscription
// lapsing), so nothing can be read off how the total moved.
//
// So nothing is inferred. The app shell hands this provider two figures from
// the SAME computation as `points` (src/lib/points.ts
// computePointsWithPerps): `keptIncluded`, the ledger's whole diamonds that
// are in `points`, and `keptMultiplier`, the multiplier `points` was given.
// A write hands in the ledger's balance in whole diamonds. What the footer
// adds on top of `points` is what the total lacks, at the total's own
// multiplier, never below zero:
//
//     extra = max(0, balance − keptIncluded) × keptMultiplier
//
// When a newer `points` arrives with the rows in it, `keptIncluded` arrives
// with it and the difference closes by itself; when the multiplier changes,
// it changes on both together. `bonus` is not touched by any of it: every
// other caller behaves as it did. A surface that mounts this provider
// without `keptIncluded` adds nothing.

/** What a reward that stands for a kept write carries, both in the ledger's
 *  own whole diamonds (before any multiplier): what this write added, and
 *  the ledger's balance after it. */
export interface KeptCredit {
  added: number;
  balance: number;
}

interface KeptDiamondsValue {
  /** What the footer adds to its server `points`. */
  extra: number;
  /** A write's report of the ledger's balance (whole diamonds, before any
   *  multiplier), when there is no reward to carry it (a credit found when
   *  the page opened, an animation that could not be drawn). */
  balanceSeen: (balance: number) => void;
}

const DiamondRewardsCtx = createContext<DiamondRewardsValue | null>(null);
const KeptDiamondsCtx = createContext<KeptDiamondsValue | null>(null);

/** KEPT DIAMONDS (above), or null outside the provider. */
export function useKeptDiamonds(): KeptDiamondsValue | null {
  return useContext(KeptDiamondsCtx);
}

const wholeAmount = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Returns the rewards bus, or null when rendered outside the provider
 *  (e.g. a card on a surface that doesn't mount it). Callers must handle
 *  null by no-op'ing so they never crash. */
export function useDiamondRewards(): DiamondRewardsValue | null {
  return useContext(DiamondRewardsCtx);
}

/** The phone's own setting for less movement. */
const wantsStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const center = (r: { left: number; top: number; width: number; height: number }): Pt => ({
  x: r.left + r.width / 2,
  y: r.top + r.height / 2,
});

// Directed-flight timing. Tuned to feel SLOW + deliberate (matching the
// graduation reward's leisurely arc) rather than a quick blip: a long
// travel, a big glyph, and only a gentle shrink so the diamond stays
// readable the whole way to the counter.
const FLY_DURATION = 1500;
const FLY_STAGGER = 150;
const FLY_SIZE = 30;
// Heart float-up (the "like" cue that rises off the Heart pill).
const HEART_FLOAT_MS = 1100;
const HEART_FLOAT_RISE = 58;

/** Build the celebratory burst that fans up + out from the heart on tap.
 *  Mirrors the bonding-curve `MilestoneBurst` numbers (big sizes, long
 *  durations, upward rise, slight scatter + spin) so it reads as the same
 *  satisfying reward moment.
 *
 *  `count` defaults to 8 — the number every heart tap in the app has always
 *  thrown — so every existing caller is unchanged. It is a parameter only so
 *  the live room's Fast Buy can make the SAME field a little denser for a
 *  bigger spend, the way `intensity` already scales the Super Chat field.
 *  Nothing else about a particle changes with it. */
export function buildRewardBurst(
  from: Pt,
  nextId: () => string,
  count = 8
): BurstDiamond[] {
  const n = Math.max(1, Math.round(count));
  const out: BurstDiamond[] = [];
  for (let i = 0; i < n; i++) {
    const spreadX = n > 1 ? (i / (n - 1) - 0.5) * 2 : 0; // -1 → 1
    out.push({
      id: nextId(),
      x: from.x,
      y: from.y,
      tx: Math.round(spreadX * 84 + (Math.random() - 0.5) * 28),
      ty: -Math.round(26 + Math.random() * 70), // upward
      rot: Math.round((Math.random() - 0.5) * 240),
      scale: 0.85 + Math.random() * 0.8,
      size: 18 + Math.round(Math.random() * 14), // 18–32px
      delay: Math.round(Math.random() * 180),
      duration: 1800 + Math.round(Math.random() * 700), // 1.8–2.5s
    });
  }
  return out;
}

/** ONE burst diamond, rendered. The `sigma-celebrate-diamond` keyframe reads
 *  --tx/--ty/--rot/--scale off this span, so the four vars, the class, the
 *  green, the glow and the `DiamondGlyph` all live here and nowhere else —
 *  a second surface playing "the regular diamond burst" renders THESE, not a
 *  look-alike.
 *
 *  `left`/`top` are passed in rather than read off the particle so the same
 *  component serves both mounting styles: this provider's viewport-fixed
 *  portal passes the measured px, and the live room passes a PERCENTAGE of
 *  its own scaled frame (see BurstOrigin in SuperChatCelebration). The travel
 *  vectors stay authored px either way — inside the room they are scaled by
 *  the frame's own transform, which is exactly what keeps the burst in
 *  proportion to the room at every dock/modal/fullscreen size. */
export function RewardBurstParticle({
  b,
  left,
  top,
  zIndex = 0,
}: {
  b: BurstDiamond;
  left: number | string;
  top: number | string;
  zIndex?: number;
}) {
  return (
    <span
      className="sigma-celebrate-diamond absolute text-green-300"
      aria-hidden
      style={{
        left,
        top,
        zIndex,
        ["--tx" as string]: `${b.tx}px`,
        ["--ty" as string]: `${b.ty}px`,
        ["--rot" as string]: `${b.rot}deg`,
        ["--scale" as string]: `${b.scale}`,
        animationDelay: `${b.delay}ms`,
        animationDuration: `${b.duration}ms`,
        filter: "drop-shadow(0 0 8px rgba(74, 222, 128, 0.85))",
      }}
    >
      <DiamondGlyph size={b.size} glow={false} />
    </span>
  );
}

export function DiamondRewardsProvider({
  children,
  keptIncluded,
  keptMultiplier,
}: {
  children: React.ReactNode;
  /** The kept ledger's whole diamonds that are in the footer's server
   *  `points`, and the multiplier `points` was given (KEPT DIAMONDS above).
   *  Omitted on surfaces with no such total. */
  keptIncluded?: number;
  keptMultiplier?: number;
}) {
  const [bonus, setBonus] = useState(0);
  // The kept ledger's balance in whole diamonds, as the latest write
  // reported it (KEPT DIAMONDS above). Null until one has.
  const [kept, setKept] = useState<number | null>(null);
  const balanceSeen = useCallback((balance: number) => {
    if (!wholeAmount(balance)) return;
    // The ledger only grows: a smaller balance is an older answer that came
    // back late.
    setKept((cur) => (cur === null || balance > cur ? balance : cur));
  }, []);
  // The multiplier the server's total was given: a whole number of at least
  // one, or one. Read through a ref by the reward below, so its identity
  // does not change with it.
  const multiplier = typeof keptMultiplier === "number" && Number.isSafeInteger(keptMultiplier) && keptMultiplier >= 1 ? keptMultiplier : 1;
  const multiplierNow = useRef(multiplier);
  useEffect(() => {
    multiplierNow.current = multiplier;
  }, [multiplier]);
  const [flying, setFlying] = useState<FlyingDiamond[]>([]);
  const [burst, setBurst] = useState<BurstDiamond[]>([]);
  const [pops, setPops] = useState<CounterPop[]>([]);
  const [hearts, setHearts] = useState<HeartFloat[]>([]);
  const [small, setSmall] = useState<HeartBurstAt[]>([]);
  // ALL registered PTS counters (desktop + mobile footers can both be
  // mounted). We fly to whichever is actually on screen — see
  // pickVisibleCounter — rather than blindly trusting the last registrant,
  // which could be a hidden (0×0 / off-screen) footer.
  const countersRef = useRef<Set<HTMLElement>>(new Set());
  const [mounted, setMounted] = useState(false);
  const seq = useRef(0);
  const nextId = useCallback(() => {
    seq.current += 1;
    return `x${seq.current}`;
  }, []);

  // Portals need document.body — only available after mount.
  useEffect(() => setMounted(true), []);

  const registerCounter = useCallback((el: HTMLElement | null) => {
    if (!el) return () => {};
    countersRef.current.add(el);
    return () => {
      countersRef.current.delete(el);
    };
  }, []);

  // Pick the currently-visible PTS counter to fly diamonds to. The footer
  // is mounted twice (desktop LeftSidebar `hidden lg:flex` + mobile
  // MobileNavDrawer); the one hidden for the active breakpoint measures as
  // a 0×0 / off-screen rect, so we skip it and choose the one actually on
  // screen. This is what stops diamonds from flying to the top-left corner
  // (0,0) when the hidden footer would otherwise be the target.
  //
  // THE COUNTER'S BOX IS READ WITH visualRect(), here and where the flight
  // is aimed: on the Perps page the rank bar sits in the rail's zoomed stack
  // (LeftSidebar `data-perps-stack`, drawn at the page's factor on a window
  // under the design size), and Safari reports the box of an element inside
  // a zoomed block in that block's units, not the screen's. This layer is
  // drawn in the window's own pixels (it hangs off the body), so there the
  // diamond was aimed past the bar and the "+N" popped beside it, further
  // out the smaller the page was drawn; and far enough out the bar read as
  // off the screen, and no diamond flew at all. visualRect() is the box on
  // screen in every browser, and plain getBoundingClientRect() wherever
  // nothing is zoomed.
  const pickVisibleCounter = useCallback((): HTMLElement | null => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let best: HTMLElement | null = null;
    countersRef.current.forEach((el) => {
      const r = visualRect(el);
      const onScreen =
        r.width > 0 &&
        r.height > 0 &&
        r.right > 0 &&
        r.bottom > 0 &&
        r.left < vw &&
        r.top < vh;
      if (onScreen) best = el;
    });
    return best;
  }, []);

  // Spawn `amount` diamonds flying from → to, auto-cleaning each after it
  // lands. `baseDelay` lets the card flight and the footer flight overlap
  // without colliding.
  const spawn = useCallback(
    (from: Pt, to: Pt, amount: number, baseDelay: number) => {
      const items: FlyingDiamond[] = [];
      for (let i = 0; i < amount; i++) {
        seq.current += 1;
        items.push({
          id: `d${seq.current}`,
          from,
          // Tiny scatter on arrival so multiple diamonds don't stack
          // pixel-perfect on top of each other.
          to: {
            x: to.x + (Math.random() * 10 - 5),
            y: to.y + (Math.random() * 10 - 5),
          },
          size: FLY_SIZE,
          delay: baseDelay + i * FLY_STAGGER,
          duration: FLY_DURATION,
        });
      }
      setFlying((f) => [...f, ...items]);
      const ttl = baseDelay + amount * FLY_STAGGER + FLY_DURATION + 120;
      const ids = new Set(items.map((it) => it.id));
      window.setTimeout(
        () => setFlying((f) => f.filter((x) => !ids.has(x.id))),
        ttl
      );
    },
    []
  );

  const rewardFromHeart = useCallback(
    (reward: HeartReward) => {
      const amount = reward.amount ?? 1;
      if (reward.small) {
        const { onLand } = reward.small;
        if (reward.uncredited !== true) setBonus((b) => b + amount);
        if (wantsStill()) {
          onLand?.();
          return;
        }
        const id = nextId();
        const to = reward.diamondRect ? center(reward.diamondRect) : null;
        setSmall((all) => [...all, { id, from: center(reward.heartRect), to }]);
        window.setTimeout(() => setSmall((all) => all.filter((b) => b.id !== id)), GONE_MS);
        if (!onLand) return;
        if (to) window.setTimeout(onLand, LANDS_MS);
        else onLand();
        return;
      }
      // Whether a figure may be shown for it (see HeartReward.uncredited).
      const credited = reward.uncredited !== true;
      // What a kept write reported for it, when it stands for one (see
      // HeartReward.kept): whole figures, or it is not used.
      const keptCredit =
        credited && reward.kept && wholeAmount(reward.kept.added) && wholeAmount(reward.kept.balance) ? reward.kept : null;
      // The "+N" at the footer counter: for a kept write, what it added at
      // the total's own multiplier (what the total rises by).
      const footerFigure = keptCredit ? keptCredit.added * multiplierNow.current : amount;
      // THE POINT OF ACTION. The floating glyph, the burst and BOTH flying
      // diamonds all originate at the ♥/★ the user actually tapped — nothing
      // spawns at the ◆ pill any more, which is now a DESTINATION.
      const heartFrom = center(reward.heartRect);

      // (0) A heart (or star) icon floats up + fades from the trigger —
      //     unless this is a purchase ("none"), where only diamonds fly.
      if (reward.glyph !== "none") {
        seq.current += 1;
        const heartId = `h${seq.current}`;
        setHearts((h) => [
          ...h,
          {
            id: heartId,
            x: heartFrom.x,
            y: heartFrom.y,
            // Narrowed by the guard above — "none" never reaches this array.
            glyph: (reward.glyph ?? "heart") as "heart" | "star" | "rocket",
          },
        ]);
        window.setTimeout(
          () => setHearts((h) => h.filter((x) => x.id !== heartId)),
          HEART_FLOAT_MS + 120
        );
      }

      // (1) Diamond explosion fanning up + out from BEHIND the tapped glyph.
      //     (Paint order in the portal puts the burst under the ♥/★.)
      const burstItems = buildRewardBurst(heartFrom, nextId);
      setBurst((b) => [...b, ...burstItems]);
      const burstIds = new Set(burstItems.map((it) => it.id));
      const burstTtl =
        Math.max(...burstItems.map((it) => it.delay + it.duration)) + 120;
      window.setTimeout(
        () => setBurst((b) => b.filter((x) => !burstIds.has(x.id))),
        burstTtl
      );

      // (2) One diamond flies from the tapped glyph to THIS CARD'S OWN ◆
      //     counter (the token/post's diamond total), and a "+N" label pops
      //     there as it lands — the FIRST of the two reward labels (the retail
      //     user's pops at the PTS counter in step 3). Skipped, rather than
      //     aimed back at the heart, when the surface has no ◆ counter.
      if (reward.diamondRect) {
        const diamondTo = center(reward.diamondRect);
        spawn(heartFrom, diamondTo, amount, 0);
        const arriveDiamond = amount * FLY_STAGGER + FLY_DURATION;
        if (credited) window.setTimeout(() => {
          seq.current += 1;
          const popId = `pc${seq.current}`;
          setPops((p) => [
            ...p,
            { id: popId, x: diamondTo.x, y: diamondTo.y - 4, amount },
          ]);
          window.setTimeout(
            () => setPops((p) => p.filter((x) => x.id !== popId)),
            2400
          );
        }, arriveDiamond);
      }

      // (2b) THE CREATOR'S DIAMOND (restored 2026-08-17). One diamond flies
      //      from the point of action to the creator's avatar/handle when the
      //      surface handed us one. No balance credit here — the creator's
      //      real credit is server-side; this flight is the visible receipt.
      if (reward.creatorRect) {
        spawn(heartFrom, center(reward.creatorRect), amount, 120);
      }

      // (3) One diamond flies from the tapped glyph down to the user's
      //     bottom-left footer PTS counter, then credits the running balance
      //     + pops a "+N" once it lands.
      const counterEl = pickVisibleCounter();
      if (counterEl) {
        const cRect = visualRect(counterEl);
        const to = center(cRect);
        spawn(heartFrom, to, amount, 60);
        const arrive = 60 + amount * FLY_STAGGER + FLY_DURATION;
        if (credited) window.setTimeout(() => {
          if (keptCredit) balanceSeen(keptCredit.balance);
          else setBonus((b) => b + amount);
          // A kept write that added nothing to the total pops nothing.
          if (footerFigure <= 0) return;
          seq.current += 1;
          const popId = `p${seq.current}`;
          setPops((p) => [
            ...p,
            { id: popId, x: to.x, y: cRect.top - 4, amount: footerFigure },
          ]);
          window.setTimeout(
            () => setPops((p) => p.filter((x) => x.id !== popId)),
            2400
          );
        }, arrive);
      } else if (credited) {
        // No registered counter (e.g. the footer isn't mounted on this
        // surface) — still credit the balance so the tap isn't lost.
        window.setTimeout(() => {
          if (keptCredit) balanceSeen(keptCredit.balance);
          else setBonus((b) => b + amount);
        }, 300);
      }
    },
    [spawn, nextId, pickVisibleCounter, balanceSeen]
  );

  // Memoized context value. This provider also owns the FX arrays (hearts /
  // flying diamonds / bursts), so a single heart tap runs ~10 state updates
  // as the animation advances. With a fresh object literal here, EVERY
  // consumer — every cue card, board row and engagement strip mounted
  // anywhere in the tree — re-rendered on each of those ticks. Only `bonus`
  // actually changes; the two callbacks are already useCallback-stable.
  const revokeBonus = useCallback((amount: number) => {
    setBonus((b) => b - amount);
  }, []);

  const ctxValue = useMemo(
    () => ({ bonus, registerCounter, rewardFromHeart, revokeBonus }),
    [bonus, registerCounter, rewardFromHeart, revokeBonus]
  );

  // KEPT DIAMONDS: what the ledger holds beyond what the server's total
  // already counts of it, at that total's multiplier. Worked out here, in
  // render, from the three figures: nothing is remembered that could go
  // stale.
  const keptExtra =
    kept !== null && typeof keptIncluded === "number" && Number.isFinite(keptIncluded) ? Math.max(0, kept - keptIncluded) * multiplier : 0;
  const keptValue = useMemo(() => ({ extra: keptExtra, balanceSeen }), [keptExtra, balanceSeen]);

  return (
    <DiamondRewardsCtx.Provider value={ctxValue}>
      <KeptDiamondsCtx.Provider value={keptValue}>{children}</KeptDiamondsCtx.Provider>
      {mounted &&
        createPortal(
          <div className="pointer-events-none fixed inset-0 z-[300] overflow-hidden">
            {/* PAINT ORDER IS LOAD-BEARING. The founder asked for the
                explosion to come from BEHIND the heart, so the burst is
                rendered FIRST (and pinned to z-index 0) while the floating
                ♥/★ renders LAST (z-index 2) and sits on top of it. Flyers
                ride between the two. Everything stays inside this z-[300]
                portal — do not raise it above modals. */}
            {burst.map((b) => (
              <RewardBurstParticle key={b.id} b={b} left={b.x} top={b.y} />
            ))}
            {flying.map((d) => (
              <FlyingDiamondFx key={d.id} d={d} />
            ))}
            {hearts.map((h) => (
              <HeartFloatFx key={h.id} h={h} />
            ))}
            {small.map((b) => (
              <HeartBurst key={b.id} burst={b} />
            ))}
            {pops.map((p) => (
              <div
                key={p.id}
                className="absolute -translate-x-1/2"
                style={{ left: p.x, top: p.y }}
              >
                <span
                  className="sigma-bond-reward inline-block text-[13px] font-extrabold tabular-nums text-green-300"
                  style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.6)" }}
                >
                  +{p.amount.toLocaleString("en-US")}
                </span>
              </div>
            ))}
          </div>,
          document.body
        )}
    </DiamondRewardsCtx.Provider>
  );
}

// One flying diamond. Starts pinned at `from` (viewport-fixed), then on
// the next frame transitions its transform toward `to` while shrinking +
// fading — the same double-rAF "go" toggle used elsewhere so the browser
// captures the start state before the transition kicks in.
function FlyingDiamondFx({ d }: { d: FlyingDiamond }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let r1 = 0;
    let r2 = 0;
    r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  const dx = d.to.x - d.from.x;
  const dy = d.to.y - d.from.y;
  return (
    <span
      className="absolute text-green-300"
      style={{
        left: d.from.x,
        top: d.from.y,
        zIndex: 1,
        transform: go
          ? `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.85) rotate(220deg)`
          : "translate(-50%, -50%) scale(1) rotate(0deg)",
        opacity: go ? 0.35 : 1,
        transition: `transform ${d.duration}ms cubic-bezier(0.45, 0, 0.2, 1) ${d.delay}ms, opacity ${d.duration}ms ease-in ${d.delay}ms`,
        filter:
          "drop-shadow(0 0 10px rgba(74, 222, 128, 0.95)) drop-shadow(0 0 18px rgba(74, 222, 128, 0.5))",
        willChange: "transform, opacity",
      }}
    >
      <DiamondGlyph size={d.size} glow />
    </span>
  );
}

// A heart that rises off the Heart pill and fades — the "like" cue that
// precedes the diamond explosion. Same double-rAF "go" toggle as the
// flying diamonds so the start frame is captured before it animates.
function HeartFloatFx({ h }: { h: HeartFloat }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let r1 = 0;
    let r2 = 0;
    r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setGo(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  const isStar = h.glyph === "star";
  return (
    <span
      className={"absolute " + (isStar ? "text-yellow-300" : "text-rose-400")}
      style={{
        left: h.x,
        top: h.y,
        // Above the burst — the explosion must read as coming from BEHIND
        // the glyph the user tapped.
        zIndex: 2,
        transform: go
          ? `translate(-50%, calc(-50% - ${HEART_FLOAT_RISE}px)) scale(1.25)`
          : "translate(-50%, -50%) scale(0.7)",
        opacity: go ? 0 : 1,
        transition: `transform ${HEART_FLOAT_MS}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${HEART_FLOAT_MS}ms ease-in`,
        filter: isStar
          ? "drop-shadow(0 0 8px rgba(250, 204, 21, 0.85))"
          : "drop-shadow(0 0 8px rgba(251, 113, 133, 0.85))",
        willChange: "transform, opacity",
      }}
    >
      {isStar ? (
        <Star size={22} fill="currentColor" />
      ) : h.glyph === "rocket" ? (
        // The DEX rows' rocket (founder 2026-10-24) — the native emoji, the
        // same float.
        <span className="text-[22px] leading-none">🚀</span>
      ) : (
        <Heart size={22} fill="currentColor" />
      )}
    </span>
  );
}
