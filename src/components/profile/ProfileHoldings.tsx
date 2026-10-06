// ProfileHoldings — the body behind TWO tabs (founder 2026-10-06):
//
//   • POSITIONS — the live book, open rows only. The profile's default tab.
//   • HOLDINGS  — the archive: the same open rows PLUS the closed ones,
//                 each with what it realized.
//
// One component because it is one vocabulary; `closedRows` is what separates
// the two. DEMO-LABELED: the wallet-holdings read layer isn't wired yet —
// the /portfolio page's own holdings section runs on the same demo
// fallback (see its header comment) — so this renders a deterministic
// demo list behind an explicit "Demo data" chip. Swap `rows` for the
// real holdings feed when the portfolio read layer lands; the component
// is presentational either way.
//
// Rows with an `href` are real links (audit 2026-08-10: every row was an
// inert div). The demo token rows therefore reference FIXTURE LAUNCHES —
// tokens /trade-view-v2 actually renders — never invented tickers whose
// deep link would 404. SOL/USDC stay unlinked: chain assets, no token page.

import Link from "next/link";
import { cn } from "@/lib/utils";

/** A position that is no longer open — the archive half. */
export interface ProfileClosedRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  /** Realized dollars. */
  pnlUsd: number;
  /** The same, as a percent of cost. */
  pnlPct: number;
  /** "6d ago". */
  closedAgo: string;
  href?: string | null;
}

export interface ProfileHoldingRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  amount: number;
  valueUsd: number;
  change24h: number;
  /** Deep link for the row (the token's trading view). Omit/null → the
   *  row renders inert (SOL/USDC have no token page). */
  href?: string | null;
}

const DEMO_HOLDINGS: ProfileHoldingRow[] = [
  { mint: "demo-sol", ticker: "SOL", name: "Solana", emoji: "◎", amount: 12.4, valueUsd: 1884.8, change24h: 2.1 },
  { mint: "GoaT8Y3hHmnUYHpcA1aT5RnNZ7zhMHb1xJunkpAPsigma", ticker: "GOAT", name: "Goatseus Maximus", emoji: "🐐", amount: 128_000, valueUsd: 642.2, change24h: 18.4, href: "/trade-view-v2/GoaT8Y3hHmnUYHpcA1aT5RnNZ7zhMHb1xJunkpAPsigma" },
  { mint: "FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma", ticker: "FWOG", name: "Fwog", emoji: "🐸", amount: 54_200, valueUsd: 301.7, change24h: -6.2, href: "/trade-view-v2/FwOg7Q8KGNFsT2PXjwMmKR5jL3VqHbpJaXkY1Apsigma" },
  { mint: "demo-usdc", ticker: "USDC", name: "USD Coin", emoji: "$", amount: 250, valueUsd: 250, change24h: 0 },
  { mint: "MoO4DengR5jKvqLU7yQ6Vj1VgABHaXYwhfDqNqsigma", ticker: "MOODENG", name: "Moo Deng", emoji: "🦛", amount: 9_100, valueUsd: 96.4, change24h: 9.5, href: "/trade-view-v2/MoO4DengR5jKvqLU7yQ6Vj1VgABHaXYwhfDqNqsigma" },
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
  closedRows,
}: {
  rows?: ProfileHoldingRow[];
  /** Present ⇒ this is the ARCHIVE (the Holdings tab): the closed section
   *  renders under the open one. Absent ⇒ the live book (Positions). */
  closedRows?: ProfileClosedRow[];
}) {
  const total = rows.reduce((s, r) => s + r.valueUsd, 0);
  const archive = closedRows != null;
  return (
    <div data-testid={archive ? "profile-holdings" : "profile-positions"}>
      <div className="flex items-center justify-between px-4 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
          {archive ? "Open value" : "Total value"}{" "}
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
      {/* No dividers (founder 2026-10-06): FOMO's list is rows of data with
          nothing drawn between them. The hover tint is the only separation. */}
      <div className="mt-2">
        {rows.map((r) => {
          const body = (
            <>
              {/* 44px square-rounded art — the prominence FOMO gives it. */}
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-900 text-[22px] ring-1 ring-inset ring-white/10">
                {r.emoji}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-extrabold leading-tight text-white">
                  ${r.ticker}
                </div>
                {/* The size held, FOMO's "37.2M BONER". It used to ride on the
                    right next to the percentage; nothing sits there now. */}
                <div className="truncate text-[12px] leading-tight text-ink-400">
                  {fmtAmount(r.amount)} {r.ticker}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[15px] font-extrabold leading-tight tabular-nums text-white">
                  {fmtUsd(r.valueUsd)}
                </div>
                <div
                  className={cn(
                    "text-[12.5px] font-bold leading-tight tabular-nums",
                    r.change24h > 0
                      ? "text-green-400"
                      : r.change24h < 0
                        ? "text-rose-400"
                        : "text-ink-400"
                  )}
                >
                  {r.change24h > 0 ? "▲" : r.change24h < 0 ? "▼" : ""}
                  {r.change24h > 0 ? "+" : ""}
                  {r.change24h.toFixed(2)}%
                </div>
              </div>
            </>
          );
          const rowCls = "flex items-center gap-3 px-4 py-2.5";
          return r.href ? (
            <Link
              key={r.mint}
              href={r.href}
              className={cn(rowCls, "transition hover:bg-white/[0.04]")}
            >
              {body}
            </Link>
          ) : (
            <div key={r.mint} className={rowCls}>
              {body}
            </div>
          );
        })}
      </div>

      {archive && (
        <div data-testid="profile-holdings-closed">
          <div className="flex items-center justify-between border-t border-ink-700/50 px-4 pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
              Closed{" "}
              <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
                {closedRows.length}
              </span>
            </div>
            <span className="text-[10.5px] text-ink-500">Realized</span>
          </div>
          {closedRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12px] text-ink-400">
              Nothing closed yet.
            </div>
          ) : (
            <div className="mt-2">
              {closedRows.map((r) => {
                const body = (
                  <>
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-900 text-[22px] opacity-70 ring-1 ring-inset ring-white/10">
                      {r.emoji}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-extrabold leading-tight text-ink-200">
                        ${r.ticker}
                      </div>
                      <div className="truncate text-[12px] leading-tight text-ink-500">
                        Closed {r.closedAgo}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div
                        className={cn(
                          "text-[15px] font-extrabold leading-tight tabular-nums",
                          r.pnlUsd >= 0 ? "text-green-400" : "text-rose-400"
                        )}
                      >
                        {r.pnlUsd >= 0 ? "+" : "-"}
                        {fmtUsd(Math.abs(r.pnlUsd))}
                      </div>
                      <div
                        className={cn(
                          "text-[12.5px] font-bold leading-tight tabular-nums",
                          r.pnlPct >= 0 ? "text-green-400" : "text-rose-400"
                        )}
                      >
                        {r.pnlPct >= 0 ? "▲+" : "▼"}
                        {r.pnlPct.toFixed(2)}%
                      </div>
                    </div>
                  </>
                );
                const rowCls = "flex items-center gap-3 px-4 py-2.5";
                return r.href ? (
                  <Link
                    key={r.mint}
                    href={r.href}
                    className={cn(rowCls, "transition hover:bg-white/[0.04]")}
                  >
                    {body}
                  </Link>
                ) : (
                  <div key={r.mint} className={rowCls}>
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
