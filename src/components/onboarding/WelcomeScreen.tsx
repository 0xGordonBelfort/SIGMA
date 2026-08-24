"use client";

// The client body of /welcome — moved here VERBATIM (only the file it
// lives in changed) so src/app/welcome/page.tsx can become a server
// component and run the onboarding gate before any of this renders.
// /welcome sits outside the (app) route group, so it does not inherit
// that layout's gate; it has to check for itself or it would be a way
// to be signed in on a real page with an unfinished profile.
//
// Post-signup welcome screen.
//
// This is the page the user lands on the first time they complete
// signup, after Supabase has authenticated them and Privy has
// provisioned their embedded "Sigma Wallet". We use it to:
//
//   1. Confirm their new @handle (with a quick "you can change this
//      later" reassurance — handles are unique, validated against
//      the admin-managed BlacklistedHandle table, and can be edited
//      from Settings).
//   2. Introduce the Sigma Wallet as their primary wallet — show the
//      truncated address with a click-to-copy chip, and surface the
//      live USDC + SOL balances from the embedded wallet.
//   3. Point them at the next beat: "Browse Sigma" (the main feed).
//
// The whole page is intentionally calm — single column, large type,
// no crypto jargon. The Pump.fun comparison the user asked for: the
// crypto layer should fade into the background; the welcome screen
// is the one moment we surface it explicitly so the user understands
// what they have.

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, Copy, Globe2, Wallet } from "lucide-react";
// `Wallet` is still used inside the Sigma Wallet card header below.
// `Globe2` is the icon on the single "Browse Sigma" CTA. Other icons
// (Copy, Check) drive the address chip's copy button.
import { SigmaMark } from "@/components/ui/SigmaMark";
import { Button } from "@/components/ui/Button";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import {
  useLedgerBalance,
  microUsdToDisplay,
} from "@/lib/ledger/useLedgerBalance";

export function WelcomeScreen({
  /** The handle already on the row, so the card is right even when the
   *  screen is opened without the `?handle=` query the signup flow used
   *  to append. The query still wins when present. */
  fallbackHandle,
}: {
  fallbackHandle?: string;
}) {
  // USD-first: balance pills denominate in dollars at the live rate.
  const { price: wsSolUsd } = useSolUsd();
  const params = useSearchParams();
  const handle = (params.get("handle") ?? fallbackHandle ?? "").trim();
  // `?fresh=1` means the user just signed up — first impression. We
  // could swap copy here for a returning-user scenario but for now
  // the screen reads well in both contexts.
  const wallet = useSigmaWallet();
  // ── THE USDC FIGURE IS A LEDGER BALANCE ──
  // `wallet.usdcBalance` is an on-chain read through solanaConfig.ts, which is
  // network-aware and DEFAULTS TO DEVNET while the USD ledger is MAINNET, so it
  // rendered 0 for a user holding real money. It is also the wrong question:
  // the balance is backed by stablecoins across four chains, not by one
  // wallet's token account, so a Base deposit belongs in this figure too.
  //
  // null while loading, NOT 0 — these tiles render "—" for null, and a
  // confident zero over an unread balance is how a user concludes their money
  // is gone. SOL beside it stays a wallet read: SOL is not a ledger asset.
  const ledger = useLedgerBalance();
  const ledgerUsd = ledger.balance
    ? microUsdToDisplay(ledger.balance.available)
    : null;


  const [copied, setCopied] = useState(false);
  async function copyAddress() {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked — silently no-op */
    }
  }

  // Truncate the address for display (8…8 keeps both ends visible
  // so the user can spot-check what they're copying).
  const truncated = wallet.address
    ? `${wallet.address.slice(0, 8)}…${wallet.address.slice(-8)}`
    : null;

  return (
    <main className="min-h-screen flex items-center justify-center px-6 py-10 bg-ink-900">
      <div className="w-full max-w-md space-y-6">
        {/* Same logo lockup as the signup screens — `SigmaMark` already
            renders the rounded-square frame + black fill + bold Σ
            internally, so we use it directly. The previous version
            wrapped it in an extra `bg-white` square, which produced
            the "small white tile with a tiny Σ inside" look the user
            flagged. Size + tight `mb-2` mirror /signup so all three
            screens read as one branded sequence. */}
        <div className="text-center">
          <span className="block mx-auto w-fit mb-2" aria-label="Sigma">
            <SigmaMark size={112} />
          </span>
          <h1 className="text-3xl font-extrabold tracking-tight">
            Welcome to Sigma
          </h1>
          <p className="mt-3 text-sm text-ink-400 leading-relaxed">
            Your account is ready. Two quick things to know before you head in.
          </p>
        </div>

        {/* @handle confirmation card */}
        <section className="rounded-2xl border border-ink-700 bg-ink-900/40 p-5 space-y-2">
          <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
            Your handle
          </div>
          <div className="text-2xl font-extrabold text-white tracking-tight">
            @{handle || "you"}
          </div>
          <p className="text-[12px] text-ink-400 leading-relaxed">
            This is how people find you on Sigma. It&apos;s unique to you — no two
            users share the same handle, and reserved names (brand names,
            platform terms) are protected. You can change it later from
            Settings.
          </p>
        </section>

        {/* Sigma Wallet card */}
        <section className="rounded-2xl border border-ink-700 bg-ink-900/40 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Wallet size={14} className="text-white" />
            <div className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
              Your Sigma Wallet
            </div>
          </div>
          <p className="text-[12px] text-ink-300 leading-relaxed">
            We&apos;ve created a built-in wallet for you. All Super Chat earnings
            and creator payouts land here automatically. No recovery phrase
            to remember — it&apos;s secured by your Sigma login.
          </p>

          {/* Address chip — copy on tap */}
          {truncated ? (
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
          ) : (
            <div className="rounded-xl border border-dashed border-ink-700 px-3 py-2.5 text-[12px] text-ink-400">
              Setting up your wallet… you can fund it from Settings →
              Wallet whenever you&apos;re ready.
            </div>
          )}

          {/* Balance row — only renders meaningful values when Privy
              is wired up. The hook returns null while loading and
              0 when the address has no on-chain activity yet, which
              is the default state for a brand-new wallet. */}
          <div className="flex items-center gap-2">
            <BalancePill
              label="USD Balance"
              value={ledgerUsd}
              precision={2}
              usd
            />
            <BalancePill
              label="SOL"
              value={
                wallet.solBalance != null && wsSolUsd != null
                  ? wallet.solBalance * wsSolUsd
                  : null
              }
              precision={2}
              usd
            />
          </div>
        </section>

        {/* CTA — single "Browse Sigma" button.
            The "Manage wallet" affordance was removed per the
            redesign: the welcome screen should focus the user on
            entering the product. Wallet management is one tap away
            inside the app from Settings → Wallet whenever they
            want it. */}
        <Link href="/feed" className="block">
          <Button
            variant="primary"
            className="w-full inline-flex items-center justify-center gap-1.5"
          >
            <Globe2 size={14} />
            Browse Sigma
          </Button>
        </Link>

        <p className="text-center text-[11px] text-ink-500 leading-relaxed">
          You can revisit this any time from Settings. Welcome to the 24/7
          town square for builders.
        </p>
      </div>
    </main>
  );
}

/** Small pill that shows a balance (or "—" while we're still
 *  fetching). Kept inline because the welcome screen is the only
 *  place we need this exact treatment — bigger surfaces use
 *  `<PrimaryWalletCard>` from `src/components/wallet/`. */
function BalancePill({
  label,
  value,
  precision,
  usd,
}: {
  label: string;
  value: number | null;
  precision: number;
  /** Denominate in USD ($ prefix); null still renders "—" (withheld). */
  usd?: boolean;
}) {
  const raw =
    value == null ? null : value.toFixed(precision).replace(/\.?0+$/, "");
  const display = raw == null ? "—" : usd ? `$${raw || "0"}` : raw;
  return (
    <div className="flex-1 rounded-xl border border-ink-700 bg-ink-800/60 px-3 py-2 flex items-center justify-between">
      <span className="text-[10px] uppercase tracking-widest text-ink-400 font-bold">
        {label}
      </span>
      <span className="font-bold text-white tabular-nums text-sm">
        {display || "0"}
      </span>
    </div>
  );
}
