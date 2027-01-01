// /api/grind/cron/pull — the 24-hour X pull.
// Spec: X_AUTHORIZATION_SPEC.md §5, §6, §8.
//
// ⚠️ POLLS PER HASHTAG, NOT PER AUTHORIZED USER (§5.1). This is the single
// decision that makes retroactive backfill work. Hashtags are known at
// creation, so every matching post is archived against an xAuthorId that may
// belong to nobody yet; a late authorization is then a local join, not an X
// archive call. A per-user pull cannot do this — a user who links on day 20
// would have no history to backfill.
//
// ⚠️ CURRENT STATE: every search returns 402 "credits depleted" (verified
// 2026-10-14 — the token authenticates, a malformed one returns 401). Nothing
// pulls until credits are purchased at console.x.com. The route reports that
// as 503, never 200: a scheduled job whose status code is someone's alerting
// signal must not answer "healthy" while it is doing nothing.
//
// PRE-LAUNCH MARKETING READS THIS BOARD (2026-10-17, docs/pre-launch-
// marketing-2026-10-17.md §3.5). A hashtag campaign's snapshot pays from
// GrindScore, and claims pay the whole entitlement at once, so a board read
// half-recomputed or cut mid-pull is a partial payout split nothing can claw
// back. The rules that make "the pull is complete for the tag" a fact the
// snapshot step can test (poll.ts grindPullComplete):
//   • each tag's board is recomputed inside ONE transaction — never half;
//   • PER TAG, AS SOON AS ITS OWN WALK ENDS (review [10]): walk → board → one
//     update writing `lastPulledAt` (the HEAD MARK: everything up to here is
//     read, but for the intervals named next) and `lastCursor` (the intervals
//     of the tag's history NOT yet read; null ⇔ none). The stamp is written
//     only after that tag's board landed, so the COMPLETENESS test (stamp at
//     or after the latest pull start AND lastCursor null) only ever reads a
//     finished board, and a run that dies later keeps every finished tag's
//     stamp. A run that dies MID-walk costs that one tag's pages;
//   • HEAD, THEN TAIL (review [10]'s follow-up). A walk stopped at the page
//     cap used to carry X's next_token, and the next run resumed ONLY that
//     old query's older pages — missing every post made since — so it could
//     not be stamped complete, and a tag whose fresh 3-day walk always hit
//     the cap (more than ~670 posts a day) alternated capped / resumed and
//     never completed: GRIND_PULL_INCOMPLETE on every run, then the burn.
//     Now every run walks the HEAD first — from now back to the previous
//     stamp minus §5.4's 1 h overlap, so the posts made since are always
//     read (with nothing carried it reaches on to the 3-day freeze window to
//     refresh metrics; those posts were read before, so a cap inside that
//     refresh leaves nothing unread) — then the carried intervals, oldest
//     first, inside the same GRIND_MAX_PAGES_PER_TAG budget (poll.ts
//     planGrindWalk / settleGrindWalk). When both finish, the board is
//     complete and stamped so;
//   • THE PER-TAG CEILING THAT LEAVES, said plainly: a run reads at most
//     20 pages × 100 posts = 2,000 posts of one tag, and it must read the
//     posts since the previous run plus the 1 h overlap — 25 hours of posts.
//     So a tag carrying up to GRIND_TAG_DAILY_CEILING ≈ 1,920 tagged posts a
//     day is complete after every daily run, and one that spikes above it
//     catches up within days; ABOVE ~1,920 POSTS A DAY, SUSTAINED, NO ORDER OF
//     HEAD AND TAIL CAN COMPLETE — the head alone is bigger than a run — so
//     the tag never completes and its allocation burns. Only more pages per
//     run or a second daily pull lifts it, and both are the founder's
//     read-budget decision (X_AUTHORIZATION_SPEC §8, §5.3), not this file's.
//     verify-marketing §10 models the bands;
//   • the schedule sits OUTSIDE the poll's 23:00–04:00 UTC window
//     (vercel.json, GRIND_PULL_UTC_HOUR — pinned by verify-marketing §10b).
// And attribution keeps earned score attached on unlink: the binding is
// forever (X_AUTHORIZATION_SPEC §3.5 — "score already earned stays attached
// to the historical binding"), so the join no longer filters unlinkedAt.
//
// THE PULL PUBLISHES (review [2], 2026-10-17). The cadence stays 24 h — a
// founder decision (X_AUTHORIZATION_SPEC §5.3, "Answer 1 fixes the cadence
// at 24h"). Before this, a 24 h window created after the pull and before the
// 7 PM Eastern poll held no pull-then-poll at all and always burned. Now:
//   • due tags are walked LAST-CHANCE FIRST (poll.ts grindPullOrder: a tag
//     whose window closes before the next scheduled pull — this run is the
//     last that can publish it — closing soonest first), then every other
//     tag ROUND-ROBIN (pulled longest ago first, never-pulled before any).
//     Closing-soonest for all of them starved the later-closing tags under
//     load: a run that could not reach every tag reached the same ones daily;
//   • right after a LAST-CHANCE MARKETING tag's board lands, the POLL'S OWN
//     snapshot step runs for that one campaign (poll.ts runTagSnapshot →
//     snapshotCampaign: the same adoption, gate, completeness, planner, floor,
//     cap and settle keeper — never a second implementation). Every other
//     finished MARKETING tag is published AFTER the walk phase, while the run
//     still has time — never ahead of another tag's walk; the 7 PM poll is
//     its second chance, and the next pull comes before it closes too;
//   • before the walk, a hashtag campaign whose registry row is missing (an
//     unverified first save — nothing wrote it) is given one by that same
//     step's chain-backed sync, so it is due in THIS run instead of a day late;
//   • no tag and no deferred publish is started past TAG_PHASE_BUDGET_MS, so
//     a heavy run returns with what it did not reach NAMED (`notReached`,
//     `publishNotReached`, and a warning line each — a last-chance tag left
//     out says so loudly) instead of being killed by the platform.
// verify-marketing §10 pins the arithmetic: a window of 24 h or more always
// holds its last-chance pull at or after it opened, followed by that publish
// — and names the one gap a daily cadence cannot close (a window that opens
// just after a pull starts closes just after the next one starts).
//
// ONE TAG'S REFUSAL IS THAT TAG'S (2026-10-18). X refusing one tag's search
// — any 4xx but 401 / 402 / 429 (XRequestRejectedError: a 400 for a query it
// will not run, a 403 on full-archive search, which needs pay-per-use per
// X_AUTHORIZATION_SPEC §1) — used to fail the whole run with 500. The order
// above brings a failing tag up early again every day, so one bad tag stalled
// the pull for every campaign, and a campaign never walked never publishes
// and burns. Now that tag is skipped with its state as it was (no board, no
// stamp, its unread intervals unchanged — so it is not complete and nothing
// publishes from it), named in its result and a warning line, and the run
// walks the next tag. Credits, auth and the rate limit still stop the run,
// and anything else — a database failure, a 5xx from X — is still the 500
// (scripts/verify-cron-db-honesty.ts §4; verify-marketing §10 runs it).
//
// WHAT COUNTS (2027-01-01). Between a tag's walk and its board, X is asked
// about the people who connected X: a post that is gone stops counting, an
// account that is too new or nearly empty does not count, and one person's day
// counts so many posts (lib/grind/fairPlay.ts has the rules, fairPlayRun.ts
// the questions and their budget). Rows stay; they only stop counting.

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isCronAuthorized } from "@/lib/cronAuth";
import { pgTableExistsStrict } from "@/lib/pgProbe";
import {
  searchHashtag,
  getUsage,
  XCreditsDepletedError,
  XRateLimitedError,
  XRequestRejectedError,
  XUnauthorizedError,
} from "@/lib/grind/xSearch";
import { fairBoard } from "@/lib/grind/fairPlay";
import { fairPlayRun } from "@/lib/grind/fairPlayRun";
import { resolveTags } from "@/lib/grind/scoring";
import { CLAIM_WINDOW_MAX_SECS } from "@/lib/marketing/constants";
import {
  defaultPollIo,
  grindPullOrder,
  isLastChancePull,
  nextGrindPullStart,
  planGrindWalk,
  runTagSnapshot,
  settleGrindWalk,
  GRIND_FREEZE_DAYS,
  GRIND_MAX_PAGES_PER_TAG,
  GRIND_TAG_DAILY_CEILING,
  type GrindSegmentOutcome,
  type PollCampaign,
  type PollIo,
  type PollSummary,
} from "@/lib/marketing/poll";

export const dynamic = "force-dynamic";
// pgTableExistsStrict and cronAuth both need node:crypto / raw SQL. Never edge.
export const runtime = "nodejs";
export const maxDuration = 300;

/** Freeze horizon, spec §6.4 (Decision 4, recommended default) — poll.ts's
 *  GRIND_FREEZE_DAYS, which the walk planner's metrics refresh uses too.
 *
 *  Doubles as the RE-READ WINDOW, which is the whole cost argument: a pull
 *  that starts at `now - FREEZE_DAYS` refreshes every unfrozen post and picks
 *  up every new one in the same request. Without it a 21-day window re-reads
 *  its entire history daily — 210k reads/day instead of 10k. */
const FREEZE_DAYS = GRIND_FREEZE_DAYS;

/** Pages per hashtag per run, head and carried intervals together (poll.ts
 *  GRIND_MAX_PAGES_PER_TAG — the per-tag ceiling's arithmetic reads the same
 *  number). Bounded like every other cron's `take: 500`: one runaway hashtag
 *  must not eat the month's credits or the 300s budget. What a run does not
 *  read is written back as intervals, and the next run walks them. */
const MAX_PAGES_PER_TAG = GRIND_MAX_PAGES_PER_TAG;

/** Rows a run takes, last-chance tags first (the two reads below). */
const MAX_DUE_TAGS = 500;

/** Warn when the month's projected spend crosses this share of the cap. */
const BUDGET_WARN_RATIO = 0.8;

const DAY_MS = 86_400_000;

/** No tag — and no deferred publish — is STARTED past this point of the run
 *  (header). A tag is at most MAX_PAGES_PER_TAG searches, one board
 *  transaction and, when the run is its last chance, one snapshot step (a
 *  few RPC reads and at most one publish or settle, each bounded by its
 *  confirmation timeout); a deferred publish is one snapshot step. So the
 *  last one started, the boards other walks touched and the freeze all
 *  finish inside maxDuration — the platform never kills a run between a
 *  tag's board and its stamp. */
const TAG_PHASE_BUDGET_MS = 200_000;

/** Hashtag campaigns without a registry row given one per run — each costs
 *  the snapshot step's chain read. Normally zero: only an unverified first
 *  save (an RPC blip at creation) leaves one. */
const MAX_REGISTRY_REPAIRS = 25;

/** Names in a warning line before "…and N more". */
const LOG_NAMES = 20;

type TagResult = {
  tag: string;
  posts: number;
  reads: number;
  pages: number;
  /** Something of the tag's history is still unread (lastCursor set): not
   *  complete, walked first thing next run. */
  truncated: boolean;
  firstPull: boolean;
  /** This run was the tag's last chance (its window closes before the next
   *  scheduled pull). */
  lastChance: boolean;
  /** Searches planned: the head plus the carried intervals. */
  segments: number;
  /** Intervals left unread for the next run (0 ⇔ complete). */
  gapsLeft: number;
  /** The head's metrics refresh stopped at the page cap — those posts were
   *  read before and keep their last metrics; nothing is unread. */
  refreshCut?: boolean;
  unreachableBackfill?: string;
  /** X refused this tag's search (XRequestRejectedError): skipped with its
   *  state as it was, walked again next run (header). */
  rejected?: { status: number; detail: string };
};

/** What the poll's snapshot step did for a MARKETING tag after its board
 *  landed (poll.ts runTagSnapshot). */
type TagSnapshot = {
  tag: string;
  campaign: string | null;
  written: number;
  published: number;
  settled: number;
  deferrals: PollSummary["deferrals"];
  errors: string[];
};

/** "#a, #b, … and N more" — a warning line names what it left out. */
function nameTags(tags: readonly string[]): string {
  const shown = tags.slice(0, LOG_NAMES).map((t) => `#${t}`).join(", ");
  return tags.length > LOG_NAMES ? `${shown} … and ${tags.length - LOG_NAMES} more` : shown;
}

async function runPull() {
  // ── Migration probe ────────────────────────────────────────────────
  // STRICT, not the swallowing variant: `false` from the cached probe means
  // EITHER "table absent" OR "database unreachable", and that ambiguity once
  // let a two-day outage read as healthy for every status-code monitor. This
  // throws on an unreachable DB, which the catch below turns into a 500.
  const migrated = await pgTableExistsStrict("GrindHashtag");
  if (!migrated) {
    return NextResponse.json({
      ok: true,
      skipped: "NOT_MIGRATED",
      detail:
        "apply prisma/sql/2026-10-14-grind.sql, then npx prisma generate",
    });
  }

  const now = new Date();
  const deadline = now.getTime() + TAG_PHASE_BUDGET_MS;

  // ── Budget, read from X rather than counted locally (§8) ───────────
  // /2/usage/tweets is free (verified: 200 while every search 402s), so this
  // is the number X will bill against — not a local counter that drifts the
  // moment a retry or a manual backfill spends reads it never saw.
  const usage = await getUsage();
  const dayOfCycle = Math.max(1, Math.ceil((now.getTime() - cycleStart(now, usage.resetDay)) / DAY_MS));
  const projected = Math.round((usage.used / dayOfCycle) * 30);
  const budget = {
    cap: usage.cap,
    used: usage.used,
    remaining: usage.remaining,
    projectedMonthEnd: projected,
    // ⚠️ THE STANDING CONSTRAINT (founder, 2026-10-14). The ceiling is ~25k
    // new tagged posts/day, and §5.2 makes an overrun gap UNRECOVERABLE on
    // recent search rather than merely expensive — the posts in the gap are
    // simply gone. So this flags early and loudly instead of at the cap.
    approachingCeiling: projected > usage.cap * BUDGET_WARN_RATIO,
  };

  if (usage.remaining <= 0) {
    return NextResponse.json(
      { ok: false, error: "BUDGET_EXHAUSTED", budget },
      { status: 503 }
    );
  }
  if (budget.approachingCeiling) {
    console.warn(
      `[grind/pull] ⚠️ projected ${projected.toLocaleString()} reads vs cap ` +
        `${usage.cap.toLocaleString()} — approaching the §8 ceiling. An overrun ` +
        `gap is UNRECOVERABLE on recent search (spec §5.2).`
    );
  }

  // ── The poll's side, loaded on first need ──────────────────────────
  // The snapshot step is poll.ts's (runTagSnapshot); its IO and the campaign
  // rows are loaded once per run, not once per tag. A failure here is
  // recorded and the pull goes on — the boards are this route's own job,
  // and the 7 PM poll is the second chance to publish them.
  const errors: string[] = [];
  let pollIo: PollIo | null = null;
  let campaignRows: PollCampaign[] | null = null;
  const pollSide = async (): Promise<{ io: PollIo; campaigns: PollCampaign[] }> => {
    const io = (pollIo ??= await defaultPollIo());
    const campaigns = (campaignRows ??= await io.loadCampaigns());
    return { io, campaigns };
  };
  const publishFor = async (tag: string, mint: string | null): Promise<TagSnapshot> => {
    try {
      const { io, campaigns } = await pollSide();
      const r = await runTagSnapshot(tag, mint, { now: new Date(), io, campaigns });
      return {
        tag,
        campaign: r.campaign,
        written: r.summary.snapshotsWritten,
        published: r.summary.snapshotsPublished,
        settled: r.summary.settlesSent,
        deferrals: r.summary.deferrals,
        errors: r.summary.errors,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { tag, campaign: null, written: 0, published: 0, settled: 0, deferrals: [], errors: [`snapshot step: ${msg}`] };
    }
  };

  // ── Registry repair: a hashtag campaign with no registry row ───────
  // The registration writes the row only for a chain-verified launch; an
  // unverified first save leaves it to a later writer. The snapshot step's
  // own sync writes it from the ADOPTED allocation on chain (poll.ts
  // syncGrindHashtag) — so it runs here, before the due list is read, and
  // the tag is walked today instead of after tomorrow's pull.
  const repaired: TagSnapshot[] = [];
  try {
    const { campaigns } = await pollSide();
    // Newest first, and only inside the longest legal window: a registration
    // whose launch never reached the chain (an abandoned or FAILED save
    // still holding its hashtag) is read at most until any window it could
    // have had is over, and never crowds a real one out of the cap.
    const horizon = now.getTime() - CLAIM_WINDOW_MAX_SECS * 1000;
    const wanting = campaigns
      .filter((c) => c.hashtag && c.mint && c.chain === "solana" && c.status !== "CLOSED" && c.registeredAt.getTime() >= horizon)
      .sort((a, b) => b.registeredAt.getTime() - a.registeredAt.getTime());
    if (wanting.length > 0) {
      const held = await prisma.grindHashtag.findMany({
        where: { tag: { in: wanting.map((c) => c.hashtag as string) } },
        select: { tag: true },
      });
      const have = new Set(held.map((r) => r.tag));
      for (const c of wanting.filter((w) => !have.has(w.hashtag as string)).slice(0, MAX_REGISTRY_REPAIRS)) {
        repaired.push(await publishFor(c.hashtag as string, c.mint));
      }
      // The step's discovery may have written the campaign's clocks.
      if (repaired.length > 0) campaignRows = null;
    }
  } catch (e) {
    errors.push(`registry repair: ${e instanceof Error ? e.message : String(e)}`);
  }

  // ── Due hashtags: last-chance first, then round-robin (header) ─────
  // Two reads so the take never crowds a last-chance tag out: every tag
  // whose window closes before the next scheduled pull, closing soonest
  // first, then the rest by the round-robin key. grindPullOrder is the same
  // order and decides the walk.
  const nextPull = nextGrindPullStart(now);
  const lastChanceRows = await prisma.grindHashtag.findMany({
    where: { activeUntil: { gt: now, lte: nextPull } },
    orderBy: [{ activeUntil: "asc" }, { lastPulledAt: { sort: "asc", nulls: "first" } }],
    take: MAX_DUE_TAGS,
  });
  const laterRows =
    lastChanceRows.length < MAX_DUE_TAGS
      ? await prisma.grindHashtag.findMany({
          where: { activeUntil: { gt: nextPull } },
          orderBy: [{ lastPulledAt: { sort: "asc", nulls: "first" } }, { activeUntil: "asc" }],
          take: MAX_DUE_TAGS - lastChanceRows.length,
        })
      : [];
  const due = [...lastChanceRows, ...laterRows].sort(grindPullOrder(now));
  // Tags resolve against the WHOLE registry, not just the tag being walked —
  // §6.3. Scoring inside the per-hashtag loop would compute every divisor as
  // 1 and quietly delete the even-split defence.
  const registry = registryOf(due);

  const results: TagResult[] = [];
  const snapshots: TagSnapshot[] = [];
  /** Tags whose board another tag's walk touched after their own board
   *  landed — recomputed again at the end, stamps untouched. */
  const dirty = new Set<string>();
  const notReached: string[] = [];
  /** Finished MARKETING tags this run is NOT the last chance for, published
   *  after the walk phase while the run has time (header). */
  const publishLater: Array<{ tag: string; mint: string | null }> = [];
  let boards = 0;
  /** What X is asked beyond its search (header: WHAT COUNTS). */
  const fair = fairPlayRun({
    now,
    deadline,
    youngSince: new Date(now.getTime() - FREEZE_DAYS * DAY_MS),
    note: (line) => {
      errors.push(line);
      console.warn(`[grind/pull] ${line}`);
    },
  });
  /** A tag's board. A post that stopped counting stops on its other open tags
   *  too: those boards are recomputed at the end, like any that another walk
   *  touched. A closed one stays as its last snapshot paid it. */
  const recomputeBoard = async (tag: string): Promise<Date> => {
    const { at, alsoOn } = await countBoard(tag, fair);
    for (const t of alsoOn) if (registry.has(t)) dirty.add(t);
    return at;
  };
  /** Tags left unwalked are named, and a last-chance one loudly: it cannot
   *  publish before it closes. */
  const leaveUnwalked = (rest: typeof due, why: string) => {
    if (rest.length === 0) return;
    notReached.push(...rest.map((t) => t.tag));
    const lastOnes = rest.filter((t) => isLastChancePull(t.activeUntil, now)).map((t) => t.tag);
    console.warn(`[grind/pull] ${why} — ${rest.length} tag(s) not walked this run: ${nameTags(rest.map((t) => t.tag))}`);
    if (lastOnes.length > 0) {
      console.warn(
        `[grind/pull] ⚠️ ${lastOnes.length} of them close before the next pull — this run was their last chance to publish: ${nameTags(lastOnes)}`
      );
    }
  };

  for (let i = 0; i < due.length; i++) {
    const h = due[i]!;
    if (Date.now() >= deadline) {
      leaveUnwalked(due.slice(i), `tag budget spent after ${i} of ${due.length} tag(s) (the round-robin reaches them first next run)`);
      break;
    }
    const lastChance = isLastChancePull(h.activeUntil, now);
    // The head (the posts since the last stamp, minus the 1 h overlap; with
    // nothing carried, on to the freeze window for the metrics refresh),
    // then the intervals earlier runs could not read (header; poll.ts
    // planGrindWalk). A first pull's head reaches back to activeFrom so the
    // hashtag's whole history lands.
    const plan = planGrindWalk(h, now);
    const outcomes: GrindSegmentOutcome[] = [];
    let pages = 0;
    let posts = 0;
    let reads = 0;
    const touched = new Set<string>();

    try {
      for (const seg of plan.segments) {
        const out: GrindSegmentOutcome = { pages: 0, finished: false, oldestRead: null };
        outcomes.push(out);
        // The tag's budget is spent: this interval stays unread, whole
        // (settleGrindWalk writes it back).
        if (pages >= MAX_PAGES_PER_TAG) continue;
        // ⚠️ Recent search only reaches back 7 days; an interval starting
        // further back is read with full-archive search, which pay-per-use
        // grants (§1) — reported below rather than silently truncated.
        let cursor: string | null = null;
        do {
          const page = await searchHashtag({
            tag: h.tag,
            startTime: seg.start,
            endTime: seg.end ?? undefined,
            cursor,
            archive: seg.archive,
          });
          reads += page.readCount;
          pages += 1;
          out.pages += 1;

          for (const p of page.posts) {
            // The interval's progress mark counts every post the search
            // returned, scored or not — the walk passed it either way.
            const at = p.postedAt.getTime();
            if (at >= seg.start.getTime() && (out.oldestRead === null || at < out.oldestRead.getTime())) {
              out.oldestRead = p.postedAt;
            }
            const tags = resolveTags(p.hashtags, registry);
            if (tags.length === 0) continue;
            tags.forEach((t) => touched.add(t));

            await prisma.xPostObservation.upsert({
              where: { xPostId: p.id },
              create: {
                xPostId: p.id,
                xAuthorId: p.authorId,
                postedAt: p.postedAt,
                tags,
                sigmaTagCount: tags.length,
                replyCount: p.replyCount,
                impressionCount: p.impressionCount,
                likeCount: p.likeCount,
                metricsAt: now,
              },
              // Refresh metrics on re-read; never touch postedAt or author.
              update: {
                tags,
                sigmaTagCount: tags.length,
                replyCount: p.replyCount,
                impressionCount: p.impressionCount,
                likeCount: p.likeCount,
                metricsAt: now,
              },
            });
            posts += 1;
          }

          cursor = page.nextCursor;
        } while (cursor && pages < MAX_PAGES_PER_TAG);
        out.finished = !cursor;
      }
    } catch (e) {
      // Credits and auth are global failures — every remaining tag would fail
      // the same way, so stop rather than burn the run proving it. Every tag
      // finished before this one keeps its board and its stamp, and a
      // last-chance one its publish; the finished campaigns still waiting for
      // the deferred phase are named — the 7 PM poll is their second chance.
      if (e instanceof XCreditsDepletedError || e instanceof XUnauthorizedError) {
        const publishNotReached = publishLater.map((t) => t.tag);
        if (publishNotReached.length > 0) {
          console.warn(`[grind/pull] ${e.kind}: ${publishNotReached.length} finished campaign(s) left to the 7 PM poll: ${nameTags(publishNotReached)}`);
        }
        leaveUnwalked(due.slice(i), `${e.kind} at #${h.tag}`);
        return NextResponse.json(
          {
            ok: false,
            error: e.kind,
            detail: e.message,
            budget,
            completed: results,
            snapshots,
            repaired,
            notReached,
            publishNotReached,
            boardsRecomputed: boards,
            errors,
          },
          { status: 503 }
        );
      }
      if (e instanceof XRateLimitedError) {
        // Transient. This tag keeps the state it started from — its stamp and
        // its unread intervals — so the next run plans the same walk;
        // nothing after it is started.
        results.push({
          tag: h.tag,
          posts,
          reads,
          pages,
          truncated: true,
          firstPull: plan.firstPull,
          lastChance,
          segments: plan.segments.length,
          gapsLeft: plan.segments.length,
        });
        leaveUnwalked(due.slice(i + 1), `rate-limited at #${h.tag}`);
        break;
      }
      if (e instanceof XRequestRejectedError) {
        // X refused THIS tag's search; the next tag's says nothing about it
        // (header). The tag keeps the state it started from — no board, no
        // stamp, its unread intervals as they were — so the next run plans
        // the same walk and nothing publishes from it meanwhile. Posts its
        // walk read before the refusal are already observations: any OTHER
        // board they touch is recomputed at the end, like any walk's.
        results.push({
          tag: h.tag,
          posts,
          reads,
          pages,
          truncated: true,
          firstPull: plan.firstPull,
          lastChance,
          segments: plan.segments.length,
          gapsLeft: plan.segments.length,
          rejected: { status: e.status, detail: e.detail },
        });
        for (const t of touched) if (t !== h.tag) dirty.add(t);
        console.warn(`[grind/pull] #${h.tag}: X refused the search (${e.status}) — skipped, state unchanged, walked again next run: ${e.detail}`);
        if (lastChance) {
          console.warn(`[grind/pull] ⚠️ #${h.tag} closes before the next pull — this run was its last chance to publish`);
        }
        continue;
      }
      throw e;
    }

    // ── This tag's board, then its stamp — before the next tag (header) ──
    const walk = settleGrindWalk(plan, outcomes);
    const boardAt = await recomputeBoard(h.tag);
    boards += 1;
    dirty.delete(h.tag);
    for (const t of touched) if (t !== h.tag) dirty.add(t);
    await prisma.grindHashtag.update({
      where: { id: h.id },
      data: {
        // The intervals still unread (null ⇔ complete) and the head mark,
        // always both: a capped head's remainder is itself an interval.
        lastCursor: walk.lastCursor,
        firstSeenAt: h.firstSeenAt ?? (posts > 0 ? plan.segments[0]!.start : null),
        lastPulledAt: boardAt,
      },
    });

    const archived = plan.segments.some((s, k) => s.archive && (outcomes[k]?.pages ?? 0) > 0);
    results.push({
      tag: h.tag,
      posts,
      reads,
      pages,
      truncated: !walk.complete,
      firstPull: plan.firstPull,
      lastChance,
      segments: plan.segments.length,
      gapsLeft: walk.gaps.length,
      ...(walk.refreshCut ? { refreshCut: true } : {}),
      ...(archived
        ? { unreachableBackfill: "used full-archive: part of the walk is older than recent search's 7-day window" }
        : {}),
    });
    if (!walk.complete) {
      console.warn(
        `[grind/pull] #${h.tag}: ${walk.gaps.length} interval(s) left unread at the ${MAX_PAGES_PER_TAG}-page cap — not complete; ` +
          `the next run walks them after its head (a tag above ≈${GRIND_TAG_DAILY_CEILING} posts/day cannot complete — header)`
      );
    }
    if (walk.refreshCut) {
      console.warn(`[grind/pull] #${h.tag}: metrics refresh stopped at the page cap — older posts keep their last metrics (nothing unread)`);
    }

    // ── Then the publish: the poll's own snapshot step, this campaign only ──
    // Only for a board this walk completed (the step's completeness gate
    // would refuse anything else by name anyway): right now when this run is
    // the tag's last chance, after the walk phase otherwise.
    if (h.kind === "MARKETING" && walk.complete) {
      if (lastChance) snapshots.push(await publishFor(h.tag, h.mint));
      else publishLater.push({ tag: h.tag, mint: h.mint });
    }
  }

  // ── Boards other walks touched after their own landed (§6.5) ───────
  // A post found through tag A that also names B changes B's divisor or
  // adds to B. B's stamp is not moved: its own walk decided that.
  for (const tag of dirty) {
    await recomputeBoard(tag);
    boards += 1;
  }

  // ── Freeze matured posts (§6.4) ────────────────────────────────────
  const frozen = await prisma.xPostObservation.updateMany({
    where: {
      frozenAt: null,
      postedAt: { lt: new Date(now.getTime() - FREEZE_DAYS * DAY_MS) },
    },
    data: { frozenAt: now },
  });

  // ── The other finished campaigns, while the run has time ───────────
  // Not their last chance: tonight's 7 PM poll and the next pull both come
  // before they close. So they go after every walk and board, never ahead of
  // one, and what the budget does not reach is named, never dropped.
  const publishNotReached: string[] = [];
  for (let i = 0; i < publishLater.length; i++) {
    if (Date.now() >= deadline) {
      publishNotReached.push(...publishLater.slice(i).map((t) => t.tag));
      console.warn(
        `[grind/pull] publish budget spent after ${i} of ${publishLater.length} finished campaign(s) — left to the 7 PM poll: ${nameTags(publishNotReached)}`
      );
      break;
    }
    const t = publishLater[i]!;
    snapshots.push(await publishFor(t.tag, t.mint));
  }

  // Vercel's log is where a run is looked up afterwards (nothing in the app
  // keeps one): a run that read nothing looks healthy by its status alone.
  if (results.length > 0 && results.every((r) => r.reads === 0)) {
    console.warn(`[grind/pull] 0 posts read across ${results.length} tag(s): ${nameTags(results.map((r) => r.tag))}`);
  }

  return NextResponse.json({
    ok: true,
    pulledAt: now.toISOString(),
    tags: results,
    snapshots,
    repaired,
    notReached,
    publishNotReached,
    errors,
    totals: {
      tags: results.length,
      posts: results.reduce((n, r) => n + r.posts, 0),
      reads: results.reduce((n, r) => n + r.reads, 0),
      incomplete: results.filter((r) => r.truncated).length,
      rejected: results.filter((r) => r.rejected).length,
      frozen: frozen.count,
      boardsRecomputed: boards,
      snapshotsPublished: snapshots.reduce((n, r) => n + r.published, 0),
      notReached: notReached.length,
      publishNotReached: publishNotReached.length,
      ...fair.totals,
    },
    budget,
  });
}

/**
 * Recompute one tag's leaderboard (§6.5) — RECOMPUTE, never increment: a
 * deleted post must stop scoring, tuning the weights must re-price history,
 * and the 1h overlap would double-count. ONE transaction, so a snapshot never
 * reads a board half new, half old. Returns the instant after it landed —
 * the stamp the caller writes (a stamp is never earlier than its board) — and
 * the other tags whose boards a post that stopped counting also stood on.
 */
async function countBoard(tag: string, fair: ReturnType<typeof fairPlayRun>): Promise<{ at: Date; alsoOn: Set<string> }> {
  const observed = await prisma.xPostObservation.findMany({
    where: { tags: { has: tag } },
    select: {
      xPostId: true,
      xAuthorId: true,
      postedAt: true,
      tags: true,
      sigmaTagCount: true,
      replyCount: true,
      impressionCount: true,
      likeCount: true,
      metricsAt: true,
    },
  });
  const rows = observed.map(({ replyCount, impressionCount, likeCount, ...r }) => ({ ...r, metrics: { replyCount, impressionCount, likeCount } }));

  // Attribution is a join on the binding — the nullable userId IS the
  // retroactive mechanism (§6.6). Live AND unlinked links: an unlink is a
  // soft release that keeps the X account claimed and the score it earned
  // attached (spec §3.5) — filtering `unlinkedAt: null` here detached a
  // user's earned score at the next pull, dropping them from the snapshot.
  const links = await prisma.xAccountLink.findMany({
    where: { xUserId: { in: [...new Set(rows.map((r) => r.xAuthorId))] } },
    select: { xUserId: true, userId: true, linkedAt: true },
  });
  const owner = new Map(links.map((l) => [l.xUserId, l.userId]));

  const today = await fair.look(tag, rows, links);
  const ranked = fairBoard(today.rows, today.notCounting);

  const computedAt = new Date();
  await prisma.$transaction(
    ranked.map((r) =>
      prisma.grindScore.upsert({
        where: { tag_xAuthorId: { tag, xAuthorId: r.xAuthorId } },
        create: {
          tag,
          xAuthorId: r.xAuthorId,
          userId: owner.get(r.xAuthorId) ?? null,
          score: r.score,
          postCount: r.postCount,
          computedAt,
        },
        update: {
          userId: owner.get(r.xAuthorId) ?? null,
          score: r.score,
          postCount: r.postCount,
          computedAt,
        },
      })
    )
  );
  return { at: new Date(), alsoOn: today.alsoOn };
}

/** The registry every post's tags are intersected against (§6.3). */
function registryOf(rows: { tag: string }[]): Set<string> {
  return new Set(rows.map((r) => r.tag.toLowerCase()));
}

/** Start of the current billing cycle, from X's own cap_reset_day. */
function cycleStart(now: Date, resetDay: number): number {
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  if (d.getUTCDate() >= resetDay) d.setUTCDate(resetDay);
  else {
    d.setUTCMonth(d.getUTCMonth() - 1);
    d.setUTCDate(resetDay);
  }
  return d.getTime();
}

async function handle(req: Request) {
  // ⚠️ isCronAuthorized is ASYNC. Without the await this tests a Promise,
  // which is always truthy, and the route is open to the public internet.
  if (!(await isCronAuthorized(req))) {
    return NextResponse.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    return await runPull();
  } catch (e) {
    // ⚠️ NON-2xx ON EVERY FAILURE PATH. A scheduled job that answers 200 while
    // failing is invisible to every status-code monitor watching it.
    console.error("[grind/pull] failed", e);
    return NextResponse.json(
      { ok: false, error: "PULL_FAILED", detail: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}

export const GET = handle;
export const POST = handle;
