"use client";

// LaunchRows — the phone homepage's two lists of SIGMA LAUNCHES: Graduated and
// Bonding (founder 2026-12-22, HomeBoard).
//
// The market board's pills (Trending, Top Gainers) read the external market
// feed. These two are about tokens launched HERE, so they read the launch
// board — the Terminal's own columns, the source the trending carousel above
// them ranks from:
//   graduated   the board's graduated column, biggest market cap first.
//   bonding     the two columns still on the curve (new + final stretch),
//               biggest market cap first.
// (A third list, Community, was built with these and dropped the same day when
// he cut it from the row.)
//
// ── THE SAME ROW, THE SAME CLICK ──
// The rows are the board's TokenRow, so a launch reads exactly as a market
// token does, and a tap opens the docking station's ticket (its modal shell on
// a phone) for the launch itself — never a buy control on the row (founder
// 2026-11-25).
//
// ── THREE STATES, NEVER CONFLATED (the boards' rule) ──
// loading with nothing yet → a spinner; a failed read with nothing to show →
// says so, with a Retry that re-reads; empty → says what would appear here.
// With no launches yet the honest answer is the empty one.
//
// ── FIXTURES ──
// Only with the viewer's demo switch on, by the rule PageRailAlternator
// states, and then under the boards' sample banner: a fixture list must never
// pass for the market.

import { useMemo } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useOpenTokenSemi } from "@/components/dock/useOpenTokenSemi";
import type { TerminalEntry } from "@/components/launchpad/terminalData";
import { getMockTerminalColumns } from "@/lib/terminal/source";
import { useTerminalColumns } from "@/lib/terminal/useTerminalColumns";
import { TokenRow } from "../creators/TokenRow";
import { PanelEmpty, PanelNotice } from "../creators/panels/PanelShared";
import type { BoardToken } from "../creators/useWorkspaceTokens";

export type LaunchView = "graduated" | "bonding";

const EMPTY: Record<LaunchView, { title: string; body: string }> = {
  graduated: {
    title: "Nothing has graduated yet",
    body: "Tokens land here once they leave the bonding curve.",
  },
  bonding: {
    title: "Nothing is bonding right now",
    body: "New launches sit here until they graduate.",
  },
};

const finite = (n: number | null | undefined): number | null =>
  typeof n === "number" && Number.isFinite(n) ? n : null;

/** A launch dressed as the row's BoardToken.
 *
 *  The board route sends an unpriced launch's cap, price and move as 0 (the
 *  filter adapter's note, lib/filters/predicate fromTerminalEntry). A 0 here
 *  is "no price yet", not a measurement, so an unpriced launch gets null
 *  figures and the row prints its em dash. */
export function boardTokenFor(e: TerminalEntry): BoardToken {
  const l = e.launch;
  const cap = finite(l.marketCapUsd);
  const priced = cap !== null && cap > 0;
  return {
    key: `launch:${l.mint}`,
    chain: l.chain ?? "solana",
    chainLabel: "",
    tokenAddress: l.mint,
    symbol: l.ticker,
    name: l.name,
    imageUrl: l.imageUrl ?? l.logoUrl ?? null,
    dexUrl: null,
    priceUsd: priced ? finite(l.priceUsd) : null,
    marketCapUsd: priced ? cap : null,
    volume24hUsd: priced ? finite(l.volumeUsd24h) : null,
    liquidityUsd: null,
    change24hPct: priced ? finite(l.change24h) : null,
    pairCreatedAt: l.launchedAt || null,
    sample: false,
  };
}

const byCap = (a: TerminalEntry, b: TerminalEntry) =>
  (finite(b.launch.marketCapUsd) ?? 0) - (finite(a.launch.marketCapUsd) ?? 0);

export function LaunchRows({ view }: { view: LaunchView }) {
  const demo = useDemoMode();
  const live = useTerminalColumns("trending", { seedFromLastGood: true });
  const mock = useMemo(
    () => (demo ? getMockTerminalColumns("trending") : undefined),
    [demo]
  );
  const columns = mock ?? live.columns;
  const { openTokenSemi, portal } = useOpenTokenSemi();

  const entries = useMemo(
    () =>
      view === "graduated"
        ? [...columns.graduated].sort(byCap)
        : [...columns.new, ...columns.mid].sort(byCap),
    [columns, view]
  );

  const rows = useMemo(
    () => entries.map((entry) => ({ entry, token: boardTokenFor(entry) })),
    [entries]
  );

  if (rows.length === 0) {
    if (!mock && live.loading) {
      return (
        <div className="flex h-full items-center justify-center text-ink-400">
          <Loader2 size={16} className="animate-spin" />
        </div>
      );
    }
    if (!mock && live.error) {
      return (
        <PanelEmpty
          title="Couldn't load the launch board"
          body="The launch board didn't answer."
          action={{ label: "Retry", icon: <RotateCw size={13} />, onClick: live.refresh }}
        />
      );
    }
    return <PanelEmpty title={EMPTY[view].title} body={EMPTY[view].body} />;
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {!mock && live.error && (
        <PanelNotice onRetry={live.refresh}>Live updates paused.</PanelNotice>
      )}
      {rows.map(({ entry, token }) => (
        <TokenRow
          key={token.key}
          token={token}
          selected={false}
          onOpen={() => openTokenSemi(entry.launch)}
        />
      ))}
      {/* The no-dock branch (a phone) portals its ticket from here. */}
      {portal}
    </div>
  );
}
