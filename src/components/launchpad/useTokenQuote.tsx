"use client";

// useTokenQuote — shared repost / quote-post wiring for the launchpad
// list rows (Trending, Recent Trades, Holders, Callouts). Each row's
// RepostEntryMenu calls:
//   • openQuote(launch) → opens CreatePostModal pre-set to quote the
//     token, so posting creates a real token Q-card on the timeline.
//   • repost(launch)    → fires an immediate empty-comment Q-card.
//
// The composer is portaled to <body> inside a high-z layer so it sits
// ABOVE the launch detail modal (z-[200] + paint containment), which
// would otherwise clip / hide a composer rendered inline.

import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { FakeSigmaLaunch } from "./fakeLaunches";

// Lazy so the post composer isn't pulled into the initial bundle of
// pages that render these lists (notably the Creator Tokens rail via
// TokenChatHoldersPanel) — it only loads when a quote is opened.
const CreatePostModal = lazy(() =>
  import("@/components/post/CreatePostModal").then((m) => ({
    default: m.CreatePostModal,
  }))
);

export function useTokenQuote() {
  const [quoteLaunch, setQuoteLaunch] = useState<FakeSigmaLaunch | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  function openQuote(launch: FakeSigmaLaunch) {
    setQuoteLaunch(launch);
  }

  async function repost(launch: FakeSigmaLaunch) {
    try {
      await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: null,
          media: [],
          quotedLaunchMint: launch.mint,
        }),
      });
    } catch {
      /* best-effort — the Q-card surfaces on the timeline on next load */
    }
  }

  const composer =
    mounted && quoteLaunch
      ? createPortal(
          <div className="fixed inset-0 z-[220]">
            <Suspense fallback={null}>
              <CreatePostModal
                open
                quotedLaunch={quoteLaunch}
                onClose={() => setQuoteLaunch(null)}
              />
            </Suspense>
          </div>,
          document.body
        )
      : null;

  return { openQuote, repost, composer };
}
