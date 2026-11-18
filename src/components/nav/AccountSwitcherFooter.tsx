// Account switcher footer + Add-account modal — shared by the
// desktop LeftSidebar and the mobile MobileNavDrawer.
//
// What it renders
// ---------------
// A three-row footer block that sits at the bottom of either sidebar:
//
//   1. Search bar — global search, navigates to /search on submit.
//      Replaces the old "Connect Wallet" pill — the wallet connect
//      flow now lives inside the ⋯ menu in row 2.
//   2. Linked-account avatars (small overlapping stack), when the
//      user has any.
//   3. Wallet row:
//        • LEFT  : Green Σ tile — THE PORTFOLIO TRIGGER. Opens the
//                  wallet panel on hover (desktop) or tap/click
//                  (everywhere, mobile included).
//        • RIGHT : 💎 PTS pill (mobile only — the desktop rail's
//                  Row-1 bar carries that number instead).
//
// ── 2026-10-09: THE WALLET ADDRESS IS NO LONGER ON THIS ROW ────────
// Founder decision: hide the truncated address entirely and move the
// hover bubble onto the Σ symbol itself, "showing just the symbol".
//
// What moved, and why nothing was lost:
//   • The address + its REAL copy button live inside PortfolioPanel
//     (its "Copy wallet address" pill), which is one hover or one tap
//     away behind the Σ. The address also rides this trigger's
//     `title` + `aria-label`, so a screen reader still hears it
//     without opening anything.
//   • The <Copy> icon that sat in the old address control was never
//     wired to the clipboard — that button's only onClick toggled
//     this panel. Removing it removed a misleading affordance, not a
//     working one. The copy that WORKS is the one in the panel.
//   • Chain logos (Phantom / MetaMask) rode the address and are gone
//     with it: "just the symbol" leaves no room for a second glyph,
//     and the connected wallet is still named in the Connect-wallet
//     control's tooltip inside the panel.
//
// ⚠️ The Σ no longer links to /feed. It was an <a href="/feed">; it is
// now a <button> that opens the panel. A Link could not carry this
// job: on touch there is no hover, so a navigating Σ would leave the
// panel — and therefore the address, the balance and the session
// controls — completely unreachable in the mobile drawer. /feed is the
// first row of the nav directly above, so nothing became unreachable.
//
// Why this lives in its own file
// ------------------------------
// Originally this was a private helper in MobileNavDrawer. When the
// desktop sidebar was redesigned to mirror the mobile drawer's
// footer, the helper moved here so both surfaces import the same
// component instead of forking the implementation. Keeping the
// linked-accounts switcher + Add-account modal + wallet picker in
// one place means a change to any of those — switch endpoint, modal
// copy, avatar size — is a single-file edit.
//
// `useRouter` is grabbed inside this component so callers don't have
// to thread it through.

"use client";

import Link from "next/link";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  // `Copy` is gone: the only <Copy> glyph in this file sat in the deleted
  // wallet-address control and was never wired to the clipboard. The copy
  // that actually copies lives in PortfolioPanel. Don't re-add a copy icon
  // here without a handler behind it.
  LogOut,
  Loader2,
  Search,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
// ── LAZY ────────────────────────────────────────────────────────────────
// The footer is mounted app-wide under the left rail. PortfolioPanel is a
// 45 KB / 3-module subtree (balances, the dashboard/referrals/membership
// tabs, WithdrawModal) that is ALREADY gated at render time — it only ever
// mounts inside `portfolioOpen && portfolioCoords && createPortal(...)`
// below. So this static import bought nothing but bundle weight on every
// page. next/dynamic keeps the exact same render path and fetches the panel
// with the click that opens it. Repo precedent: DockSemiExpanded.tsx:78.
const portfolio = warmableLazy(
  () => import("@/components/launchpad/PortfolioPanel"),
  (m) => m.PortfolioPanel
);
const PortfolioPanel = portfolio.Component;

/** Warm the portfolio panel from an idle tick, so the wallet row opens it in
 *  one commit instead of flashing an empty popover. */
/** PortfolioPanel's design width (its `w-[320px]`) and the floor on its
 *  fit scale — 0.82 keeps the panel's smallest 11px copy at 9px. */
const PORTFOLIO_DESIGN_W = 320;
const PORTFOLIO_MIN_K = 0.82;

export function preloadPortfolioPanel(): void {
  portfolio.warm();
}
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useWalletMe } from "@/components/wallet/WalletIdentityHeader";
import {
  preloadDiamondLeaderboard,
  useDiamondLeaderboardLauncher,
} from "@/components/dock/DiamondLeaderboardDockView";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { useTerminalMode } from "./TerminalModeContext";
import { useDiamondRewards } from "@/components/rewards/DiamondRewards";
import { PhantomLogo, MetaMaskLogo } from "@/components/wallet/WalletLogos";
import { formatPoints } from "@/lib/points";
import {
  WALLET_STORAGE_KEY,
  type WalletConnection,
  type WalletChain,
  shortenWalletAddress,
  loadStoredWallet,
  saveStoredWallet,
  connectPhantomWallet,
  connectMetaMaskWallet,
} from "@/lib/wallet/connectWallet";
import { clearUserLocalState } from "@/lib/clearUserLocalState";
import { apiErrorMessage, toast } from "@/lib/ui/toast";

/**
 * Max linked-extras a single Sigma session can hold simultaneously.
 * `linkedAccounts` is the list of OTHER accounts the user has linked
 * for one-tap switching — the active session is implied separately.
 * So the effective ceiling is 1 (active) + MAX_LINKED_EXTRAS = 3 total
 * accounts logged in at once, matching the product spec.
 */
export const MAX_LINKED_EXTRAS = 2;

export interface LinkedAccountRow {
  id: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    /** Privy embedded wallet. Preferred over walletAddress for display. */
    embeddedWalletAddress?: string | null;
    /** Externally connected wallet — fallback when there's no embedded one. */
    walletAddress?: string | null;
  };
}

/** first4…last4, the same shape used elsewhere in the app for Solana
 *  addresses (they're base58, not 0x-prefixed hex). */
function truncateAddress(a: string | null | undefined): string | null {
  if (!a) return null;
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export interface AccountSwitcherFooterProps {
  linkedAccounts: LinkedAccountRow[];
  /** Engagement points — rendered as a green diamond pill on the right. */
  points: number;
  /** Viewer identity — kept in the prop contract for the footer's
   *  callers (LeftSidebar / MobileNavDrawer). Previously fed the
   *  Points Parlor modal's "Your standing" card; the parlor is now
   *  consolidated into the /leaderboard page the PTS pill routes to. */
  viewerUsername: string;
  viewerDisplayName?: string | null;
  viewerAvatarUrl?: string | null;
  /** Privy-provisioned embedded Solana wallet address. Shown as the
   *  default green-Σ wallet row. If the user later connects an
   *  external wallet via the ⋯ menu, the connected address takes
   *  precedence and is shown instead. */
  embeddedWalletAddress?: string | null;
  /** The signed-in user's shareable referral link — rendered + copied by the
   *  wallet PortfolioPanel. Null when the user has no referral code. */
  referralUrl?: string | null;
  /** Fired after a successful linked-account switch. Typical caller:
   *  reload the page so server components pick up the new session. */
  onSwitched?: () => void;
  /** Render the Row-1 search field. Defaults TRUE so the mobile drawer is
   *  untouched: ShellTopBar is `hidden lg:block`, and MobileTopBar /
   *  BottomMobileNav carry no search, so on mobile this row is the ONLY
   *  search entry point in the app. The desktop LeftSidebar passes false —
   *  there the shell top bar's ⌘K input makes it a duplicate — and gets the
   *  diamond counter in its place. */
  showSearch?: boolean;
  /** "row" (founder 2026-10-23, beta item 13): the desktop rail's footer
   *  is ONE horizontal row — the rank tile, then `rowTiles` (Create and
   *  the action tiles the rail owns), then the Σ account-balance tile —
   *  every tile the 36px square of the nav's Marketplace / DEX tiles.
   *  "stack" is the original three-row layout the mobile drawer keeps. */
  variant?: "stack" | "panel";
  /** panel: the full-width Create control the rail places on top. */
  createSlot?: React.ReactNode;
  /** panel: the four action tiles that run right from the Σ on its eye line. */
  tiles?: React.ReactNode;
  /** Viewer's rank on the global diamond board and the board's size. Null
   *  rank renders the count alone rather than a fabricated position. */
  diamondRank?: number | null;
  diamondTotal?: number;
}

export function AccountSwitcherFooter({
  linkedAccounts,
  points,
  viewerUsername,
  viewerDisplayName,
  viewerAvatarUrl,
  embeddedWalletAddress,
  referralUrl,
  onSwitched,
  showSearch = true,
  variant = "stack",
  createSlot,
  tiles,
  diamondRank = null,
  diamondTotal = 0,
}: AccountSwitcherFooterProps) {
  const router = useRouter();
  // Diamond rewards bus — heart taps on Quick-Trade Q cards fly a diamond
  // down to the PTS counter below and bump `bonus`, which we ADD to the
  // server `points` so the pill reflects diamonds earned this session.
  // The `pointsRef` element is registered as the fly-to target.
  const rewards = useDiamondRewards();
  // Register the PTS PILL (the stable <button>) as the diamond fly-to
  // target — NOT the inner value <span>. The span is re-keyed on every
  // value change (to replay the count-pop), which remounts it and would
  // leave the bus holding a detached element whose getBoundingClientRect()
  // reads 0,0 — sending later diamonds to the top-left corner instead of
  // the counter. The button never remounts, so it stays a valid target.
  const pointsPillRef = useRef<HTMLAnchorElement>(null);
  // The desktop rail's counter is the wide bar under Create, not the pill —
  // the pill now renders on MOBILE ONLY (see Row 2). Both are registered
  // below; the bus already tracks every registered counter and flies to
  // whichever is actually visible, so exactly one is ever a live target.
  const pointsBarRef = useRef<HTMLAnchorElement>(null);
  // In Liquidity mode the shell runs blue, so the inline green glows + the
  // wallet Σ glyph (not class-based, so the CSS theme can't reach them) flip
  // to blue here.
  const { liquidityMode } = useTerminalMode();
  const accentGlyph = liquidityMode ? "#38bdf8" : "#4ade80";
  const accentGlowRgba = liquidityMode ? "56, 189, 248" : "74, 222, 128";
  useEffect(() => {
    // Register THIS footer's pill. The bus tracks every registered counter
    // (desktop + mobile footers can both be mounted) and flies to whichever
    // is visible, so the hidden one for the current breakpoint is ignored.
    if (!rewards) return;
    const unsubs = [pointsPillRef.current, pointsBarRef.current]
      .filter((el): el is HTMLAnchorElement => el !== null)
      .map((el) => rewards.registerCounter(el));
    return () => unsubs.forEach((u) => u?.());
  }, [rewards]);
  const livePoints = points + (rewards?.bonus ?? 0);
  const [searchQuery, setSearchQuery] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // The green PTS pill routes to /leaderboard (Diamond Leaderboard +
  // halving countdown). It previously opened the Points Parlor modal
  // in place; the parlor was consolidated into that page.
  // External-wallet connection (Phantom / MetaMask) read from the
  // shared `WALLET_STORAGE_KEY`. When non-null, it overrides the
  // embedded-wallet display so the user sees the address they
  // explicitly connected.
  const [connectedWallet, setConnectedWallet] =
    useState<WalletConnection | null>(null);
  // Portfolio dropdown — the same balance/quick-actions panel used by
  // the Sigma Terminal top-right. Triggered from the GREEN Σ TILE below
  // (it was the wallet-address control until 2026-10-09; see the
  // file header). Opens on BOTH hover and click — click matters, because
  // touch has no hover and this is the mobile drawer's only route to the
  // wallet. A short close delay on mouse-leave gives hover-intent so the
  // panel doesn't vanish while the pointer travels from the Σ into it.
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  // ⚠️ Wraps the Σ TILE. This ref is the outside-click guard's definition
  // of "inside" — see the effect below for what happens if it and the
  // trigger ever come apart.
  const portfolioRootRef = useRef<HTMLDivElement>(null);
  // The trigger button (for measuring where to anchor the panel — it is
  // the Σ tile, which is also the edge the panel left-aligns to) and the
  // portaled panel itself (so outside-click detection can exclude it —
  // the panel renders in document.body, outside portfolioRootRef).
  const portfolioTriggerRef = useRef<HTMLButtonElement>(null);
  const portfolioPanelRef = useRef<HTMLDivElement>(null);
  // Fixed viewport coords for the portaled panel. The left-nav <aside>
  // sets `overflow-hidden`, which would CLIP a normally-positioned
  // dropdown (and stack it under the Sigma Terminal content). Rendering
  // the panel in a body portal with fixed coords escapes both the clip
  // and the stacking context so it always paints on top.
  // `maxHeight` is the room above the trigger in px (measured, not 100vh —
  // on phones 100vh is taller than the visible viewport). `k` is the
  // panel's ONE scale factor (app-wide rule: same design, smaller): the
  // panel is authored at PORTFOLIO_DESIGN_W, and when the viewport to the
  // right of the trigger is narrower than that it zooms by k instead of
  // spilling off-screen. 1 everywhere it already fits (every desktop).
  const [portfolioCoords, setPortfolioCoords] = useState<{
    left: number;
    bottom: number;
    maxHeight: number;
    k: number;
  } | null>(null);
  // Scroll affordance for the panel's own scroll box: shows a bottom fade
  // while content (Buy crypto / History / the account row with Sign out)
  // sits below the visible window.
  const portfolioScrollRef = useRef<HTMLDivElement>(null);
  const [portfolioMoreBelow, setPortfolioMoreBelow] = useState(false);
  const updatePortfolioMoreBelow = () => {
    const el = portfolioScrollRef.current;
    if (!el) return;
    const more = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setPortfolioMoreBelow((m) => (m === more ? m : more));
  };
  const portfolioCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const cancelPortfolioClose = () => {
    if (portfolioCloseTimer.current) {
      clearTimeout(portfolioCloseTimer.current);
      portfolioCloseTimer.current = null;
    }
  };
  // Measure the trigger and anchor the panel just ABOVE it (the footer
  // sits at the bottom of the viewport, so the panel opens upward).
  //
  // ── A DOM QUERY DIED HERE, ON PURPOSE (2026-10-09) ────────────────
  // The panel has always been left-aligned to the green Σ tile, because
  // that tile's left edge is the cleanest vertical gutter line in the
  // footer. When the trigger was the ADDRESS control sitting to the Σ's
  // right, that alignment could only be found by reaching across the
  // DOM for it:
  //
  //   portfolioRootRef.current.closest(".space-y-2")
  //     .querySelector('a[aria-label="Sigma Wallet — Connected"]')
  //
  // — three separate couplings (a layout class, an element tag, and an
  // exact aria-label string) with a silent failure mode: a miss fell
  // back to `r.left - 38`, a guess that happened to land in the right
  // place for one footer layout and would have drifted with no error
  // the moment anything moved.
  //
  // The Σ tile IS the trigger now, so `r.left` is already exactly the
  // edge we were hunting for. The query, the fallback and all three
  // couplings are gone — do not reintroduce them; if the panel ever
  // needs to align to something other than its trigger, pass a second
  // ref rather than querying for a label.
  const positionPortfolio = () => {
    const el = portfolioTriggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const k = Math.min(
      1,
      Math.max(
        PORTFOLIO_MIN_K,
        (window.innerWidth - r.left - 8) / PORTFOLIO_DESIGN_W
      )
    );
    setPortfolioCoords({
      left: r.left,
      bottom: window.innerHeight - r.top + 8,
      // Same expression the old `calc(100vh - bottom - 8px)` meant: the
      // space between the viewport top and the trigger, less both 8px gaps.
      maxHeight: Math.max(0, r.top - 16),
      k,
    });
  };
  const openPortfolio = () => {
    cancelPortfolioClose();
    positionPortfolio();
    setPortfolioOpen(true);
  };
  const schedulePortfolioClose = () => {
    cancelPortfolioClose();
    portfolioCloseTimer.current = setTimeout(
      () => setPortfolioOpen(false),
      160
    );
  };

  const atAccountCap = linkedAccounts.length >= MAX_LINKED_EXTRAS;

  // Hydrate any previously-connected external wallet, then keep
  // the value in sync if another tab connects/disconnects. The
  // `storage` event only fires for *other* tabs, so the same-tab
  // wallet-picker callback also writes setState directly.
  useEffect(() => {
    setConnectedWallet(loadStoredWallet());
    function onStorage(e: StorageEvent) {
      if (e.key !== WALLET_STORAGE_KEY) return;
      setConnectedWallet(loadStoredWallet());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Click-outside / Esc closes the Portfolio panel. The panel is
  // portaled to document.body (outside portfolioRootRef), so we exclude
  // BOTH the trigger wrapper and the panel itself from "outside."
  //
  // ⚠️ THE REF BOUNDARY MUST MOVE WITH THE TRIGGER. This guard's only
  // notion of "inside" is portfolioRootRef ∪ portfolioPanelRef. When the
  // trigger moved onto the Σ tile (2026-10-09), portfolioRootRef moved
  // with it — it now wraps the Σ tile, not the deleted address control.
  // Had it been left where it was, the Σ would have sat OUTSIDE the
  // boundary and every click on it would have registered as an outside
  // click, closing the panel in the same gesture that opened it: a
  // trigger that visibly does nothing, with no error anywhere.
  useEffect(() => {
    if (!portfolioOpen) return;
    function onPointer(e: PointerEvent) {
      const t = e.target as Node;
      if (
        portfolioRootRef.current?.contains(t) ||
        portfolioPanelRef.current?.contains(t)
      ) {
        return;
      }
      setPortfolioOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setPortfolioOpen(false);
    }
    // Keep the portaled panel glued to the trigger if the layout shifts.
    function reposition() {
      positionPortfolio();
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [portfolioOpen]);

  // Keep the "more below" fade honest as the panel's content loads in
  // (balances, the identity header) and as the window resizes.
  const portfolioPlaced = portfolioCoords !== null;
  useEffect(() => {
    if (!portfolioOpen) return;
    const el = portfolioScrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updatePortfolioMoreBelow);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    updatePortfolioMoreBelow();
    return () => ro.disconnect();
  }, [portfolioOpen, portfolioPlaced]);

  // Clear any pending hover-close timer on unmount.
  useEffect(() => () => cancelPortfolioClose(), []);

  async function switchTo(linkId: string) {
    try {
      const res = await fetch(
        `/api/me/linked-accounts/${linkId}/switch`,
        { method: "POST" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // The stored refresh token is encrypted at rest with a key derived
        // from SUPABASE_SERVICE_ROLE_KEY unless LINKED_ACCOUNT_TOKEN_KEY is
        // set (src/lib/linkedAccountToken.ts), so rotating either one leaves
        // existing links unreadable. That IS recoverable — adding the account
        // again upserts a fresh token onto the same row — but only if the
        // alert says so; the raw "INVALID_OR_EXPIRED_LINK" gave the user
        // nothing to act on.
        const expired =
          data.detail === "TOKEN_UNREADABLE" ||
          data.error === "INVALID_OR_EXPIRED_LINK";
        throw new Error(
          expired
            ? "That link expired. Add the account again to reconnect it."
            : apiErrorMessage(
                // `detail` here is a Supabase/internal message, not copy.
                { error: data.error },
                {
                  SWITCH_FAILED: "Couldn't switch accounts. Please try again.",
                  NOT_FOUND: "That linked account is no longer available.",
                },
                `Switch failed (${res.status})`
              )
        );
      }
      // A switch changes the acting user exactly as much as a sign-out
      // does, so the same wipe applies — this is the path that leaked most
      // often, since switching accounts is a first-class feature here.
      clearUserLocalState();
      onSwitched?.();
    } catch (e) {
      // House toast, not alert(): a native alert blocks the tab, live-room
      // audio included.
      toast((e as Error).message);
    }
  }

  // Unlink one stored account. DELETE /api/me/linked-accounts/[id] existed
  // with no caller, so once two accounts were linked the cap (above) locked
  // the Add button forever and a link could never be replaced or revoked.
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  async function unlink(link: LinkedAccountRow) {
    if (unlinkingId) return;
    if (
      !window.confirm(
        `Remove @${link.user.username} from this account's switcher? You can add it again later.`
      )
    ) {
      return;
    }
    setUnlinkingId(link.id);
    try {
      const res = await fetch(`/api/me/linked-accounts/${link.id}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 404) {
        const data = await res.json().catch(() => ({}));
        throw new Error(
          apiErrorMessage(data, {}, `Couldn't remove @${link.user.username}.`)
        );
      }
      toast(`Removed @${link.user.username}`);
      router.refresh();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setUnlinkingId(null);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // Best-effort: hit the sign-out endpoint, then hard-redirect to
      // the public landing page. Hard nav (not router.push) so every
      // server component re-renders against the cleared cookie.
      await fetch("/api/auth/signout", { method: "POST" }).catch(() => null);
    } finally {
      // Wipe per-user browser storage. No sigma:* key is user-scoped, so
      // without this the next account signing in on this browser inherits
      // the previous user's hearts, watchlist, wallet, trade presets and —
      // worst — their armed one-click quickbuy amount.
      clearUserLocalState();
      window.location.href = "/";
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  // Resolve which address to render in the wallet row.
  //
  // Privy provisions an embedded Solana wallet on signup, so once
  // a user is past auth the default state is ALWAYS "connected."
  // Resolution order:
  //   1. External wallet the user explicitly connected (Phantom /
  //      MetaMask) → its address + chain logo (full chain info).
  //   2. Privy embedded wallet → its address, no chain logo (the
  //      embedded wallet is implicit so we don't need to label it).
  //   3. Neither present → null. The address chip shows an em dash with
  //      copy disabled — never a fake placeholder address. (The real
  //      embedded wallet is now threaded from the layout, so signed-in
  //      users with a provisioned Privy wallet always hit case 1 or 2.)
  // Third tier: the LIVE Privy wallet. The first two tiers are both
  // persisted values — an external connection in localStorage, then the
  // User.embeddedWalletAddress column — and that column has exactly one
  // writer: POST /api/me/bootstrap at signup, fed by a timed poll for
  // Privy's address. If Privy hadn't minted the wallet before that poll
  // expired the column was never written, and NOTHING back-fills it, so
  // the row stays null forever and this pill rendered a bare em dash for
  // a user who does have a wallet.
  //
  // PortfolioPanel already guarded against exactly this (`address ??
  // wallet.address`), which is why the open panel could show the address
  // while the trigger beside it showed "—". Reading the same hook here
  // puts both surfaces on one precedence chain instead of two.
  const sigmaWallet = useSigmaWallet();
  // Identity for the wallet panel's header card. Held HERE, not in the
  // panel: the panel is unmounted on close and its trigger opens on
  // HOVER, so fetching down there would refire /api/me on every
  // incidental mouse pass. This component stays mounted for the life of
  // the rail, so the read happens once on first open and is then kept.
  const walletMe = useWalletMe(portfolioOpen);
  // Diamond board: dock where the orb exists, modal where it does not. The
  // counter STAYS an <a href="/leaderboard"> — onTriggerClick intercepts only
  // the plain left click, so cmd/middle-click still opens the real page and
  // the status bar still shows a real URL.
  const diamondBoard = useDiamondLeaderboardLauncher();
  // ── Rank-bar content ──────────────────────────────────────────────
  // The desktop rail's bar under Create carries THREE values: the handle,
  // the rank, and the live diamond total. All three are OPTIONAL and are
  // omitted rather than faked:
  //   • no handle (viewerUsername null / empty / whitespace) → the whole
  //     "@" chunk is dropped. Never a bare "@" and never the literal
  //     "undefined" that `@${viewerUsername}` would print.
  //   • no rank (diamondRank null — the ranked scan can be unavailable)
  //     → the rank chunk is dropped. Never "#—" or "#0".
  //   • no usable total → dropped rather than printing "NaN PTS" (see
  //     hasTotal below). A user with no rank still sees their points, and
  //     a genuine zero balance still renders "0 PTS" — that is a real
  //     value, not a placeholder.
  // If ALL are missing the bar would render as an empty green rectangle,
  // so it falls back to naming its own destination. That is a labelled
  // control, not a fabricated stat.
  const viewerHandle = viewerUsername?.trim()
    ? `@${viewerUsername.trim()}`
    : null;
  // THE 6-CHARACTER HANDLE, as asked for. "@" counts toward the six — the
  // founder's own example is "@degen", which is exactly 6 — so a longer
  // handle shows five characters plus an ellipsis ("@crypt…").
  //
  // A previous pass measured that a 6-char handle leaves only ~5px of slack
  // at the absolute worst case (5-digit rank AND a 7-digit total) and
  // replaced it with an avatar outright. That went too far: it removed the
  // handle from every ordinary case too, where it fits with ~21px to spare,
  // and the founder asked to SEE their handle. The tight case is handled
  // where it belongs instead — the handle is the only flexible chunk here
  // (min-w-0 + truncate), so under pressure it gives up a character while
  // the rank and the total, which must never be cut, stay whole. That is the
  // founder's own fallback rule applied continuously rather than as a
  // one-time swap, and it needs no runtime measurement.
  const HANDLE_MAX_CHARS = 6;
  const handleChunk =
    viewerHandle && viewerHandle.length > HANDLE_MAX_CHARS
      ? `${viewerHandle.slice(0, HANDLE_MAX_CHARS)}…`
      : viewerHandle;
  // Kept for the no-handle case: a viewer with a picture but no resolved
  // handle still gets an identity tile rather than a bar that opens with a
  // number. <Avatar> falls back to the first letter of `alt`, but an EMPTY
  // alt would paint an empty grey square — a control that looks like a
  // missing image — so the tile needs a real identity to draw.
  const identityLabel =
    viewerUsername?.trim() || viewerDisplayName?.trim() || null;
  const hasIdentityTile = !handleChunk && Boolean(viewerAvatarUrl || identityLabel);
  const rankChunk =
    diamondRank != null ? `Rank: #${diamondRank.toLocaleString()}` : null;
  // The live total, restored to the FACE of the bar (it had been demoted to
  // the tooltip, which left the desktop rail displaying the number nowhere —
  // the Row-3 PTS pill is `showSearch &&`, i.e. mobile drawer only).
  //
  // `livePoints`, NOT the static `points` prop: this element is the
  // DiamondRewards fly-to target, so the figure a landing diamond animates
  // into has to be the one that already includes this session's bonus.
  //
  // Abbreviated through the app's existing formatPoints (1,234 → "1,234";
  // 12,480 → "12.5K"; 1,234,567 → "1.2M") — the SAME helper the mobile PTS
  // pill uses, so the two surfaces never disagree, and a seven-figure
  // balance costs 32px instead of 54px. `points` is typed number and
  // LeftSidebar defaults it to 0, but the finite check is cheap insurance:
  // a NaN would otherwise render as the literal "NaN PTS".
  const hasTotal = Number.isFinite(livePoints);
  const totalChunk = hasTotal ? formatPoints(livePoints) : null;
  // Tooltip + accessible name = the PRECISE expansion of what the face now
  // shows, not a repeat of it: the exact unabbreviated total (the face shows
  // "12.5K") and the size of the board (the face shows only the position).
  // Built by joining resolved chunks so a missing half drops out cleanly
  // instead of leaving a dangling "·", and so a zero-size board can't
  // produce "rank 7 of 0".
  const barFacts = [
    // "Your account" when the handle hasn't resolved: the tooltip still
    // needs a SUBJECT, or a handle-less viewer gets a bare "12,480 diamond
    // points" with no indication whose they are.
    viewerHandle ?? "Your account",
    diamondRank != null
      ? diamondTotal > 0
        ? `rank ${diamondRank.toLocaleString()} of ${diamondTotal.toLocaleString()}`
        : `rank ${diamondRank.toLocaleString()}`
      : null,
    hasTotal ? `${livePoints.toLocaleString()} diamond points` : null,
  ].filter((v): v is string => Boolean(v));
  // TWO joins, deliberately. The middot is right on a visual tooltip, but
  // screen readers commonly skip U+00B7 entirely, which would run the facts
  // together as one breathless phrase ("at degen twelve thousand four
  // hundred eighty diamond points"). The accessible name uses commas so the
  // reader pauses between them.
  const barSummary = barFacts.join(" · ");
  const barSummarySpoken = barFacts.join(", ");
  // Still resolved, still three-tier — the panel renders it (`address=`
  // below) and the Σ trigger names it in its tooltip + accessible name.
  // What changed on 2026-10-09 is only that the footer no longer PRINTS it.
  const displayedAddress: string | null =
    connectedWallet?.address ?? embeddedWalletAddress ?? sigmaWallet.address ?? null;
  // `displayedChain` was here: a WalletChain used to pick a Phantom /
  // MetaMask logo beside the truncated address. The address is hidden and
  // the Σ shows "just the symbol", so there is nothing for a chain glyph
  // to sit next to and the value had no reader. `connectedWallet` itself is
  // very much still live — it feeds the address precedence above, the
  // wallet picker's `activeChain`, and the Connect-wallet control's
  // tooltip, which is where the connected chain is still named.

  // Account-action menu — rendered INSIDE the wallet dropdown
  // (PortfolioPanel `accountMenu`). Replaces the old standalone ⋯ menu.
  // Each action first closes the Portfolio panel, then runs (so the
  // opened modal isn't stacked behind a lingering popover).
  const closePortfolioThen = (fn: () => void) => {
    setPortfolioOpen(false);
    fn();
  };
  const accountMenu = (
    // Compact horizontal row of icon-only session controls, pinned at
    // the very bottom of the wallet panel: Add another account · Connect
    // wallet · Sign out. Each is a square tile with a tooltip (title +
    // aria-label) so the row stays tidy without text labels. Sized at
    // 44px with gap-3.5 + a touch of vertical padding so the controls
    // feel comfortably tappable rather than cramped.
    <div className="py-1">
    {linkedAccounts.length > 0 && (
      // Linked accounts with a remove control each — the only way to free a
      // slot under the MAX_LINKED_EXTRAS cap or revoke a stored link.
      <ul className="mb-2.5 space-y-1" aria-label="Linked accounts">
        {linkedAccounts.map((a) => (
          <li
            key={a.id}
            className="flex items-center gap-2 rounded-xl border border-ink-700/80 px-2 py-1.5"
          >
            <span className="h-6 w-6 shrink-0 overflow-hidden rounded-full">
              <Avatar src={a.user.avatarUrl} alt={a.user.username} size={24} />
            </span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink-200">
              @{a.user.username}
            </span>
            <button
              type="button"
              onClick={() => unlink(a)}
              disabled={unlinkingId !== null}
              aria-label={`Remove @${a.user.username} from switcher`}
              title={`Remove @${a.user.username}`}
              className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-lg text-ink-400 hover:text-red-300 hover:bg-red-500/10 transition disabled:opacity-50"
            >
              {unlinkingId === a.id ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <X size={13} />
              )}
            </button>
          </li>
        ))}
      </ul>
    )}
    <div className="flex items-center justify-center gap-3.5">
      <button
        type="button"
        onClick={() => {
          if (atAccountCap) return;
          closePortfolioThen(() => setAddOpen(true));
        }}
        disabled={atAccountCap}
        aria-disabled={atAccountCap}
        aria-label="Add another account"
        title={
          atAccountCap
            ? `Maximum ${MAX_LINKED_EXTRAS + 1} accounts. Remove one above to add another.`
            : "Add another account"
        }
        className="h-11 w-11 inline-flex items-center justify-center rounded-xl border border-ink-700 text-green-400 hover:bg-white/[0.06] hover:border-green-400/40 transition-all duration-150 ease-out active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:border-ink-700"
      >
        <UserPlus size={18} className="shrink-0" />
      </button>

      <button
        type="button"
        onClick={() => closePortfolioThen(() => setWalletPickerOpen(true))}
        aria-label={connectedWallet ? "Change wallet" : "Connect wallet"}
        title={
          connectedWallet
            ? `Change wallet · ${connectedWallet.chain === "solana" ? "Phantom" : "MetaMask"} ${shortenWalletAddress(connectedWallet.address)}`
            : "Connect wallet — Phantom or MetaMask"
        }
        className="h-11 w-11 inline-flex items-center justify-center rounded-xl border border-ink-700 text-green-400 hover:bg-white/[0.06] hover:border-green-400/40 transition-all duration-150 ease-out active:scale-95"
      >
        <Wallet size={18} className="shrink-0" />
      </button>

      <button
        type="button"
        onClick={() => closePortfolioThen(() => signOut())}
        disabled={signingOut}
        aria-label="Sign out"
        title="Sign out"
        className="h-11 w-11 inline-flex items-center justify-center rounded-xl border border-ink-700 text-red-300 hover:bg-red-500/10 hover:border-red-400/40 transition-all duration-150 ease-out active:scale-95 disabled:opacity-60"
      >
        {signingOut ? (
          <Loader2 size={18} className="animate-spin shrink-0" />
        ) : (
          <LogOut size={18} className="shrink-0" />
        )}
      </button>
    </div>
    </div>
  );

  // The rank bar (desktop stack), the Σ trigger and the linked-accounts row
  // are built once and placed by whichever layout is on: the three-row
  // "stack" below, or the single "row" the desktop rail asks for (beta
  // item 13). Each is mounted exactly once either way.
  const rankBar = (
    <Link
      ref={pointsBarRef}
      href="/leaderboard"
      onClick={diamondBoard.onTriggerClick}
      // Warm the lazy board chunk on hover/focus so the intercepted
      // click paints as fast as the old static import did.
      onMouseEnter={preloadDiamondLeaderboard}
      onFocus={preloadDiamondLeaderboard}
      // Precise expansion of the visible face — exact total + board
      // size. See barFacts above for why this is joined, not templated.
      title={barSummary || "Diamond Leaderboard"}
      aria-label={
        barSummarySpoken
          ? `${barSummarySpoken} — open Diamond Leaderboard`
          : "Open Diamond Leaderboard"
      }
      // rounded-xl, not rounded-full: it reads as a bar sharing the
      // Create button's rectangle rather than a stray pill, and it is
      // the same radius Create uses.
      // LEFT-PACKED, not justify-between. space-between divides the
      // slack by the number of GAPS, so when a chunk drops out the
      // survivors get flung to opposite edges: with `rankChunk` null it
      // opened a measured 141px hole in the middle of a 248px bar. That
      // state is not exotic — getLayoutDiamondRank returns rank null for
      // anyone missing from the 60s-cached ranked scan, i.e. exactly a
      // user who just finished onboarding, so the hole would greet new
      // accounts. Packing left keeps one consistent gap-2 rhythm in
      // every combination and spends the slack as trailing padding
      // inside the pill, where it reads as air rather than a gap.
      className="flex h-10 w-full items-center justify-start gap-2 rounded-xl border border-green-400/50 bg-green-400/[0.07] px-3 text-green-300 transition-all duration-150 ease-out hover:border-green-300 hover:bg-green-400/[0.12] active:scale-[0.99]"
    >
      {/* 1 — IDENTITY. Square with rounded corners: 24px inside the
          40px bar leaves 8px of breathing room top and bottom, and at
          that size <Avatar>'s own radius already resolves to 8px, so
          the repo's `!rounded-lg` idiom is exactly what it paints
          rather than fighting it. shrink-0 — it is a picture, and a
          squashed avatar is a broken avatar. */}
      {handleChunk ? (
        <span className="min-w-0 truncate text-[13px] font-extrabold leading-[15px]">
          {handleChunk}
        </span>
      ) : hasIdentityTile ? (
        <Avatar
          src={viewerAvatarUrl ?? null}
          alt={identityLabel ?? "Your account"}
          size={24}
          className="!rounded-lg shrink-0"
        />
      ) : null}

      {/* 2 — RANK. shrink-0: a truncated rank is a wrong rank. */}
      {rankChunk && (
        <span className="shrink-0 text-[11px] font-semibold tabular-nums text-green-400/70">
          {rankChunk}
        </span>
      )}

      {/* 3 — ◆ + TOTAL, as one tight pair (gap-1) so the glyph reads as
          the number's unit rather than as a third free-floating item
          that justify-between would push away from it. */}
      {totalChunk ? (
        <span className="flex shrink-0 items-center gap-1">
          <DiamondGlyph size={15} className="shrink-0 text-green-300" />
          {/* Re-keyed on every value change so the shared
              sigma-count-pop replays when a diamond lands — the fly-to
              target stays the <Link> (pointsBarRef), which never
              remounts, so the bus keeps a live element. */}
          <span
            key={livePoints}
            className="sigma-count-pop shrink-0 text-[12px] font-extrabold tabular-nums"
            style={{
              textShadow: `0 0 4px rgba(${accentGlowRgba}, 0.45)`,
            }}
          >
            {totalChunk}
          </span>
        </span>
      ) : !rankChunk ? (
        // Neither stat resolved — name the destination rather than
        // leave a green rectangle holding only an avatar. A labelled
        // control, not a fabricated stat.
        <span className="shrink-0 text-[13px] font-extrabold">
          Leaderboard
        </span>
      ) : null}
    </Link>
  );
  // The rank TILE (row layout): the same leaderboard launcher as the bar,
  // as a 36px square — the diamond over a compact figure (rank when it
  // resolved, the diamond total otherwise), the full facts in the tooltip.
  const linkedAccountsRow = (
    <>
        {linkedAccounts.length > 0 && (
        <div className="flex items-center">
          {linkedAccounts.map((a, i) => (
            <button
              key={a.id}
              type="button"
              onClick={() => switchTo(a.id)}
              // The address rides the tooltip + accessible name rather than
              // rendering inline: this is a deliberately compact overlapping
              // avatar cluster (-ml-2.5), and inline text would break the
              // frozen footer layout. Prefer the Privy embedded wallet, fall
              // back to a connected external one, and say so plainly when an
              // account has neither instead of showing an empty gap.
              title={
                truncateAddress(
                  a.user.embeddedWalletAddress ?? a.user.walletAddress
                )
                  ? `Switch to @${a.user.username} · ${truncateAddress(
                      a.user.embeddedWalletAddress ?? a.user.walletAddress
                    )}`
                  : `Switch to @${a.user.username} · no wallet yet`
              }
              aria-label={
                truncateAddress(
                  a.user.embeddedWalletAddress ?? a.user.walletAddress
                )
                  ? `Switch to @${a.user.username}, wallet ${truncateAddress(
                      a.user.embeddedWalletAddress ?? a.user.walletAddress
                    )}`
                  : `Switch to @${a.user.username}, no wallet yet`
              }
              className={
                "shrink-0 h-9 w-9 rounded-full overflow-hidden ring-2 ring-black hover:ring-white transition relative " +
                (i === 0 ? "" : "-ml-2.5")
              }
              style={{ zIndex: linkedAccounts.length - i }}
            >
              <Avatar
                src={a.user.avatarUrl}
                alt={a.user.username}
                size={36}
              />
            </button>
          ))}
        </div>
      )}

    </>
  );
  const sigmaTrigger = (
    <div
      ref={portfolioRootRef}
      className="relative shrink-0"
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") openPortfolio();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") schedulePortfolioClose();
      }}
    >
      {/* Sigma tile — square with rounded corners, the Σ painted in
          brand green (blue in Liquidity mode). The tile background
          uses the matching tinted accent so it reads as a cohesive
          coloured chip rather than a bare icon.

          A <button>, not the <a href="/feed"> it used to be: this
          is the portfolio trigger now, and it has to WORK ON TOUCH,
          where there is no hover to open the panel with. See the
          file header for why /feed was safe to drop.

          It opens UPWARD (the panel is bottom-anchored) since this
          footer sits at the bottom of the viewport. */}
      <button
        ref={portfolioTriggerRef}
        type="button"
        onClick={() => {
          if (!portfolioOpen) positionPortfolio();
          setPortfolioOpen((v) => !v);
        }}
        // Warm the lazy PortfolioPanel chunk before the surface is
        // needed: hover already mounts it via openPortfolio, so these
        // two cover the paths that DON'T hover — keyboard focus, and
        // the touch press that precedes a tap.
        onFocus={preloadPortfolioPanel}
        onPointerDown={preloadPortfolioPanel}
        aria-haspopup="dialog"
        aria-expanded={portfolioOpen}
        // THE ADDRESS SURVIVES HERE. It is off the visible row by
        // founder decision, but withholding it from the accessible
        // name too would leave a screen-reader user with an
        // unlabelled green square. "not connected" rather than a
        // guess when nothing resolved — the panel behind this button
        // shows an em dash in the same case.
        aria-label={`Sigma Wallet — ${
          displayedAddress
            ? shortenWalletAddress(displayedAddress)
            : "not connected"
        } — open portfolio`}
        title={
          displayedAddress
            ? `Sigma Wallet ${shortenWalletAddress(displayedAddress)} — open portfolio`
            : "Sigma Wallet — open portfolio"
        }
        className={cn(
          // Tile sized to match the PTS pill's exact height
          // (h-8 = 32px) so the Sigma symbol and the points
          // pill read as a cohesive pair on the same row.
          // Width matches height (square tile) so the symbol
          // stays proportional. Default state is GREEN
          // (connected) since Privy provisions on signup —
          // see displayedAddress fallback above.
          "h-8 w-8",
          "rounded-lg inline-flex items-center justify-center border p-0 transition-all duration-150 ease-out active:scale-95",
          // Open state brightens the tile the way the old address
          // control did, so the trigger reads as "currently showing
          // you something" rather than looking identical open and
          // closed.
          portfolioOpen
            ? "bg-green-500/30 border-green-300"
            : "bg-green-500/20 border-green-400 hover:bg-green-500/30 hover:border-green-300"
        )}
        style={{
          boxShadow: `0 0 12px rgba(${accentGlowRgba}, 0.35)`,
        }}
      >
        {/* Clean Σ glyph only — no internal rounded-square
            frame. The tile itself supplies the tinted
            background + the single outer border; the
            SigmaMark's default white stroke used to paint
            a SECOND ring on top of that, which the user
            flagged as a wrong-looking "outer border on the
            logo." Setting stroke + fill to transparent
            drops the inner rect entirely so what remains
            is just the Σ mark in blue/green, centered. */}
        {/* Σ scaled to fit snug inside the 32px tile. The
            SigmaMark renders the glyph at 80% of `size`,
            so passing 26 produces a ~21px visible Σ —
            proportional to the previous 30-in-36 ratio. */}
        <SigmaMark
          size={26}
          fill="transparent"
          stroke="transparent"
          glyphFill={accentGlyph}
        />
      </button>

      {/* The ⋯ account menu used to live under this tile. Its actions
          (Add another account, Connect / change wallet, Sign out) now
          live INSIDE the wallet dropdown (PortfolioPanel
          `accountMenu`) — which the Σ above is now the only way to
          reach, so the Σ is load-bearing for session controls too. */}

      {portfolioOpen &&
        portfolioCoords &&
        createPortal(
          <div
            ref={portfolioPanelRef}
            style={{
              position: "fixed",
              left: portfolioCoords.left,
              bottom: portfolioCoords.bottom,
              zIndex: 120,
              // TOP-CLAMPED. This panel is bottom-anchored, so it
              // grows UPWARD and its top edge can walk off the top of
              // a short window — where the banner, the very thing the
              // header exists to show, is the first casualty. Growing
              // the banner frame to a true 3:1 (74px → 106px, which is
              // what makes a centred crop lose zero pixels) pushed the
              // minimum usable viewport from ~840px to ~872px and
              // opened a band where the top clipped.
              //
              // Capping the height to whatever is actually above the
              // trigger removes that band entirely, and keeps working
              // if the panel's content grows again later — which a
              // hand-picked frame height would not. `bottom` is
              // measured from the trigger, so this expression is the
              // exact space available; the 8px matches the offset in
              // that same measurement.
              // (The cap itself — portfolioCoords.maxHeight, the room
              // above the trigger — is applied on the scroll box below.)
            }}
            onMouseEnter={cancelPortfolioClose}
            onMouseLeave={schedulePortfolioClose}
          >
            <div
              ref={portfolioScrollRef}
              onScroll={updatePortfolioMoreBelow}
              // The scroll box is this inner div, not the positioned
              // portal div: the portal div only positions, this box carries
              // the top clamp (in real, unzoomed px) and scrolls, so the
              // sticky fade below has a scroll container to stick to.
              style={{ maxHeight: portfolioCoords.maxHeight, overflowY: "auto", overscrollBehavior: "contain" }}
            >
            {/* ONE scale factor k (see portfolioCoords). The wrapper is
                the zoomed box, so the outer div's left/bottom/max-height
                stay in real px; CSS zoom scales the layout box too, so a
                k<1 panel is genuinely narrower — nothing spills. */}
            <div style={portfolioCoords.k < 1 ? { zoom: portfolioCoords.k } : undefined}>
            {/* +5px top padding (pt-4 16px → 21px) grows the
                bottom-anchored panel's height by 5px, raising its
                top edge to fully cover the element peeking through
                above it. Footer dropdown only. */}
            <PortfolioPanel
              address={displayedAddress}
              referralUrl={referralUrl}
              // No-header case (21px): +5px over PortfolioPanel's own
              // p-4, so this bottom-anchored panel's top edge rises
              // over an element that peeks through above it.
              //
              // HEADER CASE: NO CLASS — the panel's own p-4 stands, and
              // WalletIdentityHeader's `-mx-4 -mt-4` cancels it exactly
              // so the banner is full-bleed into the panel's rounded
              // top corners (which is why PortfolioPanel carries
              // `overflow-hidden`).
              //
              // A 20px top pad was tried here to "drop the banner 20px
              // so it stops clipping user banners". BOTH halves of that
              // measured false and it was reverted:
              //   • CLIP: unchanged. Toggling 16↔36px on the live node
              //     left objectFit cover / objectPosition 50% 50% and
              //     the crop byte-identical. The crop is purely
              //     frame-vs-image ratio, and it is fixed in
              //     WalletIdentityHeader by making that frame a true
              //     aspect-[3/1] — the ratio the app authors banners
              //     at — so a CENTRED cover crop loses nothing.
              //     Measured after that change: croppedTop 0.00 /
              //     croppedBottom 0.00 on both dropdowns. Do NOT
              //     re-pin object-position to an edge; anchoring to
              //     one side is what threw the whole overflow off the
              //     other and caused the original complaint.
              //   • POSITION: unchanged. This panel is position:fixed
              //     and BOTTOM-anchored (`bottom:` above), so padding
              //     grows it UPWARD: panelHeight 738.25→758.25,
              //     panelTop 159.75→139.75, bannerScreenY 160.75→160.75
              //     — delta 0.00. All it bought was a 20px band of bare
              //     panel behind the rounded corners, breaking the
              //     full-bleed the top bar's copy of this same header
              //     still has, and costing 20px of viewport fit.
              className={walletMe ? undefined : "pt-[21px]"}
              // `showDashboard` used to be passed here. The prop and the
              // button it gated are gone (founder, 2026-10-09): the nav
              // row above now reads "Dashboard", so the bubble no longer
              // offers a second, different destination under that word.
              // Close on navigate. The panel is portaled to
              // document.body and this component is a sibling of the
              // routed children, so it survives the route change and
              // would otherwise sit over the page you just opened.
              onNavigate={() => setPortfolioOpen(false)}
              me={walletMe}
              accountMenu={accountMenu}
            />
            </div>
            {/* "More below" fade — sticky to the scroll box's bottom edge,
                inset 1px each side so the panel's border stays visible,
                and pointer-transparent. Fades into the panel's own
                #151815 ground. */}
            <div
              aria-hidden
              data-scroll-fade="bottom"
              className={cn(
                "pointer-events-none sticky bottom-0 mx-px -mt-12 h-12 bg-gradient-to-t from-[#151815] to-transparent transition-opacity duration-150",
                portfolioMoreBelow ? "opacity-100" : "opacity-0"
              )}
            />
            </div>
          </div>,
          document.body
        )}
    </div>
  );

  return (
    <>
      {variant === "panel" ? (
        /* ── THE PANEL (founder correction 2026-10-23, confirmed) ───────
           Top to bottom, the rail's full width:
             [ Create — full size                       ]
             [ rank bar                                 ]
             [Σ] [callouts][settings][verification][clips] [linked → ]
           The Σ stays bottom-left at its original (stack) size with its
           wallet hover (portfolio panel: deposit, withdraw); the four
           action tiles are the remaining nav icons and sit on that SAME
           eye line, running right from it — below the rank bar, never a
           separate compressed row of their own. */
        <div className="space-y-2" data-testid="footer-panel">
          {createSlot}
          <div className="px-2">{rankBar}</div>
          <div
            className="flex items-center gap-1.5 border-t border-ink-700/60 px-2 pt-2"
            data-testid="footer-wallet-row"
          >
            {sigmaTrigger}
            {tiles}
            {linkedAccountsRow}
          </div>
        </div>
      ) : (
      <div className="space-y-2">
        {/* ── Row 1 (desktop): Identity + rank + points bar ────────
            Replaces the search field on the desktop rail. Same 40px
            height and pill radius the input had, so the footer's vertical
            rhythm is unchanged. Opens the Diamond Leaderboard.

            LAYOUT — ONE line inside the unchanged 40px, in the order the
            founder asked for, with the diamond moved off the far left to
            sit against the number it labels:

              [avatar]      Rank: #12,345      [◆] 10.0M

            WHY AN AVATAR AND NOT THE HANDLE TEXT. The founder's ask was
            handle → rank → ◆total on one line, the handle truncated to six
            characters, "and if it still doesn't fit, replace the handle
            text with a square rounded-corner avatar image." It still
            doesn't fit. Measured at 1600px against the real 248×40 bar in
            a 288px rail — content box = 246 clientWidth − 24 (px-3) = 222px
            — with the specified worst case (6-char handle + "Rank: #12,345"
            + a 7-digit total, which formatPoints renders "10.0M"):

              handle "@crypt…"  60.56   ← 6 chars INCLUDING the "@"
              gap-2              8
              "Rank: #12,345"   81.41
              gap-2              8
              ◆ glyph           15
              gap-1              4
              "10.0M"           40.06
                              ------
                               217.03  into 222  →  4.97px slack (2.2%)

            4.97px is not "room to grow", it is a rounding error. ONE more
            rank digit ("Rank: #123,456", +7.29) overflows it. The 999,9xx
            points edge, where formatPoints emits its widest string
            ("1000.0K", +14.14 over "10.0M"), overflows it. And a handle of
            wide glyphs — "@mmmmm…" measures 86.53, not 60.56 — overflows it
            by 21px on its own. The handle text fits exactly one
            configuration and nothing beyond it, which is the founder's
            "still doesn't fit" condition. So the handle yields, as
            specified, all the way to the avatar.

            THE AVATAR BRANCH, same measurement:

              avatar            24
              gap-2              8
              "Rank: #12,345"   81.41
              gap-2              8
              ◆ glyph           15
              gap-1              4
              "10.0M"           40.06
                              ------
                               180.47  into 222  →  41.53px slack (18.7%)

            That slack is the requested headroom, and it is real: a
            hundred-times-bigger board ("Rank: #1,234,567", 99.70) still
            leaves 23.23px; the widest formatPoints output ("1000.0K",
            54.20) still leaves 27.39px; BOTH extremes at once total 212.91
            and still leave 9.09px. Even an EIGHT-digit rank alongside that
            widest total measures 220.22 and still fits, by 1.78px — so the
            bar does not overrun until a nine-digit rank, i.e. a hundred
            million ranked users.

            STATIC, NOT MEASURED AT RUNTIME. This is one unconditional
            layout — there is no measure-then-swap. The figure on this bar
            is `livePoints`, which ticks every time a diamond lands, so a
            runtime fitting pass would re-measure and potentially flip the
            viewer's identity between a picture and text mid-animation. A
            bar that changes what it renders as you earn points is worse
            than one that always renders the same thing. tabular-nums makes
            this safe: "12.5K"→"12.6K" is width-identical, so the row only
            reflows when formatPoints changes FORMAT (12.5K→1.2M), which the
            41.53px of slack already absorbs.

            NOTHING TRUNCATES. Every chunk is shrink-0 and the avatar is a
            fixed 24px, so the rank and the total can never be shaved into a
            half-number — a cut "#1,2…" or "1.2…" is a WRONG number, which
            is worse than an abbreviated one. The handle is the only thing
            that ever gave way, and it has now given way completely.

            THE HANDLE IS NOT LOST: it still leads `barFacts`, so it is the
            first thing both the tooltip and the accessible name announce.

            "PTS" is gone from the face. The founder's order names one
            diamond icon immediately before the total, and a glyph sitting
            against its number labels the unit the same way the mobile PTS
            pill already does (diamond + number, no word). It also buys back
            25.2px (21.2 + its gap). The rank stays explicitly prefixed
            "Rank: #", so the two numbers can't be misread as one run.

            Moving the ◆ off the left edge does NOT affect the reward
            animation: DiamondRewards flies to the CENTER of the registered
            element, and the registered element is the <Link> below
            (pointsBarRef), not the glyph. */}
        {/* px-2 matches CreateMenu's own wrapper, so the counter lands on
            the SAME left/right edges as the Create button above it rather
            than running 8px wider on each side. */}
        {!showSearch && (
          <div className="px-2">
          {rankBar}
          </div>
        )}

        {/* ── Row 1 (mobile): Search — see the showSearch prop doc ── */}
        {showSearch && (
        <form onSubmit={handleSearchSubmit} role="search">
          <label className="relative block">
            <span className="sr-only">Search Sigma</span>
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
              aria-hidden
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Sigma…"
              autoComplete="off"
              className="w-full h-10 pl-9 pr-3 rounded-full bg-ink-900 border border-ink-700 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
            />
          </label>
        </form>
        )}

        {/* ── Linked accounts (when any) — own row above wallet ─── */}
        {linkedAccountsRow}

        {/* ── Wallet row — JUST THE Σ, plus the PTS pill ─────────
            One horizontal row: the green Σ tile on the left, the mobile
            PTS pill on the right, so the points bubble sits on the
            wallet's eye line. A thin top border separates this block
            from the rows above.

            2026-10-09: the truncated wallet address that used to sit
            between them is GONE, and the Σ tile absorbed its job as the
            portfolio trigger — see the file header for the full decision
            and what happens to the address and the copy button.

            `items-center`, not the old `items-start`: the left column was
            a flex-COLUMN back when the ⋯ menu stacked under the Σ, and
            start-alignment was what kept the tile on the row's top edge.
            There is one 32px tile in it now, so centring is both simpler
            and correct. */}
        <div className="flex items-center gap-3 pt-2 border-t border-ink-700/60">
          {/* ⚠️ portfolioRootRef WRAPS THE TRIGGER. The outside-pointerdown
              guard treats this subtree as "inside"; if the trigger ever
              leaves it, clicking the trigger closes the panel it opened.
              See the guard effect above. */}
          {/* ⚠️ HOVER IS GATED TO A REAL MOUSE, AND THAT GATE IS THE WHOLE
              REASON TAPPING WORKS.

              These were `onMouseEnter`/`onMouseLeave`, which browsers also
              synthesise for a TAP: the compat sequence is
              mouseover → mouseenter → … → mousedown → mouseup → click. So a
              single tap ran openPortfolio() (state := true) and then the
              button's own `setPortfolioOpen((v) => !v)` on the SAME gesture,
              which flipped it straight back to false. The Σ visibly did
              nothing on the first tap; only a second tap opened it, because
              sticky hover meant mouseenter no longer re-fired.

              That was load-bearing rather than cosmetic: this commit removed
              the address row, the chain logo and the ⋯ menu, so the panel
              behind this tile is now the ONLY route to the wallet address,
              the balance, deposit/withdraw, add-account, connect-wallet and
              the app's only sign-out control.

              Note the functional updater is what made it unrecoverable —
              `setPortfolioOpen((v) => !v)` reads the queued `true`, so React
              batching does not save it. Gating on pointerType is the fix
              rather than de-bouncing the click, because it removes the
              phantom hover entirely instead of racing it. Mouse behaviour is
              unchanged: hover opens, click dismisses. */}
          {sigmaTrigger}

          {/* PTS pill — MOBILE ONLY. On the desktop rail the wide counter
              bar under Create carries this number, and rendering both put
              the same figure twice in one column ~40px apart, which is what
              made the footer jitter against the scrolling nav. The mobile
              drawer has no such bar (its Row 1 is the search field), so the
              pill stays there as the only counter — deleting it outright
              would have taken mobile's diamond total away entirely.

              It is a DIRECT CHILD of the wallet row now and right-aligns
              itself with `ml-auto`. It used to live inside a
              `flex-1 justify-between` wrapper alongside the address control;
              with the address gone that wrapper held one visible child on
              mobile and NOTHING on desktop (showSearch={false}) — an empty
              flex-1 box — so it was removed rather than left as scaffolding
              for a sibling that no longer exists. */}
          {showSearch && (
            <a
              ref={pointsPillRef}
              href="/leaderboard"
              // Was a bare router.push, which navigated to the auth-gated
              // route and measured 3.3s. Same launcher as the desktop bar
              // above: opens the board in place (dock where one exists,
              // modal otherwise) and leaves cmd/ctrl-click to the browser —
              // which is why this is an anchor and not a button.
              onClick={diamondBoard.onTriggerClick}
              onMouseEnter={preloadDiamondLeaderboard}
              onFocus={preloadDiamondLeaderboard}
              aria-haspopup="dialog"
              aria-expanded={diamondBoard.active}
              aria-label={`${livePoints.toLocaleString()} PTS — open Diamond Leaderboard`}
              title={`${livePoints.toLocaleString()} PTS`}
              // Fixed width = the two square utility buttons below combined
              // (2 × 36px tiles + 8px gap = 80px → w-20), so the points
              // bubble reads as one clean wide rectangle sitting directly on
              // top of the Organizations + Settings squares. Content centered
              // since the label is now just the diamond + number (no "PTS").
              className="ml-auto shrink-0 inline-flex items-center justify-center gap-1 w-20 h-8 rounded-lg border border-green-400/60 bg-green-400/5 text-green-300 hover:bg-green-400/10 hover:border-green-300 transition-all duration-150 ease-out active:scale-95 tabular-nums"
              style={{
                textShadow: `0 0 4px rgba(${accentGlowRgba}, 0.45)`,
              }}
            >
              <DiamondGlyph size={13} className="text-green-300 shrink-0" />
              {/* Re-key the value span on every change so the shared
                  sigma-count-pop replays each time a diamond lands. The
                  fly-to target is the parent <a> (stable ref), not this
                  span — see pointsPillRef above. */}
              <span
                key={livePoints}
                className="text-[12px] font-extrabold sigma-count-pop"
              >
                {formatPoints(livePoints)}
              </span>
            </a>
          )}
        </div>
      </div>
      )}

      {/* Fallback presentation only — the docked branch renders through
          setDockOverride, not here. */}
      {diamondBoard.modal}

      {addOpen && (
        <AddAccountModal
          onClose={() => setAddOpen(false)}
          onAdded={() => {
            setAddOpen(false);
            // Refresh so the server-rendered linkedAccounts list picks
            // up the new avatar without a full reload.
            router.refresh();
          }}
        />
      )}

      {walletPickerOpen && (
        <FooterWalletPickerModal
          activeChain={connectedWallet?.chain ?? null}
          onClose={() => setWalletPickerOpen(false)}
          onConnected={(conn) => {
            saveStoredWallet(conn);
            setConnectedWallet(conn);
            setWalletPickerOpen(false);
          }}
        />
      )}

    </>
  );
}

/* ─── Wallet picker modal (footer-scoped) ──────────────────────────
 * Self-contained Phantom + MetaMask picker. Same UX as the picker
 * inside `<ConnectWalletButton>`, but driven by a controlled
 * `onConnected` callback so the footer can persist the result and
 * close itself. Both surfaces write to the same
 * `WALLET_STORAGE_KEY` so connections sync across the app.
 * ───────────────────────────────────────────────────────────────── */

function FooterWalletPickerModal({
  activeChain,
  onClose,
  onConnected,
}: {
  /** When non-null, that chain's option is highlighted as
   *  "currently connected" so the picker reads as a "change wallet"
   *  affordance instead of a fresh connect. */
  activeChain: WalletChain | null;
  onClose: () => void;
  onConnected: (conn: WalletConnection) => void;
}) {
  const [busy, setBusy] = useState<WalletChain | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Lock body scroll while open + Esc to close.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function pick(chain: WalletChain) {
    setError(null);
    setBusy(chain);
    try {
      const conn =
        chain === "solana"
          ? await connectPhantomWallet()
          : await connectMetaMaskWallet();
      onConnected(conn);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      // z-[310]: same modal tier, one step ABOVE the sign-in modal, because
      // this one can be opened from that flow and must stack on top of it.
      // (Was z-[100] — also below the tier, same blocking bug.)
      className="fixed inset-0 z-[310] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-sm rounded-3xl border border-ink-700 bg-ink-800 overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight">
            Connect a wallet
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <p className="px-5 pb-3 text-xs text-ink-400">
          Choose a wallet to link to your Sigma account.
        </p>

        <div className="px-4 pb-2 space-y-2">
          <FooterWalletOption
            name="Phantom"
            subtitle="Solana"
            logo={<PhantomLogo size={28} />}
            busy={busy === "solana"}
            disabled={busy !== null}
            active={activeChain === "solana"}
            onClick={() => pick("solana")}
          />
          <FooterWalletOption
            name="MetaMask"
            subtitle="Ethereum"
            logo={<MetaMaskLogo size={28} />}
            busy={busy === "ethereum"}
            disabled={busy !== null}
            active={activeChain === "ethereum"}
            onClick={() => pick("ethereum")}
          />
        </div>

        {error && (
          <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
            {error}
          </div>
        )}

        <div className="mx-4 mb-4 mt-1 px-3 py-2.5 rounded-xl bg-ink-900 border border-ink-700 text-[11px] text-ink-300 leading-relaxed">
          <span className="font-bold text-white">Disclaimer.</span>{" "}
          Cryptocurrency is volatile. Always use caution and only invest what
          you can afford to lose.
        </div>
      </div>
    </div>
  );
}

function FooterWalletOption({
  name,
  subtitle,
  logo,
  busy,
  disabled,
  active,
  onClick,
}: {
  name: string;
  subtitle: string;
  logo: React.ReactNode;
  busy: boolean;
  disabled: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "w-full flex items-center gap-3 px-3 py-3 rounded-2xl border transition text-left disabled:opacity-50 disabled:cursor-not-allowed " +
        (active
          ? "border-green-400/60 bg-green-400/5"
          : "border-ink-700 hover:border-white hover:bg-ink-900/60")
      }
    >
      <div className="shrink-0">{logo}</div>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm">{name}</div>
        <div className="text-[11px] text-ink-400">
          {active ? `${subtitle} · Connected` : subtitle}
        </div>
      </div>
      {busy ? (
        <Loader2 size={16} className="animate-spin text-ink-400" />
      ) : (
        <span className="text-[11px] text-ink-400 uppercase font-bold tracking-wider">
          {active ? "Switch" : "Connect"}
        </span>
      )}
    </button>
  );
}

/* ─── Add-another-account modal ──────────────────────────────────── */

function AddAccountModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: () => void;
}) {
  // Portaled to <body> — see the return below. This modal renders inline
  // inside the left-nav <aside>, and `position: fixed` escapes OVERFLOW
  // clipping but NOT a parent STACKING CONTEXT: confined to the aside's
  // layer, the profile banner and nav chrome painted over it no matter how
  // high its z-index went, swallowing clicks and keystrokes. The portfolio
  // panel above already solves this the same way.
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/linked-accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.error === "INVALID_CREDENTIALS") {
          throw new Error("Email or password is wrong.");
        }
        if (data.error === "CANNOT_LINK_SELF") {
          throw new Error("That's already the active account.");
        }
        throw new Error(data.error ?? `Add failed (${res.status})`);
      }
      onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!portalReady) return null;

  return createPortal(
    <div
      // z-[300] = the app's MODAL TIER (32 components sit there). This was
      // z-[60], far below it, so the profile banner, nav chrome and even the
      // switcher's own siblings — the wallet modal (z-[100]) and the
      // portfolio panel (zIndex 120) — painted OVER the sign-in window,
      // swallowing clicks and keystrokes. Kept BELOW the house toast strip
      // (z-[600]) and popovers (z-[1000]) so confirmations still surface
      // above it.
      className="fixed inset-0 z-[300] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-ink-700 bg-ink-800 shadow-2xl"
      >
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <h3 className="text-base font-bold">Add another account</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 pb-4 space-y-3">
          <p className="text-[12px] text-ink-400 leading-relaxed">
            Sign in with a second account's email + password. We'll link
            it so you can switch back and forth without signing in again.
          </p>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            autoComplete="email"
            required
            className="w-full h-11 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white placeholder:text-ink-500 outline-none focus:border-white"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoComplete="current-password"
            required
            className="w-full h-11 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white placeholder:text-ink-500 outline-none focus:border-white"
          />
          {error && <div className="text-xs text-red-400">{error}</div>}
          <button
            type="submit"
            disabled={busy || !email.trim() || !password}
            className="w-full h-11 rounded-xl bg-white text-black text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Linking…
              </>
            ) : (
              "Link account"
            )}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
