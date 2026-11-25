"use client";

// StockBuyChip — the Buy control on a tokenized-stock row.
//
// ── THE DEX ROW'S CHIP, NOT A NEW CONTROL ──
// Same classes, same two-tap discipline, same armed look as the DEX board's
// Buy chip (DexScreener.tsx, founder 2026-08-24): idle is a plain green "Buy"
// with no bolt; tap 1 arms it — quick-buy yellow, the live rooms' armed glow,
// the bolt — and it disarms itself after 8s; tap 2 spends. The amount and
// slippage are the header ⚡ Trade Settings panel's (useQuickBuy), never a
// figure the user did not choose. No caption under it: what a tap spends lives
// in the title, as on the DEX chip.
//
// ── WHAT TAP 1 DOES THAT THE DEX CHIP'S DOES NOT ──
// It asks the server for a dryRun quote before arming. That commits nothing
// (no lock, no order on the rail), and it is what lets a stock with no route,
// too little liquidity, or a wallet that cannot cover the order be refused BY
// NAME before anything is spent — the founder's "flag it per token, never a
// silent error". A route that would cost more than THIN_BPS still arms, but
// says so first.
//
// One quote per deliberate tap — never one per rendered row. A board of 65
// rows previewing itself would hammer the rail and say nothing a tap cannot.

import { useCallback, useEffect, useRef, useState } from "react";
import { Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import type { StockToken } from "@/lib/stocks/spotEquities";
import type {
  StockBuyOutcome,
  StockLateOutcome,
  StockPreview,
} from "@/lib/stocks/useStockBuy";

/** Above this round-trip cost the route is "thin": it still arms, but the
 *  user is told the cost before the tap that spends. */
const THIN_BPS = 300;
/** The DEX chip's auto-disarm, so a scrolled-past row can never fire. A
 *  touch longer here, because arming now also reads the all-in figure out. */
const ARM_MS = 8_000;

export type StockBuyEngine = {
  preview: (stock: StockToken, amountUsd: number, slippagePct: number) => Promise<StockPreview>;
  buy: (
    stock: StockToken,
    amountUsd: number,
    slippagePct: number,
    opts?: { onLate?: (outcome: StockLateOutcome) => void }
  ) => Promise<StockBuyOutcome>;
};

function money(usd: number): string {
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}

/** Micro-USD to "$50.35" — two decimals always: this is a total, not a size. */
function microMoney(micro: bigint): string {
  return `$${(Number(micro) / 1e6).toFixed(2)}`;
}

export function StockBuyChip({
  stock,
  amountUsd,
  slippagePct,
  engine,
  className,
}: {
  stock: StockToken;
  /** The ⚡ panel's amount, in dollars. */
  amountUsd: number;
  /** The ⚡ panel's max slippage, percent. */
  slippagePct: number;
  /** One useStockBuy() per board, shared by its rows. */
  engine: StockBuyEngine;
  className?: string;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  // What tap 2 will take from the USD balance: the amount PLUS Sigma's fee,
  // which is charged on top (useCrossChainBuy records the house rule that
  // the on-top fee must be shown before the user confirms). From tap 1's
  // dry run; null while not armed.
  const [allIn, setAllIn] = useState<{ total: bigint; fee: bigint } | null>(null);
  const timer = useRef<number | null>(null);
  // The size the row was ARMED at. If the ⚡ amount changes while armed, the
  // next tap must not spend a figure nobody confirmed — it re-arms instead.
  const armedAt = useRef<number | null>(null);

  const disarm = useCallback(() => {
    setArmed(false);
    armedAt.current = null;
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  useEffect(() => () => {
    if (timer.current != null) window.clearTimeout(timer.current);
  }, []);

  const arm = useCallback(() => {
    setArmed(true);
    armedAt.current = amountUsd;
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setArmed(false);
      setAllIn(null);
      armedAt.current = null;
      timer.current = null;
    }, ARM_MS);
  }, [amountUsd]);

  const onTap = useCallback(
    async (e: React.MouseEvent) => {
      // The rows hosting this are clickable (the DEX row opens its ticket):
      // the chip must never also be the row's click.
      e.stopPropagation();
      if (busy) return;
      if (!(amountUsd > 0)) {
        flashItemToast("Set a Quick Buy amount in ⚡ Trade Settings first — nothing was charged.");
        return;
      }

      if (!armed || armedAt.current !== amountUsd) {
        disarm();
        setAllIn(null);
        setBusy(true);
        const p = await engine.preview(stock, amountUsd, slippagePct);
        setBusy(false);
        if (!p.ok) {
          flashItemToast(p.detail);
          return;
        }
        const total = p.notionalMicroUsd + p.sigmaFeeMicroUsd;
        setAllIn({ total, fee: p.sigmaFeeMicroUsd });
        // ONE sentence at arm time — the all-in figure, and a thin route's
        // cost when there is one. A toast, not a caption under the button.
        const confirm =
          `Tap again to spend ${microMoney(total)} on ${stock.symbol} ` +
          `(incl. ${microMoney(p.sigmaFeeMicroUsd)} fee).`;
        flashItemToast(
          p.costBps > THIN_BPS
            ? `${stock.symbol} is thinly traded — this route costs ` +
                `${(p.costBps / 100).toFixed(1)}% of ${money(amountUsd)}. ${confirm}`
            : confirm
        );
        arm();
        return;
      }

      disarm();
      setAllIn(null);
      setBusy(true);
      const r = await engine.buy(stock, amountUsd, slippagePct, {
        // A fill that outlasts the chip's wait is still reported, by name.
        onLate: (late) =>
          flashItemToast(
            late.ok
              ? `${money(amountUsd)} of ${stock.symbol} arrived — it's in your wallet.`
              : late.detail
          ),
      });
      setBusy(false);
      if (r.ok) {
        flashItemToast(
          r.state === "filled"
            ? `Bought ${money(amountUsd)} of ${stock.symbol} — it's in your wallet.`
            : `Sent — ${money(amountUsd)} of ${stock.symbol} is confirming.`
        );
      } else {
        flashItemToast(r.detail);
      }
    },
    [amountUsd, arm, armed, busy, disarm, engine, slippagePct, stock]
  );

  return (
    <button
      type="button"
      onClick={onTap}
      aria-pressed={armed}
      aria-busy={busy}
      data-armed={armed ? "true" : "false"}
      disabled={busy}
      aria-label={
        armed && allIn
          ? `Confirm spending ${microMoney(allIn.total)} on ${stock.symbol}, including the ${microMoney(allIn.fee)} fee`
          : `Buy ${money(amountUsd)} of ${stock.symbol}`
      }
      title={
        armed && allIn
          ? `Confirm — the next tap spends ${microMoney(allIn.total)} on ${stock.symbol} (incl. ${microMoney(allIn.fee)} fee)`
          : `Buy ${money(amountUsd)} of ${stock.symbol} — the first tap checks the route and arms`
      }
      className={cn(
        "inline-flex w-full items-center justify-center gap-1 rounded-md px-1 py-1 text-[11px] font-extrabold text-black transition active:scale-95",
        busy
          ? "cursor-wait bg-green-500/35 text-black/60"
          : armed
            ? "bg-yellow-400 hover:bg-yellow-300"
            : "bg-green-500 hover:bg-green-400",
        className
      )}
      style={
        armed && !busy
          ? {
              // The live-room bolt's exact armed-yellow glow (the DEX chip's).
              boxShadow:
                "0 0 18px rgba(250, 204, 21, 0.95), 0 0 40px rgba(250, 204, 21, 0.6)",
            }
          : undefined
      }
    >
      {armed && !busy && <Zap size={12} fill="currentColor" strokeWidth={0} />}
      Buy
    </button>
  );
}
