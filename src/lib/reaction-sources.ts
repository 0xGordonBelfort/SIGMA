// Reaction-source adapters — map app subjects into the Clip Studio's
// ReactionSourceClip shape so ANY surface can offer "React" (camera over
// the subject, green screen / PiP) with a one-line adapter call.
//
// Base-layer rules (see ReactionSourceClip in clip-studio.ts):
//   video posts  → the video plays under the camera
//   image posts  → the image is the static base
//   text posts   → the body renders as a quote card on a dark canvas
//
// Callers MUST keep the returned object referentially stable while the
// studio is open (store it in state / useMemo) — the studio's
// reset-on-open keys on the reactionTo reference.

import type { PostCardData } from "@/components/post/PostCard";
import type { LivePredictionCardData } from "@/components/prediction-markets/LivePredictionCard";
import type { ReactionSourceClip } from "@/lib/clip-studio";

/** How many characters of a post body become the studio's title line
 *  (header sub + source-credit chip). The full body still renders on the
 *  canvas via postText. */
const TITLE_EXCERPT_LEN = 80;

function excerpt(text: string, len = TITLE_EXCERPT_LEN): string {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > len ? `${t.slice(0, len - 1)}…` : t;
}

/** Generic builder for bespoke subjects (tokens, markets, bounties…) —
 *  site code fills whatever visual fields it has and gets a valid source. */
export function makeReactionSource(fields: {
  id: string;
  title: string;
  videoUrl?: string | null;
  thumbnailUrl?: string | null;
  postText?: string | null;
  durationSec?: number | null;
  author: {
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  };
}): ReactionSourceClip {
  return {
    id: fields.id,
    title: fields.title,
    videoUrl: fields.videoUrl ?? null,
    thumbnailUrl: fields.thumbnailUrl ?? null,
    postText: fields.postText ?? null,
    durationSec: fields.durationSec ?? null,
    author: fields.author,
  };
}

/** Prediction market → reaction source: the market image (when set) is
 *  the base layer, otherwise the question renders as the quote-card
 *  canvas. Markets have no author — "@market" is the house credit. */
export function reactionSourceFromMarket(
  market: LivePredictionCardData
): ReactionSourceClip {
  return makeReactionSource({
    id: market.id,
    title: market.question,
    thumbnailUrl: market.imageUrl,
    postText: market.question,
    author: { username: "market" },
  });
}

/** Timeline post → reaction source.
 *  - VIDEO/MIXED posts: first video media plays as the base.
 *  - PHOTO posts: first image is the static base.
 *  - TEXT posts: the body renders as the quote-card base. */
export function reactionSourceFromPost(post: PostCardData): ReactionSourceClip {
  const video = post.media.find((m) => m.kind === "video");
  const image = post.media.find((m) => m.kind === "image");
  const body = post.body?.trim() || null;
  return makeReactionSource({
    id: post.id,
    title: body
      ? excerpt(body)
      : video
        ? `@${post.author.username}'s clip`
        : `@${post.author.username}'s post`,
    videoUrl: video?.url ?? null,
    thumbnailUrl: video?.thumbnailUrl ?? image?.url ?? null,
    durationSec: video?.durationSec ?? null,
    // Only text-first posts use the quote-card base; posts with media keep
    // the media as the visual and the text stays in the title/credit chip.
    postText: !video && !image ? body : null,
    author: {
      username: post.author.username,
      displayName: post.author.displayName,
      avatarUrl: post.author.avatarUrl,
    },
  });
}
