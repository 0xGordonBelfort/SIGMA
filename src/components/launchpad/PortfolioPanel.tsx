"use client";

// PortfolioPanel — the shared wallet popover used by BOTH the Sigma
// Terminal top-right Portfolio button and the left-nav bottom wallet
// trigger. Two-column header layout:
//   • LEFT  — balance info (SOL + USD) and the wallet address chip.
//   • RIGHT — a "Referrals" button plus a bubble with the user's
//             truncated referral link and a copy control.
// A 2×2 grid of quick actions sits full-width beneath the header.
//
// SAFETY: the quick actions + referrals controls are presentational
// placeholders only. Per the app's rules this UI never enters
// credentials or moves funds — deposit / withdraw / buy must be
// performed by the user in their actual wallet. Referral attribution +
// payout wiring is a future task; the link here is for sharing only.

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  CreditCard,
  Eye,
  Gift,
  LayoutDashboard,
  Repeat,
} from "lucide-react";
import { cn } from "@/lib/utils";

/** Fallback wallet address shown when no real address is supplied. */
export const DEFAULT_PORTFOLIO_ADDRESS = "6tGTveWh5p2rQX9aMnK4dZcb8Fsq1Ly9bb";
/** Fallback referral link shown when no real link is supplied. The
 *  affiliate/referral program pays referrers 0.15% of trades (carved
 *  from the platform's share) — see src/lib/launchpad/fees.ts. Payout
 *  wiring is a future task; this link is share-only for now. */
export const DEFAULT_REFERRAL_URL = "https://sigma.xyz/r/SIGMA1X9K";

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
  address = DEFAULT_PORTFOLIO_ADDRESS,
  referralUrl = DEFAULT_REFERRAL_URL,
  showDashboard = false,
  accountMenu,
}: {
  /** Positioning + any extra classes for the floating panel. The caller
   *  owns where it anchors (e.g. open down/right vs up/left). */
  className?: string;
  /** Full wallet address; truncated for display, copied in full. */
  address?: string;
  /** Full referral link; truncated for display, copied in full. */
  referralUrl?: string;
  /** When true, render the "Dashboard" link (→ /portfolio) above the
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

  const copyAddr = () => {
    void navigator.clipboard?.writeText(address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const copyReferral = () => {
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
            aria-label="Swap"
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md hover:text-white hover:bg-white/[0.06]",
              SNAP
            )}
          >
            <Repeat size={14} />
          </button>
          <button
            type="button"
            aria-label="Hide balance"
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md hover:text-white hover:bg-white/[0.06]",
              SNAP
            )}
          >
            <Eye size={14} />
          </button>
        </div>
      </div>
      <div className="mt-1 text-[30px] font-black leading-none text-white tabular-nums">
        0 SOL
      </div>
      <div className="mt-1.5 text-[12px] text-ink-400">
        $0.00 <span className="text-ink-500">Available</span>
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
            aria-label="Copy wallet address"
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 px-2.5 h-7 rounded-full bg-green-400/10 border border-green-400/30 text-[12px] font-semibold text-green-300 hover:bg-green-400/20 hover:border-green-400/50",
              SNAP
            )}
          >
            <span className="tabular-nums">{shortAddr(address)}</span>
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </button>
        </div>

        {/* RIGHT — referral link bubble */}
        <button
          type="button"
          onClick={copyReferral}
          aria-label="Copy referral link"
          title={referralUrl}
          className={cn(
            "inline-flex max-w-full shrink-0 items-center gap-1.5 px-2.5 h-7 rounded-full bg-green-400/10 border border-green-400/30 text-[12px] font-semibold text-green-300 hover:bg-green-400/20 hover:border-green-400/50",
            SNAP
          )}
        >
          <span className="truncate font-mono">{shortLink(referralUrl)}</span>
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
        />
        <PortfolioAction
          icon={<ArrowUpRight size={16} />}
          title="Withdraw"
          sub="Send to wallet"
        />
        <PortfolioAction
          icon={<CreditCard size={16} />}
          title="Buy crypto"
          sub="Card / bank"
        />
        <PortfolioAction
          icon={<Clock size={16} />}
          title="History"
          sub="All activity"
        />
      </div>

      {/* Dashboard — links to the full Portfolio page. Sits directly
          above the Referrals CTA. Secondary (ghost) treatment so the
          green Referrals button stays the primary action; the
          translucent-white fill keeps it legible on the charcoal
          panel regardless of the surface tone. Footer-only (gated on
          `showDashboard`) — the Terminal top-right popover omits it. */}
      {showDashboard && (
        <Link
          href="/portfolio"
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
      <button
        type="button"
        aria-label="Referrals"
        className="mt-3 w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-green-500 hover:bg-green-400 text-black font-extrabold text-[15px] tracking-tight transition-all duration-150 ease-out active:scale-[0.98] hover:-translate-y-px shadow-[0_10px_28px_-12px_rgba(74,222,128,0.7)]"
      >
        <Gift size={18} strokeWidth={2.75} />
        <span>Referrals</span>
      </button>

      {/* Account actions — only rendered when the caller supplies them
          (the left-nav footer wallet dropdown). Divided off from the
          wallet UI above so the session controls read as a distinct
          block. */}
      {accountMenu && (
        <div className="mt-3 pt-3 border-t border-ink-700">{accountMenu}</div>
      )}
    </div>
  );
}

function PortfolioAction({
  icon,
  title,
  sub,
}: {
  icon: React.ReactNode;
  title: string;
  sub: string;
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex flex-col items-start gap-2 rounded-xl bg-ink-950 border border-ink-700/70 p-3 text-left hover:border-green-400/40 hover:bg-ink-800",
        SNAP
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
