"use client";

// TokensPanel — the center dock's REAL multi-chain token list.
//
// Every chip is a client-side view over ONE shared fetch of
// /api/market-tokens (see useWorkspaceTokens: one poller for the whole
// workspace, however many panels are open). Orderings and chain filters
// only — no chip claims a dimension the data does not carry.

import { useMemo } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { useWorkspaceTokens, type BoardToken } from "../useWorkspaceTokens";
import { TokenRow } from "../TokenRow";
import { PanelEmpty, PanelNotice, SampleDataBanner, StaleBanner } from "./PanelShared";

const CHAIN_CHIPS = new Set([
  "solana",
  "base",
  "bsc",
  "ethereum",
  "hyperevm",
  "robinhood",
]);

function view(rows: BoardToken[], chip: string): BoardToken[] {
  if (CHAIN_CHIPS.has(chip)) return rows.filter((r) => r.chain === chip);

  // Rows with no value for the active ordering are dropped, not sorted to
  // the bottom as zeroes — an unpriced token is not a token worth $0.
  const by = (f: (r: BoardToken) => number | null) =>
    rows
      .filter((r) => typeof f(r) === "number" && Number.isFinite(f(r) as number))
      .sort((a, b) => (f(b) as number) - (f(a) as number));

  switch (chip) {
    case "gainers":
      return by((r) => r.change24hPct);
    case "mcap":
      return by((r) => r.marketCapUsd);
    case "liquidity":
      return by((r) => r.liquidityUsd);
    case "trending":
    default:
      return by((r) => r.volume24hUsd);
  }
}

export function TokensPanel({
  chip,
  selectedKey,
  onOpen,
}: {
  chip: string;
  selectedKey: string | null;
  onOpen: (token: BoardToken) => void;
}) {
  const { rows, loading, failed, loaded, usingFallback, stale, reload } =
    useWorkspaceTokens();

  const list = useMemo(() => view(rows, chip), [rows, chip]);

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <PanelEmpty
        title={failed ? "Couldn't load the market" : "Nothing here"}
        body={
          failed
            ? "The market feed didn't answer."
            : CHAIN_CHIPS.has(chip)
              ? "No tokens indexed on this chain yet."
              : "The market sync hasn't run yet."
        }
        action={
          failed
            ? { label: "Retry", icon: <RotateCw size={13} />, onClick: reload }
            : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-0.5 px-1.5 pb-2">
      {/* A fixture board must NEVER be mistaken for live market data. */}
      {usingFallback && <SampleDataBanner onRetry={reload} />}
      {!usingFallback && stale && <StaleBanner onRetry={reload} />}
      {failed && !usingFallback && (
        <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>
      )}
      {list.map((token) => (
        <TokenRow
          key={token.key}
          token={token}
          selected={selectedKey === token.key}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
