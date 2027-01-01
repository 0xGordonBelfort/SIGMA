import "server-only";

// X search client — the networked half of the grind pipeline.
//
// Spec: X_AUTHORIZATION_SPEC.md §5. Auth is APP-ONLY bearer (X_BEARER_TOKEN),
// never a user's OAuth token: `public_metrics` is visible to anyone holding a
// bearer and needs no user context, so the pipeline retains no live user
// tokens at all. The user's OAuth round-trip exists only to prove the binding
// (spec §3.6) and its token can be discarded the moment the numeric id is
// captured. That is a real liability reduction, not a nicety.
//
// VERIFIED 2026-10-14 against the live token:
//   • the token authenticates — a malformed bearer returns 401, ours returns
//     402, so the account and project resolve
//   • GET /2/usage/tweets returns 200 and is FREE (it is not a post read)
//   • project_cap = 3,000,000/month, cap_reset_day = 19
//   • every search returns 402 "credits depleted" — the credit balance is
//     zero, so NOTHING can be pulled until credits are purchased
//
// ⚠️ THE 402 IS THE CURRENT STATE OF THE WORLD, not a hypothetical branch.
// Until credits are added, every call here fails that way by design.

import { X_REQUEST_TIMEOUT_MS } from "@/lib/marketing/constants";
import type { XAccountFacts } from "./fairPlay";

const API = "https://api.x.com/2";

/** Credit balance is zero. Distinct from every other failure because it is
 *  the one a retry can never fix and a human must act on — see the §8 budget
 *  guard and the §5.2 note that a gap longer than 7 days is UNRECOVERABLE on
 *  recent search. Silently retrying this is how a recoverable billing lapse
 *  becomes permanently missing leaderboard history. */
export class XCreditsDepletedError extends Error {
  readonly kind = "CREDITS_DEPLETED" as const;
  constructor() {
    super("X API credits depleted — purchase credits at console.x.com");
  }
}

export class XUnauthorizedError extends Error {
  readonly kind = "UNAUTHORIZED" as const;
  constructor() {
    super("X_BEARER_TOKEN missing, malformed, or revoked");
  }
}

export class XRateLimitedError extends Error {
  readonly kind = "RATE_LIMITED" as const;
  constructor(readonly resetAt: Date | null) {
    super(`X API rate limited${resetAt ? ` until ${resetAt.toISOString()}` : ""}`);
  }
}

/** X refused THIS request — any 4xx but the three above: a query it will not
 *  run (400), an endpoint the project's access does not include (403 — full-
 *  archive search needs pay-per-use, X_AUTHORIZATION_SPEC §1). Unlike those
 *  three it says nothing about the next request, so the grind pull answers it
 *  per tag (skipped, named, walked again next run) and walks every other tag.
 *  A 5xx stays a plain Error: X failing is not one tag's fault. */
export class XRequestRejectedError extends Error {
  readonly kind = "REQUEST_REJECTED" as const;
  constructor(readonly status: number, readonly detail: string) {
    super(`X API ${status}: ${detail}`);
  }
}

function bearer(): string {
  const t = process.env.X_BEARER_TOKEN;
  if (!t) throw new XUnauthorizedError();
  return t;
}

async function call<T>(path: string, params: Record<string, string>, timeoutMs?: number): Promise<T> {
  const url = `${API}${path}?${new URLSearchParams(params).toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${bearer()}` },
    cache: "no-store",
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });

  if (res.status === 401) throw new XUnauthorizedError();
  if (res.status === 402) throw new XCreditsDepletedError();
  if (res.status === 429) {
    const reset = res.headers.get("x-rate-limit-reset");
    throw new XRateLimitedError(reset ? new Date(Number(reset) * 1000) : null);
  }
  if (res.status >= 400 && res.status < 500) {
    throw new XRequestRejectedError(res.status, (await res.text()).slice(0, 300));
  }
  if (!res.ok) {
    throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

/** Monthly read budget, straight from X — not locally accounted.
 *
 *  This endpoint is FREE (verified: 200 while every search 402s), which makes
 *  it strictly better than the local read-counter the spec originally
 *  proposed. Local accounting drifts the moment a retry, a parallel job, or a
 *  manual backfill spends reads the counter never saw; this is the number X
 *  itself will bill against. */
export async function getUsage(): Promise<{
  cap: number;
  used: number;
  remaining: number;
  resetDay: number;
  projectId: string;
}> {
  const j = await call<{
    data: {
      project_cap: string;
      project_usage: string;
      cap_reset_day: number;
      project_id: string;
    };
  }>("/usage/tweets", {});
  const cap = Number(j.data.project_cap);
  const used = Number(j.data.project_usage);
  return {
    cap,
    used,
    remaining: Math.max(0, cap - used),
    resetDay: j.data.cap_reset_day,
    projectId: j.data.project_id,
  };
}

export type XPost = {
  id: string;
  authorId: string;
  postedAt: Date;
  hashtags: string[];
  replyCount: number;
  impressionCount: number;
  likeCount: number;
};

type RawPost = {
  id: string;
  author_id?: string;
  created_at?: string;
  entities?: { hashtags?: { tag: string }[] };
  public_metrics?: {
    reply_count?: number;
    impression_count?: number;
    like_count?: number;
  };
};

/** One page of posts carrying `tag`.
 *
 *  ⚠️ `-is:retweet` IS LOAD-BEARING. A retweet carries the ORIGINAL post's
 *  metrics, so counting retweets double-counts engagement and makes "retweet
 *  your own post a thousand times" a scoring strategy. Quote posts are
 *  genuine authored posts with their own metrics and their own author, so
 *  they are deliberately NOT excluded.
 *
 *  ⚠️ `entities` IS ALSO LOAD-BEARING, and for a non-obvious reason: it is the
 *  only way to see the post's OTHER hashtags. Without it every post looks
 *  single-tagged and the even-split divisor (§6.3) is always 1 — which hands
 *  out full points on every tag of a multi-tag post and silently deletes the
 *  defence that stops one post farming every live project at once.
 *
 *  `archive` selects full-archive search (to 2006, 500/page) over recent
 *  (7 days, 100/page). Recent is enough for forward polling at a 24h cadence;
 *  archive is the repair tool for an outage longer than 7 days, which is
 *  otherwise unrecoverable. */
export async function searchHashtag(opts: {
  tag: string;
  startTime?: Date;
  endTime?: Date;
  cursor?: string | null;
  archive?: boolean;
}): Promise<{ posts: XPost[]; nextCursor: string | null; readCount: number }> {
  const params: Record<string, string> = {
    query: `#${opts.tag.replace(/^#+/, "")} -is:retweet`,
    max_results: String(opts.archive ? 500 : 100),
    "tweet.fields": "created_at,public_metrics,author_id,entities",
  };
  if (opts.startTime) params.start_time = opts.startTime.toISOString();
  if (opts.endTime) params.end_time = opts.endTime.toISOString();
  if (opts.cursor) params.next_token = opts.cursor;

  const j = await call<{
    data?: RawPost[];
    meta?: { next_token?: string; result_count?: number };
  }>(`/tweets/search/${opts.archive ? "all" : "recent"}`, params);

  const posts: XPost[] = (j.data ?? [])
    // A post with no author_id cannot be attributed to anyone, now or
    // retroactively, so it is dropped rather than stored unattributable.
    .filter((p): p is RawPost & { author_id: string } => !!p.author_id)
    .map((p) => ({
      id: p.id,
      authorId: p.author_id,
      postedAt: p.created_at ? new Date(p.created_at) : new Date(0),
      hashtags: (p.entities?.hashtags ?? []).map((h) => h.tag),
      replyCount: p.public_metrics?.reply_count ?? 0,
      impressionCount: p.public_metrics?.impression_count ?? 0,
      likeCount: p.public_metrics?.like_count ?? 0,
    }));

  return {
    posts,
    nextCursor: j.meta?.next_token ?? null,
    readCount: j.meta?.result_count ?? posts.length,
  };
}

/** Ids one lookup takes (posts and accounts alike). */
export const X_LOOKUP_MAX = 100;

/** An id X names in a 200's `errors`. Its problem type is an address whose
 *  host has changed over the years, so only the end of it is read. */
type Missing = { resource_id?: string; value?: string; type?: string };
const NOT_THERE = /\/problems\/(?:resource-not-found|not-authorized-for-resource)$/;

/** The ids X says are not there (deleted, suspended) or not open to everybody.
 *  An id X says nothing about is in no list, and nothing is concluded from it. */
function goneOf(errors: readonly Missing[] | undefined): Set<string> {
  const gone = new Set<string>();
  for (const e of errors ?? []) {
    const id = e.resource_id ?? e.value;
    if (id && e.type && NOT_THERE.test(e.type)) gone.add(id);
  }
  return gone;
}

/** Are these posts still on X? At most X_LOOKUP_MAX ids. */
export async function lookupPosts(ids: readonly string[]): Promise<{ here: Set<string>; gone: Set<string> }> {
  const j = await call<{ data?: { id: string }[]; errors?: Missing[] }>("/tweets", { ids: ids.join(",") }, X_REQUEST_TIMEOUT_MS);
  return { here: new Set((j.data ?? []).map((p) => p.id)), gone: goneOf(j.errors) };
}

/** How old these accounts are and how many follow them. At most X_LOOKUP_MAX ids. */
export async function lookupAccounts(ids: readonly string[]): Promise<{ accounts: XAccountFacts[]; gone: Set<string> }> {
  const j = await call<{
    data?: { id: string; created_at?: string; public_metrics?: { followers_count?: number } }[];
    errors?: Missing[];
  }>("/users", { ids: ids.join(","), "user.fields": "created_at,public_metrics" }, X_REQUEST_TIMEOUT_MS);
  return {
    accounts: (j.data ?? []).map((u) => ({
      id: u.id,
      createdAt: u.created_at ? new Date(u.created_at) : null,
      followers: u.public_metrics?.followers_count ?? null,
    })),
    gone: goneOf(j.errors),
  };
}
