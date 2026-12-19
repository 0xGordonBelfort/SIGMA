"use client";

// MarketEngagementRow — the six-slot social engagement strip
// shown under Bet Yes/No on every cue card AND inside the
// ExpandedMarketModal.
//
// SLOT ORDER (founder 2026-10-06, superseding the 2026-08-03 lock):
// heart · COMMENT · repost · callout · ◆ diamonds · ⋮ — the comment moved
// up one, from third to second. Bookmark is NOT a slot — it lives inside
// the ⋮ menu.
//
//   • Heart      — toggle, fills rose when active. Short click = ❤️,
//                  press-and-HOLD opens the shared emoji picker
//                  (useLongPressReaction + <EmojiReactionPopover>, the
//                  same pair the timeline post heart uses). A fresh
//                  heart FIRES THE DIAMOND REWARD via the shared bus;
//                  an emoji swap or an un-heart fires nothing, because
//                  the server keeps one row per (user, subject) and the
//                  derived points engine would never pay a second time.
//   • Reply      — opens / scrolls to the chat panel; records a
//                  REPLY engagement event
//   • Repost     — toggle, switches to emerald when active.
//                  Dropdown opens "Repost" / "Quote post" / "React"
//                  — quote hands off to MarketQuoteComposer, react
//                  opens the Clip Studio over the market.
//   • Bookmark   — toggle, fills amber when active. Lives INSIDE the
//                  ⋮ menu, not in the row.
//   • Share      — fires navigator.share (or clipboard fallback)
//                  + records a SHARE engagement event
//
// Wire-up:
//   • POSTs to /api/prediction-markets/[slug]/engagement with
//     `{ kind, caption? }`. Server-side schema + counter bumps
//     live in the previous sub-commit.
//   • Optimistic UI — count + active state update instantly on
//     click, revert on POST failure. Then the server's authoritative
//     `counts` from the response overrides.
//   • Realtime — subscribes to `prediction-market:${slug}` for
//     `engagement:updated` events broadcast by OTHER users, so
//     counts move live across viewers.
//   • Points — each engagement row earns the user diamonds via
//     the existing computePointsForUser() aggregator (no separate
//     write; row-count × constant pattern).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Bookmark,
  Heart,
  Link as LinkIcon,
  Megaphone,
  MessageCircle,
  MoreVertical,
  PictureInPicture2,
  Quote,
  Repeat2,
  Send,
} from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { seedDiamonds } from "@/components/launchpad/EngagementCounters";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { useLongPressReaction } from "@/components/post/ReactionButton";
import { EmojiReactionPopover } from "@/components/post/EmojiReactionPopover";
import type { ReactionEmoji } from "@/components/post/ReactionButton";
import { createPortal } from "react-dom";
import { subscribeMarketChannel } from "@/lib/prediction-markets/marketChannelBus";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import {
  claimHeartReward,
  heartRewardKey,
  spaceHeartKey,
  SPACE_HEART_EVENT,
} from "@/lib/heartCooldown";
import { CARD_STAR_EVENT } from "@/lib/launchpad/cardStarEvent";
import { formatCalloutCooldown } from "@/lib/launchpad/callouts";
import { useCalloutCooldownRemaining } from "@/lib/launchpad/useCalloutCooldown";
import { postCallout } from "@/lib/launchpad/postCallout";
import type { MarketOrTokenSubject } from "@/lib/launchpad/launchToPredictionShape";
import { MarketQuoteComposer } from "./MarketQuoteComposer";
import { tokenHref } from "@/components/cuecards/CreatorTokenCueCard";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import { reactionSourceFromMarket } from "@/lib/reaction-sources";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { useShareDM } from "@/components/launchpad/useShareDM";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { isFixtureMint } from "@/lib/launchpad/fixtureMint";

interface EngagementCounts {
  heartCount: number;
  replyCount: number;
  repostCount: number;
  bookmarkCount: number;
  shareCount: number;
}

type EngagementKind =
  | "HEART"
  | "REPLY"
  | "REPOST"
  | "QUOTE"
  | "BOOKMARK"
  | "SHARE";

const TOGGLE_KINDS: ReadonlySet<EngagementKind> = new Set([
  "HEART",
  "REPOST",
  "BOOKMARK",
] as const);

/**
 * Subjects that ride this row through an ADAPTER and have NO PredictionMarket
 * row behind them, so `POST /api/prediction-markets/<slug>/engagement` would
 * 404 and revert every ♥ / repost / bookmark the user makes.
 *
 *   • `t-…` — creator tokens (launchToPredictionShape). Pre-existing.
 *   • `sp-…` — live spaces (spaceToEngagementSubject, LiveSpacesGrid).
 *     Added 2026-08-04 when the Discover space slot moved its metrics off
 *     the art and onto this row.
 *   • `demo-market-…` (matched on the ID, not the slug) — the DEMO_MODE
 *     prediction cohort (demoPredictions.ts). These carry ordinary market
 *     slugs (`btc-150k-before-2026`, …) with no PredictionMarket row behind
 *     them, so the write 404s MARKET_NOT_FOUND and the counter flickered
 *     0→1→0 on every tap. Added 2026-08-10.
 *
 * For these the optimistic local state is KEPT instead of being rolled back —
 * the same behaviour the grid cue cards get from useCardEngagement. The reward
 * economy (the diamond flight, the PTS credit, the 60-minute cooldown) is real
 * either way; it is the COUNTERS that are local until the corresponding
 * endpoint lands. Any new adapter that fabricates a subject must add its prefix
 * here rather than shipping a row whose writes silently 404.
 */
function isLocalOnlySubject(
  slug: string | undefined | null,
  id?: string | undefined | null
): boolean {
  return (
    (!!slug && (slug.startsWith("t-") || slug.startsWith("sp-"))) ||
    (!!id && id.startsWith("demo-market-"))
  );
}

/** True when this subject is a LIVE SPACE (spaceToEngagementSubject). Its
 *  `id` is then the room id, which is what the space heart window, the space
 *  share URL and the room opener are all keyed on. */
function isSpaceSubject(slug: string | undefined | null): boolean {
  return !!slug && slug.startsWith("sp-");
}

/** True for subjects that exist only in the demo layer — the DEMO_MODE
 *  prediction cohort, a synthesized demo space, a fixture token. A DM is a
 *  real message to a real person, so "Send via DM" is never offered on one:
 *  the recipient would get a link to something that does not exist for them.
 *  (Share / Copy link only touch the viewer's own clipboard or share sheet.) */
function isDemoSubject(market: { id?: string | null; slug?: string | null }): boolean {
  const id = market.id ?? "";
  if (id.startsWith("demo-market-")) return true;
  if (isSpaceSubject(market.slug)) return isDemoRoomId(id);
  if (market.slug?.startsWith("t-")) return isFixtureMint(id);
  return false;
}

/**
 * PortalDropdown — the row's two ⋮/repost menus, lifted OUT of the feed's
 * scroll container.
 *
 * WHY (measured 2026-08-03, /preview?view=foryou at 1680×1000). Both menus
 * used to render inline as `absolute z-50 bottom-full right-0`. The For You
 * and Profile timelines scroll inside `[data-testid="feed-scroll-region"]`
 * (position:relative, overflow-y:auto, z-index:auto), whose clip box starts
 * BELOW the trending carousel. With the row near the top of the scroller the
 * upward-opening menu measured 154px tall with 147px of it above the clip box:
 * `document.elementFromPoint` over the menu's own rect returned the CAROUSEL's
 * art span, not the menu. That is overflow clipping, NOT z-order — the
 * carousel's z-index is `auto` and the menu's was 50, so raising the number
 * could never have helped; the pixels simply were not painted.
 *
 * The house escape hatch is the one ItemActionsMenu already uses for exactly
 * this reason: portal to document.body and position:fixed, at the menu tier
 * z-[210] — above page chrome, still UNDER the reward flyer (z-[300]) and the
 * modals (z-[320]). Anchor tracking follows the neighbouring
 * EmojiReactionPopover (recompute on resize + capture-phase scroll) so the
 * menu stays glued to its trigger while the feed scrolls instead of closing.
 *
 * Dismissal stays with the caller's existing pointerdown/Escape effect — the
 * portal node is passed back through `menuRef` so that effect can tell
 * "inside the menu" from "outside".
 */
function PortalDropdown({
  anchorRef,
  menuRef,
  ariaLabel,
  widthClass,
  children,
}: {
  /** The trigger wrapper the menu hangs off. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Filled with the portaled menu node (outside-tap discrimination). */
  menuRef: React.RefObject<HTMLDivElement | null>;
  ariaLabel: string;
  widthClass: string;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const recompute = useCallback(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Same geometry the inline `bottom-full right-0 mb-1.5` produced:
    // above the trigger, right edges aligned. Flip below when there is no
    // room above, then clamp inside the viewport.
    let top = a.top - m.height - 6;
    if (top < 8) {
      const below = a.bottom + 6;
      top =
        below + m.height <= vh - 8
          ? below
          : Math.max(8, vh - m.height - 8);
    }
    const left = Math.max(8, Math.min(a.right - m.width, vw - m.width - 8));
    setPos((p) => (p && p.top === top && p.left === left ? p : { top, left }));
  }, [anchorRef, menuRef]);

  useLayoutEffect(() => {
    recompute();
  }, [recompute]);

  useEffect(() => {
    const onChange = () => recompute();
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
    };
  }, [recompute]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      style={{
        position: "fixed",
        top: pos ? pos.top : 0,
        left: pos ? pos.left : 0,
        // Never flash at (0,0) before the first measure.
        visibility: pos ? "visible" : "hidden",
      }}
      className={cn(
        "z-[210] rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 animate-sigma-pop-in",
        widthClass
      )}
    >
      {children}
    </div>,
    document.body
  );
}

export interface MarketEngagementRowProps {
  /** A prediction market, OR a creator token adapted through
   *  launchToPredictionShape (which carries `tokenSubject` — the ticker /
   *  mint / market cap the 📣 composer needs, and the discriminator that
   *  keeps a YES/NO readout off a token). A plain LivePredictionCardData
   *  still satisfies this: the extra field is optional. */
  market: MarketOrTokenSubject;
  /** `compact` mode renders smaller icons + tighter spacing for
   *  the grid view (280px cards). `default` for banner cue cards
   *  and the expanded modal. */
  variant?: "compact" | "default";
  /** Optional callback fired when the user taps Reply — caller
   *  may scroll the chat panel into view, focus the compose
   *  input, etc. If omitted, the REPLY engagement event still
   *  records but no UI side-effect fires. */
  onReply?: () => void;
  /** Suppress the Reply (comment) icon entirely. Used on surfaces
   *  where a compose input sits directly above the row (e.g. the
   *  Sigma-tokens right column) — the redundant comment button
   *  there reads as duplicate affordance. */
  hideReply?: boolean;
  /** Layout of the button strip.
   *   • "spread" (default) — `justify-between`, fills the full row.
   *     Used under cue cards + in the expanded modal where the row
   *     owns its own full-width band.
   *   • "cluster" — a tight, content-width group (even `gap`, no
   *     stretch). Used when the strip is dropped into a header bar
   *     beside other controls (the Sigma-tokens chat header), so the
   *     icons stay a compact cluster rather than spanning the bar. */
  layout?: "spread" | "cluster";
  /** Live rect of the CREATOR the reward's second diamond flies to —
   *  on a timeline Q-card that's the post author's @handle in the
   *  byline. A getter (not a ref) so the host keeps ownership of its
   *  own DOM and the value is always measured at press time. Omitted
   *  (or returning null) → the creator diamond is skipped and only the
   *  footer-counter diamond flies; the bus handles that gracefully. */
  getCreatorRect?: () => DOMRect | null;
}

export function MarketEngagementRow({
  market,
  variant = "default",
  onReply,
  hideReply = false,
  layout = "spread",
  getCreatorRect,
}: MarketEngagementRowProps) {
  // Seed counts from the bundled market payload so cold render
  // has data immediately. GET /engagement hydrates active toggle
  // state (heart / repost / bookmark) on mount.
  const [counts, setCounts] = useState<EngagementCounts>(() => ({
    heartCount: market.heartCount ?? 0,
    replyCount: market.replyCount ?? 0,
    repostCount: market.repostCount ?? 0,
    bookmarkCount: market.bookmarkCount ?? 0,
    shareCount: market.shareCount ?? 0,
  }));
  const [activeKinds, setActiveKinds] = useState<Set<EngagementKind>>(
    () => new Set<EngagementKind>()
  );
  const [busy, setBusy] = useState<EngagementKind | null>(null);
  const [repostMenuOpen, setRepostMenuOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  // Clip Studio in reaction mode over THIS market (repost menu →
  // React). State-held so the source stays referentially stable
  // while the studio is open.
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  // Round 37: the ◆ diamond metric (second-to-last slot) — the market's
  // seeded diamonds (only with the viewer's demo switch on; 0 off) plus
  // every fresh heart this session (a heart mints a diamond, the cue-card
  // economy).
  const demo = useDemoMode();
  const [diamondBump, setDiamondBump] = useState(0);
  const diamondCount = seedDiamonds(market.id, demo) + diamondBump;
  // ── ★ STAR MINTS LAND HERE TOO ──────────────────────────────────────
  // On a timeline / Discover cue card the star's flying diamond is aimed at
  // THIS ◆ (findItemDiamondRect resolves the item's `engagement-diamonds`,
  // because the timeline layout renders no in-card counter). Until this
  // listener existed the number it landed on never moved — a "+1" popping
  // over a frozen total. useCardEngagement.onStar dispatches only after its
  // own 1h star cooldown has actually paid, so a gated star still moves
  // nothing.
  useEffect(() => {
    const onCardStar = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== market.id) return;
      setDiamondBump((b) => b + 1);
    };
    window.addEventListener(CARD_STAR_EVENT, onCardStar);
    return () => window.removeEventListener(CARD_STAR_EVENT, onCardStar);
  }, [market.id]);
  const repostBtnRef = useRef<HTMLDivElement>(null);
  // Both dropdowns are PORTALED to document.body (see PortalDropdown) so the
  // feed scroller's overflow can't clip them. They are therefore no longer
  // inside their trigger wrappers in the DOM, and the outside-tap listener
  // below has to be told about them explicitly — without these refs the
  // pointerdown that lands ON a menu item would read as "outside", close the
  // menu, and the click would never reach the item.
  const repostMenuRef = useRef<HTMLDivElement>(null);
  const shareMenuRef = useRef<HTMLDivElement>(null);

  // ── DIAMOND REWARD ANIMATION ────────────────────────────────────────
  // The app-wide heart reward (heart flutters off the ♥, the ◆ chip
  // explodes, one diamond flies to the viewer's footer PTS counter and
  // one to the post's creator) — the SAME bus PostCard, BountyCard,
  // CreatorTokenCard and LiveCardReactions already use. This row is the
  // engagement bar the founder actually taps on a token / market
  // Q-card, and until now it fired NOTHING: it only bumped a local ◆.
  // `useDiamondRewards()` is null outside a DiamondRewardsProvider, so
  // every call below no-ops rather than throwing on surfaces that don't
  // mount the bus.
  const rewards = useDiamondRewards();
  /** Wrapper around the ♥ button — origin of the heart flutter AND the
   *  anchor the long-press picker attaches to. */
  const heartWrapRef = useRef<HTMLDivElement>(null);
  /** The ◆ chip in THIS row — origin of the diamond explosion. */
  const diamondChipRef = useRef<HTMLSpanElement>(null);
  /** Which emoji the viewer reacted with (null → plain ♥). The server
   *  stores one HEART engagement per (user, subject) regardless of
   *  glyph, exactly like the post Like row, so the emoji is a display
   *  concern only — which is precisely why a SWAP must mint nothing. */
  const [reactionEmoji, setReactionEmoji] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** True once THIS session minted a diamond for this subject — guards
   *  the ◆ decrement so un-hearting a server-hydrated heart can't push
   *  the local bump negative. */
  const mintedRef = useRef(false);

  /**
   * Fire the reward — ONLY on a genuine not-hearted → hearted
   * transition.
   *
   * This is the single most important correctness rule in this file.
   * The points engine (src/lib/points.ts) is DERIVED and the server
   * keeps ONE row per (user, subject): swapping ❤️ → 🔥, or un-hearting
   * and re-hearting, mints nothing new. Animating either would promise
   * a diamond the engine never pays.
   */
  function fireHeartReward() {
    if (!rewards) return;
    const heartRect = heartWrapRef.current?.getBoundingClientRect() ?? null;
    if (!heartRect) return;
    rewards.rewardFromHeart({
      heartRect,
      diamondRect: diamondChipRef.current?.getBoundingClientRect() ?? null,
      creatorRect: getCreatorRect?.() ?? null,
      amount: 1,
    });
  }
  // Viewport gate (perf, 2026-07-26): a feed of quoted market cards used
  // to open one Supabase channel + one engagement GET PER MOUNTED CARD,
  // visible or not. The row now hydrates and subscribes only while on
  // screen (±200px preload); scrolling away tears the channel down and
  // re-entering refetches, so a long feed holds a handful of
  // connections instead of dozens. Counts keep their last-known values
  // while off screen.
  const rootRef = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setOnScreen(true); // no observer support — behave as before
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => setOnScreen(e.isIntersecting),
      { rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const shareBtnRef = useRef<HTMLDivElement>(null);
  // 📣 Call feedback toast — { tone, text }. Auto-dismisses.
  const [callNotice, setCallNotice] = useState<{
    tone: "ok" | "cooldown";
    text: string;
  } | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  const [calling, setCalling] = useState(false);
  // Shared 6h cooldown countdown (global per user across all buttons).
  const cooldownRemaining = useCalloutCooldownRemaining();
  useEffect(() => setPortalReady(true), []);
  useEffect(() => {
    if (!callNotice) return;
    const t = window.setTimeout(() => setCallNotice(null), 3800);
    return () => window.clearTimeout(t);
  }, [callNotice]);

  // Hydrate user-specific active state on mount. Counts come back
  // too — if they drifted from the bundled payload, server wins.
  // (Deferred until the row is on screen — see the viewport gate.)
  useEffect(() => {
    if (!onScreen) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/prediction-markets/${market.slug}/engagement`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          counts?: EngagementCounts;
          activeKinds?: string[];
        };
        if (cancelled) return;
        if (data.counts) setCounts(data.counts);
        if (Array.isArray(data.activeKinds)) {
          setActiveKinds(
            new Set(data.activeKinds.filter(isToggleKind))
          );
        }
      } catch {
        // Silent — leave bundled counts in place.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [market.slug, onScreen]);

  // Realtime — bump counts when ANY user engages. Same channel
  // the activity stream + bet route use, so one subscription per
  // mounted card covers everything.
  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    if (!onScreen) return; // viewport gate — no subscription while off screen
    // Refcounted: supabase.channel(topic) hands back the SAME instance to
    // every row showing this market, so tearing it down directly here would
    // kill realtime for the other rows still on screen. The bus removes the
    // channel only when the last subscriber releases it.
    return subscribeMarketChannel(
      supabase,
      market.slug,
      "engagement:updated",
      (payload) => {
        const next = (payload as { counts?: EngagementCounts })?.counts;
        if (next) setCounts(next);
      }
    );
  }, [market.slug, supabase, onScreen]);

  // Outside-tap closes both the repost dropdown and the share
  // dropdown. Single listener pair handles both menus.
  useEffect(() => {
    if (!repostMenuOpen && !shareMenuOpen) return;
    function onPointer(e: PointerEvent) {
      const target = e.target as Node;
      if (
        repostMenuOpen &&
        repostBtnRef.current &&
        !repostBtnRef.current.contains(target) &&
        !repostMenuRef.current?.contains(target)
      ) {
        setRepostMenuOpen(false);
      }
      if (
        shareMenuOpen &&
        shareBtnRef.current &&
        !shareBtnRef.current.contains(target) &&
        !shareMenuRef.current?.contains(target)
      ) {
        setShareMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setRepostMenuOpen(false);
        setShareMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [repostMenuOpen, shareMenuOpen]);

  async function postEngagement(
    kind: EngagementKind,
    opts?: { caption?: string }
  ): Promise<boolean> {
    if (busy) return false;
    setBusy(kind);

    // Optimistic update.
    const isToggle = TOGGLE_KINDS.has(kind);
    const wasActive = activeKinds.has(kind);
    const countKey = kindToCountKey(kind);
    const optimisticDelta = isToggle ? (wasActive ? -1 : 1) : 1;

    if (isToggle) {
      setActiveKinds((prev) => {
        const next = new Set(prev);
        if (wasActive) next.delete(kind);
        else next.add(kind);
        return next;
      });
    }
    // A REPLY on a LOCAL-ONLY subject paints NO count. Everywhere else in the
    // app the comment counter moves when a reply is WRITTEN, not when the
    // reply surface is opened; on a `t-`/`sp-` subject nothing is written at
    // all (there is no row to write to), so bumping here would paint a reply
    // that does not exist and will be gone on reload. That fake +1 was the
    // whole measured symptom of the dead space-card comment button — the
    // button now opens a real surface, and the number stays honest at 0.
    // Every other kind keeps its optimistic local count: those ARE the
    // card's own reaction state, which is what the grid cue cards show too.
    const localOnly = isLocalOnlySubject(market.slug, market.id);
    const paintsCount = !(localOnly && kind === "REPLY");
    if (paintsCount) {
      setCounts((prev) => ({
        ...prev,
        [countKey]: Math.max(0, prev[countKey] + optimisticDelta),
      }));
    }

    // Adapted subjects (creator tokens `t-…`, live spaces `sp-…`) and the
    // DEMO_MODE prediction cohort (`demo-market-…`) have no PredictionMarket
    // row behind them — see isLocalOnlySubject. Keep the optimistic local
    // state instead of POSTing into a 404.
    if (localOnly) {
      setBusy(null);
      return true;
    }

    try {
      const res = await fetch(
        `/api/prediction-markets/${market.slug}/engagement`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind,
            ...(opts?.caption ? { caption: opts.caption } : {}),
          }),
        }
      );
      if (!res.ok) {
        // Revert.
        if (isToggle) {
          setActiveKinds((prev) => {
            const next = new Set(prev);
            if (wasActive) next.add(kind);
            else next.delete(kind);
            return next;
          });
        }
        setCounts((prev) => ({
          ...prev,
          [countKey]: Math.max(0, prev[countKey] - optimisticDelta),
        }));
        return false;
      } else {
        const data = (await res.json()) as {
          counts?: EngagementCounts;
        };
        if (data.counts) setCounts(data.counts);
      }
    } catch {
      // Silent — leave the optimistic update in place. The
      // realtime broadcast (when it arrives from the server's
      // POV) will reconcile.
    } finally {
      setBusy(null);
    }
    return true;
  }

  function stop(e: React.MouseEvent) {
    e.stopPropagation();
  }

  /**
   * Apply a reaction. Three distinct paths, and only ONE of them mints:
   *
   *   • not hearted → hearted   : POST the toggle; bump ◆ + FIRE the
   *                                reward ONLY if the 60-minute
   *                                sigma:heart window is open (a re-heart
   *                                inside the hour still toggles, it just
   *                                doesn't pay twice)
   *   • hearted → different emoji: display-only swap. No POST (the toggle
   *                                endpoint would UN-heart), no ◆, no FX.
   *   • hearted → un-hearted     : POST the toggle, give back the ◆ this
   *                                session minted, no FX.
   */
  function applyReaction(emoji: string) {
    const wasHearted = activeKinds.has("HEART");
    if (wasHearted) {
      // Pure emoji swap — nothing new is earned, so nothing animates.
      setReactionEmoji(emoji);
      return;
    }
    setReactionEmoji(emoji);
    // 60-MINUTE COOLDOWN (founder, 2026-08-03) — the app-standard
    // sigma:heart:<…> window. The server side is already idempotent (one
    // MarketEngagement row per user+subject+kind, symmetric counter
    // increment/decrement, points DERIVED from the rows), so un-hearting
    // and re-hearting inside the hour must not replay the reward. The
    // HEART ITSELF still toggles and still POSTs — only the optimistic ◆
    // and the flyer/footer bonus are withheld.
    // ONE WINDOW PER SUBJECT. A live space is hearted from several surfaces
    // (this row, the Live Spaces grid card, the drawer bubble, the dock
    // module) and they must all read the SAME stamp, or the hour is only
    // enforced per-surface and one space pays twice. The grid family stamps
    // the unprefixed cue key, so a space subject uses spaceHeartKey; markets
    // and tokens keep the namespaced key they have always used.
    const spaceSubject = isSpaceSubject(market.slug);
    const earns = claimHeartReward(
      spaceSubject ? spaceHeartKey(market.id) : heartRewardKey("market", market.id)
    );
    if (spaceSubject && earns) {
      // Tell the OTHER mounts of this space (grid / dock / drawer) so they
      // paint as hearted immediately instead of only after a reload — the
      // same event those cards already dispatch when hearted from their side.
      window.dispatchEvent(
        new CustomEvent(SPACE_HEART_EVENT, { detail: market.id })
      );
    }
    if (earns) {
      // Optimistic ◆ + FX so the animation is instant instead of waiting
      // on the round-trip (the order every other reward surface uses);
      // both roll back together if the POST is rejected, so a failed heart
      // can never leave a phantom ◆ behind.
      setDiamondBump((b) => b + 1);
      mintedRef.current = true;
      fireHeartReward();
    }
    void postEngagement("HEART").then((ok) => {
      if (ok) return;
      if (earns) {
        mintedRef.current = false;
        setDiamondBump((b) => Math.max(0, b - 1));
      }
      setReactionEmoji(null);
    });
  }

  function clearReaction() {
    setReactionEmoji(null);
    if (mintedRef.current) {
      mintedRef.current = false;
      setDiamondBump((b) => Math.max(0, b - 1));
    }
    void postEngagement("HEART");
  }

  // Long-press (mouse hold or touch hold) on the ♥ opens the shared
  // emoji picker — the SAME detector and the SAME emoji set the
  // timeline post heart uses (useLongPressReaction + REACTION_EMOJIS),
  // rendered through the existing <EmojiReactionPopover>. No second
  // picker implementation exists.
  const { consumeLongPress, handlers: heartLongPress } = useLongPressReaction(
    () => setPickerOpen(true)
  );

  function handleHeart(e: React.MouseEvent) {
    stop(e);
    // Swallow the synthetic click that trails a long press — otherwise
    // releasing the hold would open the picker AND toggle the heart.
    if (consumeLongPress()) {
      e.preventDefault();
      return;
    }
    if (activeKinds.has("HEART")) clearReaction();
    else applyReaction("❤️");
  }
  function handleReply(e: React.MouseEvent) {
    stop(e);
    // Opens the reply surface only. A REPLY engagement is a WRITTEN reply
    // (a row with its caption, a +1 on replyCount and the points it earns),
    // so a bare tap must not record one — the counter counted taps.
    onReply?.();
  }
  function handleRepostMenuToggle(e: React.MouseEvent) {
    stop(e);
    setRepostMenuOpen((v) => !v);
  }
  function handleDirectRepost() {
    setRepostMenuOpen(false);
    postEngagement("REPOST");
  }
  function handleQuotePost() {
    setRepostMenuOpen(false);
    setQuoteOpen(true);
  }
  function handleQuoteSubmit(caption: string) {
    postEngagement("QUOTE", { caption });
  }
  function handleReact() {
    setRepostMenuOpen(false);
    setReactSource(reactionSourceFromMarket(market));
  }
  function handleBookmark(e: React.MouseEvent) {
    stop(e);
    postEngagement("BOOKMARK");
  }
  function handleCall(e: React.MouseEvent) {
    stop(e);
    if (calling) return;
    // Already on cooldown → surface the countdown, skip the composer.
    if (cooldownRemaining > 0) {
      setCallNotice({
        tone: "cooldown",
        text: `On cooldown — you can call again in ${formatCalloutCooldown(
          cooldownRemaining
        )}.`,
      });
      return;
    }
    // Quote-first flow: the composer opens BEFORE anything is recorded.
    // The call timestamp / MC baseline / +100 reward / 6h cooldown all
    // start at POST time — i.e. only after the user submits their call.
    setCallOpen(true);
  }
  async function submitCall(quote: string) {
    if (calling) return;
    setCalling(true);
    try {
      // Token cue cards adapt launches into this market shape with a
      // `t-` slug prefix (see launchToPredictionShape); everything
      // else is a real prediction market.
      const subjectKind = market.slug?.startsWith("t-") ? "TOKEN" : "MARKET";
      // postCallout owns the roundtrip, the shared-countdown sync on BOTH
      // outcomes, and the throw-on-failure contract the composer relies on
      // to keep the user's thesis. It never throws for a 429 — a cooldown
      // isn't a retryable composer error, so it closes with a countdown.
      const result = await postCallout({
        subjectKind,
        subjectId: market.id,
        subjectName: market.question,
        quote,
      });
      if (!result.ok) {
        setCallNotice({
          tone: "cooldown",
          text: `On cooldown — you can call again in ${formatCalloutCooldown(
            result.remainingMs
          )}.`,
        });
        return;
      }
      setCallNotice({
        tone: "ok",
        text: `📣 Called! +${result.reward} Diamond Points — now climb, baby, climb 🚀`,
      });
      // Multiplier bonuses (+100/×1 to 10×, +200/×1 beyond) accrue
      // server-side via the resolver cron as the token climbs.
    } finally {
      setCalling(false);
    }
  }
  function buildShareUrl() {
    if (typeof window === "undefined") return undefined;
    const origin = window.location.origin;
    // A LIVE SPACE is not on the prediction-markets board, so the default
    // `#<slug>` anchor handed out `/prediction-markets#sp-<roomId>` — a URL
    // that resolves to the board with a hash nothing on it answers to. Share
    // the space's OWN route instead: /streams/<roomId> is the room's real
    // permalink (the same link the live room's own ⋯ → Share Space copies,
    // built from the same id).
    if (isSpaceSubject(market.slug)) return `${origin}/streams/${market.id}`;
    // A TOKEN subject (slug `t-…`) has no market on the board either, so
    // `/prediction-markets#t-…` resolved to nothing — and Send via DM now
    // delivers that link to another person (and records the SHARE for it).
    // Tokens get their canonical destination, the one MarketQuoteComposer
    // and every cue card already use.
    if (market.tokenSubject) {
      return `${origin}${tokenHref(market.tokenSubject.mint)}`;
    }
    return `${origin}/prediction-markets#${market.slug}`;
  }
  // M4: a copy that did not land is said in the row's own notice.
  const copyFailed = () =>
    setCallNotice({ tone: "cooldown", text: "Couldn't copy the link." });
  function handleShareNative() {
    const url = buildShareUrl();
    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: market.question,
          text: `Trading "${market.question}" on Sigma`,
          ...(url ? { url } : {}),
        })
        .catch(() => {
          // The share sheet was dismissed: nothing to report.
        });
    } else if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      // Fallback when there's no native share sheet (desktop).
      navigator.clipboard.writeText(url).catch(copyFailed);
    }
    setShareMenuOpen(false);
    postEngagement("SHARE");
  }
  function handleCopyLink() {
    const url = buildShareUrl();
    if (url && typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(url).catch(copyFailed);
    }
    setShareMenuOpen(false);
    postEngagement("SHARE");
  }
  // ── SEND VIA DM IS A REAL DM, AND THE SHARE IT EARNS FOLLOWS DELIVERY ──
  // This used to copy the URL to the clipboard and post a SHARE engagement on
  // the CLICK — and that row is the diamond grant, so it paid points for a DM
  // nobody sent, with nothing on screen saying what happened. It now opens the
  // real DM composer (recipient picker → POST /api/conversations → POST
  // /api/conversations/<id>/messages) and records SHARE from onSent, which
  // fires only after both writes succeeded. Closing the composer, or a failed
  // send, records nothing.
  const { shareViaDM, dmModal } = useShareDM();
  // The latest postEngagement, so a send that lands long after the click
  // reads current state instead of the closure the click captured.
  const postEngagementRef = useRef(postEngagement);
  postEngagementRef.current = postEngagement;
  const dmShareable = !isDemoSubject(market);
  function handleSendDM() {
    setShareMenuOpen(false);
    if (!dmShareable) return;
    const url = buildShareUrl();
    shareViaDM({
      title: market.question,
      subtitle: isSpaceSubject(market.slug)
        ? "Live space"
        : market.tokenSubject
          ? "Token"
          : "Prediction market",
      emoji: isSpaceSubject(market.slug) ? "🎙️" : "📊",
      message: url ? `${market.question}\n${url}` : market.question,
      onSent: () => {
        void postEngagementRef.current("SHARE");
      },
    });
  }

  const compact = variant === "compact";
  const iconSize = compact ? 13 : 15;

  return (
    <>
      <div
        ref={rootRef}
        className={cn(
          "flex items-center",
          // "cluster" packs the icons into a tight, content-width group
          // (for the chat header bar); "spread" fills the row evenly
          // (the original cue-card / modal band).
          layout === "cluster"
            ? "gap-3.5"
            : cn("justify-between", compact ? "pt-1.5" : "pt-2")
        )}
        onClick={stop}
      >
        {/* ♥ Heart — FIRST slot (founder order: heart · repost · comment
            · callout · ◆ · ⋮). Short click toggles ❤️; press-and-HOLD
            opens the shared emoji picker. A fresh heart fires the
            diamond reward; a swap or an un-heart fires nothing. */}
        <div ref={heartWrapRef} className="relative">
          <EngagementButton
            icon={
              activeKinds.has("HEART") &&
              reactionEmoji &&
              reactionEmoji !== "❤️" ? (
                <span
                  className="leading-none"
                  style={{ fontSize: iconSize + 1 }}
                >
                  {reactionEmoji}
                </span>
              ) : (
                <Heart
                  size={iconSize}
                  className={
                    activeKinds.has("HEART")
                      ? "fill-rose-400 text-rose-400"
                      : ""
                  }
                  strokeWidth={2}
                />
              )
            }
            count={counts.heartCount}
            active={activeKinds.has("HEART")}
            activeClass="text-rose-300"
            label={activeKinds.has("HEART") ? "Unheart" : "Heart"}
            onClick={handleHeart}
            pointerHandlers={heartLongPress}
            compact={compact}
          />
          {pickerOpen && (
            <EmojiReactionPopover
              anchorRef={heartWrapRef}
              selectedEmojis={
                activeKinds.has("HEART") && reactionEmoji ? [reactionEmoji] : []
              }
              side="top"
              onPick={(emoji: ReactionEmoji) => {
                setPickerOpen(false);
                applyReaction(emoji);
              }}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>

        {/* Comment (Reply) — SECOND slot (founder 2026-10-06: hearts,
            comments, repost, call, ◆, ⋮ — it used to sit third, after the
            repost). Still suppressed via `hideReply` on surfaces where a
            compose input sits directly above the row; the remaining icons
            then spread evenly via the parent's justify-between. */}
        {/* Drawn only with somewhere to reply: the tap no longer records a
            REPLY by itself, so without onReply it would be a dead button. */}
        {/* No count: nothing writes a market REPLY engagement any more.
            Every onReply target (the token's room, the post thread) takes
            the written reply on a DIFFERENT subject, so replyCount is frozen
            at its old tap-inflated value — showing it would be a dead number.
            Draw it again only once a written market reply posts REPLY. */}
        {!hideReply && onReply && (
          <EngagementButton
            icon={<MessageCircle size={iconSize} strokeWidth={2} />}
            count={0}
            active={false}
            activeClass="text-blue-300"
            label="Reply"
            onClick={handleReply}
            compact={compact}
          />
        )}

        {/* Repost — chevron-down menu with Repost + Quote post */}
        <div ref={repostBtnRef} className="relative">
          <EngagementButton
            icon={
              <Repeat2
                size={iconSize + 1}
                className={
                  activeKinds.has("REPOST") ? "text-emerald-300" : ""
                }
                strokeWidth={2}
              />
            }
            count={counts.repostCount}
            active={activeKinds.has("REPOST")}
            activeClass="text-emerald-300"
            label="Repost"
            onClick={handleRepostMenuToggle}
            compact={compact}
          />
          {repostMenuOpen && (
            <PortalDropdown
              anchorRef={repostBtnRef}
              menuRef={repostMenuRef}
              ariaLabel="Repost options"
              widthClass="w-44"
            >
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleDirectRepost();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Repeat2 size={14} />
                {activeKinds.has("REPOST") ? "Undo repost" : "Repost"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleQuotePost();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Quote size={14} />
                Quote Post
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleReact();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <PictureInPicture2 size={14} />
                React
              </button>
            </PortalDropdown>
          )}
        </div>

        {/* Call — 📣 megaphone. On cooldown the button greys out and
            shows the time remaining; otherwise it fires a call. The
            6h cooldown is global per user (shared across every Call
            button on screen). */}
        {cooldownRemaining > 0 ? (
          <button
            type="button"
            disabled
            aria-label={`On cooldown — call again in ${formatCalloutCooldown(
              cooldownRemaining
            )}`}
            title={`On cooldown — call again in ${formatCalloutCooldown(
              cooldownRemaining
            )}`}
            className={cn(
              "inline-flex items-center text-ink-600 cursor-not-allowed",
              compact ? "gap-1" : "gap-1.5"
            )}
          >
            <Megaphone size={iconSize + 1} strokeWidth={2} />
            <span
              className={cn(
                "font-bold tabular-nums",
                compact ? "text-[10px]" : "text-[11px]"
              )}
            >
              {formatCalloutCooldown(cooldownRemaining)}
            </span>
          </button>
        ) : (
          <EngagementButton
            icon={<Megaphone size={iconSize + 1} strokeWidth={2} />}
            count={0}
            active={false}
            activeClass="text-green-300"
            label="Call"
            onClick={handleCall}
            compact={compact}
          />
        )}

        {/* ◆ — the diamond metric, SECOND-TO-LAST (round 37 timeline
            grammar: heart first, diamond second-to-last, ⋮ vertical
            at the end). Borderless house idiom. */}
        <span
          ref={diamondChipRef}
          data-testid="engagement-diamonds"
          className={cn(
            "inline-flex items-center font-bold tabular-nums text-green-300",
            compact ? "gap-1 text-[10px]" : "gap-1.5 text-[11px]"
          )}
          title={`${diamondCount.toLocaleString()} diamond reward points`}
        >
          <DiamondGlyph size={iconSize - 2} glow />
          <span key={diamondCount} className="sigma-count-pop">
            {diamondCount >= 1000
              ? `${(diamondCount / 1000).toFixed(1)}K`
              : diamondCount.toLocaleString()}
          </span>
        </span>

        {/* ⋮ menu — VERTICAL dots (round 37, the EllipsisVertical
            idiom), last slot. Bookmark + outbound distribution actions
            (Share / Copy link / Send via DM). Each share action records
            a SHARE engagement so the count + diamond rewards bump
            uniformly — Send via DM only once the DM was really sent. */}
        <div ref={shareBtnRef} className="relative">
          <EngagementButton
            icon={<MoreVertical size={iconSize + 2} strokeWidth={2} />}
            count={counts.shareCount}
            active={false}
            activeClass="text-blue-300"
            label="More options"
            onClick={(e) => {
              stop(e);
              setShareMenuOpen((v) => !v);
            }}
            compact={compact}
          />
          {shareMenuOpen && (
            <PortalDropdown
              anchorRef={shareBtnRef}
              menuRef={shareMenuRef}
              ariaLabel="More options"
              widthClass="w-48"
            >
              {/* Bookmark — moved here from the row (the row's 4th
                  slot is now the Call button). Toggles the bookmark
                  engagement just like the old inline button did. */}
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  setShareMenuOpen(false);
                  handleBookmark(e);
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Bookmark
                  size={14}
                  className={
                    activeKinds.has("BOOKMARK")
                      ? "fill-amber-400 text-amber-400"
                      : ""
                  }
                />
                {activeKinds.has("BOOKMARK") ? "Remove bookmark" : "Bookmark"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleShareNative();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <Send size={14} />
                Share
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={(e) => {
                  stop(e);
                  handleCopyLink();
                }}
                className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
              >
                <LinkIcon size={14} />
                Copy link
              </button>
              {dmShareable && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={(e) => {
                    stop(e);
                    handleSendDM();
                  }}
                  className="w-full text-left px-3 py-2 text-sm text-white hover:bg-ink-800 inline-flex items-center gap-2"
                >
                  <Send size={14} />
                  Send via DM
                </button>
              )}
            </PortalDropdown>
          )}
        </div>
      </div>

      {/* The real DM composer (Send via DM) — portaled to <body>. */}
      {dmModal}

      {/* Quote composer. A creator token reaches this row through
          launchToPredictionShape and is NOT a market, so the composer's
          default header ("Quote market") printed that word over a token —
          the repost menu says "Quote Post", the subject read "$GOAT". Same
          `tokenSubject` discriminator that already keeps a YES/NO readout
          off a token picks the copy here; a real thesis market keeps
          the default strings and renders exactly as before. */}
      <MarketQuoteComposer
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        market={market}
        onSubmit={handleQuoteSubmit}
        title={market.tokenSubject ? "Quote post" : undefined}
        dialogLabel={market.tokenSubject ? "Quote post" : undefined}
      />

      {/* 📣 Call composer — the quote-first flow. Same modal grammar as
          the quote composer; the call is recorded (and the timer starts)
          only when the user submits. */}
      <MarketQuoteComposer
        open={callOpen}
        onClose={() => setCallOpen(false)}
        market={market}
        onSubmit={submitCall}
        calloutMode
        title="Make your call"
        ctaLabel="📣 Call it"
        ctaBusyLabel="Calling…"
        placeholder="Add your thesis (optional)…"
        dialogLabel="Make your call"
        icon={<Megaphone size={14} className="text-green-300" />}
      />

      {/* Clip Studio in reaction mode — opened from the repost menu's
          React action. Lazy: nothing mounts until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />

      {/* 📣 Call feedback toast — bottom-center, above the modal
          (z-[260]). Confirms the award or surfaces the cooldown. */}
      {portalReady &&
        callNotice &&
        createPortal(
          <div
            // bottom-6 alone lands this on top of BottomMobileNav (lg:hidden,
            // fixed bottom-0, ~56px tall) — it both covers the nav and, with
            // pointer-events-auto on the pill, swallows taps meant for it.
            // Lifted clear of the bar + safe area below lg; desktop keeps
            // bottom-6.
            className="fixed inset-x-0 bottom-[calc(1.5rem+3.5rem+0.75rem+env(safe-area-inset-bottom))] lg:bottom-6 z-[260] flex justify-center px-4 pointer-events-none"
            role="status"
            aria-live="polite"
          >
            <div
              className={cn(
                "max-w-sm rounded-2xl border px-4 py-2.5 text-[13px] font-bold text-center backdrop-blur",
                callNotice.tone === "ok"
                  ? "border-green-400/50 bg-black/90 text-green-200"
                  : "border-amber-400/50 bg-black/90 text-amber-200"
              )}
              style={{ boxShadow: "0 12px 40px rgba(0,0,0,0.6)" }}
            >
              {callNotice.text}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

/** EXPORTED so the Docking Station's LAUNCH engagement row can be built from
 *  the exact same primitive as this one, rather than a hand-rolled lookalike
 *  that would drift (founder 2026-08-06: the token / pre-sale bars must match
 *  this row's metric layout exactly). Nothing about this component changed —
 *  only the keyword. */
export function EngagementButton({
  icon,
  count,
  active,
  activeClass,
  label,
  onClick,
  pointerHandlers,
  compact,
}: {
  icon: React.ReactNode;
  count: number;
  active: boolean;
  activeClass: string;
  label: string;
  onClick: (e: React.MouseEvent) => void;
  /** Long-press detector handlers (useLongPressReaction). Only the ♥
   *  passes these; every other button stays a plain click target. */
  pointerHandlers?: {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerUp: () => void;
    onPointerLeave: () => void;
    onPointerCancel: () => void;
    onContextMenu: (e: React.MouseEvent) => void;
  };
  compact: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...pointerHandlers}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex items-center select-none transition-all duration-150 active:scale-[0.92]",
        // Hit area only. The icon is 13/15px, so without this every
        // control in this strip is a ~15px tap target on a phone (the ♥
        // also carries a long-press handler). The negative margins cancel
        // the padding's layout effect, so the row's justify-between/gap
        // geometry is pixel-identical on every viewport.
        "py-3 -my-3 px-1.5 -mx-1.5",
        compact ? "gap-1" : "gap-1.5",
        active ? activeClass : "text-ink-400 hover:text-white"
      )}
    >
      {icon}
      {count > 0 && (
        <span
          className={cn(
            "font-bold tabular-nums",
            compact ? "text-[10px]" : "text-[11px]"
          )}
        >
          {formatEngagementCount(count)}
        </span>
      )}
    </button>
  );
}

function kindToCountKey(kind: EngagementKind): keyof EngagementCounts {
  switch (kind) {
    case "HEART":
      return "heartCount";
    case "REPLY":
      return "replyCount";
    case "REPOST":
    case "QUOTE":
      return "repostCount"; // QUOTE shares repostCount per the backend
    case "BOOKMARK":
      return "bookmarkCount";
    case "SHARE":
      return "shareCount";
  }
}

function isToggleKind(k: string): k is "HEART" | "REPOST" | "BOOKMARK" {
  return k === "HEART" || k === "REPOST" || k === "BOOKMARK";
}


/** Same compact-count formatter pattern used elsewhere in the
 *  prediction-markets surface (heart counter on the pinned card,
 *  etc.). Keeps the engagement row narrow at high counts. */
/** Exported alongside EngagementButton for the same reason — the dock's launch
 *  row must format its counts identically. */
export function formatEngagementCount(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/* ── CompactSocialMetrics — display-only strip for cue cards ──
 *
 * Renders `♡ 218 · 💬 47 · ↻ 12` inline. NO buttons, NO state, NO
 * realtime subscription — pure read-out from the bundled market
 * payload. Full engagement actions (with subscription, optimistic
 * UI, dropdowns, quote composer) live in MarketEngagementRow,
 * which is mounted ONLY in the pinned right rail + expanded
 * modal now.
 */
export function CompactSocialMetrics({
  market,
}: {
  market: MarketOrTokenSubject;
}) {
  const heart = market.heartCount ?? 0;
  const reply = market.replyCount ?? 0;
  const repost = market.repostCount ?? 0;
  return (
    <span className="inline-flex items-center gap-2 text-ink-400 shrink-0">
      <span className="inline-flex items-center gap-1" title={`${heart} hearts`}>
        <Heart size={10} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(heart)}
        </span>
      </span>
      <span className="inline-flex items-center gap-1" title={`${reply} replies`}>
        <MessageCircle size={10} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(reply)}
        </span>
      </span>
      <span className="inline-flex items-center gap-1" title={`${repost} reposts`}>
        <Repeat2 size={11} strokeWidth={2} />
        <span className="text-[10px] font-bold tabular-nums">
          {formatEngagementCount(repost)}
        </span>
      </span>
    </span>
  );
}
