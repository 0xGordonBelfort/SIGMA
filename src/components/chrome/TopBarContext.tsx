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
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { useRouter } from "next/navigation";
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
import { GoLiveDockView } from "@/components/dock/GoLiveDockView";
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
import { PurchaseDexBoostsModal } from "@/components/launchpad/PurchaseDexBoostsModal";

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
      router.push("/streams/new");
      return;
    }
    goLiveSurface.open((close) => <GoLiveDockView onClose={close} />);
  };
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
              <DockTakeoverFrame label="Dex Boosts" onClose={close}>
                <PurchaseDexBoostsModal open onClose={close} variant="inline" />
              </DockTakeoverFrame>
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
        <PurchaseDexBoostsModal
          open
          onClose={boostSurface.close}
        />
      )}
    </div>
  );
}
