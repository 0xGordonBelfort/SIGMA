// PrimaryWalletCard — the canonical "Sigma Wallet" UI block.
//
// Two render modes:
//   * "profile"  — compact card embedded in the profile header /
//                  side rail. Single line of text, copy-on-tap chip,
//                  USDC + SOL balances.
//   * "settings" — fuller card for the Settings → Wallet tab. Larger
//                  type, includes the Fund Wallet / Import / Connect
//                  CTAs in addition to the balance + copy chip.
//
// Both modes render the SAME component to keep the wallet branding
// consistent — what changes is which secondary actions are visible
// and how big the chrome is. We deliberately use the label "Sigma
// Wallet" everywhere so users learn the brand, with "Primary Wallet"
// as the secondary descriptor under it.
//
// The component reads its data from `useSigmaWallet()`; if the
// embedded wallet hasn't been provisioned yet (e.g. legacy account
// from before the Privy migration) it shows a friendly empty state
// pointing the user at Settings → Wallet to set one up. The card
// never crashes the parent page — the SDK-not-installed path renders
// a polite empty state too.

"use client";

import { useState } from "react";
import {
  ArrowDownToLine,
  Check,
  Copy,
  ExternalLink,
  Wallet,
} from "lucide-react";
import { tryFundWallet, useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { FundWalletModal } from "@/components/wallet/FundWalletModal";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { Button } from "@/components/ui/Button";
import {
  useLedgerBalance,
  microUsdToDisplay,
} from "@/lib/ledger/useLedgerBalance";

export interface PrimaryWalletCardProps {
  /** Visual size + which action buttons to show. */
  variant?: "profile" | "settings";
  /** Optional override for the embedded address (used when rendering
   *  another user's profile — we don't have client-side balances for
   *  someone else, but we can still surface their address as their
   *  on-chain identity). */
  addressOverride?: string | null;
  /** When true, hides balance / action UI and just renders the
   *  address chip. Used on someone else's profile. */
  readOnly?: boolean;
}

export function PrimaryWalletCard({
  variant = "profile",
  addressOverride,
  readOnly = false,
}: PrimaryWalletCardProps) {
  const wallet = useSigmaWallet();
  // USD-first (this branch): the SOL tile prices through the live oracle.
  const { price: solUsd } = useSolUsd();
  // ── THE USD FIGURE IS A LEDGER BALANCE (main's multichain work) ──
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET while the USD ledger is MAINNET, so it
  // rendered 0 for a user holding real money. It is also the wrong question:
  // the balance is backed by stablecoins across four chains, not by one
  // wallet's token account, so a Base deposit belongs in this figure too.
  //
  // null while loading, NOT 0 — these tiles render "—" for null, and a
  // confident zero over an unread balance is how a user concludes their money
  // is gone. SOL beside it stays a wallet read: SOL is not a ledger asset —
  // and it renders in DOLLARS at the live rate (USD-first), "—" without it.
  const ledger = useLedgerBalance();
  const ledgerUsd = ledger.balance
    ? microUsdToDisplay(ledger.balance.available)
    : null;

  const address = addressOverride ?? wallet.address;
  const [copied, setCopied] = useState(false);
  // Fallback when Privy's on-ramp refuses: the send-crypto address sheet.
  const [fundOpen, setFundOpen] = useState(false);

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  // Empty state: a legacy account or one whose embedded wallet
  // didn't provision yet. Show a friendly nudge to Settings →
  // Wallet rather than a raw error.
  if (!address) {
    if (readOnly) return null;
    return (
      <div className="rounded-2xl border border-ink-700 bg-ink-800 p-4 flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-ink-600 bg-ink-800">
          <Wallet size={15} className="text-white" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-[11px] uppercase tracking-widest text-ink-400 font-bold">
            Sigma Wallet
          </div>
          <p className="text-[12px] text-ink-400 leading-relaxed mt-0.5">
            Set up your built-in wallet to receive Super Chat earnings and
            pay for subscriptions in one tap.
          </p>
        </div>
      </div>
    );
  }

  const truncated = `${address.slice(0, 8)}…${address.slice(-8)}`;

  return (
    <>
    <section
      className={
        "rounded-2xl border border-ink-700 bg-gradient-to-br from-ink-900/80 to-ink-900/30 " +
        (variant === "settings" ? "p-5 space-y-4" : "p-4 space-y-3")
      }
    >
      {/* Header — wallet icon + label. We use "Sigma Wallet" as the
          brand and "Primary Wallet" as the supporting descriptor so
          the framing is consistent everywhere this card appears. */}
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center justify-center h-7 w-7 rounded-full border border-ink-600 bg-ink-800">
          <Wallet size={13} className="text-white" />
        </span>
        <div className="flex-1 min-w-0">
          <div
            className={
              "font-extrabold text-white " +
              (variant === "settings" ? "text-base" : "text-sm")
            }
          >
            Sigma Wallet
          </div>
          <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
            Primary wallet
          </div>
        </div>
      </div>

      {/* Address chip — tap to copy, with a brief check confirmation. */}
      <button
        type="button"
        onClick={copyAddress}
        className="w-full flex items-center justify-between gap-2 rounded-xl border border-ink-600 bg-ink-800 hover:border-white transition px-3 py-2.5 text-left"
        title="Copy address"
      >
        <span className="font-mono text-[12px] text-ink-100 truncate">
          {truncated}
        </span>
        <span className="shrink-0 inline-flex items-center justify-center h-6 w-6 rounded-md text-ink-300">
          {copied ? (
            <Check size={13} className="text-green-400" />
          ) : (
            <Copy size={13} />
          )}
        </span>
      </button>

      {/* Balances — only show when we control this wallet (i.e. it's
          the viewer's own wallet, not a profile they're looking at
          for someone else). The RPC call only succeeds for the
          current user's wallet anyway because Privy gates access. */}
      {!readOnly && (
        <div className="grid grid-cols-2 gap-2">
          <BalanceTile
            label="USD Balance"
            value={ledgerUsd}
            precision={2}
            usd
            accent="emerald"
          />
          <BalanceTile
            label="SOL"
            value={
              wallet.solBalance != null && solUsd != null
                ? wallet.solBalance * solUsd
                : null
            }
            precision={2}
            usd
            accent="violet"
          />
        </div>
      )}

      {/* Actions — settings variant only. Profile variant keeps
          the chrome minimal so the wallet card doesn't crowd the
          profile header. */}
      {variant === "settings" && !readOnly && (
        // Stack below sm: at 375px three columns are ~85px each while
        // "Connect" needs ~113px, so the labels overflowed their own pill and
        // painted across the neighbouring button. ≥640px is unchanged.
        //
        // No "Import" button: it called importWallet() with no private key,
        // which throws inside Privy (e2e F5). It returns with a real key form.
        <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
          <Button
            variant="primary"
            onClick={() =>
              void tryFundWallet(wallet).then((ok) => {
                if (!ok) setFundOpen(true);
              })
            }
            className="w-full inline-flex items-center justify-center gap-1.5"
          >
            <ArrowDownToLine size={13} />
            Fund
          </Button>
          <Button
            variant="secondary"
            onClick={() => void wallet.connectViaWalletConnect()}
            className="w-full inline-flex items-center justify-center gap-1.5"
          >
            <ExternalLink size={13} />
            Connect
          </Button>
        </div>
      )}
    </section>
    {fundOpen && (
      <FundWalletModal
        address={address}
        canApplePay={false}
        onApplePay={() => {}}
        onClose={() => setFundOpen(false)}
      />
    )}
    </>
  );
}

function BalanceTile({
  label,
  value,
  precision,
  usd,
  accent,
}: {
  label: string;
  value: number | null;
  precision: number;
  /** Denominate in USD ($ prefix). Null value still renders "—" — a down
   *  oracle withholds the figure rather than showing SOL or guessing. */
  usd?: boolean;
  accent: "emerald" | "violet";
}) {
  const accentClass =
    accent === "emerald"
      ? "text-emerald-300"
      : "text-violet-300";
  const raw =
    value == null ? null : value.toFixed(precision).replace(/\.?0+$/, "") || "0";
  const display = raw == null ? "—" : usd ? `$${raw}` : raw;
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-800 px-3 py-2.5">
      <div
        className={
          "text-[10px] uppercase tracking-widest font-bold " + accentClass
        }
      >
        {label}
      </div>
      <div className="mt-0.5 text-base font-extrabold text-white tabular-nums">
        {display}
      </div>
    </div>
  );
}
