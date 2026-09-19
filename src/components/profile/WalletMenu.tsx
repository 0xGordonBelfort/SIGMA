"use client";

// Profile wallet dropdown — the "Other Wallets" menu.
//
// Post-Privy migration this component renders the user's *secondary*,
// display-only wallets — the manually-added BTC / ETH / DOGE
// addresses, plus any legacy external Solana wallet from before
// the Privy embedded wallet was introduced. The primary "Sigma
// Wallet" is shown separately above this dropdown via
// `<PrimaryWalletCard>` so users immediately see their on-chain
// identity without having to open this menu.
//
// Each menu row shows the chain logo + chain name + truncated
// address. Clicking copies that chain's address to the clipboard
// and closes the menu with a brief "Copied" flash so the user
// knows it worked.

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Wallet } from "lucide-react";
import {
  SolanaChainLogo,
  EthereumChainLogo,
  BitcoinChainLogo,
  DogecoinChainLogo,
} from "@/components/wallet/ChainLogos";

type Chain = "SOLANA" | "ETHEREUM" | "BITCOIN" | "DOGECOIN";

interface WalletEntry {
  chain: Chain;
  label: string;
  address: string;
  Logo: React.ComponentType<{ size?: number; className?: string }>;
}

export function WalletMenu({
  walletAddress,
  bitcoinAddress,
  ethereumAddress,
  dogecoinAddress,
}: {
  /** Solana wallet — always shown if the user has one. */
  walletAddress: string | null;
  bitcoinAddress?: string | null;
  ethereumAddress?: string | null;
  dogecoinAddress?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<Chain | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Click-outside / Esc to close.
  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Build the visible list — only chains the user has saved appear.
  const wallets: WalletEntry[] = [];
  if (walletAddress) {
    wallets.push({
      chain: "SOLANA",
      label: "Solana",
      address: walletAddress,
      Logo: SolanaChainLogo,
    });
  }
  if (ethereumAddress) {
    wallets.push({
      chain: "ETHEREUM",
      label: "Ethereum",
      address: ethereumAddress,
      Logo: EthereumChainLogo,
    });
  }
  if (bitcoinAddress) {
    wallets.push({
      chain: "BITCOIN",
      label: "Bitcoin",
      address: bitcoinAddress,
      Logo: BitcoinChainLogo,
    });
  }
  if (dogecoinAddress) {
    wallets.push({
      chain: "DOGECOIN",
      label: "Dogecoin",
      address: dogecoinAddress,
      Logo: DogecoinChainLogo,
    });
  }
  if (wallets.length === 0) return null;

  async function copy(entry: WalletEntry, e?: React.MouseEvent) {
    // Prevent the row's outer button from also firing — the row itself
    // is clickable for copy but clicking the inner clipboard icon would
    // bubble back up otherwise.
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(entry.address);
      setCopied(entry.chain);
      setTimeout(() => {
        setCopied((c) => (c === entry.chain ? null : c));
        setOpen(false);
      }, 900);
    } catch {
      /* silently no-op — clipboard blocked */
    }
  }

  return (
    <div className="relative inline-flex" ref={rootRef}>
      {/* Trigger — clean wallet icon only, no visible address. Round 32
          (item 2): ghost-tile treatment — rounded square + translucent
          gray fill, matching the DM button beside it (was a near-black
          rounded-full chip). */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Show wallets"
        aria-label="Show wallets"
        aria-expanded={open}
        aria-haspopup="menu"
        // `after:-inset-1.5` grows the HIT BOX only (28px → 40px) — the tile
        // is a 28px square wedged between other small chips, well under the
        // ~40px touch minimum. Nothing moves or resizes visually.
        className="relative after:absolute after:-inset-1.5 after:content-[''] inline-flex items-center justify-center w-7 h-7 rounded-lg border border-white/10 bg-white/[0.06] text-white hover:bg-white/10 transition active:border-green-300 active:bg-green-400/20 active:text-green-300"
      >
        <Wallet size={13} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute z-50 right-0 top-9 w-64 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1.5"
        >
          <div className="px-3 py-2 text-[10px] uppercase tracking-widest text-ink-400 font-bold border-b border-ink-700/60 mb-1">
            Other wallets — tap to copy
          </div>
          {wallets.map((w) => (
            <button
              key={w.chain}
              type="button"
              role="menuitem"
              onClick={() => copy(w)}
              // Hover must contrast with the menu's own bg-ink-800 surface —
              // ink-700 is the house "hover / active surface" token.
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-ink-700 transition text-left"
            >
              <w.Logo size={16} className="text-white shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-bold text-white">
                  {w.label}
                </div>
                <div className="text-[11px] text-ink-400 font-mono truncate">
                  {w.address.slice(0, 6)}…{w.address.slice(-6)}
                </div>
              </div>
              <span className="shrink-0 h-7 w-7 rounded-full inline-flex items-center justify-center text-ink-300">
                {copied === w.chain ? (
                  <Check size={12} className="text-green-400" />
                ) : (
                  <Copy size={12} />
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
