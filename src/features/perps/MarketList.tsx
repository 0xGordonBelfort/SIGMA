"use client";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { cn, formatCompactUsd, formatPct } from "@/features/max-ai/host";
import { INPUT } from "@/features/max-ai/tokens";
import { fmtPrice } from "@/features/max-ai/format";
import type { PerpMarket } from "./hl/client";

export function MarketList({
  markets,
  active,
  onPick,
  className,
}: {
  markets: PerpMarket[];
  active: string | null;
  onPick: (coin: string) => void;
  className?: string;
}) {
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const s = q.trim().toUpperCase();
    return s ? markets.filter((m) => m.coin.toUpperCase().includes(s)) : markets;
  }, [markets, q]);
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="relative">
        <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#646c64]" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search markets"
          aria-label="Search markets"
          className={cn(INPUT, "h-8 pl-8 text-[12px]")}
        />
      </div>
      <div className="mt-2 flex items-center justify-between px-2 text-[9px] font-bold uppercase tracking-wide text-[#646c64]">
        <span>Market · 24h volume</span>
        <span>Mark · 24h</span>
      </div>
      <div className="mt-1 min-h-0 flex-1 space-y-px overflow-y-auto">
        {rows.length === 0 && <p className="px-2 py-3 text-[12px] text-[#8b938b]">No markets match.</p>}
        {rows.map((m) => (
          <button
            key={m.coin}
            type="button"
            onClick={() => onPick(m.coin)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors duration-150",
              m.coin === active ? "bg-[#1e221e]" : "hover:bg-[#1e221e]"
            )}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-bold text-white">{m.coin}</span>
              <span className="block text-[10px] tabular-nums text-[#8b938b]">
                {formatCompactUsd(m.volume24h)}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-[12px] font-semibold tabular-nums text-white">
                {fmtPrice(m.markPx)}
              </span>
              <span
                className={cn(
                  "block text-[10px] font-bold tabular-nums",
                  m.change24h == null || m.change24h === 0
                    ? "text-[#8b938b]"
                    : m.change24h > 0
                      ? "text-[#4ade80]"
                      : "text-[#f87171]"
                )}
              >
                {formatPct(m.change24h)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
