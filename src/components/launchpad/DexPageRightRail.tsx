"use client";

// DexPageRightRail — the third column on /dex. Lifted from
// PredictionPageRightRail's chrome (rounded plate + ink-700 border
// + ink-900/60 backdrop) so the brand reads as one app, but with
// content tuned to a DEX surface:
//
//   • DEFAULT (no token pinned) — short copy onboarding + the
//     "Top movers" leaderboard (sigma-green for gainers, rose for
//     losers) so the right column always reads as inhabited.
//   • DETAIL (a token is pinned) — pinned token header (emoji +
//     name + price + 24h chip + socials), big sparkline chart,
//     SWAP interface (Buy/Sell tabs, SOL ⇆ token input with slippage
//     readout), and a small holder distribution row.
//
// The swap interface is a UI shell — fields are interactive but
// the "Swap" button is intentionally `disabled` until
// `useSigma.buy()` / `sell()` wire-up lands. The "Coming soon"
// chip on the swap row makes that visible to the user so the
// button isn't read as broken.

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  ExternalLink,
  Globe2,
  Loader2,
  Send,
  Star,
  Twitter,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isValidMintParam } from "@/lib/launchpad/mintParam";
import { NoWalletError, TxError } from "@/lib/solana/useSigma";
import { useTokenTrade } from "@/lib/solana/useTokenTrade";
import { useReferrerWallet } from "@/lib/solana/useReferrerWallet";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { useTokenChart } from "@/lib/launchpad/useTokenChart";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import { DEFAULT_SLIPPAGE_PCT } from "@/lib/trading/slippage";

export interface DexPageRightRailProps {
  selectedToken: FakeSigmaLaunch | null;
  /** All loaded tokens — used to render the "Top movers" leaderboard
   *  in DEFAULT mode and a quick "Other live launches" rail below
   *  the swap surface in DETAIL mode. */
  allTokens: FakeSigmaLaunch[];
  onClearSelection: () => void;
  onSelectToken: (mint: string) => void;
}

export function DexPageRightRail({
  selectedToken,
  allTokens,
  onClearSelection,
  onSelectToken,
}: DexPageRightRailProps) {
  if (selectedToken) {
    return (
      // w-full min-w-0: the rail is a flex item of a fixed-width column; at
      // min-width:auto its content (a long creator line) pushed it ~27 px
      // past that column and the drawer clipped the close X and chips.
      <div className="h-full w-full min-w-0 flex flex-col gap-3">
        {/* Header detail (price + chart + socials). */}
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
          <PinnedTokenSection
            token={selectedToken}
            onClearSelection={onClearSelection}
          />
        </div>
        {/* Swap interface (Buy/Sell tabs). */}
        <div className="shrink-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden">
          <SwapSection token={selectedToken} />
        </div>
        {/* Other launches — keeps the rail's bottom inhabited and
            gives the user one-click jumps between tokens without
            scrolling the middle column. */}
        <div className="flex-1 min-h-0 rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm overflow-hidden flex flex-col">
          <OtherLaunchesSection
            tokens={allTokens}
            currentMint={selectedToken.mint}
            onSelect={onSelectToken}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="h-full w-full min-w-0 flex flex-col gap-3">
      <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl border border-ink-700 bg-ink-900/60 backdrop-blur-sm">
        <DefaultModeContent
          tokens={allTokens}
          onSelectToken={onSelectToken}
        />
      </div>
    </div>
  );
}

/* ── DETAIL — pinned token detail ─────────────────────────────── */

/** A real row's `creator` is the creator WALLET (serializeForCard), not a
 *  handle: a wallet reads as a short address with no @; a fixture's creator
 *  is its handle and keeps the @. */
function creatorLabel(creator: string): string {
  // serializeForCard's "anon" is no creator — not a handle (entryToTv2Token
  // reads it the same way), so it never gets an @.
  const bare = creator.replace(/^@/, "");
  if (!bare || bare === "anon") return "anon";
  if (isValidMintParam(creator)) return `${creator.slice(0, 4)}…${creator.slice(-4)}`;
  return `@${bare}`;
}

function PinnedTokenSection({
  token,
  onClearSelection,
}: {
  token: FakeSigmaLaunch;
  onClearSelection: () => void;
}) {
  const up = token.change24h >= 0;
  // Favorites — same hook the table uses, so the star here and the
  // star on the table row stay in lockstep via the SYNC_EVENT
  // broadcast.
  const favorites = useLocalFavorites();
  const starred = favorites.has(token.mint);
  // Live chart data from /api/launchpad/[mint]/chart, polling every
  // 30s. Falls back to the procedural `token.chartSeries` from the
  // card data when the live series hasn't arrived yet (first paint,
  // network error, or no trades on this token yet).
  const live = useTokenChart({
    mint: token.mint,
    range: "24h",
    points: 64,
  });
  const sparkline = useMemo(() => {
    const pts =
      live.priceSeries.length >= 2
        ? live.priceSeries
        : token.chartSeries && token.chartSeries.length >= 2
          ? token.chartSeries
          : null;
    if (!pts) return null;
    const w = 300;
    const h = 80;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const range = Math.max(0.0001, max - min);
    const stepX = w / (pts.length - 1);
    const coords = pts.map((p, i) => {
      const x = i * stepX;
      const y = h - ((p - min) / range) * h;
      return [x, y] as const;
    });
    const line = coords
      .map(([x, y], i) => (i === 0 ? `M ${x} ${y}` : `L ${x} ${y}`))
      .join(" ");
    const area = `${line} L ${w} ${h} L 0 ${h} Z`;
    return { line, area, w, h };
  }, [live.priceSeries, token.chartSeries]);

  return (
    <div className="p-4 space-y-3">
      {/* Top row — emoji + ticker + creator on the left, close on right. */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={cn(
              "inline-flex items-center justify-center h-10 w-10 rounded-xl border bg-black/55 backdrop-blur-md shrink-0 text-[22px]",
              up ? "border-green-400/45" : "border-rose-400/45"
            )}
            aria-hidden
          >
            {token.emoji}
          </span>
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <h2 className="text-[15px] font-extrabold text-white truncate">
                {token.name}
              </h2>
              <span className="text-[10px] font-bold uppercase tracking-wider text-ink-300">
                ${token.ticker}
              </span>
            </div>
            <p className="text-[10px] text-ink-400 leading-tight truncate">
              by {creatorLabel(token.creator)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {/* Star — toggles the token in/out of the favorites set.
              Same hook backs the table-row star so the two stay in
              sync without prop-drilling. */}
          <button
            type="button"
            onClick={() => favorites.toggle(token.mint)}
            aria-label={
              starred
                ? `Remove ${token.ticker} from favorites`
                : `Add ${token.ticker} to favorites`
            }
            title={starred ? "Unfavorite" : "Favorite"}
            className={cn(
              "h-7 w-7 rounded-full inline-flex items-center justify-center border transition",
              starred
                ? "bg-yellow-500/15 border-yellow-400/55 text-yellow-300 hover:bg-yellow-500/25"
                : "bg-white/5 border-white/15 text-ink-200 hover:bg-white/10 hover:text-white"
            )}
          >
            <Star size={13} fill={starred ? "currentColor" : "none"} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            aria-label="Unpin token"
            title="Unpin"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-white/5 border border-white/15 text-ink-200 hover:bg-white/10 hover:text-white transition"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Big price readout + 24h change. */}
      <div className="flex items-end justify-between gap-3">
        <div>
          <div
            className={cn(
              "text-[32px] font-extrabold tabular-nums leading-none",
              up ? "text-green-300" : "text-rose-300"
            )}
            style={{
              textShadow: up
                ? "0 0 18px rgba(74,222,128,0.45)"
                : "0 0 18px rgba(251,113,133,0.45)",
            }}
          >
            {formatPrice(token.priceUsd)}
          </div>
          <div className="mt-1 text-[10px] text-ink-400 tabular-nums">
            ${formatCompact(token.marketCapUsd)} mcap · $
            {formatCompact(token.volumeUsd24h)} 24h vol
          </div>
        </div>
        <div
          className={cn(
            "text-[14px] font-extrabold tabular-nums px-2.5 py-1 rounded-full border",
            up
              ? "bg-green-500/15 border-green-400/45 text-green-200"
              : "bg-rose-500/15 border-rose-400/45 text-rose-200"
          )}
        >
          {up ? "+" : ""}
          {token.change24h.toFixed(1)}%
        </div>
      </div>

      {/* Sparkline chart — bigger than the cue-card variant. Full
          width, ~80px tall, area under the line gradient-fades to
          transparent. */}
      {sparkline && (
        <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-2">
          <svg
            viewBox={`0 0 ${sparkline.w} ${sparkline.h}`}
            preserveAspectRatio="none"
            className="w-full h-[80px]"
          >
            <defs>
              <linearGradient
                id={`rail-spark-${token.mint}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0.45"
                />
                <stop
                  offset="100%"
                  stopColor={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>
            <path d={sparkline.area} fill={`url(#rail-spark-${token.mint})`} />
            <path
              d={sparkline.line}
              fill="none"
              stroke={up ? "rgb(74,222,128)" : "rgb(251,113,133)"}
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}

      <p className="text-[11px] text-ink-300 leading-snug">{token.tagline}</p>

      {/* Socials — small icon row. Each present social renders as
          its own pill; missing ones simply hide. */}
      {token.socials && (
        <div className="flex flex-wrap items-center gap-1.5">
          {token.socials.twitter && (
            <a
              href={token.socials.twitter}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
            >
              <Twitter size={10} />
              Twitter
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
          {token.socials.telegram && (
            <a
              href={token.socials.telegram}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
            >
              <Send size={10} />
              Telegram
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
          {token.socials.website && (
            <a
              href={token.socials.website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2 h-6 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-ink-200 hover:bg-white/10 hover:text-white transition"
            >
              <Globe2 size={10} />
              Website
              <ExternalLink size={8} className="opacity-70" />
            </a>
          )}
        </div>
      )}

      {/* Mint address — copy-to-clipboard. Sigma-suffixed mints are
          a visual marker that the token launched on our launchpad,
          so showing them in full (not truncated) is intentional. */}
      <MintRow mint={token.mint} />
    </div>
  );
}

function MintRow({ mint }: { mint: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(mint).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      },
      () => {}
    );
  }
  // Truncate the middle so the sigma suffix stays visible — it's the
  // "this token was launched on Sigma" trust signal.
  const display = `${mint.slice(0, 6)}…${mint.slice(-5)}`;
  return (
    <button
      type="button"
      onClick={copy}
      className="w-full text-left text-[10px] font-mono text-ink-300 bg-ink-950/60 border border-ink-700 rounded-lg px-2 py-1.5 flex items-center justify-between gap-2 hover:bg-ink-900 hover:text-white transition"
      title="Click to copy mint address"
    >
      <span className="truncate">{display}</span>
      <span className="text-ink-500">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/* ── SWAP — Buy/Sell tabs + amount input + slippage readout ──── */

function SwapSection({ token }: { token: FakeSigmaLaunch }) {
  // Routes curve ↔ AMM by token.phase — graduated tokens trade on the DEX.
  const trade = useTokenTrade(token);
  // Referral payout wallet (?ref= link or signup referrer) — AMM swaps only.
  const referrer = useReferrerWallet();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  // Input amount as a string so users can type "0." without React
  // clamping it to "0" mid-keystroke.
  const [amount, setAmount] = useState("");
  const numeric = Number(amount);
  const validInput = amount !== "" && Number.isFinite(numeric) && numeric > 0;

  // Rough preview math — converts SOL → token at the displayed price.
  // The on-chain bonding-curve quote is the real source of truth at
  // fill time; this preview just gives users a number to anchor the
  // swap row against. We tell them as much in the footer.
  const { price: solUsd } = useSolUsd();
  // USD-first (founder 2026-08-23): buy-side entry is DOLLARS and the
  // sell-side receive row previews DOLLARS — neither needs the oracle;
  // only the on-chain SOL leg does, at submit.
  const previewOut = useMemo(() => {
    if (!validInput) return null;
    if (side === "buy") return numeric / token.priceUsd; // $ in → tokens out
    return numeric * token.priceUsd; // tokens in → $ out
  }, [side, numeric, token.priceUsd, validInput]);

  const SLIPPAGE_DEFAULT = DEFAULT_SLIPPAGE_PCT;
  const [slippage, setSlippage] = useState<number>(SLIPPAGE_DEFAULT);

  // Submit state — drives the CTA's busy spinner + the success/error
  // banners. Reset on side switch so a successful buy doesn't carry
  // its success banner into a subsequent sell.
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<{
    side: "buy" | "sell";
    signature: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSuccess(null);
    setError(null);
  }, [side, token.mint]);

  async function handleSwap() {
    if (!validInput) return;
    if (!trade.configured) {
      setError(
        `DEX not configured in this environment. Set ${trade.missingEnvKeys.join(
          ", "
        )} in .env, then restart.`
      );
      return;
    }
    // Wallet gate — clicking the disabled CTA pops the connect flow
    // and bails. User re-clicks once the wallet shows up.
    if (!trade.ready) {
      try {
        await trade.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      // useTokenTrade routes curve ↔ AMM by token.phase and owns the quote +
      // min-out. Buy entry is DOLLARS → sized to SOL at the live rate
      // (fail closed). The sell side moves a TOKEN amount (6 decimals).
      let result;
      if (side === "buy") {
        if (solUsd == null || solUsd <= 0) {
          setError("Live price unavailable — try again in a moment.");
          return;
        }
        result = await trade.buy(numeric / solUsd, slippage, { referrer });
      } else {
        const tokensRaw = BigInt(Math.round(numeric * 10 ** 6));
        result = await trade.sell(tokensRaw, slippage, { referrer });
      }
      setSuccess({ side, signature: result.signature });
      setAmount("");
    } catch (e) {
      // NoWalletError can land if the bridge published null between
      // the connect step and the actual call. TxError carries the
      // failure code from the program / RPC.
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Swap failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="p-3.5 space-y-3">
      {/* Buy / Sell segmented control. */}
      <div className="relative inline-flex w-full p-0.5 rounded-lg bg-ink-950 border border-ink-700">
        {(["buy", "sell"] as const).map((s) => {
          const selected = side === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              className={cn(
                "flex-1 h-8 rounded text-[11px] font-extrabold uppercase tracking-wider transition",
                selected
                  ? s === "buy"
                    ? "bg-green-500/85 text-black"
                    : "bg-rose-500/85 text-white"
                  : "text-ink-300 hover:text-white"
              )}
            >
              {s === "buy" ? "Buy" : "Sell"}
            </button>
          );
        })}
      </div>

      {/* Pay (top) ⇄ Receive (bottom) — mimics Jupiter / Birdeye's
          two-row swap input pattern. ArrowDownUp button between
          them flips the side for users who want the "I want X
          tokens" flow instead of "I have Y SOL". */}
      <div className="space-y-1.5">
        <SwapRow
          label={side === "buy" ? "You pay" : "You sell"}
          symbol={side === "buy" ? "USD" : token.ticker}
          emoji={side === "buy" ? "$" : token.emoji}
          value={amount}
          onChange={setAmount}
          editable
        />
        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => setSide(side === "buy" ? "sell" : "buy")}
            aria-label="Flip swap direction"
            className="h-7 w-7 rounded-full inline-flex items-center justify-center bg-ink-800 border border-ink-700 text-ink-300 hover:text-white hover:border-white/30 transition -my-1 z-10"
          >
            <ArrowDownUp size={12} />
          </button>
        </div>
        <SwapRow
          label={side === "buy" ? "You receive" : "You receive"}
          symbol={side === "buy" ? token.ticker : "USD"}
          emoji={side === "buy" ? token.emoji : "$"}
          value={
            previewOut == null
              ? ""
              : previewOut < 1
                ? previewOut.toFixed(4)
                : previewOut.toFixed(2)
          }
          onChange={() => {
            /* read-only */
          }}
          editable={false}
        />
      </div>

      {/* Slippage row — three presets + custom. Compact pill row.
          The selected % becomes the on-chain min_tokens_out /
          min_sol_out guard: quote × (1 − slippage) at submit time. */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase font-extrabold tracking-wider text-ink-300">
          Slippage
        </span>
        <div className="inline-flex p-0.5 rounded-lg bg-ink-950 border border-ink-700">
          {[0.5, 1, 2].map((s) => {
            const selected = slippage === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSlippage(s)}
                className={cn(
                  "px-2 h-6 rounded text-[10px] font-extrabold tabular-nums transition",
                  selected
                    ? "bg-white text-black"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {s}%
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200 font-bold">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-3 py-2 text-[11px] text-green-200 font-bold space-y-0.5">
          <div className="inline-flex items-center gap-1.5">
            <Check size={12} />
            {success.side === "buy" ? "Bought" : "Sold"} {token.ticker}.
          </div>
          <div className="text-[10px] font-mono text-green-100/90 break-all">
            tx: {success.signature.slice(0, 24)}…
          </div>
        </div>
      )}

      {/* Primary swap CTA. Four-state: not-configured → amber chip,
          not-ready → blue connect prompt, ready+valid → green/rose
          by side, busy → spinner. */}
      <button
        type="button"
        onClick={handleSwap}
        disabled={!validInput || submitting || !trade.configured}
        className={cn(
          "w-full h-11 rounded-xl text-[13px] font-extrabold uppercase tracking-wider transition-all duration-150 inline-flex items-center justify-center gap-1.5 active:scale-[0.97]",
          submitting
            ? "bg-ink-800 text-ink-500 cursor-not-allowed border border-ink-700"
            : !trade.configured
              ? "bg-amber-500/15 border border-amber-400/55 text-amber-200 cursor-not-allowed"
              : !validInput
                ? "bg-ink-800 text-ink-500 cursor-not-allowed border border-ink-700"
                : !trade.ready
                  ? "bg-blue-500 hover:bg-blue-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(59,130,246,0.55)]"
                  : side === "buy"
                    ? "bg-green-500 hover:bg-green-400 text-black hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(74,222,128,0.55)]"
                    : "bg-rose-500 hover:bg-rose-400 text-white hover:-translate-y-px shadow-[0_8px_24px_-10px_rgba(244,63,94,0.55)]"
        )}
      >
        {submitting ? (
          <>
            <Loader2 size={14} className="animate-spin" />
            Sending tx…
          </>
        ) : !trade.configured ? (
          <>DEX not configured</>
        ) : !trade.ready ? (
          <>
            <Wallet size={14} />
            Connect Sigma wallet
          </>
        ) : (
          <>{side === "buy" ? `Buy ${token.ticker}` : `Sell ${token.ticker}`}</>
        )}
      </button>
      <p className="text-[10px] text-ink-500 text-center leading-snug">
        Final fill is the live bonding-curve quote on-chain; the
        preview is approximate. Your slippage % sets the on-chain
        minimum-out guard.
      </p>
    </div>
  );
}

function SwapRow({
  label,
  symbol,
  emoji,
  value,
  onChange,
  editable,
}: {
  label: string;
  symbol: string;
  emoji: string;
  value: string;
  onChange: (v: string) => void;
  editable: boolean;
}) {
  return (
    <div className="rounded-xl bg-ink-950 border border-ink-700 p-2.5 flex items-center justify-between gap-2 focus-within:border-white/30 transition-colors">
      <div className="min-w-0 flex-1">
        <div className="text-[9px] uppercase font-extrabold tracking-wider text-ink-400 mb-0.5">
          {label}
        </div>
        <input
          inputMode="decimal"
          placeholder="0.0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          readOnly={!editable}
          className="w-full bg-transparent text-[18px] font-extrabold tabular-nums text-white focus:outline-none placeholder:text-ink-600"
        />
      </div>
      <span className="inline-flex items-center gap-1.5 shrink-0 px-2 h-7 rounded-full bg-ink-800 border border-white/10 text-[11px] font-bold text-white">
        <span className="text-[13px] leading-none">{emoji}</span>
        {symbol}
      </span>
    </div>
  );
}

/* ── OTHER LAUNCHES — bottom rail in DETAIL mode ─────────────── */

function OtherLaunchesSection({
  tokens,
  currentMint,
  onSelect,
}: {
  tokens: FakeSigmaLaunch[];
  currentMint: string;
  onSelect: (mint: string) => void;
}) {
  const rest = tokens.filter((t) => t.mint !== currentMint).slice(0, 6);
  if (rest.length === 0) return null;
  return (
    <div className="flex flex-col h-full">
      <header className="px-3.5 pt-3 pb-1.5">
        <h3 className="text-[10px] uppercase font-extrabold tracking-wider text-white/85">
          Other live launches
        </h3>
      </header>
      <ul className="flex-1 overflow-y-auto px-1.5 pb-2 space-y-0.5">
        {rest.map((t) => {
          const up = t.change24h >= 0;
          return (
            <li key={t.mint}>
              <button
                type="button"
                onClick={() => onSelect(t.mint)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/5 transition text-left"
              >
                <span className="text-[16px] leading-none shrink-0">
                  {t.emoji}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[11px] font-bold text-white truncate">
                    {t.ticker}
                  </span>
                  <span className="block text-[9px] text-ink-400 tabular-nums">
                    ${formatCompact(t.marketCapUsd)}
                  </span>
                </span>
                <span
                  className={cn(
                    "text-[10px] font-extrabold tabular-nums",
                    up ? "text-green-300" : "text-rose-300"
                  )}
                >
                  {up ? "+" : ""}
                  {t.change24h.toFixed(1)}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ── DEFAULT — Top movers leaderboard ────────────────────────── */

function DefaultModeContent({
  tokens,
  onSelectToken,
}: {
  tokens: FakeSigmaLaunch[];
  onSelectToken: (mint: string) => void;
}) {
  // Sort by absolute 24h change so both blowups (gainers) and
  // breakdowns (losers) surface. Sign-aware to keep the gradient
  // direction obvious in the row.
  const movers = useMemo(
    () =>
      [...tokens]
        .sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))
        .slice(0, 6),
    [tokens]
  );
  const totalHolders = tokens.reduce((s, t) => s + t.holders, 0);
  const totalVol = tokens.reduce((s, t) => s + t.volumeUsd24h, 0);

  return (
    <div className="p-4 space-y-4">
      <header className="space-y-1">
        <h2 className="text-[16px] font-extrabold text-white leading-tight">
          Top movers — 24h
        </h2>
        <p className="text-[11px] text-ink-400 leading-snug">
          Biggest absolute price moves across the Sigma launchpad.
        </p>
      </header>

      <ul className="space-y-1">
        {movers.map((t, i) => {
          const up = t.change24h >= 0;
          return (
            <li key={t.mint}>
              <button
                type="button"
                onClick={() => onSelectToken(t.mint)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-white/5 transition text-left"
              >
                <span className="text-[10px] text-ink-500 tabular-nums w-3">
                  {i + 1}
                </span>
                <span
                  className={cn(
                    "h-7 w-7 rounded-md inline-flex items-center justify-center text-[14px] bg-ink-800 shrink-0 ring-1",
                    up ? "ring-green-400/55" : "ring-rose-400/55"
                  )}
                >
                  {t.emoji}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[12px] font-bold text-white truncate">
                    ${t.ticker}
                  </span>
                  <span className="block text-[9px] text-ink-400 tabular-nums">
                    ${formatCompact(t.marketCapUsd)} mcap
                  </span>
                </span>
                <span
                  className={cn(
                    "text-[11px] font-extrabold tabular-nums",
                    up ? "text-green-300" : "text-rose-300"
                  )}
                  style={{
                    textShadow: up
                      ? "0 0 6px rgba(74,222,128,0.4)"
                      : "0 0 6px rgba(251,113,133,0.4)",
                  }}
                >
                  {up ? "+" : ""}
                  {t.change24h.toFixed(1)}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="space-y-1.5">
        <h3 className="inline-flex items-center gap-1.5 text-[10px] uppercase font-extrabold tracking-wider text-white/85">
          <Users size={12} /> Launchpad activity
        </h3>
        <div className="space-y-1">
          <Stat
            label="Live launches"
            value={`${tokens.length}`}
          />
          <Stat
            label="Total holders"
            value={formatCompact(totalHolders)}
          />
          <Stat
            label="24h volume"
            value={`$${formatCompact(totalVol)}`}
          />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[12px]">
      <span className="text-ink-400">{label}</span>
      <span className="font-bold text-white tabular-nums">{value}</span>
    </div>
  );
}

/* ── helpers ───────────────────────────────────────────────── */

function formatPrice(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n < 0.0001) return `$${n.toExponential(2)}`;
  if (n < 0.01) return `$${n.toFixed(6)}`;
  if (n < 1) return `$${n.toFixed(4)}`;
  if (n < 100) return `$${n.toFixed(2)}`;
  return `$${formatCompact(n)}`;
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toFixed(0);
}
