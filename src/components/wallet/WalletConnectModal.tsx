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
// Switch makes a wallet the one TRADES are built for (lib/wallet/
// activeWallet.ts), without touching the account: another of the account's
// Privy wallets, or a linked Phantom, Backpack or MetaMask. A row is offered
// as Switch only when that wallet can sign right now. What the active wallet
// signs, and what stays on the Sigma wallet, is the founder's 2026-12-11
// answer (docs/external-wallets-2026-12-11.md).

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Wallet, X } from "lucide-react";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { BackpackLogo, MetaMaskLogo, PhantomLogo } from "@/components/wallet/WalletLogos";
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { findEmbeddedWallet } from "@/lib/privy/selectWallet";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { shortenWalletAddress } from "@/lib/wallet/connectWallet";
import {
  resolveTradingSolana,
  setActiveWallet,
  useActiveWallets,
  useTradingEvmAddress,
  type ActiveWalletKind,
} from "@/lib/wallet/activeWallet";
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

  // ── Switching (founder 2026-12-11: "switch among the Privy wallets that
  // already exist. No creating extra Sigma wallets from the modal.") ──
  // Active is the wallet TRADES are built for, resolved exactly as the trade
  // hooks resolve it (lib/wallet/activeWallet.ts), so this label never
  // disagrees with the wallet that signs. An account can hold more than one
  // Privy wallet on a chain; with nothing live yet, the primary row stands in.
  const picks = useActiveWallets();
  const tradingEvm = useTradingEvmAddress();
  const privySolana = useMemo(
    () => new Set(linkedWallets.filter((w) => w.chainType === "solana").map((w) => w.address)),
    [linkedWallets]
  );
  const privyEvm = useMemo(
    () =>
      new Set(
        linkedWallets.filter((w) => w.chainType === "ethereum").map((w) => w.address.toLowerCase())
      ),
    [linkedWallets]
  );
  const activeAddress = useMemo(() => {
    const primary = (chainType: WalletChainType) =>
      rows.find((r) => r.sigma && r.wallet.chainType === chainType && r.wallet.isPrimary)?.wallet.address ??
      rows.find((r) => r.sigma && r.wallet.chainType === chainType)?.wallet.address ??
      null;
    return {
      solana: resolveTradingSolana(picks.solana, solanaWallet.address, privySolana) ?? primary("solana"),
      ethereum: tradingEvm.address ?? primary("ethereum"),
    } as Record<WalletChainType, string | null>;
  }, [rows, picks.solana, solanaWallet.address, privySolana, tradingEvm.address]);

  const same = (a: string | null | undefined, b: string | null | undefined) =>
    !!a && !!b && a.toLowerCase() === b.toLowerCase();

  const isActive = (row: WalletRow) => same(activeAddress[row.wallet.chainType], row.wallet.address);

  // A pick of a LINKED wallet this account no longer lists is dropped once the
  // list has loaded, so trades never stay pointed at a wallet the modal cannot
  // show. A Privy pick needs no such check: resolveTradingSolana and
  // useTradingEvmAddress already ignore one Privy does not list.
  useEffect(() => {
    if (server === null) return;
    for (const chainType of ["solana", "ethereum"] as const) {
      const pick = picks[chainType];
      if (!pick || pick.kind === "sigma") continue;
      const listed = server.some(
        (w) => w.chainType === chainType && w.provider === "EXTERNAL" && same(w.address, pick.address)
      );
      if (!listed) setActiveWallet(chainType, null);
    }
  }, [server, picks]);

  /** The app that would sign for a linked row: the one remembered for it, or
   *  MetaMask for an EVM row (the only EVM wallet offered). A Solana row
   *  linked on another device has no known app until it is connected here. */
  const signerKind = (row: WalletRow): ActiveWalletKind | null => {
    if (row.sigma) return "sigma";
    if (row.kind === "phantom" || row.kind === "backpack" || row.kind === "metamask") return row.kind;
    return row.wallet.chainType === "ethereum" ? "metamask" : null;
  };

  /** The account's default Sigma wallet per chain: what trading falls back to
   *  when nothing is picked. */
  const sigmaDefault = (chainType: WalletChainType) =>
    chainType === "solana" ? solanaWallet.address : findEmbeddedWallet(linkedWallets, "ethereum")?.address;

  /** Only a wallet that can sign may become active: a Privy wallet Privy
   *  lists right now, or a linked wallet whose app is known. The default
   *  Sigma wallet is always offered: choosing it only forgets the pick, so
   *  the way back never depends on Privy having loaded. */
  const canSwitch = (row: WalletRow) => {
    if (row.sigma) {
      if (same(row.wallet.address, sigmaDefault(row.wallet.chainType))) return true;
      return row.wallet.chainType === "solana"
        ? privySolana.has(row.wallet.address)
        : privyEvm.has(row.wallet.address.toLowerCase());
    }
    return signerKind(row) !== null;
  };

  const switchTo = (row: WalletRow) => {
    const kind = signerKind(row);
    if (!kind) return;
    const chainType = row.wallet.chainType;
    // Back on the account's default Sigma wallet: forget the pick.
    if (kind === "sigma" && same(row.wallet.address, sigmaDefault(chainType))) setActiveWallet(chainType, null);
    else setActiveWallet(chainType, { address: row.wallet.address, kind });
    setError(null);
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
                  const switchable = !pickable && !active && canSwitch(row);
                  const highlighted = active || (fresh && !switchable);
                  const label = pickable
                    ? "Use"
                    : active
                      ? "Active"
                      : switchable
                        ? "Switch"
                        : row.sigma
                          ? ""
                          : "Linked";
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
                  return pickable || switchable ? (
                    <button
                      key={row.key}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => (pickable ? onClose({ picked: row.wallet }) : switchTo(row))}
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
