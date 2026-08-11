"use client";

// MarketViewV2 — round 29 (ws2): the expanded TradeView V2 treatment for a
// PREDICTION MARKET. Markets aren't tokens, so this adapts the V2 layout
// grammar (the same frame/palette/card grammar as tradeViewV2/TradeViewV2:
// SigmaTopBar with a wired back square, #0e100e page, #151815 rounded-2xl
// cards, big-value header, chart-left / trade-panel-right two-column grid)
// while REUSING the real market components inside the slots:
//
//   Left:  market header card (art + question + category · volume · ends +
//          BigLeadDisplay) → chart card (V2 value-block treatment over the
//          real PredictionPriceChart) → MarketEngagementRow →
//          MarketChatNewsPanel (live chat + news).
//   Right: InlineTrade — THE real YES/NO bet ticket (AMM paper form or the
//          parimutuel wallet sheet, decided by market.engine) — in place of
//          the token view's buy/sell panel, plus a V2-style stats card.
//
// ROUND 31 layout redo (user: "currently broken — stretched engagement
// metrics + stretched chart"):
//   • The chart now renders the TALL PredictionPriceChart canvas — a
//     measured-width, FIXED 340px-high plot (V2's ChartSection idiom of a
//     fixed chart band, no stretch-fill) instead of the compact 320×90
//     rail canvas letterboxed across the wide column.
//   • The engagement strip uses the row's "cluster" layout — a compact,
//     content-width icon group under a card label — instead of "spread",
//     which justify-between'd five icons across the full ~750px card.
//   • Column grammar is pinned to TradeViewV2's exactly: max-w-[1720px],
//     grid-cols-[minmax(0,1fr)_400px], gap-5, cards on #151815.
//
// FLAGGED first-pass gaps (reported): no URL deep-link (in-page takeover
// state, back square/Esc return to the grid); no top-traders panel yet
// (useTraders is modal-local); bet depth == the existing InlineTrade
// surfaces — the full in-page bet-history/positions treatment of a real
// exchange is follow-up work, same standing flag as the r28 presale note.

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import type { LivePredictionCardData } from "./LivePredictionCard";
import {
  BigLeadDisplay,
  InlineTrade,
  formatUsdc,
  outcomeDisplayLabel,
  pricePct,
} from "./PredictionPageRightRail";
import { PredictionPriceChart } from "./PredictionPriceChart";
import { MarketEngagementRow } from "./MarketEngagementRow";
import { MarketChatNewsPanel } from "./MarketChatNewsPanel";

const CARD = "rounded-2xl border border-[#232723] bg-[#151815]";

function endsLabel(closesAt: string): string {
  const ms = new Date(closesAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "closed";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  if (mins < 48 * 60) return `${Math.floor(mins / 60)}h`;
  return `${Math.floor(mins / 1440)}d`;
}

export function MarketViewV2({
  market,
  onBack,
  hidePaper = false,
}: {
  market: LivePredictionCardData;
  onBack: () => void;
  hidePaper?: boolean;
}) {
  // Same local-outcomes pattern as ExpandedMarketModal: a successful bet
  // updates the prices this view renders without waiting on a refetch.
  const [localOutcomes, setLocalOutcomes] = useState(market.outcomes);
  useEffect(() => {
    setLocalOutcomes(market.outcomes);
  }, [market.id, market.outcomes]);
  const [yes, no] = localOutcomes;
  const yesPct = pricePct(yes?.currentPrice);
  const noPct = pricePct(no?.currentPrice);
  const yesLeads = yesPct >= noPct;
  // Real outcome labels for the two positional slots — binary keeps
  // YES/NO, SPORTS/MULTI_OUTCOME show their actual outcome names.
  const yesLabel = outcomeDisplayLabel(yes?.label, "YES");
  const noLabel = outcomeDisplayLabel(no?.label, "NO");

  // Esc returns to the grid (the back square does the same).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onBack();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onBack]);

  return (
    <div
      // 100dvh below lg: AppShell's <main> already adds pt-[64px] and
      // pb-[calc(5rem+env(safe-area-inset-bottom))], so a full 100vh child
      // leaves ~145px of permanent dead scroll on every market page.
      className="min-h-[100dvh] lg:min-h-screen bg-[#0e100e] font-sans text-white antialiased"
      data-testid="market-view-v2"
    >
      {/* Slim back row — NOT the full kit bar: both mounts (the Terminal
          embed and the standalone /prediction-markets page under AppShell)
          already sit beneath the shell's SigmaTopBar, so this view brings
          only the V2 back square. */}
      <div className="px-6 pt-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to markets"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#232723] bg-[#161916] text-[#8b938b] transition hover:border-white/20 hover:text-white"
        >
          <ChevronLeft size={18} />
        </button>
      </div>

      <div className="mx-auto w-full max-w-[1720px] px-6 py-5">
        {/* Responsive: single stacked column below lg (the fixed 400px
            trade column would otherwise crush the chart column and
            force horizontal scrolling on phones); the V2 two-column
            grammar holds from lg up. */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] items-start gap-5">
          {/* ── LEFT — header card + chart card + engagement + chat/news ── */}
          <div className="min-w-0 space-y-5">
            {/* Market identity header — the TokenHeader recipe. */}
            <div className={`${CARD} p-4`}>
              <div className="flex items-start gap-4">
                <div className="h-[96px] w-[96px] shrink-0 overflow-hidden rounded-2xl bg-[#1e221e] ring-1 ring-inset ring-white/10">
                  {market.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={market.imageUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[34px]">
                      🔮
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-[22px] font-bold leading-snug text-white">
                    {market.question}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] font-medium text-[#8b938b]">
                    <span className="rounded-md bg-[#1e221e] px-2 py-0.5 font-semibold text-[#c9d1c9]">
                      {market.category}
                    </span>
                    <span>{formatUsdc(market.volumeUsdc)} volume</span>
                    <span>ends {endsLabel(market.closesAt)}</span>
                    {market.engine === "PARIMUTUEL" && (
                      <span className="text-[#86efac]">
                        Real-money parimutuel · {market.currency ?? "SOL"}
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <BigLeadDisplay
                      yesPct={yesPct}
                      noPct={noPct}
                      yesLabel={yesLabel}
                      noLabel={noLabel}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Chart card — the V2 MarketCapBlock value treatment over the
                REAL probability chart. */}
            <div className={`${CARD} p-4`}>
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#8b938b]">
                {yesLeads ? yesLabel : noLabel} probability
              </div>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span className="text-[34px] font-bold leading-none tracking-tight text-white">
                  {yesLeads ? yesPct : noPct}%
                </span>
                <span
                  className={`text-[14px] font-semibold ${
                    yesLeads ? "text-[#93c5fd]" : "text-[#fdba74]"
                  }`}
                >
                  {yesLeads ? `${noLabel} ${noPct}%` : `${yesLabel} ${yesPct}%`}{" "}
                  <span className="text-[#8b938b]">other side</span>
                </span>
              </div>
              <div className="mt-3">
                {/* Round 31: the TALL canvas — fixed 340px-high measured-
                    width plot, the V2 fixed-chart-band treatment (the
                    compact 320×90 rail canvas letterboxed out here). */}
                <PredictionPriceChart
                  slug={market.slug}
                  fallbackOutcomes={localOutcomes}
                  activity={[]}
                  tall
                />
              </div>
            </div>

            {/* Engagement row (hearts/reposts/calls) + live chat + news.
                Round 31: "cluster" layout — a compact content-width icon
                group beside the card label, not five icons spread across
                the full column. */}
            <div
              className={`${CARD} flex flex-wrap items-center gap-x-6 gap-y-2 p-4`}
              data-testid="market-v2-engagement"
            >
              <span className="text-[13px] font-bold uppercase tracking-wider text-[#8b938b]">
                Engagement
              </span>
              <MarketEngagementRow market={market} layout="cluster" />
            </div>
            <MarketChatNewsPanel market={market} />
          </div>

          {/* ── RIGHT — the bet ticket replaces the token buy/sell panel ── */}
          <div className="space-y-5">
            <div className={`${CARD} p-4`} data-testid="market-v2-trade-panel">
              <div className="mb-3 text-[13px] font-bold uppercase tracking-wider text-[#8b938b]">
                Trade
              </div>
              <InlineTrade
                marketId={market.id}
                market={market}
                hidePaper={hidePaper}
                outcomes={localOutcomes}
                onSuccess={(result) =>
                  // Same merge ExpandedMarketModal performs: the bet API
                  // returns the whole outcome set's new prices.
                  setLocalOutcomes((prev) =>
                    prev.map((o) => {
                      const updated = result.market.outcomes.find(
                        (u) => u.id === o.id
                      );
                      return updated
                        ? { ...o, currentPrice: updated.currentPrice }
                        : o;
                    })
                  )
                }
              />
            </div>

            {/* V2-style stats card. */}
            <div className={`${CARD} p-4`}>
              <div className="mb-2 text-[13px] font-bold uppercase tracking-wider text-[#8b938b]">
                Stats
              </div>
              <dl className="space-y-2 text-[13px]">
                <div className="flex items-center justify-between">
                  <dt className="text-[#8b938b]">Volume</dt>
                  <dd className="font-bold tabular-nums">
                    {formatUsdc(market.volumeUsdc)}
                  </dd>
                </div>
                {market.liquidityUsdc != null && (
                  <div className="flex items-center justify-between">
                    <dt className="text-[#8b938b]">Liquidity</dt>
                    <dd className="font-bold tabular-nums">
                      {formatUsdc(market.liquidityUsdc)}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <dt className="text-[#8b938b]">Closes</dt>
                  <dd className="font-bold tabular-nums">
                    {new Date(market.closesAt).toLocaleDateString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#8b938b]">Engine</dt>
                  <dd className="font-bold">
                    {market.engine === "PARIMUTUEL"
                      ? `Parimutuel (${market.currency ?? "SOL"})`
                      : "AMM"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
