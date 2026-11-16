"use client";

// FeeSharingPreview — the body of /fee-sharing-preview (dev-only, sessionless).
//
// One mint, every surface fee sharing changed, each under a plain heading and
// each the REAL component with `preview` off — the hooks read the chain as
// they do on the real pages. This file builds only the two row-shaped objects
// those components are handed in the app (the dashboard's CreatorLaunchVM and
// the board's TerminalEntry) from the facts the route read off the chain, and
// mounts the panels the way DashboardView, CreateConsole, TokenTradingView
// and the board mount them. It adds no copy of its own to any surface.
//
// The entry goes through `mapApiTokenToEntry`, the same mapper the live board
// uses, so the fee tier a row resolves here is resolved the way a row's is.

import { useMemo, useState } from "react";
import { Buffer as PackageBuffer } from "buffer";
import type { CreatorLaunchVM, DashboardData } from "@/lib/dashboard/types";
import { BigRedPanel, FeeSharingPanel, GoldPanel, LiquidityPanel } from "@/components/dashboard/DashboardPanels";
import { FeeShareSetup } from "@/components/feeSharing/FeeShareSetup";
import { isFeeSharingProgramConfiguredRaw } from "@/lib/feeSharing/constants";
import { GoldRewardsBlock } from "@/components/gold/GoldRewardsBlock";
import { FeesPanel } from "@/components/launchpad/TokenTradingView";
import { TerminalTokenRow } from "@/components/launchpad/TerminalTokenRow";
import { splitFromFeatures } from "@/lib/launchpad/badges";
import { mapApiTokenToEntry, type TerminalApiToken } from "@/lib/terminal/source";

// ── `next dev --turbo` ONLY: give the dev bundle's Buffer its 64-bit reads ──
// The app's decoders read u64 fields with `Buffer.from(bytes).readBigUInt64LE`.
// A production build (webpack) binds that `Buffer` to the `buffer` package,
// which has the 64-bit methods. Turbopack's dev bundle binds it to Next's own
// older copy, which does not — so under `npm run dev` every client-side decode
// of a u64 throws ("readBigUInt64LE is not a function"): the Gold panel and the
// share screen cannot read, and the pool's fee tier silently falls back to an
// estimate. This route exists to show what the chain says, so it lends the dev
// Buffer the package's methods, which is what production already runs. On the
// server, and in any bundle whose Buffer has them, it does nothing.
const BIGINT_METHODS = [
  "readBigUInt64LE",
  "readBigInt64LE",
  "readBigUInt64BE",
  "readBigInt64BE",
  "writeBigUInt64LE",
  "writeBigInt64LE",
  "writeBigUInt64BE",
  "writeBigInt64BE",
] as const;
(() => {
  const target = Buffer.prototype as unknown as Record<string, unknown>;
  const source = PackageBuffer.prototype as unknown as Record<string, unknown>;
  for (const method of BIGINT_METHODS) {
    if (typeof target[method] !== "function" && typeof source[method] === "function") target[method] = source[method];
  }
})();

/** What the launch's TokenLaunch row would say, read from the chain by the
 *  route (src/app/fee-sharing-preview/page.tsx). */
export interface FeeSharingPreviewFacts {
  mint: string;
  ticker: string;
  /** Market.creator — the wallet the creator-only controls answer to. */
  creatorWallet: string;
  graduated: boolean;
  /** Market.created_at, ISO — the row's createdAt. */
  createdAtIso: string;
  /** The launch's locked split; null on a launch without one. */
  split: { teamBps: number; devBps: number; holdersBps: number } | null;
  /** The row's `gold` flag: holders share above 0. */
  gold: boolean;
  /** The row's mirrored hour (0–23), null when the launch has none. */
  goldHourUtc: number | null;
  bigRedEnabled: boolean;
  bigRedBuybackBps: number | null;
  /** Indexer-only figures; 0 unless the query string supplied them. */
  marketCapUsd: number;
  volumeUsd24h: number;
}

function launchVm(f: FeeSharingPreviewFacts): CreatorLaunchVM {
  return {
    mint: f.mint,
    ticker: f.ticker,
    name: f.ticker,
    colorRgb: "74,222,128",
    logoUrl: null,
    phase: f.graduated ? "graduated" : "live",
    kind: "FAIR_LAUNCH",
    priceUsd: null,
    marketCapUsd: f.marketCapUsd,
    volume24hUsd: f.volumeUsd24h,
    change24hPct: 0,
    holderCount: 0,
    graduationPct: null,
    chain: "solana",
    features: {
      degenMode: false,
      whitelist: false,
      goldenHour: false,
      teamBps: f.split?.teamBps,
      devBps: f.split?.devBps,
      holdersBps: f.split?.holdersBps,
      tokenizedAgent: false,
      bigRed: f.bigRedEnabled,
      gold: f.gold,
      marketing: false,
      zeroCapGrant: null,
      zeroCapClaimedAt: null,
    },
    bigRed: {
      enabled: f.bigRedEnabled,
      buybackPct: f.bigRedBuybackBps != null ? f.bigRedBuybackBps / 100 : null,
      mode: "MANUAL",
      targetMcapUsd: null,
      potNative: 0,
    },
    goldHourUtc: f.goldHourUtc,
    quoteAssetKey: null,
    preLaunch: null,
    pool: null,
  };
}

function boardToken(f: FeeSharingPreviewFacts): TerminalApiToken {
  return {
    mintAddress: f.mint,
    chain: "solana",
    symbol: f.ticker,
    name: f.ticker,
    imageUrl: null,
    priceUsd: 0,
    marketCapUsd: f.marketCapUsd,
    volumeUsd24h: f.volumeUsd24h,
    change24hPct: 0,
    holderCount: 0,
    createdAt: f.createdAtIso,
    bondingCurvePct: null,
    graduated: f.graduated,
    creator: { handle: "creator", wallet: f.creatorWallet, followers: 0, following: 0 },
    dev: { wallet: f.creatorWallet, migrated: f.graduated, soldAgoMinutes: null },
    holders: { top10Pct: 0, breakdown: [], proTraders: 0 },
    risk: { insiderPct: 0, snipers: 0, bundlePct: 0 },
    engagement: { hearts: 0, diamonds: 0, views: 0, retweets: 0, comments: 0 },
    features: {
      teamBps: f.split?.teamBps,
      devBps: f.split?.devBps,
      holdersBps: f.split?.holdersBps,
      gold: f.gold,
      bigRed: f.bigRedEnabled,
      goldenHour: false,
      tokenizedAgent: false,
      marketing: false,
      pairUsdc: false,
    },
    goldHourUtc: f.goldHourUtc,
    bigRedBuybackBps: f.bigRedBuybackBps,
    quoteAssetKey: null,
  };
}

function Surface({ id, title, where, children }: { id: string; title: string; where: string; children: React.ReactNode }) {
  return (
    <section data-surface={id} className="mt-10">
      <h2 className="text-[15px] font-extrabold text-white">{title}</h2>
      <p className="mb-3 mt-0.5 text-[12px] text-[#8a938a]">{where}</p>
      {children}
    </section>
  );
}

const noop = () => undefined;

export function FeeSharingPreview({ facts }: { facts: FeeSharingPreviewFacts }) {
  const launch = useMemo(() => launchVm(facts), [facts]);
  const data = useMemo<DashboardData>(() => ({ launches: [launch], earnings: null, demo: false }), [launch]);
  const entry = useMemo(() => mapApiTokenToEntry(boardToken(facts)), [facts]);
  // The create console leaves its share step through Skip / Continue; here
  // the step just closes, and says which way it was left.
  const [left, setLeft] = useState<"skip" | "done" | null>(null);

  return (
    <div className="min-h-dvh bg-[#0e100e] px-6 py-8 font-sans text-white antialiased">
      <header className="max-w-[920px]">
        <h1 className="text-[18px] font-extrabold">Fee sharing — Preview · ${facts.ticker}</h1>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[12px] text-[#8a938a]" data-surface="facts">
          <dt>Mint</dt>
          <dd className="break-all font-mono text-[#c7cec7]">{facts.mint}</dd>
          <dt>Creator wallet</dt>
          <dd className="break-all font-mono text-[#c7cec7]">{facts.creatorWallet}</dd>
          <dt>Read from the chain as the row</dt>
          <dd className="text-[#c7cec7]">
            {facts.graduated ? "graduated" : "on the curve"} ·{" "}
            {facts.split ? `split team ${facts.split.teamBps} / dev ${facts.split.devBps} / holders ${facts.split.holdersBps} bps` : "no split"} ·{" "}
            {facts.goldHourUtc !== null ? `hour ${String(facts.goldHourUtc).padStart(2, "0")}:00 UTC` : "no hour"} ·{" "}
            {facts.bigRedEnabled ? "Big Red armed" : "Big Red off"}
          </dd>
        </dl>
      </header>

      <div className="max-w-[920px]">
        <Surface id="dashboard-bigred" title="Dashboard · Big Red tab" where="BigRedPanel, as DashboardView mounts it. The share screen is not here: it has its own tab.">
          <BigRedPanel data={data} selected={facts.mint} onSelect={noop} preview={false} />
        </Surface>

        <Surface id="dashboard-gold" title="Dashboard · Golden Hour tab" where="GoldPanel, as DashboardView mounts it.">
          <GoldPanel launch={launch} preview={false} />
        </Surface>

        <Surface id="dashboard-feesharing" title="Dashboard · Fee sharing tab" where="FeeSharingPanel, as DashboardView mounts it (after Gold) — the tab's header row, then the share screen as one card.">
          <FeeSharingPanel launch={launch} preview={false} />
        </Surface>

        <Surface id="dashboard-liquidity" title="Dashboard · Liquidity tab" where="LiquidityPanel, as DashboardView mounts it.">
          <LiquidityPanel launch={launch} preview={false} />
        </Surface>

        <Surface id="create-share-step" title="Create console · the step after a launch confirms" where="FeeShareSetup with the console's own props (intro, Skip, Continue).">
          {!isFeeSharingProgramConfiguredRaw() ? (
            <p className="text-[12px] text-[#8a938a]">The console does not show this step where the fee program id is unset.</p>
          ) : left ? (
            <p className="text-[12px] text-[#8a938a]">
              The step was left through {left === "skip" ? "Skip" : "Continue"}; the console would now open the coin.{" "}
              <button type="button" className="font-bold text-white underline" onClick={() => setLeft(null)}>
                Show it again
              </button>
            </p>
          ) : (
            <FeeShareSetup
              mint={facts.mint}
              ticker={facts.ticker}
              intro="Your coin is live on chain."
              onSkip={() => setLeft("skip")}
              onDone={() => setLeft("done")}
              doneLabel="Go to your coin"
            />
          )}
        </Surface>

        <Surface id="token-rewards" title="Token page · Rewards to holders" where="GoldRewardsBlock, as TokenTradingView mounts it.">
          <GoldRewardsBlock mint={facts.mint} ticker={facts.ticker} chain="solana" split={splitFromFeatures(entry.features)} />
        </Surface>

        <Surface id="token-fees" title="Token page · Fees tab" where="FeesPanel, as TokenTradingView's bottom panel mounts it.">
          <div className="h-[420px] rounded-xl border border-[#232723] bg-[#151815]">
            <FeesPanel entry={entry} />
          </div>
        </Surface>

        <Surface id="board-row" title="Board · token row" where="TerminalTokenRow — hover the contract glyph and the Fast Buy button for the fee popovers. Its buttons do nothing here.">
          <div className="max-w-[520px]">
            <TerminalTokenRow entry={entry} onOpen={noop} onFastBuy={noop} quickBuyUsd={0} />
          </div>
        </Surface>
      </div>
    </div>
  );
}
