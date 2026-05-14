// Settings → Wallet tab.
//
// One stop shop for everything to do with the user's Sigma Wallet:
//
//   1. Primary wallet card (`<PrimaryWalletCard variant="settings" />`)
//      — shows the embedded address with click-to-copy, the live
//      USDC + SOL balances, and the three primary actions: Fund
//      (opens the Privy on-ramp / Apple Pay flow), Import (paste a
//      private key or mnemonic), and Connect (WalletConnect).
//
//   2. "Other wallets" section — the legacy manually-added BTC /
//      ETH / DOGE / external Solana addresses. Display-only; they
//      don't receive earnings or pay for subs. Clicking the chip
//      copies the address. Adding new ones happens from the main
//      /settings page (the existing form already supports it),
//      so we just link to that here rather than duplicating inputs.
//
// The mental model the user should walk away with:
//   "Sigma Wallet is where my money lives. Other wallets are
//    optional flags I add for cross-chain identity."
//
// Server-rendered with `dynamic = "force-dynamic"` because we read
// the current user via the auth helper to surface their saved
// secondary addresses.

import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Wallet } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { Card } from "@/components/ui/Card";
import { PrimaryWalletCard } from "@/components/wallet/PrimaryWalletCard";
import { WalletMenu } from "@/components/profile/WalletMenu";
import { BackToSettings } from "@/components/nav/BackToSettings";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Wallet · Sigma",
  description:
    "Manage your built-in Sigma Wallet, view your USDC and SOL balances, and add additional wallets for display.",
};

export default async function WalletSettingsPage() {
  const user = await getCurrentUser();
  if (!user) return notFound();

  // Whether the user has any manually-added secondary addresses.
  // We use this to decide whether to render the "Other wallets"
  // section at all — when it's empty the user gets a friendlier
  // "Add an external wallet" empty state instead of an empty card.
  const hasSecondary = !!(
    user.walletAddress ||
    user.bitcoinAddress ||
    user.ethereumAddress ||
    user.dogecoinAddress
  );

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-5">
      {/* Back to Settings — consistent affordance across every
          sub-page reachable from /settings so users always have a
          one-tap path back to the Settings hub. */}
      <BackToSettings />
      <header>
        <h1 className="text-2xl font-bold tracking-tight inline-flex items-center gap-2">
          <Wallet size={20} className="text-ink-300" />
          Wallet
        </h1>
        <p className="mt-2 text-sm text-ink-400 leading-relaxed">
          Your Sigma Wallet is the primary wallet on your account — all
          earnings and platform charges flow through it. Add other wallets
          below for display only.
        </p>
      </header>

      {/* Primary — Sigma Wallet. The settings variant exposes Fund /
          Import / Connect actions in addition to the address chip
          and balances. */}
      <PrimaryWalletCard variant="settings" />

      {/* Secondary — Other Wallets. Header makes the relationship
          explicit so users don't conflate this with the primary
          card above. */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <div>
            <h2 className="text-sm font-bold text-white">Other wallets</h2>
            <p className="text-[12px] text-ink-400 leading-relaxed">
              Display-only. These don't receive earnings or pay for
              subscriptions. Add or edit from{" "}
              <Link href="/settings" className="text-white underline">
                Profile settings
              </Link>
              .
            </p>
          </div>
          {hasSecondary && (
            <WalletMenu
              walletAddress={user.walletAddress ?? null}
              bitcoinAddress={user.bitcoinAddress}
              ethereumAddress={user.ethereumAddress}
              dogecoinAddress={user.dogecoinAddress}
            />
          )}
        </div>

        {!hasSecondary && (
          <Card className="px-4 py-5 text-[12px] text-ink-400 leading-relaxed">
            No external wallets yet. Head to{" "}
            <Link
              href="/settings"
              className="text-white underline inline-flex items-center gap-0.5"
            >
              Profile settings <ChevronRight size={12} />
            </Link>{" "}
            to add a Bitcoin, Ethereum, Dogecoin, or external Solana
            address that shows up on your profile.
          </Card>
        )}
      </section>

      {/* Footnote — calm explainer that ties Sigma Wallet to the
          rest of the platform's payment flow. The user has now
          seen "USDC for subs / USDC or SOL for Super Chats" copy
          in three places (signup welcome, this page, the Super
          Chat composer) — consistency is the goal. */}
      <p className="text-[11px] text-ink-500 leading-relaxed text-center">
        Subscriptions, organization plans, and Delta badges settle in USDC.
        Super Chats can be sent in USDC or SOL.
      </p>
    </div>
  );
}
