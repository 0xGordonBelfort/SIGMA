"use client";

// PanelReferralsTab — the in-panel Referrals view rendered inside the
// wallet popover (PortfolioPanel) when the user clicks the green
// "Referrals" CTA. All real, from GET /api/wallet/referrals-summary:
//   • 2×2 totals strip — Referred count, Launch volume, DEX volume,
//     and DEX earnings (all SOL, tabular-nums).
//   • The referral link bubble with the same copy affordance as the
//     panel header's link pill.
//   • "Referred by you" — avatar, @username, join date, and each
//     referee's combined trading volume.
//
// Fetching is LAZY: this component only mounts the first time the tab
// is opened (PortfolioPanel gates it on `visited.referrals`), so a mere
// hover over the wallet view never fires a request; once loaded the
// data stays cached in state for the life of the panel because the
// parent keeps the tab mounted (display:none) while other views show.
//
// NO fake data: skeleton while loading, readable inline error + Retry
// on failure, and an empty state that honestly explains the mechanic.

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { USD_WITHHELD, usdCompact, useUsdDisplay } from "@/lib/launchpad/usdDisplay";
// The referrer's rate is READ, never typed.
import { REFERRAL_TRADE_COINS, REFERRAL_TRADE_LABEL } from "@/lib/referralProgram";

/* eslint-disable @next/next/no-img-element */

// ── Response shape (frozen API contract — no imports, the route is
//    owned by another workstream and may not exist yet) ───────────────
interface ReferralsSummary {
  code: string;
  referralUrl: string;
  totals: {
    referredCount: number;
    launchVolumeSol: number;
    dexVolumeSol: number;
    dexEarningsSol: number;
    tradeEarningsUsd: number;
  };
  referred: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
    joinedAt: string;
    launchVolumeSol: number;
    dexVolumeSol: number;
  }[];
}

/** Strip the scheme and truncate a referral URL for compact display —
 *  same recipe as the panel header's link pill. */
function shortLink(url: string): string {
  const bare = url.replace(/^https?:\/\//, "");
  return bare.length <= 28 ? bare : `${bare.slice(0, 27)}…`;
}

/** What their trades have brought in, in dollars: withheld while part of it is in
 *  SOL and has no price, never short. */
function earnedLabel(t: ReferralsSummary["totals"], solUsd: number | null): string {
  if (t.dexEarningsSol > 0 && solUsd === null) return USD_WITHHELD;
  return usdCompact(t.dexEarningsSol * (solUsd ?? 0) + t.tradeEarningsUsd);
}

function StatTile({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  /** Green value text — used for the "Earned" tile so the payout pops. */
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-ink-700/70 bg-ink-950 p-2.5">
      <div className="text-[10px] font-bold uppercase tracking-wider text-ink-500">
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-[14px] font-black leading-none tabular-nums",
          accent ? "text-green-300" : "text-white"
        )}
      >
        {value}
      </div>
    </div>
  );
}

export function PanelReferralsTab() {
  // "solana" is a FACT here, not a default: the referral ledger reads TokenTrade / DexSwap, both Solana-only by
  // schema — no chain column, written only by scripts/sigma-indexer.ts.
  // If an EVM leg is ever added to this surface, it needs its OWN rate.
  const usd = useUsdDisplay("solana");
  const [data, setData] = useState<ReferralsSummary | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/wallet/referrals-summary");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as ReferralsSummary);
    } catch {
      setData(null);
      setError(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyLink = () => {
    if (!data?.referralUrl) return;
    void navigator.clipboard?.writeText(data.referralUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  if (loading && data == null && !error) {
    return (
      <div aria-hidden>
        <div className="grid grid-cols-2 gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-[54px] animate-pulse rounded-xl border border-ink-700/70 bg-ink-700/30"
            />
          ))}
        </div>
        <div className="mt-2.5 h-8 animate-pulse rounded-full bg-ink-700/40" />
        <div className="mt-3 space-y-2.5">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-ink-700/50" />
              <div className="flex-1 space-y-1.5">
                <div className="h-2.5 w-1/2 animate-pulse rounded bg-ink-700/50" />
                <div className="h-2 w-1/3 animate-pulse rounded bg-ink-700/40" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error || data == null) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-red-400/25 bg-red-400/[0.06] px-2.5 py-2">
        <span className="text-[11px] text-red-300">
          Couldn&apos;t load your referrals.
        </span>
        <button
          type="button"
          onClick={() => void load()}
          className="shrink-0 text-[11px] font-bold text-white hover:text-green-300 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* ── Totals strip — 2×2 compact stat tiles ───────────────────── */}
      <div className="grid grid-cols-2 gap-2">
        <StatTile
          label="Referred"
          value={data.totals.referredCount.toLocaleString()}
        />
        <StatTile
          label="Launch vol"
          value={usd.compact(data.totals.launchVolumeSol)}
        />
        <StatTile
          label="DEX vol"
          value={usd.compact(data.totals.dexVolumeSol)}
        />
        <StatTile
          label="Earned"
          value={earnedLabel(data.totals, usd.nativeUsd)}
          accent
        />
      </div>

      {/* ── Referral link bubble — same pill treatment + copy affordance
          as the panel header's link chip, widened to the full column. ── */}
      <button
        type="button"
        onClick={copyLink}
        aria-label="Copy referral link"
        title={data.referralUrl}
        className="mt-2.5 inline-flex h-8 w-full items-center justify-between gap-1.5 rounded-full border border-green-400/30 bg-green-400/10 px-3 text-[12px] font-semibold text-green-300 transition-all duration-150 ease-out hover:border-green-400/50 hover:bg-green-400/20"
      >
        <span className="truncate font-mono">{shortLink(data.referralUrl)}</span>
        {copied ? (
          <Check size={12} className="shrink-0" />
        ) : (
          <Copy size={12} className="shrink-0" />
        )}
      </button>

      {/* ── Referred by you ─────────────────────────────────────────── */}
      <div className="mt-3 text-[11px] font-bold uppercase tracking-wider text-ink-500">
        Referred by you
      </div>
      {data.referred.length === 0 ? (
        <p className="py-2 text-[11px] leading-relaxed text-ink-500">
          No referrals yet. Share your link — you earn {REFERRAL_TRADE_LABEL} when
          they trade {REFERRAL_TRADE_COINS}.
        </p>
      ) : (
        <div className="mt-0.5 max-h-[200px] overflow-y-auto pr-0.5">
          {data.referred.map((r) => {
            const totalVol = r.launchVolumeSol + r.dexVolumeSol;
            return (
              <div key={r.username} className="flex items-center gap-2 py-1.5">
                {r.avatarUrl ? (
                  <img
                    src={r.avatarUrl}
                    alt=""
                    className="h-7 w-7 shrink-0 rounded-avatar object-cover"
                  />
                ) : (
                  <span
                    aria-hidden
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-green-400/25 bg-green-400/10 text-[10px] font-bold text-green-300"
                  >
                    {(r.displayName ?? r.username).slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-bold text-white">
                    @{r.username}
                  </div>
                  <div className="truncate text-[10px] text-ink-500">
                    Joined{" "}
                    {new Date(r.joinedAt).toLocaleDateString(undefined, {
                      month: "short",
                      year: "numeric",
                    })}
                  </div>
                </div>
                <span
                  className="shrink-0 text-[11px] font-bold text-white tabular-nums"
                  title={`Launch ${usd.compact(r.launchVolumeSol)} · DEX ${usd.compact(r.dexVolumeSol)}`}
                >
                  {usd.compact(totalVol)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
