"use client";

// Client wrapper that owns the compose-modal state and renders the
// LeftSidebar (desktop), BottomMobileNav (mobile), MobileTopBar (mobile-
// only header), MobileNavDrawer (mobile-only slide-in nav), and the
// CreatePostModal. Desktop layout (lg+) is intentionally unchanged.
import { useState } from "react";
import { usePathname } from "next/navigation";
import { LeftSidebar } from "./LeftSidebar";
import { RightSidebar } from "./RightSidebar";
import { BottomMobileNav } from "./BottomMobileNav";
import { MobileTopBar } from "./MobileTopBar";
import { MobileNavDrawer } from "./MobileNavDrawer";
import { NavDrawerProvider } from "./NavDrawerContext";
import { MiniLiveProvider } from "./MiniLiveContext";
import {
  RightRailOverrideProvider,
  useRightRailOverride,
} from "./RightRailOverrideContext";
import { DesktopLiveRoomModal } from "./DesktopLiveRoomModal";
import { ComposeFab } from "./ComposeFab";
import { CreatePostModal } from "@/components/post/CreatePostModal";
import { CoHostInviteToast } from "@/components/stream/CoHostInviteToast";
import { FollowFounderBanner } from "@/components/onboarding/FollowFounderBanner";
import {
  QuoteComposeProvider,
  type QuoteCompose,
} from "@/components/post/QuoteComposeContext";
import type { PostCardData } from "@/components/post/PostCard";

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

  return (
    <QuoteComposeProvider value={quoteCtx}>
      <NavDrawerProvider value={{ openDrawer: () => setDrawerOpen(true) }}>
      <MiniLiveProvider>
      <RightRailOverrideProvider>
      <div className="min-h-screen flex justify-center">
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

        {/* ── MAIN CONTENT — center column ──────────────────────────
            Caps the reading column at max-w-[640px] (X/Twitter
            density). Mobile keeps `pt-[64px]` for the fixed top
            bar; on desktop the left + right sidebars own the
            chrome so the main column starts flush at the top. */}
        <main
          className={`flex-1 min-w-0 max-w-[640px] w-full px-4 pb-[calc(5rem_+_env(safe-area-inset-bottom))] lg:pb-6 lg:pt-4 lg:border-x lg:border-ink-700/60 ${
            suppressMobileTopBar ? "" : "pt-[64px]"
          }`}
        >
          <MobileTopBar onOpenDrawer={() => setDrawerOpen(true)} />
          {showFollowFounderPrompt && <FollowFounderBanner />}
          {children}
        </main>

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
        <RightRailSlot username={username} />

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

        <CreatePostModal
          open={composeOpen}
          onClose={() => {
            setComposeOpen(false);
            setQuotedPost(null);
          }}
          quotedPost={quotedPost}
        />

        {/* Global co-host invite listener — shows toast anywhere in app */}
        <CoHostInviteToast userId={userId} />

        {/* Floating compose button — fixed bottom-right on DESKTOP only.
            On mobile the bottom nav's center button (Σ) handles posting,
            so the FAB is redundant there. */}
        <div className="hidden lg:block">
          <ComposeFab onCompose={openCompose} />
        </div>

        {/* Desktop centered live-room modal — shows whenever a Live
            Space card on the Profile rail (or any other surface)
            sets `useMiniLive().modalSpaceId`. Mobile keeps the
            existing /streams/[id] full-page experience. */}
        <DesktopLiveRoomModal />
      </div>
      </RightRailOverrideProvider>
      </MiniLiveProvider>
      </NavDrawerProvider>
    </QuoteComposeProvider>
  );
}

/** Reads the optional right-rail override from context and renders it
 *  in place of the default <RightSidebar />. Kept as a thin inner
 *  component so the hook call sits inside RightRailOverrideProvider. */
function RightRailSlot({ username }: { username?: string }) {
  const { rightRail } = useRightRailOverride();
  const pathname = usePathname();
  if (rightRail) return <>{rightRail}</>;
  // Pages that ALWAYS register their own rail (via
  // useRightRailOverride) get a blank slot during the brief window
  // between first paint and useEffect-fired override registration.
  // Without this, the default RightSidebar (Trending / Who-to-follow
  // / Live Spaces) flashes for a frame on /launchpad, /dex, and
  // /prediction-markets — readable as "stale data" by users. The
  // path list mirrors the consumer set of useRightRailOverride.
  const isOverrideRoute =
    pathname === "/launchpad" ||
    pathname.startsWith("/launchpad/") ||
    pathname === "/dex" ||
    pathname.startsWith("/dex/") ||
    pathname === "/prediction-markets" ||
    pathname.startsWith("/prediction-markets/");
  if (isOverrideRoute) return null;
  return <RightSidebar currentUsername={username} />;
}
