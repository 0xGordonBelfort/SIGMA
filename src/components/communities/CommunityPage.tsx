"use client";

import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";

// Per-community page rendered at /c/[mint] — the canonical home for a token's
// community. Base structure only for now: it confirms the route + mint
// binding and shows a scoped placeholder. The real build layers on here in
// later steps:
//   • token-gate wall — read the connected wallet (useSigmaWallet) and check
//     holdings (walletHoldsSplMint) against Community.minHoldRaw; non-holders
//     see the gate wall instead of the body.
//   • content — token-gated chat, holder leaderboards, creator updates.
//
// Kept a client component so the gate can read the connected wallet without a
// server round-trip (mirrors how the DEX hooks consume useSigmaWallet).
export function CommunityPage({ mint }: { mint: string }) {
  // Short, address-style label until we resolve the real token (name, ticker,
  // avatar) from the Community / TokenLaunch row.
  const shortMint =
    mint.length > 12 ? `${mint.slice(0, 4)}…${mint.slice(-4)}` : mint;

  return (
    <div className="mx-auto max-w-[1600px]">
      <Link
        href="/communities"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-ink-400 transition hover:text-white"
      >
        <ArrowLeft size={16} /> All communities
      </Link>

      {/* Header — real token identity (avatar + name + $TICKER) lands here
          once this is wired to the data layer. */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-ink-900 text-ink-400 ring-1 ring-inset ring-white/10">
            <Users size={22} />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold leading-tight text-white">
              Community
            </h1>
            <p className="font-mono text-sm text-ink-400">{shortMint}</p>
          </div>
        </div>
      </div>

      <Card className="p-8 text-center">
        <Users size={32} className="mx-auto mb-3 text-ink-400" />
        <h2 className="mb-1 font-semibold text-white">Community coming soon</h2>
        <p className="mx-auto max-w-sm text-sm text-ink-400">
          Token-gated chat, holder leaderboards, and creator updates will live
          here. Hold this token to get in early.
        </p>
      </Card>
    </div>
  );
}
