// Account switcher footer + Add-account modal — shared by the
// desktop LeftSidebar and the mobile MobileNavDrawer.
//
// What it renders
// ---------------
// A three-row footer block that sits at the bottom of either sidebar:
//
//   1. Search bar — global search, navigates to /search on submit.
//      Replaces the old "Connect Wallet" pill — the wallet connect
//      flow now lives inside the ⋯ menu in row 2.
//   2. Account-action row:
//        • LEFT  : ⋯ menu (Add another account, Connect Wallet, Sign out)
//                  + linked-account avatars (small overlapping stack)
//        • RIGHT : 💎 PTS pill (engagement points → /parlor)
//   3. Wallet row:
//        • LEFT  : Green Σ icon (links to /feed)
//        • RIGHT : Truncated wallet address (e.g. "7xK9…3f2P").
//                  Defaults to the user's Privy embedded wallet
//                  (`embeddedWalletAddress` prop). If they connect
//                  an external wallet via the ⋯ → Connect Wallet
//                  flow, that connection (persisted in localStorage)
//                  takes precedence and the row updates to show the
//                  external address.
//
// Why this lives in its own file
// ------------------------------
// Originally this was a private helper in MobileNavDrawer. When the
// desktop sidebar was redesigned to mirror the mobile drawer's
// footer, the helper moved here so both surfaces import the same
// component instead of forking the implementation. Keeping the
// linked-accounts switcher + Add-account modal + wallet picker in
// one place means a change to any of those — switch endpoint, modal
// copy, avatar size — is a single-file edit.
//
// `useRouter` is grabbed inside this component so callers don't have
// to thread it through.

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  LogOut,
  Loader2,
  MoreHorizontal,
  Search,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { PhantomLogo, MetaMaskLogo } from "@/components/wallet/WalletLogos";
import { formatPoints } from "@/lib/points";
import { ParlorModal } from "./ParlorModal";
import {
  WALLET_STORAGE_KEY,
  type WalletConnection,
  type WalletChain,
  shortenWalletAddress,
  loadStoredWallet,
  saveStoredWallet,
  connectPhantomWallet,
  connectMetaMaskWallet,
} from "@/lib/wallet/connectWallet";

/**
 * Max linked-extras a single Sigma session can hold simultaneously.
 * `linkedAccounts` is the list of OTHER accounts the user has linked
 * for one-tap switching — the active session is implied separately.
 * So the effective ceiling is 1 (active) + MAX_LINKED_EXTRAS = 3 total
 * accounts logged in at once, matching the product spec.
 */
export const MAX_LINKED_EXTRAS = 2;

export interface LinkedAccountRow {
  id: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
}

export interface AccountSwitcherFooterProps {
  linkedAccounts: LinkedAccountRow[];
  /** Engagement points — rendered as a green diamond pill on the right. */
  points: number;
  /** Viewer identity — used to render the "Your standing" card at the
   *  top of the Points Parlor modal that opens when the user taps the
   *  green PTS pill. */
  viewerUsername: string;
  viewerDisplayName?: string | null;
  viewerAvatarUrl?: string | null;
  /** Privy-provisioned embedded Solana wallet address. Shown as the
   *  default green-Σ wallet row. If the user later connects an
   *  external wallet via the ⋯ menu, the connected address takes
   *  precedence and is shown instead. */
  embeddedWalletAddress?: string | null;
  /** Fired after a successful linked-account switch. Typical caller:
   *  reload the page so server components pick up the new session. */
  onSwitched?: () => void;
}

export function AccountSwitcherFooter({
  linkedAccounts,
  points,
  viewerUsername,
  viewerDisplayName,
  viewerAvatarUrl,
  embeddedWalletAddress,
  onSwitched,
}: AccountSwitcherFooterProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Points Parlor modal — opened by tapping the green PTS pill.
  // Replaces the previous "navigate to /parlor" behavior so the
  // sidebar stays out of the way and the parlor reads as a quick-
  // glance overlay rather than a full-page route change.
  const [parlorOpen, setParlorOpen] = useState(false);
  // External-wallet connection (Phantom / MetaMask) read from the
  // shared `WALLET_STORAGE_KEY`. When non-null, it overrides the
  // embedded-wallet display so the user sees the address they
  // explicitly connected.
  const [connectedWallet, setConnectedWallet] =
    useState<WalletConnection | null>(null);
  const menuRootRef = useRef<HTMLDivElement>(null);

  const atAccountCap = linkedAccounts.length >= MAX_LINKED_EXTRAS;

  // Hydrate any previously-connected external wallet, then keep
  // the value in sync if another tab connects/disconnects. The
  // `storage` event only fires for *other* tabs, so the same-tab
  // wallet-picker callback also writes setState directly.
  useEffect(() => {
    setConnectedWallet(loadStoredWallet());
    function onStorage(e: StorageEvent) {
      if (e.key !== WALLET_STORAGE_KEY) return;
      setConnectedWallet(loadStoredWallet());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Click-outside / Esc closes the ⋯ menu.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointer(e: PointerEvent) {
      if (
        menuRootRef.current &&
        !menuRootRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function switchTo(linkId: string) {
    try {
      const res = await fetch(
        `/api/me/linked-accounts/${linkId}/switch`,
        { method: "POST" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Switch failed (${res.status})`);
      }
      onSwitched?.();
    } catch (e) {
      alert((e as Error).message);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      // Best-effort: hit the sign-out endpoint, then hard-redirect to
      // the public landing page. Hard nav (not router.push) so every
      // server component re-renders against the cleared cookie.
      await fetch("/api/auth/signout", { method: "POST" }).catch(() => null);
    } finally {
      window.location.href = "/";
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    router.push(`/search?q=${encodeURIComponent(q)}`);
  }

  // Resolve which address to render in the wallet row:
  //   1. An external wallet the user explicitly connected wins,
  //   2. Otherwise show the Privy-provisioned embedded wallet,
  //   3. Otherwise omit the address (Σ row stays a brand mark).
  const displayedAddress =
    connectedWallet?.address ?? embeddedWalletAddress ?? null;
  const displayedChain: WalletChain | null = connectedWallet
    ? connectedWallet.chain
    : embeddedWalletAddress
    ? "solana"
    : null;

  return (
    <>
      <div className="space-y-2.5">
        {/* ── Row 1: Search ──────────────────────────────────────── */}
        <form onSubmit={handleSearchSubmit} role="search">
          <label className="relative block">
            <span className="sr-only">Search Sigma</span>
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400"
              aria-hidden
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Sigma…"
              autoComplete="off"
              className="w-full h-10 pl-9 pr-3 rounded-full bg-ink-900 border border-ink-700 text-sm text-white placeholder:text-ink-500 outline-none focus:border-ink-400 transition"
            />
          </label>
        </form>

        {/* ── Row 2: ⋯ menu + linked accounts + PTS pill ─────────── */}
        <div className="flex items-center gap-2">
          {/* ⋯ menu: Add another account / Connect Wallet / Sign out. */}
          <div className="relative" ref={menuRootRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Account menu"
              aria-expanded={menuOpen}
              className="h-9 w-9 rounded-full border border-ink-600 hover:border-white text-ink-200 hover:text-white inline-flex items-center justify-center transition"
            >
              <MoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute z-50 bottom-11 left-0 w-60 rounded-2xl border border-ink-600 bg-black shadow-2xl py-1.5"
              >
                {/* Add another account — disabled at the cap. */}
                <button
                  type="button"
                  onClick={() => {
                    if (atAccountCap) return;
                    setMenuOpen(false);
                    setAddOpen(true);
                  }}
                  disabled={atAccountCap}
                  aria-disabled={atAccountCap}
                  title={
                    atAccountCap
                      ? `Maximum ${MAX_LINKED_EXTRAS + 1} accounts. Sign out of one to add another.`
                      : undefined
                  }
                  className="w-full text-left px-3 py-2.5 hover:bg-ink-800 transition flex items-start gap-2 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  <UserPlus size={14} className="text-ink-300 mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-white">
                      Add another account
                    </span>
                    {atAccountCap && (
                      <span className="block text-[11px] text-ink-400 leading-snug mt-0.5">
                        Max {MAX_LINKED_EXTRAS + 1} accounts. Sign out to add
                        another.
                      </span>
                    )}
                  </span>
                </button>

                {/* Connect / change external wallet. The picker
                    writes to the shared `WALLET_STORAGE_KEY` so the
                    wallet row beneath the menu updates immediately. */}
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setWalletPickerOpen(true);
                  }}
                  className="w-full text-left px-3 py-2.5 hover:bg-ink-800 transition flex items-start gap-2"
                >
                  <Wallet size={14} className="text-ink-300 mt-0.5 shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-white">
                      {connectedWallet ? "Change wallet" : "Connect wallet"}
                    </span>
                    <span className="block text-[11px] text-ink-400 leading-snug mt-0.5">
                      {connectedWallet
                        ? `${connectedWallet.chain === "solana" ? "Phantom" : "MetaMask"} · ${shortenWalletAddress(connectedWallet.address)}`
                        : "Phantom or MetaMask"}
                    </span>
                  </span>
                </button>

                {/* Disconnect entry — only shown when an external
                    wallet is currently connected. Clears the stored
                    connection so the wallet row falls back to the
                    embedded address. */}
                {connectedWallet && (
                  <button
                    type="button"
                    onClick={() => {
                      saveStoredWallet(null);
                      setConnectedWallet(null);
                      setMenuOpen(false);
                    }}
                    className="w-full text-left px-3 py-2.5 hover:bg-ink-800 transition flex items-center gap-2"
                  >
                    <LogOut size={14} className="text-ink-300" />
                    <span className="text-sm font-bold text-white">
                      Disconnect wallet
                    </span>
                  </button>
                )}

                <div className="my-1 border-t border-ink-700/60" />

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    signOut();
                  }}
                  disabled={signingOut}
                  className="w-full text-left px-3 py-2.5 hover:bg-red-500/10 transition flex items-center gap-2 disabled:opacity-60"
                >
                  {signingOut ? (
                    <Loader2 size={14} className="animate-spin text-red-300" />
                  ) : (
                    <LogOut size={14} className="text-red-300" />
                  )}
                  <span className="text-sm font-bold text-red-300">
                    {signingOut ? "Signing out…" : "Sign out"}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Linked-account avatars — tap to switch. */}
          {linkedAccounts.length > 0 && (
            <div className="flex items-center pl-1">
              {linkedAccounts.map((a, i) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => switchTo(a.id)}
                  title={`Switch to @${a.user.username}`}
                  aria-label={`Switch to @${a.user.username}`}
                  className={
                    "shrink-0 h-9 w-9 rounded-full overflow-hidden ring-2 ring-black hover:ring-white transition relative " +
                    (i === 0 ? "" : "-ml-2.5")
                  }
                  style={{ zIndex: linkedAccounts.length - i }}
                >
                  <Avatar
                    src={a.user.avatarUrl}
                    alt={a.user.username}
                    size={36}
                  />
                </button>
              ))}
            </div>
          )}

          {/* PTS pill — right-aligned, exactly where it was.
              Visual treatment is unchanged from the previous
              <Link href="/parlor"> version (same border, same
              glow, same diamond glyph). The behavior change: tapping
              now opens the Points Parlor modal in place instead of
              navigating to /parlor as a full route. The /parlor
              route still works for deep-linking; this is just the
              ambient quick-access surface. */}
          <button
            type="button"
            onClick={() => setParlorOpen(true)}
            aria-label={`${points.toLocaleString()} PTS — open Points Parlor`}
            title={`${points.toLocaleString()} PTS`}
            className="ml-auto shrink-0 inline-flex items-center gap-1 px-2.5 h-8 rounded-full border border-green-400/60 bg-green-400/5 text-green-300 hover:bg-green-400/10 transition tabular-nums"
            style={{
              textShadow: "0 0 4px rgba(74, 222, 128, 0.45)",
            }}
          >
            <DiamondGlyph size={13} className="text-green-300 shrink-0" />
            <span className="text-[12px] font-extrabold">
              {formatPoints(points)} PTS
            </span>
          </button>
        </div>

        {/* ── Row 3: Green Σ + truncated wallet address ──────────── */}
        <div className="flex items-center gap-2 min-w-0">
          {/* Green-tinted Σ tile — branded mark + Home link. */}
          <Link
            href="/feed"
            aria-label="Sigma — Home"
            className="shrink-0 h-9 w-9 rounded-2xl border border-green-400/40 bg-green-400/5 hover:bg-green-400/10 inline-flex items-center justify-center text-green-300 transition"
            style={{
              boxShadow: "0 0 6px rgba(74, 222, 128, 0.25)",
            }}
          >
            <SigmaMark size={20} />
          </Link>

          {/* Wallet address. Falls back to a subtle hint if the
              user has neither an embedded wallet nor a connected
              external one (rare — Privy provisions on signup). */}
          {displayedAddress ? (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(displayedAddress).catch(() => {});
              }}
              title={`Copy ${displayedAddress}`}
              aria-label={`Wallet address ${displayedAddress} — tap to copy`}
              className="min-w-0 inline-flex items-center gap-1.5 text-left text-[12px] font-mono tabular-nums text-ink-100 hover:text-white transition"
            >
              {displayedChain === "solana" ? (
                <PhantomLogo size={14} />
              ) : displayedChain === "ethereum" ? (
                <MetaMaskLogo size={14} />
              ) : null}
              <span className="truncate">
                {shortenWalletAddress(displayedAddress)}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setWalletPickerOpen(true)}
              className="text-[12px] font-semibold text-ink-400 hover:text-white transition"
            >
              No wallet · Connect
            </button>
          )}
        </div>
      </div>

      {addOpen && (
        <AddAccountModal
          onClose={() => setAddOpen(false)}
          onAdded={() => {
            setAddOpen(false);
            // Refresh so the server-rendered linkedAccounts list picks
            // up the new avatar without a full reload.
            router.refresh();
          }}
        />
      )}

      {walletPickerOpen && (
        <FooterWalletPickerModal
          activeChain={connectedWallet?.chain ?? null}
          onClose={() => setWalletPickerOpen(false)}
          onConnected={(conn) => {
            saveStoredWallet(conn);
            setConnectedWallet(conn);
            setWalletPickerOpen(false);
          }}
        />
      )}

      {/* Points Parlor modal — opened by the green PTS pill above.
          Replaces the previous /parlor navigation. The pill button
          flips parlorOpen; the modal portals itself to <body> so it
          sits above every other surface (live room modal, etc.). */}
      <ParlorModal
        open={parlorOpen}
        onClose={() => setParlorOpen(false)}
        points={points}
        username={viewerUsername}
        displayName={viewerDisplayName}
        avatarUrl={viewerAvatarUrl}
      />
    </>
  );
}

/* ─── Wallet picker modal (footer-scoped) ──────────────────────────
 * Self-contained Phantom + MetaMask picker. Same UX as the picker
 * inside `<ConnectWalletButton>`, but driven by a controlled
 * `onConnected` callback so the footer can persist the result and
 * close itself. Both surfaces write to the same
 * `WALLET_STORAGE_KEY` so connections sync across the app.
 * ───────────────────────────────────────────────────────────────── */

function FooterWalletPickerModal({
  activeChain,
  onClose,
  onConnected,
}: {
  /** When non-null, that chain's option is highlighted as
   *  "currently connected" so the picker reads as a "change wallet"
   *  affordance instead of a fresh connect. */
  activeChain: WalletChain | null;
  onClose: () => void;
  onConnected: (conn: WalletConnection) => void;
}) {
  const [busy, setBusy] = useState<WalletChain | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Lock body scroll while open + Esc to close.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  async function pick(chain: WalletChain) {
    setError(null);
    setBusy(chain);
    try {
      const conn =
        chain === "solana"
          ? await connectPhantomWallet()
          : await connectMetaMaskWallet();
      onConnected(conn);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="w-full max-w-sm rounded-3xl border border-ink-500 bg-black overflow-hidden">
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
          <FooterWalletOption
            name="Phantom"
            subtitle="Solana"
            logo={<PhantomLogo size={28} />}
            busy={busy === "solana"}
            disabled={busy !== null}
            active={activeChain === "solana"}
            onClick={() => pick("solana")}
          />
          <FooterWalletOption
            name="MetaMask"
            subtitle="Ethereum"
            logo={<MetaMaskLogo size={28} />}
            busy={busy === "ethereum"}
            disabled={busy !== null}
            active={activeChain === "ethereum"}
            onClick={() => pick("ethereum")}
          />
        </div>

        {error && (
          <div className="mx-4 mb-3 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
            {error}
          </div>
        )}

        <div className="mx-4 mb-4 mt-1 px-3 py-2.5 rounded-xl bg-ink-900 border border-ink-700 text-[11px] text-ink-300 leading-relaxed">
          <span className="font-bold text-white">Disclaimer.</span>{" "}
          Cryptocurrency is volatile. Always use caution and only invest what
          you can afford to lose.
        </div>
      </div>
    </div>
  );
}

function FooterWalletOption({
  name,
  subtitle,
  logo,
  busy,
  disabled,
  active,
  onClick,
}: {
  name: string;
  subtitle: string;
  logo: React.ReactNode;
  busy: boolean;
  disabled: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "w-full flex items-center gap-3 px-3 py-3 rounded-2xl border transition text-left disabled:opacity-50 disabled:cursor-not-allowed " +
        (active
          ? "border-green-400/60 bg-green-400/5"
          : "border-ink-700 hover:border-white hover:bg-ink-900/60")
      }
    >
      <div className="shrink-0">{logo}</div>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-sm">{name}</div>
        <div className="text-[11px] text-ink-400">
          {active ? `${subtitle} · Connected` : subtitle}
        </div>
      </div>
      {busy ? (
        <Loader2 size={16} className="animate-spin text-ink-400" />
      ) : (
        <span className="text-[11px] text-ink-400 uppercase font-bold tracking-wider">
          {active ? "Switch" : "Connect"}
        </span>
      )}
    </button>
  );
}

/* ─── Add-another-account modal ──────────────────────────────────── */

function AddAccountModal({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/linked-accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.error === "INVALID_CREDENTIALS") {
          throw new Error("Email or password is wrong.");
        }
        if (data.error === "CANNOT_LINK_SELF") {
          throw new Error("That's already the active account.");
        }
        throw new Error(data.error ?? `Add failed (${res.status})`);
      }
      onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-ink-600 bg-black shadow-2xl"
      >
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <h3 className="text-base font-bold">Add another account</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-full hover:bg-ink-700 inline-flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-5 pb-4 space-y-3">
          <p className="text-[12px] text-ink-400 leading-relaxed">
            Sign in with a second account's email + password. We'll link
            it so you can switch back and forth without signing in again.
          </p>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            autoComplete="email"
            required
            className="w-full h-11 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white placeholder:text-ink-500 outline-none focus:border-white"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoComplete="current-password"
            required
            className="w-full h-11 rounded-xl bg-ink-900 border border-ink-600 px-3 text-sm text-white placeholder:text-ink-500 outline-none focus:border-white"
          />
          {error && <div className="text-xs text-red-400">{error}</div>}
          <button
            type="submit"
            disabled={busy || !email.trim() || !password}
            className="w-full h-11 rounded-xl bg-white text-black text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-ink-200 transition disabled:opacity-50"
          >
            {busy ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Linking…
              </>
            ) : (
              "Link account"
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
