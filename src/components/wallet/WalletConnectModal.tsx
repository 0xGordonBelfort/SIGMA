"use client";

// WalletConnectModal: the account's wallets, and Phantom, Backpack and MetaMask
// to link more. Opened through openWalletConnect() (walletConnect.ts) and
// rendered by <WalletConnectHost /> in the root layout.
//
// Look and feel are the footer's existing wallet picker
// (AccountSwitcherFooter's FooterWalletPickerModal): the same card, title,
// option rows, logos and error box, so this adds no new visual language. Its
// helper line and disclaimer box are left out on purpose (founder 2026-11-21:
// no helper or disclaimer text under controls).
//
// Linking is real: the wallet signs this account's challenge and the server
// checks the signature before it records anything (lib/wallet/externalWallets).
// What a linked wallet may then SIGN is the founder's call
// (docs/external-wallets-2026-12-11.md). Until a flow is built for it, a linked
// wallet is listed as Linked, never offered as a switch that changes nothing.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Wallet, X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { BackpackLogo, MetaMaskLogo, PhantomLogo } from "@/components/wallet/WalletLogos";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { shortenWalletAddress } from "@/lib/wallet/connectWallet";
import {
  EXTERNAL_WALLETS,
  WalletLinkError,
  fetchLinkedWallets,
  isMobileBrowser,
  isWalletInstalled,
  linkExternalWallet,
  rememberedWalletKind,
  walletInstallUrl,
  walletMeta,
  type ExternalWalletKind,
  type LinkedWallet,
  type WalletChainType,
} from "@/lib/wallet/externalWallets";
import type { WalletConnectIntent, WalletConnectResult } from "@/components/wallet/walletConnect";

const CHAIN_LABEL: Record<WalletChainType, string> = {
  solana: "Solana",
  ethereum: "EVM",
};

function WalletLogo({ kind }: { kind: ExternalWalletKind | "sigma" | null }) {
  if (kind === "sigma") return <SigmaMark size={28} />;
  if (kind === "phantom") return <PhantomLogo size={28} />;
  if (kind === "backpack") return <BackpackLogo size={28} />;
  if (kind === "metamask") return <MetaMaskLogo size={28} />;
  return (
    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-700 bg-ink-900 text-ink-300">
      <Wallet size={15} />
    </span>
  );
}

type WalletRow = {
  key: string;
  wallet: LinkedWallet;
  kind: ExternalWalletKind | "sigma" | null;
  name: string;
  sigma: boolean;
};

function sigmaRow(wallet: LinkedWallet): WalletRow {
  return {
    key: `${wallet.chainType}:${wallet.address}`,
    wallet,
    kind: "sigma",
    name: "Sigma wallet",
    sigma: true,
  };
}

function externalRow(wallet: LinkedWallet): WalletRow {
  const kind = rememberedWalletKind(wallet.address);
  return {
    key: `${wallet.chainType}:${wallet.address}`,
    wallet,
    kind,
    name: kind ? walletMeta(kind).name : `${CHAIN_LABEL[wallet.chainType]} wallet`,
    sigma: false,
  };
}

export function WalletConnectModal({
  intent,
  chainTypes,
  onClose,
}: {
  intent: WalletConnectIntent;
  chainTypes: WalletChainType[];
  onClose: (result: WalletConnectResult) => void;
}) {
  const solanaWallet = useSigmaWallet();
  const { linkedWallets } = usePrivySnapshot();
  const [server, setServer] = useState<LinkedWallet[] | null>(null);
  const [busy, setBusy] = useState<ExternalWalletKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justLinked, setJustLinked] = useState<LinkedWallet | null>(null);
  const [installed, setInstalled] = useState<Record<ExternalWalletKind, boolean>>({
    phantom: false,
    backpack: false,
    metamask: false,
  });

  const close = useCallback(
    () => onClose({ picked: justLinked }),
    [onClose, justLinked]
  );

  const load = useCallback(async () => {
    try {
      setServer(await fetchLinkedWallets());
    } catch {
      setServer([]);
      setError("Couldn't load your wallets. Close and try again.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Extensions register a beat after the page asks, so look twice.
  useEffect(() => {
    const read = () =>
      setInstalled({
        phantom: isWalletInstalled("phantom"),
        backpack: isWalletInstalled("backpack"),
        metamask: isWalletInstalled("metamask"),
      });
    read();
    const t = window.setTimeout(read, 600);
    return () => window.clearTimeout(t);
  }, []);

  // Same as the footer picker: lock the page behind, Escape closes.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) close();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [close, busy]);

  const rows = useMemo<WalletRow[]>(() => {
    const want = new Set(chainTypes);
    const list = server ?? [];
    const out: WalletRow[] = [];
    for (const chainType of ["solana", "ethereum"] as const) {
      if (!want.has(chainType)) continue;
      const recorded = list.filter((w) => w.chainType === chainType && w.provider !== "EXTERNAL");
      if (recorded.length > 0) {
        out.push(...recorded.map(sigmaRow));
        continue;
      }
      // Not recorded yet (Privy provisions in the background and the linker
      // records it a moment later): show the live embedded address meanwhile.
      const live =
        chainType === "solana"
          ? solanaWallet.address
          : findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? null;
      if (live && server !== null) {
        out.push(
          sigmaRow({ chainType, address: live, provider: "PRIVY_EMBEDDED", isPrimary: true, chains: [] })
        );
      }
    }
    for (const w of list) {
      if (w.provider === "EXTERNAL" && want.has(w.chainType)) out.push(externalRow(w));
    }
    return out;
  }, [server, chainTypes, solanaWallet.address, linkedWallets]);

  // Which Sigma wallet is the one in use, per chain. An account can hold more
  // than one Privy wallet on a chain (some do, from provisioning), and only
  // the one the app signs with is Active: the Solana wallet useSigmaWallet()
  // resolves (the same one SigmaWalletBridge publishes), and the embedded EVM
  // wallet. With neither live yet, the primary row stands in.
  const activeAddress = useMemo(() => {
    const primary = (chainType: WalletChainType) =>
      rows.find((r) => r.sigma && r.wallet.chainType === chainType && r.wallet.isPrimary)?.wallet.address ??
      rows.find((r) => r.sigma && r.wallet.chainType === chainType)?.wallet.address ??
      null;
    return {
      solana: solanaWallet.address ?? primary("solana"),
      ethereum: findEmbeddedWallet(linkedWallets, "ethereum")?.address ?? primary("ethereum"),
    } as Record<WalletChainType, string | null>;
  }, [rows, solanaWallet.address, linkedWallets]);

  const isActive = (row: WalletRow) => {
    const active = activeAddress[row.wallet.chainType];
    return row.sigma && !!active && active.toLowerCase() === row.wallet.address.toLowerCase();
  };

  const options = EXTERNAL_WALLETS.filter((w) => chainTypes.includes(w.chainType));

  async function connect(kind: ExternalWalletKind) {
    setError(null);
    if (!installed[kind] && !isWalletInstalled(kind)) {
      const url = walletInstallUrl(kind);
      if (isMobileBrowser()) window.location.href = url;
      else window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    setBusy(kind);
    try {
      const linked = await linkExternalWallet(kind);
      setJustLinked(linked);
      await load();
      if (intent === "pair") onClose({ picked: linked });
    } catch (e) {
      setError(
        e instanceof WalletLinkError ? e.message : "Couldn't link that wallet. Try again."
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      // z-[310]: the footer picker's tier, above Change wallet address
      // (z-[200]) and the sign-in modal, both of which can open this one.
      className="fixed inset-0 z-[310] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={(e) => e.target === e.currentTarget && !busy && close()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-connect-title"
        // max-h + overflow-y-auto: an account with many linked wallets must
        // still reach the Connect rows on a short phone screen.
        className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-3xl border border-ink-700 bg-ink-800"
      >
        <div className="flex items-center justify-between px-5 pb-3 pt-4">
          <h2 id="wallet-connect-title" className="text-lg font-extrabold tracking-tight">
            Connect a wallet
          </h2>
          <button
            type="button"
            onClick={close}
            disabled={busy !== null}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-ink-800 disabled:opacity-50"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {(server === null || rows.length > 0) && (
          <div className="px-4 pb-2">
            <div className="px-1 pb-1.5 text-[10px] uppercase tracking-wide text-ink-500">
              Your wallets
            </div>
            {server === null ? (
              <div className="flex items-center justify-center py-4 text-ink-400">
                <Loader2 size={16} className="animate-spin" />
              </div>
            ) : (
              <div className="space-y-2">
                {rows.map((row) => {
                  const pickable = intent === "pair";
                  const fresh =
                    justLinked !== null &&
                    justLinked.address.toLowerCase() === row.wallet.address.toLowerCase();
                  const active = !pickable && isActive(row);
                  const highlighted = active || fresh;
                  const label = pickable ? "Use" : active ? "Active" : row.sigma ? "" : "Linked";
                  const body = (
                    <>
                      <div className="shrink-0">
                        <WalletLogo kind={row.kind} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold">{row.name}</div>
                        <div className="truncate text-[11px] text-ink-400">
                          {CHAIN_LABEL[row.wallet.chainType]} · {shortenWalletAddress(row.wallet.address)}
                        </div>
                      </div>
                      <span
                        className={
                          "text-[11px] font-bold uppercase tracking-wider " +
                          (highlighted ? "text-green-400" : "text-ink-400")
                        }
                      >
                        {label}
                      </span>
                    </>
                  );
                  const cls =
                    "flex w-full items-center gap-3 rounded-2xl border px-3 py-3 text-left transition " +
                    (highlighted
                      ? "border-green-400/60 bg-green-400/5"
                      : "border-ink-700");
                  return pickable ? (
                    <button
                      key={row.key}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => onClose({ picked: row.wallet })}
                      className={cls + " hover:border-white hover:bg-ink-900/60 disabled:cursor-not-allowed disabled:opacity-50"}
                    >
                      {body}
                    </button>
                  ) : (
                    <div key={row.key} className={cls}>
                      {body}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="px-4 pb-2 pt-1">
          <div className="px-1 pb-1.5 text-[10px] uppercase tracking-wide text-ink-500">
            Connect
          </div>
          <div className="space-y-2">
            {options.map((w) => {
              const isBusy = busy === w.kind;
              const label = installed[w.kind] ? "Connect" : isMobileBrowser() ? "Open" : "Install";
              return (
                <button
                  key={w.kind}
                  type="button"
                  onClick={() => void connect(w.kind)}
                  disabled={busy !== null}
                  className="flex w-full items-center gap-3 rounded-2xl border border-ink-700 px-3 py-3 text-left transition hover:border-white hover:bg-ink-900/60 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <div className="shrink-0">
                    <WalletLogo kind={w.kind} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold">{w.name}</div>
                    <div className="text-[11px] text-ink-400">{w.chainLabel}</div>
                  </div>
                  {isBusy ? (
                    <Loader2 size={16} className="animate-spin text-ink-400" />
                  ) : (
                    <span className="text-[11px] font-bold uppercase tracking-wider text-ink-400">
                      {label}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mx-4 mb-4 mt-1 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </div>
        ) : (
          <div className="pb-2" />
        )}
      </div>
    </div>
  );
}
