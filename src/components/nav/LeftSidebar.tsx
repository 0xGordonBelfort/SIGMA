"use client";

// Desktop left sidebar (lg+ only). Mirrors the structure of
// MobileNavDrawer exactly so the desktop and mobile chrome read as
// the same component family:
//
//   ┌──────────────────────┐
//   │ HEADER (shrink-0)    │  identity tile — PFP, display name,
//   │  • PFP + name        │  @handle, badges, Following/Followers
//   │  • @handle + badges  │
//   │  • Following / Foll. │
//   ├──────────────────────┤
//   │ NAV (flex-1, scroll) │  link list — scrolls when it overflows
//   │  • For You           │
//   │  • Search            │
//   │  • Notifications     │
//   │  • …                 │
//   ├──────────────────────┤
//   │ FOOTER (shrink-0)    │  Connect Wallet + parachute points pill
//   │  • Connect Wallet    │
//   │  • 💎 points pill    │
//   └──────────────────────┘

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useState } from "react";
import { MaxAvatar } from "@/components/max/MaxAvatar";
import { MaxAIModal } from "@/components/max/MaxAIModal";
import {
  Home,
  User,
  Users,
  Bookmark,
  Mic,
  PenSquare,
  Settings,
  Building2,
  BarChart3,
  Bell,
  Mail,
  ArrowLeftRight,
  Shirt,
  TrendingUp,
  Rocket,
  Film,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import {
  UnreadBadge,
  useUnreadNotifications,
} from "@/components/notifications/UnreadBadge";
import {
  AccountSwitcherFooter,
  type LinkedAccountRow,
} from "@/components/nav/AccountSwitcherFooter";
import { cn } from "@/lib/utils";

interface LeftSidebarProps {
  username: string;
  /** Display name shown above the @handle in the identity header */
  displayName?: string | null;
  /** Profile photo URL — falls back to letter placeholder if null */
  avatarUrl?: string | null;
  isAdmin?: boolean;
  /** Server-rendered counts so the header lands fully populated on
   *  first paint instead of flashing zeroes. */
  followersCount?: number;
  followingCount?: number;
  /** Engagement points balance — rendered as a green diamond pill in
   *  the bottom-right of the footer (inside AccountSwitcherFooter). */
  points?: number;
  /** Badges the viewer has earned — only rendered when non-empty.
   *  Founders get a gold-check entry; active org members get one
   *  entry per active org membership. */
  badges?: UserBadge[];
  /** Linked accounts — one entry per account this user has linked
   *  via "Add another account". Tapping an avatar in the footer
   *  switches the active session to that account. Same prop the
   *  mobile drawer takes; AppShell threads the same value into both. */
  linkedAccounts?: LinkedAccountRow[];
  /** Privy-provisioned embedded Solana wallet address. Shown by
   *  default in the bottom-left wallet row of the footer; an
   *  externally-connected wallet (Connect Wallet flow) overrides it
   *  via localStorage in `<AccountSwitcherFooter>`. */
  embeddedWalletAddress?: string | null;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badge?: "coming-soon";
  /** When true, decorate the icon with the unread-notifications badge. */
  showUnread?: boolean;
}

export function LeftSidebar({
  username,
  displayName,
  avatarUrl,
  isAdmin,
  followersCount = 0,
  followingCount = 0,
  points = 0,
  badges = [],
  linkedAccounts = [],
  embeddedWalletAddress = null,
}: LeftSidebarProps) {
  const pathname = usePathname();
  const unread = useUnreadNotifications();
  // Max AI modal — opened from the dedicated "Max AI" nav row
  // below Clips. Behaves like a route in the user's mental model
  // (item in the sidebar, active glow when open) but renders as
  // an overlay rather than navigating.
  const [maxOpen, setMaxOpen] = useState(false);

  const items: NavItem[] = [
    { href: "/feed", label: "For You", icon: Home },
    // Search intentionally OMITTED — there's a dedicated search bar in
    // the AccountSwitcherFooter at the bottom of this sidebar. A
    // duplicate nav entry would compete with that input for the same
    // job. Reach the same flow by typing into the footer search.
    {
      href: "/notifications",
      label: "Notifications",
      icon: Bell,
      showUnread: true,
    },
    { href: `/profile/${username}`, label: "Profile", icon: User },
    // "Live" — uses the microphone glyph (was Radio). Same icon as
    // the Go Live CTA on the /streams page, so the audience sees one
    // consistent symbol from the sidebar entry through to the page
    // header through to the on-air affordance.
    { href: "/streams", label: "Live", icon: Mic },
    { href: "/clips", label: "Clips", icon: Film },
    // Stream Setup intentionally NOT in the sidebar — it's a
    // settings sub-section, reachable via Settings → Stream Setup
    // (collapsible). Putting it in the nav would duplicate
    // navigation for the same content.
    { href: "/communities", label: "Communities", icon: Users },
    { href: "/bookmarks", label: "Bookmarks", icon: Bookmark },
    { href: "/orgs", label: "Organizations", icon: Building2 },
    { href: "/studio", label: "Creator Studio", icon: PenSquare },
    { href: "/messages", label: "Direct Messages", icon: Mail },
    // Points Parlor intentionally OMITTED — the glowing green PTS pill
    // in the footer opens the Parlor in a modal. Direct route still
    // works for deep-linking, just not surfaced in the sidebar.
    { href: "/merch", label: "Merch Store", icon: Shirt },
    { href: "/pump-max", label: "Pump Max", icon: Rocket },
    {
      href: "/dex",
      label: "DEX",
      icon: ArrowLeftRight,
      badge: "coming-soon",
    },
    {
      href: "/prediction-markets",
      label: "Prediction Markets",
      icon: TrendingUp,
      badge: "coming-soon",
    },
    ...(isAdmin
      ? [{ href: "/admin", label: "Dashboard", icon: BarChart3 }]
      : []),
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <aside
      className="hidden lg:flex flex-col w-72 shrink-0 sticky top-0 h-screen border-r border-ink-600 overflow-hidden"
      aria-label="Primary navigation"
    >
      {/* ── FIXED HEADER — identity tile ──────────────────────────── */}
      <div className="shrink-0 px-4 pt-4 pb-3 border-b border-ink-700/60">
        <Link
          href={`/profile/${username}`}
          className="flex items-center gap-3 min-w-0 hover:bg-ink-800/40 -mx-2 px-2 py-2 rounded-2xl transition"
        >
          <Avatar
            src={avatarUrl ?? null}
            alt={username}
            size={48}
            className="!rounded-2xl shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[15px] font-extrabold text-white">
              <span className="truncate">
                {displayName ?? `@${username}`}
              </span>
              {badges.length > 0 && (
                <BadgeRow badges={badges} size={14} />
              )}
            </div>
            <div className="text-[12px] text-ink-400 truncate">
              @{username}
            </div>
            <div className="mt-1.5 flex items-center gap-3 text-[12px]">
              <span className="text-ink-200">
                <span className="font-bold text-white tabular-nums">
                  {followingCount.toLocaleString()}
                </span>{" "}
                <span className="text-ink-400">Following</span>
              </span>
              <span className="text-ink-200">
                <span className="font-bold text-white tabular-nums">
                  {followersCount.toLocaleString()}
                </span>{" "}
                <span className="text-ink-400">Followers</span>
              </span>
            </div>
          </div>
        </Link>
      </div>

      {/* ── SCROLLING MIDDLE — nav list ──────────────────────────── */}
      <nav className="flex-1 min-h-0 overflow-y-auto px-2 py-2">
        <div className="flex flex-col gap-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/feed"
                ? pathname === "/feed"
                : pathname.startsWith(item.href.split("#")[0]);
            return (
              <Fragment key={item.href}>
                <Link
                  href={item.href}
                  className={cn(
                    "flex items-center gap-4 px-4 py-2.5 rounded-full text-base transition",
                    active
                      ? "font-extrabold text-white bg-ink-800/60"
                      : "text-ink-200 hover:bg-ink-700"
                  )}
                >
                  <span className="relative inline-flex">
                    <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                    {item.showUnread && <UnreadBadge count={unread} />}
                  </span>
                  <span className="flex-1">{item.label}</span>
                  {item.badge === "coming-soon" && (
                    <span
                      className="text-[8px] uppercase font-bold tracking-wide px-1 py-px rounded-full border border-green-400 text-green-400 bg-transparent leading-none"
                      style={{
                        textShadow: "0 0 4px rgba(74, 222, 128, 0.7)",
                        boxShadow: "0 0 4px rgba(74, 222, 128, 0.3)",
                      }}
                    >
                      Soon
                    </span>
                  )}
                </Link>
                {/* Max AI — slotted directly under "Clips" rather
                    than added to the items array because tapping
                    it opens a modal (not a route), so it can't
                    use the Link-based render path the array uses.
                    Same chrome / spacing as the regular rows so
                    the user reads it as one of the nav items. */}
                {item.href === "/clips" && (
                  <button
                    type="button"
                    onClick={() => setMaxOpen(true)}
                    aria-label="Open Max AI"
                    className={cn(
                      "flex items-center gap-4 px-4 py-2.5 rounded-full text-base transition w-full text-left",
                      maxOpen
                        ? "font-extrabold text-white bg-ink-800/60"
                        : "text-ink-200 hover:bg-ink-700"
                    )}
                  >
                    <span className="relative inline-flex shrink-0">
                      <MaxAvatar size={22} glow={maxOpen} />
                    </span>
                    <span className="flex-1">Max AI</span>
                    <span
                      className="text-[8px] uppercase font-bold tracking-wide px-1 py-px rounded-full border border-green-400 text-green-300 bg-transparent leading-none"
                      style={{
                        textShadow: "0 0 4px rgba(74, 222, 128, 0.7)",
                        boxShadow: "0 0 4px rgba(74, 222, 128, 0.3)",
                      }}
                    >
                      Beta
                    </span>
                  </button>
                )}
              </Fragment>
            );
          })}
        </div>
      </nav>

      {/* Max AI modal — portals to <body> so it sits above this
          sidebar and any other surface. */}
      <MaxAIModal open={maxOpen} onClose={() => setMaxOpen(false)} />

      {/* ── FIXED FOOTER ─────────────────────────────────────────
          Identical chrome to MobileNavDrawer. `<AccountSwitcherFooter>`
          renders three rows internally:
            1. Search bar (replaces the old Connect Wallet pill)
            2. ⋯ menu (Add account / Connect wallet / Sign out) +
               linked-account avatars + green PTS pill
            3. Green Σ tile + truncated wallet address (defaults to
               the Privy embedded wallet; overridden by an
               externally-connected wallet via localStorage)
          The full-page reload on `onSwitched` is what every Sigma
          surface does after a linked-account switch — server
          components re-fetch with the new session cookies. */}
      <div className="shrink-0 px-3 pt-3 pb-4 border-t border-ink-700/60">
        <AccountSwitcherFooter
          linkedAccounts={linkedAccounts}
          points={points}
          viewerUsername={username}
          viewerDisplayName={displayName}
          viewerAvatarUrl={avatarUrl}
          embeddedWalletAddress={embeddedWalletAddress}
          onSwitched={() => {
            if (typeof window !== "undefined") window.location.reload();
          }}
        />
      </div>
    </aside>
  );
}
