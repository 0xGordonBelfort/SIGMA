"use client";
// Storybook-style preview of Max AI (the repo has no Storybook). Every frame
// is the real component with its own un-persisted provider, so "on" and "off"
// can sit side by side.
import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { cn } from "../host";
import { CARD, MICRO } from "../tokens";
import { MaxAiProvider } from "../core/MaxAiProvider";
import { MaxAiMark, MaxAiToggle } from "../core/MaxAiToggle";
import { PreTradeCheck } from "../core/PreTradeCheck";
import { SignalsRail } from "../core/SignalsRail";
import { detect } from "../core/detect";
import { runPreTradeCheck } from "../core/riskCheck";
import { findMarket } from "../mock/markets";
import { mockBars } from "../mock/series";
import { ExtensionSidePanel } from "../extension/ExtensionSidePanel";
import { BotPanel, EMPTY_TICKET } from "../standalone/BotPanel";
import { ChartStage } from "../standalone/ChartStage";
import { MaxAiWidget } from "../widget/MaxAiWidget";
import type { MaxAiStatus } from "../types";
import { LineChartDemo } from "./LineChartDemo";

function Frame({ title, note, children, className }: { title: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <div className="min-w-0">
      <p className={MICRO}>{title}</p>
      {note && <p className="mt-0.5 text-[11px] text-[#646c64]">{note}</p>}
      <div className={cn(CARD, "mt-2 p-3", className)}>{children}</div>
    </div>
  );
}

const STANDALONE_LINKS: [string, string][] = [
  ["Toggle on", "/max-ai"],
  ["Loading", "/max-ai?state=loading"],
  ["Empty", "/max-ai?state=empty"],
  ["No signals", "/max-ai?state=no-signals"],
  ["Error", "/max-ai?state=error"],
  ["Bot connected", "/max-ai?bot=connected"],
  ["Landing (maxai.xyz)", "/max-ai/site"],
];

export function MaxAiPreviewGallery() {
  const market = findMarket("SOL-PERP");
  const bars = useMemo(() => mockBars(market.symbol, "4H", market.price), [market]);
  const detections = useMemo(() => detect(bars), [bars]);
  const pass = useMemo(() => {
    const entry = detections.flatMap((d) => d.zones).find((z) => z.role === "entry");
    const price = entry ? (entry.low + entry.high) / 2 : market.price;
    const ctx = { bars, detections, events: [], recent: [] };
    return {
      pass: runPreTradeCheck(
        { side: "buy", type: "limit", price, size: 250, stop: price * 0.98, target: price * 1.05 },
        ctx
      ),
      fail: runPreTradeCheck(
        { side: "buy", type: "limit", price, size: 250, stop: null, target: null },
        { ...ctx, events: [{ label: "Solana token unlock", inHours: 14 }] }
      ),
    };
  }, [bars, detections, market.price]);

  const widgetOnChart = (enabled: boolean, railOpen: boolean) => (
    <div className="relative h-[300px]">
      <ChartStage bars={bars} compact>
        {(adapter) => (
          <MaxAiWidget
            bars={bars}
            adapter={adapter}
            persist={false}
            defaultEnabled={enabled}
            defaultRailOpen={railOpen}
          />
        )}
      </ChartStage>
    </div>
  );

  // The widget draws its own overlay, so the stage's provider is switched off.
  const hostChart = (node: ReactNode) => (
    <MaxAiProvider detections={[]} defaultEnabled={false} persist={false}>
      {node}
    </MaxAiProvider>
  );

  const rail = (status: MaxAiStatus, list = detections) => (
    <MaxAiProvider detections={list} status={status} persist={false}>
      <SignalsRail />
    </MaxAiProvider>
  );

  return (
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      <div className="mx-auto w-full max-w-[1400px] space-y-8 px-5 py-6">
        <header className="flex flex-wrap items-center gap-3">
          <MaxAiMark className="text-[18px]" />
          <span className="text-[13px] text-[#8b938b]">
            Design preview — one core, two sizes. All data is mock.
          </span>
        </header>

        <section>
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Standalone chart view
          </h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {STANDALONE_LINKS.map(([label, href]) => (
              <Link
                key={href}
                href={href}
                className="flex h-8 items-center rounded-lg border border-[#232723] bg-[#161916] px-3 text-[12px] font-bold text-[#c9d1c9] transition hover:border-white/20 hover:text-white"
              >
                {label}
              </Link>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Widget on a candle chart (lightweight-charts adapter)
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            <Frame title="Toggle on, rail open">{hostChart(widgetOnChart(true, true))}</Frame>
            <Frame title="Toggle off" note="Overlays and rail are gone. Only the pill stays.">
              {hostChart(widgetOnChart(false, false))}
            </Frame>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Widget on a foreign chart (linear adapter, plain SVG line)
          </h2>
          <div className="grid gap-4 lg:grid-cols-2">
            <Frame title="Toggle on" className="overflow-x-auto">
              <LineChartDemo bars={bars} persist={false} />
            </Frame>
            <Frame title="Toggle off" className="overflow-x-auto">
              <LineChartDemo bars={bars} persist={false} defaultEnabled={false} />
            </Frame>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Core parts and states
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Frame title="Signals rail — ready">{rail("ready")}</Frame>
            <Frame title="Signals rail — loading">{rail("loading")}</Frame>
            <Frame title="Signals rail — no signals">{rail("ready", [])}</Frame>
            <Frame title="Signals rail — error">{rail("error")}</Frame>
            <Frame title="Pre-trade check — pass">
              <PreTradeCheck result={pass.pass} />
            </Frame>
            <Frame title="Pre-trade check — no trade">
              <PreTradeCheck result={pass.fail} />
            </Frame>
            <Frame title="Bot not connected">
              <BotPanel market={market} bars={bars} detections={detections} ticket={EMPTY_TICKET} onTicket={() => {}} />
            </Frame>
            <Frame title="Toggle — both sizes">
              <div className="flex flex-col gap-4">
                <MaxAiProvider detections={[]} persist={false}>
                  <div className="flex items-center gap-6">
                    <MaxAiToggle />
                    <MaxAiToggle size="sm" />
                  </div>
                </MaxAiProvider>
                <MaxAiProvider detections={[]} persist={false} defaultEnabled={false}>
                  <div className="flex items-center gap-6">
                    <MaxAiToggle />
                    <MaxAiToggle size="sm" />
                  </div>
                </MaxAiProvider>
              </div>
            </Frame>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
            Browser extension side panel (mockup)
          </h2>
          <div className="flex flex-wrap gap-5">
            <ExtensionSidePanel />
            <ExtensionSidePanel defaultEnabled={false} />
          </div>
        </section>
      </div>
    </div>
  );
}
