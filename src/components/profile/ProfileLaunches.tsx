// ProfileLaunches — the profile's "Launches" tab body (founder 2026-10-06):
// what this account has put through the launchpad, which is the flagship the
// rest of the product hangs off.
//
// Attribution is NOT hashed from the handle. Every row comes from a launch
// that records this account as its creator, so a launch appears on exactly
// one profile. Most handles have none, and the tab says so — an account that
// has never launched anything must not be given a token.
//
// Rows deep-link to the token's trading view, the same destination the
// Positions and Holdings rows use.

import { PRESALES_SURFACED } from "@/lib/launchpad/presaleSurface";
import Link from "next/link";
import { cn } from "@/lib/utils";

export interface ProfileLaunchRow {
  mint: string;
  ticker: string;
  name: string;
  emoji: string;
  /** Where the launch is in its life: still raising, trading on the curve,
   *  or graduated to the AMM. */
  phase: "presale" | "live" | "graduated";
  priceUsd: number;
  marketCapUsd: number;
  change24h: number;
  holders: number;
  href?: string | null;
}

const PHASE_TONE: Record<ProfileLaunchRow["phase"], string> = {
  presale: "bg-amber-400/10 text-amber-300 ring-amber-400/30",
  live: "bg-green-400/10 text-green-300 ring-green-400/30",
  graduated: "bg-sky-400/10 text-sky-300 ring-sky-400/30",
};

function fmtCompactUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n).toLocaleString()}`;
}

function fmtPrice(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(2)}`;
}

export function ProfileLaunches({
  rows,
  username,
}: {
  rows: ProfileLaunchRow[];
  /** Only used for the empty line, so it reads about this account. */
  username: string;
}) {
  if (rows.length === 0) {
    return (
      <div className="px-6 py-16 text-center text-ink-400">
        @{username} hasn&apos;t launched a token yet.
      </div>
    );
  }
  return (
    <div data-testid="profile-launches">
      <div className="flex items-center justify-between px-4 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
          Launched{" "}
          <span className="ml-1 text-[13px] font-extrabold tabular-nums normal-case tracking-normal text-white">
            {rows.length}
          </span>
        </div>
        <span className="text-[10.5px] text-ink-500">Market cap</span>
      </div>
      <div className="mt-2 divide-y divide-ink-700/50">
        {rows.filter((r) => PRESALES_SURFACED || r.phase !== "presale").map((r) => {
          const body = (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ink-900 text-[18px] ring-1 ring-inset ring-white/10">
                {r.emoji}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13.5px] font-extrabold text-white">
                    ${r.ticker}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ring-1 ring-inset",
                      PHASE_TONE[r.phase]
                    )}
                  >
                    {r.phase}
                  </span>
                </div>
                <div className="truncate text-[11px] text-ink-400">
                  {r.name} · {r.holders.toLocaleString()} holders
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[13px] font-extrabold tabular-nums text-white">
                  {fmtCompactUsd(r.marketCapUsd)}
                </div>
                <div className="text-[10.5px] tabular-nums text-ink-400">
                  {fmtPrice(r.priceUsd)} ·{" "}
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
            </>
          );
          const rowCls = "flex items-center gap-3 px-4 py-3";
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
    </div>
  );
}
