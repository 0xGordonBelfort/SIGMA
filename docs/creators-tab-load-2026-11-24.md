# Creators tab load investigation (2026-11-24)

> Founder, 2026-11-24: "Also investigate why the Creators tab is loading slowly."

Three investigators looked at it from three angles: the server code path, the client code path, and production timing (anonymous GETs to sigmadex.io, commit 5dfecf0). The candidate causes were merged, and a skeptic then re-measured each one and tried to refute it. The full report follows the status section.

## Status in PR 104

**Fixed in this PR.** These are client-side changes only, with no server or settings change:
- **The engagement board's second fetch** (cause 5). The board no longer depends on `viewer`, so `/api/me` answering no longer aborts and repeats the board read.
- **Toggles and remounts refetching behind a skeleton** (cause 5).
  - Both leaderboard views now live in the Docking Station and stay mounted.
  - Every board read is kept per query and repainted at once.
  - A read is refreshed quietly when it is stale and the board is in sight.
- **PR 104's carousel remount** (cause 5). The trending carousel now starts from the page's last good board: opt-in (`seedFromLastGood`), at most 90 s old, and dropped if its first read fails. The hub's carousel no longer paints an empty strip that grows a round trip later.
- **Card art.** Not a cause today, because production's images are small test files. Uploads are never resized, so off-screen art now loads lazily with async decode, and each grid's first row stays eager.

**Not fixed here.** This is the server and settings side, ranked by impact:
1. **The database pool (cause 4): a setting only the founder can see.** Production's Prisma behaves like a single connection, so every "parallel" read runs one at a time at about 12 ms each. The likely cause is `connection_limit=1` in the production `DATABASE_URL`. If so:
   - check Supabase's pooler client limit first;
   - then raise it to 3–5, keeping `pgbouncer=true`.
   This should cut about 95–120 ms from every Creators click, and it speeds up every `Promise.all` in the app.
2. **The sign-in check at the edge (cause 3): needs the founder's sign-off, because it is the auth boundary.** Middleware awaits Supabase `getUser()` on every signed-in navigation, measured at about 0.1–0.46 s with a stand-in cookie. Options:
   - `getSession()` on non-protected paths;
   - local JWT verification;
   - Node-runtime middleware.
3. **The Creators round trip (cause 1): code, for a follow-up PR.** The hub could paint without a server round trip if it were served from its own route with a client cache, and the reads Creators doesn't paint could be skipped. Caching the directory on the server is also possible; how fresh it must be is the founder's call.
4. **The hub's 11 statements (cause 2): code, for a follow-up.** Collapse the nested launch → createdBy reads, defer the creator badges, or turn on Prisma `relationJoins`.
5. **Security side finding: `/launchpad` data is readable while signed out.** An anonymous RSC request gets the page's full props, and the 307 to `/login` carries the same data in its body. A one-line middleware fix exists. Whether to make it, and to audit the other `(app)` pages, is the founder's call.

## Status after the hub-route PR (branch `claude/creators-hub-route`)

This branch addresses causes 1 and 2 in code. It sets no caching policy and makes no DB, schema or settings change.

**Cause 1 is fixed: a click on Creators no longer waits on the page.**
- **The hub has its own route,** `GET /api/communities/hub`.
  - Signed-in only, like the page, so it opens no second door to the side finding's data.
  - Nothing is cached.
- **A client store, `useCreatorsHub`, keeps the last answer per demo switch.** It is:
  - warmed once on idle after `/launchpad` loads, together with the hub's JS chunk;
  - painted the moment the tab is clicked;
  - refreshed by that click's own read.
- **Switching onto Creators makes no page request.** It uses `replaceState(null, …)`, which keeps `useSearchParams` in sync. Leaving Creators keeps `router.replace`, so DEX and Thesis props refresh as before.
- **A `?tab=creator` page request still carries the hub:** a load, a reload or an arrival from another route. Those paint with the first payload.
- **A token view opened over the hub (`?v2=` or `?token=`) no longer reads it.**

**Cause 2 is cut: the hub runs 10 statements warm instead of 11 (11 cold instead of 12).**
- Creator-is-live is now a filtered relation count inside the creator's own statement, with the same filter as before. It replaces a separate scan of every LIVE stream.
- The output is identical on the current data. The counts come from Prisma query events.
- A click now costs one route read instead of a page request. The route read is the session's user row plus the hub: 11 statements.

**Measured locally.**
- **Setup:**
  - dev servers, with the base build (PR 104 tip 1c356fb5) and this branch each measured alone;
  - the shared database is about 220 ms per round trip away, so absolute numbers are many times production's;
  - headless Chromium at 1600×1000, signed in through the dev preview session.
- **Results:**

| Click | Before (PR 104) | After |
|---|---|---|
| First click onto Creators after 30 s on DEX | 7.35 s median (6.57–7.54), one page request | **123 ms** median (116–170), no page request |
| Return click (Creators → DEX → Creators) | 107 ms (from the in-state copy), plus a page request behind it | 90 ms (63–105), plus a hub read behind it; no page request |
| Early click, 1.2 s after hydration (before any warm-up) | 7.5 s (page request) | 6.6 s (hub route) |

In production terms, the first click goes from about 485 ms signed out (an estimated 0.8 s signed in) to one frame. Each click's refresh runs behind the painted copy.

**Found while measuring:**
- **Prisma's `pgbouncer=true` mode costs four round trips per statement:** `BEGIN`, `DEALLOCATE ALL`, the statement, then `COMMIT`. That fits production's ~12 ms per statement (cause 4).
- **`useDexRows` has a pre-existing hydration mismatch.** It seeds its first render from a module snapshot.
  - When the market-tokens poll lands before DexScreener hydrates, the DEX "24h Volume" stat renders `$0` on the server and the live total on the client.
  - React then regenerates the tree, and a click in that window is lost on any tab.
  - It is seen on PR 104's tip too, and not fixed here.

**Costs, and calls left to the founder:**
- **The idle warm-up costs one hub read per `/launchpad` load that doesn't start on Creators.**
- **Still the founder's calls:**
  - caching the directory on the server, and `staleTimes`;
  - `relationJoins`;
  - the pool size (cause 4);
  - folding the Matrix-subscription count into the badge read. That saves one statement on every badge read app-wide, but its aggregate scans every live Matrix subscription.

## Full report: why the Creators tab (`/launchpad?tab=creator`) loads slowly

**Scope.** Production (https://sigmadex.io) runs commit 5dfecf0, the PR 103 merge. PR 104 (`claude/creators-tab-show-all`) changes only client layout files, so the data path below is the one production runs.

- **How it was measured:** every timing is an anonymous GET from the machine the investigation ran on. That machine reaches Vercel at the Frankfurt edge (fra1); the function runs in iad1 and the database pooler is in us-east-1.
- **Sources:** three investigator reports, then a skeptic re-measured each cause.
- **Line numbers** are at 5dfecf0d. `page.tsx` and everything under `src/lib` are the same at HEAD. Client files differ at HEAD, and HEAD lines are given where they matter.

### 1. Answer

Creators is the only tab that cannot paint until its tab click's server round trip finishes, and that round trip is the slowest of the tabs. A click calls `router.replace('?tab=creator')` on a force-dynamic page that is never prefetched and never cached: every `/launchpad` response is `private, no-store` with `x-vercel-cache: MISS`, and `next.config.ts` sets no `staleTimes`. DEX and Thesis paint straight away from props and client stores they already hold. Creators shows `CommunitiesSkeleton` until the payload carrying `creatorsHub` arrives. On one keep-alive connection, a click to Creators takes 485 ms to the last byte (456–504, n=3), against 358 ms for DEX and 339 ms for Thesis. About 290 ms of that is a floor every request from this machine pays: about 120 ms to the edge, plus the fra1→iad1 hop, middleware and invocation. The rest is server work. `loadCreatorsHub` adds 11 SQL statements (15 per request, against 4 on every other tab), and the response finishes 183 ms after its first byte (172–199, n=5) against 46–48 ms on DEX, Thesis and presale: +135–145 ms. Those statements cost that much because production's Prisma runs them one at a time, at about 12 ms each. A 5-way `Promise.all` costs +62 ms, and the Creators request fits 15 × 11.7 ms = 176 ms. That very likely means `connection_limit=1` in production's `DATABASE_URL`, which nobody here can read. Data, payload and JavaScript are not the cause:
- Production holds 10 communities (all E2E-bot launches), 0 campaigns and 0 open thesis markets.
- The click payload is 3.77 KB gzip against 3.28 KB.
- The hub's JS is about 36 KB gzip, fetched in parallel.

Every real viewer is signed in, because signed-out visitors are sent to `/login`. Their wait is longer but was not measured directly. The edge middleware awaits a Supabase Auth call from fra1 to us-east-1 on every navigation. A stand-in cookie put that at +0.11–0.46 s (median about 0.31 s), so a signed-in first Creators click is estimated at 0.56–1.05 s, typically about 0.8 s. After the hub paints, the engagement leaderboard makes two requests in sequence and settles about 0.58–0.60 s after mount instead of about 0.30 s. Later Creators clicks in the same page session paint at once from a cached copy. The wait hits the first click, a hard load, and arrivals from other routes.

### 2. Causes that survived verification, ranked

The ranking is by how much of a signed-in viewer's Creators wait each cause explains, weighted by how firmly it was measured.

Causes 2 and 4 are one cost seen from two sides: the hub's statements, and the pool that runs them one at a time. Reducing either shrinks mostly the same ~140 ms, so don't add their savings together.

#### 1. The first Creators click waits for a full page round trip that is uncached and arrives all at once (CONFIRMED)

**What happens.**
- `handleTabChange` sets the tab at once, then calls `router.replace`, which Next runs as a transition.
- The Creators branch renders only from `hub`, which is filled from the server's `creatorsHub` prop.
- A `?tab=` change keeps the same router state key, so `loading.tsx` never shows. The viewer sees `CommunitiesSkeleton` for the whole round trip.
- The page re-runs every read on every click: `getDemoMode`, then thesis cards, then up to 100 fair launches, then the viewer block. The hub is awaited last.
- All props go out in one final RSC row, so no part of the hub arrives early.
- Nothing is cached (`no-store`, MISS, `staleTimes.dynamic` 0) and nothing is prefetched: there is no `router.prefetch` in `src`, and the tab buttons use `onClick`, not `<Link>`.
- Return visits in the same page session paint the last hub from state. Leaving `/launchpad` loses that copy.
- A hard load, or an arrival from another route (a community page's Back link, the Frats dropdown, the `/communities` 307), waits for the same work behind `loading.tsx`'s DEX-shaped placeholder.

**Where.**
- `src/components/launchpad/LaunchpadPageLayout.tsx`:
  - :709-724 (`router.replace` at :721; :738 at HEAD)
  - :1183-1186 (hub state)
  - :1984-2005 (skeleton until `hub.ok`)
- `src/app/(app)/launchpad/page.tsx`:
  - :50 force-dynamic
  - :81, :99, :114-139, :195-203: the other reads
  - :90-91: the hub read starts
  - :222: the hub is awaited last
- `next.config.ts:313-314`: `experimental` holds only `serverActions`.

**Measured.**
- **Click to last byte:** Creators 485 ms (456–504), DEX 358 (349–367), Thesis 339 (326–384). Creators is +132 ms.
- **Arrival order:** headers and root rows arrive at about 260–340 ms (median about 290) on every tab. The props row follows 154–219 ms later on Creators, against 28–90 ms on DEX and Thesis.
- **Wire size:** 3,769–3,771 B gzip against 3,272–3,292 B.
- **Breakdown:** of the ~0.48 s skeleton, ~0.29 s is the floor and ~0.19 s is server work, of which ~0.14 s is the hub (cause 2).
- These are anonymous floors. The signed-in skeleton time was not measured (cause 3).

**Fixes.**
- **SAFE IN CODE.** Serve the hub from its own GET route (`getCommunities` + `getPreLaunchProjects`, keyed by the viewer's demo switch) and keep the last result in a module-level store. Warm the store once on idle after `/launchpad` loads. The Creators branch then paints from the store at once, and the click only refreshes it. This is the trade the in-state copy already makes on return visits. Caching that route with `s-maxage` or `unstable_cache` is **NEEDS THE FOUNDER** (caching policy).
- **SAFE IN CODE.** With the hub off the page payload, tab switches no longer need a server round trip. Use `window.history.replaceState(null, '', '?tab=…')`, passing `null` because of the Next 15.5 `__NA` gotcha. Check Thesis first: it renders from the `thesisMarkets` prop and does not refetch its list, so it would keep first-load data.
- **SAFE IN CODE.** If the page round trip stays, skip the reads Creators doesn't paint (thesis cards, fair launches, viewer block) on a `tab=creator` request.
  - On the serial pool this removes 4 statements from an anonymous click and up to about 12 from a signed-in one. The 4 cost about 47 ms, roughly the whole of DEX's server time.
  - The layout must keep its last copy of those props client-side, as it does for `hub`, or DEX and Thesis will paint empty on the way back.
- **SAFE IN CODE.** Stream the hub: pass the `loadCreatorsHub` promise as a prop and read it with `use()` inside the existing Suspense at :1984. This gains about nothing today, because the hub is already the last read to finish and every read shares one connection. It only stops future slow page reads from holding the hub back.
- **NEEDS THE FOUNDER** (caching policy: how long a new community may take to appear). Cache the directory on the server:
  - Wrap `getCommunities(demo)` in `unstable_cache` for 15–30 s, keyed by `demo`.
  - Revalidate it with a tag on community and launch writes.
  - Keep `viewerIsCreator` (`preLaunch.ts:288`, :366) outside the cached part.
  - This removes the hub's 11 statements from most clicks.
- **NEEDS THE FOUNDER** (caching policy). Set a client `staleTimes.dynamic` so back-and-forth clicks reuse the last payload.

#### 2. `loadCreatorsHub` adds 11 SQL statements to every Creators request (CONFIRMED)

**What happens.**
- `loadCreatorsHub` awaits `getCommunities`, then `getPreLaunchProjects`.
- `getCommunities` runs three reads together, then one more:
  - `community.findMany`, whose nested launch→createdBy select is 3 statements in a row under Prisma 5.22 without `relationJoins`.
  - `stream.findMany`.
  - `externalCommunity.findMany`.
  - Then `toCards` → `getBadgesForUsers`: 5 reads for the 2 distinct creators.
- `getPreLaunchProjects` runs two reads:
  - `preLaunchSchemaReady`, which costs a statement only on a cold instance because a positive answer is cached per process.
  - `marketingCampaign.findMany`, which finds 0 rows and returns `[]`.
- Total: 11 statements warm and 12 cold, at a dependency depth of 5 (6 cold).
- There are no external calls and nothing is cached. The hub is the page's slowest branch, and its row is the last chunk of every Creators payload.

**Where.**
- `src/lib/communities/creatorsHub.ts:37`, :41
- `src/lib/communities/discovery.ts:114-138` (`CARD_SELECT`), :150-196, :198, :308
- `src/lib/badges.ts:58-110`
- `src/lib/grind/preLaunch.ts:243`, :246
- `prisma/schema.prisma:4-6`: the generator has no `previewFeatures`
- `page.tsx:90-91`, :222

**Measured** (server time after the first byte).
- **Full-tree RSC:** Creators 183 ms (172–199, n=5) against DEX 48, Thesis 46 and presale 46. A repeat run gave 192 (182–225, n=4) against 47 (41–57).
- **Emulated click:** Creators 191 (147–197, n=4) against DEX 46 (36–96, n=9).
- The distributions don't overlap: +135–145 ms.
- **Calibration:** adding one statement to DEX (`?market=<missing id>`) costs +16 ms (62 against 46).
- The cost tracks statement count (11 × ~13 ms ≈ 145 ms), not depth. With parallel reads, depth alone would predict +20–35 ms (see cause 4).

**Not measurable yet.** Once campaigns exist, a per-campaign fan-out in `preLaunch.ts:262-330` will add statements at the same per-statement cost and make the result per-viewer:
- `countPayableWalletsFor` at :322
- `boardFor` at :326/:405, which reads up to 1,000 GrindScore rows
- `getCurrentUser` at :288

With 0 campaigns in production, none of this can be measured today.

**Fixes.**
- **SAFE IN CODE.** Remove statements:
  - Collapse the launch→createdBy hop into one query: a single joined `$queryRaw`, or drop `createdBy` where the badge read already resolves the user.
  - Load creator badges after the grid paints instead of before. Badges would appear a moment later.
  - Each statement removed saves about 12–16 ms.
- **SAFE IN CODE** (no DB change, but app-wide). Turn on `previewFeatures = ["relationJoins"]` in the generator block and run `prisma generate` only; no migration and no db push. Nested selects then become one joined query. This changes every nested query in the app, so run the gates first.
- **NEEDS THE FOUNDER.** Cache the directory on the server, as in cause 1.
- **SAFE IN CODE.** Running the campaign query alongside `getCommunities` saves almost nothing while the pool is serial. It is only worth doing after cause 4 is fixed.

#### 3. Every signed-in navigation waits on a Supabase Auth call made from the visitor's edge (PARTLY)

The mechanism is confirmed. Its size was measured with a stand-in cookie, not a real session, and it hits every tab, not just Creators. From this machine the call runs fra1 → us-east-1. For signed-in viewers this is probably the largest single addition. It ranks below cause 2 only because the measurement used a stand-in and the cost is not specific to Creators.

**What happens.**
- `src/middleware.ts` exports no `runtime`, so it runs on the Edge at the visitor's PoP. Here that is fra1: a middleware-only response carries `x-vercel-id: fra1::…` with no iad1 hop.
- Its matcher covers RSC tab clicks.
- `updateSession` returns early only for `/api`. Otherwise it awaits `supabase.auth.getUser()`, a network call to Supabase Auth in us-east-1 whenever a session cookie exists.
- The result drives redirects for 5 protected paths and `/login`. It is also the only place an expired session cookie gets refreshed for pages, because server components can't write cookies.
- Every signed-in navigation on every tab pays this. Only Creators shows it as a skeleton.

The signed-in page path adds more on top:
- `page.tsx:195` calls `getCurrentUser`: a second `getUser`, from iad1, plus a user read. It is React-cached.
- The viewer block (2 follow counts + `getBadgesForUser`, about 8–10 statements) runs uncached on every click. `(app)/layout.tsx:37-65` caches the same values for 30 s, but the layout doesn't re-run on a `?tab=` soft navigation.
- These reads start after the hub read. The skeptic put their cost at about 0–30 ms on the assumption that the reads overlap. On production's serial pool (cause 4) they don't. 8–10 statements × ~12 ms suggests about 0.1 s more on Creators; that is arithmetic, not a measurement.
- With the demo switch on (`sigma_demo=1`), `getDemoMode` → `getCurrentUser` runs before any read starts (`page.tsx:81` → `demoModeServer.ts:34`). Estimated at 15–55 ms, not measured.

**Where.**
- `src/middleware.ts:4-5`, :9 (matcher; no `runtime` export)
- `src/lib/supabase/middleware.ts`:
  - :30: `/api` early return
  - :58-60: `getUser`
  - :76-82: `protectedPaths` (`/feed`, `/streams`, `/profile`, `/settings`, `/welcome`)
- `src/lib/auth.ts:100`, :120, :128
- `page.tsx:81`, :195-203
- `src/lib/demoModeServer.ts:20-34`; `src/lib/demoMode.ts:29`

**Measured.**
- **No session:** middleware adds at most about 20 ms. On a reused connection, the `/feed` 307 took 143–166 ms against 128–149 ms for a static HIT.
- **Stand-in session:** a deliberately invalid session cookie, not a real session, added +113, +116, +309, +325 and +456 ms per request (median about 310, n=5). That is one to three fra1↔us-east-1 round trips. A real session may differ.
- A batch against `/launchpad` itself was blocked and not retried.
- **Estimate:** a signed-in first Creators click takes 0.56–1.05 s, typically about 0.8 s. A signed-in HAR or a Server-Timing header is needed to confirm it.

**Fixes.**
- **SAFE IN CODE** (but it is the auth boundary, so get the founder's sign-off). In middleware, call `getUser()` only for `protectedPaths` and `/login`. Elsewhere call `getSession()`, which runs locally and still refreshes an expired token and rewrites the cookies.
  - This is safe only because nothing on those paths authorizes from that result. Supabase warns against trusting `getSession()` on the server.
  - The page's `getCurrentUser` stays the real check.
- **NEEDS THE FOUNDER** (Supabase dashboard setting). Alternatively, verify the JWT locally with `auth.getClaims()`, which the installed auth-js 2.105 has. This needs the Supabase project switched to asymmetric JWT signing keys.
- **NEEDS THE FOUNDER** (changes where middleware runs and how it is billed). Alternatively, run middleware on the Node runtime (`runtime: 'nodejs'`, Next 15.5) so it runs in iad1 next to Supabase.
- **SAFE IN CODE.** Reuse the layout's existing 30 s `getLayoutFollowCounts` / `getLayoutBadges` for the page's viewer block, or skip that block on `tab=creator`.
- **SAFE IN CODE.** Start `loadCreatorsHub` before awaiting `getDemoMode`, and pass the flag in as a promise. The flag only matters when the directory is empty.
- **SAFE IN CODE.** Measure first: add a Server-Timing header around middleware `getUser`, the page's `getCurrentUser` and the viewer block, and read it from a signed-in session.

#### 4. Production's Prisma pool runs one statement at a time (CONFIRMED; its cause, `connection_limit=1`, is inferred and not readable)

**What happens.**
- `src/lib/prisma.ts` passes no pool options, so the pool size comes from `DATABASE_URL`.
- Without `connection_limit`, Prisma 5.22 defaults to 2 × CPUs + 1, which is at least 3. Production behaves like exactly one connection.
- So every `Promise.all` on this path, and across the app, runs one statement at a time. A Creators request is one queue of 15 statements signed out, or 23 signed in.

**Where.**
- `src/lib/prisma.ts:5-9`.
- Production `DATABASE_URL` on Vercel. It is not readable from here: env pulls show `[SENSITIVE]`.
- Local files differ and are not evidence of production's value:
  - Local development env files set their own values and say nothing about production's.
- The 2026-10-09 pooler fix for the "prepared statement does not exist" errors recommended `?pgbouncer=true&connection_limit=1`, which makes it likely production carries that value.

**Measured.**
- **Badges route:** a 5-way `Promise.all` against the route's 1-query path cost +61.6 ms median (95% CI 42–95, n=12 each). A 3-connection pool would give about +12–35 ms.
- **Unrelated route:** a 4-way `Promise.all` on `/api/launchpad/<mint>/live-rooms` cost +65 ms (mean) to +88 ms (median), n=5.
- **Creators vs DEX click:** Creators took 179.7 ms after the first byte (n=12, 146–244) against 46.8 ms for DEX (n=15). The three pool models predict:
  - fully serial: 15 × 11.7 = 176 ms
  - parallel pool: about 59 ms
  - 3 connections: about 80–90 ms
- **Ruled out:**
  - one slow badge query: the unrelated fan-out shows the same per-statement cost
  - per-request connection setup: the gap held across 12 sequential requests
  - CPU

**Impact if fixed.**
- A pool of 3–5 should cut about 95–120 ms per Creators click: from about 180 ms to 80–85 ms with 3 connections, or 60–65 ms with 5 or more. It would cut more when signed in.
- It would also speed up every `Promise.all` in the app.
- Under load, one connection per instance also queues concurrent requests and background revalidations behind each other. That follows from the finding but was not measured.

**Fixes.**
- **NEEDS THE FOUNDER** (env setting). In Vercel, look only at the `connection_limit` parameter of production's `DATABASE_URL`; don't paste the URL anywhere. If it is 1:
  - First check Supabase's pooler client limit against instance count × limit.
  - Then change it to 3–5, keeping `pgbouncer=true` on the transaction pooler.
- **SAFE IN CODE.** Optionally confirm first with Prisma query-event logging (with durations) on a preview deployment.
- **SAFE IN CODE.** Whatever the limit, cut statement counts (causes 1–3).

#### 5. After the hub paints, the engagement leaderboard fetches twice, and every toggle or remount refetches behind a skeleton (PARTLY: delays the panel, not the tab)

**What happens** in production. `EngagementLeaderboardPanel.tsx` is identical at HEAD.
- `viewer` starts as `undefined` and is a dependency of the board effect.
- For every real viewer `/api/me` returns a user. The effect then aborts its first `/api/marketing/leaderboard` request, sends a second, and swaps the board for a 354 px skeleton (6 rows of 54 px plus gaps).
- Signed-in viewers then chain a third request, `/api/x/me`.
- Every fetch is `no-store` and held only in component state, so the whole chain repeats on:
  - every return to Creators
  - every dock open or close at 1200 px and wider, because the panel mounts in one of two places depending on `railInDock`
  - every Communities ↔ Frats/Pre-launch switch
  - every X ⇄ Sigma or Top 10/20 toggle
- In production the X board is empty (0 campaigns). A toggle goes from the 354 px skeleton to an empty state of about 114 px in the 320 px rail, while the Sigma board (8 rows) is about 460 px. So the panel jumps height on every toggle even without a refetch.
- This feeds the "X toggle isn't switching cleanly" report, but it is not proven to be all of it.
- The grid and tabs don't wait on the panel.

PR 104 (unmerged) adds one more:
- Its Creators branch no longer keeps the Terminal carousel at the same child index, so the carousel unmounts.
- The hub's own `PageRailAlternator` mounts only after the payload arrives. It then refetches `/api/terminal/board` (showing "Nothing trending yet" for about 0.32 s) and `/api/dex/boosts` (no visible effect; production has no boosts).
- Showing the hub's own carousel was a founder decision ("no suppressed sections", in the comment at HEAD `CommunitiesView.tsx:984-990`). So fix it with a cache, not a revert.

Separately, `/api/frats` is fetched on every mount, even on the default Communities sub-tab.

**Where.**
- `src/components/marketing/EngagementLeaderboardPanel.tsx`:
  - :289: `viewer` state
  - :344-364: `/api/me`
  - :367-386: `/api/x/me`
  - :450-552: board effect, with `setLoading(true)` at :452 and the dependency list at :552
  - :726-731: skeleton
  - :743-754: empty state
- `src/components/communities/CommunitiesView.tsx`:
  - :467: `railInDock`
  - :1133 and :1211: the two mount sites
  - :689-697: frats fetch
- `LaunchpadPageLayout.tsx:1966-1972` keeps the carousel at 5dfecf0d. At HEAD, :2092-2094 replaces it, and `CommunitiesView.tsx:991-993` always mounts the hub's own.

**Measured** (anonymous).
- `/api/me` 279 ms (261–303, n=5); leaderboard 304 ms (282–563, n=5).
- Fired together, `/api/me` finished first 4 of 4 times, by 21–119 ms. So the first board request is aborted before it paints.
- The panel settles about 0.58–0.60 s after mount instead of about 0.30 s, with no visible flash for anonymous requests.
- Each toggle refetch costs about 0.3 s.
- `/api/terminal/board` 317 ms (300–318, n=3); `/api/dex/boosts` 289 ms (272–320, n=3).
- Signed in, each call also runs Supabase `getUser` plus a user read. Not measured.

**Fixes** (all **SAFE IN CODE**).
- Drop `viewer` from the board effect's dependencies and mark the viewer's row at render time; PR 104 now does this (see "Status in PR 104" above). Take the viewer id from the page (`page.tsx` already builds `viewer`) or from the session's cached `/api/me` in `PrivyAppProvider`, instead of calling `/api/me` again. The board route already returns `viewer`/`me`.
- Add a module-level cache keyed by board, limit, ticker/hashtag and query. Paint cached rows at once and revalidate in the background. While a new query loads, keep the old rows (dimmed) instead of the skeleton, and size any skeleton to the last rendered height.
- In the dock layout being built now, mount the X engagement and Top Communities views once inside the dock and switch between them with visibility, so a toggle never remounts or refetches. Note that `LaunchpadPageLayout` forces the dock shut on Creators (:1200-1204 at 5dfecf0d; :1218 at HEAD). That conflicts with leaderboards that appear only when the dock is open.
- Fetch `/api/frats` only when the Frats sub-tab is opened.
- For the PR 104 carousel, give `useTerminalColumns('trending')` and `useDexBoosts` a module-level cache, as `useDexRows` already has, so a remount paints the last snapshot.

#### Side finding: security, not a speed cause (CONFIRMED)

The communities and launch data on `/launchpad` can be read without signing in:
- An anonymous RSC request for `/launchpad?tab=creator` with a `Next-Router-State-Tree` header gets a 200 with the page's full props: fair launches, thesis markets, the communities directory, and a null viewer.
- A plain anonymous GET gets a 307 to `/login`, but its uncompressed 54.6 KB body inlines the same data.
- The `(app)` layout's redirect (`layout.tsx:200-204`) doesn't stop the page rendering, because Next renders layouts and pages in parallel. On a soft navigation the layout doesn't run at all.
- Every anonymous or bot hit also runs the page's 15 statements on the single connection.

**Fixes.**
- **SAFE IN CODE.** Add `/launchpad` to the middleware's `protectedPaths`, or have the page redirect when its own `getCurrentUser` (already called at :195) returns null.
- **NEEDS THE FOUNDER** (scope call). Check the other `(app)` pages for the same pattern.
- If the middleware moves to `getSession()` (cause 3), take the signed-out redirect from that local check. Keep the page's `getCurrentUser` as the real gate, and await it before the props are returned rather than before the reads start, so it doesn't lengthen the critical path.

### 3. Refuted or not verified

- **Data volume: refuted.** 10 communities (E2E-bot launches), 0 campaigns, 0 open thesis markets; the hub prop is 6,168 B.
- **Payload size: refuted.** A Creators click is 3.77 KB gzip; DEX and Thesis are 3.28 KB.
- **Hub JS chunk: refuted.** About 36 KB gzip in 3 chunks served from the CDN cache, started on the click in parallel with the round trip. `@solana/web3.js` is already in the shared chunks.
- **"Signed-in viewer reads run before the hub": refuted as stated.** They start after the hub read (`page.tsx:90-91` vs :195); what is left is pool contention (cause 3). Only the demo-switch-on `getDemoMode` path runs first (15–55 ms estimated, not measured).
- **"The hub chain is 6–7 levels deep and nothing is cached": corrected.** It is 5 deep (6 cold), and the schema probe is cached per process.
- **"Running the campaign read alongside `getCommunities` saves 1–2 round trips": refuted** while the pool is serial.
- **"The leaderboard flashes rows → skeleton → rows": not shown anonymously.** `/api/me` won 4 of 4 races, so the first request is aborted before it paints, and there are no X rows in production. Signed in: not measured.
- **Cold starts: unverified, and the evidence conflicts.** Not specific to Creators; Fluid compute is a founder setting to confirm.
  - One investigator saw first hits 0.3–0.6 s slower: creator GET TTFB 874 vs about 550 ms; `/preview` 1,047 vs 468 ms; `/api/launchpad/live` 1,030 vs 375–396 ms.
  - Another saw none in 60 requests.
- **Card images: not a cause today.** The 10 production cards use the E2E bot's 4.6 KB and 6.8 KB test images; those sizes come from the repo's `e2e/out` files, and S3 was not fetched. Raw uploads of up to 15 MB are never resized, which is a risk once real uploads arrive.
- **Page-level pollers re-rendering the hub** (`/api/market-tokens`, 80 KB gzip every 30 s, plus live rooms), since the hub is not memoized: off the load path; estimated at about 30 ms, not measured.
- **The dock animating shut on entering Creators** (a 300 ms width tween): this is motion, not a data delay.
- **Cold load or reload of `?tab=creator`:** shared by every tab, and not measured in a browser. It covers the DEX-shaped `loading.tsx`, the `React.lazy` hub chunk not being preloaded, and about 1.6 MB gzip of initial JS (an esbuild estimate).
- **Extra render passes and no grid virtualization:** negligible at 10 cards; revisit near the caps of 200 communities plus 100 external.
- **The fra1 → iad1 per-request floor** (about 285 ms after TLS on every request, including `/api/build-info`): context, not a Creators cause. It multiplies with each sequential round trip. Moving functions away from the us-east-1 DB is a founder infra decision.
- **Per-campaign fan-out cost:** not measurable with 0 campaigns.
- **Load amplification on the one-connection pool:** follows from cause 4; not measured.
- **Signed-in Creators click time (0.56–1.05 s):** an estimate, not a measurement.

### 4. Raw timings

**Conditions:**
- Anonymous, with the demo switch off unless stated.
- One machine, routed fra1 edge → iad1 function.
- Production commit 5dfecf0 (`dpl_3fESTU19…`), 2026-11-24/25 UTC.

**Reading the tables:**
- All values are in ms.
- "After first byte" isolates the page's server work.
- Sizes are gzip on the wire unless marked raw.
- "—" means not reported.

**A. Tab clicks** (the RSC request a click sends)

| Request | Metric | n | Median | Min | Max | Payload |
|---|---|---|---|---|---|---|
| → Creators | last byte, one keep-alive connection | 3 | 485 | 456 | 504 | 3,769–3,771 B (23,193 raw) |
| → DEX | same | 3 | 358 | 349 | 367 | 3,272–3,292 B (17,017 raw) |
| → Thesis | same | 3 | 339 | 326 | 384 | 3,272–3,292 B (17,026 raw) |
| → Creators | total − TLS, new connection | 4 | 443 | 430 | 459 | 23,193 raw |
| → DEX | same | 3 | 322 | 300 | 369 | 17,017 raw |
| → Thesis | same | 3 | 325 | 316 | 332 | 17,026 raw |
| DEX → Creators | total, reused connection | 3 | 480 | 453 | 511 | — |
| Creators → DEX | same | — | — | 298 | 392 | — |
| DEX → Creators | total incl. connect + TLS | 2 | — | 677 | 800 | 3,780 B (23,193 raw) |
| Creators → DEX | same | 2 | — | 559 | 613 | 3,274 B (17,017 raw) |

**B. Server time after first byte** (the first byte arrives at about 260–340 ms on every tab)

| Request | n | Median | Min | Max |
|---|---|---|---|---|
| Full-tree RSC, Creators | 5 | 183 | 172 | 199 |
| Full-tree RSC, DEX | 5 | 48 | 46 | 49 |
| Full-tree RSC, Thesis | 5 | 46 | 40 | 57 |
| Full-tree RSC, presale | 5 | 46 | 45 | 50 |
| Full-tree RSC, Creators (repeat) | 4 | 192 | 182 | 225 |
| Full-tree RSC, DEX (repeat) | 4 | 47 | 41 | 57 |
| Click DEX → Creators | 4 | 191 | 147 | 197 |
| Click Creators → DEX | 9 | 46 | 36 | 96 |
| Click → Creators, pooled across runs | 12 | 179.7 | 146 | 244 |
| Click → DEX, pooled across runs | 15 | 46.8 | — | — |
| DEX + one extra statement (`?market=<missing id>`) | 5 | 62 | 60 | 99 |
| Full-tree RSC, Creators, `sigma_demo=1` (no effect signed out) | 3 | 189 | 185 | 191 |
| Props row after headers, Creators | 3 | — | 154 | 219 |
| Props row after headers, DEX + Thesis | 3 + 3 | — | 28 | 90 |

**C. Full-tree RSC and document GETs** (signed out: all redirect to `/login`, yet carry the page data)

| Request | n | TTFB median (min–max) | Total median (min–max) | Size |
|---|---|---|---|---|
| RSC, Creators | 5 | 546 (528–563) | 727 (716–749) | 5,993 B (46,282 raw) |
| RSC, DEX | 5 | 563 (533–581) | 610 (580–629) | about 5,499 B (40,106 raw) |
| RSC, Thesis | 5 | 542 (530–598) | 591 (572–655) | 40,115 raw |
| RSC, presale | 5 | 561 (525–595) | 607 (570–644) | — |
| RSC, Creators, `sigma_demo=1` | 3 | — | 742 (737–757) | — |
| Document, Creators (307) | 5 | 551 (527–572) | 741 (715–834) | 54,575 B uncompressed |
| Document, DEX (307) | 5 | — | 708 (669–778) | 47,749 B |
| Document, Thesis (307) | 5 | — | 729 (695–771) | 47,761 B |
| Document, presale (307) | 5 | — | 689 (655–730) | — |
| Document, Creators, `sigma_demo=1` | 3 | — | 795 (753–896) | — |
| Plain / RSC, total − TLS medians: Creators, DEX, Thesis | 3 each | — | 495/505, 430/408, 414/401 | — |

**D. API routes**

| Route | Metric | n | Median | Min | Max | Size |
|---|---|---|---|---|---|---|
| `/api/build-info` (no DB) | TTFB − TLS | 4 | 271 | — | — | — |
| `/terms` (layout + page, no DB) | TTFB − TLS | 4 | 336 | — | — | — |
| `/api/thesis-markets` (1 query) | TTFB − TLS | 4 | 293 | — | — | `{markets:[]}` |
| `/api/me` (401) | mixed new/reused connections | 5 | 294 | — | — | 24 B |
| `/api/me` (401) | warm, sequential | 5 | 279 | 261 | 303 | 24 B |
| `/api/marketing/leaderboard?limit=10` | mixed | 5 | 298 | — | — | 143 B, `rows: []` |
| `/api/marketing/leaderboard?limit=10` | warm, sequential | 5 | 304 | 282 | 563 | 143 B |
| `/api/marketing/leaderboard?limit=10` | TTFB − TLS, new connection | 1 | 454 | — | — | 143 B |
| `/api/marketing/leaderboard?limit=10` | total − TLS | 1 | 343 | — | — | — |
| `/api/marketing/campaigns` | mixed | 5 | 297 | — | — | 47 B, `campaigns: []` |
| `/api/marketing/campaigns` | TTFB − TLS, new connection | 1 | 308 | — | — | — |
| `/api/points/leaderboard?limit=10` | mixed | 5 | 281 | — | — | 561 B |
| `/api/frats` | mixed | 5 | 310 | — | — | 53 B |
| `/api/cue-hearts?ids=<10 mints>` | mixed | 5 | 305 | — | — | 161 B |
| `/api/cue-hearts` (no ids, no DB) | warm | 8 | 284.1 | — | — | — |
| `/api/terminal/board?tab=trending` | mixed | 5 | 311 | — | — | 1.56 KB |
| `/api/terminal/board?tab=trending` | warm | 3 | 317 | 300 | 318 | 10 tokens |
| `/api/dex/boosts` | warm | 3 | 289 | 272 | 320 | 121 B |
| `/api/dex/boosts` | mixed | — | — | 316 | 340 | 121 B |
| `/api/market-tokens` (30 s poll) | warm TTFB / total | — | — | 331 / 464 | 367 / 921 | 80 KB (295 KB JSON) |
| `/api/launchpad/live` (30 s poll) | warm | — | — | 375 | 396 | 1.6 KB (12.6 KB JSON) |
| `/api/users/<existing>/badges` (1 + 5-way `Promise.all`) | interleaved, one connection | 12 | 369.5 | — | — | — |
| `/api/users/<missing>/badges` (1 query) | same | 12 | 307.9 | — | — | — |
| `/api/users/<existing>/badges` | earlier run, one connection | 4 | 352 | 339 | 353 | — |
| `/api/users/<missing>/badges` | same | 5 | 296 | 260 | 341 | — |
| `/api/launchpad/<mint>/live-rooms`, valid (4-way `Promise.all`) | — | 5 | 392.7 | — | — | — |
| same, invalid mint (no DB) | — | 5 | 304.7 | — | — | — |

**E. Floor, middleware, cold hits, static assets**

| Item | Value |
|---|---|
| TCP connect | 108–180 ms (median about 122) |
| TLS complete | 230–330 ms after start |
| TTFB − TLS, every tab and `/api/build-info` | 277–309 ms (medians) |
| Middleware only, no session (`/feed` 307, reused connection) | 143–166 ms; static favicon HIT 128–149 ms |
| Stand-in session cookie, added per request (n=5) | +113, +116, +309, +325, +456 (median about 310, mean about 260) |
| `/api/me` and leaderboard fired together (n=4) | `/api/me` first 4 of 4, by 21–119 ms |
| First `/launchpad?tab=creator` GET of a session | TTFB 874, total 1,161 (later about 550 / 770) |
| `/preview` first hit | TTFB − TLS 1,047 (warm 468) |
| `/api/launchpad/live` first hit | 1,030 (warm 375–396) |
| Hub lazy chunks 60668 + 16483 + 26073 | 18,370 + 17,168 B gzip + 743 B raw (about 36 KB); CDN HIT; TTFB 400–440 on new connections |
| `LaunchpadPageLayout` chunk 43474 (every tab) | 100.5 KB gzip (369 KB raw) |
| Cache headers | every `/launchpad` response `private, no-store`, `x-vercel-cache: MISS`; static chunks `immutable`, HIT |

**Raw logs** were kept in the investigating session's scratch space and are not committed.

