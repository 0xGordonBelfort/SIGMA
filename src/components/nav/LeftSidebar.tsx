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
import { usePathname, useRouter } from "next/navigation";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { warmableLazy } from "@/components/dock/warmableLazy";
// ── Click-only surfaces are LAZY ────────────────────────────────────────
// The left rail is mounted by AppShell on EVERY authed route, so a static
// import here is parsed and evaluated on every page in the app. Max AI
// (73.6 KB / 5 modules across the modal + the dock console) and the Clips
// reel (15.6 KB) are only reachable through a deliberate click on their own
// trigger (the MAXX AI row at the foot of the nav, and the Clips tile in the
// footer cluster), and both already return null while closed — so deferring the module
// to that click cannot change what renders, only when the code arrives.
//
// warmableLazy rather than next/dynamic: dynamic() puts a ~330ms Suspense
// hop between the click and the surface that prefetching does not remove
// (measured — see warmableLazy.tsx). Each chunk is ALSO warmed, on idle
// after page load and again on pointerenter/focus of its own trigger, so by
// the time the row is clicked the module renders in that click's own commit.
const maxChunk = () => import("@/components/max/MaxAIModal");
const maxModal = warmableLazy(maxChunk, (m) => m.MaxAIModal);
const MaxAIModal = maxModal.Component;
// MaxDockView IMPORTS MaxConsole across a module boundary, so webpack emits
// it as its OWN chunk — warming maxChunk() does NOT cover it. Since ≥1440px
// takes the dock branch, that is the branch the founder actually hits, so it
// gets its own warm and preloadMaxSurfaces() below fires both.
const maxDockChunk = () => import("@/components/dock/MaxDockView");
const maxDock = warmableLazy(maxDockChunk, (m) => m.MaxDockView);
const MaxDockView = maxDock.Component;

/** Warm BOTH Max branches — the dock console and the modal — so whichever
 *  one the width picks is already resolved. */
export function preloadMaxSurfaces(): void {
  maxModal.warm();
  maxDock.warm();
}
import { useDockUx, useWideDesktop } from "@/components/dock/DockUxContext";
import { isDockPath } from "@/components/dock/constants";
// ── MaxOrb is NOT lazy, and that costs nothing ──────────────────────────
// Everything else Max-related in this file is split behind a click because
// the rail mounts on every authed route. MaxOrb is the exception: AppShell
// statically mounts <MaxShellOrb> app-wide (AppShell.tsx:453) and that
// component statically imports MaxOrb, so the module is ALREADY in the
// initial chunk on every page. A lazy wrapper here would add a Suspense hop
// and a second chunk boundary to buy zero bytes.
//
// ⚠️ Rendered `frozen`. MaxOrb paints a <canvas> driven by a per-instance
// requestAnimationFrame loop; `frozen` paints the fully formed steady-state
// shell exactly once and never starts that loop (MaxOrb.tsx:~804). This rail
// is mounted for the life of the session on every page, and MaxShellOrb
// already runs one live loop app-wide — a second permanent loop in the nav
// buys motion nobody can perceive in a 24px glyph. The CSS wrapper
// animations still apply, so `breathing` is live; only the canvas is static.
import { MaxOrb } from "@/components/max/MaxOrb";
const clipsReel = warmableLazy(
  () => import("@/components/clips/ClipsReelModal"),
  (m) => m.ClipsReelModal
);
const ClipsReelModal = clipsReel.Component;
const clipsChunk = clipsReel.warm;
import { useCalloutLeaderboardLauncher } from "@/components/callouts/CalloutLeaderboardModal";
import {
  Home,
  User,
  Bookmark,
  Mic,
  PenSquare,
  Settings,
  BarChart3,
  Bell,
  Rocket,
  Film,
  MessageCircle,
  // `Bot` (the lucide robot head) is gone from this file — the MAXX AI row
  // wears the real MaxOrb now (founder 2026-10-09). Do not re-add it.
  Plus,
  Coins,
  Images,
  TrendingUp,
  Megaphone,
  Wallet,
  Gem,
  ChevronsLeft,
  ChevronsRight,
  ArrowLeft,
  ArrowRight,
} from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { HollowCheckSeal } from "@/components/icons/HollowCheckSeal";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import {
  preloadBadgesStorefront,
  useBadgesLauncher,
} from "@/components/dock/BadgesDockView";
import { useUnreadNotifications } from "@/components/notifications/UnreadBadge";
import { useUnreadMessages } from "@/components/messages/useUnreadMessages";
import {
  AccountSwitcherFooter,
  type LinkedAccountRow,
} from "@/components/nav/AccountSwitcherFooter";
import { cn } from "@/lib/utils";
import { useTerminalMode } from "./TerminalModeContext";
import {
  getPerpsSidebar,
  getPerpsSidebarServer,
  registerPerpsRail,
  setPerpsBookTarget,
  setPerpsFootTarget,
  setPerpsFrameTarget,
  setPerpsRailView,
  subscribePerpsSidebar,
} from "./perpsSidebar";
import { useQuoteCompose } from "@/components/post/QuoteComposeContext";
import { useThesisCompose } from "@/components/thesis/ThesisComposeContext";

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
  /** Viewer's diamond-board position + board size, threaded to the footer
   *  counter that replaced the desktop search row. */
  diamondRank?: number | null;
  diamondTotal?: number;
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
  /** The user's shareable referral link — passed straight through to the
   *  footer's wallet panel. */
  referralUrl?: string | null;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badge?: "coming-soon";
  /** When true, decorate the icon with the unread-notifications badge. */
  showUnread?: boolean;
  /** When true, decorate the row with the unread-DMs badge. */
  showUnreadMessages?: boolean;
}

/* ── The one nav row whose TEXT is shared with the mobile drawer ──────
 * ⚠️ THE NAV LIST IS DUPLICATED, NOT SHARED. This file's `items` array and
 * MobileNavDrawer's are hand-mirrored, and they genuinely differ: desktop
 * carries Direct Messages; mobile carries Thesis Markets, Clips,
 * Organizations and Settings, which desktop reaches through the footer tile
 * cluster instead. Collapsing them wholesale is a behaviour change, not a
 * label change, so it is deliberately NOT done here.
 *
 * What IS shared is the row that just got renamed, because a rename landing
 * in only one of the two files is the classic failure on this pair. The
 * mobile drawer imports this constant (it already imports MoneyBagIcon from
 * here), so the two strings cannot drift.
 *
 * 2026-10-09 — "Trenches" → "Sigma DEX". LABEL ONLY: the href STAYS
 * /launchpad by explicit founder decision. A separate /dex route exists and
 * this row is NOT repointed at it — the nav row keeps its identity and only
 * gets relabelled.
 *
 * Why the name is free: the ⚡ tab ON /launchpad was ITSELF once called
 * "Trenches", and that tab was renamed away from it (see the round-25 note
 * in LaunchpadPageLayout.tsx, ~:1951 — "that name moved to the LeftSidebar's
 * Terminal entry"). So the nav row was the last holder of the word, and
 * retiring it here leaves nothing pointing at a name two surfaces once
 * shared. /trenches-preview keeps its route; it is a dev-only shell. */
/* 2026-10-11 — "Sigma DEX" → "DEX" (founder: "left nav, rename Sigma DEX
 * to just DEX"). LABEL ONLY, AGAIN: the href still STAYS /launchpad. A label
 * reading plainly "DEX" makes repointing this row at the /dex route look like
 * the obvious completion of the rename — it is not, and the 2026-10-09 note
 * above records that as an explicit founder decision.
 *
 * Scoped to the LEFT NAV. "Sigma DEX" survives elsewhere on purpose: it is
 * the venue/program name in lib/execution/router.ts, lib/tokens/
 * contractRegistry.ts and the /dex page's own h1 — those name a deployed
 * program, not a nav row. */
export const SIGMA_DEX_NAV = {
  href: "/launchpad",
  label: "DEX",
} as const;

// The icons-only collapse breakpoint (see the navWide comment inside the
// component). Module-level so the subscribe identity is stable across renders
// — an inline closure would resubscribe the MediaQueryList every render.
const NAV_WIDE_QUERY = "(min-width: 1441px)";
/** The rail's two switches on Perps, one look: "Navigation" at the top
 *  right of the Perps page's left column, "Order book" at the foot of the
 *  nav (whose top right corner is its own collapse button's). */
const RAIL_SWITCH =
  "inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-ink-700 bg-ink-800 px-2 text-[12px] font-semibold text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95";
function subscribeNavWide(onChange: () => void) {
  const mql = window.matchMedia(NAV_WIDE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

/* ── The user's OWN collapse choice ──────────────────────────────────
   Founder 2026-10-08: the top-right chevron is no longer laptop-only — it
   renders at every width, so the rail can be collapsed by hand on a large
   screen. The width rule is untouched underneath it: with NO choice made,
   <=1440 still auto-collapses and >1440 is still the full w-72 rail.

   That needs THREE states, not the old boolean — "collapsed", "expanded",
   and "hasn't said", the last being the one that lets the viewport decide.
   A boolean cannot express the third, which is why `navPinned` only ever
   worked below the breakpoint.

   Same key, same persistence. The old values migrate honestly: "1" meant
   "pinned open at laptop widths" and becomes an explicit EXPANDED; "0" meant
   only "not pinned", which was the width default, so it becomes NO CHOICE —
   reading it as an explicit collapse would hand every past toggler a
   collapsed rail on a desktop they never asked it for.

   Shaped as an external store with a null server snapshot for the same
   reason navWide is: the SSR render cannot see localStorage, so a lazy
   useState initializer would hydrate a collapsed rail against expanded
   server markup. getServerSnapshot keeps the hydration pass on the width
   rule and the real choice lands in the first hydrated frame. */
type NavChoice = boolean | null; // true = collapsed, false = expanded, null = follow the viewport
const NAV_CHOICE_KEY = "sigma:nav-pinned";
const navChoiceListeners = new Set<() => void>();
let navChoiceCache: NavChoice | undefined;

function readNavChoice(): NavChoice {
  try {
    const raw = localStorage.getItem(NAV_CHOICE_KEY);
    if (raw === "1" || raw === "expanded") return false;
    if (raw === "collapsed") return true;
    return null; // absent, or the legacy "0" — both mean "let the width decide"
  } catch {
    return null; // private mode — session-only default
  }
}

function subscribeNavChoice(onChange: () => void) {
  navChoiceListeners.add(onChange);
  return () => {
    navChoiceListeners.delete(onChange);
  };
}

function getNavChoice(): NavChoice {
  if (navChoiceCache === undefined) navChoiceCache = readNavChoice();
  return navChoiceCache;
}

function setNavChoice(next: NavChoice) {
  navChoiceCache = next;
  try {
    if (next === null) localStorage.removeItem(NAV_CHOICE_KEY);
    else localStorage.setItem(NAV_CHOICE_KEY, next ? "collapsed" : "expanded");
  } catch {
    /* private mode — session-only. */
  }
  for (const l of navChoiceListeners) l();
}

export function LeftSidebar({
  username,
  displayName,
  avatarUrl,
  isAdmin,
  followersCount = 0,
  followingCount = 0,
  points = 0,
  diamondRank = null,
  diamondTotal = 0,
  badges = [],
  linkedAccounts = [],
  embeddedWalletAddress = null,
  referralUrl = null,
}: LeftSidebarProps) {
  const pathname = usePathname();
  const unread = useUnreadNotifications();
  const unreadMessages = useUnreadMessages();
  // Liquidity mode flips brand-green accents → blue. The Sigma-Terminal Σ
  // glyph is painted via an inline SVG fill (CSS class overrides can't reach
  // it), so swap its color here.
  const { liquidityMode } = useTerminalMode();
  // ── MAXX AI (the row was "Max AI" until 2026-10-09) — item 14:
  //    populate the dock, or fall back to the modal ──
  //
  // Founder direction: "Clicking Max AI in the left navigation should
  // populate the docking station for review and iteration." That is
  // CONDITIONAL, exactly like item 12's Go Live rule: the dock column
  // only exists at >=1200px on a dock route (or a page that registered
  // pageDock) — the same gate AppShell uses to mount the column at all.
  // Anywhere else there is nothing to populate, so the click still opens
  // the overlay it always did. The one thing it must never do is
  // nothing.
  const [maxOpen, setMaxOpen] = useState(false);
  const wideDesktop = useWideDesktop();
  // ── Icons-only collapse below 1440px (founder-directed 2026-08-09) ──
  // At laptop widths the 288px labeled rail is what starves wide surfaces
  // (the Terminal's ⚡ board + dock, the DEX screener). Below 1440 the rail drops
  // to a 76px icon column; the top-right chevron toggle pins it back open
  // (persisted). At >=1440 nothing changes — the toggle doesn't render and
  // the rail is the exact w-72 it has always been.
  // The user's own call, or null while they have not made one. See the store
  // above for the three states and why it is a store rather than a lazily
  // initialized boolean.
  const navChoice = useSyncExternalStore(
    subscribeNavChoice,
    getNavChoice,
    () => null as NavChoice // SSR cannot read localStorage — follow the width
  );
  // Collapse at <=1440 INCLUSIVE (own query — useWideDesktop moved to
  // min-width:1200 for the dock, but this collapse threshold stays at
  // 1441 by founder order): a fullscreen 13" MacBook viewport is exactly 1440,
  // and that's the device this exists for — at 1440 with the 288px rail
  // the DEX row can't fit, with the 76px rail it does.
  // useSyncExternalStore, not useState+mount-effect: the snapshot is read
  // synchronously during hydration, so at laptop widths the rail commits
  // collapsed with the FIRST hydrated frame. The old effect version
  // hydrated to the SSR default (wide) and visibly snapped 288→76 a frame
  // later on every full load at 1024–1440.
  const navWide = useSyncExternalStore(
    subscribeNavWide,
    () => window.matchMedia(NAV_WIDE_QUERY).matches,
    () => true // SSR has no viewport — serve the wide rail
  );
  // The user's choice wins; with none, the viewport decides exactly as before
  // (<=1440 collapsed, above it the full rail).
  // PERPS MODE (perpsSidebar.ts): while the Terminal's Perps tab is on
  // screen the rail runs its own three views and the persisted choice above is
  // neither read nor written, so leaving Perps puts the rail back as it was.
  const perps = useSyncExternalStore(
    subscribePerpsSidebar,
    getPerpsSidebar,
    getPerpsSidebarServer
  );
  // Tells a shell-mounted Perps tab there is a rail to take its left column.
  useEffect(() => registerPerpsRail(), []);
  const perpsColumn = perps.active && perps.view === "perps";
  // On Perps with the Sigma nav showing (founder 2026-11-23: "the left nav
  // toggle is a trap"): a round back arrow at the top left returns to the
  // perps column in one press, instead of collapse-then-expand.
  const perpsNav = perps.active && perps.view === "nav";
  const navCollapsed = perps.active
    ? perps.view === "collapsed"
    : (navChoice ?? !navWide);
  // On Perps the one button is a two-way toggle: Navigation (perps column →
  // Sigma nav), collapse (Sigma nav → icons), and expand goes back to the
  // perps column.
  const toggleNavPinned = () => {
    if (!perps.active) setNavChoice(!navCollapsed);
    else
      setPerpsRailView(
        perps.view === "perps" ? "nav" : perps.view === "nav" ? "collapsed" : "perps"
      );
  };
  // The collapsed footer's "+" expands to CREATE, so on Perps it opens the
  // Sigma nav rather than the perps column.
  const expandToCreate = () => {
    if (perps.active) setPerpsRailView("nav");
    else setNavChoice(false);
  };
  // SCRUNCH ORDER (founder correction 2026-10-23): "left nav collapses to
  // icon-only first, then the docking station collapses, leaving only the
  // center column." By width alone that holds — the rail goes icon-only at
  // ≤1440 (NAV_WIDE_QUERY), the dock leaves at <1200 (DOCK_MIN_WIDTH_PX). A
  // hand-expanded rail is the one way round it, so that choice LAPSES the
  // moment the viewport crosses under the dock's width (a true→false
  // transition, never the first paint, where useWideDesktop starts false):
  // the rail collapses there, the centre column keeps its room, and the
  // chevron can expand it again by hand at that width.
  const wasWideRef = useRef(wideDesktop);
  useEffect(() => {
    if (wasWideRef.current && !wideDesktop && navChoice === false) setNavChoice(null);
    wasWideRef.current = wideDesktop;
  }, [wideDesktop, navChoice]);
  const { pageDock, dockOverride, setDockOverride, setDockExtended } =
    useDockUx();
  const dockAvailable = wideDesktop && (isDockPath(pathname ?? "") || pageDock);
  // The exact node we handed to the dock, so the nav row's active
  // state (and the pathname cleanup below) only ever reacts to OUR
  // takeover — another surface's override (Go Live, a trade ticket,
  // a live room) must not light up the Max row.
  const maxDockNodeRef = useRef<ReactNode>(null);
  const maxDocked = dockOverride !== null && dockOverride === maxDockNodeRef.current;

  function openMax() {
    if (!dockAvailable) {
      setMaxOpen(true);
      return;
    }
    // Extend the column FIRST — setting an override behind a retracted
    // aside reads as the button doing nothing (item 12's lesson).
    setDockExtended(true);
    if (maxDocked) return; // already ours; the re-extend above is the action
    const node = (
      <MaxDockView
        onClose={() => {
          maxDockNodeRef.current = null;
          setDockOverride(null);
        }}
      />
    );
    maxDockNodeRef.current = node;
    setDockOverride(node);
  }

  // A route change while Max is docked would strand the panel over an
  // unrelated page — the override is shell-level and outlives the
  // navigation the module stack does not. Scoped to our own node so we
  // never clear someone else's takeover.
  useEffect(() => {
    if (!maxDockNodeRef.current) return;
    maxDockNodeRef.current = null;
    setDockOverride(null);
    // Only on pathname change — depending on the override would clear
    // it the instant it was set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  // Clips modal — the TikTok-style vertical reel. Like Max AI, the
  // "Clips" nav row opens an overlay rather than navigating (per
  // explicit product direction 2026-07-16: nav click → full-bleed
  // vertical swipeable modal). The /clips route stays alive for deep
  // links; the sidebar row just no longer points at it.
  const [clipsOpen, setClipsOpen] = useState(false);
  // Callout board: same orb rule as Max AI and Go Live — dock where a dock
  // column exists, modal where it does not. The launcher owns the gate, both
  // guards and the fallback node.
  const calloutBoard = useCalloutLeaderboardLauncher();

  // Nav order intentionally curated for scalability — identity
  // surfaces (For You / Notifications / Profile) at the top, then the
  // social surface (Live), then the crypto block (DEX → Marketplace),
  // then communication (Direct Messages), then Dashboard, with MAXX AI
  // pinned at the BOTTOM of the scrolling list.
  // Settings was pulled OUT of this list entirely — it now lives as a
  // small green gear in the bottom-right of the footer (see
  // SettingsGearMenu).
  //
  // ⚠️ NO COMMUNITIES ROW (founder 2026-11-23). Every token launch
  // auto-creates a community, so Communities and the DEX's Creators tab
  // were one surface twice: the whole Communities hub now renders INSIDE
  // DEX → Creators (/launchpad?tab=creator), and /communities 307s there.
  // The mobile drawer dropped the row with this one.
  //
  // ⚠️ MAXX AI IS NOT A ROW IN THIS ARRAY. It opens a surface (dock or
  // modal) rather than navigating, so it cannot use the Link-based render
  // path this array feeds — it is a <button> rendered conditionally inside
  // the loop below. Founder 2026-10-09 moved it from under /streams to the
  // very bottom of the nav, ABOVE the footer's Create button. Because it
  // is JSX and not data, "moving" it meant relocating the render gate
  // (`item.href === "/streams"` → `"/communities"`, and since 2026-10-23 →
  // `"/portfolio"`), not reordering anything here. /portfolio (Dashboard) is
  // the LAST entry below, which is what puts the button at the foot of the
  // list, under Dashboard.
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
    // Crypto + wallet.
    //   • /launchpad hosts both Fair Launch and Sigma Presale.
    //     DEX trading now lives INSIDE the Sigma Terminal.
    //   • /portfolio (Dashboard) used to sit directly below it; since
    //     2026-10-23 it is the last row, directly above MAXX AI.
    // "Sigma DEX" (was "Trenches", founder 2026-10-09) — the unified
    // token creation + discovery destination. Label and href both come
    // from the SIGMA_DEX_NAV constant above so the mobile drawer cannot
    // drift; read that comment for why the href is still /launchpad and
    // not /dex. Renders the signature SigmaMark in solid brand green via
    // the special-case below; lucide Rocket is just a placeholder to
    // satisfy NavItem.icon's type contract.
    { ...SIGMA_DEX_NAV, icon: Rocket },
    // Marketplace — secondary market for earned reward diamonds.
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
    // Direct Messages — promoted to a top-level nav item (was
    // previously tucked inside the Settings dropdown).
    {
      href: "/messages",
      label: "Direct Messages",
      icon: MessageCircle,
      showUnreadMessages: true,
    },
    // ⚠️ LAST ROW (founder 2026-10-23, beta item 5: "Left nav order:
    // dashboards between communities and Max AI"; the Communities row above
    // it was removed 2026-11-23 — see the note on this array). The MAXX AI
    // button is
    // rendered conditionally after THIS entry in the loop below, which is
    // what pins it to the bottom of the nav. Adding a row after /portfolio
    // would silently push MAXX AI up out of the position the founder asked
    // for — append above this line, or move the gate too.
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
    // Clips is no longer in this list and never was a conditional row here:
    // round 27 relocated it into the bottom-right utility tile cluster (see
    // the footer grid below), where it still opens the TikTok-style reel
    // modal rather than navigating.
    // Organizations was pulled OUT of this list — it now lives as a small
    // square green tile in the bottom-left utility group, paired beside the
    // Settings gear (see OrganizationsIconButton + SettingsGearMenu).
    // Support page removed — Max AI now handles support functions, so
    // the dedicated Support nav item is no longer needed.
  ];

  // THE PROFILE CARD: the picture, the name with its badges, the handle and
  // the two counts, as one link to the profile. Drawn at the top of the
  // Sigma nav and, the same card, at the top of the Perps page's left column
  // (`collapsed` is the nav's icon-only rail: the picture alone; `beside`
  // keeps the name's line clear of the Navigation button, which the Perps
  // column draws in the card's top right corner).
  const identityTile = (collapsed: boolean, beside = false) => (
    <Link
      href={`/profile/${username}`}
      title={collapsed ? `@${username}` : undefined}
      className={cn(
        "flex items-center gap-3 min-w-0 -mx-2 px-2 py-2 rounded-2xl transition-all duration-150 ease-out hover:bg-white/[0.08] active:scale-[0.99]",
        collapsed && "justify-center gap-0"
      )}
    >
      <Avatar
        src={avatarUrl ?? null}
        alt={username}
        size={collapsed ? 40 : 48}
        className="!rounded-2xl shrink-0"
      />
      {!collapsed && (
      <div className="min-w-0">
        <div className={cn("flex items-center gap-1 text-[15px] font-extrabold text-white", beside && "pr-[100px]")}>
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
      )}
    </Link>
  );

  return (
    <aside
      className={cn(
        "hidden lg:flex relative flex-col shrink-0 sticky top-0 h-screen bg-ink-900 overflow-hidden",
        navCollapsed ? "w-[76px] sigma-nav-collapsed" : "w-72",
        // With the perps column showing the rail is the page's factor times
        // its 288px (features/perps/pageScale.ts; `--perps-k` is only set
        // while the Perps tab is mounted, and is 1 without it): the column's
        // stack is zoomed by the same factor, so it fills the rail exactly.
        // After the line above, whose width it replaces (`cn` keeps the last
        // width); the collapsed rail is never the perps column.
        perpsColumn && "w-[calc(18rem*var(--perps-rail-k,1))]"
      )}
      aria-label="Primary navigation"
    >
      {perpsColumn && (
        // THE RAIL'S OWN FACTOR, for whatever is pinned to the window beside
        // the rail (TerminalBottomBar and its two panels read it for their
        // left edge): the page's factor while the perps column is what the
        // rail shows, and nothing — so 1 — while it shows the Sigma nav or
        // is collapsed, where the rail keeps its own width whatever the
        // Perps page is drawn at.
        <style dangerouslySetInnerHTML={{ __html: ":root{--perps-rail-k:var(--perps-k,1)}" }} />
      )}
      {navCollapsed && (
        // Collapsed-mode label/badge suppression, scoped by the root class.
        // Targeting span.flex-1 (every nav row's label) + its trailing
        // siblings (count pills, chips) keeps the icon tiles — whatever
        // element they render as — untouched.
        <style
          dangerouslySetInnerHTML={{
            __html: `
.sigma-nav-collapsed nav span.flex-1, .sigma-nav-collapsed nav span.flex-1 ~ * { display: none }
.sigma-nav-collapsed nav :is(a,button) { justify-content: center; padding-left: 0.25rem; padding-right: 0.25rem; gap: 0; position: relative }
/* The unread count pill must SURVIVE the collapse — this rail is the app's
   ONLY desktop unread surface (no bell in the top bar), and the sibling
   sweep above was hiding it. Re-show it as a corner mini-badge on the icon
   tile; the "Soon" chip stays hidden. Same specificity as the sweep, later
   in source, so it wins. */
.sigma-nav-collapsed nav span[aria-label$=" unread"] { display: inline-flex; position: absolute; top: 4px; right: 10px; margin-left: 0; min-width: 16px; height: 16px; font-size: 9px }
`,
          }}
        />
      )}
      {/* Top-right collapse/expand toggle — EVERY width (founder 2026-10-08;
          it was laptop-only). Same button, same behaviour, same persistence:
          the only change is that it renders above 1440 too, where the rail
          could previously never be collapsed by hand. */}
      {/* On Perps with the perps column showing, the same button reads
          "Navigation" with a left arrow and flips the rail to the Sigma nav.
          There it is the column's first row and scrolls with the column
          (the mockup's Round 9); everywhere else it is pinned to the rail's
          top right corner. */}
      {!perpsColumn && (
        <button
          type="button"
          onClick={toggleNavPinned}
          aria-label={navCollapsed ? "Expand navigation" : "Collapse navigation"}
          title={navCollapsed ? "Expand navigation" : "Collapse navigation"}
          className="absolute right-1.5 top-1.5 z-20 inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-ink-300 transition hover:border-white/20 hover:text-white active:scale-95"
        >
          {navCollapsed ? <ChevronsRight size={14} /> : <ChevronsLeft size={14} />}
        </button>
      )}
      {perpsColumn ? (
        // THE PERPS PAGE'S LEFT COLUMN (the perps mockup, Rounds 2 to 9;
        // built 2026-12-06 — it was the market list from 2026-11-29). Top to
        // bottom: the profile card with the Navigation button in its top
        // right corner; the order book, which takes the
        // height that is spare; the Sigma nav footer's Create button and
        // rank bar, floating in the rail with no bubble around them, each
        // exactly as on the nav; the Confidence card; the Max AI Signals
        // card. The book, the Confidence card and the Signals card are the
        // Perps tab's own (one instance each; the tab owns their state) and
        // are portalled into the two slots here.
        // THE COLUMN ENDS ON THE PAGE'S BASELINE, not on the window's bottom
        // edge: `perps.baseline` is how far above it the tab's columns end
        // (the tab measures it), so the Signals card is level with the tab
        // strip and the Account card. THE SIGNALS CARD OPENS DOWNWARD, past
        // that baseline: the stack is exactly the column's height and the
        // card's body hangs under it, so nothing above moves and the column
        // alone scrolls down to it. The stack keeps the rail's 288px, so the
        // thin bar that shows while the column can scroll is drawn in the
        // cards' own right margin and narrows nothing. The frame around the
        // scroller does not scroll: the tab puts the seam's arrow in it.
        <div className="flex min-h-0 flex-1 flex-col" style={{ paddingBottom: perps.baseline ?? 40 }}>
        <div ref={setPerpsFrameTarget} data-perps-rail-frame className="relative flex min-h-0 flex-1 flex-col">
          <div
            data-perps-column
            className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [overflow-anchor:none] supports-[not_selector(::-webkit-scrollbar)]:[scrollbar-width:thin]"
          >
            {/* Drawn at the page's factor (features/perps/pageScale.ts):
                the stack is zoomed, the scroller and the frame around it are
                not, so scroll offsets and measured boxes stay in one space. */}
            <div data-perps-stack className="flex min-h-0 w-72 flex-[0_0_100%] flex-col px-2 pt-1.5 [zoom:var(--perps-k,1)]">
              {/* THE PROFILE CARD, the Sigma nav's own, first in the column
                  (founder, 2026-12-06: "Shrink the order book column just
                  enough to fit the profile card from the left nav — avatar,
                  name, following count, rank badge — into the top of that
                  column"). The order book under it is the column's one
                  flexible card and gives up exactly the card's height.
                  THE CARD KEEPS THE NAV'S OWN ROOM (founder, 2026-12-07:
                  "the order book column is expanding and squishing the
                  profile card at the top … without the profile getting
                  clipped"): 16px over it and 10px under it, as at the top of
                  the Sigma nav — it sat 6px under the window's edge, with
                  the book starting 6px below it. It never shrinks: the book
                  is what gives way, and the book has a height it never
                  passes (PerpsTab's bookCard).
                  THE NAVIGATION BUTTON IS IN THE COLUMN'S TOP RIGHT CORNER,
                  where the mockup has it (Round 9: 101 x 28 at 181, 6) and
                  where the nav has its own collapse button (founder,
                  2026-12-07: "Navigation button top right of the left
                  panel"). It shares the card's row: the card's picture and
                  counts are clear of it, and the name's line stops short of
                  it (`beside`). For a few hours on 2026-12-06 it lay at the
                  column's foot, under the baseline. It scrolls with the
                  column and is drawn at the page's factor with it. */}
              <div data-perps-identity className="relative shrink-0 px-2 pb-1 pt-2.5">
                {identityTile(false, true)}
                <button
                  type="button"
                  onClick={toggleNavPinned}
                  aria-label="Navigation"
                  title="Navigation"
                  className={cn(RAIL_SWITCH, "absolute -right-0.5 top-0 z-10")}
                >
                  <ArrowLeft size={14} />
                  <span>Navigation</span>
                </button>
              </div>
              <div ref={setPerpsBookTarget} className="mt-1.5 flex min-h-0 flex-1 flex-col" />
              {/* Create's own wrapper carries 4px above and below the button,
                  so 4px here is the 8px the cards keep between them. */}
              <div data-perps-create-rank className="mt-1 shrink-0">
                <AccountSwitcherFooter
                  linkedAccounts={linkedAccounts}
                  points={points}
                  diamondRank={diamondRank}
                  diamondTotal={diamondTotal}
                  showSearch={false}
                  variant="createRank"
                  createSlot={<CreateMenu />}
                  viewerUsername={username}
                  viewerDisplayName={displayName}
                  viewerAvatarUrl={avatarUrl}
                  embeddedWalletAddress={embeddedWalletAddress}
                  referralUrl={referralUrl}
                  onSwitched={() => {
                    if (typeof window !== "undefined") window.location.reload();
                  }}
                />
              </div>
              {/* 6px between the Confidence card and Max AI Signals: the gap
                  the Signals card's own body wrapper is written against. */}
              <div ref={setPerpsFootTarget} className="mt-2 flex shrink-0 flex-col gap-1.5" />
            </div>
          </div>
        </div>
        </div>
      ) : (
      <>
      {/* ── FIXED HEADER — identity tile ──────────────────────────── */}
      <div
        className={cn(
          "shrink-0 border-b border-ink-700/60",
          // Room for the button at the top right while collapsed.
          navCollapsed ? "px-2 pt-10 pb-3" : "px-4 pt-4 pb-3"
        )}
      >
        {identityTile(navCollapsed)}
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
                  title={navCollapsed ? item.label : undefined}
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
                    // Snappy, premium nav-row idiom shared across every
                    // item. The bubble is a clean rounded RECTANGLE (not a
                    // pill), revealed on hover with a subtle upward lift +
                    // soft drop shadow so the row "raises" toward the
                    // cursor. `will-change-transform` keeps the translate
                    // buttery; the short ease-out makes it snap to
                    // attention rather than drift.
                    "flex items-center gap-4 px-4 py-2.5 rounded-xl text-base transition-all duration-150 ease-out will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                    active
                      ? // Active row: NO standing background bubble — just
                        // bold white text. It still picks up the same
                        // hover lift + bubble so the gesture stays alive.
                        "font-extrabold text-white hover:bg-white/[0.08] hover:shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
                      : "text-ink-200 hover:bg-white/[0.10] hover:text-white hover:shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
                  )}
                >
                  {/* Every nav icon sits inside the uniform green
                      NavIconTile so the rail reads as one consistent
                      green icon set. Plain lucide icons inherit the
                      tile's green via currentColor; the one custom
                      mark (the Sigma DEX Σ) takes its green explicitly. */}
                  <NavIconTile>
                    {item.href === SIGMA_DEX_NAV.href ? (
                      // Sigma DEX → just the green Σ glyph, with
                      // NO frame of its own. Rendering the rect both
                      // `fill` AND `stroke` transparent removes the
                      // mark's built-in square border, so the glyph
                      // sits cleanly inside the single green tile
                      // border (no double-border).
                      <SigmaMark
                        size={20}
                        fill="transparent"
                        stroke="transparent"
                        glyphFill={liquidityMode ? "#38bdf8" : "#4ade80"}
                      />
                    ) : (
                      <Icon size={20} strokeWidth={active ? 2.5 : 2} />
                    )}
                  </NavIconTile>
                  <span className="flex-1">{item.label}</span>
                  {/* Notification count — moved OUT of the icon (it used
                      to overlay the bell, which read awkwardly) to a
                      pill at the end of the row, right of the label. */}
                  {(() => {
                    const badgeCount = item.showUnread
                      ? unread
                      : item.showUnreadMessages
                        ? unreadMessages
                        : 0;
                    // ONE span serves BOTH badges (notifications via
                    // `showUnread`, DMs via `showUnreadMessages`), so the
                    // colour MUST branch or the DM badge turns green too —
                    // which was not asked for. Geometry (ml-2 / min-w-[18px]
                    // / h-[18px] / px-1 / rounded-full / text-[10px]) is
                    // shared and unchanged; only fill, text colour and the
                    // halo differ.
                    // ONE badge treatment for BOTH arms. Notifications went
                    // green first and DMs deliberately stayed white while only
                    // the notification badge was authorised; the founder has
                    // since asked for them to match, so the branch is gone
                    // rather than left as two arms that happen to agree.
                    //
                    // green-400 fill with BLACK text: measured 12.05:1 in the
                    // live DOM (WCAG AAA) — a green-on-green count would be
                    // unreadable at 10px. The halo is the shared
                    // `.sigma-live-pulse-green` from globals.css, the same one
                    // the Live Spaces host avatars wear.
                    //
                    // NOTE: that class ANIMATES box-shadow, and a running
                    // animation outranks the `shadow` utility beside it — so
                    // the drop shadow is suppressed while the halo loops and
                    // returns as-is under prefers-reduced-motion: reduce
                    // (where the class sets `animation: none`). Both states
                    // are intentional; do not "fix" one by dropping the other.
                    return badgeCount > 0 ? (
                      <span
                        className="ml-2 shrink-0 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow bg-green-400 text-black sigma-live-pulse-green"
                        aria-label={`${badgeCount} unread`}
                      >
                        {badgeCount > 99 ? "99+" : badgeCount}
                      </span>
                    ) : null;
                  })()}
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
                {/* ── MAXX AI ──────────────────────────────────────────
                    THE BOTTOM ROW of the nav, gated on /portfolio (the
                    Dashboard row) — the last entry in `items` — so it
                    renders below Dashboard and above the footer's Create
                    button. Founder 2026-10-23 (beta item 5): Dashboard sits
                    directly above MAXX AI (the Communities row that preceded
                    Dashboard was removed 2026-11-23); before that the gate
                    was "/communities" (2026-10-09) and "/streams" before
                    that.
                    Moving it is a gate change, because this is JSX and not a
                    row in the array.

                    It lives outside `items` because clicking it opens a
                    surface (the Docking Station where one exists, the modal
                    everywhere else) rather than navigating, so it cannot
                    use the Link-based render path the array feeds. Same
                    chrome / spacing as the regular rows. */}
                {item.href === "/portfolio" && (
                  <button
                    type="button"
                    onClick={openMax}
                    // Warm the lazy Max chunk on hover/focus so the click
                    // itself never waits on a fetch.
                    onMouseEnter={preloadMaxSurfaces}
                    onFocus={preloadMaxSurfaces}
                    aria-label="Open MAXX AI Support"
                    className={cn(
                      // Identical premium idiom to the nav rows above —
                      // rounded-rectangle hover bubble + upward lift.
                      "flex items-center gap-4 px-4 py-2.5 rounded-xl text-base transition-all duration-150 ease-out w-full text-left will-change-transform hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.97]",
                      // Active in BOTH surfaces — the row reads as
                      // "current" whether Max is in the dock or the modal.
                      maxOpen || maxDocked
                        ? "font-extrabold text-white hover:bg-white/[0.08] hover:shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
                        : "text-ink-200 hover:bg-white/[0.10] hover:text-white hover:shadow-[0_10px_24px_-10px_rgba(0,0,0,0.7)]"
                    )}
                  >
                    {/* THE ORB, not a robot head (founder 2026-10-09). The
                        lucide `Bot` glyph that used to sit here was a stand-in
                        for Max's real visual presence — the particle-wireframe
                        sphere MaxShellOrb floats in the shell and MaxAIModal
                        opens with. The nav row now wears the same object, so
                        one symbol means Max everywhere.

                        STILL INSIDE NavIconTile, deliberately. Every row's
                        glyph sits in the same 36×36 green tile, and that
                        footprint is what keeps the whole icon column on one
                        vertical centre line — dropping the frame for this one
                        row would shift its label off every other label's
                        x-position. The tile is not `overflow-hidden`, so the
                        orb's soft haze (Haze extends 0.55× the orb's size past
                        its body) spills out of the frame as a glow rather than
                        being clipped to a hard square edge. Measured: a 24px
                        orb's haze box is 24 + 2×13.2 = 50.4px, centred in the
                        36px tile, so it reaches ~7.2px past the tile — inside
                        the gap-4 (16px) to the label, which is why the text
                        beside it stays clean.

                        ⚠️ THIS IS THE DOCK ORB, RENDERED EXACTLY AS THE DOCK
                        RENDERS IT (founder 2026-10-09). MaxShellOrb — the orb
                        that toggles the Docking Station — is
                        `<MaxOrb size={32} breathing />` and its own header
                        says "No plate, no border — just the orb". This row
                        now matches that, prop for prop.

                        What it was and why it was wrong: a 24px orb wrapped
                        in NavIconTile and marked `frozen`. The tile supplied
                        a green border and a `bg-green-400/10` fill, and
                        `frozen` paints a single captured frame instead of the
                        live canvas — together they read as a greyed-out icon
                        sitting in a box, which is not the orb.

                        On the `frozen` perf worry the old comment raised:
                        MaxShellOrb is mounted app-wide by AppShell on every
                        desktop page and runs unfrozen, so an animating orb in
                        always-mounted chrome is already the established cost.
                        No `glow` — matching the dock orb, whose halo is left
                        to hero placements.

                        The 36px box STAYS (borderless now): gap-4 measures
                        from the span's edge, so collapsing it to 32 would
                        shift this one row's label 4px left of every other
                        row's. Same footprint, no plate. */}
                    <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center">
                      <MaxOrb size={32} breathing />
                    </span>
                    <span className="flex-1 flex items-baseline gap-2">
                      <span className="inline-flex items-baseline gap-1.5 font-extrabold tracking-tight">
                        {/* "MAXX AI", all caps (founder 2026-10-09; was
                            "Max AI"). Two spans, unchanged treatment: the
                            green glow stays on "AI" alone so the row reads
                            as a product name with an accented suffix. */}
                        <span>MAXX</span>
                        <span
                          className="text-green-400"
                          style={{
                            textShadow: "0 0 6px rgba(74, 222, 128, 0.55)",
                          }}
                        >
                          AI
                        </span>
                      </span>
                      {/* Faint "Support" on the right of the same eyeline. */}
                      <span className="ml-auto text-[11px] font-semibold text-ink-400 opacity-50">
                        Support
                      </span>
                    </span>
                  </button>
                )}
                {/* The "Max AI chart" row that followed MAXX AI was removed
                    (founder, 2026-12-06: "remove Max AI chart from the left
                    nav — it's redundant with the MAX AI entry already
                    there"). Its page, /max-ai, is still there for whoever
                    has the address. */}
                {/* Clips — round 27 (user-authorized): relocated OUT of the
                    main list into the bottom utility cluster (with the
                    Organizations tile + Settings gear). Same modal-not-route
                    behavior, now a compact 36×36 tile down there. */}
              </Fragment>
            );
          })}
        </div>
      </nav>
      </>
      )}

      {/* Max AI modal — portals to <body> so it sits above this
          sidebar and any other surface. */}
      {/* MOUNT-GATED, not just `open`-gated: with a lazy component an
          always-mounted `open={false}` copy would fetch the chunk on page
          load and undo the split. This is behaviour-identical because both
          modals already `return null` when closed and every effect inside
          them is `if (!open) return`-guarded — nothing survives a close
          today, so there is no state to lose by unmounting. */}
      {maxOpen && <MaxAIModal open onClose={() => setMaxOpen(false)} />}

      {/* Clips reel modal — same portal treatment (see the Clips nav
          row above). */}
      {clipsOpen && (
        <ClipsReelModal open onClose={() => setClipsOpen(false)} />
      )}
      {/* Fallback presentation only — the docked branch renders through
          setDockOverride, not here. */}
      {calloutBoard.modal}

      {/* ── FIXED FOOTER ─────────────────────────────────────────
          Identical chrome to MobileNavDrawer. `<AccountSwitcherFooter>`
          renders three rows internally:
            1. The diamond rank/points bar here (showSearch={false}); the
               search field in the mobile drawer
            2. Linked-account avatars, when the user has any
            3. The green Σ tile — now the PORTFOLIO TRIGGER, hover or
               click. The truncated wallet address that used to sit beside
               it was removed by founder decision 2026-10-09; the address
               and its copy button live inside the panel the Σ opens.
               Session controls (Add account / Connect wallet / Sign out)
               live in that panel too.
          The full-page reload on `onSwitched` is what every Sigma
          surface does after a linked-account switch — server
          components re-fetch with the new session cookies. */}
      {!perpsColumn && (
      <div className="shrink-0 px-3 pt-3 pb-4 border-t border-ink-700/60">
        {navCollapsed ? (
          // Collapsed footer: one green "+" that EXPANDS the rail (creating
          // is a two-step below 1440 — expand, then Create). The full
          // CreateMenu/AccountSwitcherFooter/utility-grid cluster renders
          // only expanded, so none of those frozen internals need a
          // compact variant.
          <div className="flex flex-col items-center">
            <button
              type="button"
              onClick={expandToCreate}
              aria-label="Expand navigation to create"
              title="Create — expands navigation"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-green-400 text-black transition hover:bg-green-300 active:scale-95"
            >
              <Plus size={18} strokeWidth={2.5} />
            </button>
          </div>
        ) : (
        <>
        {/* THE WAY BACK TO THE ORDER BOOK, on Perps only (founder,
            2026-12-06: "Add a matching toggle to return to the order book
            view from the nav"): the Navigation button's own pill, at the
            foot of the nav, since the nav's top right corner is its
            collapse button's. It replaces the round arrow that sat at the
            nav's top left. */}
        {perpsNav && (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              onClick={() => setPerpsRailView("perps")}
              aria-label="Order book"
              title="Back to the order book"
              className={RAIL_SWITCH}
            >
              <span>Order book</span>
              <ArrowRight size={14} />
            </button>
          </div>
        )}
        {/* ── THE FOOTER PANEL (founder correction 2026-10-23) ────────
            "Create button on top, full size. Directly below it, same width,
            the rank panel. The Sigma symbol with its wallet-balance hover —
            deposit, withdraw — stays exactly where it is on the left. The
            other nav icons sit on that same eye line, running right from
            the Sigma symbol. The four action tiles move to just below the
            ranking bar, not squeezed into one row."
            AccountSwitcherFooter owns the rank bar, the Σ and the linked
            accounts; the rail hands it the Create control and the four
            tiles. Create's dropdown and the gear menu open UPWARD.
            [Authorized frozen-nav exception — the founder's correction.] */}
        <AccountSwitcherFooter
          linkedAccounts={linkedAccounts}
          points={points}
          diamondRank={diamondRank}
          diamondTotal={diamondTotal}
          // Desktop only: the shell top bar already carries a live search
          // input with ⌘K, so the footer's own search row was the second
          // identical field on the same screen. The MOBILE drawer keeps it —
          // ShellTopBar is `hidden lg:block`, so there the footer row is the
          // only search entry point in the whole app.
          showSearch={false}
          variant="panel"
          createSlot={<CreateMenu />}
          tiles={
            <>
              {/* Callout leaderboard — returns and multiples. Megaphone
                  matches the 📣 glyph the callout composer already uses. */}
              <button
                type="button"
                onClick={calloutBoard.open}
                aria-label="Open the Callout leaderboard"
                title="Callouts — returns & multiples"
                aria-haspopup="dialog"
                aria-expanded={calloutBoard.active}
                className={cn(
                  "h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-all duration-150 ease-out active:scale-95",
                  calloutBoard.active
                    ? "border-green-300 bg-green-400/20 text-green-300"
                    : "border-green-400/50 bg-green-400/10 text-green-400 hover:border-green-300 hover:bg-green-400/20"
                )}
              >
                <Megaphone size={18} strokeWidth={calloutBoard.active ? 2.5 : 2} />
              </button>
              <SettingsGearMenu isAdmin={!!isAdmin} pathname={pathname} />
              {/* Verification — the Badges & Subscriptions storefront. */}
              <OrganizationsIconButton pathname={pathname} />
              {/* Clips — opens the TikTok-style reel modal, never navigates;
                  active while the modal is open or when deep-linked onto
                  /clips. */}
              <button
                type="button"
                onClick={() => setClipsOpen(true)}
                onMouseEnter={clipsChunk}
                onFocus={clipsChunk}
                aria-label="Open Clips"
                title="Clips"
                aria-haspopup="dialog"
                aria-expanded={clipsOpen}
                className={cn(
                  "h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-all duration-150 ease-out active:scale-95",
                  clipsOpen || pathname.startsWith("/clips")
                    ? "border-green-300 bg-green-400/20 text-green-300"
                    : "border-green-400/50 bg-green-400/10 text-green-400 hover:border-green-300 hover:bg-green-400/20"
                )}
              >
                <Film
                  size={18}
                  strokeWidth={clipsOpen || pathname.startsWith("/clips") ? 2.5 : 2}
                />
              </button>
            </>
          }
          viewerUsername={username}
          viewerDisplayName={displayName}
          viewerAvatarUrl={avatarUrl}
          embeddedWalletAddress={embeddedWalletAddress}
          referralUrl={referralUrl}
          onSwitched={() => {
            if (typeof window !== "undefined") window.location.reload();
          }}
        />
        </>
        )}
      </div>
      )}
    </aside>
  );
}

/* ── Universal Create menu ─────────────────────────────────────────
 * A single always-visible green CTA in the left rail that replaces the
 * per-page Create buttons that used to live in the top-right of the
 * Sigma Terminal / Sigma Predictions chrome. Clicking it opens a small
 * dropdown of the four creation flows; each routes to /launchpad with a
 * ?create=<kind> deep-link that the Sigma Terminal reads to open the
 * matching composer. Closes on selection or an outside click. */
/* ── NavIconTile ─────────────────────────────────────────────────
 * Uniform rounded-square bordered frame wrapped around every left-rail
 * nav icon so the icon set reads as a consistent, deliberate row of
 * tiles. All tiles share the exact same 36×36 footprint regardless of
 * the glyph inside, so e.g. the Marketplace diamond and the Settings
 * cog line up identically.
 *
 * Every tile uses the single green treatment — green rounded-square
 * border + faint green fill + green glyph (via `text-green-400`, which
 * plain lucide icons inherit through `currentColor`). There is no
 * per-variant styling: the whole rail is one consistent green icon set.
 */
/* ── MoneyBagIcon ────────────────────────────────────────────────
   ⚠️ NO LONGER CONSUMED BY ANY NAV ROW. It was Bag Work's glyph, and that
   row moved into the marketplace on 2026-10-11. Kept exported rather than
   deleted because the Bag Work tab may want it, and an exported component
   costs nothing; delete it if that never happens.
 * Round 27 (user-authorized): the Bag Work row's icon. Lucide ships no
 * money-bag glyph (Briefcase read as luggage), so this is a small inline
 * SVG in lucide's stroke conventions — 24×24 viewBox, currentColor
 * stroke, round caps/joins, strokeWidth prop — drawing a tied sack with
 * a $ face. Accepts the same {size, strokeWidth} the nav render passes.
 * Exported so MobileNavDrawer's Bag Work row renders the SAME glyph
 * instead of forking a copy. */
export function MoneyBagIcon({
  size = 25,
  strokeWidth = 2,
}: {
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      // TIGHTENED VIEWBOX, not a bigger `size`. The nav rows render every
      // icon at an explicit size={20}, so raising this component's default
      // does nothing — the call site wins. The sack occupies only x 5→19,
      // y 3→20.5 of the 24-unit box, so cropping to a 19-unit square centred
      // on it scales the glyph ~1.26x inside the SAME 20px footprint. It
      // fills more of NavIconTile's 36px square without the frozen nav row
      // changing at all.
      viewBox="2.5 2.5 19 19"
      // HOLLOW variant (2026-07-31, founder request), replacing the filled
      // sack that carried a $ knocked out of the fill. Two changes, both
      // deliberate:
      //   • Outline only. A solid sack was the single filled glyph in a rail
      //     of lucide outlines, so it read as a different icon family. This
      //     is back to stroke-on-transparent in lucide's conventions.
      //   • No $. The sack silhouette already says "money"; the symbol only
      //     survived as a mask cut-out, and at this size it was a knot of
      //     negative space rather than a legible character.
      // Size 22 -> 25 so the outline fills more of NavIconTile's 36px square
      // and holds its weight against the filled-looking lucide glyphs, while
      // still clearing the tile's border.
      fill="none"
      stroke="currentColor"
      // Compensated for the 19/24 viewBox crop above: without this the crop
      // would scale the stroke up too and the sack would read BOLDER than
      // the lucide glyphs it sits beside. Larger silhouette, same line
      // weight as its neighbours.
      strokeWidth={(strokeWidth * 19) / 24}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {/* Tied neck, then the sack body — same silhouette as the filled
          version so the row's shape is unchanged, just drawn not filled. */}
      <path d="M8 3h8l-1.9 3h-4.2L8 3Z" />
      <path d="M9.9 6h4.2c3 2.4 4.9 5.1 4.9 8a6.6 6.6 0 0 1-6.4 6.5h-1.2A6.6 6.6 0 0 1 5 14c0-2.9 1.9-5.6 4.9-8Z" />
    </svg>
  );
}

function NavIconTile({ children }: { children: React.ReactNode }) {
  return (
    <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-400/50 bg-green-400/10 text-green-400 transition-colors">
      {children}
    </span>
  );
}

/* ⚠️ "Create Coin" AND "Create Collection" ARE ONE ROW NOW (founder
   2026-10-13): "Merge create coin and create collection into one center-page
   console." The label went to "Create Token" on 2026-10-13 and was reverted
   the same day. The founder renamed it "Create Token" again on 2026-12-07:
   "Rename Create Coin to Create Token … Apply this globally".
   Both used to be separate entries pointing at surfaces that lived in
   different places and looked nothing alike — /launchpad?create=coin took the
   full width, /diamonds?create=collection opened a phone-width three-step
   modal. They are now the Coins and NFTs tabs of /create, which also carries
   Hybrids (404).

   Pre-sale JOINED them on 2026-10-13 as the console's fourth tab, so this
   list is two rows: "Create Token" opens the console (Coins / NFTs / Hybrid
   "404" / Pre-sale are tabs inside it) and the rest are Terminal composers.

   ONE THESIS ITEM (founder 2026-12-08): "combine Create Thesis and Create
   Thesis Market into a single Create Thesis menu item — same existing flow
   … labels and rendering only, no flow changes." It opens Create Thesis in
   place (the app-wide modal, through ThesisComposeContext), the flow the
   founder wants a market attached inside of later ("The market attachment
   becomes a toggle inside that creation flow rather than a separate menu
   entry"). The separate "Create Thesis Market" entry is gone; thesis markets
   are still made from the Thesis Markets tab and the dashboard. No callout
   item (founder 2026-12-07: "callouts are retired").

   CREATE COLLECTION IS BACK AS ITS OWN ROW (founder 2026-12-11: "Create menu
   updated to Create Post, Create Token, Create Thesis, Create Collection").
   It does not undo the 2026-10-13 merge: it opens the same console, on its
   NFTs tab (/create?tab=nfts, read by app/(app)/create/page.tsx), so the
   console stays the one place both are made. Its icon is that tab's own,
   as Create Token's is the Coins tab's. The marketplace's "+" menu still
   opens its own three-step modal; this row does not. */
const CREATE_OPTIONS = [
  { key: "token", label: "Create Token", icon: Coins },
  { key: "thesisPost", label: "Create Thesis", icon: TrendingUp },
  { key: "collection", label: "Create Collection", icon: Images },
] as const;

function CreateMenu({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const quote = useQuoteCompose();
  const thesis = useThesisCompose();
  const [open, setOpen] = useState(false);
  // Liquidity mode flips the Create button's hover drop-shadow glow green → blue.
  // (No constant glow at rest — the glow only appears on hover. The green bg/hover
  // classes are re-skinned by the .liquidity-theme CSS; these arbitrary-value
  // shadows can't be reached by class overrides, so we swap them here.)
  const { liquidityMode } = useTerminalMode();
  return (
    <div className={compact ? "relative" : "relative px-2 py-1"}>
      {/* compact (beta item 13): the 36px square of the rail's tiles, solid
          brand green like the collapsed rail's +; the full-width bar stays
          for every other caller. */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={compact ? "Create" : undefined}
        title={compact ? "Create" : undefined}
        data-testid={compact ? "footer-create-tile" : undefined}
        className={cn(
          compact
            ? "h-9 w-9 inline-flex items-center justify-center rounded-lg bg-green-400 text-black transition-all duration-150 ease-out hover:bg-green-300 active:scale-95"
            : "w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out will-change-transform active:translate-y-0 active:scale-[0.97] hover:-translate-y-0.5",
          !compact &&
            (liquidityMode
              ? "hover:shadow-[0_18px_40px_-12px_rgba(56,189,248,0.9)]"
              : "hover:shadow-[0_18px_40px_-12px_rgba(74,222,128,0.9)]")
        )}
      >
        <Plus size={18} strokeWidth={2.75} />
        {!compact && <span>Create</span>}
      </button>

      {open && (
        <>
          {/* Outside-click backdrop. */}
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div
            role="menu"
            aria-label="Create"
            className={cn(
              "absolute bottom-[calc(100%+2px)] z-50 p-1 rounded-2xl bg-ink-700 border border-ink-600 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]",
              compact ? "left-0 w-56" : "left-2 right-2"
            )}
          >
            {/* Create Post — opens the global composer (same action as the
                removed bottom-right Σ FAB + the mobile bottom-nav Σ button),
                distinct from the launchpad ?create=<kind> flows below. */}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                quote?.openCompose();
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-semibold text-ink-100 hover:bg-white/[0.08] hover:text-white transition-colors text-left"
            >
              <span className="shrink-0 text-green-400">
                <PenSquare size={18} strokeWidth={2} />
              </span>
              <span className="flex-1">Create Post</span>
            </button>
            {CREATE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    // Create Thesis opens in place (the app-wide modal), on
                    // every page and from both of this menu's mounts.
                    if (opt.key === "thesisPost") {
                      thesis?.openThesis();
                      return;
                    }
                    // Create Token and Create Collection: the merged console
                    // on its own route, Create Collection on its NFTs tab
                    // (Create Token's bare /create is the Coins tab). The
                    // Terminal's ?create=<kind> deep links (coin, presale,
                    // thesis, callout) still work for their other links;
                    // this menu no longer opens any of them.
                    router.push(opt.key === "collection" ? "/create?tab=nfts" : "/create");
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[14px] font-semibold text-ink-100 hover:bg-white/[0.08] hover:text-white transition-colors text-left"
                >
                  <span className="shrink-0 text-green-400">
                    <Icon size={18} strokeWidth={2} />
                  </span>
                  <span className="flex-1">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** Bottom-left Organizations tile — a small, square green icon button that
 *  opens the Badges & Subscriptions modal (the three-tier badge storefront:
 *  Matrix / Team Delta / Gold; /orgs stays reachable from the modal's
 *  footer). Pulled out of the main scrolling nav list and paired beside the
 *  Settings gear so the two form a tidy row of square controls directly
 *  under the diamond-points (PTS) pill. Shares the gear's exact 36×36
 *  green-tile treatment for a consistent matched pair; the active highlight
 *  keys off modal-open OR the /orgs route family. Follows the MaxAIModal
 *  precedent (local open state + portal overlay).
 *  [Authorized frozen-nav exception — this tile's Link→button swap only.] */
function OrganizationsIconButton({ pathname }: { pathname: string }) {
  // ORB-TO-DOCK, the platform rule: the storefront takes over the Docking
  // Station where one exists (>=1200px on a dock route) and falls back to
  // the floating modal everywhere else. Same hook the Callout board in this
  // very file already uses, so calling it from this subtree is proven safe.
  const badges = useBadgesLauncher();
  const active = badges.active || pathname.startsWith("/orgs");
  return (
    <>
      <button
        type="button"
        onClick={badges.open}
        onMouseEnter={preloadBadgesStorefront}
        onFocus={preloadBadgesStorefront}
        aria-label="Organizations"
        title="Organizations"
        aria-haspopup="dialog"
        aria-expanded={badges.active}
        aria-current={pathname.startsWith("/orgs") ? "page" : undefined}
        className={cn(
          // Same small square rounded green tile as the Settings gear so the
          // two icons read as a matched pair.
          "h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-all duration-150 ease-out active:scale-95",
          active
            ? "border-green-300 bg-green-400/20 text-green-300"
            : "border-green-400/50 bg-green-400/10 text-green-400 hover:border-green-300 hover:bg-green-400/20"
        )}
      >
        <HollowCheckSeal size={18} strokeWidth={active ? 2.5 : 2} />
      </button>
      {/* The MODAL fallback only. When the dock takes over, this is null and
          the storefront renders inside the column instead — see
          BadgesDockView for why that needed a variant prop on the modal. */}
      {badges.modal}
    </>
  );
}

/** Bottom-right Settings gear — a small, square green icon button that
 *  opens the same dropdown the old inline Settings row used to host
 *  (Settings / Bookmarks / Creator Studio / Dashboard). Sits apart from
 *  the main scrolling nav list so Settings stays one click away without
 *  taking a full row. The menu opens UPWARD + right-aligned because the
 *  gear lives at the very bottom-right of the rail. Closes on selection,
 *  outside-click, or Escape. */
function SettingsGearMenu({
  isAdmin,
  pathname,
}: {
  isAdmin: boolean;
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Highlight the gear when the user is on any settings-family route.
  const active =
    pathname.startsWith("/settings") ||
    pathname.startsWith("/bookmarks") ||
    pathname.startsWith("/studio") ||
    pathname.startsWith("/admin");

  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Settings"
        title="Settings"
        className={cn(
          // Small square rounded green tile — matches the NavIconTile
          // treatment used across the rail's icon set.
          "h-9 w-9 inline-flex items-center justify-center rounded-lg border transition-all duration-150 ease-out active:scale-95",
          open || active
            ? "border-green-300 bg-green-400/20 text-green-300"
            : "border-green-400/50 bg-green-400/10 text-green-400 hover:border-green-300 hover:bg-green-400/20"
        )}
      >
        <Settings size={18} strokeWidth={active ? 2.5 : 2} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Settings"
          // Opens upward (bottom-full) and right-aligned (right-0) since
          // the gear sits at the bottom-right corner of the rail.
          className="absolute right-0 bottom-[calc(100%+6px)] z-50 w-56 p-1 rounded-2xl bg-ink-700 border border-ink-600 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
        >
          <SettingsSubItem
            href="/settings"
            label="Settings"
            icon={<Settings size={18} strokeWidth={2} />}
            active={pathname.startsWith("/settings")}
            onSelect={() => setOpen(false)}
          />
          <SettingsSubItem
            href="/bookmarks"
            label="Bookmarks"
            icon={<Bookmark size={18} strokeWidth={2} />}
            active={pathname.startsWith("/bookmarks")}
            onSelect={() => setOpen(false)}
          />
          <SettingsSubItem
            href="/studio"
            label="Creator Studio"
            icon={<PenSquare size={18} strokeWidth={2} />}
            active={pathname.startsWith("/studio")}
            onSelect={() => setOpen(false)}
          />
          {isAdmin && (
            <SettingsSubItem
              href="/admin"
              label="Dashboard"
              icon={<BarChart3 size={18} strokeWidth={2} />}
              active={pathname.startsWith("/admin")}
              onSelect={() => setOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}

function SettingsSubItem({
  href,
  label,
  icon,
  active,
  onSelect,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onSelect?: () => void;
}) {
  return (
    <Link
      href={href}
      role="menuitem"
      onClick={onSelect}
      className={cn(
        "flex items-center gap-3 px-3 py-2 rounded-xl text-[14px] transition-all duration-150 ease-out active:scale-[0.98]",
        active
          ? "font-extrabold text-white bg-ink-800/60"
          : "text-ink-300 hover:bg-white/[0.08] hover:text-white"
      )}
    >
      <span className="shrink-0 text-green-400">{icon}</span>
      <span className="flex-1">{label}</span>
    </Link>
  );
}
