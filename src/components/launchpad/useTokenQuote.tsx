"use client";

// useTokenQuote — shared repost / quote-post wiring for the launchpad
// list rows (Trending, Recent Trades, Holders, Callouts). Each row's
// RepostEntryMenu calls:
//   • openQuote(launch) → opens CreatePostModal pre-set to quote the
//     token, so posting creates a real token Q-card on the timeline.
//   • repost(launch)    → fires an immediate empty-comment Q-card.
//   • openReact(launch) → opens the Clip Studio in reaction mode over
//     the token (camera green-screen/PiP over its banner/art).
//
// The composer is portaled to <body> inside a high-z layer so it sits
// ABOVE the launch detail modal (z-[200] + paint containment), which
// would otherwise clip / hide a composer rendered inline.

import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ReactStudioLauncher } from "@/components/post/ReactStudioLauncher";
import type { ReactionSourceClip } from "@/lib/clip-studio";
import { makeReactionSource } from "@/lib/reaction-sources";
import type { FakeSigmaLaunch } from "./fakeLaunches";
import { flashItemToast } from "./standardItemActions";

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
  const [reactSource, setReactSource] = useState<ReactionSourceClip | null>(
    null
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  function openQuote(launch: FakeSigmaLaunch) {
    setQuoteLaunch(launch);
  }

  // Token → reaction source: banner/art as the static base (falls back to
  // the tagline as a quote card), state-held so the reference stays stable
  // while the studio is open.
  function openReact(launch: FakeSigmaLaunch) {
    setReactSource(
      makeReactionSource({
        id: launch.mint,
        title: `$${launch.ticker} — ${launch.name}`,
        thumbnailUrl: launch.bannerUrl ?? launch.imageUrl ?? launch.logoUrl,
        postText: launch.tagline ?? launch.name,
        author: { username: launch.creator },
      })
    );
  }

  async function repost(launch: FakeSigmaLaunch) {
    // This used to ignore BOTH the response status and any thrown error, so a
    // 401 (signed out) or a 5xx produced no post and NO feedback — the user
    // saw the menu close and believed they had reposted. Confirm or explain.
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: null,
          media: [],
          quotedLaunchMint: launch.mint,
        }),
      });
      if (!res.ok) {
        flashItemToast(
          res.status === 401
            ? "Sign in to repost."
            : "Couldn't repost — try again."
        );
        return;
      }
      flashItemToast(`Reposted $${launch.ticker}`);
    } catch {
      flashItemToast("Couldn't repost — check your connection.");
    }
  }

  const composer = mounted ? (
    <>
      {quoteLaunch &&
        createPortal(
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
        )}
      {/* Clip Studio in reaction mode — portals itself to <body>, lazy
          until the first open. */}
      <ReactStudioLauncher
        source={reactSource}
        onClose={() => setReactSource(null)}
      />
    </>
  ) : null;

  return { openQuote, repost, openReact, composer };
}
