"use client";
// maxai.xyz landing — first pass. Sigma's language (page tone, cards, green
// accent, sentence case) so the standalone site and the embed read as one
// product. The hero is the real widget running on a real chart, not a picture.
import { useMemo } from "react";
import Link from "next/link";
import { Bot, Puzzle, ScanLine, ShieldCheck } from "lucide-react";
import { cn } from "../host";
import { COPY } from "../copy";
import { CARD } from "../tokens";
import { Disclaimer, MaxAiMark } from "../core/MaxAiToggle";
import { MaxAiProvider } from "../core/MaxAiProvider";
import { detect } from "../core/detect";
import { findMarket } from "../mock/markets";
import { mockBars } from "../mock/series";
import { ChartStage } from "../standalone/ChartStage";

const FEATURES = [
  {
    icon: ScanLine,
    title: "Detections on the chart",
    body: "Cup and handle, bull flags, bear flags and sentiment, outlined where they form, each with a confidence and a plain reason.",
  },
  {
    icon: ShieldCheck,
    title: "A strict pre-trade check",
    body: "Seven questions asked of your own ticket. Trade is good or Trade is not good, by the seven risk checks, with the single biggest reason.",
  },
  {
    icon: Bot,
    title: "Bring your own bot",
    body: "Connect the trading bot you already run. Every order waits for your confirm. Nothing runs on its own.",
  },
  {
    icon: Puzzle,
    title: "On every chart",
    body: "The same toggle and the same signals on maxai.xyz, inside Sigma and in the browser extension.",
  },
];

export function MaxAiLanding({ chartHref = "/max-ai" }: { chartHref?: string }) {
  const market = findMarket("BTC-PERP");
  const bars = useMemo(() => mockBars(market.symbol, "1H", market.price), [market]);
  const detections = useMemo(() => detect(bars), [bars]);
  return (
    <div className="min-h-screen bg-[#0e100e] font-sans text-white antialiased">
      <header className="mx-auto flex h-[60px] w-full max-w-[1180px] items-center justify-between px-5">
        <MaxAiMark className="text-[17px]" />
        <Link
          href={chartHref}
          className="flex h-9 items-center rounded-xl bg-[#4ade80] px-4 text-[13px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
        >
          Open the chart
        </Link>
      </header>

      <main className="mx-auto w-full max-w-[1180px] px-5 pb-16">
        <section className="grid items-center gap-8 py-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-green-300">
              Trading copilot
            </p>
            <h1 className="mt-3 text-[44px] font-bold leading-[1.05] tracking-tight">
              See what the chart is doing before you trade it.
            </h1>
            <p className="mt-4 max-w-[46ch] text-[15px] text-[#c9d1c9]">
              Maxx AI reads perps, memes, stocks and NFTs and marks the patterns it detects, right on
              the chart. You decide what to do with them.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                href={chartHref}
                className="flex h-12 items-center rounded-xl bg-[#4ade80] px-5 text-[15px] font-bold text-[#052e16] transition hover:bg-[#86efac]"
              >
                Open the chart
              </Link>
              <span className="flex h-12 items-center rounded-xl border border-[#232723] bg-[#161916] px-5 text-[13px] font-bold text-[#8b938b]">
                Browser extension — coming soon
              </span>
            </div>
            <Disclaimer long className="mt-4 text-[11px]" />
          </div>
          <div className={cn(CARD, "p-3")}>
            <MaxAiProvider detections={detections} persist={false}>
              <div className="relative h-[380px]">
                <ChartStage bars={bars} />
              </div>
            </MaxAiProvider>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className={cn(CARD, "p-4")}>
              <f.icon size={18} className="text-green-300" />
              <h2 className="mt-3 text-[14px] font-bold">{f.title}</h2>
              <p className="mt-1 text-[12.5px] text-[#8b938b]">{f.body}</p>
            </div>
          ))}
        </section>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#646c64]">
          <span>{COPY.disclaimerLong}</span>
          <span>Chart data on this page is mock.</span>
        </footer>
      </main>
    </div>
  );
}
