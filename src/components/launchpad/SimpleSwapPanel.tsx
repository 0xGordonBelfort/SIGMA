"use client";

// SimpleSwapPanel — Pump.fun-style simplified swap surface.
// Used in two places that share the same look:
//   1. LaunchDetailModal companion side panel (bottom 40%)
//   2. SharedLaunchRightRail pinned-token section (under the
//      compact chart in the right column)
//
// Layout:
//   • Buy / Sell pill toggle at the top
//   • Big centered $0 amount display (44px $ + 64px number),
//     borderless, with a USD/USDC/SOL cycle toggle
//   • Borderless preset chip row + a settings cog
//   • Drag/purchase slider with a green/rose gradient track
//   • Big bright green CTA: "Connect wallet to trade" when
//     disconnected; otherwise "Place trade" / "Sell {ticker}"
//   • Sigma brand mark (Σ + SIGMA) bottom-right, full opacity

import { useEffect, useState } from "react";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { ChevronsUpDown, Settings, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { NoWalletError, TxError, useSigma } from "@/lib/solana/useSigma";
import { applySlippage } from "@/lib/solana/marketDecode";
import { getActivePreset } from "@/lib/launchpad/tradePresets";
import { useSolUsd } from "@/lib/launchpad/useSolUsd";
import { TokenGraphic } from "./TokenGraphic";
import type { FakeSigmaLaunch } from "./fakeLaunches";

type SwapCurrency = "USD" | "USDC" | "SOL";
const CURRENCY_CYCLE: Record<SwapCurrency, SwapCurrency> = {
  USD: "USDC",
  USDC: "SOL",
  SOL: "USD",
};

// Brighter "active" green used when the swap is following a DEX
// selection (vs the standard green-500 for the resident token).
// Exported so the DEX detail's "Trade" CTA can light up in the SAME
// green when it points the panel here — action + result read cohesively.
export const ACTIVE_GREEN = "#6EE7A0";

export function SimpleSwapPanel({
  launch,
  compact = false,
  highlight = false,
}: {
  launch: FakeSigmaLaunch;
  /** Compact mode tightens outer padding, vertical gap between
   *  sections, and the sigma-mark top-padding. Used by the
   *  right-rail pinned-token surface where the chat panel
   *  below competes with the swap for vertical room. The
   *  expanded LaunchDetailModal companion panel uses
   *  compact=false (default) where there's no neighbor
   *  fighting for height. */
  compact?: boolean;
  /** Brighter "active" green theme — used when this swap is following a
   *  DEX selection (vs the modal's resident token). */
  highlight?: boolean;
}) {
  const sigma = useSigma();
  // Live SOL/USD from the shared oracle hook — null until first load.
  // USD/USDC-denominated submits fail closed (inline error) while null.
  const { price: solUsd } = useSolUsd();
  const isPresale = launch.kind === "max" && launch.phase === "presale";
  const [side, setSide] = useState<"buy" | "sell">("buy");
  // Currency defaults to USD per the reference design — the
  // user always sees $0 first and can cycle to USDC or SOL via
  // the chevron toggle next to the unit chip.
  const [currency, setCurrency] = useState<SwapCurrency>("USD");
  const [amount, setAmount] = useState("");
  const numeric = Number(amount);
  const valid = amount !== "" && Number.isFinite(numeric) && numeric > 0;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Reset whenever the user pins a different launch so prior
  // input doesn't bleed forward.
  useEffect(() => {
    setAmount("");
    setError(null);
    setSuccess(null);
  }, [launch.mint]);

  // Convert the current-currency value to SOL for the on-chain
  // calls. USD/USDC both divide by the live SOL→USD rate; null when
  // the oracle hasn't loaded (callers surface an inline error).
  function toSol(value: number): number | null {
    if (currency === "SOL") return value;
    if (solUsd === null || solUsd <= 0) return null;
    return value / solUsd;
  }

  // Slider max + preset chips swap by currency. Presale caps
  // are tighter than live ones. USD/USDC caps at $20K so the
  // drag bar tops out at a "normal" buy; switching to SOL
  // opens the lane up to 1000 SOL (~$150K) for users who want
  // to go bigger via the drag bar.
  const maxSol = isPresale ? 10 : 1000;
  const maxUsd = isPresale ? 1500 : 20000;
  const max = currency === "SOL" ? maxSol : maxUsd;
  const sliderStep = currency === "SOL" ? 0.05 : 1;
  const presets: number[] =
    currency === "SOL"
      ? isPresale
        ? [0.5, 1, 5]
        : [0.1, 0.5, 1]
      : isPresale
        ? [50, 250, 1000]
        : [25, 100, 250];

  // Cycle: USD → USDC → SOL → USD. Clears the typed amount so
  // we don't accidentally interpret a USD figure as SOL.
  function cycleCurrency() {
    setCurrency((c) => CURRENCY_CYCLE[c]);
    setAmount("");
  }

  async function handleSubmit() {
    if (!sigma.ready) {
      try {
        await sigma.connect();
      } catch (e) {
        setError(
          e instanceof Error
            ? `Wallet connect failed: ${e.message}`
            : "Wallet connect failed."
        );
      }
      return;
    }
    if (!valid) return;
    if (!sigma.configured) {
      setError(
        `Launchpad not configured (${sigma.missingEnvKeys.join(", ")}).`
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const mintPubkey = new PublicKey(launch.mint);

      // Whitelist-Only Bonding Curve gate — refuse a buy when the
      // connected wallet's @handle isn't on this coin's allowlist. The
      // check is a no-op for non-gated launches (returns allowed:true).
      // Note: a product-layer gate only; see /api/launchpad/whitelist/
      // check for the on-chain enforcement caveat.
      if (side === "buy" && sigma.walletAddress) {
        const gate = await checkWhitelist(launch.mint, sigma.walletAddress);
        if (!gate.allowed) {
          setError(gate.reason || "This coin's bonding curve is whitelist-only.");
          setSubmitting(false);
          return;
        }
      }

      // Both sides need the typed currency amount as SOL. Fails closed
      // when USD/USDC is selected and the oracle hasn't loaded.
      const solValue = toSol(numeric);
      if (solValue === null) {
        setError(
          "SOL/USD price unavailable — try again in a moment or switch the input to SOL."
        );
        return;
      }
      const slippagePct = getActivePreset().slippagePct;

      let result;
      if (side === "buy") {
        // Slippage guard from the active trade preset — quoted at
        // current reserves, passed on-chain as min_tokens_out. A
        // presale contribution has no tokens-out leg, so no quote.
        let minTokensOut = 0n;
        if (!isPresale) {
          const quote = await sigma.quoteBuy(mintPubkey, solValue);
          minTokensOut = applySlippage(quote, slippagePct);
        }
        result = await sigma.buy(mintPubkey, solValue, { minTokensOut });
      } else {
        // The typed amount is CURRENCY-denominated (USD/USDC/SOL), not
        // tokens. Convert value → raw token amount at the live curve
        // spot price (virtual reserves ratio): tokens = lamports × vt/vs.
        const market = await sigma.fetchMarket(mintPubkey);
        if (!market || market.virtualSol <= 0n) {
          setError("No live on-chain market for this token yet.");
          return;
        }
        const lamportsTarget = BigInt(
          Math.round(solValue * LAMPORTS_PER_SOL)
        );
        const tokensRaw =
          (lamportsTarget * market.virtualToken) / market.virtualSol;
        if (tokensRaw <= 0n) {
          setError("Amount too small to sell.");
          return;
        }
        const quote = await sigma.quoteSell(mintPubkey, tokensRaw);
        const minSolOut = applySlippage(quote, slippagePct);
        result = await sigma.sell(mintPubkey, tokensRaw, { minSolOut });
      }
      setSuccess(result.signature);
      setAmount("");
    } catch (e) {
      if (e instanceof NoWalletError) {
        setError("Wallet not ready. Reconnect and try again.");
      } else if (e instanceof TxError) {
        setError(`${e.code}: ${e.message}`);
      } else {
        setError(e instanceof Error ? e.message : "Submit failed.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const ctaLabel = !sigma.ready
    ? "Connect wallet to trade"
    : submitting
      ? "Sending tx…"
      : side === "buy"
        ? isPresale
          ? "Contribute"
          : "Place trade"
        : `Sell ${launch.ticker}`;
  const ctaDisabled = sigma.ready && (!valid || submitting);

  // Prefix glyph for the big display: $ for USD/USDC, ◎ for SOL.
  const prefix = currency === "SOL" ? "◎" : "$";
  // Display value — "0" placeholder when empty, otherwise the
  // user's typed amount. Always rendered as a span (no input
  // chrome) since the input field sits invisibly behind it.
  const display = amount === "" ? "0" : amount;

  // Slider track gradient fill — green when buying, rose when
  // selling. Same linear-gradient trick the old action panel
  // used (browsers don't fill range tracks by default).
  const sliderPct = Math.max(
    0,
    Math.min(100, ((numeric || 0) / max) * 100)
  );
  const fillColor =
    side === "buy"
      ? highlight
        ? ACTIVE_GREEN
        : "rgb(74,222,128)"
      : "rgb(251,113,133)";
  const trackColor = "rgba(255,255,255,0.10)";
  // The green CTA / Buy toggle adopt the brighter active green when the
  // swap is following a DEX selection.
  const ctaIsGreen = !ctaDisabled && (!sigma.ready || side === "buy");

  return (
    <div
      className={cn(
        "h-full flex flex-col",
        compact ? "p-3 space-y-2" : "p-4 space-y-3"
      )}
    >
      {/* Buy / Sell toggle pill */}
      <div
        role="tablist"
        aria-label="Trade side"
        className="grid grid-cols-2 p-0.5 rounded-full bg-ink-950 border border-ink-700"
      >
        <button
          type="button"
          role="tab"
          aria-selected={side === "buy"}
          onClick={() => setSide("buy")}
          className={cn(
            "h-8 rounded-full text-[12px] font-extrabold uppercase tracking-wider transition",
            side === "buy"
              ? "bg-green-500 text-black shadow-[0_4px_16px_-6px_rgba(74,222,128,0.6)]"
              : "text-ink-400 hover:text-white"
          )}
          style={
            side === "buy" && highlight
              ? { backgroundColor: ACTIVE_GREEN }
              : undefined
          }
        >
          Buy
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={side === "sell"}
          onClick={() => setSide("sell")}
          className={cn(
            "h-8 rounded-full text-[12px] font-extrabold uppercase tracking-wider transition",
            side === "sell"
              ? "bg-rose-500 text-white shadow-[0_4px_16px_-6px_rgba(251,113,133,0.6)]"
              : "text-ink-400 hover:text-white"
          )}
        >
          Sell
        </button>
      </div>

      {/* Borderless amount display + currency toggle */}
      <label
        className={cn(
          "relative block rounded-2xl bg-ink-950 px-3 cursor-text",
          compact ? "py-2" : "py-3"
        )}
      >
        <div className="flex items-center justify-center gap-2">
          <span
            className={cn(
              "text-[44px] leading-none font-extrabold tabular-nums",
              amount === "" ? "text-ink-500" : "text-white"
            )}
          >
            {prefix}
          </span>
          <span
            className={cn(
              "text-[64px] leading-none font-extrabold tabular-nums",
              amount === "" ? "text-ink-500" : "text-white"
            )}
          >
            {display}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              cycleCurrency();
            }}
            aria-label={`Switch currency (current: ${currency})`}
            title={`Switch currency · ${currency}`}
            className="ml-2 inline-flex items-center gap-1 text-[11px] font-extrabold uppercase tracking-wider text-ink-400 hover:text-white transition"
          >
            {currency}
            <ChevronsUpDown size={11} />
          </button>
        </div>
        {/* Hidden input — keeps form semantics + keyboard input
            working while the visible display is purely the
            decorative big number above. */}
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Amount"
          className="absolute inset-0 w-full h-full bg-transparent text-transparent caret-transparent focus:outline-none"
        />
      </label>

      {/* Borderless preset chips + settings cog */}
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-3">
          {presets.map((amt) => {
            const selected = amount === String(amt);
            const label =
              currency === "SOL" ? `${amt}` : `$${amt}`;
            return (
              <button
                key={amt}
                type="button"
                onClick={() => setAmount(String(amt))}
                className={cn(
                  "text-[13px] font-extrabold tabular-nums transition active:scale-[0.97]",
                  selected
                    ? "text-white"
                    : "text-ink-300 hover:text-white"
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="Trade settings"
          title="Trade settings"
          className="h-7 w-7 inline-flex items-center justify-center rounded-full text-ink-400 hover:text-white hover:bg-white/[0.06] transition"
        >
          <Settings size={14} />
        </button>
      </div>

      {/* Drag/purchase slider */}
      <div className="px-1">
        <input
          type="range"
          min={0}
          max={max}
          step={sliderStep}
          value={Math.min(max, Math.max(0, numeric || 0))}
          onChange={(e) => setAmount(e.target.value)}
          aria-label={`Amount in ${currency}`}
          className={cn(
            "w-full h-1.5 rounded-full appearance-none cursor-pointer",
            "[&::-webkit-slider-thumb]:appearance-none",
            "[&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4",
            "[&::-webkit-slider-thumb]:rounded-full",
            "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-black",
            "[&::-webkit-slider-thumb]:shadow-[0_0_8px_-2px_currentColor]",
            "[&::-webkit-slider-thumb]:transition-transform",
            "[&::-webkit-slider-thumb]:hover:scale-110",
            "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4",
            "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2",
            "[&::-moz-range-thumb]:border-black",
            side === "buy"
              ? "[&::-webkit-slider-thumb]:bg-green-400 [&::-moz-range-thumb]:bg-green-400 text-green-400"
              : "[&::-webkit-slider-thumb]:bg-rose-400 [&::-moz-range-thumb]:bg-rose-400 text-rose-400"
          )}
          style={{
            background: `linear-gradient(to right, ${fillColor} 0%, ${fillColor} ${sliderPct}%, ${trackColor} ${sliderPct}%, ${trackColor} 100%)`,
          }}
        />
      </div>

      {/* Inline status banners */}
      {error && (
        <div className="rounded-lg border border-rose-400/45 bg-rose-500/10 px-2.5 py-1.5 text-[10px] text-rose-200 font-bold">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-green-400/55 bg-green-500/15 px-2.5 py-1.5 text-[10px] text-green-200 font-bold font-mono break-all">
          tx: {success.slice(0, 24)}…
        </div>
      )}

      {/* CTA — pushed to the bottom via mt-auto */}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={ctaDisabled}
        className={cn(
          "mt-auto w-full rounded-xl text-[13px] font-extrabold tracking-wider transition-all duration-150 active:scale-[0.98] inline-flex items-center justify-center gap-2",
          compact ? "h-11" : "h-12",
          ctaDisabled
            ? "bg-ink-800 text-ink-500 cursor-not-allowed border border-ink-700"
            : !sigma.ready
              ? "bg-green-500 hover:bg-green-400 text-black shadow-[0_10px_28px_-10px_rgba(74,222,128,0.65)] hover:-translate-y-px"
              : side === "buy"
                ? "bg-green-500 hover:bg-green-400 text-black shadow-[0_10px_28px_-10px_rgba(74,222,128,0.65)] hover:-translate-y-px"
                : "bg-rose-500 hover:bg-rose-400 text-white shadow-[0_10px_28px_-10px_rgba(251,113,133,0.65)] hover:-translate-y-px"
        )}
        style={
          highlight && ctaIsGreen ? { backgroundColor: ACTIVE_GREEN } : undefined
        }
      >
        {!sigma.ready && <Wallet size={14} />}
        {ctaLabel}
      </button>

      {/* Footer row: token ticker bottom-left, Sigma mark bottom-right */}
      <div
        className={cn(
          "flex items-center justify-between",
          compact ? "pt-2" : "pt-3"
        )}
      >
        <div
          className="inline-flex items-center gap-1.5 min-w-0"
          aria-label={`Token ${launch.ticker}`}
        >
          <TokenGraphic
            logoUrl={launch.logoUrl}
            emoji={launch.emoji}
            size={20}
            rounded="rounded-md"
          />
          <span className="text-[12px] font-extrabold uppercase tracking-[0.1em] text-white truncate">
            ${launch.ticker}
          </span>
        </div>
        <div
          className="inline-flex items-center gap-1.5"
          aria-label="Sigma"
        >
          <span
            className="inline-flex items-center justify-center h-5 w-5 rounded-md border border-green-400 text-green-300 text-[12px] font-extrabold leading-none"
            style={{
              textShadow: "0 0 6px rgba(74,222,128,0.6)",
              ...(highlight
                ? { borderColor: ACTIVE_GREEN, color: ACTIVE_GREEN }
                : null),
            }}
            aria-hidden
          >
            Σ
          </span>
          <span
            className="text-[10px] uppercase font-extrabold tracking-[0.18em] text-green-300"
            style={{
              textShadow: "0 0 6px rgba(74,222,128,0.55)",
              ...(highlight ? { color: ACTIVE_GREEN } : null),
            }}
          >
            Sigma
          </span>
        </div>
      </div>
    </div>
  );
}

/** Ask the server whether `wallet` may buy on `mint`'s bonding curve.
 *  Fails open (allowed) on any network/parse error so a transient
 *  whitelist-check outage never blocks normal (non-gated) trading — the
 *  on-chain program remains the final arbiter either way. */
async function checkWhitelist(
  mint: string,
  wallet: string
): Promise<{ allowed: boolean; reason: string }> {
  try {
    const res = await fetch(
      `/api/launchpad/whitelist/check?mint=${encodeURIComponent(
        mint
      )}&wallet=${encodeURIComponent(wallet)}`
    );
    if (!res.ok) return { allowed: true, reason: "" };
    const body = (await res.json()) as { allowed?: boolean; reason?: string };
    return { allowed: body.allowed !== false, reason: body.reason ?? "" };
  } catch {
    return { allowed: true, reason: "" };
  }
}
