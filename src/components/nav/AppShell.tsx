"use client";

// Client wrapper that owns the compose-modal state and renders the
// LeftSidebar (desktop), BottomMobileNav (mobile), MobileTopBar (mobile-
// only header), MobileNavDrawer (mobile-only slide-in nav), and the
// CreatePostModal. Desktop layout (lg+) is intentionally unchanged.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { LeftSidebar } from "./LeftSidebar";
import type { LinkedAccountRow } from "./AccountSwitcherFooter";
import { BottomMobileNav } from "./BottomMobileNav";
import { drawsOwnPhoneTop } from "./phoneTop";
import { MobileTopBar } from "./MobileTopBar";
import { MobileNavDrawer } from "./MobileNavDrawer";
import { NavDrawerProvider } from "./NavDrawerContext";
import { MiniLiveProvider } from "./MiniLiveContext";
import {
  LiveRoomProvider,
  LiveRoomHost,
  useLiveRoom,
} from "@/components/liveroom/LiveRoomController";
import type { PreviewCurrentUser } from "@/components/liveroom/NewLiveRoomPreview";
import {
  RightRailOverrideProvider,
  useRightRailOverride,
} from "./RightRailOverrideContext";
import { CoHostInviteToast } from "@/components/stream/CoHostInviteToast";
import { FeedbackPadHost } from "@/components/beta/FeedbackPad";
import { FollowFounderBanner } from "@/components/onboarding/FollowFounderBanner";
import {
  QuoteComposeProvider,
  type QuoteCompose,
} from "@/components/post/QuoteComposeContext";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { ThesisComposeProvider } from "@/components/thesis/ThesisComposeContext";
import { ShellTopBar, TopBarProvider } from "@/components/chrome/TopBarContext";
import { TwoToneTheme } from "@/components/chrome/TwoToneTheme";
import { useTerminalMode } from "./TerminalModeContext";
import {
  DOCK_SURFACE,
  isDockPath,
  isFixedPanePath,
  isFullWidthDockPath,
} from "@/components/dock/constants";
import {
  DockUxProvider,
  useDockUx,
  useWideDesktop,
} from "@/components/dock/DockUxContext";
import { MaxShellOrb } from "@/components/max/MaxShellOrb";
import { warmableLazy, useIdleWarm } from "@/components/dock/warmableLazy";
import {
  preloadGoLiveChunk,
  warmTopBarSurfaces,
} from "@/components/chrome/TopBarContext";
import { preloadMaxSurfaces } from "@/components/nav/LeftSidebar";
import { preloadBadgesStorefront } from "@/components/dock/BadgesDockView";
import { preloadDiamondLeaderboard } from "@/components/dock/DiamondLeaderboardDockView";
import { cn } from "@/lib/utils";
import type { PostCardData } from "@/components/post/PostCard";
import type { UserBadge } from "@/components/org/BadgeIcon";

// The compose modal is split so its (heavy) module graph — CreatePostModal
// pulls PostCard → clip editor — stays out of the shared layout chunk that
// every authed page ships. It is mounted only once composeOpen flips, and
// warmed on idle after mount so opening is instant. (The v1
// DesktopLiveRoomModal used to be split the same way; it was dead once v2
// became the app-wide room and was removed on 2026-10-19.)
//
// warmableLazy, not next/dynamic: idle-warming already removed the FETCH
// from the click, but dynamic() also charges a ~330ms Suspense hop that a
// warm chunk does not avoid. warmableLazy renders the resolved module in the
// click's own commit, which is what makes the idle warm actually pay off.
// Mechanism and measurements: warmableLazy.tsx.
const createPost = warmableLazy(
  () => import("@/components/post/CreatePostModal"),
  (m) => m.CreatePostModal
);
const CreatePostModal = createPost.Component;
const loadCreatePostModal = createPost.warm;

// DockStation pulls the dock module registry (live tokens / trending /
// live spaces content), so it's dynamic-imported like the modal above
// to keep that graph out of the shared layout chunk — it only loads on
// dock pages (see DOCK_PAGE_PREFIXES), where its column renders.
const DockStation = dynamic(
  () => import("@/components/dock/DockStation").then((m) => m.DockStation),
  { ssr: false, loading: () => null }
);

export function AppShell({
  username,
  userId,
  isAdmin,
  displayName,
  avatarUrl,
  followersCount,
  followingCount,
  points,
  perpsPoints,
  pointsMultiplier,
  diamondRank,
  diamondTotal,
  viewerBadges,
  linkedAccounts,
  embeddedWalletAddress,
  referralUrl,
  showFollowFounderPrompt,
  pathnameOverride,
  children,
}: {
  /** DEV-ONLY. Lets /preview tell the shell which real route it is standing
   *  in for, so width/banner decisions keyed on the pathname behave as they
   *  do in production. Omitted everywhere else. */
  pathnameOverride?: string;
  username: string;
  userId: string;
  isAdmin?: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  /** Mobile drawer header counters — server-rendered so they appear
   *  immediately on first paint rather than flickering in. */
  followersCount?: number;
  followingCount?: number;
  /** Engagement points balance — rendered next to the followers count
   *  in the mobile drawer header (with the parachute icon). */
  points?: number;
  /** The perps fill ledger's whole diamonds that are in `points` (before
   *  the multiplier), and the multiplier `points` was given: the same
   *  computation's figures. Handed to the rewards bus, which adds what a
   *  credit has made since: see DiamondRewards.tsx, KEPT DIAMONDS. */
  perpsPoints?: number;
  pointsMultiplier?: number;
  /** Viewer's position on the global diamond-points board, and the size of
   *  that board. Both null/0 when the ranked scan is unavailable — the nav
   *  counter then renders its total without a rank. */
  diamondRank?: number | null;
  diamondTotal?: number;
  /** Badges the viewer has earned — gold checkmark (founder / org owner),
   *  Δ org seats, Matrix seal. Rendered inline next to the display name
   *  in the mobile drawer header. Empty when the user has none. Typed via
   *  the shared UserBadge so new BadgeKind values flow through without
   *  this inline copy drifting (it previously duplicated the union). */
  viewerBadges?: UserBadge[];
  /** Linked accounts for the mobile drawer's account-switcher footer.
   *  Each entry is one row from LinkedAccount + minimal user fields. */
  // Reuses LinkedAccountRow rather than re-declaring the shape: this inline
  // copy omitted the wallet fields, so the addresses the layout now selects
  // would have been typed away in transit even though they arrive at runtime.
  linkedAccounts?: LinkedAccountRow[];
  /** Privy-provisioned embedded Solana wallet address. Threaded
   *  through to both the LeftSidebar (desktop) and MobileNavDrawer
   *  (mobile) footers, where it shows in the green-Σ wallet row.
   *  An external wallet connected via the ⋯ → Connect Wallet flow
   *  overrides this display via shared localStorage. */
  embeddedWalletAddress?: string | null;
  /** The signed-in user's shareable referral link
   *  (`${NEXT_PUBLIC_APP_URL}/signup?ref=<code>`). Threaded to the same nav
   *  footers as the wallet address, where the wallet panel renders + copies it.
   *  Null when the user has no referral code. */
  referralUrl?: string | null;
  /** Whether to render the prompt banner — set in (app)/layout.tsx */
  showFollowFounderPrompt?: boolean;
  children: React.ReactNode;
}) {
  const [composeOpen, setComposeOpen] = useState(false);
  const [quotedPost, setQuotedPost] = useState<PostCardData | null>(null);
  // Mobile-only — toggled by tapping the Sigma logo in the top bar.
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Warm EVERY click-to-open surface the shell can reach, once the main
  // thread goes idle. This is what makes warmableLazy's synchronous path the
  // normal one: hover only warms what the pointer happens to pass over (and
  // touch has no hover at all), whereas by a second after page load all of
  // these are resolved and their first click renders in one commit.
  //
  // Still off the critical path — the initial bundle does not contain them;
  // they stream in behind first paint. setTimeout fallback covers browsers
  // without requestIdleCallback (older Safari).
  //
  // ORDER IS LOAD ORDER, and the FIRST entry is a priority slot that goes
  // out alone (useIdleWarm warms it, waits for it, then releases the rest
  // together). Go Live holds that slot because it is the shell's most-
  // clicked takeover and, at 238 KB, the one most punished by sharing a
  // window with the megabyte-class CreatePost and live-room chunks: warmed
  // inside the old single burst it took 1041ms to land on
  // /preview?view=foryou, so every click before ~4.3s into the page load
  // got DockChunkSkeleton and waited. Warmed alone the same chunk takes
  // 176–200ms. Full timeline in useIdleWarm's comment.
  useIdleWarm([
    preloadGoLiveChunk, // ← priority: the Go Live composer, alone, first
    loadCreatePostModal,
    warmTopBarSurfaces, // Dex Boosts (Go Live is already resolved by here)
    preloadMaxSurfaces, // Max console AND Max modal — separate chunks
    preloadBadgesStorefront,
    preloadDiamondLeaderboard,
  ]);

  // /feed has no top bar on a phone: MobileTopBar self-suppresses there, and
  // the page's own Sigma + Tabs row was removed (founder 2026-12-22, see
  // FeedTabs). Nothing to stand clear of, so skip the 64px top padding on
  // /feed and let the page start at the top. A profile's page starts there too:
  // its cover runs up to the edge of the screen (phoneTop.ts has the list).
  /* pathnameOverride lands here too, not just on the width decision: the
     dock and fixed-pane branches are route-keyed as well, and a preview that
     was full-width but non-dock would be a THIRD layout that exists nowhere
     in production. One substitution, every route-keyed decision consistent. */
  const realPath = usePathname();
  const pathname = pathnameOverride ?? realPath;
  const suppressMobileTopBar = drawsOwnPhoneTop(pathname);
  // Docking Station pages (feed-style surfaces) get the desktop
  // three-column treatment: nav | reading-width main | 520px dock.
  // Everything else keeps today's two-column layout untouched.
  const isDockPage = isDockPath(pathname ?? "");
  // Round 33 (item 1): For You + Profile run the FIXED-PANES desktop
  // layout — the page itself never scrolls (lg+); the bar, the carousel
  // and the dock are all pinned and only the middle content region
  // scrolls in its own internal overflow-y area. Mobile is untouched
  // (every class below is lg:-scoped).
  const isFixedPane = isFixedPanePath(pathname ?? "");

  // ── Context identity ────────────────────────────────────────────────
  // These two objects are the VALUES of app-wide contexts, and PostCard —
  // which is deliberately memo()'d (PostCard.tsx:201) — consumes
  // QuoteComposeContext. A context value change re-renders every consumer
  // regardless of memo, so rebuilding these objects on each AppShell render
  // silently cancelled that memoisation for the whole feed.
  //
  // MEASURED on /preview?view=foryou at 1680px with a render counter in
  // PostCard: opening the global composer (Create → Create Post) re-rendered
  // 52 of 52 mounted PostCards, none of whose props had changed. AppShell
  // re-renders on composeOpen / quotedPost / drawerOpen / liquidityMode /
  // pathname, so every one of those was doing the same thing.
  //
  // useCallback with only setState functions in the closure ⇒ the handlers
  // are stable for the component's lifetime, so the memo objects below never
  // change identity and the feed is no longer re-rendered by shell state.
  const openCompose = useCallback(() => {
    setQuotedPost(null);
    setComposeOpen(true);
  }, []);

  const openQuoteModal = useCallback((post: PostCardData) => {
    setQuotedPost(post);
    setComposeOpen(true);
  }, []);

  const quoteCtx: QuoteCompose = useMemo(
    () => ({ openCompose, openQuoteModal }),
    [openCompose, openQuoteModal]
  );

  const navDrawerCtx = useMemo(
    () => ({ openDrawer: () => setDrawerOpen(true) }),
    []
  );

  // Liquidity mode re-skins the whole shell (nav + bottom bar + Create
  // button + accents) from green → blue via the `liquidity-theme` class.
  const { liquidityMode } = useTerminalMode();

  return (
    <QuoteComposeProvider value={quoteCtx}>
      <DiamondRewardsProvider keptIncluded={perpsPoints} keptMultiplier={pointsMultiplier}>
      {/* Create Thesis (the left-nav Create menu, and a perps fill). It owns
          its own open state, so opening it never re-renders this shell, and
          it sits inside the rewards provider: a posted thesis plays the
          diamond reward. */}
      <ThesisComposeProvider>
      {/* r28 merge: main's LiveRoomProvider (v2 app-wide live room) joins
          this branch's TopBarProvider in the provider stack. */}
      <NavDrawerProvider value={navDrawerCtx}>
      <MiniLiveProvider>
      <LiveRoomProvider>
      <RightRailOverrideProvider>
      <TopBarProvider>
      <DockUxProvider>
      <div
        className={cn(
          "min-h-screen flex justify-center",
          // Fixed-panes pages: the viewport IS the page — nothing at the
          // page level ever scrolls (probe: scrollHeight == clientHeight).
          //
          // `lg:relative` is the BACKSTOP that makes that probe true.
          // `lg:overflow-hidden` alone does not: a descendant with
          // `position:absolute` and no top/left (Tailwind's `sr-only` is
          // exactly that) resolves its containing block to the nearest
          // POSITIONED ancestor, and this whole subtree was static — so
          // those boxes anchored to the initial containing block instead,
          // escaped every overflow clip on the way up, and inflated
          // documentElement.scrollHeight to their own document offset.
          // That was the "blank gray scroll area" report: on
          // /preview?view=foryou the sr-only spans in LiveSpacesGrid pushed
          // the root scroller to 9303px against a 1000px viewport, and the
          // sticky dock (top-[60px] inside a 940px-tall parent) slid out of
          // view past ~940px of root scroll, leaving bare page background.
          // FeedTabs' scroll region carries its own `lg:relative` for the
          // same reason; this one covers every OTHER subtree on a
          // fixed-pane page (profile, and anything added later) so one
          // stray sr-only can never reintroduce a phantom page scroll.
          // Only `position:absolute` descendants are affected — `fixed`
          // ones need a transform/filter/contain ancestor, not this — and
          // `relative` with z-index:auto creates no stacking context, so
          // paint order is unchanged. lg-scoped: below lg the page still
          // scrolls normally, exactly as before.
          isFixedPane && "lg:relative lg:h-screen lg:overflow-hidden",
          liquidityMode && "liquidity-theme"
        )}
      >
        {/* ── LEFT SIDEBAR — desktop only (lg+) ─────────────────────
            Mirrors the mobile drawer's three-section structure:
            identity header (PFP + name + @handle + badges +
            Following/Followers) at the top, scrollable nav in the
            middle, Connect Wallet + diamond points pill at the
            bottom. Always sticky to the viewport so the footer
            never scrolls away. */}
                  <LeftSidebar
                    username={username}
                    displayName={displayName}
                    avatarUrl={avatarUrl}
                    isAdmin={isAdmin}
                    followersCount={followersCount}
                    followingCount={followingCount}
                    points={points}
                    diamondRank={diamondRank ?? null}
                    diamondTotal={diamondTotal ?? 0}
                    badges={viewerBadges}
                    linkedAccounts={linkedAccounts ?? []}
                    embeddedWalletAddress={embeddedWalletAddress ?? null}
                    referralUrl={referralUrl ?? null}
                  />

                  {/* ── RIGHT-OF-SIDEBAR COLUMN (round 28) ────────────────────
            The platform bar now lives ABOVE the main/dock row, so it
            spans the FULL width right of the sidebar (the user report:
            "the header only spans the middle column" — on dock pages
            the bar used to stop at the dock border, with the dock's
            sticky panels riding up beside it). TwoToneTheme rides here
            with it (global style tag, shell-level since r27). */}
                  <div
                    className={cn(
                      "flex min-w-0 flex-1 flex-col",
                      isFixedPane && "lg:min-h-0"
                    )}
                  >
                    <TwoToneTheme />
                    <ShellTopBar fullBleed />
                    <div
                      className={cn(
                        "flex min-w-0 flex-1",
                        // Fixed panes: the main/dock row is exactly the
                        // viewport minus the 60px bar; children manage
                        // their own internal overflow.
                        isFixedPane && "lg:min-h-0 lg:overflow-hidden"
                      )}
                    >
                      {/* ── MAIN CONTENT — single full-width column ───────────
            The app-wide standard layout: one full-width column to the
            right of the left nav (the Sigma Terminal layout). The width
            is fixed at SSR time — it no longer depends on any post-mount
            client state — so the layout paints correctly on first frame
            with no scrunch / reflow flash. Mobile keeps `pt-[64px]` for
            the fixed top bar. */}
                      <MainColumn
                        suppressMobileTopBar={suppressMobileTopBar}
                        showFollowFounderPrompt={showFollowFounderPrompt}
                        isDockPage={isDockPage}
                        fixedPanes={isFixedPane}
                        onOpenDrawer={() => setDrawerOpen(true)}
                        pathnameOverride={pathnameOverride}
                      >
                        {children}
                      </MainColumn>

                      {/* ── DOCKING STATION — dock pages, wide desktop only ───
            Per-account configurable module column (Live Tokens /
            Trending / Live Spaces). The inner content column is
            EXACTLY 520px (w-[544px] minus p-4/pl-2) so a docked
            live-room surface matches the phone-frame width used
            everywhere else. Sticky + self-scrolling, independent of
            the main column. Hidden below 1200px (DOCK_MIN_WIDTH_PX) — below that the
            page renders exactly as today (no mobile work here).
            1200 ≈ 76px collapsed nav + ≥580px main content + this column (the nav rides collapsed through the 1200–1440 band).
            Round 35 (item 4): always mounted — it renders null unless
            the ROUTE is a dock page OR the current PAGE requested the
            column via DockUxContext (the Terminal's cue tabs). */}
                      <DockColumn routeDock={isDockPage} />

                      {/* ── RIGHT SIDEBAR — xl+ only ──────────────────────────
            Contextual surface (trending / suggested accounts / live
            rooms / top clips) that adapts based on the current
            pathname. Only shows from xl breakpoint up so smaller
            laptops with the left sidebar still get a comfortable
            main column width.
            Pages can take over this slot via useRightRailOverride()
            (e.g. /prediction-markets's dynamic trade + stats rail).
            When no override is registered, falls back to the standard
            <RightSidebar />. */}
                      <RightRailSlot />
                    </div>
                  </div>

                  <BottomMobileNav
                    username={username}
                    avatarUrl={avatarUrl}
                    onCompose={openCompose}
                  />

                  {/* Mobile-only slide-in nav drawer — full sidebar mirror. */}
                  <MobileNavDrawer
                    open={drawerOpen}
                    onClose={() => setDrawerOpen(false)}
                    username={username}
                    displayName={displayName}
                    avatarUrl={avatarUrl}
                    isAdmin={isAdmin}
                    followersCount={followersCount ?? 0}
                    followingCount={followingCount ?? 0}
                    points={points ?? 0}
                    badges={viewerBadges ?? []}
                    linkedAccounts={linkedAccounts ?? []}
                    embeddedWalletAddress={embeddedWalletAddress ?? null}
                    referralUrl={referralUrl ?? null}
                  />

                  {/* Mount-gated on composeOpen: the modal resets its own state
            and returns null whenever `open` is false, so unmounting on
            close is behaviorally identical to the old always-mounted
            render — and keeps the dynamic chunk unloaded until the
            first compose. */}
                  {composeOpen && (
                    <CreatePostModal
                      open={composeOpen}
                      onClose={() => {
                        setComposeOpen(false);
                        setQuotedPost(null);
                      }}
                      quotedPost={quotedPost}
                    />
                  )}

                  {/* Global co-host invite listener — shows toast anywhere in app */}
                  <CoHostInviteToast userId={userId} />

                  {/* The bottom-right floating compose (Σ) FAB was removed — "Create Post"
            now lives at the top of the left-nav Create menu (same openCompose
            action). The mobile bottom-nav Σ button still handles posting. */}

        {/* v2 LIVE ROOM — the single, app-wide room. One persistent instance
            presented as a mid-screen modal, docked into the Docking Station
            column, or minimized to a floating bubble (audio keeps playing).
            Driven by useLiveRoom().openRoom() from every live-room entry
            point. */}
        <LiveRoomHost
          currentUser={
            {
              id: userId,
              username,
              displayName: displayName ?? null,
              avatarUrl: avatarUrl ?? null,
              badges: viewerBadges ?? [],
            } satisfies PreviewCurrentUser
          }
        />

        {/* Beta feedback pad: right after the room so it can read the open
            room (useLiveRoom) for each note's context, and portalled above
            every room surface. Renders nothing outside a beta build. */}
        <FeedbackPadHost username={username} />

        {/* Round 33 (items 3-6): Max's orb floats top-right in the
            header gap band on EVERY page. On dock pages (≥1200px) it
            toggles the Docking Station; everywhere else it opens the
            Max AI modal — its native job. */}
        <MaxShellOrb dockCapable={isDockPage} />
      </div>
      </DockUxProvider>
      </TopBarProvider>
      </RightRailOverrideProvider>
      </LiveRoomProvider>
      </MiniLiveProvider>
      </NavDrawerProvider>
      </ThesisComposeProvider>
      </DiamondRewardsProvider>
    </QuoteComposeProvider>
  );
}

/** Main content column. The new app-wide standard: a single FULL-WIDTH
 *  column to the right of the left nav (the Sigma Terminal layout), applied
 *  to every page. The old X-style max-w-[640px] reading cap + right sidebar
 *  are gone, so content always uses the full available width. */
function MainColumn({
  suppressMobileTopBar,
  showFollowFounderPrompt,
  isDockPage,
  fixedPanes,
  onOpenDrawer,
  pathnameOverride,
  children,
}: {
  suppressMobileTopBar: boolean;
  showFollowFounderPrompt?: boolean;
  /** DEV-ONLY, threaded from AppShell — see its own prop. */
  pathnameOverride?: string;
  /** Dock pages cap the content at an X-like reading width once the
   *  520px Docking Station column is visible (≥1200px) — the full-
   *  width feed read as too stretched next to the dock. Non-dock
   *  pages render exactly as before. */
  isDockPage?: boolean;
  /** Round 33 (item 1): fixed-panes pages get a height-constrained
   *  flex column instead of a growing one — the page content inside
   *  (FeedTabs / the profile page) pins its carousel and scrolls the
   *  region below it internally. Always paired with isDockPage (the
   *  fixed-pane pages are all dock pages). lg:-scoped; mobile keeps
   *  the normal flowing column. */
  fixedPanes?: boolean;
  onOpenDrawer: () => void;
  children: React.ReactNode;
}) {
  /* ⚠️ THE PREVIEW ROUTE NEEDS TO SAY WHICH PAGE IT IS IMPERSONATING.
     This pathname drives isFullWidthDockPath, and /communities is in the
     full-width set while /preview is not — so mounting this shell at
     /preview?view=communities handed the Communities hub the X-style 680px
     reading cap and rendered a 4-up grid at ~50px a card. Exactly the
     "scrunched layout" FULL_WIDTH_DOCK_EXACT was written for, arriving by a
     different door. Production passes nothing and keeps usePathname(). */
  const realPathname = usePathname();
  const bannerPathname = pathnameOverride ?? realPathname;
  const content = (
    <>
      {/* Not on /messages: its shell is a 100vh−60px fixed-height pane pair
          that budgets for the top bar ONLY — the banner above it would push
          the composer below the fold again. */}
      {showFollowFounderPrompt &&
        !["/messages", "/c/", "/s/", "/sq/"].some((pfx) =>
          bannerPathname?.startsWith(pfx)
        ) && (
        <FollowFounderBanner />
      )}
      {children}
    </>
  );
  return (
    <main
      className={cn(
        // NO @container here: with the container-queries plugin registered,
        // inline-size containment would make <main> the containing block for
        // every position:fixed descendant (modal backdrops, dropdown scrims)
        // — they'd anchor to the column instead of the viewport. Components
        // that need container tiers declare their own nearer wrapper.
        // The side and top paddings are 1rem, and the lg bottom padding
        // 1.5rem, TIMES `--perps-k`: the Perps page's one scale factor
        // (features/perps/pageScale.ts), which is set only while that page
        // is mounted on a window narrower than it is designed for, and is 1
        // otherwise. So on every other page these are px-4, lg:pt-4 and
        // lg:pb-6 exactly, and on Perps the whole terminal shrinks as one.
        // The phone's bottom padding clears the floating bar (BottomMobileNav:
        // 59px tall, 26px off the bottom) with room to spare, so the last row
        // of a page can be scrolled clear of the glass.
        "flex-1 min-w-0 w-full px-[calc(1rem*var(--perps-k,1))] pb-[calc(6.5rem_+_env(safe-area-inset-bottom))] lg:pt-[calc(1rem*var(--perps-k,1))] lg:border-l lg:border-ink-700/60",
        // Fixed panes: the column is exactly the row's height and never
        // scrolls itself — the page content's internal region does. The
        // lg bottom padding goes to 0 so the scroll region reaches the
        // viewport edge (its own content keeps breathing room).
        fixedPanes
          ? "lg:h-full lg:min-h-0 lg:flex lg:flex-col lg:overflow-hidden lg:pb-0"
          : "lg:pb-[calc(1.5rem*var(--perps-k,1))]",
        suppressMobileTopBar ? "" : "pt-[64px]"
      )}
    >
      <MobileTopBar onOpenDrawer={onOpenDrawer} />
      {/* Round 24/27's PLATFORM header + shell-level TwoToneTheme moved UP
          one level in round 28: they now render ABOVE this column's row (in
          AppShell's right-of-sidebar wrapper) so the bar spans main + dock
          instead of stopping at the dock border. */}
      {isDockPage ? (
        // Neutral wrapper: full width below the dock breakpoint (so
        // sub-1200px rendering is unchanged), centered reading column
        // beside the dock above it. Keep the breakpoint in sync with
        // the dock <aside> in AppShell. On fixed-panes pages it joins
        // the height chain so the page content can flex against it.
        <div
          className={cn(
            "w-full",
            // Feed-like dock pages read in the X-style 680px column beside
            // the dock; the full-width set (Communities hub + chat rooms,
            // founder 2026-08-18) keeps the whole band — dock closed means
            // truly full width, dock open just slides them left.
            !isFullWidthDockPath(bannerPathname ?? "") &&
              "min-[1200px]:max-w-[680px] min-[1200px]:mx-auto",
            fixedPanes && "lg:flex-1 lg:min-h-0 lg:flex lg:flex-col"
          )}
        >
          {content}
        </div>
      ) : (
        content
      )}
    </main>
  );
}

/** The Docking Station column. The <aside> always renders on dock
 *  pages (CSS-hidden below 1200px) so the three-column layout is
 *  stable from first paint, but DockStation itself only mounts once
 *  the viewport is actually wide enough — sub-1200px visitors never
 *  download the dock module chunk or fetch /api/me/dock. */
export function DockColumn({
  routeDock = false,
}: {
  /** True when the ROUTE is a DOCK_PAGE_PREFIXES page. Pages can also
   *  request the column at runtime via DockUxContext.setPageDock (round
   *  35 — the Terminal's cue tabs); either flag mounts it. */
  routeDock?: boolean;
}) {
  // Shared dock-breakpoint gate (was a local matchMedia — round 35 DRY;
  // ≥1200px since founder 2026-08-27, see DOCK_MIN_WIDTH_PX).
  const wideDesktop = useWideDesktop();
  const asideRef = useRef<HTMLElement | null>(null);
  const { registerDockSlot, roomId, surface } = useLiveRoom();
  const { dockExtended, pageDock, dockOverride, pageDockOverlay } = useDockUx();
  const showColumn = routeDock || pageDock;
  // Register this column as the "open-in-dock" surface target — but only while
  // the dock is actually visible (≥1200px + mounted). When it isn't, the
  // controller falls back to the modal surface so a docked room is never
  // stranded.
  useEffect(() => {
    registerDockSlot(wideDesktop && showColumn ? asideRef.current : null);
    return () => registerDockSlot(null);
  }, [registerDockSlot, wideDesktop, showColumn]);
  // When a live room is docked, LiveRoomHost renders it (fixed) over this
  // column — hide the module stack behind it so the room "populates the entire
  // docking station". Hide with CSS (not unmount) so DockStation keeps its
  // config + doesn't refetch /api/me/dock (nor flash) on every minimize/restore.
  const dockRoomActive = roomId != null && surface === "dock";
  // Round 33 (item 4): the Max orb retracts/extends the column. A docked
  // live room forces it open — LiveRoomHost positions a fixed overlay over
  // this aside's rect, so retracting underneath would strand the room.
  const showExtended = dockExtended || dockRoomActive;
  /* ── OVERLAY MODE (founder 2026-10-11, /diamonds) ───────────────────
     "When opened, it extends with a soft gradient blur over the middle
     column instead of scrunching the layout."

     Default behaviour is a REFLOW: the aside is a flex sibling of <main>
     with shrink-0, so 544px comes straight out of the middle column. That
     is right for the feed-shaped pages and wrong for a marketplace board
     authored at 1600px. In overlay mode the aside keeps zero width and the
     panel floats over the column instead.

     ⚠️ A DOCKED LIVE ROOM MUST KEEP THE REFLOW. LiveRoomHost positions a
     fixed surface over this aside's MEASURED rect; an aside collapsed to
     w-0 strands the room at zero width. */
  const overlayMode = pageDockOverlay && !dockRoomActive;
  // Neither the route nor the page wants the column here (after hooks —
  // registration above must keep running for cleanups).
  if (!showColumn) return null;
  return (
    <aside
      ref={asideRef}
      data-testid="dock-column"
      data-dock-extended={showExtended ? "true" : "false"}
      // Round 30 (item 1): the column sits UNDER the 60px shell bar (r28
      // layout), so h-screen overflowed the page by exactly 60px — the
      // "page scrolls because of the dock" report. Height accounts for the
      // bar; the shell inside clamps to min(910px, what fits).
      // Round 32 (amendment): the shell bar is FIXED now (sticky, never
      // scrolls away), so the column pins BELOW it (top-[60px]) — its
      // 100vh-60px height then fits the remaining viewport exactly.
      // Round 33 (item 4): the aside is the RETRACT tween — width 544↔0
      // over ~300ms (the RightRailSlot drawer recipe: fixed-width inner
      // box, overflow-hidden outer, so module content never reflows
      // mid-slide; the main column + carousel DO reflow wider, which is
      // the point). DockStation stays MOUNTED while retracted, so band
      // snap + per-module scroll state survive toggle cycles.
      // Founder 2026-08-09 (Live Spaces report): the column must NOT change
      // width when a room docks — the earlier hug-the-scaled-room width made
      // the whole feed reflow on join. It stays the full 544px and
      // LiveRoomHost centers the height-scaled room inside it.
      className={cn(
        "hidden min-[1200px]:block shrink-0 sticky top-[60px] h-[calc(100vh-60px)]",
        "transition-[width] duration-300 ease-out",
        // ⚠️ DO NOT ADD `relative` HERE. `cn` is twMerge, and `relative`
        // and `sticky` are the same conflict group — the later class wins
        // and the `sticky top-[60px]` above is silently DELETED. `top-60px`
        // then stops being a sticky threshold and becomes a 60px downward
        // OFFSET: the panel renders 60px low and its h-[calc(100vh-60px)]
        // box hangs past the bottom of this lg:overflow-hidden row, clipping
        // the dock shell. `sticky` is already a positioned value, so it
        // already provides the containing block the absolute children need.
        //
        // ⚠️ THE z-INDEX GOES HERE, not on the inner box, and that is safe:
        // `position: sticky` ALREADY makes this element a stacking context
        // regardless of z-index, so DockStation's z-[100] picker is scoped
        // inside it either way and nothing is newly clamped. Without a
        // z-index the aside participates at `auto`, and the whole overlay
        // drops behind every z-10+ element in the middle column. z-40 sits
        // above the page chrome and below the modal band.
        overlayMode
          ? "z-40 w-0 overflow-visible"
          : cn("overflow-hidden", showExtended ? "w-[544px]" : "w-0")
      )}
    >
      {/* The feathered scrim — the "soft gradient blur over the middle
          column". A pointer-events-none sibling UNDER the panel (z-[34] to
          its z-[35]) so the column stays readable as it passes beneath and
          the panel does not appear to float on a hard edge. Only in overlay
          mode, and only while open. */}
      {overlayMode && showExtended && (
        <div
          aria-hidden
          className="pointer-events-none absolute right-0 top-0 z-0 h-full w-[680px] backdrop-blur-[6px]"
          style={{
            // One gradient drives BOTH the tint and the blur falloff, so the
            // feather cannot disagree with itself: transparent at the far
            // left, fully covering under the panel.
            background:
              "linear-gradient(to right, rgba(14,16,14,0) 0%, rgba(14,16,14,0.45) 42%, rgba(14,16,14,0.88) 72%, rgba(14,16,14,0.96) 100%)",
            WebkitMaskImage:
              "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 55%)",
            maskImage:
              "linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 55%)",
          }}
        />
      )}
      {/* Inner box: the column's old chrome (padding + left border +
          internal scroll) at a FIXED 544px, plus a transform tween that
          shrinks it toward the TOP-RIGHT — i.e. toward the orb — while
          the width clips. */}
      <div
        className={cn(
          "h-full w-[544px] overflow-y-auto p-4 pl-2 border-l border-ink-700/60",
          "origin-top-right transition-[transform,opacity] duration-300 ease-out",
          // ⚠️ `overflow-hidden` ON THE ASIDE IS THE ONLY THING MAKING THE
          // RETRACTED BOX UN-HIT-TESTABLE — it is opacity-0, not display:none.
          // Overlay mode drops that, so the box must be explicitly inert when
          // closed or it leaves an invisible click-and-wheel sink over the
          // right third of the middle column.
          overlayMode &&
            cn(
              "absolute right-0 top-0 z-[1]",
              !showExtended && "pointer-events-none invisible"
            ),
          // Round 34 (item 1): NO transform classes at rest — an identity
          // transform still makes this wrapper the containing block for
          // fixed-position descendants (it localized the ＋ dropdown's
          // old click-away backdrop to the dock column). `transform:none`
          // ⇄ translate/scale still tweens fine.
          showExtended
            ? "opacity-100"
            : "translate-x-10 -translate-y-3 scale-90 opacity-0"
        )}
      >
      {wideDesktop && (
        // Round 29 (ws6, user): the dock is the LOCKED 520×910 modal-parity
        // shell — exactly 520 wide × 910 tall, rounded-24 bordered like the
        // live/clips modals, its modules scrolling INSIDE — instead of the
        // old full-height open column. max-h guards short viewports (the
        // shell shrinks rather than clipping the page). The docked live
        // room still hides the module stack exactly as before.
        <div className={dockRoomActive ? "hidden" : undefined}>
          <div
            data-testid="dock-shell"
            // min(910, viewport − bar 60 − aside padding 32): 910 is the
            // locked target on tall viewports; shorter screens shrink the
            // shell instead of scrolling the page (round 30, item 1).
            //
            // The fill is DOCK_SURFACE — the 404 Collections cards' own tone
            // (see dock/constants.ts for why it is this class and why it is
            // opaque). It replaced `bg-ink-900/80`, whose alpha slipped
            // TwoToneTheme's remap and left the dock a step lighter and
            // bluer than every themed card on the page.
            className={cn(
              "h-[min(910px,calc(100vh-92px))] w-[520px] rounded-[16px] border border-ink-700 shadow-[0_28px_70px_-30px_rgba(0,0,0,0.9)] backdrop-blur-sm",
              DOCK_SURFACE,
              // Horizontal padding is untouched. The VERTICAL padding is
              // dropped for a semi-view: that view is a fixed-height column
              // sized to this box, so 12px top + 12px bottom was 24px the
              // ticket could not use and the chart/engagement stack was
              // paying for. The module stack keeps its cushion.
              dockOverride != null ? "px-3 py-0" : "p-3",
              // The MODULE STACK scrolls — it is an arbitrary, user-ordered
              // list and always has. A SEMI-EXPANDED view does not: it is a
              // fixed-height flex column sized to this shell by
              // useDockFrameHeight, so anything that overflows it is a
              // layout bug that scrolling would hide rather than fix.
              // Pinning it to overflow-hidden while an override is mounted
              // is what makes "no scrolling" a property of the view instead
              // of a coincidence of the current viewport.
              dockOverride != null ? "overflow-hidden" : "overflow-y-auto"
            )}
          >
            {/* Round 35 (item 4): a page-owned SEMI-EXPANDED view (the
                in-dock ticket) replaces the module stack while set. The
                stack stays MOUNTED (CSS-hidden) so its module scroll /
                config state survives selecting + deselecting cards. */}
            <div className={dockOverride != null ? "hidden" : undefined}>
              <DockStation />
            </div>
            {dockOverride != null && (
              // h-full/min-h-0: the shell is the fixed-height box — an
              // auto-height host collapses every h-full panel inside it
              // (natural-height content overflowing the shell is what
              // clipped the leaderboard's dev-wallet footer).
              <div data-testid="dock-semi-view" className="h-full min-h-0">
                {dockOverride}
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </aside>
  );
}

/** Right-rail slot. The default X-style right sidebar (Trending /
 *  Who-to-follow / Live Spaces) has been REMOVED app-wide — the new
 *  standard layout is the left nav + a single full-width main column
 *  (the Sigma Terminal layout). Pages can still mount a purpose-built
 *  rail via useRightRailOverride() (e.g. the Sigma Terminal create
 *  preview / the Predictions trade rail); when none is registered the
 *  slot renders nothing. */
/** Round 29 (ws3): override rails are hidden by default behind a slim
 *  edge toggle. Clicking it slides the rail out/in (~300ms) via the
 *  animatable 0fr↔1fr grid-track trick (works for any rail width); the
 *  open state lives in RightRailOverrideContext so pages can adapt
 *  (e.g. the Terminal cue grids drop 5→4 per row while it's out). */
export function RightRailSlot() {
  const { rightRail, railOpen, setRailOpen } = useRightRailOverride();
  if (!rightRail) return null;
  return (
    <div className="hidden xl:flex shrink-0 items-stretch">
      {/* Slim edge toggle — a vertical grab tab, sticky mid-viewport. */}
      <button
        type="button"
        onClick={() => setRailOpen(!railOpen)}
        aria-label={railOpen ? "Hide right rail" : "Show right rail"}
        aria-expanded={railOpen}
        data-testid="right-rail-toggle"
        className="sticky top-1/2 z-40 h-16 w-4 shrink-0 -translate-y-1/2 self-start rounded-l-lg border border-r-0 border-ink-700 bg-ink-800 text-ink-400 transition-colors hover:bg-ink-700 hover:text-white"
      >
        <span className="text-[10px] leading-none" aria-hidden>
          {railOpen ? "›" : "‹"}
        </span>
      </button>
      <div
        data-testid="right-rail-drawer"
        data-open={railOpen ? "true" : "false"}
        // Explicit width tween (every registered rail is the standard
        // 432px column) — fr-track tricks contribute no width inside a
        // flex row. The inner box stays 432 so content never reflows
        // mid-slide; overflow-hidden clips it while closed/animating.
        className={cn(
          "overflow-hidden transition-[width] duration-300 ease-out",
          railOpen ? "w-[432px]" : "w-0"
        )}
      >
        <div className="w-[432px]">{rightRail}</div>
      </div>
    </div>
  );
}
