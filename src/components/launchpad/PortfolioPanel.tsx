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
// The Referrals CTA links to /referrals (a tiny redirect page that
// resolves the signed-in user's /profile/{username}/referrals).

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  CreditCard,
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
  accountMenu,
}: {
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
  const shownAddress = address ?? wallet.address;
  const solBalance = wallet.solBalance;
  const usdValue =
    solBalance != null
      ? solBalance * (solUsd ?? 0) + (wallet.usdcBalance ?? 0)
      : null;
  const solLabel =
    solBalance == null
      ? "—"
      : `${solBalance.toLocaleString(undefined, { maximumFractionDigits: 4 })} SOL`;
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
        "z-[120] w-[320px] rounded-2xl border border-ink-700 bg-ink-800 p-4 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.85)]",
        className
      )}
    >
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
        {hidden ? "••••" : solLabel}
      </div>
      <div className="mt-1.5 text-[12px] text-ink-400">
        {hidden ? "••••" : usdLabel} <span className="text-ink-500">Available</span>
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
          sub="SOL / USDC"
          onClick={() => setWithdrawOpen(true)}
          disabled={
            !wallet.ready ||
            ((wallet.solBalance ?? 0) <= 0 && (wallet.usdcBalance ?? 0) <= 0)
          }
          hint={
            !wallet.ready
              ? "Sign in to withdraw."
              : (wallet.solBalance ?? 0) <= 0 && (wallet.usdcBalance ?? 0) <= 0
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

      {/* Dashboard — links to the creator Dashboard (/dashboard), the
          management hub for launched tokens, liquidity, Big Red, and
          earnings. Sits directly above the Referrals CTA. Secondary
          (ghost) treatment so the green Referrals button stays the
          primary action; the translucent-white fill keeps it legible on
          the charcoal panel regardless of the surface tone. Footer-only
          (gated on `showDashboard`) — the Terminal top-right popover omits it. */}
      {showDashboard && (
        <Link
          href="/dashboard"
          aria-label="Dashboard"
          className="mt-3 w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.05] border border-ink-700 hover:bg-white/[0.09] hover:border-green-400/40 text-white font-bold text-[14px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px"
        >
          <LayoutDashboard size={18} strokeWidth={2.25} />
          <span>Dashboard</span>
        </Link>
      )}

      {/* Referrals CTA — pinned at the bottom of the dropdown. Matches
          the left-nav "+ Create" button's proportions + brand treatment
          (full width, h-11, rounded-xl, solid green, black extrabold
          label, green glow + hover lift). */}
      <Link
        href="/referrals"
        aria-label="Referrals"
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

      {/* Withdraw modal — portals itself to document.body, so it
          renders correctly from BOTH mounts (the footer panel is
          itself portaled; nested body portals are the house pattern
          for modals launched from popovers). */}
      {withdrawOpen && <WithdrawModal onClose={() => setWithdrawOpen(false)} />}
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
