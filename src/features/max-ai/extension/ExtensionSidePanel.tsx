"use client";
// Browser-extension side panel — MOCKUP for this pass. It is the widget's
// parts (same provider, toggle, signals rail, pre-trade check) in a 360px
// column, as the extension would render them beside any exchange or charting
// site. Reading the host page's chart is the extension's job (a content
// script feeding a ChartAdapter); here the bars are mock.
import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import { cn, formatPct } from "../host";
import { COPY } from "../copy";
import { WELL } from "../tokens";
import { fmtPrice } from "../format";
import { MaxAiProvider, useMaxAi } from "../core/MaxAiProvider";
import { Disclaimer, MaxAiMark, MaxAiToggle, MockTag } from "../core/MaxAiToggle";
import { PreTradeCheck } from "../core/PreTradeCheck";
import { SignalsRail } from "../core/SignalsRail";
import { detect } from "../core/detect";
import { runPreTradeCheck } from "../core/riskCheck";
import { MOCK_EQUITY, MOCK_EVENTS, findMarket, mockBook } from "../mock/markets";
import { mockBars } from "../mock/series";

export function ExtensionSidePanel({
  symbol = "SOL-PERP",
  defaultEnabled = true,
}: {
  symbol?: string;
  defaultEnabled?: boolean;
}) {
  const market = findMarket(symbol);
  const bars = useMemo(() => mockBars(symbol, "4H", market.price), [symbol, market.price]);
  const detections = useMemo(() => detect(bars), [bars]);
  const check = useMemo(
    () =>
      runPreTradeCheck(
        { side: "buy", type: "market", price: null, size: 250, stop: market.price * 0.97, target: market.price * 1.04 },
        { bars, events: MOCK_EVENTS[symbol] ?? [], equity: MOCK_EQUITY, book: mockBook(market.price) }
      ),
    [bars, symbol, market.price]
  );
  return (
    <MaxAiProvider detections={detections} defaultEnabled={defaultEnabled} persist={false}>
      <div className="flex h-[640px] w-[360px] flex-col overflow-hidden rounded-2xl border border-[#232723] bg-[#0e100e] font-sans text-white">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#232723] px-3">
          <MaxAiMark className="text-[14px]" />
          <MaxAiToggle size="sm" />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          <div className={cn(WELL, "flex items-center justify-between bg-[#151815] px-3 py-2")}>
            <div>
              <p className="text-[12px] font-bold">{market.symbol}</p>
              <p className="text-[10px] text-[#8b938b]">Read from this tab · 4H</p>
            </div>
            <div className="text-right">
              <p className="text-[13px] font-bold tabular-nums">{fmtPrice(market.price)}</p>
              <p
                className={cn(
                  "text-[10px] font-bold tabular-nums",
                  market.change24h >= 0 ? "text-[#4ade80]" : "text-[#f87171]"
                )}
              >
                {formatPct(market.change24h)}
              </p>
            </div>
          </div>
          <PanelBody check={check} />
        </div>
        <div className="flex shrink-0 items-center justify-between border-t border-[#232723] px-3 py-2">
          <MockTag />
          <span className="flex items-center gap-1 text-[11px] font-bold text-[#c9d1c9]">
            {COPY.openFull} <ExternalLink size={11} />
          </span>
        </div>
      </div>
    </MaxAiProvider>
  );
}

function PanelBody({ check }: { check: ReturnType<typeof runPreTradeCheck> }) {
  const { enabled } = useMaxAi();
  if (!enabled)
    return (
      <div className={cn(WELL, "px-3 py-6 text-center")}>
        <p className="text-[12px] font-semibold">{COPY.off}</p>
        <p className="mt-0.5 text-[11px] text-[#8b938b]">{COPY.offHint}</p>
        <Disclaimer className="mt-2" />
      </div>
    );
  return (
    <>
      <div className={cn(WELL, "bg-[#151815] p-3")}>
        <SignalsRail compact />
      </div>
      <PreTradeCheck result={check} compact className={cn(WELL, "bg-[#151815] p-3")} />
    </>
  );
}
