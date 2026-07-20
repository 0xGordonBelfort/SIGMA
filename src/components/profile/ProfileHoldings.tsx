// ProfileHoldings — round 37 (item 3): the profile's "Holdings" tab
// body. DEMO-LABELED: the wallet-holdings read layer isn't wired yet —
// the /portfolio page's own holdings section runs on the same demo
// fallback (see its header comment) — so this renders a deterministic
// demo list behind an explicit "Demo data" chip. Swap `rows` for the
// real holdings feed when the portfolio read layer lands; the component
// is presentational either way.

import { cn } from "@/lib/utils";

export interface ProfileHoldingRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  amount: number;
  valueUsd: number;
  change24h: number;
}

const DEMO_HOLDINGS: ProfileHoldingRow[] = [
  { mint: "demo-sol", ticker: "SOL", name: "Solana", emoji: "◎", amount: 12.4, valueUsd: 1884.8, change24h: 2.1 },
  { mint: "demo-grind", ticker: "GRIND", name: "Sigma Grindset", emoji: "🏋️", amount: 128_000, valueUsd: 642.2, change24h: 18.4 },
  { mint: "demo-wojak", ticker: "WOJAK", name: "Wojak Nation", emoji: "😔", amount: 54_200, valueUsd: 301.7, change24h: -6.2 },
  { mint: "demo-usdc", ticker: "USDC", name: "USD Coin", emoji: "$", amount: 250, valueUsd: 250, change24h: 0 },
  { mint: "demo-candl", ticker: "CANDL", name: "Green Candle", emoji: "🕯️", amount: 9_100, valueUsd: 96.4, change24h: 9.5 },
];

function fmtUsd(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtAmount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function ProfileHoldings({
  rows = DEMO_HOLDINGS,
}: {
  rows?: ProfileHoldingRow[];
}) {
  const total = rows.reduce((s, r) => s + r.valueUsd, 0);
  return (
    <div data-testid="profile-holdings">
      <div className="flex items-center justify-between px-4 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
          Total value{" "}
          <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
            {fmtUsd(total)}
          </span>
        </div>
        {/* Honesty chip — remove when the real holdings feed replaces
            DEMO_HOLDINGS. */}
        <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-amber-300 ring-1 ring-inset ring-amber-400/30">
          Demo data
        </span>
      </div>
      <div className="mt-2 divide-y divide-ink-700/50">
        {rows.map((r) => (
          <div key={r.mint} className="flex items-center gap-3 px-4 py-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ink-900 text-[18px] ring-1 ring-inset ring-white/10">
              {r.emoji}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13.5px] font-extrabold text-white">
                ${r.ticker}
              </div>
              <div className="truncate text-[11px] text-ink-400">{r.name}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[13px] font-extrabold tabular-nums text-white">
                {fmtUsd(r.valueUsd)}
              </div>
              <div className="text-[10.5px] tabular-nums text-ink-400">
                {fmtAmount(r.amount)} ·{" "}
                <span
                  className={cn(
                    "font-bold",
                    r.change24h > 0
                      ? "text-green-400"
                      : r.change24h < 0
                        ? "text-rose-400"
                        : "text-ink-400"
                  )}
                >
                  {r.change24h > 0 ? "+" : ""}
                  {r.change24h.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
