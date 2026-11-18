"use client";
// Market pulse — what the platform is doing right now: Trending, Dumping,
// Hot, Current meta. Rows switch the chart to that market.
import { cn, formatPct } from "../host";
import { COPY, MARKET_LABEL } from "../copy";
import { MICRO, ROW_HOVER } from "../tokens";
import { fmtPrice } from "../format";
import type { Market } from "../types";
import { MOCK_PULSE } from "../mock/markets";
import { MockTag } from "../core/MaxAiToggle";

const change = (n: number) =>
  n > 0 ? "text-[#4ade80]" : n < 0 ? "text-[#f87171]" : "text-[#8b938b]";

function Column({
  title,
  rows,
  onPick,
}: {
  title: string;
  rows: Market[];
  onPick: (m: Market) => void;
}) {
  return (
    <div className="min-w-0">
      <p className={MICRO}>{title}</p>
      <div className="mt-1.5 space-y-0.5">
        {rows.map((m) => (
          <button
            key={m.symbol}
            type="button"
            onClick={() => onPick(m)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left",
              ROW_HOVER
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-bold text-white">{m.symbol}</span>
              <span className="block text-[10px] text-[#8b938b]">{MARKET_LABEL[m.kind]}</span>
            </span>
            <span className="text-right">
              <span className="block text-[12px] font-semibold tabular-nums text-white">
                {fmtPrice(m.price)}
              </span>
              <span className={cn("block text-[10px] font-bold tabular-nums", change(m.change24h))}>
                {formatPct(m.change24h)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function MarketPulse({
  onPick,
  compact = false,
  className,
}: {
  onPick: (m: Market) => void;
  /** One column of the four at a time is not needed yet; compact stacks 2×2. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <h2 className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          {COPY.pulse}
        </h2>
        <MockTag />
      </div>
      <div
        className={cn(
          "mt-3 grid gap-x-5 gap-y-4",
          compact ? "grid-cols-2" : "grid-cols-2 xl:grid-cols-4"
        )}
      >
        <Column title="Trending" rows={MOCK_PULSE.trending} onPick={onPick} />
        <Column title="Dumping" rows={MOCK_PULSE.dumping} onPick={onPick} />
        <Column title="Hot" rows={MOCK_PULSE.hot} onPick={onPick} />
        <div className="min-w-0">
          <p className={MICRO}>Current meta</p>
          <div className="mt-1.5 space-y-2 px-2 pt-1.5">
            {MOCK_PULSE.meta.map((m) => (
              <div key={m.label}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[12px] font-bold text-white">{m.label}</span>
                  <span className="text-[10px] font-bold tabular-nums text-[#8b938b]">
                    {Math.round(m.share * 100)}%
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#232723]">
                  <div
                    className="h-full rounded-full bg-green-400/70"
                    style={{ width: `${m.share * 100}%` }}
                  />
                </div>
              </div>
            ))}
            <p className="text-[10px] text-[#646c64]">Share of platform volume, last 24h.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
