"use client";

// TopBarContext — round 24: the SigmaTopBar kit becomes the PLATFORM
// header, mounted ONCE at the shell level (AppShell's MainColumn — and
// the dev previews' PreviewShell equivalents). Pages never mount their
// own copy; instead they REGISTER wiring into this context and the
// shell's single <ShellTopBar /> reads it:
//
//   • useTopBarSlots(slots) — register page wiring (memoize the object!).
//     Cleared automatically on unmount, so navigation falls back to the
//     base bar. `hidden: true` suppresses the shell bar entirely for
//     full-frame takeover views that bring their own chrome (the ?v2=
//     TradeView and the ?token= token view).
//   • Defaults when a slot is absent: back → history.back(), search →
//     an uncontrolled field whose Enter routes to /search?q= (the old
//     CommunitiesTopBar behavior), ⭐ → the shared favorites store with
//     the fixture+screener resolver (row click routes to the Terminal's
//     ?v2= trade view), ⚡/wallet as-is, Live Spaces → /streams with the
//     kit's mock badge, Go Live → /streams/new.
//
// NOTE (TwoToneTheme): the kit hardcodes its green-charcoal palette, so
// it renders correctly with or without the theme. Round 27 closed the old
// route-scoped caveat: AppShell now mounts <TwoToneTheme /> right beside
// its <ShellTopBar />, so the palette is app-wide for every authed route;
// only the standalone dev previews (own trees) still mount their own.

import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { warmableLazy } from "@/components/dock/warmableLazy";
import {
  SigmaTopBar,
  type TopBarWatchlist,
  type TopBarWatchlistToken,
} from "./SigmaTopBar";
import { LiveSpacesDrawer } from "@/components/launchpad/LiveSpacesDrawer";
import {
  DockTakeoverFrame,
  useDockOrModal,
} from "@/components/dock/useDockOrModal";
import {
  buildGlobalDemoSpaces,
  buildLiveSpaces,
} from "@/components/launchpad/liveSpaces";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import {
  getTerminalEntryByMint,
  terminalEntryFromLaunch,
  type TerminalEntry,
} from "@/components/launchpad/terminalData";
import { buildDexRows } from "@/components/launchpad/dexScreenerData";
import { TopRailCategoryDropdown } from "@/components/launchpad/TopRailCategoryDropdown";
import {
  getRailMountCount,
  useTrendingCategory,
} from "@/lib/launchpad/useTrendingCategory";

/* ── CODE-SPLIT TAKEOVERS ────────────────────────────────────────────────
 * This module is mounted on EVERY page (AppShell's MainColumn and each
 * preview shell), so whatever it imports statically is downloaded, parsed
 * and evaluated on every page load — whether or not the surface is ever
 * opened. Two of its click-opened surfaces are large:
 *
 *   • GoLiveDockView, which renders the REAL route component
 *     NewStreamPage — and with it MaxAvatar, usePrivyWallet,
 *     CustomOverlaysField and LiveAdsField. The entire stream-creation
 *     tree was sitting in the app-wide bundle.
 *   • PurchaseDexBoostsModal, which pulls the boost board + the SOL
 *     oracle. (Still statically imported by LaunchpadPageLayout, which is
 *     correct — the Terminal opens it as a primary action. Splitting it
 *     here only takes it out of the pages that never show it.)
 *
 * Both are split with warmableLazy rather than next/dynamic. dynamic() gets
 * the bundle right but costs ~330ms between the fallback and the real
 * surface on every first open — a Suspense scheduler hop that prefetching
 * does not remove. warmableLazy keeps the same dynamic import and renders
 * the resolved module in the click's own commit; the mechanism and the
 * measurements are documented in warmableLazy.tsx.
 *
 * Each cold fallback is shaped like the surface it stands in for, so the
 * 520px dock column does not collapse and re-expand on the one path that
 * can still be cold. In practice it rarely is: AppShell warms these on
 * idle, and the Go Live button warms them again on hover/focus.
 */

/** Placeholder for a takeover that brings its OWN dock chrome
 *  (GoLiveDockView's header strip). Height is DockTakeoverFrame's stated
 *  frame height — min(884px, 100vh − 118px) — so the column holds its
 *  shape between the click and the chunk. */
function DockChunkSkeleton({ label }: { label: string }) {
  return (
    <div
      className="flex h-[min(884px,calc(100vh-118px))] min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900"
      aria-busy="true"
      data-testid="dock-chunk-skeleton"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700/60 px-3 py-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
          {label}
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-3 p-4">
        <div className="h-6 w-2/5 animate-pulse rounded bg-ink-800" />
        <div className="h-28 w-full animate-pulse rounded-xl bg-ink-800" />
        <div className="h-10 w-full animate-pulse rounded-lg bg-ink-800" />
        <div className="h-16 w-full animate-pulse rounded-lg bg-ink-800" />
        <div className="h-12 w-full animate-pulse rounded-lg bg-ink-800" />
      </div>
    </div>
  );
}

/** Placeholder for a takeover mounted INSIDE DockTakeoverFrame — that
 *  frame already states the height and draws the header, so this fills its
 *  body only (a second frame here would double the chrome). */
function InlineChunkSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-busy="true">
      <div className="h-6 w-1/2 animate-pulse rounded bg-ink-800" />
      <div className="h-24 w-full animate-pulse rounded-xl bg-ink-800" />
      <div className="h-24 w-full animate-pulse rounded-xl bg-ink-800" />
      <div className="h-12 w-full animate-pulse rounded-lg bg-ink-800" />
    </div>
  );
}

/** Placeholder for the PORTALED modal branch. It must be fixed-position:
 *  the modal is rendered from inside the sticky top-bar wrapper, so an
 *  in-flow skeleton would push the header's layout around. Deliberately
 *  `pointer-events-none` — it is feedback, not a scrim, so a chunk that
 *  never arrives can never trap the page under an opaque sheet. */
function OverlayChunkSkeleton() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm"
      aria-busy="true"
      aria-hidden
    />
  );
}

/** A static import cannot fail at runtime; a dynamic one can. If the chunk
 *  request times out or 404s (flaky network, or a deploy that rotated the
 *  chunk names while this tab was open) the loader THROWS, and — verified
 *  in dev — that ChunkLoadError propagates straight past the dock column to
 *  the route's error boundary and takes the whole page down with it. That
 *  is a failure mode code-splitting introduced, so it is caught here, right
 *  above the split, and turned back into something the user can act on.
 *
 *  Deliberately no auto-retry: a chunk that failed once usually fails again
 *  (the file is gone), and the Go Live fallback below is the pre-existing
 *  answer anyway — navigate to the real page. */
class TakeoverChunkBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** What a failed takeover chunk looks like. `onRecover` is the surface's
 *  own escape hatch — for Go Live that is the navigation this button would
 *  have done without a dock at all, so a broken chunk costs the user a page
 *  transition, never the feature. */
function ChunkErrorPanel({
  label,
  onClose,
  onRecover,
  recoverLabel,
  compact = false,
}: {
  label: string;
  onClose: () => void;
  onRecover?: () => void;
  recoverLabel?: string;
  /** Modal presentation: size to content instead of filling the dock
   *  column (there is no column to fill in the fallback-modal branch). */
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900",
        compact ? "w-full" : "h-[min(884px,calc(100vh-118px))]"
      )}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-ink-700/60 px-3 py-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-ink-400">
          {label}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${label}`}
          title="Close"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95"
        >
          <X size={12} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-[13px] font-semibold text-ink-200">
          {label} could not load
        </p>
        <p className="text-[12px] leading-snug text-ink-500">
          The panel&apos;s code failed to download. Your connection may have
          dropped, or the app updated while this tab was open.
        </p>
        {onRecover && recoverLabel && (
          <button
            type="button"
            onClick={onRecover}
            className="mt-1 inline-flex items-center rounded-lg border border-green-400/30 bg-green-500/10 px-4 py-2 text-[12px] font-bold text-green-300 transition hover:border-green-400/60"
          >
            {recoverLabel}
          </button>
        )}
      </div>
    </div>
  );
}

/** WARMABLE, not next/dynamic. dynamic() split the bundle correctly but cost
 *  ~330ms between the skeleton and the composer on every first open — a
 *  Suspense scheduler hop that pre-fetching does NOT remove (measured: warm
 *  the chunk, confirm zero network at click, still ~330ms). warmableLazy
 *  renders the resolved module in the click's own commit instead. Full
 *  measurement and mechanism in warmableLazy.tsx. */
const goLiveTakeover = warmableLazy(
  () => import("@/components/dock/GoLiveDockView"),
  (m) => m.GoLiveDockView,
  () => <DockChunkSkeleton label="Go Live" />
);
const GoLiveDockView = goLiveTakeover.Component;

/** Warms the SAME chunk the mount above renders, so a hover or an idle tick
 *  makes the next click synchronous. */
const preloadGoLiveChunk = goLiveTakeover.warm;

/** The route the no-dock branch navigates to. Stated once so the prefetch
 *  and the push can never drift apart. */
const GO_LIVE_ROUTE = "/streams/new";

/** How long a warm counts for. Re-hovering inside this window is free. */
const GO_LIVE_WARM_TTL_MS = 60_000;

/** How the delegated hover/focus listener recognises the Go Live control
 *  inside the shared SigmaTopBar kit. Its accessible name is the only
 *  stable handle the kit exposes (SigmaTopBar.tsx:591) and this file does
 *  not own that one; if the label ever changes, the warm silently stops
 *  (the click still works — it just goes back to being cold). */
const GO_LIVE_BUTTON_SELECTOR = 'button[aria-label="Go Live"]';

/** Two mounts, ONE chunk: same import specifier, so warming either — or the
 *  idle warm below — makes both branches synchronous. They differ only in
 *  the shape of the cold fallback (in-flow inside the dock frame vs. a
 *  fixed overlay for the portaled modal). */
const boostInline = warmableLazy(
  () => import("@/components/launchpad/PurchaseDexBoostsModal"),
  (m) => m.PurchaseDexBoostsModal,
  () => <InlineChunkSkeleton />
);
const PurchaseDexBoostsInline = boostInline.Component;

const boostOverlay = warmableLazy(
  () => import("@/components/launchpad/PurchaseDexBoostsModal"),
  (m) => m.PurchaseDexBoostsModal,
  () => <OverlayChunkSkeleton />
);
const PurchaseDexBoostsOverlay = boostOverlay.Component;

/** Everything this header can open, warmed together once the page is idle.
 *  Exported so the shell can warm the header's surfaces from one call. */
export const warmTopBarSurfaces = (): void => {
  goLiveTakeover.warm();
  boostInline.warm();
  boostOverlay.warm();
};

export interface TopBarSlots {
  /** Suppress the shell bar (full-frame views with their own chrome). */
  hidden?: boolean;
  search?: string;
  onSearchChange?: (v: string) => void;
  searchInputRef?: Ref<HTMLInputElement>;
  onBack?: () => void;
  watchlist?: TopBarWatchlist;
  trendingSlot?: ReactNode;
  onBoost?: () => void;
  liveSpacesCount?: number;
  onLiveSpaces?: () => void;
  liveSpacesButtonRef?: Ref<HTMLButtonElement>;
  onGoLive?: () => void;
}

interface TopBarCtxValue {
  slots: TopBarSlots | null;
  setSlots: (s: TopBarSlots | null) => void;
}

const TopBarCtx = createContext<TopBarCtxValue | null>(null);

export function TopBarProvider({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<TopBarSlots | null>(null);
  const value = useMemo(() => ({ slots, setSlots }), [slots]);
  return <TopBarCtx.Provider value={value}>{children}</TopBarCtx.Provider>;
}

/** Register this page's top-bar wiring. Pass a MEMOIZED object (identity
 *  drives re-registration). Cleared on unmount. No-op outside a
 *  TopBarProvider (e.g. sessionless standalone previews). */
export function useTopBarSlots(slots: TopBarSlots | null) {
  const ctx = useContext(TopBarCtx);
  const setSlots = ctx?.setSlots;
  useEffect(() => {
    if (!setSlots) return;
    setSlots(slots);
    return () => setSlots(null);
  }, [setSlots, slots]);
}

/** Base ⭐ watchlist for pages that register nothing: the SAME shared
 *  favorites store, resolved through the fixture pool + the screener
 *  universe (the bottom drawer's convention); row click routes to the
 *  Terminal's ?v2= trade view. */
function useBaseWatchlist(): TopBarWatchlist {
  const router = useRouter();
  const favorites = useLocalFavorites();
  const dexByMint = useMemo(() => {
    const m = new Map<string, TerminalEntry>();
    for (const r of buildDexRows()) {
      m.set(r.launch.mint, terminalEntryFromLaunch(r.launch, r.bucket));
    }
    return m;
  }, []);
  const tokens = useMemo<TopBarWatchlistToken[]>(
    () =>
      [...favorites.mints]
        .map((mint) => getTerminalEntryByMint(mint) ?? dexByMint.get(mint) ?? null)
        .filter((e): e is TerminalEntry => e !== null)
        .map((e) => ({
          mint: e.launch.mint,
          ticker: e.launch.ticker,
          name: e.launch.name,
          imageUrl: e.launch.imageUrl ?? null,
          emoji: e.launch.emoji,
          marketCapUsd: e.launch.marketCapUsd,
          change24h: e.launch.change24h,
        })),
    [favorites.mints, dexByMint]
  );
  const removeFavorite = favorites.toggle;
  return useMemo(
    () => ({
      tokens,
      onOpenToken: (mint: string) =>
        router.push(`/launchpad?tab=dex&v2=${mint}`),
      onRemove: (mint: string) => void removeFavorite(mint),
    }),
    [tokens, router, removeFavorite]
  );
}

/** The ONE platform header — mounted by the shell (AppShell MainColumn /
 *  the previews' PreviewShell). Desktop only; edge-to-edge of the main
 *  column (-mx-4 cancels its px-4, -mt-4 its lg:pt-4). */
export function ShellTopBar({
  fullBleed = false,
}: {
  /** Round 28: AppShell mounts the bar ABOVE the main/dock row (so it spans
   *  the full width right of the sidebar). That wrapper has no padding to
   *  cancel — fullBleed drops the -mx/-mt/mb recipe (the bar's own px-4 +
   *  the main column's lg:pt-4 handle the spacing). Preview shells that
   *  still mount it INSIDE a px-4/pt-4 column keep the default. */
  fullBleed?: boolean;
}) {
  const ctx = useContext(TopBarCtx);
  const slots = ctx?.slots ?? null;
  const router = useRouter();
  const baseWatchlist = useBaseWatchlist();
  // ── Item 12: Go Live is conditional on the orb ─────────────────────
  // "Navigate if the orb is absent; populate the docking station if the orb
  // is present." The orb (MaxShellOrb, AppShell:374) is what extends and
  // retracts the dock column, and it is only meaningful where that column can
  // exist — a dock route (or a page that registered pageDock) AND >=1440px,
  // which is the same gate AppShell uses to mount the column at all. Below
  // that width, or off a dock route, there is nothing to populate, so the old
  // navigation is still the only correct answer.
  //
  // The gate, the extend-before-override ordering and the route-change
  // cleanup now live in useDockOrModal (they were duplicated here and in
  // LeftSidebar, and had already drifted: this copy cleared ANY dock
  // override on navigation, which quietly evicted whatever another surface
  // — a trade ticket, Max — had docked. The hook clears only its own node,
  // tracked by identity).
  const goLiveSurface = useDockOrModal();
  const goLive = () => {
    if (!goLiveSurface.dockAvailable) {
      router.push(GO_LIVE_ROUTE);
      return;
    }
    goLiveSurface.open((close) => (
      <TakeoverChunkBoundary
        fallback={
          <ChunkErrorPanel
            label="Go Live"
            onClose={close}
            recoverLabel="Open the Go Live page"
            onRecover={() => {
              close();
              router.push(GO_LIVE_ROUTE);
            }}
          />
        }
      >
        <GoLiveDockView onClose={close} />
      </TakeoverChunkBoundary>
    ));
  };
  // ── Warming the Go Live click ──────────────────────────────────────
  // The conditional above is unchanged (founder decision, item 12) — what
  // changes is that BOTH of its branches are now warmed before the click,
  // because each was paying a cold cost the user felt as lag:
  //
  //   • NAVIGATE branch (no dock: <1440px, or off a dock route) — a bare
  //     router.push to a heavy auth-gated route with no prefetch of any
  //     kind. This is the "severe lag" case. router.prefetch pulls the
  //     route's payload and chunks while the pointer is still on the way
  //     down. (Next only prefetches in production builds; in `next dev`
  //     this call is a documented no-op, so it cannot be measured here.)
  //   • DOCK branch — resolves the takeover chunk so the click renders the
  //     composer in its own commit. Belt-and-braces only: the idle warm
  //     below already does this a second or so after page load, so by the
  //     time a hover happens this is normally a no-op.
  //
  // No TTL on the dock branch — warmableLazy caches the resolved module and
  // returns immediately once warm, so calling it on every pointerover event
  // (which re-fires as the cursor crosses the button's own <svg>) is free.
  // The ROUTE prefetch does keep one: router.prefetch is a real network
  // request, and re-arming after WARM_TTL_MS is long enough that repeated
  // hovers are free and short enough that a tab left open for an hour is
  // not acting on a stale prefetch.
  //
  // Never on touch: there is no hover there — `pointerover` fires from the
  // tap itself, microseconds before the click it was supposed to precede,
  // so it would only add work to the critical path.
  const warmedRouteAt = useRef(0);
  const dockAvailable = goLiveSurface.dockAvailable;
  const warmGoLive = useCallback(() => {
    if (dockAvailable) {
      preloadGoLiveChunk();
      return;
    }
    const now = Date.now();
    if (now - warmedRouteAt.current < GO_LIVE_WARM_TTL_MS) return;
    warmedRouteAt.current = now;
    router.prefetch(GO_LIVE_ROUTE);
  }, [dockAvailable, router]);
  // Delegated from the bar's wrapper rather than bound to the button:
  // SigmaTopBar is the shared kit and exposes no hover hook, and this file
  // does not own it. `pointerover` and `focusin` (React's onFocus) both
  // bubble, so the wrapper can see them; the target test is the button's
  // accessible name, which is also what any test/automation matches it by.
  // Only when this shell owns the click — a page that registered its own
  // onGoLive (the Terminal's startLiveSpace) goes somewhere else entirely,
  // and warming our branches for it would be pure waste.
  const shellOwnsGoLive = !slots?.onGoLive;
  const warmFromEvent = useCallback(
    (target: EventTarget | null) => {
      if (!shellOwnsGoLive) return;
      if (!(target instanceof Element)) return;
      if (!target.closest(GO_LIVE_BUTTON_SELECTOR)) return;
      warmGoLive();
    },
    [shellOwnsGoLive, warmGoLive]
  );
  // Round 32 (item 7): the trending dropdown + gold Σ boost are SHELL
  // DEFAULTS now — the For You/Terminal header configuration is the
  // app-wide standard, so pages that register nothing still get both.
  // The default dropdown reads/writes the GLOBAL trending-category store:
  //   • pages WITH a carousel mounted (profile / For You / the Terminal
  //     rails all read that store) re-theme in place;
  //   • carousel-less pages navigate to the Terminal, which lands already
  //     themed via the same store (Predictions always jumps to the
  //     Terminal's Predictions tab, mirroring the Terminal's dropdown).
  // The default gold Σ opens the same PurchaseDexBoostsModal the Terminal
  // uses, mounted here (lazily) for pages that don't host their own.
  const [baseCategory, setBaseCategory] = useTrendingCategory();
  // ── Gold Σ boosts: same orb rule as Go Live ─────────────────────────
  // Dock when the orb is present, modal when it is not. This needed one
  // upstream change first: PurchaseDexBoostsModal portals its overlay
  // UNCONDITIONALLY to document.body and does not consume PortalRootContext,
  // so mounting it inside a takeover sent the overlay to <body> and left the
  // dock column empty behind it. It now takes variant="inline", which drops
  // the portal and the backdrop and renders the SAME panel body — one
  // component, two presentations, no fork of a paid purchase flow.
  const boostSurface = useDockOrModal();
  // Base Live Spaces DROPDOWN — pages that register nothing used to fall
  // back to router.push("/streams") while the badge advertised the kit's
  // mock "69". Now every page gets the Terminal's LiveSpacesDrawer in
  // global mode, with the badge counting what the drawer actually lists.
  const { openRoom } = useLiveRoom();
  const [baseSpacesOpen, setBaseSpacesOpen] = useState(false);
  const baseSpacesBtnRef = useRef<HTMLButtonElement>(null);
  const baseSpaceRows = useMemo(() => buildDexRows(), []);
  const baseGlobalRooms = useMemo(
    () => buildGlobalDemoSpaces(baseSpaceRows.map((r) => r.launch)),
    [baseSpaceRows]
  );
  const baseSpacesAnchor = baseSpaceRows[0]?.launch ?? null;
  const baseSpaces = useMemo(
    () => (baseSpacesAnchor ? buildLiveSpaces(baseSpacesAnchor) : null),
    [baseSpacesAnchor]
  );
  const baseLiveCount = useMemo(
    () => baseGlobalRooms.reduce((s, r) => s + r.listeners, 0),
    [baseGlobalRooms]
  );
  // ⌘K / Ctrl+K — the search field advertises the shortcut with keycap
  // chips, but only pages that register their own searchInputRef (the
  // Terminal) ever bound a listener. Shell-level fallback: focus the base
  // bar's input on every page that registered no ref of its own. Same
  // handler grammar as LaunchpadPageLayout's Terminal binding.
  const baseSearchRef = useRef<HTMLInputElement>(null);
  const hasPageSearchRef = !!slots?.searchInputRef;
  const barHidden = !!slots?.hidden;
  useEffect(() => {
    if (hasPageSearchRef || barHidden) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        baseSearchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasPageSearchRef, barHidden]);
  const baseTrendingSlot = (
    <TopRailCategoryDropdown
      value={baseCategory}
      onChange={(c) => {
        if (c === "predictions") {
          router.push("/launchpad?tab=predictions");
          return;
        }
        setBaseCategory(c);
        // No carousel on this page to re-theme — act like the Terminal by
        // going there (its rail picks the selection up from the store).
        if (getRailMountCount() === 0) router.push("/launchpad");
      }}
    />
  );
  if (slots?.hidden) return null;
  return (
    // Round 32 (amendment): the platform bar is FIXED on scroll app-wide —
    // sticky at the top of the scroll flow with the page content sliding
    // beneath it (the SigmaTopBar plate is opaque #0e100e, so nothing
    // ghosts through). z-50 clears page-level sticky chrome (the Terminal
    // row-2 header is z-40 and offsets itself below this bar). Both mount
    // flavors stick: AppShell's above-the-row fullBleed mount AND the
    // preview shells' in-main mount (its -mt-4 just parks it flush before
    // sticking).
    <div
      className={
        fullBleed
          ? "sticky top-0 z-50 hidden lg:block"
          : "sticky top-0 z-50 hidden lg:block -mx-4 lg:-mt-4 mb-3"
      }
      data-testid="shell-top-bar"
      // Hover/focus warming for Go Live — delegated here because the button
      // lives inside the shared SigmaTopBar kit (see warmFromEvent above).
      // Both events bubble, so the wrapper is a valid place to hear them.
      onPointerOver={(e) => {
        if (e.pointerType === "touch") return;
        warmFromEvent(e.target);
      }}
      onFocus={(e) => warmFromEvent(e.target)}
    >
      <SigmaTopBar
        search={slots?.search}
        onSearchChange={slots?.onSearchChange}
        // Unwired pages: Enter routes to the global /search (the old
        // CommunitiesTopBar behavior, upgraded to carry the query).
        onSearchSubmit={
          slots?.onSearchChange
            ? undefined
            : (q) =>
                router.push(
                  q.trim()
                    ? `/search?q=${encodeURIComponent(q.trim())}`
                    : "/search"
                )
        }
        searchInputRef={slots?.searchInputRef ?? baseSearchRef}
        // Cold deep links (shared URL opened in a fresh tab) have nothing to
        // pop — history.back() would be a silent no-op, so fall back to the
        // app root instead of leaving a dead button.
        onBack={
          slots?.onBack ??
          (() => {
            if (typeof window !== "undefined" && window.history.length > 1) {
              window.history.back();
              return;
            }
            router.push("/");
          })
        }
        watchlist={slots?.watchlist ?? baseWatchlist}
        trendingSlot={slots?.trendingSlot ?? baseTrendingSlot}
        onBoost={
          slots?.onBoost ??
          (() =>
            boostSurface.open((close) => (
              <TakeoverChunkBoundary
                fallback={
                  <ChunkErrorPanel label="Dex Boosts" onClose={close} />
                }
              >
                <DockTakeoverFrame label="Dex Boosts" onClose={close}>
                  <PurchaseDexBoostsInline
                    open
                    onClose={close}
                    variant="inline"
                  />
                </DockTakeoverFrame>
              </TakeoverChunkBoundary>
            )))
        }
        liveSpacesCount={slots?.liveSpacesCount ?? baseLiveCount}
        onLiveSpaces={
          slots?.onLiveSpaces ?? (() => setBaseSpacesOpen((v) => !v))
        }
        liveSpacesButtonRef={slots?.liveSpacesButtonRef ?? baseSpacesBtnRef}
        onGoLive={slots?.onGoLive ?? goLive}
      />
      {/* Base global Live Spaces dropdown — only when the page didn't
          register its own handler (the Terminal/TradeViewV2 mount their
          own scoped drawers). A room click hands off to the app-wide
          LiveRoomController: dock takeover where a dock column exists,
          modal fallback everywhere else. */}
      {!slots?.onLiveSpaces && baseSpacesAnchor && baseSpaces && (
        <LiveSpacesDrawer
          open={baseSpacesOpen}
          onClose={() => setBaseSpacesOpen(false)}
          ticker={baseSpacesAnchor.ticker}
          spaces={baseSpaces}
          globalRooms={baseGlobalRooms}
          anchorRef={baseSpacesBtnRef}
          onJoin={(room) => {
            setBaseSpacesOpen(false);
            openRoom(room.streamId ?? `space-${room.handle}`, {
              surface: "dock",
              meta: {
                title: `@${room.handle}'s space`,
                hostName: room.displayName ?? room.handle,
                hostUsername: room.handle,
                hostAvatarUrl: room.avatarUrl ?? null,
                listenerCount: room.listeners,
              },
            });
          }}
          onCreate={() => {
            // Same rule as the Go Live button — starting a space from the
            // drawer populates the dock where one exists rather than
            // navigating away from it.
            setBaseSpacesOpen(false);
            goLive();
          }}
        />
      )}
      {/* Default gold-Σ boost modal — mounted only while open, and only
          when the page didn't register its own onBoost handler. */}
      {/* Fallback presentation ONLY — the docked branch renders through
          setDockOverride, not here. */}
      {!slots?.onBoost && boostSurface.modalOpen && (
        <TakeoverChunkBoundary
          fallback={
            // Fixed, like the modal it replaces — an in-flow fallback here
            // would land inside the sticky bar and shove the header around.
            <div className="fixed inset-0 z-[120] flex items-center justify-center p-6">
              <button
                type="button"
                aria-label="Close Dex Boosts"
                onClick={boostSurface.close}
                className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm"
              />
              <div className="relative w-full max-w-[420px]">
                <ChunkErrorPanel
                  label="Dex Boosts"
                  onClose={boostSurface.close}
                  compact
                />
              </div>
            </div>
          }
        >
          <PurchaseDexBoostsOverlay open onClose={boostSurface.close} />
        </TakeoverChunkBoundary>
      )}
    </div>
  );
}
