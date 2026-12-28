// What the four sample posts at the top of the timeline stand for on a phone,
// with the viewer's Demo switch on (phase2DemoQCards has their words): one
// thesis of each kind the approved card has, on real tokens at real prices, by
// post id.
//
//   demo-qcard-token-quote     held, with a target, and a market Yes leads
//   demo-qcard-token-repost    a token somebody shared and holds: no side
//   demo-qcard-token-quote-2   a perp, "x10 LONG", and no market yet
//   demo-qcard-market-quote    held, with a target, and a market No leads
//
// And the posts that stand where the feed suggests a market (phoneFeed): theses
// of other people, each with a market open on it.
//
// Loaded only when it is needed (FeedTabs).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { sampleMarkets, sampleTokens } from "@/components/feed/home/thesisSamples";
import type { PostCardData } from "@/components/post/PostCard";
import { unitOf } from "@/components/token/phone/phoneTokenMath";
import { sampleTheses } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { getPersonaByHandle } from "@/lib/mock-content";
import type { PostThesis } from "@/lib/thesis/tokenTheses";

export interface TimelineSamples {
  /** What stands under a sample post, by the post's id. */
  under: ReadonlyMap<string, PostThesis>;
  suggested: readonly PostCardData[];
}

/** Nobody one of the four is by. */
const SUGGESTED_BY = ["ashbuilds", "leofounder", "ronanmint", "junodelta"];
/** As many as there are sample people to have written one (post/phone/sampleReplies). */
const COMMENTS = 7;

let made: TimelineSamples | null = null;

export function timelineSamples(board: readonly BoardToken[], perps: readonly UniverseMarket[]): TimelineSamples {
  if (made) return made;
  const now = Date.now();
  const { spot, pairs } = sampleTokens(board, perps);
  const under = new Map<string, PostThesis>();
  const left = [...spot];
  // One of its samples (tabSamples sampleTheses), on the next token whose holder
  // got in under the target.
  const put = (post: string, kind: string, over: Partial<PostThesis> = {}) => {
    const offered = left.flatMap((token) => {
      const thesis = sampleTheses(token, now).find((t) => t.id.endsWith(`-${kind}`));
      return thesis ? [{ token, thesis }] : [];
    });
    const pick = offered.find(({ thesis: t }) => !t.targetUsd || !t.entryUsd || t.entryUsd < t.targetUsd) ?? offered[0];
    if (!pick) return;
    left.splice(left.indexOf(pick.token), 1);
    under.set(post, { thesis: pick.thesis, priceUsd: pick.token.priceUsd, capUsd: pick.token.capUsd, ...over });
  };
  put("demo-qcard-token-quote", "a");
  put("demo-qcard-token-repost", "d", { shared: true });
  put("demo-qcard-market-quote", "b");
  const perp = pairs[0];
  const long = perp && sampleTheses(perp, now).find((t) => t.id.endsWith("-c"));
  if (perp && long) {
    under.set("demo-qcard-token-quote-2", { thesis: { ...long, marketMint: `perp:${perp.mint}` }, priceUsd: perp.priceUsd, capUsd: null });
  }
  // On the tokens and perps the four leave free, with the target still ahead.
  const free = [...left, ...pairs.slice(1)];
  const suggested = sampleMarkets(board, perps)
    .flatMap((thesis) => {
      const on = free.find((t) => thesis.marketMint === (t.perpMax === undefined ? t.mint : `perp:${t.mint}`));
      const { entryUsd, targetUsd, stance } = thesis;
      return on && (!entryUsd || !targetUsd || targetUsd > entryUsd === (stance !== "SHORT")) ? [{ thesis, on }] : [];
    })
    .slice(0, SUGGESTED_BY.length)
    .flatMap(({ thesis, on }, i): PostCardData[] => {
      const who = getPersonaByHandle(SUGGESTED_BY[i]);
      if (!who) return [];
      const { id: by, username, displayName, avatarUrl, badges } = who;
      const id = `demo-suggested-${username}`;
      const hearts = Math.round(thesis.hearts * (0.4 + unitOf(id)));
      under.set(id, {
        thesis: { ...thesis, hearts, author: { id: by, handle: username, name: displayName, avatarUrl, x: null } },
        priceUsd: on.priceUsd,
        capUsd: on.perpMax === undefined ? on.capUsd : null,
      });
      return [
        {
          id,
          body: thesis.text,
          type: "TEXT",
          createdAt: new Date(thesis.at).toISOString(),
          author: { id: by, username, displayName, avatarUrl, badges },
          media: [],
          counts: { likes: hearts, comments: Math.min(thesis.comments ?? 0, COMMENTS), reposts: Math.round(hearts / 9), bookmarks: 0 },
          viewer: { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
          stream: null,
          quotedPost: null,
        },
      ];
    });
  made = { under, suggested };
  return made;
}
