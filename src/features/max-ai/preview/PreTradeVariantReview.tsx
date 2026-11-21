"use client";
// Design review for the pre-trade card: four sample tickets and the corner
// switcher, nothing else. `?maxv=1..5` or the switcher flips the layout.
import { useMemo, useState } from "react";
import { cn } from "../host";
import { CARD, MICRO } from "../tokens";
import { MaxAiMark } from "../core/MaxAiToggle";
import { PreTradeCheck } from "../core/PreTradeCheck";
import { detect } from "../core/detect";
import { runPreTradeCheck } from "../core/riskCheck";
import type { LiqRange } from "../core/analysisTypes";
import { buildLiquidationMap } from "../core/liquidation";
import { buildLiquidationHeat } from "../core/liquidationHeat";
import { readVolume } from "../core/volumeRead";
import { readMarket } from "../core/marketRead";
import { useMacro } from "../macro/useMacro";
import { VariantSwitcher } from "../core/variants/VariantSwitcher";
import { VARIANTS, useVariant } from "../core/variants/useVariant";
import { MOCK_EQUITY, findMarket, mockBook } from "../mock/markets";
import { mockBars } from "../mock/series";

export function PreTradeVariantReview() {
  const variant = useVariant();
  // The Fed calendar is real even here; everything else on this page is mock.
  const macro = useMacro();
  const active = VARIANTS.find((v) => v.id === variant);
  const market = findMarket("SOL-PERP");
  const bars = useMemo(() => mockBars(market.symbol, "4H", market.price), [market]);
  // DEMO heat map and volume: invented open interest over mock candles, one
  // series per range so the toggle has something different to show.
  const [range, setRange] = useState<LiqRange>("24h");
  const heat = useMemo(() => {
    const tf = range === "24h" ? "15M" : range === "1w" ? "1H" : "4H";
    const count = range === "24h" ? 96 : range === "1w" ? 168 : 180;
    return buildLiquidationHeat({
      bars: mockBars(market.symbol, tf, market.price, count),
      range,
      markPx: market.price,
      openInterest: 120_000,
      maxLeverage: 20,
      marginTiers: [{ lowerBound: 0, maxLeverage: 20 }],
    });
  }, [range, market]);
  const volume = useMemo(
    () =>
      readVolume({
        volume24hUsd: market.volume24h,
        // Thirty invented days around 70% of today's figure.
        dailyUsd: Array.from({ length: 30 }, (_, i) => market.volume24h * (0.55 + ((i * 37) % 30) / 100)),
      }),
    [market]
  );
  const samples = useMemo(() => {
    // DEMO DATA: the placeholder matcher and a liquidation estimate built
    // from invented open interest, so every layer has something to draw.
    const detections = detect(bars);
    const entry = detections.flatMap((d) => d.zones).find((z) => z.role === "entry");
    const price = entry ? (entry.low + entry.high) / 2 : market.price;
    const ctx = { bars, events: [], equity: MOCK_EQUITY, book: mockBook(price) };
    // The mock series trends down (21 EMA under the 50), so the sample tickets
    // are sells: stops above the entry, targets below.
    const full = { side: "sell" as const, type: "limit" as const, price, size: 250 };
    const liquidation = buildLiquidationMap({
      bars,
      markPx: market.price,
      openInterest: 120_000,
      maxLeverage: 20,
      marginTiers: [{ lowerBound: 0, maxLeverage: 20 }],
    });
    return {
      detections,
      liquidation,
      read: readMarket({ bars, liquidation, detections }),
      list: [
        {
          title: "Passing ticket",
          note: "Stop and target set, 2.5:1. A minor event only.",
          result: runPreTradeCheck(
            { ...full, stop: price * 1.02, target: price * 0.95 },
            { ...ctx, events: [{ label: "Coinbase earnings", inHours: 9, impact: "minor" as const }] }
          ),
        },
        {
          title: "High-risk warning",
          note: "Same plan at $20,000: a stop-out costs 4% of a $10,000 account.",
          result: runPreTradeCheck({ ...full, size: 20_000, stop: price * 1.02, target: price * 0.95 }, ctx),
        },
        {
          title: "Failing ticket",
          note: "No stop or target, a Fed decision in 14h, a wide spread.",
          result: runPreTradeCheck(
            { ...full, stop: null, target: null },
            {
              ...ctx,
              events: [{ label: "Fed rate decision", inHours: 14, impact: "major" as const }],
              book: { bid: price * 0.997, ask: price * 1.003, depthUsd: 9_000 },
            }
          ),
        },
        {
          title: "Thin plan, news not checked",
          note: "1.5:1, with the events feed passed as not connected.",
          result: runPreTradeCheck(
            { ...full, stop: price * 1.02, target: price * 0.97 },
            { ...ctx, events: null }
          ),
        },
      ],
    };
  }, [bars, market.price]);

  return (
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      <VariantSwitcher />
      <div className="mx-auto w-full max-w-[1480px] px-4 pb-24 pt-5">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <MaxAiMark className="text-[18px]" />
          <h1 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Pre-trade card · design {variant} of {VARIANTS.length} · {active?.name}
          </h1>
        </header>
        <p className="mt-1 text-[12px] text-[#8b938b]">
          {active?.note}. Demo data: the chart, the tickets, the patterns, the liquidation estimate and heat map, the volume figure and the market read are all invented here. Only the Fed calendar is real. The live version is on the Perps tab. Switch layout with the pill at the bottom right.
        </p>
        <div className="mt-4 grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {samples.list.map((s) => (
            <div key={s.title} className="min-w-0">
              <p className={MICRO}>{s.title}</p>
              <p className="mt-0.5 text-[11px] text-[#646c64]">{s.note}</p>
              <PreTradeCheck
                result={s.result}
                chart={{
                  bars,
                  detections: samples.detections,
                  liquidation: samples.liquidation,
                  symbol: market.symbol,
                }}
                analysis={{
                  read: samples.read,
                  liquidation: {
                    map: samples.liquidation,
                    positioning: null,
                    state: samples.liquidation ? "ready" : "unavailable",
                  },
                  macro,
                  heat: { heat, range, onRange: setRange, state: heat ? "ready" : "unavailable" },
                  volume: { read: volume, state: volume ? "ready" : "unavailable" },
                }}
                className={cn(CARD, "mt-2 p-3")}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
