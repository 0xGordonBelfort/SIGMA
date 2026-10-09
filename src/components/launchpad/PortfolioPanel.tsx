"use client";

// PortfolioPanel — the shared wallet popover used by BOTH the Sigma
// Terminal top-right Portfolio button and the left-nav bottom wallet
// trigger. Two-column header layout:
//   • LEFT  — balance info (SOL + USD) and the wallet address chip.
//   • RIGHT — a "Referrals" button plus a bubble with the user's
//             truncated referral link and a copy control.
// A 2×2 grid of quick actions sits full-width beneath the header.
//
// SAFETY: fund movement here is real but never touches key material.
//   • Deposit / Buy crypto — hand off to Privy's funding flow
//     (`wallet.fundWallet()`); Privy owns the payment UX end-to-end.
//   • Withdraw — opens <WithdrawModal />, a real user-signed on-chain
//     transfer (SOL or USDC) that signs through the SAME window-scoped
//     SigmaWalletBridge signer the trade paths use. This component
//     never sees a private key — it only opens the modal.
// IN-PANEL TABS + FULL PAGES (round 31): the primary "Dashboard" and
// "Referrals" buttons both NAVIGATE — to /dashboard and /referrals —
// and each keeps a small "Quick view in panel" link underneath that
// opens the compact in-panel view instead (PanelDashboardTab /
// PanelReferralsTab, both REAL data). Each tab header keeps a
// ChevronLeft back affordance plus an "Open full page" link. The tab
// components mount lazily on first open (never on hover of the wallet
// view) and stay mounted-but-hidden afterwards so their fetched data
// is cached for the life of the panel.
// The Membership tab/button was REMOVED from this panel in round 31 —
// membership management now lives on the full /dashboard page
// (PanelMembershipTab is reused there as the Membership section).

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Gift,
  LayoutDashboard,
  Repeat,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { WithdrawModal } from "@/components/wallet/WithdrawModal";
import {
  useLedgerBalance,
  microUsdToDisplay,
} from "@/lib/ledger/useLedgerBalance";
import {
  WalletIdentityHeader,
  type WalletMe,
} from "@/components/wallet/WalletIdentityHeader";
import { PanelDashboardTab } from "@/components/wallet/PanelDashboardTab";
import { PanelReferralsTab } from "@/components/wallet/PanelReferralsTab";

/** Which in-panel view is showing. "wallet" is the classic panel;
 *  "dashboard" / "referrals" are the compact in-panel tabs. */
type PanelView = "wallet" | "dashboard" | "referrals";

/** Solana base58 — the same shape the server's isValidSolana() enforces.
 *  Used to keep an EVM (0x…) address out of the copyable address chip. */
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function shortAddr(a: string): string {
  if (a.length <= 9) return a;
  return `${a.slice(0, 4)}...${a.slice(-4)}`;
}

/** Strip the scheme and truncate a referral URL for compact display,
 *  e.g. "https://sigma.xyz/r/SIGMA1X9K" → "sigma.xyz/r/SIG…". */
function shortLink(url: string): string {
  const bare = url.replace(/^https?:\/\//, "");
  return bare.length <= 16 ? bare : `${bare.slice(0, 15)}…`;
}

// Shared hover recipe — premium + snappy. Every clickable item scales
// up a touch on hover and presses in on click so the panel "snaps to
// attention" like the rest of the app.
const SNAP =
  "transition-all duration-150 ease-out hover:scale-[1.04] active:scale-95";

export function PortfolioPanel({
  className,
  address,
  referralUrl,
  showDashboard = false,
  me = null,
  accountMenu,
  onNavigate,
}: {
  /** Called when a link in this panel NAVIGATES, so the owner can close it.
   *
   *  ⚠️ WITHOUT THIS THE PANEL'S LINKS READ AS DEAD BUTTONS, which is exactly
   *  how the Dashboard one was reported. It is `position: fixed`, z-120 and
   *  320px wide, and its owner (AccountSwitcherFooter) is a SIBLING of the
   *  routed children inside AppShell — so an in-group navigation never
   *  unmounts it. The route changes underneath while the panel stays painted
   *  over the top-left of the new page, with the pointer still inside it so
   *  the 160ms mouse-leave timer never fires. Nothing appears to happen.
   *
   *  The file already had this reflex for its three account-action BUTTONS
   *  (`closePortfolioThen`, AccountSwitcherFooter) and the gear menu has it
   *  for every item (`onSelect`). The two navigating LINKS were the only menu
   *  items in the nav with no close path. Optional, so the Terminal top-right
   *  mount — which does not own a `portfolioOpen` — can keep ignoring it. */
  onNavigate?: () => void;
  /** Positioning + any extra classes for the floating panel. The caller
   *  owns where it anchors (e.g. open down/right vs up/left). */
  className?: string;
  /** Full wallet address; truncated for display, copied in full. When
   *  absent the pill shows an em dash with copy disabled — never a
   *  placeholder address. */
  address?: string | null;
  /** Full referral link; truncated for display, copied in full. When
   *  absent the bubble shows an em dash with copy disabled. */
  referralUrl?: string | null;
  /** When true, render the "Dashboard" link (→ /dashboard) above the
   *  Referrals CTA. Only the left-nav footer wallet panel passes this;
   *  the Sigma Terminal top-right portfolio popover omits it so the
   *  Dashboard shortcut stays scoped to the nav wallet menu. */
  showDashboard?: boolean;
  /** Viewer identity for the header card. Resolved by the CALLER and
   *  passed down rather than fetched here: this panel unmounts on close
   *  and its footer trigger opens on HOVER, so fetching inside would
   *  refire /api/me — a Supabase auth round-trip plus three queries —
   *  on every incidental mouse pass. Null renders no header. */
  me?: WalletMe | null;
  /** Optional account-action controls (Add another account, Connect /
   *  change wallet, Sign out) rendered in a divided section at the very
   *  bottom of the panel. Only the left-nav footer wallet dropdown
   *  passes this — the Sigma Terminal top-right instance omits it, so
   *  those session controls stay scoped to the nav wallet menu. */
  accountMenu?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [refCopied, setRefCopied] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  // In-panel tab state. `visited` remembers which tabs have been opened
  // this panel session — a tab mounts on FIRST open (lazy fetch) and
  // then stays mounted (display:none) when the user flips back, so its
  // data is cached in state and never refetched while the panel lives.
  const [view, setView] = useState<PanelView>("wallet");
  const [visited, setVisited] = useState<{
    dashboard: boolean;
    referrals: boolean;
  }>({ dashboard: false, referrals: false });
  // Anti-self-close guard for the footer mount: that popover is
  // bottom-anchored and closes ~160ms after mouseleave, so if a tab view
  // renders SHORTER than the wallet view (empty dashboard ≈ 190px, a
  // referrals error state even less), the panel's top edge drops below
  // the cursor the instant the view switches (or a skeleton collapses)
  // and the popover dismisses itself — Retry buttons close before they
  // can be clicked. We snapshot the wallet view's height at the moment a
  // tab opens (it's still visible then) and pin it as the tab wrappers'
  // min-height so the panel never shrinks out from under the pointer.
  const walletViewRef = useRef<HTMLDivElement | null>(null);
  const [tabMinHeight, setTabMinHeight] = useState<number | null>(null);
  const openTab = (v: "dashboard" | "referrals") => {
    const h = walletViewRef.current?.offsetHeight;
    if (h && h > 0) setTabMinHeight(h);
    setVisited((p) => (p[v] ? p : { ...p, [v]: true }));
    setView(v);
  };
  const router = useRouter();

  // Live on-chain balance for the signed-in Sigma (Privy embedded) wallet.
  // Reads straight from the RPC via useSigmaWallet — no indexer needed. Values
  // are null until the wallet is ready / signed in, in which case we show "—"
  // rather than a fake zero.
  const wallet = useSigmaWallet();
  const { price: solUsd } = useSolUsd();
  // The footer passes the resolved address (external > embedded); the Terminal
  // instance passes none, so fall back to the live embedded-wallet address so
  // both mounts show the real address rather than an em dash.
  //
  // SOLANA ONLY — same rule as the Dashboard tab below. The footer's
  // `displayedAddress` prefers whatever its own picker connected, which can be
  // an 0x… MetaMask/Ethereum address, but everything this chip sits beside is
  // the embedded SOLANA wallet: `solBalance`/`usdValue` come from
  // useSigmaWallet, and Deposit / Withdraw act on that wallet. A tester
  // copying an Ethereum address out of a panel headed "Your balance" and
  // sending SOL to it loses the funds unrecoverably, and nothing on screen
  // said which chain it was. So a non-Solana address never reaches the chip.
  const shownAddress =
    address && SOLANA_ADDRESS_RE.test(address) ? address : wallet.address;
  // ── THE USD LEG COMES FROM THE LEDGER ──
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET while the USD ledger is MAINNET. It
  // reports 0 for a user holding real money. A unified USD balance is not one
  // chain's token balance — read the ledger. SOL stays a wallet read; SOL is
  // not a ledger asset.
  //
  // NOTE this is a DISPLAY/withdraw surface. BadgesModal and
  // CreatorSubscribeModal deliberately keep the on-chain read, because they
  // SPEND on-chain USDC directly via createTransferInstruction — gating those
  // on a ledger figure would offer purchases the chain cannot fund.
  const ledger = useLedgerBalance();
  // ── A FAILED OR UNAUTHENTICATED READ IS NOT A ZERO BALANCE ──
  // This collapsed loaded-empty, still-loading and failed-or-401 into one
  // confident 0 — and that 0 then GATED a money action. The file read neither
  // ledger.loading nor ledger.error anywhere.
  //
  // A user with $4,000 in the ledger and 0 devnet SOL (solBalance is 0, not
  // null, by design) whose /api/ledger/balance 500s — or whose session cookie
  // has gone stale, which returns null with error === null — saw "$0.00" under
  // "Available" and a DISABLED Withdraw reading "Nothing to withdraw yet —
  // fund your wallet first." A false zero and a false explanation, and
  // wallet.ready is TRUE in the stale-session case so the honest "Sign in to
  // withdraw" branch never showed either.
  const ledgerUsd = ledger.balance
    ? microUsdToDisplay(ledger.balance.available)
    : null;
  // Only a LOADED, non-erroring read may be treated as authoritative zero.
  const balanceKnown = !ledger.loading && !ledger.error && ledger.balance != null;

  const solBalance = wallet.solBalance;
  // USD-first: the hero figure is dollars. Withheld ("—") until BOTH the
  // balance and the live rate exist — never valued at a guessed price.
  const usdValue =
    // Ledger USD (multichain) + SOL priced at the LIVE rate only —
    // `solUsd ?? 0` would value real SOL at $0 while the oracle is
    // down, so the whole figure is withheld until the rate exists.
    solBalance != null && solUsd != null && ledgerUsd != null
      ? solBalance * solUsd + ledgerUsd
      : null;
  const usdLabel =
    usdValue == null
      ? "—"
      : `$${usdValue.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;

  const copyAddr = () => {
    if (!shownAddress) return;
    void navigator.clipboard?.writeText(shownAddress).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const copyReferral = () => {
    if (!referralUrl) return;
    void navigator.clipboard?.writeText(referralUrl).then(() => {
      setRefCopied(true);
      setTimeout(() => setRefCopied(false), 1400);
    });
  };

  return (
    <div
      role="dialog"
      aria-label="Portfolio"
      className={cn(
        // overflow-hidden is REQUIRED once the identity header is present:
        // its banner is full-bleed (-mx-4 -mt-4) and would otherwise square
        // off the panel's rounded-2xl top corners.
        "z-[120] w-[320px] overflow-hidden rounded-2xl border border-ink-700 bg-ink-800 p-4 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]",
        className
      )}
    >
      {/* Identity first — whose wallet this is, before what is in it. Same
          card the top-bar dropdown heads with, now shared rather than
          duplicated.

          Rendered OUTSIDE walletViewRef on purpose: that ref's offsetHeight
          is snapshotted into `tabMinHeight` and applied to the Dashboard /
          Referrals tab wrappers, so a ~150px header inside it would inflate
          every tab's min-height. An identity card should also persist across
          tab views rather than vanish when you switch. */}
      {me && (
        <WalletIdentityHeader
          me={me}
          // The panel sits on ink-800, not the top bar's #151815, so the
          // avatar ring and the banner scrim have to blend into THIS surface.
          surface="#242429"
          bannerBg="#1c1c20"
          handleClassName="text-blue-400"
          mutedClassName="text-ink-400"
        />
      )}

      {/* ── WALLET VIEW ─────────────────────────────────────────────
          The classic panel content, untouched. Hidden (not unmounted)
          while a tab view shows so its local state — hide-balance,
          copied ticks — survives the round trip. */}
      <div ref={walletViewRef} className={cn(view !== "wallet" && "hidden")}>
      {/* Balance — spans the full width; the swap/hide controls sit in
          the top-right corner. */}
      <div className="flex items-start justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-ink-500">
          Your balance
        </span>
        <div className="flex items-center gap-1.5 text-ink-400">
          <button
            type="button"
            aria-label="Swap on the DEX"
            title="Swap"
            onClick={() => router.push("/dex")}
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md hover:text-white hover:bg-white/[0.06]",
              SNAP
            )}
          >
            <Repeat size={14} />
          </button>
          <button
            type="button"
            aria-label={hidden ? "Show balance" : "Hide balance"}
            title={hidden ? "Show balance" : "Hide balance"}
            aria-pressed={hidden}
            onClick={() => setHidden((h) => !h)}
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md hover:text-white hover:bg-white/[0.06]",
              SNAP
            )}
          >
            {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      </div>
      <div className="mt-1 text-[30px] font-black leading-none text-white tabular-nums">
        {hidden ? "••••" : usdLabel}
      </div>
      <div className="mt-1.5 text-[12px] text-ink-400">
        <span className="text-ink-500">Available</span>
      </div>

      {/* Bubble eyeline row — wallet address (left) on the SAME
          horizontal line as the referral link (right). The referral
          bubble is styled identically to the address pill so the two
          read as a matched pair. */}
      <div className="mt-3 flex items-center gap-3">
        {/* LEFT — wallet address pill */}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={copyAddr}
            disabled={!shownAddress}
            aria-label="Copy wallet address"
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 px-2.5 h-7 rounded-full bg-green-400/10 border border-green-400/30 text-[12px] font-semibold text-green-300 hover:bg-green-400/20 hover:border-green-400/50",
              SNAP
            )}
          >
            <span className="tabular-nums">
              {shownAddress ? shortAddr(shownAddress) : "—"}
            </span>
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>

        {/* RIGHT — referral link bubble */}
        <button
          type="button"
          onClick={copyReferral}
          disabled={!referralUrl}
          aria-label="Copy referral link"
          title={referralUrl ?? undefined}
          className={cn(
            "inline-flex max-w-full shrink-0 items-center gap-1.5 px-2.5 h-7 rounded-full bg-green-400/10 border border-green-400/30 text-[12px] font-semibold text-green-300 hover:bg-green-400/20 hover:border-green-400/50",
            SNAP
          )}
        >
          <span className="truncate font-mono">
            {referralUrl ? shortLink(referralUrl) : "—"}
          </span>
          {refCopied ? (
            <Check size={12} className="shrink-0" />
          ) : (
            <Copy size={12} className="shrink-0" />
          )}
        </button>
      </div>

      {/* Quick actions */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <PortfolioAction
          icon={<ArrowDownLeft size={16} />}
          title="Deposit"
          sub="Crypto transfer"
          onClick={() => void wallet.fundWallet()}
          disabled={!wallet.ready}
        />
        {/* Withdraw — REAL on-chain send (SOL or USDC) via the same
            bridge signer the trade paths use. Enabled once the wallet
            is ready AND holds something withdrawable; the modal owns
            all validation / confirm / signing UX. */}
        <PortfolioAction
          icon={<ArrowUpRight size={16} />}
          title="Withdraw"
          sub="USD or SOL"
          onClick={() => setWithdrawOpen(true)}
          // Disable only on a KNOWN-empty balance. An unreadable one must not
          // block the one action that could move the money it failed to read.
          disabled={
            !wallet.ready ||
            (balanceKnown &&
              (wallet.solBalance ?? 0) <= 0 &&
              (ledgerUsd ?? 0) <= 0)
          }
          hint={
            !wallet.ready
              ? "Sign in to withdraw."
              : ledger.error
                ? "Balance unavailable — try again."
                : balanceKnown &&
                    (wallet.solBalance ?? 0) <= 0 &&
                    (ledgerUsd ?? 0) <= 0
                  ? "Nothing to withdraw yet — fund your wallet first."
                  : undefined
          }
        />
        <PortfolioAction
          icon={<CreditCard size={16} />}
          title="Buy crypto"
          sub="Card / bank"
          onClick={() => void wallet.fundWallet()}
          disabled={!wallet.ready}
        />
        <PortfolioAction
          icon={<Clock size={16} />}
          title="History"
          sub="All activity"
          onClick={() => router.push("/portfolio")}
        />
      </div>

      {/* Dashboard — NAVIGATES to the full /dashboard Creator Dashboard
          (round 31, matching the Referrals button's navigate-first
          pattern); the compact in-panel view survives behind the small
          "quick view" link below. Same secondary (ghost) treatment so
          the green Referrals button stays the primary action. Footer-
          only (gated on `showDashboard`) — the Terminal top-right
          popover omits it. */}
      {showDashboard && (
        <>
          <Link
            href="/dashboard"
            aria-label="Dashboard"
            onClick={onNavigate}
            className="mt-3 w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.05] border border-ink-700 hover:bg-white/[0.09] hover:border-green-400/40 text-white font-bold text-[14px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px"
          >
            <LayoutDashboard size={18} strokeWidth={2.25} />
            <span>Dashboard</span>
          </Link>
        </>
      )}

      {/* Referrals CTA — pinned at the bottom of the dropdown; NAVIGATES
          to the dedicated /referrals screen (recurring badge earnings,
          token referrals, claim). The in-panel tab survives behind the
          small "quick view" link below as a compact summary. Matches
          the left-nav "+ Create" button's proportions + brand treatment
          (full width, h-11, rounded-xl, solid green, black extrabold
          label, green glow + hover lift). */}
      <Link
        href="/referrals"
        aria-label="Referrals"
        onClick={onNavigate}
        className="mt-3 w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px shadow-[0_10px_28px_-12px_rgba(74,222,128,0.7)]"
      >
        <Gift size={18} strokeWidth={2.75} />
        <span>Referrals</span>
      </Link>

      {/* Account actions — only rendered when the caller supplies them
          (the left-nav footer wallet dropdown). Divided off from the
          wallet UI above so the session controls read as a distinct
          block. */}
      {accountMenu && (
        <div className="mt-3 pt-3 border-t border-ink-700">{accountMenu}</div>
      )}
      </div>

      {/* ── DASHBOARD TAB ───────────────────────────────────────────
          Mounted on first open (lazy fetch), then kept alive hidden so
          the loaded rows are cached. Footer mount only (showDashboard). */}
      {showDashboard && visited.dashboard && (
        <div
          className={cn(view !== "dashboard" && "hidden")}
          style={tabMinHeight != null ? { minHeight: tabMinHeight } : undefined}
        >
          <PanelTabHeader
            title="Dashboard"
            href="/dashboard"
            onBack={() => setView("wallet")}
          />
          {/* EMBEDDED wallet only — never `shownAddress`: the footer's
              displayed address prefers a linked external wallet (even an
              0x… Ethereum one), but DEX liquidity is added by the embedded
              SigmaWalletBridge signer, so LP reads must target it. */}
          <PanelDashboardTab walletAddress={wallet.address ?? null} />
        </div>
      )}

      {/* ── REFERRALS TAB — available from BOTH mounts. ───────────── */}
      {visited.referrals && (
        <div
          className={cn(view !== "referrals" && "hidden")}
          style={tabMinHeight != null ? { minHeight: tabMinHeight } : undefined}
        >
          <PanelTabHeader
            title="Referrals"
            href="/referrals"
            onBack={() => setView("wallet")}
          />
          <PanelReferralsTab />
        </div>
      )}

      {/* Withdraw modal — portals itself to document.body, so it
          renders correctly from BOTH mounts (the footer panel is
          itself portaled; nested body portals are the house pattern
          for modals launched from popovers). */}
      {withdrawOpen && <WithdrawModal onClose={() => setWithdrawOpen(false)} />}
    </div>
  );
}

/** Header row for the in-panel tab views: a ChevronLeft back affordance
 *  to the wallet view, the tab title, and an "Open full page" link out
 *  to the tab's full-size route (/dashboard or /referrals). */
function PanelTabHeader({
  title,
  href,
  onBack,
}: {
  title: string;
  href: string;
  onBack: () => void;
}) {
  return (
    <div className="mb-3 flex items-center gap-1.5 border-b border-ink-700 pb-2.5">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to wallet"
        className={cn(
          "inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:text-white hover:bg-white/[0.06]",
          SNAP
        )}
      >
        <ChevronLeft size={16} />
      </button>
      <span className="text-[13px] font-bold text-white">{title}</span>
      <Link
        href={href}
        className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-ink-400 transition-colors hover:text-green-300"
      >
        Open full page
        <ExternalLink size={11} />
      </Link>
    </div>
  );
}

function PortfolioAction({
  icon,
  title,
  sub,
  onClick,
  disabled,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
  onClick?: () => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={cn(
        "flex flex-col items-start gap-2 rounded-xl bg-ink-950 border border-ink-700/70 p-3 text-left",
        disabled
          ? "opacity-50 cursor-not-allowed"
          : ["hover:border-green-400/40 hover:bg-ink-800", SNAP]
      )}
    >
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-green-400/10 border border-green-400/25 text-green-300">
        {icon}
      </span>
      <span className="block">
        <span className="block text-[13px] font-bold text-white leading-tight">
          {title}
        </span>
        <span className="block text-[11px] text-ink-500 leading-tight">
          {sub}
        </span>
      </span>
    </button>
  );
}
