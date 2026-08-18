"use client";

// RoomLeaderboardPanel — the Docking Station's "Leaderboard" tab for a
// chat room. Founder 2026-08-18 v2: styled like the Sigma Syndicates
// board — ranks 1–3 wear the hollow tilted gold/silver/bronze crowns
// with the italic 1ST/2ND/3RD marks (the SyndicatesBoard rank-cell
// grammar verbatim), values in the board's green-300/rose-300 mono
// glow — plus an ✕ in the top-right to clear the panel from the dock.

import { useState } from "react";
import { Check, Copy, Crown, ExternalLink, Plus, Wallet, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";

// The SyndicatesBoard tones (local redeclaration per the house pattern).
const MEDAL_TONES = [
  {
    rank: "text-yellow-400",
    label: "1ST",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(250,204,21,0.6))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(250,204,21,0.6)",
  },
  {
    rank: "text-zinc-200",
    label: "2ND",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(228,228,231,0.5))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(228,228,231,0.5)",
  },
  {
    rank: "text-amber-500",
    label: "3RD",
    crownGlow: "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(217,119,6,0.55))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(217,119,6,0.55)",
  },
] as const;

export interface RoomLeaderRow {
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  /** Right-aligned value, pre-formatted (e.g. "12.4%" / "+$402,061.07"). */
  value: string;
  /** Sub-label under the value (e.g. "held" / "7d PnL"). */
  valueSub?: string;
}

export interface DevWalletFooter {
  /** Truncated for display; the full value rides in title/href. */
  address: string;
  /** Solscan destination (account page for a real dev wallet, the token
   *  page for demo mints). */
  href: string;
  holds: string;
  /** Creator-viewing-own-room extra (founder 2026-08-18): fees paid. */
  feesPaid?: string;
  /** Full contract address — the footer's copy button target. */
  contractAddress: string;
}

export function RoomLeaderboardPanel({
  title,
  subtitle,
  rows,
  onClose,
  devWallet,
}: {
  title: string;
  subtitle: string;
  rows: RoomLeaderRow[];
  /** ✕ top-right — hands the Docking Station back to its module stack. */
  onClose?: () => void;
  /** Persistent ~40px footer band: the token's dev-wallet metrics +
   *  Solscan. The list scrolls independently above it. */
  devWallet?: DevWalletFooter;
}) {
  return (
    <section className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-2.5 pb-2.5 pt-3">
        {/* The station's + seat stays visible over this panel (founder
            2026-08-18): it returns to the module stack, where the full
            add-module flow lives. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to dock modules"
          title="Dock modules"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ink-700 bg-ink-900/60 text-ink-300 transition-colors hover:bg-white/10 hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
        <span className="ml-1 text-[13px] font-extrabold tracking-tight text-white">
          {title}
        </span>
        <span className="ml-auto text-[10.5px] font-semibold text-ink-500">
          {subtitle}
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Clear leaderboard from the Docking Station"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {/* Contained list — side borders + padding so rows never drift to
          the panel edges; scrolls independently above the footer. */}
      <div className="mx-2.5 my-2 min-h-0 flex-1 overflow-hidden rounded-xl border border-ink-700/70 bg-ink-900/40">
      <ol className="h-full space-y-1.5 overflow-y-auto p-2">
        {rows.map((r, i) => {
          const medal = i < 3 ? MEDAL_TONES[i] : null;
          const down = r.value.startsWith("−") || r.value.startsWith("-");
          return (
            <li
              key={r.handle}
              // The DEX drawer's callout-bubble charcoal (founder pick).
              className="flex items-center gap-3 rounded-xl border border-ink-800/70 bg-white/[0.02] py-2.5 pl-2.5 pr-3.5 transition-colors hover:border-ink-700 hover:bg-white/[0.05]"
            >
              {medal ? (
                // The Syndicates board's crown rank cell, verbatim.
                <span
                  className={cn(
                    "flex w-10 shrink-0 flex-col items-center",
                    medal.rank
                  )}
                >
                  <Crown
                    size={16}
                    strokeWidth={2.25}
                    aria-hidden
                    style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
                  />
                  <span
                    className="mt-0.5 text-[9.5px] font-black italic leading-none tracking-[0.14em]"
                    style={{ textShadow: medal.textGlow }}
                  >
                    {medal.label}
                  </span>
                </span>
              ) : (
                <span className="w-10 shrink-0 text-center text-[12.5px] font-bold tabular-nums text-ink-500">
                  {i + 1}.
                </span>
              )}
              <Avatar
                src={r.avatarUrl}
                alt={r.displayName}
                size={34}
                className="!rounded-lg shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-bold text-white">
                  {r.displayName}
                </span>
                <span className="block truncate text-[11px] font-semibold text-ink-500">
                  @{r.handle}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className={cn(
                    "block font-mono text-[13px] font-extrabold tabular-nums",
                    down ? "text-rose-300" : "text-green-300"
                  )}
                  style={{
                    textShadow: down
                      ? "0 0 8px rgba(251,113,133,0.25)"
                      : "0 0 8px rgba(74,222,128,0.35)",
                  }}
                >
                  {r.value}
                </span>
                {r.valueSub && (
                  <span className="block text-[10px] font-semibold text-ink-500">
                    {r.valueSub}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      </div>

      {/* Dev-wallet footer — a proper bordered bubble (founder v3:
          bigger + bolder), pinned under the independently-scrolling
          list, with a copy-CA button. */}
      {devWallet && <DevWalletBubble devWallet={devWallet} />}
    </section>
  );
}

function DevWalletBubble({ devWallet }: { devWallet: DevWalletFooter }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mx-2.5 mb-2.5 flex h-12 shrink-0 items-center gap-2.5 rounded-xl border border-ink-600 bg-ink-850 px-3.5 shadow-[0_1px_0_rgba(255,255,255,0.04)]">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-green-400/30 bg-green-500/10 text-green-400">
        <Wallet size={14} />
      </span>
      <span className="min-w-0">
        <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
          Dev wallet
        </span>
        <span className="flex items-center gap-2">
          <span
            className="truncate font-mono text-[12px] font-bold text-white"
            title={devWallet.address}
          >
            {devWallet.address}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard
                .writeText(devWallet.contractAddress)
                .then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
                .catch(() => {});
            }}
            aria-label="Copy contract address"
            title="Copy contract address"
            className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-ink-400 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <Check size={11} className="text-green-300" />
            ) : (
              <Copy size={11} />
            )}
          </button>
        </span>
      </span>
      <span className="shrink-0 text-[12px] font-extrabold tabular-nums text-green-300">
        {devWallet.holds}
      </span>
      {devWallet.feesPaid && (
        <span className="shrink-0 text-[12px] font-bold tabular-nums text-ink-200">
          · fees {devWallet.feesPaid}
        </span>
      )}
      <a
        href={devWallet.href}
        target="_blank"
        rel="noreferrer"
        className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-800 px-2.5 text-[12px] font-bold text-white transition hover:border-green-400/50 hover:text-green-300"
      >
        Solscan <ExternalLink size={12} />
      </a>
    </div>
  );
}
