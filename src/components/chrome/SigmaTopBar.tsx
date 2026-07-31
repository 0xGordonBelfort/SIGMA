"use client";

// SigmaTopBar — THE platform-standard top header, extracted for app-wide
// reuse: back square · search (⌘K) · watchlist · ⚡ Quick Buy dropdown ·
// wallet/holdings dropdown · Live Spaces (pulsing listener badge) · Go Live.
// Pixel-matched to the TradeViewV2 TopBar source and iterated on the
// /diamonds-preview design rounds. Pair it with <TwoToneTheme /> so the
// page chrome shares the same green-charcoal palette.
//
// Usage on any page (inside the AppShell content column):
//   <div className="-mx-4 lg:-mt-4">   ← flush against main's px-4/lg:pt-4
//     <SigmaTopBar />
//   </div>
// Pass `search`/`onSearchChange` to wire the field; omit them and the bar
// keeps its own local state.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { formatCount } from "@/lib/streams/format";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { WithdrawModal } from "@/components/wallet/WithdrawModal";
import {
  Search,
  ChevronLeft,
  Crosshair,
  Mic,
  Radio,
  ChevronDown,
  Copy,
  Eye,
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock3,
  Star,
  Wallet,
  Zap,
} from "lucide-react";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { SigmaBadge } from "@/components/ui/SigmaBadge";
import {
  useQuickBuy,
  writeQuickBuy,
  QUICK_BUY_PRESETS,
  QUICK_BUY_DEFAULTS,
} from "@/lib/quickbuy";

/* ── Round-20 Trade Settings building blocks (kit divergence) — the ⚡
   panel grows into a full pump.fun-parity Trade Settings surface in OUR
   #151815 idiom: section headers, desc'd number rows with unit suffixes,
   the house switch, slippage slider, Reset/Done footer. ── */

function SettingsSectionHeader({ label }: { label: string }) {
  return (
    <div className="mt-3.5 mb-1.5 px-1 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">
      {label}
    </div>
  );
}

function SettingsSwitch({
  checked,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? "bg-green-500" : "bg-[#2a2e2a]"}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${checked ? "left-[18px]" : "left-0.5"}`}
      />
    </button>
  );
}

function SettingsToggleRow({
  label,
  desc,
  checked,
  onChange,
  icon,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-1 py-1.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-[13px] font-bold text-white">
          {icon}
          {label}
        </div>
        <p className="mt-0.5 text-[10.5px] leading-snug text-[#8b938b]">{desc}</p>
      </div>
      <div className="pt-0.5">
        <SettingsSwitch checked={checked} onChange={onChange} ariaLabel={label} />
      </div>
    </div>
  );
}

/** Number row — label + one-line desc, unit-suffixed input on the right.
 *  Uncontrolled (defaultValue) so partial typing never fights the store;
 *  valid parses write immediately (probe-friendly). `resetNonce` remounts
 *  the input after Reset to defaults. */
function SettingsNumberRow({
  label,
  desc,
  value,
  suffix,
  step,
  onCommit,
  resetNonce,
  testId,
}: {
  label: string;
  desc: string;
  value: number;
  suffix: string;
  step: number;
  onCommit: (v: number) => void;
  resetNonce: number;
  testId?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-1 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-bold text-white">{label}</div>
        <p className="mt-0.5 text-[10.5px] leading-snug text-[#8b938b]">{desc}</p>
      </div>
      <label className="mt-0.5 flex h-8 w-[104px] shrink-0 items-center gap-1 rounded-lg border border-[#232723] bg-[#161916] px-2">
        <input
          key={resetNonce}
          type="number"
          inputMode="decimal"
          step={step}
          min={0}
          defaultValue={value}
          data-testid={testId}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onCommit(n);
          }}
          className="min-w-0 flex-1 bg-transparent text-right font-mono text-[12px] font-bold tabular-nums text-white focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-[#8b938b]">
          {suffix}
        </span>
      </label>
    </div>
  );
}

/* ── Watchlist dropdown (round 17) — DIVERGENCE from the canonical kit @
   e4d3cfc. When the host passes `watchlist`, the ⭐ button stops being a
   plain onWatchlist trigger and opens a compact panel UNDER the star —
   the same dropdown idiom as the wallet / Quick Buy panels (#151815
   rounded-xl, fixed-inset click-away, big soft shadow) — listing the
   user's starred tokens (art + $ticker + MC + 24h%). Row click opens the
   token (host decides the destination — the Terminal routes to its
   ?v2= trade view); the per-row gold star removes. The host resolves
   mints to display data (the bar stays presentational). ── */
export interface TopBarWatchlistToken {
  mint: string;
  ticker: string;
  name: string;
  imageUrl: string | null;
  emoji: string;
  marketCapUsd: number;
  change24h: number;
}

export interface TopBarWatchlist {
  tokens: TopBarWatchlistToken[];
  /** Row click — open this token (the Terminal pushes its ?v2= view). */
  onOpenToken: (mint: string) => void;
  /** Per-row gold star — remove from the watchlist store. */
  onRemove: (mint: string) => void;
}

function fmtCompactUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function WatchlistDropdown({ watchlist }: { watchlist: TopBarWatchlist }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label="Watchlist"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
          open
            ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
            : "border-[#232723] bg-[#161916] text-[#8b938b] hover:text-white"
        }`}
      >
        <Star size={16} />
      </button>

      {open && (
        <>
          <button type="button" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[290px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-2 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            <div className="flex items-center gap-1.5 px-1.5 pb-1.5 pt-1 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">
              <Star size={11} className="text-yellow-300" />
              Watchlist
            </div>
            {watchlist.tokens.length === 0 ? (
              <div className="px-1.5 pb-2.5 pt-1 text-[12px] font-semibold text-[#8b938b]">
                Nothing starred yet
              </div>
            ) : (
              <div className="max-h-[320px] space-y-0.5 overflow-y-auto">
                {watchlist.tokens.map((t) => {
                  const up = t.change24h >= 0;
                  return (
                    // div[role=button] host with a REAL <button> star inside —
                    // never nest button-in-button (hydration warning).
                    <div
                      key={t.mint}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setOpen(false);
                        watchlist.onOpenToken(t.mint);
                      }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setOpen(false);
                          watchlist.onOpenToken(t.mint);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400/60"
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-md bg-[#161916] ring-1 ring-inset ring-white/10">
                        {t.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={t.imageUrl} alt="" aria-hidden className="h-full w-full object-cover" />
                        ) : (
                          <span aria-hidden className="text-[15px] leading-none">{t.emoji}</span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-extrabold leading-tight text-white">
                          ${t.ticker}
                        </span>
                        <span className="block truncate text-[10.5px] leading-tight text-[#8b938b]">
                          MC {fmtCompactUsd(t.marketCapUsd)}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 text-[11.5px] font-bold tabular-nums ${up ? "text-green-400" : "text-rose-400"}`}
                      >
                        {up ? "+" : ""}
                        {t.change24h.toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          watchlist.onRemove(t.mint);
                        }}
                        aria-label={`Remove $${t.ticker} from watchlist`}
                        title="Remove from watchlist"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-yellow-300 transition hover:bg-white/10 hover:text-yellow-200"
                      >
                        <Star size={13} fill="currentColor" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ── wallet / holdings dropdown — the pump.fun-style balance panel in the
   header palette, per the review screenshot: $ balance pill → YOUR BALANCE
   panel (USD, SOL available, ◆ Green Diamonds, address chip w/ copy) +
   Deposit / Withdraw / History tiles (preview stubs). ── */
/** The slice of GET /api/me the wallet panel renders. */
interface WalletMe {
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  greenDiamonds: number;
  followersCount: number | null;
  followingCount: number | null;
}

interface MeResponse {
  user?: {
    username?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    greenDiamonds?: number;
  };
  followersCount?: number;
  followingCount?: number;
}

/** Identity card at the head of the wallet panel — the account hover bubble's
 *  grammar (Tv2ProfileHoverCard / ProfileCardHeader), reproduced rather than
 *  imported because that component lives inside the 3k-line TradeViewV2 module
 *  and takes a Tv2Profile built from token-page state. Same measurements:
 *  74px banner under a bottom-up scrim, a 64px SQUARE-ROUNDED avatar pulled
 *  9 units up over it with a 2px page-coloured ring, then name / @handle /
 *  Following · Followers. Full-bleed via -mx-4 -mt-4 because the panel itself
 *  carries p-4. */
function WalletIdentityHeader({ me }: { me: WalletMe }) {
  const handle = me.username;
  const name = me.displayName || handle || "Your account";
  return (
    <div className="-mx-4 -mt-4 mb-3">
      <div className="relative h-[74px] w-full overflow-hidden bg-[#1e221e]">
        {me.bannerUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- banners are
          // user-uploaded to arbitrary S3 hosts; next/image would need every
          // one whitelisted in next.config remotePatterns.
          <img
            src={me.bannerUrl}
            alt=""
            className="h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#151815] via-[#151815]/25 to-transparent" />
      </div>
      <div className="relative px-4">
        {/* z-10: the banner above is position:relative and would otherwise
            paint over a static sibling, hiding the avatar. */}
        <span className="relative z-10 -mt-9 block h-16 w-16 overflow-hidden rounded-xl ring-2 ring-[#151815]">
          <Avatar
            src={me.avatarUrl}
            alt={name}
            size={64}
            className="!rounded-xl h-16 w-16"
          />
        </span>
        <div className="mt-2 truncate text-[15px] font-bold text-white">
          {name}
        </div>
        {handle && (
          <Link
            href={`/profile/${handle}`}
            className="text-[13px] font-semibold text-[#4d9fff] transition hover:underline"
          >
            @{handle}
          </Link>
        )}
        <div className="mt-2 flex items-center gap-4 text-[12.5px]">
          <span>
            <span className="font-bold tabular-nums text-white">
              {me.followingCount != null ? formatCount(me.followingCount) : "—"}
            </span>{" "}
            <span className="text-[#8b938b]">Following</span>
          </span>
          <span>
            <span className="font-bold tabular-nums text-white">
              {me.followersCount != null ? formatCount(me.followersCount) : "—"}
            </span>{" "}
            <span className="text-[#8b938b]">Followers</span>
          </span>
        </div>
      </div>
    </div>
  );
}

function WalletDropdown() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  // REAL balances — the kit used to hardcode $3,687 / 24.50 SOL / a fake
  // address for every user. Null-safe outside the app providers (previews):
  // the hook reports ready:false and the pill shows an em dash.
  const wallet = useSigmaWallet();
  const { price: solUsd } = useSolUsd();
  // Identity + Green Diamonds — ONE lazy /api/me read on first open
  // (401 → both stay null and neither renders). The same request now also
  // carries the viewer's banner / avatar / handle and follow counts, so the
  // identity card at the top of this panel costs no extra round trip.
  const [me, setMe] = useState<WalletMe | null>(null);
  const greenDiamonds = me?.greenDiamonds ?? null;
  useEffect(() => {
    if (!open || me !== null) return;
    let cancelled = false;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MeResponse | null) => {
        if (!cancelled && data?.user) {
          setMe({
            username: data.user.username ?? null,
            displayName: data.user.displayName ?? null,
            avatarUrl: data.user.avatarUrl ?? null,
            bannerUrl: data.user.bannerUrl ?? null,
            greenDiamonds: data.user.greenDiamonds ?? 0,
            followersCount: data.followersCount ?? null,
            followingCount: data.followingCount ?? null,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, me]);
  const usdTotal =
    wallet.solBalance != null && solUsd != null
      ? wallet.solBalance * solUsd + (wallet.usdcBalance ?? 0)
      : null;
  const usdLabel =
    usdTotal == null
      ? "—"
      : `$${usdTotal.toLocaleString(undefined, {
          minimumFractionDigits: usdTotal >= 1000 ? 0 : 2,
          maximumFractionDigits: usdTotal >= 1000 ? 0 : 2,
        })}`;
  const usdFull =
    usdTotal == null
      ? "—"
      : `$${usdTotal.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`;
  const solLabel =
    wallet.solBalance == null
      ? "—"
      : wallet.solBalance.toLocaleString(undefined, {
          maximumFractionDigits: 4,
        });
  const shortAddr = wallet.address
    ? `${wallet.address.slice(0, 4)}...${wallet.address.slice(-5)}`
    : null;
  const TILE =
    "flex flex-col items-start gap-1.5 rounded-xl border border-[#232723] bg-[#161916] px-3.5 py-3 text-left transition hover:border-white/20";
  async function copyAddr() {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Wallet balance and holdings"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3.5 text-[14px] font-bold text-white transition active:scale-[0.98] ${
          open ? "border-[#4ade80]/40 bg-[#4ade80]/10" : "border-[#232723] bg-[#161916] hover:border-white/20"
        }`}
      >
        {/* Wallet icon (round-14 user ask; the canonical kit @ e4d3cfc used
            a green status dot — divergence). */}
        <Wallet size={15} aria-hidden className="shrink-0 text-green-300" />
        {usdLabel}
        <ChevronDown size={14} className={`text-[#8b938b] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <>
          <button type="button" aria-hidden tabIndex={-1} onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] overflow-hidden rounded-xl border border-[#232723] bg-[#151815] p-4 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
            {/* Identity first — whose wallet this is, before what is in it.
                Absent (signed out / 401) the panel renders exactly as before. */}
            {me && <WalletIdentityHeader me={me} />}
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]">Your balance</span>
              <Eye size={13} className="text-[#8b938b]" />
            </div>
            <div className="mt-1 text-[30px] font-extrabold leading-none tracking-tight text-white">{usdFull}</div>
            <div className="mt-1.5 text-[12px] font-semibold text-[#8b938b]">{solLabel} SOL Available</div>
            {greenDiamonds !== null && (
              <div className="mt-1 flex items-center gap-1.5 text-[12px] font-semibold text-green-300">
                <DiamondGlyph size={13} className="shrink-0" />
                {greenDiamonds.toLocaleString()} Green Diamonds
              </div>
            )}

            {shortAddr && (
              <button
                type="button"
                onClick={copyAddr}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-1.5 font-mono text-[11px] font-bold text-[#8b938b] transition hover:text-white"
              >
                {shortAddr}
                <Copy size={11} />
                {copied ? <span className="text-green-300">copied</span> : null}
              </button>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void wallet.fundWallet();
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowDownToLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Deposit</span>
                <span className="text-[11px] text-[#8b938b]">Crypto transfer</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setWithdrawOpen(true);
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><ArrowUpFromLine size={15} /></span>
                <span className="text-[13px] font-bold text-white">Withdraw</span>
                <span className="text-[11px] text-[#8b938b]">Send to wallet</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  router.push("/portfolio");
                }}
                className={TILE}
              >
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-green-500/15 text-green-300"><Clock3 size={15} /></span>
                <span className="text-[13px] font-bold text-white">History</span>
                <span className="text-[11px] text-[#8b938b]">All activity</span>
              </button>
            </div>
          </div>
        </>
      )}
      {withdrawOpen && <WithdrawModal onClose={() => setWithdrawOpen(false)} />}
    </div>
  );
}

/* ── the platform-standard top bar — pixel-matched to TradeViewV2's TopBar
   (back · search w/ ⌘K chips · watchlist clipboard · Live Spaces cluster).
   Same classes/palette as the source; the search input is live here and
   filters every landing section. Live Spaces + watchlist are static preview
   stand-ins (the real cluster mounts LiveSpacesDrawer). ── */
export function SigmaTopBar({
  search,
  onSearchChange,
  onSearchSubmit,
  searchInputRef,
  onBack,
  onWatchlist,
  watchlist,
  onLiveSpaces,
  liveSpacesCount = 69,
  liveSpacesButtonRef,
  onGoLive,
  onBoost,
  trendingSlot,
}: {
  search?: string;
  onSearchChange?: (v: string) => void;
  /* ── OPTIONAL wiring props — DIVERGENCE from the canonical kit @
     e4d3cfc (feat/diamonds-landing). All default-preserving: leave them
     unset and the bar renders pixel-identical to the shipped kit (back /
     watchlist / Live Spaces / Go Live presentational, badge shows the
     mock 69). Candidates for upstreaming. ── */
  /** Ref to the search <input> so hosts can focus it (⌘K). */
  searchInputRef?: React.Ref<HTMLInputElement>;
  /** Round 24 (shell rollout): Enter in the search field submits the
   *  current value — the shell's base wiring routes to /search?q=. Live
   *  filter pages (the Terminal) simply omit it. */
  onSearchSubmit?: (value: string) => void;
  /** Back square click (e.g. history.back()). */
  onBack?: () => void;
  /** Watchlist square click (e.g. open the bottom-bar Watchlist drawer).
   *  Ignored when `watchlist` is provided (the star opens its own panel). */
  onWatchlist?: () => void;
  /** Round-17 divergence: starred-tokens data + callbacks. When set, the
   *  ⭐ becomes a dropdown trigger (compact panel under the star) instead
   *  of calling onWatchlist. Omitted = kit-identical star button. */
  watchlist?: TopBarWatchlist;
  /** Live Spaces button click (e.g. toggle the real LiveSpacesDrawer). */
  onLiveSpaces?: () => void;
  /** Real listener count for the pulsing badge (default: the mock 69). */
  liveSpacesCount?: number;
  /** Anchor ref so a real LiveSpacesDrawer can position off the button. */
  liveSpacesButtonRef?: React.Ref<HTMLButtonElement>;
  /** Go Live button click (e.g. route to /streams/new prefilled). */
  onGoLive?: () => void;
  /** Gold Σ DEX-Boost button, LEFT of the ⚡ Quick Buy trigger (round-15
   *  user ask — moved up from the Terminal's row 2). Omitted = no button
   *  (kit-identical render). */
  onBoost?: () => void;
  /** Slot rendered directly RIGHT of the watchlist star (round-15 user
   *  ask — hosts the Terminal's Trending category dropdown). */
  trendingSlot?: React.ReactNode;
} = {}) {
  // Uncontrolled fallback so the bar drops onto any page without wiring.
  const [ownSearch, setOwnSearch] = useState("");
  const value = search ?? ownSearch;
  const onChange = onSearchChange ?? setOwnSearch;
  // Quick Buy — the platform-wide one-click purchase preference. The dropdown
  // toggles it and picks the preset spend; every Buy button on the page reads
  // the same store and swaps to the ⚡ face when armed.
  const quickBuy = useQuickBuy();
  const [qbOpen, setQbOpen] = useState(false);
  // Round 20: remounts the uncontrolled settings inputs after Reset.
  const [resetNonce, setResetNonce] = useState(0);
  return (
    <div className="flex h-[60px] items-center gap-3 bg-[#0e100e] px-4">
      <button
        type="button"
        aria-label="Back"
        onClick={onBack}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
      >
        <ChevronLeft size={18} />
      </button>

      {/* Search — live filter for the whole landing. max-w 385 (round 15:
          ~10% shorter than the kit's 430 so the fuller header — trending
          dropdown + Σ — fits cleanly; divergence from e4d3cfc). */}
      <label className="flex h-10 w-full max-w-[385px] items-center gap-2.5 rounded-lg border border-[#232723] bg-[#161916] px-3">
        <Search size={15} className="shrink-0 text-[#8b938b]" />
        <input
          ref={searchInputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSearchSubmit) {
              e.preventDefault();
              onSearchSubmit(value);
            }
          }}
          placeholder="Search for coins and users..."
          className="min-w-0 flex-1 truncate bg-transparent text-[13.5px] text-white placeholder:text-[#8b938b] focus:outline-none"
        />
        <span className="flex shrink-0 items-center gap-1">
          <kbd className="rounded border border-[#2a2e2a] px-1 text-[11px] text-[#8b938b]">⌘</kbd>
          <kbd className="rounded border border-[#2a2e2a] px-1.5 text-[11px] text-[#8b938b]">K</kbd>
        </span>
      </label>

      {/* Watchlist — Star icon (round-14 user ask; the canonical kit @
          e4d3cfc used ClipboardList — divergence). Round 17: with a
          `watchlist` prop the star opens its own compact dropdown panel
          (wallet/Quick-Buy idiom) instead of bridging to the bottom-bar
          drawer; without it, the kit-identical onWatchlist button. */}
      {watchlist ? (
        <WatchlistDropdown watchlist={watchlist} />
      ) : (
        <button
          type="button"
          aria-label="Watchlist"
          onClick={onWatchlist}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:text-white"
        >
          <Star size={16} />
        </button>
      )}

      {/* Trending category dropdown slot — directly right of the star
          (round-15 user ask; the Terminal hosts its TopRailCategoryDropdown
          here, moved up from row 2). Divergence from e4d3cfc. */}
      {trendingSlot && <div className="shrink-0">{trendingSlot}</div>}

      {/* Quick Buy + Wallet + Live Spaces cluster — right-aligned */}
      <div className="ml-auto flex h-10 shrink-0 items-stretch gap-2">
        {/* Gold Σ DEX Boost — LEFT of ⚡ (round-15 user ask; moved up from
            the Terminal's row 2, same PurchaseDexBoostsModal behavior via
            the host's onBoost). Divergence from e4d3cfc. */}
        {onBoost && (
          <button
            type="button"
            onClick={onBoost}
            aria-label="Purchase Dex Boosts"
            title="Purchase Dex Boosts"
            className="inline-flex h-full w-10 shrink-0 items-center justify-center rounded-lg transition-transform hover:scale-105 active:scale-95"
          >
            <SigmaBadge
              gold
              size={36}
              title="Purchase Dex Boosts"
              className="shadow-[0_0_16px_-1px_rgba(250,204,21,0.75)]"
            />
          </button>
        )}
        <div className="relative shrink-0">
          <button
            type="button"
            aria-expanded={qbOpen}
            aria-label="Quick Buy settings"
            onClick={() => setQbOpen((o) => !o)}
            title={quickBuy.on ? `Quick Buy is ON — ◎ ${quickBuy.amountSol} per buy` : "Quick Buy is OFF"}
            className={`inline-flex h-full w-10 items-center justify-center rounded-lg border transition active:scale-[0.98] ${
              quickBuy.on || qbOpen
                ? "border-[#4ade80]/40 bg-[#4ade80]/10 text-white"
                : "border-[#232723] bg-[#161916] text-[#8b938b] hover:border-white/20 hover:text-white"
            }`}
          >
            {/* Icon-only trigger (round-14 user ask; the canonical kit @
                e4d3cfc showed "Quick Buy" + the ◎ amount chip + a chevron —
                divergence). Armed coloring, tooltip and the dropdown are
                unchanged. */}
            <Zap size={16} className={quickBuy.on ? "fill-green-300 text-green-300" : ""} />
          </button>

          {qbOpen && (
            <>
              <button type="button" aria-hidden tabIndex={-1} onClick={() => setQbOpen(false)} className="fixed inset-0 z-40 cursor-default" />
              {/* Round 20 (kit divergence): the ⚡ dropdown is a FULL Trade
                  Settings panel — pump.fun's content structure (EXECUTION:
                  slippage/priority fee/MEV/tip · BEHAVIOR: auto-approve +
                  our Sniper Gas · Reset/Done footer) in our #151815 idiom,
                  keeping the Quick Buy master toggle + SOL presets on top.
                  Scrollable body so it always fits in-viewport at 1280. */}
              <div
                data-testid="trade-settings-panel"
                className="absolute right-0 top-[calc(100%+8px)] z-50 flex max-h-[min(76vh,660px)] w-[320px] flex-col overflow-hidden rounded-xl border border-[#232723] bg-[#151815] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
              >
                <div className="min-h-0 flex-1 overflow-y-auto p-3.5 pt-3">
                {/* on/off */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={quickBuy.on}
                  onClick={() => writeQuickBuy({ ...quickBuy, on: !quickBuy.on })}
                  className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left"
                >
                  <span className="flex items-center gap-2 text-[13px] font-bold text-white">
                    <Zap size={14} className={quickBuy.on ? "fill-green-300 text-green-300" : "text-[#8b938b]"} />
                    Quick Buy
                  </span>
                  <span
                    className={`relative h-5 w-9 rounded-full transition-colors ${quickBuy.on ? "bg-green-500" : "bg-[#2a2e2a]"}`}
                  >
                    <span
                      className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${quickBuy.on ? "left-[18px]" : "left-0.5"}`}
                    />
                  </span>
                </button>
                <p className="mt-1 px-1 text-[10.5px] leading-snug text-[#8b938b]">
                  One click buys instantly at your preset amount — every Buy button becomes ⚡.
                </p>
                {/* presets */}
                <div className="mt-3 grid grid-cols-5 gap-1.5">
                  {QUICK_BUY_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() =>
                        writeQuickBuy({ ...quickBuy, on: true, amountSol: amt })
                      }
                      aria-pressed={quickBuy.amountSol === amt}
                      className={`h-8 rounded-lg font-mono text-[11px] font-extrabold tabular-nums transition ${
                        quickBuy.amountSol === amt
                          ? "bg-green-500/20 text-green-300 shadow-[inset_0_0_0_1px_rgba(74,222,128,0.4)]"
                          : "bg-[#161916] text-[#8b938b] shadow-[inset_0_0_0_1px_#232723] hover:text-white"
                      }`}
                    >
                      {amt}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 px-1 text-right font-mono text-[9.5px] uppercase tracking-wider text-[#8b938b]">SOL per buy</p>

                {/* ── EXECUTION ────────────────────────────────────── */}
                <SettingsSectionHeader label="Execution" />
                <div className="px-1 pt-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-bold text-white">Max slippage</div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-[#8b938b]">
                        Largest price move you&apos;ll accept before the trade fails.
                      </p>
                    </div>
                    <label className="mt-0.5 flex h-8 w-[84px] shrink-0 items-center gap-1 rounded-lg border border-[#232723] bg-[#161916] px-2">
                      <input
                        key={resetNonce}
                        type="number"
                        inputMode="decimal"
                        step={1}
                        min={0}
                        max={100}
                        defaultValue={quickBuy.maxSlippagePct}
                        data-testid="setting-slippage"
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n) && n > 0 && n <= 100)
                            writeQuickBuy({ ...quickBuy, maxSlippagePct: n });
                        }}
                        className="min-w-0 flex-1 bg-transparent text-right font-mono text-[12px] font-bold tabular-nums text-white focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="shrink-0 font-mono text-[10px] font-bold text-[#8b938b]">%</span>
                    </label>
                  </div>
                  {/* slider — tracks + drives the same store value */}
                  <input
                    type="range"
                    min={1}
                    max={50}
                    step={1}
                    value={Math.min(50, Math.max(1, Math.round(quickBuy.maxSlippagePct)))}
                    aria-label="Max slippage slider"
                    data-testid="setting-slippage-slider"
                    onChange={(e) =>
                      writeQuickBuy({ ...quickBuy, maxSlippagePct: Number(e.target.value) })
                    }
                    className="mt-2 h-1 w-full cursor-pointer appearance-none rounded-full bg-[#2a2e2a] accent-green-400"
                  />
                </div>
                <SettingsNumberRow
                  label="Priority fee"
                  desc="Paid to validators to land your trade faster on-chain."
                  value={quickBuy.priorityFeeSol}
                  suffix="SOL"
                  step={0.001}
                  resetNonce={resetNonce}
                  testId="setting-priority-fee"
                  onCommit={(v) => writeQuickBuy({ ...quickBuy, priorityFeeSol: v })}
                />
                <SettingsToggleRow
                  label="MEV protection"
                  desc="Route buys through the Jito block engine as a bundle instead of the public mempool. Costs a 0.001 SOL tip per trade (Jito requires one). Needs NEXT_PUBLIC_JITO_RELAY_URL — without it this stays off and trades go out normally."
                  checked={quickBuy.mevProtection}
                  onChange={(v) => writeQuickBuy({ ...quickBuy, mevProtection: v })}
                />
                <SettingsNumberRow
                  label="Tip"
                  desc="Extra incentive paid to the relay to confirm sooner."
                  value={quickBuy.tipSol}
                  suffix="SOL"
                  step={0.001}
                  resetNonce={resetNonce}
                  testId="setting-tip"
                  onCommit={(v) => writeQuickBuy({ ...quickBuy, tipSol: v })}
                />

                {/* ── BEHAVIOR ─────────────────────────────────────── */}
                <SettingsSectionHeader label="Behavior" />
                <SettingsToggleRow
                  label="Auto-approve trades"
                  desc="Not active yet — the trade path still asks your wallet to confirm every buy and sell."
                  checked={quickBuy.autoApprove}
                  onChange={(v) => writeQuickBuy({ ...quickBuy, autoApprove: v })}
                />
                {/* Sniper Gas (round-14; crosshair only while ON — r15). */}
                <SettingsToggleRow
                  label="Sniper Gas"
                  desc="Not active yet — priority fee comes from ⚡ Trade Settings; this toggle does not raise it."
                  checked={quickBuy.sniperGas}
                  onChange={(v) => writeQuickBuy({ ...quickBuy, sniperGas: v })}
                  icon={
                    quickBuy.sniperGas ? (
                      <Crosshair size={14} className="text-amber-300" />
                    ) : undefined
                  }
                />
                </div>

                {/* Footer — Reset to defaults · Done */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#232723] px-3.5 py-2.5">
                  <button
                    type="button"
                    data-testid="settings-reset"
                    onClick={() => {
                      writeQuickBuy({ ...QUICK_BUY_DEFAULTS });
                      setResetNonce((n) => n + 1);
                    }}
                    className="text-[11.5px] font-bold text-[#8b938b] transition hover:text-white"
                  >
                    Reset to defaults
                  </button>
                  <button
                    type="button"
                    data-testid="settings-done"
                    onClick={() => setQbOpen(false)}
                    className="inline-flex h-8 items-center rounded-lg bg-green-500 px-4 text-[12px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.97]"
                  >
                    Done
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
        <WalletDropdown />
        <div className="relative">
          <button
            type="button"
            ref={liveSpacesButtonRef}
            aria-label={`Live Spaces — ${liveSpacesCount} listening`}
            onClick={onLiveSpaces}
            className="relative inline-flex h-full items-center gap-2.5 whitespace-nowrap rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
          >
            <Mic size={18} className="shrink-0 text-white" />
            <span className="whitespace-nowrap">Live Spaces</span>
          </button>
          {liveSpacesCount > 0 && (
            <span className="pointer-events-none absolute -right-1.5 -top-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60" aria-hidden />
              <span className="relative inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-green-400 px-1.5 text-[11px] font-extrabold tabular-nums text-black ring-2 ring-ink-900">
                {liveSpacesCount > 999 ? "999+" : liveSpacesCount}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label="Go Live"
          onClick={onGoLive}
          className="inline-flex h-full shrink-0 items-center gap-2 rounded-lg border border-[#232723] bg-[#161916] px-4 text-[14px] font-bold text-white transition hover:border-white/20 active:scale-[0.98]"
        >
          <Radio size={15} className="text-green-300" />
          Go Live
        </button>
      </div>
    </div>
  );
}
