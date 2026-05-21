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
import { cn } from "@/lib/utils";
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

  // Resolve which address to render in the wallet row.
  //
  // Privy provisions an embedded Solana wallet on signup, so once
  // a user is past auth the default state is ALWAYS "connected."
  // Resolution order:
  //   1. External wallet the user explicitly connected (Phantom /
  //      MetaMask) → its address + chain logo (full chain info).
  //   2. Privy embedded wallet → its address, no chain logo (the
  //      embedded wallet is implicit so we don't need to label it).
  //   3. Design fallback when neither is plumbed in yet — a
  //      placeholder Solana-shape address so the tile still
  //      defaults to the connected (green) appearance. Production
  //      users always hit case (1) or (2); this avoids a
  //      "blue/Connect" cold-start state when the prop hasn't been
  //      threaded down by an upstream layout.
  const FALLBACK_EMBEDDED_PLACEHOLDER = "8jHJ4hVz9...Ty3fR";
  const displayedAddress =
    connectedWallet?.address ??
    embeddedWalletAddress ??
    FALLBACK_EMBEDDED_PLACEHOLDER;
  // Chain logo renders only for EXTERNAL connections so users can
  // see Phantom / MetaMask explicitly. Embedded / placeholder both
  // show just the address (no chain badge).
  const displayedChain: WalletChain | null = connectedWallet
    ? connectedWallet.chain
    : null;

  return (
    <>
      <div className="space-y-2">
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

        {/* ── Linked accounts (when any) — own row above wallet ─── */}
        {linkedAccounts.length > 0 && (
          <div className="flex items-center">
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

        {/* ── Wallet section + PTS pill on a shared eye line ─────
            The Sigma tile + Sigma Wallet label + PTS pill all
            sit on one horizontal row so the points bubble lines
            up with the wallet (it used to be in its own row
            above). The ⋯ menu sits in a circle directly beneath
            the Sigma tile so the left column reads as one
            cohesive control stack. A thin top border separates
            this block from the rows above. */}
        <div className="flex items-start gap-3 pt-2 border-t border-ink-700/60">
          <div className="flex flex-col items-center gap-1.5 shrink-0">
            {/* Sigma tile — square with rounded corners. Sigma
                logo painted in blue (default) or green (when any
                wallet is connected). Tile background uses the
                matching tinted accent so the tile reads as a
                cohesive colored chip rather than a bare icon. */}
            <Link
              href="/feed"
              aria-label="Sigma Wallet — Connected"
              className={cn(
                // Tile sized to match the PTS pill's exact height
                // (h-8 = 32px) so the Sigma symbol and the points
                // pill read as a cohesive pair on the same row.
                // Width matches height (square tile) so the symbol
                // stays proportional. Default state is GREEN
                // (connected) since Privy provisions on signup —
                // see displayedAddress fallback above.
                "h-8 w-8 rounded-lg inline-flex items-center justify-center border p-0 transition-all duration-150 ease-out active:scale-95",
                "bg-green-500/20 border-green-400 hover:bg-green-500/30 hover:border-green-300"
              )}
              style={{
                boxShadow: "0 0 12px rgba(74, 222, 128, 0.35)",
              }}
            >
              {/* Clean Σ glyph only — no internal rounded-square
                  frame. The tile itself supplies the tinted
                  background + the single outer border; the
                  SigmaMark's default white stroke used to paint
                  a SECOND ring on top of that, which the user
                  flagged as a wrong-looking "outer border on the
                  logo." Setting stroke + fill to transparent
                  drops the inner rect entirely so what remains
                  is just the Σ mark in blue/green, centered. */}
              {/* Σ scaled to fit snug inside the 32px tile. The
                  SigmaMark renders the glyph at 80% of `size`,
                  so passing 26 produces a ~21px visible Σ —
                  proportional to the previous 30-in-36 ratio. */}
              <SigmaMark
                size={26}
                fill="transparent"
                stroke="transparent"
                glyphFill="#4ade80"
              />
            </Link>

            {/* ⋯ menu — circle (not pill), directly below the
                Sigma tile. Same vertical column as the tile;
                items-center on the parent flex keeps it centered
                horizontally under the Sigma tile. */}
            <div ref={menuRootRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Account menu"
                aria-expanded={menuOpen}
                className={cn(
                  // Sized down 32 → 28 to stay proportional to
                  // the 36px Sigma tile above it (≈ 78% of tile
                  // width). Visually balanced as a paired stack.
                  "h-7 w-7 rounded-full border inline-flex items-center justify-center transition-all duration-150 ease-out active:scale-95",
                  menuOpen
                    ? "border-white text-white bg-ink-800"
                    : "border-ink-600 text-ink-200 hover:border-white hover:text-white hover:bg-white/[0.06]"
                )}
              >
                <MoreHorizontal size={13} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  // bottom-full positions the dropdown ABOVE this
                  // button (button sits near the bottom of the
                  // viewport, so opening up keeps the menu in
                  // frame).
                  className="absolute z-50 bottom-full left-0 mb-1.5 w-60 rounded-2xl border border-ink-600 bg-black shadow-2xl py-1.5"
                >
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
          </div>

          {/* Sigma Wallet label + PTS pill — both vertically
              aligned to the Sigma tile's eye line (h-14 +
              items-center on this flex row). The PTS pill moved
              into this row from the standalone block above so
              the points bubble shares the wallet section's eye
              line, which the user called out. */}
          <div className="min-w-0 flex-1 flex items-center justify-between gap-2 h-8">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(displayedAddress)
                  .catch(() => {});
              }}
              title={`Copy ${displayedAddress}`}
              aria-label={`Wallet connected (${displayedAddress}) — tap to copy`}
              className="min-w-0 text-left group"
            >
              <span className="block text-[12px] font-extrabold text-white leading-tight">
                Sigma Wallet
              </span>
              {/* Second line: abbreviated wallet address. Replaces
                  the old "Connect / Connected" status copy since
                  Privy provisions an embedded wallet on signup —
                  the default state is always connected. When the
                  user attaches an EXTERNAL wallet via the ⋯ menu,
                  the chain logo (Phantom/MetaMask) renders next to
                  the address so users can tell which wallet is
                  active. */}
              <span className="block inline-flex items-center gap-1.5 mt-0.5">
                {displayedChain === "solana" ? (
                  <PhantomLogo size={11} />
                ) : displayedChain === "ethereum" ? (
                  <MetaMaskLogo size={11} />
                ) : null}
                <span className="text-[11px] font-mono tabular-nums text-green-300 leading-none">
                  {shortenWalletAddress(displayedAddress)}
                </span>
              </span>
            </button>

            {/* PTS pill — opens the Points Parlor modal in place. */}
            <button
              type="button"
              onClick={() => setParlorOpen(true)}
              aria-label={`${points.toLocaleString()} PTS — open Points Parlor`}
              title={`${points.toLocaleString()} PTS`}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 h-8 rounded-full border border-green-400/60 bg-green-400/5 text-green-300 hover:bg-green-400/10 hover:border-green-300 transition-all duration-150 ease-out active:scale-95 tabular-nums"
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
