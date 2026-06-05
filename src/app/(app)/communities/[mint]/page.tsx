"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { getTerminalEntryByMint } from "@/components/launchpad/terminalData";

// Per-token Community page. Reached from the Communities button on each
// Sigma Terminal / Quick Trade token card via terminalLinks.community(mint).
// The token is resolved deterministically from the mint in the URL, so the
// page always lands on the right token's community. An unknown mint falls
// back to a "not found" state rather than throwing.
//
// Client component: the terminal dataset (getTerminalEntryByMint) is a
// client module — it seeds engagement counters that are marked "use
// client" — so the lookup has to run in the browser, not on the server.
//
// The community experience itself (chat, holders, gated rooms) is still a
// future build; this page confirms the correct token binding and shows a
// scoped placeholder.
export default function TokenCommunityPage() {
  const params = useParams<{ mint: string }>();
  const mint = Array.isArray(params.mint) ? params.mint[0] : params.mint;
  const entry = mint ? getTerminalEntryByMint(mint) : null;

  if (!entry) {
    return (
      <div>
        <Link
          href="/communities"
          className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-white transition mb-4"
        >
          <ArrowLeft size={16} /> All communities
        </Link>
        <Card className="p-8 text-center">
          <Users size={32} className="mx-auto mb-3 text-ink-400" />
          <h2 className="font-semibold mb-1">Community not found</h2>
          <p className="text-sm text-ink-400 max-w-sm mx-auto">
            We couldn&apos;t find a community for this token. It may have been
            removed, or the link is out of date.
          </p>
        </Card>
      </div>
    );
  }

  const { launch } = entry;

  return (
    <div>
      <Link
        href="/communities"
        className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-white transition mb-4"
      >
        <ArrowLeft size={16} /> All communities
      </Link>

      <div className="flex items-center gap-3 mb-4">
        <span className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-ink-900 ring-1 ring-inset ring-white/10 inline-flex items-center justify-center text-[28px] leading-none">
          {launch.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={launch.imageUrl}
              alt=""
              aria-hidden
              className="h-full w-full object-cover"
            />
          ) : (
            launch.emoji
          )}
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold leading-tight truncate">
            {launch.name}{" "}
            <span className="text-ink-400 font-semibold">${launch.ticker}</span>
          </h1>
          <p className="text-sm text-ink-400">
            Community · {launch.holders.toLocaleString()} holders
          </p>
        </div>
      </div>

      <Card className="p-8 text-center">
        <Users size={32} className="mx-auto mb-3 text-ink-400" />
        <h2 className="font-semibold mb-1">
          The ${launch.ticker} community is coming soon
        </h2>
        <p className="text-sm text-ink-400 max-w-sm mx-auto">
          Token-gated chat, holder leaderboards, and creator updates for{" "}
          {launch.name} will live here. Hold ${launch.ticker} to get in early.
        </p>
      </Card>
    </div>
  );
}
