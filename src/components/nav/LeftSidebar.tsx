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
import { Fragment, useEffect, useState } from "react";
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
  Store,
  TrendingUp,
  Rocket,
  Film,
  ChevronDown,
  Diamond,
  MessageCircle,
  Bot,
} from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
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
  // Settings dropdown — collapsed by default. Auto-expands when
  // the user navigates to /studio or /admin so the active sub-
  // item is visible without an extra click.
  const [settingsExpanded, setSettingsExpanded] = useState(
    () =>
      pathname.startsWith("/studio") ||
      pathname.startsWith("/admin") ||
      pathname.startsWith("/bookmarks") ||
      pathname.startsWith("/messages") ||
      pathname.startsWith("/settings")
  );
  useEffect(() => {
    if (
      pathname.startsWith("/studio") ||
      pathname.startsWith("/admin") ||
      pathname.startsWith("/bookmarks") ||
      pathname.startsWith("/messages") ||
      pathname.startsWith("/settings")
    ) {
      setSettingsExpanded(true);
    }
  }, [pathname]);

  // Nav order intentionally curated — identity surfaces (For
  // You / Notifications / Profile) at the top, then the social
  // surface (Live + Max AI), then the crypto trio (Create / DEX /
  // Predictions), then content & community (Clips / Communities /
  // Marketplace / Organizations), with Settings pinned to the
  // bottom. Max AI is rendered conditionally after the `/streams`
  // (Live) item because it opens a modal rather than navigating
  // — see the render loop below.
  const items: NavItem[] = [
    { href: "/feed", label: "For You", icon: Home },
    {
      href: "/notifications",
      label: "Notifications",
      icon: Bell,
      showUnread: true,
    },
    { href: `/profile/${username}`, label: "Profile", icon: User },
    // "Live" — uses the microphone glyph (was Radio). Same icon
    // as the Go Live CTA on the /streams page, so the audience
    // sees one consistent symbol across surfaces.
    { href: "/streams", label: "Live", icon: Mic },
    // Max AI conditionally rendered AFTER the /streams row in
    // the loop below (it's a modal, not a route).
    // Crypto trio.
    //   • /launchpad hosts both Fair Launch and Sigma Presale.
    //   • /dex is the trading surface (DiamondGlyph treatment).
    //   • /prediction-markets is the prediction surface.
    // "Sigma Tokens" — the unified token creation + discovery
    // destination. Renders the signature SigmaMark in solid
    // brand green via the special-case below; lucide Rocket is
    // just a placeholder to satisfy NavItem.icon's type contract.
    { href: "/launchpad", label: "Creator Tokens", icon: Rocket },
    { href: "/dex", label: "DEX", icon: Diamond },
    {
      href: "/prediction-markets",
      label: "Predictions",
      icon: TrendingUp,
    },
    // Content + community.
    { href: "/clips", label: "Clips", icon: Film },
    { href: "/communities", label: "Communities", icon: Users },
    { href: "/merch", label: "Marketplace", icon: Store },
    { href: "/orgs", label: "Organizations", icon: Building2 },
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
          className="flex items-center gap-3 min-w-0 -mx-2 px-2 py-2 rounded-2xl transition-all duration-150 ease-out hover:bg-white/[0.08] active:scale-[0.99]"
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
            // Settings is special — it's a toggle for a small
            // dropdown that holds Creator Studio + Dashboard.
            // Clicking the row both navigates to /settings AND
            // flips the dropdown (Twitter-style dual behavior).
            const isSettings = item.href === "/settings";
            return (
              <Fragment key={item.href}>
                {isSettings ? (
                  <SettingsExpandable
                    icon={<Icon size={22} strokeWidth={active ? 2.5 : 2} />}
                    active={active}
                    expanded={settingsExpanded}
                    onToggle={() => setSettingsExpanded((v) => !v)}
                    isAdmin={!!isAdmin}
                    pathname={pathname}
                  />
                ) : (
                <Link
                  href={item.href}
                  // Premium hover idiom shared across every nav row:
                  // - `transition-all duration-150 ease-out` for a
                  //   snappy, not-sluggish reveal
                  // - `hover:bg-white/[0.08]` reads stronger than
                  //   the old `bg-ink-700` because it's translucent
                  //   over the page chrome (picks up the surface
                  //   beneath rather than painting a flat box)
                  // - `hover:text-white` for a subtle contrast lift
                  // - `active:scale-[0.98]` press feedback so the
                  //   row reads as tactile, not flat
                  className={cn(
                    "flex items-center gap-4 px-4 py-2.5 rounded-full text-base transition-all duration-150 ease-out active:scale-[0.98]",
                    active
                      ? "font-extrabold text-white bg-ink-800/60"
                      : "text-ink-200 hover:bg-white/[0.08] hover:text-white"
                  )}
                >
                  <span className="relative inline-flex">
                    {item.href === "/dex" ? (
                      // DEX → DiamondGlyph in solid brand green,
                      // glow EXPLICITLY OFF. DiamondGlyph
                      // defaults `glow` to true; omitting the
                      // prop wasn't enough on its own — needs an
                      // explicit `glow={false}` to drop the
                      // drop-shadow filter. Sized 26 so the entry
                      // reads as a flagship destination.
                      <DiamondGlyph
                        size={26}
                        glow={false}
                        className="text-green-400"
                      />
                    ) : item.href === "/launchpad" ? (
                      // Sigma Tokens → just the Σ glyph, painted
                      // brand green. SigmaMark's hardcoded inner
                      // colors (black square frame + white border
                      // + white Σ) ignored the parent's
                      // text-green-400, so we render the frame
                      // transparent and override the glyph's fill
                      // directly. Result is a clean green Σ at
                      // the same visual weight as the other
                      // green-family icons (Bot, DiamondGlyph,
                      // TrendingUp).
                      <SigmaMark
                        size={22}
                        fill="transparent"
                        stroke="#4ade80"
                        glyphFill="#4ade80"
                      />
                    ) : item.href === "/prediction-markets" ? (
                      // Predictions → lucide TrendingUp painted
                      // solid brand green so it lives in the same
                      // green-icon family as Sigma Tokens, DEX,
                      // and Max AI below. Wrapped in a span with
                      // `text-green-400` because lucide picks up
                      // `currentColor`; this avoids changing the
                      // NavItem.icon type signature.
                      <span className="text-green-400">
                        <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                      </span>
                    ) : (
                      <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                    )}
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
                )}
                {/* Max AI — slotted directly under "Live" (per
                    the curated nav order). Lives outside the
                    items array because tapping it opens a modal
                    rather than navigating, so it can't use the
                    Link-based render path the array uses. Same
                    chrome / spacing as the regular rows. */}
                {item.href === "/streams" && (
                  <button
                    type="button"
                    onClick={() => setMaxOpen(true)}
                    aria-label="Open MAX AI"
                    className={cn(
                      "flex items-center gap-4 px-4 py-2.5 rounded-full text-base transition-all duration-150 ease-out w-full text-left active:scale-[0.98]",
                      maxOpen
                        ? "font-extrabold text-white bg-ink-800/60"
                        : "text-ink-200 hover:bg-white/[0.08] hover:text-white"
                    )}
                  >
                    {/* Bot — clean geometric robot-head icon
                        from lucide. Painted solid brand green,
                        no drop-shadow glow, so it lives in the
                        same green-icon family as Sigma Tokens,
                        DEX, and Predictions above. */}
                    <span className="relative inline-flex shrink-0 text-green-400">
                      <Bot size={22} strokeWidth={2} />
                    </span>
                    <span className="flex-1 inline-flex items-baseline gap-1.5 font-extrabold tracking-tight">
                      <span>MAX</span>
                      <span
                        className="text-green-400"
                        style={{
                          textShadow: "0 0 6px rgba(74, 222, 128, 0.55)",
                        }}
                      >
                        AI
                      </span>
                    </span>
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

/** Expandable Settings row — split into two click regions:
 *    • The Link half (icon + label) navigates to /settings only.
 *    • The chevron button on the right toggles the dropdown only.
 *  This way users can open the sub-menu without leaving their
 *  current page, and clicking the Settings label still goes to
 *  the Settings page like every other nav row.
 *  Chevron rotates 180° when expanded. */
function SettingsExpandable({
  icon,
  active,
  expanded,
  onToggle,
  isAdmin,
  pathname,
}: {
  icon: React.ReactNode;
  active: boolean;
  expanded: boolean;
  onToggle: () => void;
  isAdmin: boolean;
  pathname: string;
}) {
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-1 rounded-full text-base pr-1 transition-all duration-150 ease-out",
          active
            ? "font-extrabold text-white bg-ink-800/60"
            : "text-ink-200 hover:bg-white/[0.08] hover:text-white"
        )}
      >
        <Link
          href="/settings"
          className="flex-1 inline-flex items-center gap-4 px-4 py-2.5 min-w-0"
        >
          <span className="relative inline-flex">{icon}</span>
          <span className="flex-1">Settings</span>
        </Link>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-label={
            expanded ? "Collapse Settings menu" : "Expand Settings menu"
          }
          className="shrink-0 h-8 w-8 inline-flex items-center justify-center rounded-full transition-all duration-150 ease-out hover:bg-white/[0.12] active:scale-95"
        >
          <ChevronDown
            size={16}
            className={cn(
              "transition-transform duration-200",
              active ? "text-white" : "text-ink-400",
              expanded && "rotate-180"
            )}
          />
        </button>
      </div>
      {expanded && (
        <div className="ml-7 mt-0.5 mb-1 flex flex-col gap-0.5 border-l border-ink-700/60 pl-2">
          <SettingsSubItem
            href="/bookmarks"
            label="Bookmarks"
            icon={<Bookmark size={18} strokeWidth={2} />}
            active={pathname.startsWith("/bookmarks")}
          />
          <SettingsSubItem
            href="/messages"
            label="Direct Messages"
            icon={<MessageCircle size={18} strokeWidth={2} />}
            active={pathname.startsWith("/messages")}
          />
          <SettingsSubItem
            href="/studio"
            label="Creator Studio"
            icon={<PenSquare size={18} strokeWidth={2} />}
            active={pathname.startsWith("/studio")}
          />
          {isAdmin && (
            <SettingsSubItem
              href="/admin"
              label="Dashboard"
              icon={<BarChart3 size={18} strokeWidth={2} />}
              active={pathname.startsWith("/admin")}
            />
          )}
        </div>
      )}
    </>
  );
}

function SettingsSubItem({
  href,
  label,
  icon,
  active,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded-full text-[14px] transition-all duration-150 ease-out active:scale-[0.98]",
        active
          ? "font-extrabold text-white bg-ink-800/60"
          : "text-ink-300 hover:bg-white/[0.08] hover:text-white"
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className="flex-1">{label}</span>
    </Link>
  );
}
