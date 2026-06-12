"use client";

// Client wrapper that owns the compose-modal state and renders the
// LeftSidebar (desktop), BottomMobileNav (mobile), MobileTopBar (mobile-
// only header), MobileNavDrawer (mobile-only slide-in nav), and the
// CreatePostModal. Desktop layout (lg+) is intentionally unchanged.
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { LeftSidebar } from "./LeftSidebar";
import { BottomMobileNav } from "./BottomMobileNav";
import { MobileTopBar } from "./MobileTopBar";
import { MobileNavDrawer } from "./MobileNavDrawer";
import { NavDrawerProvider } from "./NavDrawerContext";
import { MiniLiveProvider, useMiniLive } from "./MiniLiveContext";
import {
  RightRailOverrideProvider,
  useRightRailOverride,
} from "./RightRailOverrideContext";
import { ComposeFab } from "./ComposeFab";
import { CoHostInviteToast } from "@/components/stream/CoHostInviteToast";
import { FollowFounderBanner } from "@/components/onboarding/FollowFounderBanner";
import {
  QuoteComposeProvider,
  type QuoteCompose,
} from "@/components/post/QuoteComposeContext";
import { DiamondRewardsProvider } from "@/components/rewards/DiamondRewards";
import { useTerminalMode } from "./TerminalModeContext";
import { cn } from "@/lib/utils";
import type { PostCardData } from "@/components/post/PostCard";

// Both modals are dynamic-imported so their (heavy) module graphs —
// CreatePostModal pulls PostCard → clip editor, DesktopLiveRoomModal
// pulls the live-room stack — stay out of the shared layout chunk that
// every authed page ships. They're mounted only once their open flag
// flips (composeOpen / modalSpaceId below), and the shared loaders are
// warmed on idle after mount so opening still feels instant.
const loadCreatePostModal = () => import("@/components/post/CreatePostModal");
const CreatePostModal = dynamic(
  () => loadCreatePostModal().then((m) => m.CreatePostModal),
  { ssr: false, loading: () => null }
);
const loadDesktopLiveRoomModal = () => import("./DesktopLiveRoomModal");
const DesktopLiveRoomModal = dynamic(
  () => loadDesktopLiveRoomModal().then((m) => m.DesktopLiveRoomModal),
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
  viewerBadges,
  linkedAccounts,
  embeddedWalletAddress,
  showFollowFounderPrompt,
  children,
}: {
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
  /** Badges the viewer has earned — gold checkmark (founder) +
   *  affiliate org badges. Rendered inline next to the display name
   *  in the mobile drawer header. Empty when the user has none. */
  viewerBadges?: {
    kind?: "ORG" | "FOUNDER";
    orgSlug: string;
    orgName: string;
    badgeUrl: string | null;
    goldCheck?: boolean;
  }[];
  /** Linked accounts for the mobile drawer's account-switcher footer.
   *  Each entry is one row from LinkedAccount + minimal user fields. */
  linkedAccounts?: {
    id: string;
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    };
  }[];
  /** Privy-provisioned embedded Solana wallet address. Threaded
   *  through to both the LeftSidebar (desktop) and MobileNavDrawer
   *  (mobile) footers, where it shows in the green-Σ wallet row.
   *  An external wallet connected via the ⋯ → Connect Wallet flow
   *  overrides this display via shared localStorage. */
  embeddedWalletAddress?: string | null;
  /** Whether to render the prompt banner — set in (app)/layout.tsx */
  showFollowFounderPrompt?: boolean;
  children: React.ReactNode;
}) {
  const [composeOpen, setComposeOpen] = useState(false);
  const [quotedPost, setQuotedPost] = useState<PostCardData | null>(null);
  // Mobile-only — toggled by tapping the Sigma logo in the top bar.
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Warm both modal chunks once the main thread goes idle so the
  // compose button / live cards open without a perceptible fetch
  // delay despite the dynamic imports above. setTimeout fallback
  // covers browsers without requestIdleCallback (older Safari).
  useEffect(() => {
    const prefetch = () => {
      void loadCreatePostModal();
      void loadDesktopLiveRoomModal();
    };
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(prefetch);
      return () => cancelIdleCallback(id);
    }
    const t = setTimeout(prefetch, 1500);
    return () => clearTimeout(t);
  }, []);

  // /feed renders its own combined Sigma + Tabs sticky row inside
  // FeedTabs, so MobileTopBar self-suppresses there. Mirror that here:
  // skip the 64px top padding on /feed so the page doesn't gap.
  const pathname = usePathname();
  const suppressMobileTopBar = pathname === "/feed";

  function openCompose() {
    setQuotedPost(null);
    setComposeOpen(true);
  }

  const quoteCtx: QuoteCompose = {
    openQuoteModal: (post) => {
      setQuotedPost(post);
      setComposeOpen(true);
    },
  };

  // Liquidity mode re-skins the whole shell (nav + bottom bar + Create
  // button + accents) from green → blue via the `liquidity-theme` class.
  const { liquidityMode } = useTerminalMode();

  return (
    <QuoteComposeProvider value={quoteCtx}>
      <DiamondRewardsProvider>
      <NavDrawerProvider value={{ openDrawer: () => setDrawerOpen(true) }}>
      <MiniLiveProvider>
      <RightRailOverrideProvider>
      <div
        className={cn(
          "min-h-screen flex justify-center",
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
          badges={viewerBadges}
          linkedAccounts={linkedAccounts ?? []}
          embeddedWalletAddress={embeddedWalletAddress ?? null}
        />

        {/* ── MAIN CONTENT — single full-width column ───────────────
            The app-wide standard layout: one full-width column to the
            right of the left nav (the Sigma Terminal layout). The width
            is fixed at SSR time — it no longer depends on any post-mount
            client state — so the layout paints correctly on first frame
            with no scrunch / reflow flash. Mobile keeps `pt-[64px]` for
            the fixed top bar. */}
        <MainColumn
          suppressMobileTopBar={suppressMobileTopBar}
          showFollowFounderPrompt={showFollowFounderPrompt}
          onOpenDrawer={() => setDrawerOpen(true)}
        >
          {children}
        </MainColumn>

        {/* ── RIGHT SIDEBAR — xl+ only ──────────────────────────────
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

        <BottomMobileNav username={username} onCompose={openCompose} />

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

        {/* Floating compose button — fixed bottom-right on DESKTOP only.
            On mobile the bottom nav's center button (Σ) handles posting,
            so the FAB is redundant there. Hidden in wideMode (e.g. the
            Create New Coin view) so it doesn't float over the form. */}
        <ComposeFabSlot onCompose={openCompose} />

        {/* Desktop centered live-room modal — shows whenever a Live
            Space card on the Profile rail (or any other surface)
            sets `useMiniLive().modalSpaceId`. Mobile keeps the
            existing /streams/[id] full-page experience. */}
        <DesktopLiveRoomModalSlot />
      </div>
      </RightRailOverrideProvider>
      </MiniLiveProvider>
      </NavDrawerProvider>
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
  onOpenDrawer,
  children,
}: {
  suppressMobileTopBar: boolean;
  showFollowFounderPrompt?: boolean;
  onOpenDrawer: () => void;
  children: React.ReactNode;
}) {
  return (
    <main
      className={`flex-1 min-w-0 w-full px-4 pb-[calc(5rem_+_env(safe-area-inset-bottom))] lg:pb-6 lg:pt-4 lg:border-l lg:border-ink-700/60 ${
        suppressMobileTopBar ? "" : "pt-[64px]"
      }`}
    >
      <MobileTopBar onOpenDrawer={onOpenDrawer} />
      {showFollowFounderPrompt && <FollowFounderBanner />}
      {children}
    </main>
  );
}

/** Mount-gates the dynamic DesktopLiveRoomModal on `modalSpaceId` so
 *  its chunk stays out of the initial render path. Mirrors the first
 *  check of the modal's own memoized Gate (which still handles
 *  unresolvable ids), so rendered output is identical. */
function DesktopLiveRoomModalSlot() {
  const { modalSpaceId } = useMiniLive();
  if (!modalSpaceId) return null;
  return <DesktopLiveRoomModal />;
}

/** Desktop-only floating compose FAB, hidden when wideMode is active. */
function ComposeFabSlot({ onCompose }: { onCompose: () => void }) {
  const { wideMode } = useRightRailOverride();
  if (wideMode) return null;
  return (
    <div className="hidden lg:block">
      <ComposeFab onCompose={onCompose} />
    </div>
  );
}

/** Right-rail slot. The default X-style right sidebar (Trending /
 *  Who-to-follow / Live Spaces) has been REMOVED app-wide — the new
 *  standard layout is the left nav + a single full-width main column
 *  (the Sigma Terminal layout). Pages can still mount a purpose-built
 *  rail via useRightRailOverride() (e.g. the Sigma Terminal create
 *  preview / the Predictions trade rail); when none is registered the
 *  slot renders nothing. */
function RightRailSlot() {
  const { rightRail } = useRightRailOverride();
  if (rightRail) return <>{rightRail}</>;
  return null;
}
