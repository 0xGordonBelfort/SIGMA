"use client";

// SwapPanel — the Sigma Swap interface (Liquidity → Swap tab). A clean,
// modern, "hyperactive" swap card: token in/out, a flip button, live rate +
// price-impact + min-received, an editable slippage popover, and an animated
// Swap CTA. Presentational for now (mock tokens + deterministic prices); it
// drops onto the real on-chain Sigma AMM swap when that lands.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  ChevronDown,
  Loader2,
  Search,
  Settings2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PhoneWords } from "@/components/ui/PhoneWords";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { getSigmaPools } from "./liquidityMock";
import {
  getPriorityFee,
  getComputeUnitPriceMicroLamports,
} from "@/lib/priorityFee";

interface SwapToken {
  key: string;
  ticker: string;
  name: string;
  emoji: string;
  imageUrl: string | null;
  priceUsd: number;
  balance: number;
}

/* ── deterministic mock pricing ──────────────────────────────────── */
function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function synthPrice(ticker: string): number {
  const h = hashStr(ticker);
  const frac = (h % 1000) / 1000;
  switch (h % 3) {
    case 0:
      return Number((0.0000005 + frac * 0.00004).toFixed(9)); // sub-cent meme
    case 1:
      return Number((0.001 + frac * 0.4).toFixed(6)); // cents
    default:
      return Number((0.4 + frac * 7).toFixed(4)); // dollars
  }
}
function synthBalance(ticker: string, price: number): number {
  const usd = 40 + (hashStr("bal" + ticker) % 3600); // $40–$3640 worth
  return usd / price;
}

function fmtToken(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "0";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4).replace(/\.?0+$/, "");
  if (n >= 0.0001) return n.toFixed(6).replace(/\.?0+$/, "");
  return n.toFixed(9).replace(/\.?0+$/, "");
}
function fmtUsd(n: number): string {
  if (!Number.isFinite(n)) return "$0";
  if (n >= 1) return `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  return `$${n.toFixed(n >= 0.01 ? 4 : 6)}`;
}

/** The preview's token list — fixture balances and synthetic quotes, so it is
 *  only ever mounted behind the viewer's demo switch (SwapPanel below). */
function useSwapTokens(): SwapToken[] {
  const demo = useDemoMode();
  return useMemo(() => {
    const list: SwapToken[] = [
      { key: "SOL", ticker: "SOL", name: "Solana", emoji: "◎", imageUrl: null, priceUsd: 171.41, balance: 4.218 },
      { key: "USDC", ticker: "USDC", name: "USD Coin", emoji: "💵", imageUrl: null, priceUsd: 1, balance: 820.5 },
    ];
    const seen = new Set(list.map((t) => t.ticker));
    for (const p of getSigmaPools(demo)) {
      if (seen.has(p.ticker)) continue;
      seen.add(p.ticker);
      const price = synthPrice(p.ticker);
      list.push({
        key: p.ticker,
        ticker: p.ticker,
        name: p.name,
        emoji: p.emoji,
        imageUrl: p.imageUrl,
        priceUsd: price,
        balance: synthBalance(p.ticker, price),
      });
    }
    return list;
  }, [demo]);
}

/* ── Component ───────────────────────────────────────────────────── */
export function SwapPanel({
  initialFrom,
  initialTo,
}: {
  /** Pre-fill the From / To tokens (by token key/ticker) — e.g. when arriving
   *  from a pool's Swap button. Re-syncs whenever these change. Defaults to
   *  SOL → USDC. */
  initialFrom?: string;
  initialTo?: string;
} = {}) {
  // This panel is a PREVIEW: `useSwapTokens` hardcodes balances (4.218 SOL /
  // 820.5 USDC) and quotes non-SOL pairs from synthPrice(), and doSwap() below
  // resolves a setTimeout into "Swapped" without ever building a transaction.
  // No swap router is wired in this repo. Rather than show invented balances
  // and confirm a trade that never happened, production gets an honest
  // unavailable state that points at the REAL per-token swap (SimpleSwapPanel,
  // which executes through useTokenTrade and returns a signature). The preview
  // renders only with the viewer's demo switch on.
  const demo = useDemoMode();
  if (!demo) return <SwapUnavailable />;
  return <SwapPreview initialFrom={initialFrom} initialTo={initialTo} />;
}

/** Honest production state for the Terminal's Swap tab. */
function SwapUnavailable() {
  return (
    <div className="flex justify-center px-1 pb-8 pt-2">
      <div className="w-full max-w-[460px] rounded-2xl border border-ink-700 bg-ink-900/60 p-6 text-center">
        <h2 className="text-[16px] font-black tracking-tight text-white">Swap</h2>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-300 max-lg:hidden">
          Token-to-token routing isn&apos;t live yet, so this tab can&apos;t
          quote or execute a swap.
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink-400">
          <PhoneWords
            desk="You can still trade any Sigma token now — open it from the DEX or Trenches board and use the Buy / Sell panel on its token page."
            phone="Open a token from the DEX to buy or sell it."
          />
        </p>
      </div>
    </div>
  );
}

function SwapPreview({
  initialFrom,
  initialTo,
}: {
  initialFrom?: string;
  initialTo?: string;
}) {
  const tokens = useSwapTokens();
  const byKey = useMemo(() => new Map(tokens.map((t) => [t.key, t])), [tokens]);

  const [fromKey, setFromKey] = useState(initialFrom ?? "SOL");
  const [toKey, setToKey] = useState(initialTo ?? "USDC");
  const [amount, setAmount] = useState("");

  // Re-fill the pair when the caller hands us a new one (clicking Swap on a
  // different pool). Only runs when the incoming tokens actually change, so it
  // never clobbers a manual token swap the user made while sitting here.
  useEffect(() => {
    if (initialFrom) setFromKey(initialFrom);
    if (initialTo) setToKey(initialTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFrom, initialTo]);
  const [slippage, setSlippage] = useState(0.5);
  const [slipOpen, setSlipOpen] = useState(false);
  const [flipSpin, setFlipSpin] = useState(0);
  const [status, setStatus] = useState<"idle" | "swapping" | "done">("idle");
  const slipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!slipOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (slipRef.current && !slipRef.current.contains(e.target as Node)) setSlipOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [slipOpen]);

  const from = byKey.get(fromKey) ?? tokens[0];
  const to = byKey.get(toKey) ?? tokens[1];
  const amt = parseFloat(amount) || 0;
  const usdIn = amt * from.priceUsd;
  const rate = from.priceUsd / to.priceUsd; // 1 `from` → `rate` `to`
  const priceImpactPct = amt > 0 ? Math.min(3.2, usdIn / 45000) : 0;
  const out = amt * rate * (1 - priceImpactPct / 100);
  const minReceived = out * (1 - slippage / 100);

  const insufficient = amt > from.balance + 1e-9;
  const canSwap = amt > 0 && !insufficient && from.key !== to.key && status === "idle";

  function pick(side: "from" | "to", key: string) {
    if (side === "from") {
      if (key === toKey) setToKey(fromKey); // swap if collides
      setFromKey(key);
    } else {
      if (key === fromKey) setFromKey(toKey);
      setToKey(key);
    }
  }
  function flip() {
    setFlipSpin((s) => s + 180);
    const prevOut = out;
    setFromKey(toKey);
    setToKey(fromKey);
    setAmount(prevOut > 0 ? fmtToken(prevOut) : "");
  }
  function doSwap() {
    if (!canSwap) return;
    // Apply the user's saved Transaction Priority Fee to the swap. The real
    // on-chain swap (when it lands) prepends a ComputeBudget setComputeUnitPrice
    // instruction using this value; for now the preview swap reads it so the
    // setting is wired through the swap flow.
    const pf = getPriorityFee();
    // eslint-disable-next-line no-console
    console.info(
      `[Swap] priority fee: ${pf.level} · ${getComputeUnitPriceMicroLamports()} µLamports/CU (${pf.mode})`
    );
    setStatus("swapping");
    window.setTimeout(() => {
      setStatus("done");
      window.setTimeout(() => {
        setStatus("idle");
        setAmount("");
      }, 1500);
    }, 1100);
  }

  return (
    <div className="flex justify-center px-1 pb-8 pt-2">
      <div className="w-full max-w-[460px]">
        {/* Header */}
        <div className="mb-3 flex items-center justify-between px-1">
          <h2 className="text-[16px] font-black tracking-tight text-white">Swap</h2>
          <div ref={slipRef} className="relative">
            <button
              type="button"
              onClick={() => setSlipOpen((o) => !o)}
              aria-label="Slippage settings"
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-all active:scale-95",
                slipOpen
                  ? "border-green-400/55 bg-green-500/15 text-green-200"
                  : "border-ink-700 bg-ink-800 text-ink-300 hover:border-green-400/45 hover:text-white"
              )}
            >
              <Settings2 size={13} />
              {slippage}%
            </button>
            {slipOpen && (
              <div className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-ink-700 bg-ink-800 p-3 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]">
                <div className="mb-2 text-[9.5px] font-bold uppercase tracking-wider text-ink-500">
                  Slippage tolerance
                </div>
                <div className="flex items-center gap-1.5">
                  {[0.1, 0.5, 1].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSlippage(s)}
                      className={cn(
                        "flex-1 rounded-lg px-2 py-1.5 text-[12px] font-bold transition",
                        slippage === s
                          ? "bg-green-500 text-white"
                          : "bg-ink-900 text-ink-300 hover:text-white"
                      )}
                    >
                      {s}%
                    </button>
                  ))}
                  <div className="flex items-center rounded-lg border border-ink-700 bg-ink-900 px-2">
                    <input
                      type="number"
                      value={slippage}
                      min={0.05}
                      max={50}
                      step={0.1}
                      onChange={(e) =>
                        setSlippage(
                          Math.min(50, Math.max(0.05, Number(e.target.value) || 0.5))
                        )
                      }
                      className="w-12 bg-transparent py-1.5 text-right text-[12px] font-bold text-white focus:outline-none"
                      aria-label="Custom slippage"
                    />
                    <span className="pl-0.5 text-[11px] text-ink-500">%</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* From / To stack */}
        <div className="relative">
          <TokenField
            label="You pay"
            token={from}
            amount={amount}
            editable
            onAmountChange={setAmount}
            onMax={() => setAmount(fmtToken(from.balance))}
            usd={usdIn}
            insufficient={insufficient}
            tokens={tokens}
            onPick={(k) => pick("from", k)}
          />

          {/* Flip */}
          <div className="relative z-10 -my-3 flex justify-center">
            <button
              type="button"
              onClick={flip}
              aria-label="Flip direction"
              style={{ transform: `rotate(${flipSpin}deg)` }}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border-4 border-ink-900 bg-green-500 text-white shadow-[0_10px_24px_-8px_rgba(74,222,128,0.7)] transition-transform duration-300 ease-out hover:bg-green-400 active:scale-90"
            >
              <ArrowDown size={16} />
            </button>
          </div>

          <TokenField
            label="You receive"
            token={to}
            amount={out > 0 ? fmtToken(out) : ""}
            editable={false}
            usd={out * to.priceUsd}
            tokens={tokens}
            onPick={(k) => pick("to", k)}
          />
        </div>

        {/* Info rows */}
        {amt > 0 && from.key !== to.key && (
          <div className="mt-3 space-y-1.5 rounded-xl border border-white/[0.06] bg-ink-800/60 px-3.5 py-2.5 text-[12px]">
            <InfoRow label="Rate">
              1 {from.ticker} ≈ {fmtToken(rate)} {to.ticker}
            </InfoRow>
            <InfoRow label="Price impact">
              <span
                className={cn(
                  priceImpactPct >= 1 ? "text-amber-300" : "text-emerald-300"
                )}
              >
                {priceImpactPct < 0.01 ? "<0.01" : priceImpactPct.toFixed(2)}%
              </span>
            </InfoRow>
            <InfoRow label={`Min received (${slippage}%)`}>
              {fmtToken(minReceived)} {to.ticker}
            </InfoRow>
            <InfoRow label="Network fee">~$0.01</InfoRow>
          </div>
        )}

        {/* CTA */}
        <button
          type="button"
          onClick={doSwap}
          disabled={!canSwap && status === "idle"}
          className={cn(
            "mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[14px] font-extrabold transition-all duration-150 ease-out",
            status === "done"
              ? "bg-emerald-500 text-white"
              : status === "swapping"
                ? "bg-green-500/80 text-white"
                : canSwap
                  ? "bg-green-500 text-white shadow-[0_14px_34px_-12px_rgba(74,222,128,0.8)] hover:-translate-y-0.5 hover:bg-green-400 active:translate-y-0 active:scale-[0.98]"
                  : "cursor-not-allowed bg-ink-700 text-ink-500"
          )}
        >
          {status === "swapping" ? (
            <>
              <Loader2 size={16} className="animate-spin" /> Swapping…
            </>
          ) : status === "done" ? (
            <>
              <Check size={16} /> Swapped
            </>
          ) : insufficient ? (
            `Insufficient ${from.ticker}`
          ) : amt <= 0 ? (
            "Enter an amount"
          ) : (
            `Swap ${from.ticker} for ${to.ticker}`
          )}
        </button>
      </div>
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-ink-400">{label}</span>
      <span className="font-bold tabular-nums text-ink-100">{children}</span>
    </div>
  );
}

function TokenField({
  label,
  token,
  amount,
  editable,
  onAmountChange,
  onMax,
  usd,
  insufficient,
  tokens,
  onPick,
}: {
  label: string;
  token: SwapToken;
  amount: string;
  editable: boolean;
  onAmountChange?: (v: string) => void;
  onMax?: () => void;
  usd: number;
  insufficient?: boolean;
  tokens: SwapToken[];
  onPick: (key: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-ink-800 p-3.5 transition-colors focus-within:border-green-400/40 hover:border-white/12">
      <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-ink-500">
        <span className="uppercase tracking-wide">{label}</span>
        <span className={cn(insufficient && "text-rose-400")}>
          Balance: {fmtToken(token.balance)}
          {editable && onMax && (
            <button
              type="button"
              onClick={onMax}
              className="ml-1.5 rounded bg-green-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-green-300 transition hover:bg-green-500/25"
            >
              MAX
            </button>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <TokenSelect token={token} tokens={tokens} onPick={onPick} />
        <input
          inputMode="decimal"
          value={amount}
          readOnly={!editable}
          onChange={(e) => {
            const v = e.target.value.replace(/[^0-9.]/g, "");
            onAmountChange?.(v);
          }}
          placeholder="0"
          aria-label={`${label} amount`}
          className={cn(
            "min-w-0 flex-1 bg-transparent text-right text-[26px] font-black tabular-nums text-white placeholder:text-ink-600 focus:outline-none",
            !editable && "text-ink-200"
          )}
        />
      </div>
      <div className="mt-1 flex justify-end text-[11px] text-ink-500">
        {usd > 0 ? fmtUsd(usd) : "$0"}
      </div>
    </div>
  );
}

function TokenSelect({
  token,
  tokens,
  onPick,
}: {
  token: SwapToken;
  tokens: SwapToken[];
  onPick: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const query = q.trim().toLowerCase();
  const list = query
    ? tokens.filter(
        (t) =>
          t.ticker.toLowerCase().includes(query) ||
          t.name.toLowerCase().includes(query)
      )
    : tokens;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setQ("");
        }}
        className="inline-flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-900 pl-1.5 pr-2.5 transition-all hover:-translate-y-px hover:border-green-400/45 active:scale-95"
      >
        <TokenAvatar token={token} />
        <span className="text-[14px] font-extrabold text-white">{token.ticker}</span>
        <ChevronDown size={15} className="text-ink-400" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-40 mt-2 w-64 overflow-hidden rounded-xl border border-ink-700 bg-ink-800 shadow-[0_20px_50px_-16px_rgba(0,0,0,0.85)]">
          <div className="border-b border-ink-700 p-2">
            <div className="flex h-9 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 focus-within:border-green-400/45">
              <Search size={13} className="shrink-0 text-ink-500" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search token"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-white placeholder:text-ink-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto p-1">
            {list.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12px] text-ink-500">No tokens.</div>
            ) : (
              list.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    onPick(t.key);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition hover:bg-white/[0.05]",
                    t.key === token.key && "bg-green-500/10"
                  )}
                >
                  <TokenAvatar token={t} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-extrabold text-white">{t.ticker}</div>
                    <div className="truncate text-[11px] text-ink-500">{t.name}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[11px] font-bold tabular-nums text-ink-200">
                      {fmtToken(t.balance)}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TokenAvatar({ token }: { token: SwapToken }) {
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-700 text-[15px] ring-1 ring-inset ring-white/10">
      {token.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={token.imageUrl} alt="" aria-hidden loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <span aria-hidden>{token.emoji}</span>
      )}
    </span>
  );
}
