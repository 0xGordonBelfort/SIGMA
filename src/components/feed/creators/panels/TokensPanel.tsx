"use client";

// TokensPanel — the center dock's REAL multi-chain token list.
//
// Every chip is a client-side view over ONE shared fetch of
// /api/market-tokens (see useWorkspaceTokens: one poller for the whole
// workspace, however many panels are open). Orderings and chain filters
// only — no chip claims a dimension the data does not carry.

import { useMemo } from "react";
import { Loader2, RotateCw, Star } from "lucide-react";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useWorkspaceTokens, type BoardToken } from "../useWorkspaceTokens";
import { TokenRow } from "../TokenRow";
import { PanelEmpty, PanelNotice, SampleDataBanner, StaleBanner } from "./PanelShared";

/** Chips with no data source behind them for external tokens, and the one
 *  line each says why. Rendering an empty list would read as "no tokens
 *  match", which is a claim about the market rather than about us. */
const UNBACKED: Record<string, string> = {
  crypto:
    "Tokens aren't categorised yet — the market feed doesn't report a sector.",
  mostheld:
    "Holder counts aren't available from the market feed for these tokens.",
  graduated:
    "\u201cGraduated\u201d is a Sigma launch milestone. These tokens already trade elsewhere, so they never had one.",
  // Sigma DEX is real code, but it has no mainnet deployment and no live
  // pools yet, so the set of Sigma-native tokens is currently empty. Saying
  // that plainly beats an empty list (which reads as "no matches") and beats
  // a filter that would quietly show external tokens under our own name.
  sigmadex:
    "Sigma DEX doesn\u2019t have any live pools yet \u2014 every token on this board trades on an external venue. Sigma-native tokens will appear here once the first pool goes live.",
};

function view(rows: BoardToken[], chip: string, favorites: Set<string>): BoardToken[] {
  const num = (n: number | null) =>
    typeof n === "number" && Number.isFinite(n) ? n : null;
  const by = (f: (r: BoardToken) => number | null) =>
    rows
      .filter((r) => num(f(r)) !== null)
      .sort((a, b) => (f(b) as number) - (f(a) as number));

  switch (chip) {
    case "watchlist":
      // Favourites are keyed by the row's own identity (chain:address), the
      // same key the star writes.
      return rows.filter((r) => favorites.has(r.key));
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
  const { mints: favorites } = useLocalFavorites();

  const list = useMemo(() => view(rows, chip, favorites), [rows, chip, favorites]);

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  // A chip with no data source says WHY, in its own words. "No tokens
  // match" would blame the market for something that is missing on our side.
  if (UNBACKED[chip]) {
    return <PanelEmpty title="Not available yet" body={UNBACKED[chip]} />;
  }

  if (list.length === 0) {
    return (
      <PanelEmpty
        icon={chip === "watchlist" ? <Star size={18} /> : undefined}
        title={
          failed
            ? "Couldn't load the market"
            : chip === "watchlist"
              ? "Nothing on your watchlist"
              : "Nothing here"
        }
        body={
          failed
            ? "The market feed didn't answer."
            : chip === "watchlist"
              ? "Star a token to keep an eye on it here."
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
