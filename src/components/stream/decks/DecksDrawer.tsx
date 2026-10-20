"use client";

// DecksDrawer — the Live Room's right-drawer "Decks": a compact command deck
// that folds the full DEX (browse → chart → buy/sell) and Prediction Markets
// (view → trade → create → pin) into the 520px room frame, for hosts and
// audience alike. Pinning a token or market in chat loads it straight in here
// (`loadTarget`).
//
// Slide-up bottom sheet matching the room's other drawers (ChatDrawer /
// SuperChatComposer): ink sheet, rounded top, drag handle, backdrop-tap close.
//
// FRONTEND / BACKEND SEAM (frontend-only pass):
//  • DEX buy/sell is wired to the REAL trade hook (useTokenTrade → curve/AMM).
//    Execution is inert until the DEX program is deployed + env-configured
//    (trade.configured === false) — the form stays fully interactive and shows
//    an honest "goes live at launch" banner instead of faking a swap.
//  • Prediction markets: view/trade/create/pin UX is real; on-chain settlement
//    (parimutuel escrow) + persistence of created markets is the backend pass.
//    Created markets live in local state and can be pinned to the room.

import { useEffect, useMemo, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import {
  ArrowLeft,
  Check,
  Clock,
  Coins,
  LineChart,
  Loader2,
  Pin,
  Plus,
  Search,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  FAKE_PUMPFUN_TOKENS,
  searchFakePumpFunTokens,
  type FakePumpFunToken,
} from "@/lib/fake-pumpfun-tokens";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useTokenChart } from "@/lib/launchpad/useTokenChart";
import { Sparkline } from "@/components/streams/Sparkline";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";

// ── Compact market model (drawer-local; the full LivePredictionCardData is far
//    heavier than this surface needs). Yes-probability 0..100. ──
export interface DeckMarket {
  id: string;
  question: string;
  category: string;
  yesPct: number;
  volumeUsd: number;
  /** ms-since-epoch close time. */
  closesAt: number;
  /** Locally-created (not yet persisted on-chain) — shows a "NEW" chip. */
  fresh?: boolean;
}

/** What a pinned chat item asks the deck to open. */
export type DeckLoadTarget =
  | { kind: "token"; token: FakePumpFunToken }
  | { kind: "market"; market: DeckMarket }
  | null;

type Tab = "dex" | "markets";

const QUICK_DURATIONS = [
  { label: "5 min", ms: 5 * 60_000 },
  { label: "15 min", ms: 15 * 60_000 },
  { label: "1 hr", ms: 60 * 60_000 },
  { label: "4 hr", ms: 4 * 60 * 60_000 },
] as const;

const DEMO_MARKETS: DeckMarket[] = [
  { id: "m-sol-250", question: "Will SOL close above $250 this week?", category: "Crypto", yesPct: 62, volumeUsd: 48200, closesAt: Date.now() + 3 * 3600_000 },
  { id: "m-token-2x", question: "Will $SIGMA 2x before this stream ends?", category: "Stream", yesPct: 41, volumeUsd: 12800, closesAt: Date.now() + 45 * 60_000 },
  { id: "m-host-gm", question: "Will the host hit 1,000 listeners today?", category: "Stream", yesPct: 73, volumeUsd: 6300, closesAt: Date.now() + 90 * 60_000 },
];

// ── formatting ──
function fmtUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1e3).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(2)}`;
}
function fmtPct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}
/** Strip non-numerics AND collapse to a single decimal point (so "1.2.3"
 *  can't slip through parseFloat as a silently-different value). */
function decimalOnly(v: string): string {
  return v.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
}
function closesIn(ms: number): string {
  const d = ms - Date.now();
  if (d <= 0) return "closed";
  const m = Math.round(d / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

/** Deterministic tint for a ticker/market letter-avatar. */
const TINTS = [
  "bg-green-400/15 text-green-300",
  "bg-blue-400/15 text-blue-300",
  "bg-violet-400/15 text-violet-300",
  "bg-amber-400/15 text-amber-300",
  "bg-rose-400/15 text-rose-300",
  "bg-sky-400/15 text-sky-300",
] as const;
function tint(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length];
}
function Avatar({ seed, label }: { seed: string; label: string }) {
  return (
    <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-extrabold", tint(seed))}>
      {label.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function DecksDrawer({
  open,
  onClose,
  isHost,
  pinnedTokens = [],
  pinnedMarkets = [],
  loadTarget,
  onPinToken,
  onPinMarket,
}: {
  open: boolean;
  onClose: () => void;
  isHost: boolean;
  /** Tokens pinned in the room (surfaced at the top of DEX browse). */
  pinnedTokens?: FakePumpFunToken[];
  /** Markets pinned in the room (surfaced at the top of Markets). */
  pinnedMarkets?: DeckMarket[];
  /** A chat pin asked the deck to open a specific item. */
  loadTarget?: DeckLoadTarget;
  /** Pin a token to the room's chat/pinned bar (host action). */
  onPinToken?: (t: FakePumpFunToken) => void;
  /** Pin a market to the room (host action). */
  onPinMarket?: (m: DeckMarket) => void;
}) {
  const [tab, setTab] = useState<Tab>("dex");
  const [token, setToken] = useState<FakePumpFunToken | null>(null);
  const [market, setMarket] = useState<DeckMarket | null>(null);
  const [creating, setCreating] = useState(false);
  const [localMarkets, setLocalMarkets] = useState<DeckMarket[]>([]);
  const demo = useDemoMode();

  // Pin-in-chat → load here: switch to the right tab + open the item.
  useEffect(() => {
    if (!open || !loadTarget) return;
    if (loadTarget.kind === "token") {
      setTab("dex");
      setToken(loadTarget.token);
    } else {
      setTab("markets");
      setMarket(loadTarget.market);
      setCreating(false);
    }
  }, [open, loadTarget]);

  // Esc closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const markets = useMemo(() => {
    const seen = new Set<string>();
    const out: DeckMarket[] = [];
    // DEMO_MARKETS are three invented markets with invented volumes,
    // presented in a real room as if there were live trading on them — and a
    // host could Pin one, broadcasting the fiction to everyone. The DEX list
    // in this file was gated in ed0fc38; this list was missed. Shown only
    // with the viewer's demo switch on.
    for (const m of [
      ...localMarkets,
      ...pinnedMarkets,
      ...(demo ? DEMO_MARKETS : []),
    ]) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    return out;
  }, [localMarkets, pinnedMarkets, demo]);

  return (
    <>
      {/* backdrop */}
      <div
        className={cn(
          "absolute inset-0 z-40 bg-black/50 transition-opacity duration-200",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        onClick={onClose}
        aria-hidden
      />
      {/* sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Decks"
        className={cn(
          // ink-800 is the app's drawer SURFACE color (#242429); the recessed
          // wells inside use ink-950 (#18181B) so controls/cards read elevated.
          "absolute inset-x-0 bottom-0 z-40 flex max-h-[86%] flex-col rounded-t-2xl border-t border-ink-700 bg-ink-800 shadow-[0_-8px_40px_rgba(0,0,0,0.6)] transition-transform duration-300 ease-out",
          open ? "translate-y-0" : "translate-y-full"
        )}
      >
        {/* grabber + header */}
        <div className="shrink-0 px-4 pb-2 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-ink-600" aria-hidden />
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-xl bg-green-400/15 text-green-300">
                <LineChart size={15} />
              </span>
              <span className="text-[15px] font-black tracking-[0.04em] text-white">DECKS</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white"
            >
              <X size={17} />
            </button>
          </div>
          {/* tab switch */}
          <div role="tablist" aria-label="Deck section" className="mt-2.5 grid grid-cols-2 gap-1 rounded-xl bg-ink-950 p-1 ring-1 ring-inset ring-white/5">
            {(["dex", "markets"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-[13px] font-bold transition",
                  tab === t ? "bg-ink-800 text-white ring-1 ring-inset ring-white/10" : "text-ink-400 hover:text-white"
                )}
              >
                {t === "dex" ? <Coins size={14} /> : <TrendingUp size={14} />}
                {t === "dex" ? "DEX" : "Markets"}
              </button>
            ))}
          </div>
        </div>

        {/* body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {tab === "dex" ? (
            token ? (
              <DexTokenDetail
                token={token}
                isHost={isHost}
                onBack={() => setToken(null)}
                onPin={onPinToken}
              />
            ) : (
              <DexBrowse pinned={pinnedTokens} onSelect={setToken} />
            )
          ) : creating ? (
            <MarketCreate
              onCancel={() => setCreating(false)}
              onCreate={(m) => {
                setLocalMarkets((prev) => [m, ...prev]);
                setCreating(false);
                setMarket(m);
              }}
            />
          ) : market ? (
            <MarketDetail market={market} isHost={isHost} onBack={() => setMarket(null)} onPin={onPinMarket} />
          ) : (
            <MarketList
              markets={markets}
              isHost={isHost}
              onSelect={setMarket}
              onCreate={() => setCreating(true)}
            />
          )}
        </div>
      </div>
    </>
  );
}

/* ─────────────────────────────  DEX  ───────────────────────────── */

function DexBrowse({
  pinned,
  onSelect,
}: {
  pinned: FakePumpFunToken[];
  onSelect: (t: FakePumpFunToken) => void;
}) {
  const [q, setQ] = useState("");
  const demo = useDemoMode();
  const list = useMemo(() => {
    // FAKE_PUMPFUN_TOKENS carries REAL mints with STALE fixture prices, and
    // this drawer wires straight into the live trade path — the worst
    // combination. Demo seam only; with the viewer's demo switch off the
    // picker lists just the host's pinned tokens.
    const base = !demo
      ? []
      : q.trim()
        ? searchFakePumpFunTokens(q)
        : FAKE_PUMPFUN_TOKENS;
    // Pinned first (deduped), then the rest.
    const seen = new Set(pinned.map((t) => t.address));
    return [...pinned.filter((t) => !q.trim() || t.ticker.toLowerCase().includes(q.trim().toLowerCase())), ...base.filter((t) => !seen.has(t.address))];
  }, [q, pinned, demo]);

  return (
    <div className="py-1">
      <div className="relative mb-2">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search ticker or paste a contract…"
          className="h-10 w-full rounded-xl border border-ink-700 bg-ink-950 pl-9 pr-3 text-[13px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
        />
      </div>
      <div className="flex flex-col">
        {list.map((t) => {
          const up = t.change24h >= 0;
          const isPinned = pinned.some((p) => p.address === t.address);
          return (
            <button
              key={t.address}
              type="button"
              onClick={() => onSelect(t)}
              className="group flex items-center gap-2.5 rounded-xl px-2 py-2 text-left transition hover:bg-ink-800"
            >
              <Avatar seed={t.address} label={t.ticker} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-bold text-white">${t.ticker}</span>
                  {isPinned && <Pin size={11} className="shrink-0 text-green-400" />}
                </div>
                <div className="truncate text-[11px] text-ink-500">{t.name} · {fmtUsd(t.marketCapUsd)} MC</div>
              </div>
              <div className="text-right">
                <div className="text-[12px] font-semibold tabular-nums text-white">{fmtUsd(t.priceUsd)}</div>
                <div className={cn("inline-flex items-center gap-0.5 text-[11px] font-bold tabular-nums", up ? "text-green-400" : "text-rose-400")}>
                  {up ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                  {fmtPct(t.change24h)}
                </div>
              </div>
            </button>
          );
        })}
        {list.length === 0 && (
          <div className="px-2 py-10 text-center text-[12px] text-ink-500">
            {q.trim()
              ? `No tokens match “${q}”.`
              : "Nothing pinned yet — the host's pinned tokens show up here."}
          </div>
        )}
      </div>
    </div>
  );
}

function DeckChart({ mint }: { mint: string }) {
  const fetchMint = mint.length >= 32 ? mint : null;
  const { priceSeries, loading } = useTokenChart({ mint: fetchMint, range: "24h", points: 48, refreshMs: 0 });
  const demo = useDemoMode();
  // Deterministic fallback line so the chart never renders empty in the deck —
  // with the viewer's demo switch on only. Off, no trades means no line: an
  // invented price path next to a real token would read as its chart.
  const points = useMemo(() => {
    if (priceSeries.length >= 2) return priceSeries;
    if (!demo) return null;
    let h = 0;
    for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
    const out: number[] = [];
    let v = 100;
    for (let i = 0; i < 48; i++) {
      h = (h * 1103515245 + 12345) & 0x7fffffff;
      v += ((h % 100) / 100 - 0.45) * 6;
      out.push(Math.max(20, v));
    }
    return out;
  }, [priceSeries, mint, demo]);
  if (!points) {
    return (
      <div className="grid h-28 w-full place-items-center rounded-xl border border-ink-800 bg-ink-950 text-[12px] text-ink-500">
        {loading ? <Loader2 size={14} className="animate-spin" /> : "No trades yet"}
      </div>
    );
  }
  const up = points[points.length - 1] >= points[0];
  return (
    <div className="relative h-28 w-full overflow-hidden rounded-xl border border-ink-800 bg-ink-950">
      <div
        aria-hidden
        className="absolute inset-0"
        style={{ background: `radial-gradient(120% 80% at 50% 120%, rgba(${up ? "74,222,128" : "244,63,94"},0.14), transparent 70%)` }}
      />
      <Sparkline points={points} className="absolute inset-0 h-full w-full p-2" strokeWidth={2} />
    </div>
  );
}

function DexTokenDetail({
  token,
  isHost,
  onBack,
  onPin,
}: {
  token: FakePumpFunToken;
  isHost: boolean;
  onBack: () => void;
  onPin?: (t: FakePumpFunToken) => void;
}) {
  // Real fixture tokens represent graduated tokens → AMM route.
  const trade = useTokenTrade({ mint: token.address, phase: "graduated" });
  // USD-first (founder 2026-08-23): amounts are typed in dollars; the SOL
  // leg is sized at the live rate and fails closed without it.
  const { price: drawerSolUsd } = useSolUsd();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const up = token.change24h >= 0;

  const buyChips = ["20", "50", "100", "250"];
  // Sell is denominated in USD-WORTH. We can't read the wallet's token
  // balance in this pass, so %-of-holdings chips would be misleading;
  // dollars → SOL at the live rate → tokensForSol() keeps units correct.
  const sellChips = ["25", "50", "100"];

  async function execute() {
    setStatus(null);
    const usdAmt = parseFloat(amount);
    if (!usdAmt || usdAmt <= 0) {
      setStatus("Enter an amount.");
      return;
    }
    if (drawerSolUsd == null || drawerSolUsd <= 0) {
      setStatus("Live price unavailable — try again in a moment.");
      return;
    }
    const amt = usdAmt / drawerSolUsd;
    if (!trade.configured) {
      setStatus("Trading goes live when the Sigma DEX launches.");
      return;
    }
    setBusy(true);
    try {
      if (!trade.walletAddress) await trade.connect();
      if (side === "buy") {
        await trade.buy(amt, 1);
      } else {
        const raw = await trade.tokensForSol(amt);
        await trade.sell(raw, 1);
      }
      setStatus(`${side === "buy" ? "Bought" : "Sold"} — confirmed.`);
      setAmount("");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Trade failed — try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="py-1">
      {/* header */}
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="Back" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
          <ArrowLeft size={16} />
        </button>
        <Avatar seed={token.address} label={token.ticker} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-black text-white">${token.ticker}</div>
          <div className="truncate text-[11px] text-ink-500">{token.name}</div>
        </div>
        {isHost && onPin && (
          <button
            type="button"
            onClick={() => {
              onPin(token);
              setPinned(true);
            }}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition",
              pinned ? "bg-green-400/15 text-green-300" : "bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/5 hover:text-white"
            )}
          >
            <Pin size={12} /> {pinned ? "Pinned" : "Pin"}
          </button>
        )}
      </div>

      {/* price row */}
      <div className="mb-3 flex items-end justify-between">
        <div>
          <div className="text-[22px] font-extrabold leading-none tabular-nums text-white">{fmtUsd(token.priceUsd)}</div>
          <div className="mt-1 text-[11px] text-ink-500">{fmtUsd(token.marketCapUsd)} market cap</div>
        </div>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-bold tabular-nums", up ? "bg-green-400/14 text-green-400" : "bg-rose-400/14 text-rose-400")}>
          {up ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
          {fmtPct(token.change24h)}
        </span>
      </div>

      <DeckChart mint={token.address} />

      {/* buy / sell */}
      <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-ink-950 p-1 ring-1 ring-inset ring-white/5">
        <button type="button" onClick={() => setSide("buy")} className={cn("rounded-lg py-1.5 text-[13px] font-bold transition", side === "buy" ? "bg-green-500 text-black" : "text-ink-400 hover:text-white")}>Buy</button>
        <button type="button" onClick={() => setSide("sell")} className={cn("rounded-lg py-1.5 text-[13px] font-bold transition", side === "sell" ? "bg-rose-500 text-white" : "text-ink-400 hover:text-white")}>Sell</button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <input
          value={amount}
          onChange={(e) => setAmount(decimalOnly(e.target.value))}
          inputMode="decimal"
          placeholder={side === "buy" ? "Amount in USD" : "USD worth to sell"}
          className="h-11 w-full rounded-xl border border-ink-700 bg-ink-950 px-3 text-[14px] font-semibold text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
        />
        <span className="shrink-0 text-[12px] font-bold text-ink-400">USD</span>
      </div>
      <div className="mt-2 flex gap-1.5">
        {(side === "buy" ? buyChips : sellChips).map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setAmount(c)}
            className="flex-1 rounded-lg bg-ink-800 py-1.5 text-[12px] font-bold text-ink-300 ring-1 ring-inset ring-white/5 transition hover:bg-ink-700 hover:text-white"
          >
            ${c}
          </button>
        ))}
      </div>

      {!trade.configured && (
        <div className="mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-200">
          Live trading activates when the Sigma DEX deploys. The deck is fully wired — orders route to the on-chain curve/AMM at launch.
        </div>
      )}
      {status && <div className="mt-2.5 text-[12px] font-semibold text-ink-300">{status}</div>}

      <button
        type="button"
        onClick={execute}
        disabled={busy}
        className={cn(
          "mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[14px] font-extrabold transition active:scale-[0.98] disabled:opacity-60",
          side === "buy" ? "bg-green-500 text-black hover:bg-green-400" : "bg-rose-500 text-white hover:bg-rose-400"
        )}
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : side === "buy" ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
        {side === "buy" ? `Buy $${token.ticker}` : `Sell $${token.ticker}`}
      </button>
    </div>
  );
}

/* ────────────────────────  PREDICTION MARKETS  ──────────────────── */

function OddsBar({ yesPct }: { yesPct: number }) {
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-ink-950">
      <div style={{ width: `${yesPct}%` }} className="bg-green-500/80" />
      <div style={{ width: `${100 - yesPct}%` }} className="bg-rose-500/70" />
    </div>
  );
}

function MarketList({
  markets,
  isHost,
  onSelect,
  onCreate,
}: {
  markets: DeckMarket[];
  isHost: boolean;
  onSelect: (m: DeckMarket) => void;
  onCreate: () => void;
}) {
  return (
    <div className="py-1">
      <button
        type="button"
        onClick={onCreate}
        className="mb-2 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-green-400/40 text-[13px] font-bold text-green-300 transition hover:border-green-400/60 hover:bg-green-400/5"
      >
        <Plus size={15} /> Quick market
      </button>
      <div className="flex flex-col gap-1.5">
        {markets.length === 0 && (
          <div className="px-2 py-10 text-center text-[12px] text-ink-500">
            No markets yet — the host&apos;s pinned markets show up here.
          </div>
        )}
        {markets.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onSelect(m)}
            className="rounded-xl border border-ink-800 bg-ink-950 p-3 text-left transition hover:border-ink-700 hover:bg-ink-800"
          >
            <div className="mb-2 flex items-start gap-2">
              <Avatar seed={m.id} label={m.category} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="line-clamp-2 text-[13px] font-bold leading-snug text-white">{m.question}</span>
                  {m.fresh && <span className="shrink-0 rounded-full bg-green-400/15 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-green-300">New</span>}
                </div>
                <div className="mt-0.5 inline-flex items-center gap-2 text-[10.5px] text-ink-500">
                  <span>{fmtUsd(m.volumeUsd)} Vol</span>
                  <span className="inline-flex items-center gap-0.5"><Clock size={10} /> {closesIn(m.closesAt)}</span>
                </div>
              </div>
            </div>
            <OddsBar yesPct={m.yesPct} />
            <div className="mt-1 flex justify-between text-[11px] font-bold tabular-nums">
              <span className="text-green-400">Yes {m.yesPct}%</span>
              <span className="text-rose-400">No {100 - m.yesPct}%</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function MarketDetail({
  market,
  isHost,
  onBack,
  onPin,
}: {
  market: DeckMarket;
  isHost: boolean;
  onBack: () => void;
  onPin?: (m: DeckMarket) => void;
}) {
  const [amount, setAmount] = useState("");
  const [pick, setPick] = useState<"yes" | "no" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);

  function placeBet() {
    const amt = parseFloat(amount);
    if (!pick) {
      setStatus("Pick Yes or No.");
      return;
    }
    if (!amt || amt <= 0) {
      setStatus("Enter a stake.");
      return;
    }
    // Real settlement is the parimutuel escrow (backend pass); the deck captures
    // the intent honestly rather than faking a filled bet.
    setStatus(`${pick.toUpperCase()} · ${amt} — settles on-chain when prediction escrow deploys.`);
  }

  return (
    <div className="py-1">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="Back" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
          <ArrowLeft size={16} />
        </button>
        <span className="text-[12px] font-bold uppercase tracking-wide text-ink-400">{market.category}</span>
        <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-ink-500"><Clock size={11} /> {closesIn(market.closesAt)}</span>
      </div>
      <h3 className="text-[16px] font-extrabold leading-snug text-white">{market.question}</h3>
      <div className="mt-1 text-[11px] text-ink-500">{fmtUsd(market.volumeUsd)} volume</div>

      <div className="mt-3">
        <OddsBar yesPct={market.yesPct} />
        <div className="mt-1 flex justify-between text-[12px] font-bold tabular-nums">
          <span className="text-green-400">Yes {market.yesPct}%</span>
          <span className="text-rose-400">No {100 - market.yesPct}%</span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setPick("yes")} className={cn("rounded-xl py-2.5 text-[14px] font-extrabold transition", pick === "yes" ? "bg-green-500 text-black" : "bg-green-500/12 text-green-300 ring-1 ring-inset ring-green-400/30 hover:bg-green-500/20")}>Yes</button>
        <button type="button" onClick={() => setPick("no")} className={cn("rounded-xl py-2.5 text-[14px] font-extrabold transition", pick === "no" ? "bg-rose-500 text-white" : "bg-rose-500/12 text-rose-300 ring-1 ring-inset ring-rose-400/30 hover:bg-rose-500/20")}>No</button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <input
          value={amount}
          onChange={(e) => setAmount(decimalOnly(e.target.value))}
          inputMode="decimal"
          placeholder="Stake in USDC"
          className="h-11 w-full rounded-xl border border-ink-700 bg-ink-950 px-3 text-[14px] font-semibold text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
        />
        <span className="shrink-0 text-[12px] font-bold text-ink-400">USDC</span>
      </div>

      {status && <div className="mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-200">{status}</div>}

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={placeBet} className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-green-500 text-[14px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.98]">
          <Check size={16} /> Place bet
        </button>
        {isHost && onPin && (
          <button
            type="button"
            onClick={() => {
              onPin(market);
              setPinned(true);
            }}
            aria-label="Pin market"
            className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-xl transition", pinned ? "bg-green-400/15 text-green-300" : "bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/5 hover:text-white")}
          >
            <Pin size={17} />
          </button>
        )}
      </div>
    </div>
  );
}

function MarketCreate({
  onCancel,
  onCreate,
}: {
  onCancel: () => void;
  onCreate: (m: DeckMarket) => void;
}) {
  const [question, setQuestion] = useState("");
  const [durIdx, setDurIdx] = useState(0);

  function create() {
    const q = question.trim();
    if (q.length < 8) return;
    // Globally-unique id — two same-length questions at the same duration must
    // not collide (a collision would silently drop one from the deduped list).
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? `local-${crypto.randomUUID()}`
        : `local-${Date.now().toString(36)}-${Math.round(Math.random() * 1e9).toString(36)}`;
    onCreate({
      id,
      question: q,
      category: "Stream",
      yesPct: 50,
      volumeUsd: 0,
      closesAt: Date.now() + QUICK_DURATIONS[durIdx].ms,
      fresh: true,
    });
  }

  return (
    <div className="py-1">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={onCancel} aria-label="Back" className="grid h-8 w-8 place-items-center rounded-full text-ink-400 transition hover:bg-white/5 hover:text-white">
          <ArrowLeft size={16} />
        </button>
        <span className="text-[14px] font-extrabold text-white">Create a quick market</span>
      </div>
      <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wide text-ink-500">Question</label>
      <textarea
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        rows={2}
        maxLength={120}
        placeholder="Will $SIGMA hit 100k MC before this stream ends?"
        className="w-full resize-none rounded-xl border border-ink-700 bg-ink-950 px-3 py-2.5 text-[14px] text-white placeholder:text-ink-500 focus:border-green-400/50 focus:outline-none"
      />
      <label className="mb-1.5 mt-3 block text-[11px] font-bold uppercase tracking-wide text-ink-500">Closes in</label>
      <div className="grid grid-cols-4 gap-1.5">
        {QUICK_DURATIONS.map((d, i) => (
          <button
            key={d.label}
            type="button"
            onClick={() => setDurIdx(i)}
            className={cn("rounded-lg py-2 text-[12px] font-bold transition", i === durIdx ? "bg-green-500 text-black" : "bg-ink-800 text-ink-300 ring-1 ring-inset ring-white/5 hover:text-white")}
          >
            {d.label}
          </button>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-200">
        Quick markets are parimutuel (5 min–4 hr). On-chain escrow + resolution deploy with the prediction program; created markets pin to your room now.
      </div>
      <button
        type="button"
        onClick={create}
        disabled={question.trim().length < 8}
        className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-green-500 text-[14px] font-extrabold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-50"
      >
        <Plus size={16} /> Create market
      </button>
    </div>
  );
}
