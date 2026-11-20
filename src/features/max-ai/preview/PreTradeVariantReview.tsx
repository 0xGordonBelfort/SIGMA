"use client";
// Design review for the pre-trade card: three sample tickets and the corner
// switcher, nothing else. `?maxv=1..5` or the switcher flips the layout.
import { useMemo } from "react";
import { cn } from "../host";
import { CARD, MICRO } from "../tokens";
import { MaxAiMark } from "../core/MaxAiToggle";
import { PreTradeCheck } from "../core/PreTradeCheck";
import { detect } from "../core/detect";
import { runPreTradeCheck } from "../core/riskCheck";
import { VariantSwitcher } from "../core/variants/VariantSwitcher";
import { VARIANTS, useVariant } from "../core/variants/useVariant";
import { findMarket } from "../mock/markets";
import { mockBars } from "../mock/series";

export function PreTradeVariantReview() {
  const variant = useVariant();
  const active = VARIANTS.find((v) => v.id === variant);
  const market = findMarket("SOL-PERP");
  const bars = useMemo(() => mockBars(market.symbol, "4H", market.price), [market]);
  const samples = useMemo(() => {
    const detections = detect(bars);
    const entry = detections.flatMap((d) => d.zones).find((z) => z.role === "entry");
    const price = entry ? (entry.low + entry.high) / 2 : market.price;
    const ctx = { bars, detections, events: [], recent: [] };
    const full = { side: "buy" as const, type: "limit" as const, price, size: 250 };
    return [
      {
        title: "Passing ticket",
        note: "Stop and target set, 2.5:1.",
        result: runPreTradeCheck({ ...full, stop: price * 0.98, target: price * 1.05 }, ctx),
      },
      {
        title: "Failing ticket",
        note: "No stop, no target, news in 14h.",
        result: runPreTradeCheck(
          { ...full, stop: null, target: null },
          { ...ctx, events: [{ label: "Solana token unlock", inHours: 14 }] }
        ),
      },
      {
        title: "Live market today",
        note: "1.5:1, and three checks have no data source yet.",
        result: runPreTradeCheck(
          { ...full, stop: price * 0.98, target: price * 1.03 },
          { bars, detections: null, events: null, recent: null }
        ),
      },
    ];
  }, [bars, market.price]);

  return (
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      <VariantSwitcher />
      <div className="mx-auto w-full max-w-[1100px] px-4 pb-24 pt-5">
        <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <MaxAiMark className="text-[18px]" />
          <h1 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Pre-trade card · variant {variant} · {active?.name}
          </h1>
        </header>
        <p className="mt-1 text-[12px] text-[#8b938b]">
          {active?.note}. Mock data. Switch with the pill at the bottom right.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {samples.map((s) => (
            <div key={s.title} className="min-w-0">
              <p className={MICRO}>{s.title}</p>
              <p className="mt-0.5 text-[11px] text-[#646c64]">{s.note}</p>
              <PreTradeCheck result={s.result} className={cn(CARD, "mt-2 p-3")} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
