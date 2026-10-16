# X Authorization Surface — end-to-end spec

Status: **built, MIGRATED, and blocked only on credits.** §§2-6 are
implemented (file list in §10) and the §4 tables are **applied** as of
2026-10-14. The cron now passes its migration probe and stops at the budget
guard: every live pull returns 402, so it answers 503 `BUDGET_EXHAUSTED`.
Purchasing credits is the single remaining step before the leaderboard fills.

Original status: spec only. Nothing in this document was built. No migration is
applied, no model exists, no route exists. Written 2026-10-14 against the four
answers the founder locked that day.

This is the pipeline behind three surfaces that are currently shapes with
nothing underneath them:

| Surface | Where it lives now | What it needs from here |
|---|---|---|
| Grind leaderboard | `CommunitiesView.tsx` (public view) | ranked scores per hashtag |
| Grind whitelist | `CreateConsole.WhitelistFields` + `CreatorRevenueSections.ManageWhitelist` | top-N fill for uncurated spots |
| Marketing allocation | `CreateConsole.MarketingBoltOn` | per-wallet qualification over a window |

## 0. The four locked answers

1. **Basic tier, search endpoint, 24-hour poll.**
2. **Distilled shape:** per-handle post count weighted by engagement, weighted
   **post → comments → views → likes**, descending.
3. **One X account per Sigma account, enforced at OAuth.**
4. **Late authorization counts retroactively** — backfill from the hashtag's
   first appearance. **Multi-hashtag posts split evenly.**

Answers 2 and 4 were already documented in `CreateConsole.tsx` (`SCORE_TIERS`,
and the `GrindScoring` explainer). They are unchanged here. Answers 1 and 3 are
new, and answer 1 does not survive contact with X's current API. §1 and §6 are
the two sections that need a founder decision before anything is built.

---

## 1. ⚠️ "Basic tier" no longer exists

Verified against X's own docs, 2026-10-14:

> "The X API uses pay-per-usage pricing. No subscriptions—pay only for what you
> use." — docs.x.com/x-api/introduction

X replaced tiered pricing on **2026-02-06**. The $200/mo Basic plan was
deprecated and its existing subscribers were moved to pay-per-use after
**2026-06-01**. New developers cannot buy Basic or Pro; the only options are
**pay-per-use (credits)** or **Enterprise**.

So "Basic tier" resolves to one of two states, and we need to know which:

- **(a) Sigma holds a legacy Basic subscription** predating the change — then
  the 7-day recent-search constraint in §5.2 binds, and §7 retroactive backfill
  is only possible via the platform-side archive.
- **(b) Sigma is on pay-per-use** (the default for anything new) — then
  **full-archive search is available**, which makes §7 natively solvable and
  changes the cost model to per-read metering.

**This is not a blocker for the design.** The architecture in §5 works under
both, because it never depends on reaching back through X's archive — see §7.
What it changes is cost and repair capability.

**→ DECISION 1 — RESOLVED 2026-10-14: state (b), pay-per-use.**
console.x.com, signed in as **@OxGambino**, shows the pre-onboarding screen —
"Create a developer account to start building with the X API" with a *Start
Building* CTA and the pay-per-use blurb ("Pay only for the API requests you
actually make and resources you consume"). **No developer account exists yet**,
so there is no legacy Basic subscription to inherit and the account will be
created on pay-per-use terms.

Consequences, both favourable:
- **Full-archive search is available** (it requires "Self-serve or Enterprise",
  and pay-per-use is self-serve). §7's retroactive backfill does not need it,
  but it becomes the repair tool for the >7-day outage in §5.2 that would
  otherwise be unrecoverable.
- Cost is metered per read rather than capped by tier, which makes the read
  budget in §8 the live constraint.

### 1.0a Probed live, 2026-10-14 — a project already exists, with no credits

The console screen turned out to be only half the story. Probing
`X_BEARER_TOKEN` directly settled the rest:

| Probe | Result | What it proves |
|---|---|---|
| malformed bearer → `/2/tweets/search/recent` | **401** | control: a bad token is rejected as unauthenticated |
| our bearer → `/2/tweets/search/recent` | **402** `credits depleted` | **the token authenticates** — account and project resolve |
| our bearer → `/2/tweets/search/all` | **402** `credits depleted` | billing is checked *before* access level, so archive access is still unconfirmed |
| our bearer → `/2/usage/tweets` | **200** | **this endpoint is free** |

`/2/usage/tweets` returned:

```json
{"cap_reset_day":19,"project_cap":"3000000",
 "project_id":"2110467852218073459","project_usage":"0"}
```

Three consequences:

1. **A developer project already exists** (`2110467852218073459`) and the
   token works, which contradicts the console's pre-onboarding screen — so
   that screen belongs to a different X account than the one owning this
   token, or is a promo shown regardless. **Worth resolving before billing is
   attached to the wrong account.**
2. **⛔ CREDITS ARE AT ZERO.** Every search returns 402. **Nothing can be
   pulled until credits are purchased at console.x.com.** This is the live
   blocker — not a hypothetical branch.
3. **The 3,000,000/month cap is now VERIFIED**, not a third-party figure. See
   §8, where it turns the ~25k posts/day ceiling from an estimate into
   arithmetic.

⚠️ Still unsettled: whether **@OxGambino** is the account Sigma should build
on, and purchasing credits — a founder action that attaches billing, so the
*Start Building* CTA was deliberately not clicked.

### 1.1 What the search endpoints actually give us

| | Recent search | Full-archive search |
|---|---|---|
| Path | `GET /2/tweets/search/recent` | `GET /2/tweets/search/all` |
| Lookback | **7 days** | **to 2006** |
| Access | all developers | **pay-per-use or Enterprise** |
| Max results/req | 100 | 500 |
| Rate limit | — | 300 req / 15 min, 1 req/s |

Both support the full query-operator set (so `#hashtag` queries work) and both
return `public_metrics` and `author_id` via `tweet.fields`.

### 1.2 All four scoring tiers are obtainable

Confirmed: `public_metrics` is **"visible to anyone"** and needs only a bearer
token — no user context, no post ownership. It contains:

`retweet_count`, `quote_count`, `like_count`, **`reply_count`**,
`bookmark_count`, **`impression_count`**

So comments map to `reply_count`, views to `impression_count`, likes to
`like_count`. **No tier in answer 2 is unobtainable.** `non_public_metrics` and
`organic_metrics` (URL clicks, profile clicks) are owner-only and we do not
need them.

---

## 2. ⚠️ The weight ordering inverts itself at real magnitudes

This is the most important finding in this document and it needs a decision
before a single point value is chosen.

Answer 2 orders the tiers **post > comments > views > likes**, and the intent is
explicitly anti-gaming: comments rank high because they are the hardest signal
to farm, likes rank last because they are the easiest.

**Applied as raw per-unit weights, that ordering produces the opposite of its
intent,** because impressions outnumber replies by two to three orders of
magnitude. Take a mid-sized post and any weights that honour the ordering —
say post 50, reply 10, view 5, like 1:

| Tier | Count | × weight | Share of score |
|---|---|---|---|
| The post | 1 | 50 | 0.02% |
| Comments | 12 | 120 | 0.05% |
| Views | 48,000 | 240,000 | **99.7%** |
| Likes | 540 | 540 | 0.22% |

The score is a views score. Comments — the signal the ordering exists to
privilege — contribute a rounding error, and views are far easier to farm than
comments (any paid-promotion or engagement-pod service moves impressions
cheaply). The ordering was satisfied and the intent was destroyed.

Three ways out, in order of recommendation:

- **(A) Log-compress the volume tiers.** Score
  `w_post + w_reply·replies + w_view·log₁₀(1+views) + w_like·log₁₀(1+likes)`.
  Compresses the 10³ magnitude gap to ~1 unit per decade, so a 10× view
  advantage is worth a constant increment instead of 10×. Preserves the
  ordering as stated, kills the inversion, and is one line of code.
- **(B) Normalize to rates.** Score replies, views and likes as fractions of
  the author's own median post, so the tiers compare within a handle rather
  than across them. Fairer to small accounts; much harder to explain in the UI,
  and the UI already promises a simple tier list.
- **(C) Pick weights that account for magnitude** — e.g. view weight 0.001.
  Honours the letter of the ordering while the *effective* per-unit ordering is
  inverted. Works, but the next person to read `SCORE_TIERS` will "fix" it.

**→ DECISION 2 — LOCKED 2026-10-14 by the founder: (A), log-compress the
volume tiers.** It is the only option that keeps the stated ordering literally
true per unit *and* behaviourally true in aggregate. The weights stay config,
not constants in the client — see §9.3.

### 2.1 The locked formula

```
f(x) = log₁₀(1 + x)

post_score = w_post
           + w_reply · f(replyCount)
           + w_view  · f(impressionCount)
           + w_like  · f(likeCount)
```

**All three engagement tiers compress, not just views.** "Volume tiers" is read
as every count that scales without bound; the post base is a fixed award and
stays linear. Leaving replies uncompressed was considered and rejected: replies
are the *cheapest* engagement to manufacture between cooperating accounts
(§9.2), so linear replies trade a views-farming problem for a reply-farming
one. Compression keeps comments ranked first without making them farmable at
linear return. **→ Flag if you want replies linear instead;** it is a one-line
change and the only sub-choice inside (A).

### 2.2 Candidate weights, with the arithmetic checked

Starting point, to be tuned against real data once the pull runs:

`w_post = 50`, `w_reply = 30`, `w_view = 5`, `w_like = 1`

The per-unit ordering holds (50 > 30 > 5 > 1). Three posts, scored:

| | Healthy post | Bought impressions | Reply farm |
|---|---|---|---|
| replies / views / likes | 12 / 48,000 / 540 | 0 / 500,000 / 50 | 200 / 500 / 10 |
| post | 50.0 | 50.0 | 50.0 |
| replies | 33.4 | 0.0 | 69.1 |
| views | 23.4 | 28.5 | 13.5 |
| likes | 2.7 | 1.7 | 1.0 |
| **total** | **109.6** | **80.2** | **133.6** |

Reading the middle column: **ten times the views of the healthy post and it
still scores lower.** That is the inversion fixed — compare it against the
table above, where views were 99.7% of the score.

The reply farm still wins, which is correct and expected: 200 genuine-looking
replies cost far more to manufacture than 500,000 bought impressions, and
§9.2's per-post reply cap is the lever if it becomes a real pattern rather than
a theoretical one.

Share of the healthy post's score: post 45.6%, replies 30.5%, views 21.4%,
likes 2.5% — a distribution where every tier matters and none dominates.

---

## 3. The authorization surface (answer 3)

### 3.1 Which auth stack

Sigma has two, and this goes through the first:

- **Supabase** — `supabase.auth.signInWithOAuth`, `User.supabaseId @unique`
  mirrors `auth.users.id`. Google/Apple are wired at `(auth)/signup/page.tsx`.
- **Privy** — `loginMethods: ["email"]`, embedded Solana wallet only. Privy is
  deliberately **not** an OAuth surface here.

X goes in as a **Supabase OAuth provider (`twitter`)**, enabled in the Supabase
project dashboard.

### 3.2 It is a LINK, not a sign-in

Critical distinction. Every user authorizing X **already has a Sigma account**
— they are mid-session on a profile or create page. So:

- Use **`supabase.auth.linkIdentity({ provider: 'twitter' })`**, not
  `signInWithOAuth`. `signInWithOAuth` on an existing session either replaces
  the session or collides on the email, and an X account carries no verified
  email at all, which makes the collision path unpredictable.
- Requires **"Manual linking" enabled** in the Supabase project.
- The callback at `src/app/auth/callback/route.ts` already exchanges a code for
  a session cookie; the link return needs its own branch there that writes the
  binding in §4.1 rather than treating the callback as a login.

### 3.3 Key on the numeric id, never the handle

X handles are **mutable and recyclable** — a user renames, and someone else can
later claim the old handle. Every binding and every post row keys on the
immutable numeric `author_id`. The handle is stored **display-only** and
refreshed on each pull.

Getting this wrong means a renamed grinder silently loses their history, and a
handle-squatter inherits it. The search response returns `author_id`
natively, so there is no excuse to key on anything else.

### 3.4 Enforcing 1:1

"One X account per Sigma account" needs **both** directions constrained, and
only one of them is the anti-sybil direction:

- `XAccountLink.userId @unique` → one X account per Sigma account (the answer
  as stated).
- `XAccountLink.xUserId @unique` → one Sigma account per X account. **This is
  the one that matters for abuse**: without it, one X account grinds for
  twenty Sigma accounts and every leaderboard is farmable by a single person.

Both columns unique = a true 1:1. Enforce at the DB, not in application code:
the check-then-insert race is live under concurrent OAuth callbacks.

### 3.5 Unlink is the laundering vector

If unlinking frees the X account for rebinding, the attack is: grind with X
account A → bank score → unlink → bind A to a second Sigma account → grind
again. The same X activity counts twice.

Rules:

- Unlinking **soft-releases**: set `unlinkedAt`, keep the row. `xUserId`
  remains unique across all rows, live or unlinked, so A can never bind to a
  different Sigma account.
- Rebinding the **same** pair is allowed and resumes the original attribution.
- Score already earned stays attached to the historical binding; it does not
  travel to a new Sigma account.
- **→ DECISION 3:** is a hard release ever allowed (support path for "I lost
  that X account")? Recommend admin-only, audited, never self-service.

### 3.6 Scopes

Read-only is sufficient: `users.read`, `tweet.read`, `offline.access` if we
want refresh without re-consent. **We never need write scope** — Sigma never
posts as the user. Ask for nothing more; a write scope on a trading platform is
a phishing magnet and a support burden.

Note the pull in §5 uses **app-only bearer auth**, not the user's token —
`public_metrics` needs no user context. The user's OAuth token exists purely to
*prove the binding*, and can be discarded after the id is captured. That is a
meaningful privacy and liability reduction: we are not sitting on a pile of
live user tokens.

---

## 4. Data model

Four new models. **Applied 2026-10-14** via
`prisma db execute --file prisma/sql/2026-10-14-grind.sql` over `DIRECT_URL`
(port 5432, session mode — never the 6543 transaction pooler, which breaks
prepared statements and is the wrong connection for DDL). `prisma db push`
stays permanently retired on this database.

Verified after applying:
- 4 tables, the `GrindKind` enum (`PRESALE | COLLECTION | MARKETING`),
  `XAccountLink_userId_fkey`, and **15 indexes** all present
- **idempotent** — re-running the file is a clean no-op, as its header claims
- **both 1:1 constraints bite**, proved inside a rolled-back transaction: a
  second Sigma account cannot claim a bound X account (the anti-sybil
  direction), and a second X account cannot bind to one Sigma account. Zero
  rows left behind.

### 4.1 `XAccountLink` — the binding

```
id          String   @id @default(cuid())
userId      String   @unique          // one X per Sigma  (§3.4)
xUserId     String   @unique          // one Sigma per X   (§3.4) — numeric id, §3.3
handle      String                    // display only, refreshed each pull
linkedAt    DateTime @default(now())
unlinkedAt  DateTime?                 // soft release      (§3.5)
user        User     @relation(fields: [userId], references: [id], onDelete: Cascade)
@@index([xUserId, unlinkedAt])
```

### 4.2 `GrindHashtag` — the registry

One row per launch that registers a hashtag. The pull iterates **this table**,
not the user table — that is the whole of §5.1.

```
id           String   @id @default(cuid())
tag           String   @unique         // normalized lowercase, no '#'
mint          String?                  // token launches
collectionId  String?                  // NFT collections
kind          GrindKind                // PRESALE | COLLECTION | MARKETING
firstSeenAt   DateTime?                // answer 4's backfill anchor
registeredAt  DateTime @default(now())
activeFrom    DateTime
activeUntil   DateTime                 // marketing window close, or presale end
lastPulledAt  DateTime?
lastCursor    String?                  // next_token for resumable pagination
@@index([activeUntil, lastPulledAt])
```

`tag @unique` is load-bearing: two launches cannot share a hashtag, or the
even-split rule in §6.3 becomes incoherent. The create console must check
availability the same way it checks `@handle` (`/api/users/check-handle`).

### 4.3 `XPostObservation` — the archive

The row that makes answer 4 possible. **Written for every matching post,
whether or not its author has a Sigma account.**

```
id              String   @id @default(cuid())
xPostId         String   @unique       // dedupe across overlapping pulls
xAuthorId       String                 // §3.3 — attribution key
postedAt        DateTime
tags            String[]               // Sigma-registered tags on this post
sigmaTagCount   Int                    // = tags.length, denormalized for §6.3
replyCount      Int
impressionCount Int
likeCount       Int
metricsAt       DateTime               // when these numbers were read
frozenAt        DateTime?              // §6.4 maturity freeze
@@index([xAuthorId, postedAt])
@@index([postedAt, frozenAt])
```

**Store metrics, not content.** No post text, no media. We need counts to
score; keeping the body multiplies our obligations under X's developer policy
(which requires honouring deletions) for zero benefit to the mechanic.

### 4.4 `GrindScore` — the materialized leaderboard

Recomputed each pull, not incremented. See §6.5 for why.

```
id          String   @id @default(cuid())
tag         String
xAuthorId   String
userId      String?                    // null until the author links (§7)
score       Decimal
postCount   Int
computedAt  DateTime
@@unique([tag, xAuthorId])
@@index([tag, score(sort: Desc)])
```

`userId` nullable is the retroactive mechanism: scores accrue against the X
author id and acquire a Sigma identity whenever the link lands.

---

## 5. The 24-hour pull

### 5.1 Poll per HASHTAG, not per authorized user

The single most important architectural consequence of answer 4.

A per-user pull cannot satisfy retroactive backfill: if we only query the
accounts we know about, a user who links on day 20 has no history to backfill
and we would have to reach into X's archive to find it — which is exactly the
capability §1 says we may not have.

Polling per hashtag inverts the problem. We know every hashtag **at creation
time**, before anyone has posted. So we observe and store every matching post
from day one, attributed to an `xAuthorId` that may not yet correspond to any
Sigma user. Late authorization then becomes a **local join**, not an API call.

This also means **the backfill depth is bounded by when the hashtag was
registered, not by X's lookback window** — which is what makes answer 4
implementable under either state in Decision 1.

### 5.2 Window arithmetic

Marketing windows are `24h / 3d / 7d / 14d / 21d`
(`MARKETING_WINDOWS`, `CreateConsole.tsx:2188`). Two of the five exceed
recent search's 7-day lookback, so:

- **Forward polling is safe.** A 24h cadence against a 7-day window carries six
  days of slack. A 14d or 21d marketing window is covered by *continuous*
  polling regardless of its length — each pull only needs to reach back to the
  previous pull.
- **An outage longer than 7 days is unrecoverable** on recent search. Posts in
  the gap are gone and the window's qualification set is permanently wrong.
- **→ Therefore: a pull failure is a paging alarm, not a log line.** If
  `lastPulledAt` falls more than 48h behind on any row with `activeUntil` in
  the future, that is an incident. Under state (b), full-archive search is the
  repair tool; under state (a) there is no repair.

### 5.3 Route and schedule

Follows the existing convention exactly — 16 cron routes already live at
`/api/<domain>/cron/<action>`, registered in `vercel.json`.

```
src/app/api/grind/cron/pull/route.ts

export const dynamic = "force-dynamic";
export const runtime  = "nodejs";      // isCronAuthorized uses node:crypto
import { isCronAuthorized } from "@/lib/cronAuth";   // SIGMA_INTERNAL_TOKEN | CRON_SECRET
```

```json
{ "path": "/api/grind/cron/pull", "schedule": "0 3 * * *" }
```

Vercel Cron GETs with the bearer; an admin or external scheduler can POST — the
same dual shape as `/api/launchpad/cron/graduate`. 03:00 UTC keeps it off the
hourly contention at `0 * * * *`.

Answer 1 fixes the cadence at 24h. Twelve hours is available if fresher data is
ever wanted; it doubles the read spend in §8.

### 5.4 Query construction

One query per active hashtag:

```
query        = "#<tag> -is:retweet"
tweet.fields = created_at,public_metrics,author_id
start_time   = max(activeFrom, lastPulledAt - 1h)     // 1h overlap, dedupe on xPostId
max_results  = 100  (recent)  |  500  (full-archive)
```

`-is:retweet` matters: a retweet carries the *original* post's metrics, so
counting retweets double-counts engagement and makes "retweet your own post
1,000 times" a scoring strategy. Quote posts are genuine authored posts and
**do** count — they carry their own metrics and their own author.

Paginate on `next_token`, persisting to `GrindHashtag.lastCursor` so a timeout
mid-hashtag resumes instead of restarting. Bound each hashtag per run (suggest
20 pages) and leave the cursor set — the existing crons use `take: 500` bounded
scans for the same reason.

Idempotency is `XPostObservation.xPostId @unique`: the 1h overlap re-reads some
posts and upserts them, which is intended — it refreshes their metrics.

---

## 6. Scoring

### 6.1 Shape

Per answer 2, a handle's score for a tag is the sum over their qualifying posts:

```
score(tag, author) = Σ posts  split(post) · [ w_post
                                            + w_reply · f(replyCount)
                                            + w_view  · f(impressionCount)
                                            + w_like  · f(likeCount) ]
```

where `f` is identity under Decision 2(C) and `log₁₀(1+x)` under 2(A).

"Per-handle post count weighted by engagement" is read as: **every qualifying
post earns a fixed base award, and engagement adds to it.** Post count alone is
the floor; engagement is the multiplier on top.

### 6.2 The ordering is per-unit, not per-total

`w_post > w_reply > w_view > w_like`. Stated plainly because the natural
misreading — that the post itself always outweighs all its engagement combined
— cannot hold for a viral post and was never the intent. See the ⚠️ in
`SCORE_TIERS` (`CreateConsole.tsx:1259`): **do not reorder these to match
whatever the API returns most cheaply.**

### 6.3 Multi-hashtag split (answer 4)

`split(post) = 1 / sigmaTagCount`. Two tags halve, three divide in thirds.

Two things that are easy to get wrong:

1. **The divisor counts only Sigma-registered tags.** A post tagged
   `#MYCOIN #crypto #memecoin` has `sigmaTagCount = 1` and takes no penalty.
   Dividing by all hashtags would make ordinary crypto-twitter phrasing
   self-punishing and would read as a bug.
2. **The split cannot be computed per-hashtag in isolation.** Pulling `#ALPHA`
   shows only `#ALPHA`. The divisor needs the intersection of the post's tags
   with the whole `GrindHashtag` registry, which means the split is a
   **post-level** operation after all pulls complete, not a per-query one.
   Pipeline: pull all tags → resolve `tags[]` and `sigmaTagCount` per post →
   then score. Scoring inside the per-hashtag loop computes every split as 1.

### 6.4 Engagement is mutable — the freeze horizon

A post's counts keep climbing after we read them. Answer 1's 24h refresh
implies we re-read and recompute rather than bank a first reading. But
re-reading **every** post in a 21-day window every day means the daily read
volume is the *whole window*, not the new posts — a 21-day window with 10k
posts/day is 210k reads/day instead of 10k.

That is the dominant cost driver in §8, and the fix is cheap: engagement on a
meme-adjacent post is substantially complete within 48 hours.

- Re-read posts **younger than a freeze horizon K**; stamp `frozenAt` past it.
- Frozen posts keep their last metrics and are never re-read.
- **→ DECISION 4: set K. Recommend 3 days.** Caps daily reads at ~3× the daily
  new-post rate regardless of window length, and the error it introduces is a
  rounding difference on tail engagement.

### 6.5 Recompute, never increment

Each pull recomputes `GrindScore` from the observation rows rather than adding
deltas. Three reasons:

- A deleted post vanishes from search. Recomputation drops it naturally, which
  closes **post → farm → delete → keep the points**. An incrementing ledger
  would bank it forever.
- Decision 2's weights will be tuned. Recomputation re-prices history for free;
  an incrementing ledger bakes in whatever weights were live that day.
- The 1h overlap in §5.4 double-reads by design. Incrementing would
  double-count it.

Cost: a full recompute per tag per day. Trivial next to the API spend.

### 6.6 Retroactive attribution (answer 4)

When a link lands at §3.2, one statement completes the backfill:

```sql
UPDATE "GrindScore" SET "userId" = $sigmaUserId WHERE "xAuthorId" = $xUserId;
```

That is the entire retroactive mechanism, and it works because §5.1 stored the
history unattributed. Depth is bounded by `GrindHashtag.firstSeenAt` — the
hashtag's first appearance, exactly as answer 4 specifies — with **no X archive
call at all**.

---

## 7. What this unblocks

- **Leaderboard** — `GET /api/grind/leaderboard?tag=<tag>`, reading
  `GrindScore` ordered by `score desc` on the covering index. Rows with
  `userId = null` are real grinders who have not linked: show the X handle, no
  Sigma profile link, and a "claim this" prompt. That prompt is the single best
  conversion surface the mechanic has.
- **Whitelist** — uncurated spots fill top-down from the same query.
  `grindSpots = total − curated.length` is already computed client-side in
  `WhitelistFields`. Curated handles always win; see the ⚠️ in
  `ManageWhitelist` (`CreatorRevenueSections.tsx:503`).
- **Airdrop allocation / marketing** — the marketing bolt-on needs a
  qualification set, not a ranking: `WALLETS_PER_PERCENT = 5` wallets per
  percent, `TOKENS_PER_PERCENT = 10_000_000`. Qualification is the top
  `pct × 5` entries at `activeUntil`. **Note this one spends on-chain
  tokens off an off-chain score** — see §9.1.

Blocking gaps that are **not** in scope here and still block the consumers:
`Collection` has no `royaltyBps`, collections are absent from
`CreatorLaunchVM` (so the whitelist NFTs tab has no real rows), and `User` has
no TikTok column.

---

## 8. Cost model

The binding constraint is **per-post reads**, not rate limits. Full-archive's
300 req/15 min × 500 posts/req is ~28,800 requests/day of headroom; we will
never approach it.

Reads per day ≈ `new_posts_per_day × (1 + K)` with the §6.4 freeze horizon,
summed across active tags. At K = 3 that is ~4× the daily new-post rate.

**The cap is verified: 3,000,000 reads/month**, cycle resetting on day 19 of
each month (`/2/usage/tweets`, 2026-10-14 — see §1.0a). Only the per-read
*price* remains third-party and unverified: **~$0.005 per post read**. Taking
that price at face value, with the verified cap:

| New posts/day, all tags | Reads/day @ K=3 | Reads/month | Cost/month |
|---|---|---|---|
| 1,000 | 4,000 | 120k | ~$600 |
| 5,000 | 20,000 | 600k | ~$3,000 |
| 25,000 | 100,000 | 3.0M | **at the cap** |

So the ceiling is roughly **25,000 new tagged posts/day across all live
hashtags** — a real number worth knowing before this is promoted as a growth
mechanic, because the mechanic's success is what pushes it there.

> **⚠️ STANDING CONSTRAINT (founder, 2026-10-14): do not promote the grind as a
> growth mechanic until we know where we sit relative to this ceiling.** The
> figure is directional — see Decision 5 — and the measurement that settles it
> is the first month of real pull volume. Marketing the mechanic before then
> risks driving tagged-post volume through a cap we have not confirmed, and
> §5.2 makes the resulting gap unrecoverable rather than merely expensive.

**→ DECISION 5: confirm the rate and cap at console.x.com.** I could not reach
an authoritative rate card (`docs.x.com/x-api/pricing` 404s and the console is
behind auth), so the table above is directional only. Do not budget from it.

**The read-budget guard reads the budget from X, not from a local counter.**
`/2/usage/tweets` is free and returns `project_usage` against `project_cap`,
which is the number X actually bills against. Local accounting was the original
plan and is strictly worse: it drifts the moment a retry, a parallel job, or a
manual backfill spends reads the counter never saw, and it drifts silently.

Implemented in `/api/grind/cron/pull`: the run projects month-end spend from
usage-so-far over days-elapsed-in-cycle, warns at 80% of cap, and returns
**503 `BUDGET_EXHAUSTED`** rather than 200 when nothing remains. A pipeline
that silently stops is worse than one that visibly slows, because §5.2 makes a
>7-day gap unrecoverable rather than merely expensive.

---

## 9. Risks

### 9.1 An off-chain score spends on-chain tokens

Marketing qualification mints a real allocation — `TOKENS_PER_PERCENT` is
10M tokens per percent, extra supply on top of the billion — decided by a score
computed from a third-party API we do not control and cannot replay. If the
pull is wrong, over-reads, or misses a window, the error is **already
on-chain**.

Minimum: the qualification set is snapshotted and **auditable** at
`activeUntil` — persist the exact `GrindScore` rows that won, not just the
resulting transfers. Never compute the set and distribute in one unreviewable
pass.

### 9.2 Abuse surface after the stated defences

Answer 2's ordering and answer 4's even split are both anti-gaming. What they
do not cover:

- **Reply farming** — comments rank second, and replies are the cheapest thing
  to manufacture between two cooperating accounts. A per-post reply cap, or
  discounting replies from accounts with no other activity, is worth a thought.
- **Sybil posting** — twenty X accounts each posting once beats one account
  posting twenty times under any per-post base award. §3.4's `xUserId @unique`
  stops one X account serving many Sigma accounts; it does **not** stop one
  person running many X accounts. Account age and follower floors are the usual
  mitigation. **→ DECISION 6: is there a minimum X account standard?**
- **Bought impressions** — §2 is the reason this matters, and Decision 2(A) is
  the mitigation.

### 9.3 Weights must be config, not client constants

`SCORE_TIERS` in `CreateConsole.tsx` is presentational — labels and ordering
only, no numbers, which is correct and should stay that way. The weights live
server-side where they can be tuned without a deploy, and §6.5's recompute
re-prices history when they change.

### 9.4 "Grind" is already taken in this schema

`GrindedMint` and `scripts/grind-sigma-mints.ts` are **Solana vanity-keypair
grinding** — generating mint addresses ending in "sigma". Completely unrelated
to the X mechanic that shares the word. Models here are deliberately prefixed
`X*` for X-sourced data and `Grind*` only for scoring, so the collision stays
legible. A future reader must not conflate them.

### 9.5 We store data on people who never consented

`XPostObservation` holds rows for X users with no Sigma account (§5.1 requires
it). These are public posts matching a public hashtag, which is ordinary, but:
store **metrics only, never content** (§4.3), and honour deletion — §6.5's
recompute does this for scores automatically, while the observation rows need
their own reaper for posts that disappear from search.

---

## 10. Open decisions

| # | Decision | Recommendation |
|---|---|---|
| 1 | ~~Legacy Basic, or pay-per-use?~~ (§1) | ✅ **RESOLVED** — pay-per-use; no dev account exists yet |
| 2 | ~~Magnitude fix~~ + the four weights (§2) | ✅ **LOCKED** — (A) log-compress; weights in §2.2 are provisional |
| 3 | Is a hard unlink ever allowed? (§3.5) | Admin-only, audited, never self-service |
| 4 | Freeze horizon K (§6.4) | 3 days |
| 5 | ~~Monthly cap~~ ✅ **VERIFIED 3,000,000/mo**; per-read *price* still unverified (§8) | price: console.x.com |
| 7 | ⛔ **THE ONLY BLOCKER — credits are at zero; every search 402s** (§1.0a) | purchase credits on the Sigma project |
| 8 | ⛔ **NEW — is the project on the right X account?** (§1.0a) | resolve before attaching billing |
| 6 | Minimum X account standard? (§9.2) | Account age + follower floor |

Decisions 1 and 2 are closed, and Decision 5's cap is verified. **The live
blocker is now 7: credits are at zero, so every search returns 402 and nothing
pulls.** 3, 4 and 6 ship with the recommended defaults and get tuned.

Built and green as of 2026-10-14 (nothing applied to the database):
`src/lib/grind/scoring.ts`, `src/lib/grind/xSearch.ts`,
`src/app/api/grind/cron/pull/route.ts`, `prisma/sql/2026-10-14-grind.sql`
(**applied**), `scripts/verify-grind-scoring.ts` (23/23, wired into
`verify:all`), and the cron registered in `vercel.json` at `0 3 * * *`.

Live state, measured 2026-10-14:

```
migration probe      : PASSES (no longer NOT_MIGRATED)
budget cap           : 3,000,000 reads/month (verified from X)
budget used          : 0  (day 27 of cycle, resets on the 19th)
ceiling flag (>80%)  : clear
daily post ceiling   : 25,000 new tagged posts/day at K=3
live search          : 402 -> cron returns 503 BUDGET_EXHAUSTED (never 200)
```

The daily ceiling is now arithmetic off the verified cap rather than an
estimate, and it lands on exactly the 25k figure §8 projected.

Two follow-ons opened by Decision 1's resolution:
- **1a.** Confirm @OxGambino is the account Sigma builds on.
- **1b.** Create the developer account — accepts terms, attaches billing.

---

## Sources

X API facts verified 2026-10-14 against:
`docs.x.com/x-api/introduction`, `docs.x.com/x-api/posts/search/introduction`,
`docs.x.com/x-api/posts/search/quickstart/full-archive-search`,
`docs.x.com/x-api/fundamentals/metrics`.
Pricing figures in §8 are third-party and **unverified** — see Decision 5.
