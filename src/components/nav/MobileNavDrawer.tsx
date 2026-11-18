"use client";

// Full-height left-edge drawer for mobile (≤lg breakpoint). Opens when
// the Sigma logo in the mobile top bar is tapped and mirrors the
// desktop LeftSidebar's nav:
//
//   For You · Notifications · Profile · Live · Sigma DEX ·
//   Portfolio · Marketplace (/diamonds) · Bag Work · Predictions ·
//   Clips · Communities · MAXX AI · Organizations · Settings ·
//   <AccountSwitcherFooter>
//
// ⚠️ THIS LIST IS A HAND-MIRROR OF LeftSidebar's, NOT A SHARED ONE.
// Every label/order change is two edits, and a change that lands in only
// one file is the classic failure on this pair. The one row whose strings
// ARE shared is Sigma DEX — it comes from LeftSidebar's exported
// SIGMA_DEX_NAV constant (see the import below), exactly because it was
// just renamed.
//
// Deliberate divergences from desktop are documented on the items
// array below (Clips as a route; Predictions / Organizations /
// Settings as top-level rows).
//
// Responsiveness: the drawer is built as a strict three-section flex
// column anchored at `100dvh` (with `100vh` fallback) so it always
// fills the visible viewport on every iPhone (SE 568pt → 17 Pro Max
// 932pt). The header pads with `env(safe-area-inset-top)` so the
// identity tile clears the notch / Dynamic Island; the footer pads
// with `env(safe-area-inset-bottom)` so the Connect Wallet row +
// points pill clear the home indicator. The middle nav is the only
// scrolling region.
//
// Desktop is intentionally unchanged — this component returns null on
// lg+ and the LeftSidebar continues to render there.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
// ── LAZY ────────────────────────────────────────────────────────────────
// AppShell imports this drawer statically (it is the mobile nav), so its
// static import of MaxAIModal put the whole 73.6 KB Max tree in the bundle
// of every page — including every DESKTOP page, where this component returns
// null and the drawer can never open. One static importer is enough to pull
// a module back into the initial chunk, so this had to move in lockstep with
// LeftSidebar and MaxShellOrb or none of the three would have split.
const maxSurface = warmableLazy(
  () => import("@/components/max/MaxAIModal"),
  (m) => m.MaxAIModal
);
const MaxAIModal = maxSurface.Component;
const maxChunk = maxSurface.warm;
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
  Gem,
  TrendingUp,
  Rocket,
  Film,
  ChevronDown,
  MessageCircle,
  // `Bot` (the lucide robot head) is gone — the MAXX AI row wears the real
  // MaxOrb now (founder 2026-10-09), mirroring the desktop rail. Don't re-add.
  Wallet,
  X,
} from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
// ── MaxOrb is NOT lazy here either, and costs nothing ───────────────────
// This drawer is statically imported by AppShell, so a static import looks
// expensive — but AppShell ALSO statically mounts <MaxShellOrb>
// (AppShell.tsx:453), which statically imports MaxOrb. The module is already
// in the initial chunk on every page; a lazy wrapper would buy zero bytes.
//
// ⚠️ Rendered `frozen` — MaxOrb drives a <canvas> with a per-instance
// requestAnimationFrame loop, and `frozen` paints the steady-state shell once
// without starting it (MaxOrb.tsx:~804). This drawer stays MOUNTED while
// closed (it is opacity/transform-hidden, not unmounted), so a live loop here
// would run forever on every mobile page behind a drawer nobody has opened.
// The CSS wrapper animations still apply, so `breathing` is live.
import { MaxOrb } from "@/components/max/MaxOrb";
import { SIGMA_DEX_NAV } from "@/components/nav/LeftSidebar";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import {
  UnreadBadge,
  useUnreadNotifications,
} from "@/components/notifications/UnreadBadge";
import { cn } from "@/lib/utils";
import {
  AccountSwitcherFooter,
  type LinkedAccountRow,
} from "@/components/nav/AccountSwitcherFooter";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badge?: "coming-soon";
  showUnread?: boolean;
}

export function MobileNavDrawer({
  open,
  onClose,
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
  referralUrl = null,
}: {
  open: boolean;
  onClose: () => void;
  username: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  isAdmin?: boolean;
  /** Server-rendered counts so the header tile shows real numbers
   *  on first paint instead of flashing zeroes. */
  followersCount?: number;
  followingCount?: number;
  /** Engagement points — rendered as a green parachute pill in the
   *  bottom-right of the drawer's fixed footer. */
  points?: number;
  /** Badges the viewer has earned — only rendered when the array is
   *  non-empty. Founders get a gold-check entry; active org members
   *  get one entry per active org membership. Anyone else: no
   *  badges, no checkmark. */
  badges?: UserBadge[];
  linkedAccounts?: LinkedAccountRow[];
  /** Privy-provisioned embedded Solana wallet address — shown by
   *  default in the bottom-left wallet row of the footer. An
   *  externally-connected wallet (Connect Wallet flow) overrides
   *  it via localStorage in `<AccountSwitcherFooter>`. */
  embeddedWalletAddress?: string | null;
  /** The user's shareable referral link — passed through to the footer's
   *  wallet panel. */
  referralUrl?: string | null;
}) {
  const pathname = usePathname();
  const unread = useUnreadNotifications();
  const asideRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  // Nav-list scroll affordance — which edges have rows beyond them.
  const navRef = useRef<HTMLElement>(null);
  const navListRef = useRef<HTMLDivElement>(null);
  const [navFades, setNavFades] = useState({ top: false, bottom: false });
  const updateNavFades = useCallback(() => {
    const el = navRef.current;
    if (!el) return;
    const top = el.scrollTop > 1;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setNavFades((f) =>
      f.top === top && f.bottom === bottom ? f : { top, bottom }
    );
  }, []);
  // Re-measure whenever the box or the list changes size (orientation,
  // URL bar, the Settings sub-list expanding) and on every open.
  useEffect(() => {
    const el = navRef.current;
    const list = navListRef.current;
    if (!el || !list) return;
    const ro = new ResizeObserver(updateNavFades);
    ro.observe(el);
    ro.observe(list);
    updateNavFades();
    return () => ro.disconnect();
  }, [updateNavFades, open]);
  // MAXX AI modal — opened from the dedicated nav row below Communities.
  // Closing the drawer is fine; the modal portals to <body> and
  // stays mounted independently.
  const [maxOpen, setMaxOpen] = useState(false);
  // Settings dropdown — collapsed by default. Auto-expands when
  // the user navigates to a sub-route so the active sub-item is
  // visible without an extra click.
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

  // Esc closes — keyboard parity with the click-outside backdrop.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Lock body scroll while open. We use the `position: fixed` +
  // `top: -{scrollY}` pattern instead of the simpler `overflow: hidden`
  // because iOS Safari ignores body overflow for rubber-band scroll —
  // the page behind the drawer still drags. Saving scrollY at open and
  // restoring it on close keeps the page visually stationary across
  // the lock/unlock transition.
  useEffect(() => {
    if (!open) return;
    const scrollY = window.scrollY;
    const body = document.body;
    const prev = {
      position: body.style.position,
      top: body.style.top,
      width: body.style.width,
    };
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.width = "100%";
    return () => {
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.width = prev.width;
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  // Close on route change. Link taps already call onClose via their
  // onClick handlers, so the navs that actually need this are the
  // programmatic ones — primarily the browser back/forward button.
  // Without it, the drawer would stay open across a back nav, leaving
  // the user with body-scroll-locked, focus-trapped content from the
  // previous page. We hold onClose in a ref so the effect can list
  // [pathname] honestly without going stale on parent re-renders.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    onCloseRef.current();
  }, [pathname]);

  // Move focus into the drawer when it opens, restore to whatever was
  // focused before (typically the Sigma button in the top bar) when it
  // closes. rAF defers the .focus() call so it lands after React has
  // committed and the aside is in the DOM.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const id = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  // Tab trap — keeps keyboard users inside the drawer while it's open.
  // Re-queries focusables on every Tab press so dynamically-rendered
  // children (linked-account avatars, the Add-Account modal inputs)
  // are picked up without rebuilding the listener.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Tab" || !asideRef.current) return;
      const focusables = asideRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      // If focus has escaped (e.g. backdrop click cleared it), pull
      // it back to the first focusable element on the next Tab.
      if (!active || !asideRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
        return;
      }
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Nav order mirrors the desktop LeftSidebar: identity
  // (For You / Notifications / Profile) → social (Live)
  // → crypto/earning block (Sigma DEX → Portfolio → Marketplace →
  // Bag Work, same order + destinations as desktop) → content &
  // community (Predictions / Clips / Communities) → MAXX AI →
  // Organizations / Settings. Deliberate
  // divergences: desktop's Clips row opens the TikTok-style reel modal
  // (ClipsReelModal — `hidden lg:flex`, desktop-only), so on mobile
  // Clips stays a route to the /clips page until a mobile reel exists;
  // and Predictions / Organizations / Settings keep top-level rows here
  // because desktop reaches them via footer tiles / the Terminal, which
  // the drawer doesn't have.
  //
  // ⚠️ MAXX AI IS NOT A ROW IN THIS ARRAY — it opens a modal rather than
  // navigating, so it is a <button> rendered conditionally inside the loop
  // below. Founder 2026-10-09 moved it from under /streams to the BOTTOM of
  // the nav: "below Communities, above Create".
  //
  // WHAT "ABOVE CREATE" MEANS HERE. The drawer has no Create button — that
  // lives in the desktop rail's footer. The rows that FOLLOW Communities in
  // this list, Organizations and Settings, are the drawer's stand-ins for the
  // desktop footer's tile cluster (see the divergence note above), so on this
  // surface the footer-equivalent band begins at /orgs. The faithful mirror
  // of "below Communities, above the footer" is therefore AFTER /communities
  // and BEFORE /orgs — gated on "/communities" in the loop, the same gate the
  // desktop rail uses. Appending MAXX AI after Settings would have put it
  // below mobile's footer stand-ins, which is not the position it holds on
  // desktop.
  const items: NavItem[] = [
    { href: "/feed", label: "For You", icon: Home },
    {
      href: "/notifications",
      label: "Notifications",
      icon: Bell,
      showUnread: true,
    },
    { href: `/profile/${username}`, label: "Profile", icon: User },
    // "Live" — microphone glyph matches the desktop sidebar +
    // the Go Live CTA on /streams. One consistent on-air symbol
    // across every surface.
    { href: "/streams", label: "Live", icon: Mic },
    // Crypto + earning block — same four rows, same order, same
    // destinations as the desktop LeftSidebar so a user switching
    // devices finds identical surfaces. "Marketplace" is the Diamond
    // Marketplace (/diamonds) — it used to point at /merch here,
    // which made the same label open two different products.
    // "Sigma DEX" (was "Trenches", founder 2026-10-09) — label AND href
    // come from LeftSidebar's SIGMA_DEX_NAV so this mirror cannot drift
    // from the desktop rail. The href is still /launchpad on purpose: a
    // separate /dex route exists and this row was explicitly NOT repointed
    // at it. Renders the signature SigmaMark in solid brand green via the
    // special-case in the render loop below (mirrors the desktop
    // LeftSidebar). Lucide Rocket is a placeholder for the NavItem.icon
    // type contract.
    { ...SIGMA_DEX_NAV, icon: Rocket },
    { href: "/diamonds", label: "Marketplace", icon: Gem },
    // ⚠️ BAG WORK HAS NO NAV ROW — ON PURPOSE (founder 2026-10-11: "move the
    // entire Bagwork page into the marketplace as a navigation tab, coming
    // after Auctions. It no longer has its own page"). It is reached through
    // Marketplace → Bag Work; /bag-work 307s to /diamonds?tab=bagwork.
    //
    // A row pointing at /diamonds?tab=bagwork was built and then removed:
    // active state in this list is `pathname.startsWith(item.href)`, and
    // pathname carries no query string — so that row could never light up,
    // while Marketplace stayed lit even on the Bag Work tab. A row that can
    // never be active is worse than no row. Restoring one means teaching
    // this list about query params first.
    {
      href: "/prediction-markets",
      label: "Thesis Markets",
      icon: TrendingUp,
    },
    // Content + community.
    { href: "/clips", label: "Clips", icon: Film },
    { href: "/communities", label: "Communities", icon: Users },
    // Dashboard sits between Communities and MAXX AI (founder 2026-10-23,
    // beta item 5), mirroring the desktop rail.
    // ⚠️ The MAXX AI button renders conditionally after THIS entry in the
    // loop below, which is what places it between Dashboard and the
    // Organizations/Settings footer stand-ins. Inserting a row directly
    // after /portfolio would silently displace it — insert above this
    // line, or move the gate with it.
        /* LABEL "Dashboard", HREF /portfolio (founder 2026-10-09).
       ⚠️ THE HREF STAYS /portfolio. Do not "fix" it to /dashboard — that
       is the single most likely wrong edit on this line. The founder's
       decision is that this row is the ONE surface called Dashboard, and
       /portfolio is the page being merged INTO, not away from.
       The Σ wallet bubble's competing Dashboard button (→ /dashboard) has
       been REMOVED, so this row is now the only control bearing the word.
       /dashboard still resolves as a direct URL and still renders the
       creator hub; it simply has no entry point in the nav.
       The merge is done: /portfolio renders both halves — Holdings
       (overview · tokens · diamonds · collectibles · liquidity · activity)
       and Creator (the hub, managed lists, creator revenue, founder tools)
       behind its Holdings ⇄ Creator switch. */
    { href: "/portfolio", label: "Dashboard", icon: Wallet },
    { href: "/orgs", label: "Organizations", icon: Building2 },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <div
      // Wrapper — backdrop layer + click-outside catch + opacity
      // toggle. It can extend behind iOS chrome (URL bar / home
      // indicator) without consequence: the only thing that lives
      // here is a dark overlay, which is meant to cover the whole
      // page anyway. The drawer ITSELF is sized independently
      // below via `position: fixed; height: 100dvh`, so it never
      // depends on this wrapper's height.
      className={cn(
        // z-[105]: ABOVE BottomMobileNav (z-[100]) so the open drawer and
        // its backdrop cover the bottom bar instead of the bar painting over
        // the drawer's footer. Still below everything the drawer itself
        // opens: the Σ wallet panel portal (z 120), MAXX AI (z-[200]) and
        // the modal tier (z-[300]+).
        "lg:hidden fixed inset-0 z-[105] transition-opacity duration-200",
        open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
      )}
      aria-hidden={!open}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Drawer — full visible height, footer pinned, list scrolls.
          ───────────────────────────────────────────────────────
          History: this used to be `h-screen` + a fixed 96px `pb-24`
          gutter, because the Connect Wallet row kept getting clipped
          on iPhone 14/16 Pro Max. Two things were stacked there: 100vh
          is the LARGEST viewport on iOS (taller than what shows under
          an expanded URL bar), and the z-[100] bottom bar painted OVER
          the z-50 drawer. The gutter hid both, at the price of 96px of
          nav list on every phone — in landscape (390px tall) it left a
          92px list window for 664px of rows.
          Now each cause is fixed at the source: the wrapper sits above
          the bottom bar (z-[105]), and where the browser has dynamic
          viewport units the drawer is `100dvh` (the VISIBLE height,
          URL bar included or not) with only the home-indicator inset
          as bottom padding. Browsers without dvh keep the old
          h-screen + pb-24 pair untouched.
          Layout: strict 3-part flex column.
            ┌─ HEADER (shrink-0) ───────┐  identity tile
            │ MIDDLE (flex-1, scrolls)  │  the long nav list, edge fades
            └─ FOOTER (shrink-0) ───────┘  search + Σ wallet + points
          The middle keeps a 2-row floor; below that the aside ITSELF
          scrolls, so no row and no footer control is ever unreachable.
          Width: capped at 300px so big phones don't get a
          half-screen drawer; 78% floor on small phones keeps
          enough page peek that the modal nature is obvious. */}
      <aside
        ref={asideRef}
        className={cn(
          "fixed top-0 left-0 w-[78%] max-w-[300px] h-screen pb-24 supports-[height:100dvh]:h-dvh supports-[height:100dvh]:pb-[env(safe-area-inset-bottom)] bg-ink-900 border-r border-ink-700 flex flex-col transition-transform duration-200 overflow-x-hidden overflow-y-auto overscroll-contain",
          open ? "translate-x-0" : "-translate-x-full"
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation"
      >
        {/* ── FIXED HEADER ─────────────────────────────────────────
            Plain `pt-4` (16px) — no safe-area math; we keep the top
            simple. If the Dynamic Island ever
            ends up overlapping the identity tile on a particular
            phone, bump this to `pt-12` rather than re-introducing
            env(safe-area-inset-top). */}
        <div
          className="shrink-0 px-4 pt-4 pb-3 border-b border-ink-700/60 flex items-start justify-between gap-3"
        >
          <Link
            href={`/profile/${username}`}
            onClick={onClose}
            className="flex items-center gap-3 min-w-0 flex-1"
          >
            <Avatar
              src={avatarUrl ?? null}
              alt={username}
              size={48}
              className="!rounded-2xl shrink-0"
            />
            <div className="min-w-0">
              {/* Display name + badges. BadgeRow self-suppresses when
                  `badges` is empty, so non-founder / non-org-member
                  viewers see no checkmark or affiliate marks here. */}
              <div className="flex items-center gap-1 text-sm font-bold text-white">
                <span className="truncate">
                  {displayName ?? `@${username}`}
                </span>
                {badges.length > 0 && (
                  <BadgeRow badges={badges} size={14} />
                )}
              </div>
              <div className="text-xs text-ink-400 truncate">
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
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close navigation"
            className="shrink-0 h-9 w-9 rounded-full inline-flex items-center justify-center text-ink-300 transition-all duration-150 ease-out hover:bg-white/[0.12] hover:text-white active:scale-95"
          >
            <X size={18} />
          </button>
        </div>

        {/* ── SCROLLING MIDDLE — the long nav list ─────────────── */}
        {/* Scroll affordance: top / bottom fades that show only while
            there are rows beyond that edge, so a list cut mid-row reads as
            "more below" instead of "this is all". Pointer-transparent;
            the gradient ends in the aside's own bg-ink-900. */}
        <div className="relative flex-1 min-h-[104px] flex flex-col">
        <nav
          ref={navRef}
          onScroll={updateNavFades}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2"
        >
          <div ref={navListRef} className="flex flex-col gap-0.5">
            {items.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/feed"
                  ? pathname === "/feed"
                  : pathname.startsWith(item.href);
              const isSettings = item.href === "/settings";
              return (
                <Fragment key={item.href}>
                  {isSettings ? (
                    <MobileSettingsExpandable
                      icon={<Icon size={20} strokeWidth={active ? 2.5 : 2} />}
                      active={active}
                      expanded={settingsExpanded}
                      onToggle={() => setSettingsExpanded((v) => !v)}
                      isAdmin={!!isAdmin}
                      pathname={pathname}
                      onCloseDrawer={onClose}
                    />
                  ) : (
                  <Link
                    href={item.href}
                    onClick={onClose}
                    // Same premium hover idiom as the desktop
                    // LeftSidebar — `transition-all duration-150
                    // ease-out` for snappy reveal, translucent
                    // `hover:bg-white/[0.08]` reads stronger than
                    // the prior `bg-ink-700` flat box,
                    // `active:scale-[0.98]` press feedback.
                    className={cn(
                      "flex items-center gap-4 px-4 py-3 rounded-full text-base transition-all duration-150 ease-out active:scale-[0.98]",
                      active
                        ? "font-bold text-white bg-ink-800/60"
                        : "text-ink-200 hover:bg-white/[0.08] hover:text-white"
                    )}
                  >
                    <span className="relative inline-flex">
                      {item.href === SIGMA_DEX_NAV.href ? (
                        // Sigma DEX → just the Σ glyph in
                        // brand green. SigmaMark's hardcoded
                        // black-frame + white-Σ ignored the
                        // parent text-green-400; we render the
                        // frame transparent + override the glyph
                        // fill directly. Mirrors the desktop
                        // LeftSidebar treatment.
                        <SigmaMark
                          size={20}
                          fill="transparent"
                          stroke="#4ade80"
                          glyphFill="#4ade80"
                        />
                      ) : item.href === "/portfolio" ||
                        item.href === "/diamonds" ||
                        item.href === "/prediction-markets" ? (
                        // Crypto/earning rows (Portfolio, Marketplace) +
                        // Predictions → solid brand green
                        // so they live in the same green-icon family
                        // as Sigma DEX and MAXX AI. Wrapped in a span
                        // with `text-green-400` because the
                        // NavItem.icon type doesn't accept
                        // className directly.
                        <span className="text-green-400">
                          <Icon size={20} strokeWidth={active ? 2.5 : 2} />
                        </span>
                      ) : (
                        <Icon size={20} strokeWidth={active ? 2.5 : 2} />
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
                  {/* ── MAXX AI ──────────────────────────────────────
                      Opens the chat modal in place. Gated on
                      /communities (was /streams) so this drawer mirrors
                      the desktop rail's new bottom-of-nav position —
                      below Communities, above the Organizations/Settings
                      footer stand-ins. See the array comment above for
                      why that is the faithful mobile reading of "above
                      Create" on a surface with no Create button. */}
                  {item.href === "/portfolio" && (
                    <button
                      type="button"
                      onClick={() => {
                        setMaxOpen(true);
                        onClose();
                      }}
                      // Touch has no hover, so warm the lazy chunk on the
                      // press that precedes the click.
                      onPointerDown={() => void maxChunk()}
                      aria-label="Open MAXX AI"
                      className={cn(
                        "flex items-center gap-4 px-4 py-3 rounded-full text-base transition-all duration-150 ease-out w-full text-left active:scale-[0.98]",
                        "text-ink-200 hover:bg-white/[0.08] hover:text-white"
                      )}
                    >
                      {/* THE ORB, not a robot head (founder 2026-10-09) —
                          the same swap the desktop rail just made, so one
                          symbol means Max on both surfaces.

                          size 24, not 20: MaxOrb's visible ring is only
                          ~0.6× its box (ORBIT_FRAC 0.30), so a 20px orb
                          reads markedly lighter than the 20px lucide glyphs
                          in the rows around it. This drawer has no
                          NavIconTile frame — its icons are bare 20px glyphs
                          in a `relative inline-flex` span — so the span is
                          pinned to a 20px square box (h-5 w-5) and the
                          24px orb is CENTRED inside it, overflowing 2px on
                          each side. Flexbox centres overflow symmetrically
                          and nothing here is overflow-hidden, so the orb
                          paints whole; what the fixed box buys is that
                          every label keeps the SAME x-position. gap-4
                          measures from the span's edge, so a 24px span
                          would push this one row's text 4px right of every
                          other row's.

                          ⚠️ `frozen` REMOVED (founder 2026-10-09): it paints
                          one captured frame instead of the live canvas, which
                          reads as a greyed-out icon rather than the orb. The
                          desktop rail had the same problem plus NavIconTile's
                          border and fill; both now render the orb the way the
                          Docking Station's own MaxShellOrb does — unfrozen,
                          breathing, no plate. On the perf worry the old note
                          raised: MaxShellOrb is mounted app-wide and runs
                          unfrozen already. Still no `glow` — the dock orb has
                          none either; the halo is for hero placements. */}
                      {/* No `text-green-400` here, unlike every other icon
                          span in this drawer: the orb paints its own colours
                          onto a canvas and does not read currentColor, so the
                          class would assert a tint it cannot apply. */}
                      <span className="relative inline-flex h-5 w-5 shrink-0 items-center justify-center">
                        <MaxOrb size={24} breathing />
                      </span>
                      <span className="flex-1 inline-flex items-baseline gap-1.5 font-extrabold tracking-tight">
                        {/* "MAXX AI", all caps (was "MAX AI") — matches the
                            desktop rail. The green glow stays on "AI" alone. */}
                        <span>MAXX</span>
                        <span
                          className="text-green-400"
                          style={{
                            textShadow:
                              "0 0 6px rgba(74, 222, 128, 0.55)",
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
          <div
            aria-hidden
            data-scroll-fade="top"
            className={cn(
              "pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-ink-900 to-transparent transition-opacity duration-150",
              navFades.top ? "opacity-100" : "opacity-0"
            )}
          />
          <div
            aria-hidden
            data-scroll-fade="bottom"
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-ink-900 to-transparent transition-opacity duration-150",
              navFades.bottom ? "opacity-100" : "opacity-0"
            )}
          />
        </div>

        {/* ── FIXED FOOTER ─────────────────────────────────────────
            No safe-area-inset math here — the parent aside pads its
            bottom by env(safe-area-inset-bottom) (or the legacy 96px
            gutter where dvh is unsupported), so the search bar + Σ
            row + points pill sit above the home indicator. Footer's
            own bottom padding is just `pb-3` for breathing room. */}
        <div
          className="shrink-0 px-3 pt-2 pb-3 border-t border-ink-700/60"
        >
          {/* Search bar + linked accounts + points pill + the Σ wallet
              row — all owned by AccountSwitcherFooter so desktop and
              mobile render identical footer chrome. The old Connect
              Wallet pill was promoted into the session controls and the
              search bar took its place at the top of the block.
              ⚠️ ONE COMPONENT, TWO MOUNTS, NO MOBILE VARIANT. As of
              2026-10-09 the Σ tile in that row IS the portfolio trigger
              and the truncated wallet address is gone from the footer on
              both surfaces — on touch, TAPPING the Σ opens the panel that
              carries the address and its copy button. That is the only
              reason hiding the address did not cost mobile its wallet
              display; read the trigger comment in AccountSwitcherFooter
              before changing how the Σ responds. */}
          <AccountSwitcherFooter
            linkedAccounts={linkedAccounts}
            points={points}
            viewerUsername={username}
            viewerDisplayName={displayName}
            viewerAvatarUrl={avatarUrl}
            embeddedWalletAddress={embeddedWalletAddress}
            referralUrl={referralUrl}
            onSwitched={() => {
              // After a successful switch, full-page reload so server
              // components pick up the new session cookies.
              if (typeof window !== "undefined") window.location.reload();
            }}
          />
        </div>
      </aside>

      {/* Max AI modal — portals to <body>, sits above the drawer
          backdrop. Stays mounted across drawer open/close so the
          chat history is preserved if the user dismisses the
          drawer with the modal still open behind it. Mount-gated on
          `maxOpen` (not rendered with open={false}) so the lazy chunk is
          fetched by the click, not by page load — the modal already
          returned null while closed, and it still stays mounted for the
          whole time `maxOpen` is true, which is what that guarantee is. */}
      {maxOpen && <MaxAIModal open onClose={() => setMaxOpen(false)} />}
    </div>
  );
}

/* AccountSwitcherFooter + AddAccountModal previously lived here as
   non-exported helpers. They're now in
   `@/components/nav/AccountSwitcherFooter` so the desktop LeftSidebar
   can render the same chrome — see the import at the top of this file. */

/** Mobile expandable Settings row — split into two click regions:
 *    • The Link half (icon + label) navigates to /settings and
 *      closes the drawer like every other nav row.
 *    • The chevron button on the right toggles the dropdown only,
 *      without navigating and without closing the drawer.
 *  Mirrors the desktop SettingsExpandable's behavior with mobile-
 *  appropriate paddings + 20px icons. */
function MobileSettingsExpandable({
  icon,
  active,
  expanded,
  onToggle,
  isAdmin,
  pathname,
  onCloseDrawer,
}: {
  icon: React.ReactNode;
  active: boolean;
  expanded: boolean;
  onToggle: () => void;
  isAdmin: boolean;
  pathname: string;
  onCloseDrawer: () => void;
}) {
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-1 rounded-full text-base pr-1 transition-all duration-150 ease-out",
          active
            ? "font-bold text-white bg-ink-800/60"
            : "text-ink-200 hover:bg-white/[0.08] hover:text-white"
        )}
      >
        <Link
          href="/settings"
          onClick={onCloseDrawer}
          className="flex-1 inline-flex items-center gap-4 px-4 py-3 min-w-0"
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
          className="shrink-0 h-9 w-9 inline-flex items-center justify-center rounded-full hover:bg-white/10 transition"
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
          <MobileSettingsSubItem
            href="/bookmarks"
            label="Bookmarks"
            icon={<Bookmark size={18} strokeWidth={2} />}
            active={pathname.startsWith("/bookmarks")}
            onClose={onCloseDrawer}
          />
          <MobileSettingsSubItem
            href="/messages"
            label="Direct Messages"
            icon={<MessageCircle size={18} strokeWidth={2} />}
            active={pathname.startsWith("/messages")}
            onClose={onCloseDrawer}
          />
          <MobileSettingsSubItem
            href="/studio"
            label="Creator Studio"
            icon={<PenSquare size={18} strokeWidth={2} />}
            active={pathname.startsWith("/studio")}
            onClose={onCloseDrawer}
          />
          {isAdmin && (
            <MobileSettingsSubItem
              href="/admin"
              label="Dashboard"
              icon={<BarChart3 size={18} strokeWidth={2} />}
              active={pathname.startsWith("/admin")}
              onClose={onCloseDrawer}
            />
          )}
        </div>
      )}
    </>
  );
}

function MobileSettingsSubItem({
  href,
  label,
  icon,
  active,
  onClose,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClose: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClose}
      className={cn(
        "flex items-center gap-3 px-3 py-2.5 rounded-full text-[14px] transition-all duration-150 ease-out active:scale-[0.98]",
        active
          ? "font-bold text-white bg-ink-800/60"
          : "text-ink-300 hover:bg-white/[0.08] hover:text-white"
      )}
    >
      <span className="shrink-0">{icon}</span>
      <span className="flex-1">{label}</span>
    </Link>
  );
}
