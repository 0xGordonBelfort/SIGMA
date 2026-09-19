// ⚠️ DEAD CODE — NOT MOUNTED ANYWHERE (verified 2026-08-29: every reference in
// the repo is a comment — src/components/nav/AccountSwitcherFooter.tsx and
// src/lib/wallet/connectWallet.ts; there is no import and no JSX mount). The
// live external-wallet surface is the ⋯ menu inside AccountSwitcherFooter,
// which drives lib/wallet/connectWallet.ts.
// If this file is ever revived: the STORAGE_KEY literal below is a DUPLICATE
// of WALLET_STORAGE_KEY in lib/wallet/connectWallet.ts, not an import of it —
// import that constant instead so the two cannot drift.

"use client";

// Wallet connect entry point — the pill that used to sit next to the app logo
// (see the DEAD CODE banner above; nothing renders it today).
// Supports Phantom (Solana) and MetaMask (Ethereum). When the viewer hasn't
// connected yet, shows a pill labeled "Connect Wallet". When connected, shows
// the shortened address and clicking again offers a quick disconnect.
//
// Connection state is persisted to localStorage so the button stays connected
// across reloads. We only store the chain + public address — never any
// private material.
import { useEffect, useRef, useState } from "react";
import { Wallet, ChevronDown, Loader2, X, LogOut, Copy } from "lucide-react";
import { PhantomLogo, MetaMaskLogo } from "./WalletLogos";

type Chain = "solana" | "ethereum";

interface Connection {
  chain: Chain;
  address: string;
}

/**
 * "default" — compact pill used in the mobile top bar.
 * "sidebar" — full-width hollow pill that pairs with the Post button at the
 *             bottom of the desktop left sidebar.
 */
export type ConnectWalletVariant = "default" | "sidebar";

const STORAGE_KEY = "sigma:wallet";

function shorten(addr: string): string {
  if (addr.length <= 10) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function chainLabel(c: Chain): string {
  return c === "solana" ? "Phantom" : "MetaMask";
}

export function ConnectWalletButton({
  variant = "default",
}: {
  variant?: ConnectWalletVariant;
} = {}) {
  // Tailwind class fragments for each variant — "sidebar" is hollow, full
  // width, and uses a rounded-rectangle shape (rounded-xl) to match the new
  // Post button styling. "default" stays as the compact filled pill used by
  // the mobile top bar.
  const sidebar = variant === "sidebar";
  const triggerClass = sidebar
    ? "w-full h-11 rounded-xl border border-white text-white bg-transparent inline-flex items-center justify-center gap-2 text-sm font-semibold hover:bg-ink-800 transition"
    : "h-9 px-3 rounded-full bg-white text-black inline-flex items-center gap-1.5 text-sm font-semibold hover:bg-ink-200 transition";
  const placeholderClass = sidebar
    ? "w-full h-11 rounded-xl border border-ink-500 text-ink-300 inline-flex items-center justify-center gap-2 text-sm font-semibold opacity-60"
    : "h-9 px-3 rounded-full border border-ink-500 text-ink-300 inline-flex items-center gap-1.5 text-sm font-semibold opacity-60";
  const connectedClass = sidebar
    ? "w-full h-11 rounded-xl border border-white inline-flex items-center justify-center gap-2 text-sm font-semibold hover:bg-ink-800 transition"
    : "h-9 px-3 rounded-full border border-ink-500 inline-flex items-center gap-2 text-sm font-semibold hover:bg-ink-800 transition";

  const [conn, setConn] = useState<Connection | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState<Chain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Restore previous session, if any.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setConn(JSON.parse(raw));
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, []);

  // Click-outside for the connected-state dropdown menu.
  useEffect(() => {
    if (!menuOpen) return;
    function onClick(e: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  function persist(next: Connection | null) {
    setConn(next);
    try {
      if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }

  async function connectPhantom() {
    setError(null);
    setBusy("solana");
    try {
      const provider =
        (window as any).phantom?.solana ?? (window as any).solana;
      if (!provider || !provider.isPhantom) {
        window.open("https://phantom.app/download", "_blank");
        throw new Error("Phantom not detected — install the extension first.");
      }
      const res = await provider.connect();
      const address =
        res?.publicKey?.toString?.() ?? String(res?.publicKey ?? "");
      if (!address) throw new Error("Phantom returned no address.");
      persist({ chain: "solana", address });
      setPickerOpen(false);
    } catch (e: any) {
      setError(e?.message ?? "Could not connect Phantom.");
    } finally {
      setBusy(null);
    }
  }

  async function connectMetaMask() {
    setError(null);
    setBusy("ethereum");
    try {
      const eth = (window as any).ethereum;
      if (!eth || !eth.isMetaMask) {
        window.open("https://metamask.io/download/", "_blank");
        throw new Error("MetaMask not detected — install the extension first.");
      }
      const accounts: string[] = await eth.request({
        method: "eth_requestAccounts",
      });
      const address = accounts?.[0];
      if (!address) throw new Error("MetaMask returned no address.");
      persist({ chain: "ethereum", address });
      setPickerOpen(false);
    } catch (e: any) {
      setError(e?.message ?? "Could not connect MetaMask.");
    } finally {
      setBusy(null);
    }
  }

  async function copyAddress() {
    if (!conn) return;
    try {
      await navigator.clipboard.writeText(conn.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  }

  function disconnect() {
    persist(null);
    setMenuOpen(false);
  }

  // Render a stable placeholder until hydration to avoid SSR mismatch.
  if (!hydrated) {
    return (
      <button type="button" className={placeholderClass} disabled>
        <Wallet size={sidebar ? 16 : 14} />
        Connect Wallet
      </button>
    );
  }

  // ----- Disconnected -----
  if (!conn) {
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setPickerOpen(true);
          }}
          className={triggerClass}
        >
          <Wallet size={sidebar ? 16 : 14} />
          Connect Wallet
        </button>
        {pickerOpen && (
          <WalletPickerModal
            busy={busy}
            error={error}
            onClose={() => {
              setPickerOpen(false);
              setError(null);
            }}
            onPickPhantom={connectPhantom}
            onPickMetaMask={connectMetaMask}
          />
        )}
      </>
    );
  }

  // ----- Connected -----
  return (
    <div className={sidebar ? "relative w-full" : "relative"} ref={menuRef}>
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        className={connectedClass}
      >
        {conn.chain === "solana" ? (
          <PhantomLogo size={16} />
        ) : (
          <MetaMaskLogo size={16} />
        )}
        <span className="font-mono">{shorten(conn.address)}</span>
        <ChevronDown size={14} className="text-ink-400" />
      </button>

      {menuOpen && (
        <div
          className={
            sidebar
              ? "absolute left-0 right-0 bottom-full mb-2 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl z-50 overflow-hidden"
              : "absolute right-0 mt-1 w-64 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl z-50 overflow-hidden"
          }
        >
          <div className="px-4 py-3 border-b border-ink-700">
            <div className="text-[10px] font-bold uppercase tracking-widest text-ink-400">
              {chainLabel(conn.chain)}
            </div>
            <div className="font-mono text-sm break-all mt-1">
              {conn.address}
            </div>
          </div>
          <button
            type="button"
            onClick={copyAddress}
            className="w-full px-4 py-2.5 text-left text-sm hover:bg-ink-700 inline-flex items-center gap-2"
          >
            <Copy size={14} />
            {copied ? "Copied" : "Copy address"}
          </button>
          <button
            type="button"
            onClick={disconnect}
            className="w-full px-4 py-2.5 text-left text-sm text-red-400 hover:bg-ink-700 inline-flex items-center gap-2"
          >
            <LogOut size={14} />
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

function WalletPickerModal({
  busy,
  error,
  onClose,
  onPickPhantom,
  onPickMetaMask,
}: {
  busy: Chain | null;
  error: string | null;
  onClose: () => void;
  onPickPhantom: () => void;
  onPickMetaMask: () => void;
}) {
  // Lock body scroll while open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl border border-ink-500 bg-ink-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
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
          <WalletOption
            name="Phantom"
            subtitle="Solana"
            logo={<PhantomLogo size={28} />}
            busy={busy === "solana"}
            disabled={busy !== null}
            onClick={onPickPhantom}
          />
          <WalletOption
            name="MetaMask"
            subtitle="Ethereum"
            logo={<MetaMaskLogo size={28} />}
            busy={busy === "ethereum"}
            disabled={busy !== null}
            onClick={onPickMetaMask}
          />
        </div>

        {error && (
          <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
            {error}
          </div>
        )}

        {/* Volatility disclaimer — required next to any wallet UX. */}
        <div className="mx-4 mb-4 mt-1 px-3 py-2.5 rounded-xl bg-ink-900 border border-ink-700 text-[11px] text-ink-300 leading-relaxed">
          <span className="font-bold text-white">Disclaimer.</span>{" "}
          Cryptocurrency is volatile. Always use caution and only invest what
          you can afford to lose.
        </div>
      </div>
    </div>
  );
}

function WalletOption({
  name,
  subtitle,
  logo,
  busy,
  disabled,
  onClick,
}: {
  name: string;
  subtitle: string;
  logo: React.ReactNode;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl border border-ink-700 hover:border-white hover:bg-ink-700 transition text-left disabled:opacity-50 disabled:cursor-not-allowed"
    >
      <div className="shrink-0">{logo}</div>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm">{name}</div>
        <div className="text-[11px] text-ink-400">{subtitle}</div>
      </div>
      {busy ? (
        <Loader2 size={16} className="animate-spin text-ink-400" />
      ) : (
        <span className="text-[11px] text-ink-400 uppercase font-bold tracking-wider">
          Connect
        </span>
      )}
    </button>
  );
}
