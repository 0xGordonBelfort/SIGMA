// X API v2 — the one read the poll makes: a user's own timeline.
//
// SERVER-ONLY (the access token is a bearer credential). Pure where it can be:
// `mapTimelineItem` and `timelineUrl` take plain data and return plain data so
// scripts/verify-marketing.ts pins the drop rules and the query string without
// a network; `fetchUserPosts` is the thin loop around them and takes an
// injectable fetch for the same reason.
//
// WHAT COUNTS AS AUTHORED CONTENT
// A pure repost carries someone else's words, so it is DROPPED even though the
// endpoint returns it. A quote post is the author's words around a reference,
// so it stays and is tagged QUOTE. Replies are excluded by `exclude=replies`,
// and any `replied_to` item that slips through (X has shipped that) is dropped
// again here — a defensive check that costs one array scan per item.
//
// RATE LIMITS
// The user-timeline endpoint is rate-limited per user token per 15-minute
// window. A 429 is not an error to retry inside this run: the reset header
// says when the window opens, and the poll is daily, so the honest move is
// to stop, return what was fetched, and record the reset for the summary.
//
// TIME
// Every request is bounded (X_REQUEST_TIMEOUT_MS) and the walk stops between
// pages at the caller's `deadline`: the poll runs inside a function the
// platform kills at 300 s, and the recount and snapshot step after the
// accounts must always get their turn. constants.ts says why the bound is
// what it is; a request that hits it is thrown as a plain Error, which the
// poll holds like a dropped connection.

import "server-only";
import { X_REQUEST_TIMEOUT_MS } from "@/lib/marketing/constants";
import { metricsFromPublicMetrics } from "@/lib/marketing/scoring";
import type { EngagementMetrics, XPostKind, XPublicMetrics } from "@/lib/marketing/types";
import type { FetchLike } from "@/lib/marketing/x/oauth";

export const X_API_BASE = "https://api.x.com/2";
/** The endpoint's maximum. Fewer pages, not fewer items. */
export const X_TIMELINE_MAX_RESULTS = 100;
/** X refuses `start_time` earlier than this (the v2 floor). */
export const X_MIN_START_TIME = new Date("2010-11-06T00:00:00.000Z");

const TWEET_FIELDS = "public_metrics,created_at,referenced_tweets,note_tweet,entities";

/* ── Wire shapes (only the fields read) ──────────────────────────────── */

export interface XTimelineItem {
  id?: unknown;
  text?: unknown;
  created_at?: unknown;
  author_id?: unknown;
  public_metrics?: XPublicMetrics;
  referenced_tweets?: Array<{ type?: unknown; id?: unknown }>;
  /** Long posts: the full text lives here and `text` is truncated. */
  note_tweet?: { text?: unknown };
}

export interface XTimelinePage {
  data?: XTimelineItem[];
  meta?: {
    result_count?: number;
    newest_id?: string;
    oldest_id?: string;
    next_token?: string;
  };
}

/* ── Mapped shape ────────────────────────────────────────────────────── */

/** One authored post, in the XPost column vocabulary. */
export interface XFetchedPost {
  id: string;
  /** note_tweet.text when present — the truncated `text` would miss a ticker
   *  mentioned past the fold. */
  text: string;
  postedAt: Date;
  kind: XPostKind;
  metrics: EngagementMetrics;
}

/**
 * Timeline item → XFetchedPost, or null when the item is not authored
 * content (repost / reply) or is too malformed to store (no id, no date).
 */
export function mapTimelineItem(item: XTimelineItem): XFetchedPost | null {
  if (typeof item.id !== "string" || !item.id) return null;
  const refs = Array.isArray(item.referenced_tweets) ? item.referenced_tweets : [];
  let quoted = false;
  for (const r of refs) {
    if (r?.type === "retweeted" || r?.type === "replied_to") return null;
    if (r?.type === "quoted") quoted = true;
  }
  const postedAt = typeof item.created_at === "string" ? new Date(item.created_at) : null;
  if (!postedAt || Number.isNaN(postedAt.getTime())) return null;
  const note = item.note_tweet?.text;
  const text = typeof note === "string" && note ? note : typeof item.text === "string" ? item.text : "";
  return {
    id: item.id,
    text,
    postedAt,
    kind: quoted ? "QUOTE" : "POST",
    metrics: metricsFromPublicMetrics(item.public_metrics),
  };
}

/* ── Request building ────────────────────────────────────────────────── */

export interface TimelineQuery {
  xUserId: string;
  /** Posts newer than this id only. Takes precedence over startTime in the
   *  sense that X applies both; the poll sets one or the other. */
  sinceId?: string | null;
  /** Inclusive lower bound; clamped to X_MIN_START_TIME. */
  startTime?: Date | null;
  /** Posts OLDER than this id only — the poll's backfill of a range a 429 or
   *  the page cap cut short (since_id / start_time bound it from below). */
  untilId?: string | null;
  paginationToken?: string | null;
}

export function timelineUrl(q: TimelineQuery): string {
  const u = new URL(`${X_API_BASE}/users/${encodeURIComponent(q.xUserId)}/tweets`);
  u.searchParams.set("exclude", "replies");
  u.searchParams.set("max_results", String(X_TIMELINE_MAX_RESULTS));
  u.searchParams.set("tweet.fields", TWEET_FIELDS);
  if (q.sinceId) u.searchParams.set("since_id", q.sinceId);
  if (q.untilId) u.searchParams.set("until_id", q.untilId);
  if (q.startTime) {
    const t = q.startTime.getTime() < X_MIN_START_TIME.getTime() ? X_MIN_START_TIME : q.startTime;
    // X wants whole seconds; a fractional RFC3339 stamp is rejected.
    u.searchParams.set("start_time", new Date(Math.floor(t.getTime() / 1000) * 1000).toISOString().replace(/\.000Z$/, "Z"));
  }
  if (q.paginationToken) u.searchParams.set("pagination_token", q.paginationToken);
  return u.toString();
}

/* ── Errors ──────────────────────────────────────────────────────────── */

export class XApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** From `x-rate-limit-reset` (epoch seconds) on a 429; null otherwise. */
    public readonly rateLimitResetAt: Date | null = null
  ) {
    super(message);
    this.name = "XApiError";
  }
}

/** The reset instant X advertises, or a 15-minute default when the header
 *  is missing (the window length for this endpoint). */
export function rateLimitReset(headers: Headers, now: Date): Date {
  const raw = headers.get("x-rate-limit-reset");
  const secs = raw ? Number(raw) : NaN;
  if (Number.isFinite(secs) && secs > 0) return new Date(secs * 1000);
  return new Date(now.getTime() + 15 * 60 * 1000);
}

/* ── One bounded request ─────────────────────────────────────────────── */

function isTimeout(e: unknown): boolean {
  return (e as { name?: unknown } | null)?.name === "TimeoutError";
}

function noAnswer(): Error {
  return new Error(`x timeline: no answer within ${X_REQUEST_TIMEOUT_MS} ms — request aborted`);
}

/**
 * `fetchImpl` with X_REQUEST_TIMEOUT_MS over the whole exchange: Node's own
 * defaults wait 300 s for headers and 300 s more for the body, longer than
 * the cron route lives. The signal covers the body too, so `readJson`
 * surfaces the same abort. A timeout is rethrown as a plain Error, NOT an
 * XApiError — X gave no verdict on the account, and the poll's
 * isTransientPollFailure holds everything that is not X's verdict for the
 * next hour, exactly as it holds a dropped connection.
 */
async function boundedFetch(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(X_REQUEST_TIMEOUT_MS) });
  } catch (e) {
    throw isTimeout(e) ? noAnswer() : e;
  }
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch (e) {
    throw isTimeout(e) ? noAnswer() : e;
  }
}

/* ── The fetch loop ──────────────────────────────────────────────────── */

export interface FetchUserPostsArgs {
  accessToken: string;
  xUserId: string;
  sinceId?: string | null;
  startTime?: Date | null;
  untilId?: string | null;
  /** Hard cap on pages this call may fetch (100 posts each). */
  maxPages: number;
  /**
   * Called ONCE on the first 401. Return a fresh access token to retry the
   * same page, or null to give up. The poll supplies a closure that refreshes
   * AND persists the rotated pair — this module never sees a refresh token.
   */
  refresh?: (() => Promise<string | null>) | null;
  fetchImpl?: FetchLike;
  now?: Date;
  /**
   * No page is STARTED at or after this instant. Wall clock, not `now`: it
   * is the poll's account-phase deadline — real time the function has left.
   * What was fetched is returned with `complete: false` and
   * `stoppedAtDeadline: true`, and the caller records the hole and holds the
   * account for the next run. Absent = no deadline.
   */
  deadline?: Date | null;
}

export interface FetchUserPostsResult {
  posts: XFetchedPost[];
  /** `meta.newest_id` of the first page — the next `since_id`. Null when
   *  the timeline returned nothing new, so the caller keeps its cursor. */
  newestId: string | null;
  /** `meta.oldest_id` of the LAST page parsed — the lower edge of what this
   *  call actually covered. Null when no page was parsed. */
  oldestId: string | null;
  pages: number;
  /** True only when the walk reached the end of the timeline (no next_token).
   *  False after a 429 or the `maxPages` cap: posts older than `oldestId`
   *  may exist in the requested range and were NOT fetched — the poll must
   *  not move its cursor past them without recording the hole. */
  complete: boolean;
  /** Set when a 429 stopped the loop; what was fetched before it is kept. */
  rateLimitedUntil: Date | null;
  /** True when a refresh was needed and succeeded — the caller has already
   *  persisted the new token via its own closure; this is for the summary. */
  refreshed: boolean;
  /** True when `deadline` ended the walk between two pages. The clock's
   *  verdict, not X's: the caller holds the account (its mark withheld)
   *  instead of counting it read — the day has not read it. Absent or false
   *  otherwise, the page cap included. */
  stoppedAtDeadline?: boolean;
}

/**
 * Walk a user's timeline newest→oldest until the pages run out or `maxPages`
 * is hit. Throws XApiError on a 401 that a refresh could not fix and on any
 * other non-2xx except 429, which ends the loop quietly (see header).
 */
export async function fetchUserPosts(a: FetchUserPostsArgs): Promise<FetchUserPostsResult> {
  const fetchImpl = a.fetchImpl ?? fetch;
  const now = a.now ?? new Date();
  let accessToken = a.accessToken;
  let refreshTried = false;
  let refreshed = false;
  let paginationToken: string | null = null;
  let newestId: string | null = null;
  let oldestId: string | null = null;
  const posts: XFetchedPost[] = [];
  const seen = new Set<string>();
  let pages = 0;

  while (pages < a.maxPages) {
    if (a.deadline && Date.now() >= a.deadline.getTime()) {
      // The account phase is over. Stop between pages — never mid-request —
      // and say so, so the caller can tell this from the page cap.
      return { posts, newestId, oldestId, pages, complete: false, rateLimitedUntil: null, refreshed, stoppedAtDeadline: true };
    }
    const url = timelineUrl({
      xUserId: a.xUserId,
      sinceId: a.sinceId,
      startTime: a.startTime,
      untilId: a.untilId,
      paginationToken,
    });
    const res = await boundedFetch(fetchImpl, url, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });

    if (res.status === 401) {
      if (!refreshTried && a.refresh) {
        refreshTried = true;
        const fresh = await a.refresh();
        if (fresh) {
          accessToken = fresh;
          refreshed = true;
          continue; // retry the same page with the new token
        }
      }
      throw new XApiError(401, "x timeline: unauthorized (token expired or revoked; re-link required)");
    }
    if (res.status === 429) {
      return { posts, newestId, oldestId, pages, complete: false, rateLimitedUntil: rateLimitReset(res.headers, now), refreshed };
    }
    if (!res.ok) {
      throw new XApiError(res.status, `x timeline answered ${res.status}`);
    }

    pages++;
    const page = (await readJson(res)) as XTimelinePage;
    if (pages === 1 && typeof page.meta?.newest_id === "string") newestId = page.meta.newest_id;
    if (typeof page.meta?.oldest_id === "string") oldestId = page.meta.oldest_id;
    for (const item of page.data ?? []) {
      const mapped = mapTimelineItem(item);
      if (mapped && !seen.has(mapped.id)) {
        seen.add(mapped.id);
        posts.push(mapped);
      }
    }
    const next = page.meta?.next_token;
    if (typeof next !== "string" || !next) {
      return { posts, newestId, oldestId, pages, complete: true, rateLimitedUntil: null, refreshed };
    }
    paginationToken = next;
  }

  // Page cap: X still had a next_token, so the range below `oldestId` is unread.
  return { posts, newestId, oldestId, pages, complete: false, rateLimitedUntil: null, refreshed };
}
