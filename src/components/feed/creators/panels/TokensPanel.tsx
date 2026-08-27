"use client";

// TokensPanel — the center dock's token list.
//
// Every chip is a client-side view over ONE shared fetch of
// /api/launchpad/newest (see useWorkspaceTokens: one poller for the whole
// workspace, however many panels are open). No chip invents data: a chip
// with nothing behind it would be worse than no chip, so the rail only
// carries orderings and filters the rows actually support.
//
//   Trending   volumeUsd24h desc      New Pairs   createdAt desc (route order)
//   Top Gainers change24h desc        Live        isLive
//   Graduated  phase === graduated    Watchlist   useLocalFavorites (local)

import { useMemo } from "react";
import { Loader2, RotateCw, Star } from "lucide-react";
import { useLocalFavorites } from "@/lib/launchpad/useLocalFavorites";
import { useWorkspaceTokens, type WorkspaceLaunch } from "../useWorkspaceTokens";
import { TokenRow } from "../TokenRow";
import { PanelEmpty, PanelNotice } from "./PanelShared";

function order(rows: WorkspaceLaunch[], chip: string, favorites: Set<string>) {
  const num = (n: number | null | undefined) =>
    typeof n === "number" && Number.isFinite(n) ? n : -Infinity;
  switch (chip) {
    case "trending":
      return rows.slice().sort((a, b) => num(b.volumeUsd24h) - num(a.volumeUsd24h));
    case "gainers":
      return rows.slice().sort((a, b) => num(b.change24h) - num(a.change24h));
    case "live":
      return rows.filter((r) => r.isLive);
    case "graduated":
      return rows.filter((r) => r.phase === "graduated");
    case "watchlist":
      return rows.filter((r) => favorites.has(r.mint));
    case "newpairs":
    default:
      // The route already returns createdAt desc — re-sorting here would
      // only be a chance to disagree with it.
      return rows;
  }
}

export function TokensPanel({
  chip,
  dockedMint,
  onOpen,
}: {
  chip: string;
  dockedMint: string | null;
  onOpen: (launch: WorkspaceLaunch) => void;
}) {
  const { rows, loading, failed, loaded, reload } = useWorkspaceTokens();
  const { mints: favorites } = useLocalFavorites();

  const view = useMemo(
    () => order(rows, chip, favorites),
    [rows, chip, favorites]
  );

  if (!loaded && loading) {
    return (
      <div className="flex h-full items-center justify-center text-ink-400">
        <Loader2 size={16} className="animate-spin" />
      </div>
    );
  }

  if (view.length === 0) {
    // The empty state names the CHIP, not the panel — "no tokens" under a
    // Watchlist chip would read as a broken feed rather than an empty list.
    if (chip === "watchlist") {
      return (
        <PanelEmpty
          icon={<Star size={18} />}
          title="Nothing on your watchlist"
          body="Star a token anywhere on Sigma and it shows up here."
        />
      );
    }
    return (
      <PanelEmpty
        title={failed ? "Couldn't load tokens" : "No tokens yet"}
        body={
          failed
            ? "The launch feed didn't answer."
            : "Newly launched creator tokens land here first."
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
      {/* A failed POLL keeps the rows on screen and says so above them —
          blanking a populated list because one refresh failed is worse
          than showing slightly stale rows with a visible retry. */}
      {failed && <PanelNotice onRetry={reload}>Live updates paused.</PanelNotice>}
      {view.map((launch) => (
        <TokenRow
          key={launch.mint}
          launch={launch}
          selected={dockedMint === launch.mint}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
