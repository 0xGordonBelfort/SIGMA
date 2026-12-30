// Posting a thesis from one of the phone's own screens: the Create Thesis
// drawer (ThesisDrawer), and a market opened with no thesis to stand on, whose
// question is posted as one (SeedMarket).
//
// POST /api/theses, the route the desktop's Create Thesis posts to. An answer
// that is lost is looked for on the token's own list (lookUp.ts has why), so
// the screen says it is posted or it is not.

import type { PostCardData } from "@/components/post/PostCard";
import type { TokenThesesAnswer, TokenThesis } from "@/lib/thesis/tokenTheses";
import type { CreateThesisBody } from "@/lib/thesis/types";
import { apiErrorMessage, type ApiErrorBody } from "@/lib/ui/toast";
import { NO_CONNECTION, lookUp } from "./lookUp";

/** The route's codes that come without a sentence of their own (the desktop
 *  modal's table). */
const ERROR_COPY: Record<string, string> = {
  UNAUTHORIZED: "Sign in to post a thesis.",
  RATE_LIMITED: "You're posting quickly. Try again in a moment.",
};
const POST_FAILED = "The thesis was not posted. Try again.";

export interface SentThesis {
  ok: true;
  /** What a market names it by: its own id, or its post's. */
  id: string | null;
  /** The post as the feed takes it. Null when the answer had none. */
  post: PostCardData | null;
  /** The Diamond Points the server recorded for the post. */
  diamonds: number;
}

/** The created post with its lists filled in, as the feed's listener takes it
 *  (the way the desktop modal fills them). */
function toFeedPost(raw: PostCardData): PostCardData {
  return {
    ...raw,
    media: raw.media ?? [],
    counts: raw.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
    viewer: raw.viewer ?? { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
    reactions: raw.reactions ?? [],
  };
}

/** `thesesFrom` is the token's own list; null for something that has none. */
export async function sendThesis(body: CreateThesisBody, thesesFrom: string | null): Promise<SentThesis | { ok: false; message: string; code?: string }> {
  const sentAt = Date.now();
  const res = await fetch("/api/theses", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) {
    if (thesesFrom === null) return { ok: false, message: NO_CONNECTION };
    let found: TokenThesis | undefined;
    const there = await lookUp<TokenThesesAnswer>(thesesFrom, (answer) => {
      found = answer.theses.find((o) => o.mine && o.text === body.text && o.at > sentAt - 60_000);
      return found !== undefined;
    });
    if (there) return { ok: true, id: found?.id ?? null, post: null, diamonds: 0 };
    return { ok: false, message: there === null ? NO_CONNECTION : POST_FAILED };
  }
  const data = (await res.json().catch(() => null)) as (ApiErrorBody & { post?: PostCardData | null; diamonds?: unknown }) | null;
  if (!res.ok) return { ok: false, message: apiErrorMessage(data, ERROR_COPY, POST_FAILED), code: typeof data?.error === "string" ? data.error : undefined };
  return {
    ok: true,
    id: data?.post?.id ?? null,
    post: data?.post?.id ? toFeedPost(data.post) : null,
    diamonds: typeof data?.diamonds === "number" && Number.isFinite(data.diamonds) ? data.diamonds : 0,
  };
}

/** Puts a posted thesis at the top of the feed. `seededUsd` is what a market
 *  opened on it since was seeded with: its card then has that market, the
 *  money sign green and the dollars in it, as the feed's own next read will. */
export function handToFeed(post: PostCardData, seededUsd: number | null = null): void {
  const detail: PostCardData =
    seededUsd !== null && post.thesis ? { ...post, thesis: { ...post.thesis, market: "live", marketVolumeUsd: seededUsd } } : post;
  window.dispatchEvent(new CustomEvent<PostCardData>("sigma:post-created", { detail }));
}
