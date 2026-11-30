# Callouts and thesis markets: what exists (map, 2026-11-29)

**Scope.** This map covers the worktree `/Users/maxgains/SIGMA/.claude/worktrees/max-ai-standalone`, on branch `design/max-ai-standalone` at HEAD `b1daf88d`. It merges five read-only area maps, which are not in the worktree: chart bubbles, callout data, thesis markets, the escrow contract and the Create flow. Where the maps disagreed, I added a few read-only reads of my own, marked **spot check**.

**Conventions.**
- Paths are relative to the worktree.
- "(inferred)" means I reasoned it from the code and did not run it.
- No database, chain or network call was made. The live DB (for example, whether hand-applied SQL has run) and the deployed env values are unverified.
- The document describes what exists. It does not propose changes.

> **Task A/B work (2026-11-29) ships in the same commit as this map. It is not part of the existing system.**
> - Task A, the perps chart's "Thesis bubbles" overlay. New: `src/app/api/perps/theses/route.ts`, `src/features/perps/thesisBubbles.ts`, `thesisBubbles.check.ts`, `ThesisBubblesLayer.tsx`. Modified: `src/features/max-ai/confidence/overlayTypes.ts`, `store.ts`, `confidence.check.ts`, `src/features/max-ai/standalone/ConfidenceOverlay.tsx`, `src/features/perps/ChartConfidenceChips.tsx`, `PerpsTab.tsx`.
> - Task B, the Perps rail. Modified: `src/features/perps/MarketList.tsx`, `PerpsTab.tsx`, `src/components/nav/LeftSidebar.tsx`, `AccountSwitcherFooter.tsx`, and the gate `scripts/verify-nav-pass.ts`, whose new §B2 section pins the rail (working tree `:127-151`).
> - Throughout, HEAD means `b1daf88d`, the code this map describes, and "working tree" means the Task A/B commit that ships with it. Line numbers in the modified files are at HEAD unless marked "working tree". §8.8 describes that work.

---

## 1. Overview

**Short version.** Callouts and thesis markets are two separate systems, joined only by an unkeyed string. Most of the real-money escrow path cannot be reached in production. "Thesis" names six different things in the code.

- **Callouts are database-only.** A callout is a `Callout` row (`prisma/schema.prisma:3570-3624`); grep finds no callout code under `programs/` or `contracts/`. Its `subjectId` names either a TOKEN (a mint) or a MARKET (a `PredictionMarket` id, or a live-room `Stream` id), with no foreign key.
- **Two kinds of row share that table.** Where the server separates them, the only test is whether a `CalloutReward` row exists (`CALLS_NOT_THESES`, `src/lib/launchpad/callouts.ts:20`; its readers are listed at `:17-19`). They are also written differently:
  - **Calls** are written by POST `/api/callouts`. They are born OPEN, the schema default (`prisma/schema.prisma:3603`). Each earns a 100 Diamond Point base reward in the same insert (`src/app/api/callouts/route.ts:268,325-327`), starts a 6 h per-user cooldown (`:292-309`; `callouts.ts:9`), and can earn climb bonuses up to 50x from a 10-minute cron (`callouts.ts:30`; `vercel.json:8-9`).
  - **Holder theses** are written by POST `/api/launchpad/[mint]/thesis`. They are born RESOLVED, with `resolvedAt` = `createdAt` = now, always as a TOKEN row on a `TokenLaunch` mint, with a 3-280 character quote and the launch's ticker as `subjectName` (`thesis/route.ts:28,96-100,110-126`). They get no `CalloutReward`, so no Diamond Points, but a heart on one still credits green diamonds to its author and the hearter (`src/app/api/callouts/[id]/heart/route.ts:168-177`).
- **Bubbles render in one place only:** `Tv2Chart` on the TradeViewV2 chart card. It is fed by GET `/api/callouts/by-mint`, which returns calls and theses mixed together. The route sends each row's `status` (`by-mint/route.ts:148`), but the TradeViewV2 client type drops it (`useTv2Tables.ts:474-492`). Every other chart mount has bubbles turned off, and the popover a bubble opens saves nothing.
- **A "thesis market" is play money.** In code it is a token-scoped AMM `PredictionMarket` with `tokenMint` set. Any signed-in user can open one from the token page's "Post a thesis market" card. It goes live with no moderation, is never resolved, and never touches the escrow.
- **The escrow backs a different kind of market.** The Solana `prediction-escrow` program (devnet only) backs PARIMUTUEL price markets on a Pyth feed. These are created wallet-first with `create_market`, then copied best-effort into the DB. The program's header still reads "FIRST DRAFT — for review/audit, NOT yet built/tested" (`programs/prediction-escrow/src/lib.rs:9-22`), but it was deployed to devnet on 2026-09-29 and run end to end there (`docs/deploy-vanity-devnet.md:3-5,58`).
- **That real-money path is unreachable end to end in production (inferred):**
  - the only composer that signs `create_market` mounts only in dev previews;
  - the app has no Pyth crank;
  - nothing calls the resolve mirror;
  - there is no reconciliation job.
- **Create menu.** "Create Callout" in the left nav opens a working picker. "Create Thesis Market" opens no composer (`PredictionMarketsPageLayout.tsx:128-134`). It shows a hint only when the board has at least one market (`:783-792`). On an empty board the early return shows "No thesis markets yet" and a "Post one from a token" link instead (`:501-547`).
- **Where the two concepts already overlap:**
  - MARKET-subject callouts;
  - the market list in the callout picker;
  - the stacked cards on the token page;
  - the word "thesis", which names six different things.

---

## 2. Callout bubbles: how they render

### 2.1 Where they render
- **Renderer.** `Tv2Chart` (`src/components/launchpad/tradeViewV2/Tv2Chart.tsx`) is the only component that draws callout avatars over candles.
- **The one visible mount.** The chain is `TradeViewV2` → `ChartSection` (`TradeViewV2.tsx:1729-1807`) → `ChartPanel` (`TradeViewV2.tsx:1479-1564`).
  - At `:1555-1561`, ChartPanel renders `<MaxAiTv2Embed series ui Chart={Tv2Chart}/>` when the Max AI flag is on, and `<Tv2Chart series ui wheelScrollsPage/>` otherwise.
  - The chart card mounts at `TradeViewV2.tsx:5042`.
- **Routes that reach it:**
  - `/trade-view-v2/[mint]` (`src/app/(app)/trade-view-v2/[mint]/page.tsx:163,217`). This is the default destination for live board entries (`LaunchpadPageLayout.tsx:828-845`, `router.push`).
  - In-page `?v2=<mint>`, which mounts the same `TradeViewV2Preview` as the route above (`LaunchpadPageLayout.tsx:1655-1657`). Board clicks land here for fixture entries when the viewer's demo switch is on (`:844`). Real tokens land here too, from:
    - every `TerminalRailAlternator` card (`openTokenV2`, `:808-816`; `onOpen` at `:1894`, `:1932`, `:2020`, `:2059`, `:2164`);
    - the dock semi's Expand (`:1190`, `:2244`, `:2270`), which is also the DEX screener's only way in (`:1148-1153`);
    - the header watchlist (`openV2ByMint`, `:821-826`, used at `:1433`) and the Communities hub (`:2133-2134`);
    - the `/trade-view-v2/[mint]` redirect for mints unknown to the DB and the fixture pools (`src/app/(app)/trade-view-v2/[mint]/page.tsx:165-168`);
    - thesis-card links for indexed external tokens (`src/lib/thesisMarkets/list.ts:59-61`).
  - `/trade-view-v2`, a dev-only design fixture (`src/app/trade-view-v2/page.tsx:29,51`).
- **Every other Tv2Chart mount has bubbles off:**

| Mount | Callouts passed | Bubbles flag | Render |
|---|---|---|---|
| Dock `DockTokenChartCard` | `NO_CALLOUTS` (`DockSemiExpanded.tsx:731-734`, `:2566`) | `showBubbles:false` (`:2597`) | `:2703` |
| Live room `ChartSurface` | through `DockTokenChartCard` (`ContentSlot.tsx:7113`) | off (same card) | Line mode uses `TradingViewCandles` (`ContentSlot.tsx:7231`), which has no callout code |
| `SwapChartPanel` | `tv2SeriesFrom(candles, [])` (`SwapChartPanel.tsx:138`) | `showBubbles:false` (`:268`) | `:684` |

- **The classic `TokenTradingView` draws no bubbles.**
  - It computes `generateChartCallouts(launch.mint, demo)`, plus `calloutMarkers` and `onCalloutClick` (`TokenTradingView.tsx:292-329`; the fixture call is at `:293-296`).
  - But it renders `<LaunchCandleChart>` without them (`:449-455`), and `LaunchCandleChart` has no callout prop (`LaunchCandleChart.tsx:121-170`).
  - So its `CalloutPopover` mount (`:489-498`) can never open.
  - `chartCallouts.ts:4-5` still points at `TradingViewCandles`, which has no callout code.
  - The view is reachable only through cold `?token=` deep links (`LaunchpadPageLayout.tsx:833-836,1702-1705`).
  - Even with the viewer's demo switch on (`:245`), the fixture callouts are computed but never drawn: `calloutMarkers` and `onCalloutClick` are defined (`:297`, `:310`) and never used.
- **Look-alikes that are not chart bubbles:**
  - `CalloutsList`: list cards (`src/components/launchpad/CalloutsList.tsx`).
  - `ThesisPeek`: a magnifier tooltip that shows thesis text (`ContentSlot.tsx:4167-4297`).
  - `ActivityBubbles`: social proof on the landing page, always `demo={false}` (`src/components/landing/ActivityBubbles.tsx`; `src/app/page.tsx:111`, `LandingShell.tsx:52`).
  - `TerminalTokenRow` (`src/components/launchpad/TerminalTokenRow.tsx`) exports 11 symbols, the row component (`:428`) among them. TradeViewV2 imports only `CreatorBadges` (`:268`), which CalloutsCard rows use (`TradeViewV2.tsx:49,4822`). Its `:1285` merely mentions CalloutPopover in a comment, and `:667-672` records that the old "Call Out" handler was deleted.

### 2.2 Data path and what each bubble carries
**Pipeline:** Prisma `Callout` rows (TOKEN, `subjectId` = mint) → GET `/api/callouts/by-mint` → `useTv2Callouts` → `useTv2Series.buildSeries` → `Tv2Chart`.

**Read route** (full detail in §3.6):
- Validates the mint (`by-mint/route.ts:42,54`).
- Limit defaults to 24, max 100 (`:43-44,60-64`).
- The demo branch (`:70-80`) returns `demoCalloutsForMint` (`src/lib/mock-content.ts:1349-1400`), with ids `demo-callout-…` and `calledAt = now − daysAgo`.
- The query (`:83-108`) sorts newest first (`orderBy createdAt desc`, `:86`). It has **no rewards filter**, so holder theses come back alongside calls.
- Live cap at `:112-131`; multiple = `currentMcap/calledAt` (`:137-138`); wire row at `:139-161`, with the position fields null.

**Hook:** `useTv2Callouts(mint)` (`useTv2Tables.ts:547-584`).
- Runs over `useJson`/`fetchShared` (`:73-149`): one in-flight request per URL, a 15 s result cache, no polling, and `reload()` per hook instance.
- Row type `Tv2CalloutRow` (`:425-472`): `key, handle, name, avatarUrl, time, calledAtIso, price, calledAtMcUsd, mult, … diamonds:null, note (=quote), hearts`.
- A second mapper, `toCalloutRows` (`:497-525`), serves `useTv2CalloutsFeed` (`:537-545`).

**Entry point:** `ChartSection` calls `useTv2Callouts(TOKEN.mint)` and then `useTv2Series(mint, range, mcapScale, calloutRows)` (`TradeViewV2.tsx:1771-1772`; `mcapScale` at `:1766-1767`).

**Per-bubble object** `co` (`useTv2Series.ts:215-236`):
- Carries `id, name, handle, avatarUrl ("" if none), at`, plus `hasPosition:false, positionKnown:false, positionUsd/pnl:0, diamonds (null), calledAtIso, calledAtMcUsd`.
- **Not carried:** `isReal`, `quote`/`note`, `hearts`.
- Type `ChartCallout`: `src/lib/launchpad/chartCallouts.ts:10-46`.

### 2.3 Placement math
**Candles** (`useTv2Series.ts`):
- Fetches `/api/launchpad/${mint}/chart?range=…&points=200` (`:100-103`; range map at `:31-37`).
- If the endpoint returns no points (`:118-120`) or the fetch fails (`:131-146`), a stand-in series is used, but only with the viewer's demo switch on (`useDemoMode()`, `:78`) and only for a mint on the Terminal's mock board. `demoTokenChart` returns `[]` otherwise (`src/lib/terminal/demoTokenTables.ts:298-346`; gate at `:303-305`, `entryFor` at `:58-60`).
- With no stand-in, a token with no chart points renders `ChartEmpty` and no bubbles (`TradeViewV2.tsx:1792-1803`), unless it is the $Bread design token (fixture path below).
- Callouts are layered on in a memo (`:161-164`).

**Row → candle index** (`buildSeries`, `:175-242`):
1. Scale raw price to market cap: `k = mcapScale / lastRaw` (`:182-183`). Read the bucket times (`:195`).
2. Take `t = calledAtIso` in seconds (`:206`). **Drop the row if `t < first` or `t > last`** (`:207`).
3. Compute `at = (t-first)/span` and `i = round(at·(n-1))` (`:208-209`). This is linear interpolation, which assumes evenly spaced buckets.
4. `stack = seen[i]++` (`:203,210-211`). Rows arrive newest first, so the newest call on a candle gets stack 0 (inferred).
5. Build `co` (`:215-236`; see §2.2).
6. `tv2SeriesFrom(candles, placed, times, true)` (`:241`) produces a `Series` (`tv2ChartMath.ts:18-33`). It holds `callouts: {i, co, stack}[]` (`:26`) and `peak`, the index of the highest high, where the creator avatar sits (the "perch") (`:63`).

**Bucket caveat.** The chart route emits one bucket per trade when trades ≤ points (`src/app/api/launchpad/[mint]/chart/route.ts:290,301-312`). Otherwise it emits equal buckets, each stamped with its end time (`:316,341,351`).

**Index → pixel** (`Tv2Chart.tsx`):
- **Synthetic clock.** The data effect (`:400-446`) sets `times[i] = nowSlot − (n−1−i)·3600` (`:406-408`) and **never reads `series.times`**. The x-axis is therefore candle index, and the time scale is hidden (`:266`).
- **`reposition()`** (`:183-245`):
  - `x = timeScale().timeToCoordinate(times[i])`, `y = priceSeries.priceToCoordinate(candles[i].high)` (`:194-198,202`).
  - A null coordinate skips the bubble (`:203`).
  - `y = max(y, TOP_GUARD + AVATAR + stack·GAP)` keeps bubbles clear of the OHLC legend (`:211`).
  - `calledAt` is the candle high at compute time (`:212`).
  - The creator perch sits at `candles[peak].high` (`:216-219`).
- **What re-measures bubbles:** `subscribeVisibleTimeRangeChange` (`:350`), a ResizeObserver (`:351-358`), a new series, chart type or volume (`:400-446`), and new trade marks (`:449-451`).
- **What does not:** the scale-mode effect (`:482-493`) and dragging the price axis.
- **Exposed handle.** `onChartHandle` exposes `{chart, getPriceSeries, getTimes}` (`:81-86,359-363`). Max AI uses it today.

**Fixture path.**
- `tv2BuildSeries` (`TradeViewV2.tsx:1391-1405`) plus `generateChartCallouts(mint, demo)` (`chartCallouts.ts:88-152`):
  - gated at `:103`;
  - a cluster of 4 shares `at = 0.58` (`:109-117`);
  - Pravatar avatars (`:79-82`);
  - invented position, P&L and diamonds (`:125-136`).
- Cached by `tv2DemoSeries` (`TradeViewV2.tsx:1414-1429`).
- In ChartSection it is used only when `TOKEN.mint === TV2_DEMO_TOKEN.launch.mint` (`:1775,1782-1787`; the mint `7Bread1s…` is at `:210`). There the `demo` argument is that token-identity check, **not** the viewer's switch.
- `tv2DemoSeries` is also exported (`:1407-1416`). `DockTokenChartCard` calls it with the **viewer's** demo switch whenever `useTv2Series` has finished with no series (`DockSemiExpanded.tsx:2566-2578`). So for a demo viewer, a token with no chart points and no mock-board stand-in gets a procedural dock series carrying the fixture's invented callouts, hidden only by `showBubbles:false` (`:2597`).

### 2.4 Drawing and hover detail
- **Constants:** `AVATAR 26` (`:65`), `STACK_GAP 36` (`:66`), `TOP_GUARD 64` (`:71`), `BAR_INTERVAL 3600` (`:72`).
- **Root:** `pointer-events-none absolute inset-0`, with no overflow clipping (`:559`).
- **Creator perch:** token art or emoji, non-interactive, `z-[5]`, gated by `showBubbles` (`:592-612`).
- **Bubbles** (`:618-776`):
  - wrapper at `left:x, top:y` with `transform: translate(-50%, calc(-100% - stack·36px))` (`:629-631`);
  - z-index 9 when hovered, otherwise `min(9, 6+stack)`, which keeps them below the legend's z-10 (`:632-634`; legend at `TradeViewV2.tsx:1504`);
  - a 26 px button with a green ring (violet on hover) and `aria-label="Callout by @handle"` (`:637-653`);
  - shows the avatar, or the first initial (`:659-674`).
- **Hover/focus card** (`:640-645`; card at `:676-773`). It is pointer-events-none and has no edge clamping. It shows:
  - a "Callout" eyebrow and the avatar;
  - diamonds only when non-null, so always hidden for real rows;
  - name, @handle and "Called Xago" (needs `calledAtIso`);
  - an at-call figure that prefers `calledAtMcUsd` (`:732-738`);
  - **the multiple as CLOSE / candle high** (`:621-623,742-746`);
  - "Position not tracked" when `positionKnown===false` (`:749-770`).
- **Token context.** The layer reads `useTv2Display()` / `useTv2Launch()` (`:135-137`), which throw outside `Tv2TokenProvider` (`tokenContext.tsx:93`). It also imports runtime helpers from `./TradeViewV2` (`:35-45`).

### 2.5 Click: `CalloutPopover`
**How a click opens it.** `openCallout` (`Tv2Chart.tsx:540-556`) builds a `SelectedCallout`:
- `calledAtMc = calledAtMcUsd ?? candle high`;
- `atSec` = the real call time, otherwise the synthetic slot time;
- `anchorX/anchorY = 0`.

It then renders `<CalloutPopover token={{ticker, priceUsd: CLOSE/supply, marketCapUsd: CLOSE}}>` (`:779-792`).

**Component** (`src/components/launchpad/CalloutDetailModal.tsx`). Input is `SelectedCallout = ChartCallout & {calledAtMc, atSec, anchorX, anchorY}` (`:35-40`) plus `token {ticker, priceUsd, marketCapUsd}` (`:77-86`).

**Placement.** It is portaled to `<body>` and centered on screen (`fixed inset-0 z-[300] flex items-center justify-center`, `:280-281`). The anchor values are unused, although the header comment says it is anchored (`:3-5`). It closes on an outside press or Escape (`:129-145`).

**Content:**
- header: close X, "Callout" eyebrow, and a repost menu with Repost / Quote Post / React (`:294-412`);
- identity, with a profile link only when `isReal===true` (`:271-276,415-467`);
- Since call % and At call (`:470-485`);
- caller position. This ignores `positionKnown` and prints "No open position — call only." (`:488-536`);
- a diamonds and hearts row (`:544-602`).

**Social actions are local only:**
- **Heart:** a localStorage cooldown plus `rewards.rewardFromHeart` (`:207-227`). That bumps the client-side PTS `bonus` (`DiamondRewards.tsx:18-20,431,446`); `rewardFromHeart` itself is client-only (`DiamondRewards.tsx:4,23-27`; the file has no `fetch`).
- **Repost and Quote** are local state (`:229-248`).
- **React** opens Clip Studio (`:253-266,668-671`).
- **The file makes no fetch or `/api/` call.**
- Counts are seeded only for fixtures (`diamonds != null`, `:100-107,201-203`). The comment saying the Callout table stores no heart aggregate (`:95-99`) predates `heartCount`.

**Other consumer.** `CalloutsCard` ("Recent callouts", `TradeViewV2.tsx:4763-4887`) builds the same shape via `calloutToSelected` (`:4576-4604`), which sets `isReal:true` at `:4583`. It shows `note` only as a row `title` tooltip (`:4808`).

### 2.6 Toggles and gates
1. **"Bubbles" toggle.**
   - Control: `ChartControls` (`TradeViewV2.tsx:1245-1257`).
   - State: `useState(true)` in ChartSection (`:1736`), not persisted.
   - Type: `ChartUi.showBubbles` (`:1050-1052`). It also covers the creator perch.
2. **Max AI.**
   - The flag `MAX_AI_EMBED` (`src/features/max-ai/flags.ts:12`) is off by default. When on, ChartPanel mounts `MaxAiTv2Embed` (`TradeViewV2.tsx:1555-1558`).
   - `onEnabledChange` (`MaxAiTv2Embed.tsx:55-73`): when Max AI turns on, it saves the current bubble setting and turns bubbles off. When Max AI turns off, it restores that setting. The toggle still works in between.
   - Fed by `EnabledReporter` (`MaxAiWidget.tsx:31-33,56,63-69`), with `defaultEnabled=true` and `persist=true` (`:41-42`).
   - The persisted key `maxai:enabled` is shared by every Max AI instance (`MaxAiProvider.tsx:17,51-53,57-91`).
3. **Demo.**
   - Procedural callouts are drawn only on the $Bread design token. `DockTokenChartCard`'s fallback series (dock and live room) carries them for demo viewers but draws no bubbles (§2.3).
   - Persona rows come from by-mint for seeded fixture mints when the viewer's switch is on.
   - The stand-in chart is used when the real chart is empty or fails to load, and only with the viewer's switch on, for a mint on the Terminal's mock board (§2.3).
4. **Data limits.** Calls outside the bucket window are dropped, only the 24 newest are fetched, and off-screen bubbles are omitted.

### 2.7 Reuse points (observations)
1. **Other Tv2Chart mounts already have the drawing code.** These are the dock (`DockSemiExpanded.tsx:2566,2597`), the live room through `DockTokenChartCard`, and the swap panel (`SwapChartPanel.tsx:268`). They pass no rows and set `showBubbles:false`; those two inputs are all that is missing (inferred). In `DockTokenChartCard` (dock and live room), turning `showBubbles` on alone would also draw the fixture's invented bubbles for demo viewers, because its fallback series carries them (`DockSemiExpanded.tsx:2569-2578`; §2.3) (inferred).
2. **The classic `TokenTradingView` / `LaunchCandleChart` / `TradingViewCandles` engines have no callout support.** The stub wiring sits at `TokenTradingView.tsx:292-329`.
3. **Perps chart (`MaxChart` / `ChartStage`).**
   - The bubble layer is not a separate component. Its JSX is inline (`Tv2Chart.tsx:614-776`), its state and positioning sit at `:163-166,183-219`, and it is tied to the Tv2 provider, TradeViewV2 helpers, index-based anchors and market-cap "K" formatting.
   - The perps chart exposes a `ChartAdapter` with real unix times (`src/features/max-ai/types.ts:63-81`; `adapters/lightweightCharts.ts:7-60`: `timeToX`, `priceToY`, `subscribe`, `timeSpan`). It is reached through `ChartStage`'s `analysisOverlay` (`ChartStage.tsx:148`) and `children` (`:192,460,480`).
   - `FillDots` is the existing pattern there for markers anchored in time and re-measured on change (`FillDots.tsx:114,553-554,603`; mounted at `ChartStage.tsx:270-273`).
   - The overlays dropdown is `ConfidenceChartControls`/`OverlaysMenu` (HEAD `ChartConfidenceChips.tsx:60-62,73-153`). It renders only when Max AI is both subscribed and enabled (`PerpsTab.tsx:1569-1570`; HEAD `ChartConfidenceChips.tsx:62`).
   - At HEAD, the overlay store remembers only entries the user switched OFF (`store.ts:52,79-87,111`; `overlayTypes.ts:13-14`).
   - `CalloutPopover` portals anywhere, but its body (Since call / At call / Caller position) is built around market cap.
4. **`PredictionPriceChart`** (SVG, `src/components/prediction-markets/PredictionPriceChart.tsx`) could carry MARKET callouts, but would need its own time-to-x mapping (inferred).

### 2.8 Gates that pin this area
- `scripts/verify-thesis-pass.ts:115` pins `<CalloutsCard />` followed by `<ThesisMarketsCard />`, plus the thesis-market composer. `:154-158` pins the thesis route (RESOLVED, no reward, no cooldown) and the hearts.
- `scripts/verify-demo-gate.ts:552` pins `ActivityBubbles demo={false}`.
- No script pins Tv2Chart bubbles, `showBubbles` or `chartCallouts` (grep of `scripts/`).

---

## 3. Callout data

### 3.1 Models (`prisma/schema.prisma`)
**Enums** (`:3560-3568`): `CalloutSubjectKind { TOKEN, MARKET }` (`:3560`) and `CalloutStatus { OPEN, RESOLVED }`.

**`Callout`** (`:3570-3624`):

| Field or attribute | Notes | Line |
|---|---|---|
| `userId` → User | relation "UserCallouts", Cascade | `:3572-3573` |
| `subjectKind`, `subjectId` | `subjectId` is a loose string with **no foreign key** (the index comment says so, `:3622`) | `:3578-3579` (comment `:3575-3577`) |
| `subjectName?` | display label supplied by the client | `:3580` |
| `quote?` | "the caller's quote/thesis" | `:3582-3584` |
| `marketSide String?`, `marketPriceCents Int?` | MARKET calls only; added 2026-08-24 | `:3586-3593` |
| `calledAtMarketCapUsd Float @default(0)` | the 1x baseline | `:3596` |
| `lastMultipleAwarded Int @default(1)` | the resolver's watermark | `:3601` |
| `status @default(OPEN)`, `createdAt`, `resolvedAt?` | | `:3603-3605` |
| `heartCount Int @default(0)` | denormalized count of hearts | `:3607-3611` |
| relations `rewards`, `hearts`, `notifications` | | `:3613-3615` |
| indexes `[userId, createdAt]`, `[status, createdAt]`, `[subjectKind, subjectId, createdAt]` | the last one at `:3623`. Its comment (`:3620-3622`) names its reader as `GET /api/callouts?mint=`, but that handler reads only `limit` (`src/app/api/callouts/route.ts:58-64`); the per-mint reader is `/api/callouts/by-mint` (§3.6) | `:3618-3623` |

**`CalloutHeart`** (`:3634-3654`):
- Fields: `calloutId` (Cascade), `userId` (relation "UserCalloutHearts"), and `hourBucket` = floor(now/3.6e6).
- Indexes: `@@unique([calloutId,userId,hourBucket])`, `[calloutId,userId,createdAt]`, `[userId,createdAt]`.
- Modelled on `BountyHeart` (`:3626-3633`).

**`CalloutReward`** (`:3656-3679`):
- Fields: `calloutId`, `userId`, `amount` (Diamond Points), `multiple`.
- `@@unique([calloutId, multiple])` is the resolver's idempotency backstop (`:3672-3676`).

**Related tables:**
- `NotificationType.CALLOUT` (`:1435-1436`).
- `Notification.calloutId` → Callout, Cascade (`:1465-1467`, `:1480`).
- User back-relations (`:145`, `:296-297`).
- `MarketEngagementKind` has no CALL kind (`:2650-2657`).

**SQL provenance:**
- Migrations: `prisma/migrations/20260524120000_add_callouts`, `20260718000000_callout_subject_index`, `20260725010000_callout_quote`, and `20260725030000_engagement_reward_uniques` (its `:36` creates the CalloutReward unique; `:3` describes it).
- Hand SQL: `prisma/sql/2026-08-16_callout_hearts.sql:11-53` adds `heartCount` and `CalloutHeart`.
- **No SQL or migration creates `marketSide` or `marketPriceCents`.** Grep finds them only in `schema.prisma:3592-3593`, yet every POST insert writes them (`route.ts:320-322`). The live DB was not checked.

### 3.2 Calls vs holder theses: one table, two kinds
- **Discriminator.** `CALLS_NOT_THESES = { rewards: { some: {} } }` (`src/lib/launchpad/callouts.ts:20`; docblock `:11-19`). Having a CalloutReward row is the only call-or-thesis marker any query tests. The holders tab and the token Thesis tab go by whether a row has a note instead (`TradeViewV2.tsx:2264`; `src/components/communities/TokenProfileTabs.tsx:322`).
- **Call.** Written by POST `/api/callouts`. It gets a base `CalloutReward` of 100, status OPEN, a 6 h cooldown, and climbs through the cron.
- **Holder thesis.** Written by POST `/api/launchpad/[mint]/thesis`. It is a TOKEN row with a `quote`, status RESOLVED, no reward, no cooldown and no fan-out (`thesis/route.ts:1-18`; create at `:110-129`). It also differs from a call in that:
  - it always names a TokenLaunch mint (`:96-100`, `:114`);
  - its quote is required, 3-280 characters (`:28`);
  - its `subjectName` is the bare ticker (`:116`);
  - it is born RESOLVED, with `resolvedAt` = `createdAt` = now (`:110`, `:124-126`), while a call is born OPEN, the column default (`schema.prisma:3603`).
- **Who applies the filter.** Only the cooldown (`src/app/api/callouts/cooldown/route.ts:22`; the POST check at `src/app/api/callouts/route.ts:294`), the recent-calls feed (`route.ts:92`) and the leaderboard (`leaderboard/route.ts:184`, `:206`) apply `CALLS_NOT_THESES`. by-mint and the profile tab do not (§8.2).
- **The client type drops `status`.** by-mint sends it (`by-mint/route.ts:148`), but the type behind `useTv2Callouts` and `useTv2CalloutsFeed` has no such field (`src/components/launchpad/tradeViewV2/useTv2Tables.ts:474-492`). So those surfaces cannot use even the one partial clue: an OPEN row is always a call, since no code re-opens a row (grep finds Callout updates only in the cron and the heart route).

### 3.3 Subjects a callout can point at

| subjectKind | `subjectId` actually stored | Checked by POST `/api/callouts` |
|---|---|---|
| TOKEN | `TokenLaunch.mint`: Solana base58, or a Robinhood 0x contract address (`src/app/api/launchpad/evm/record/route.ts:511-512`) | `tokenLaunch.findUnique` (`route.ts:197-206`) |
| TOKEN | An indexed external `MarketToken` ("chain:address" or a bare address) | `resolveExternalToken` (`route.ts:233`; `src/lib/communities/externalCommunity.ts:49-67`). The baseline stays 0 because only TokenLaunch is read (`route.ts:192-211`), although `MarketToken.marketCapUsd` exists (`schema.prisma:5339`) |
| TOKEN | A fixture mint (FAKE_SIGMA_LAUNCHES, the demo board, an over-length …sigma) | Only with the viewer's demo switch on (`route.ts:220-228`; `src/lib/callouts/fixtureSubject.ts:48-74`) |
| MARKET | `PredictionMarket.id`, any engine, any status except SUGGESTED or REJECTED (CLOSED and RESOLVED are allowed) | `route.ts:237-257` (the refusal is at `:247`) |
| MARKET | A `Stream.id` (live room/space): any row, no status check | `route.ts:258-265`. Stored as MARKET because the enum has no SPACE (`src/components/feed/LiveSpacesGrid.tsx:81-86`; audit `src/app/audit/findings.ts:903`) |
| MARKET | `demo-market-…` or a demo room id (`space-`, `__fake_`, `__demo_`, `ls_`, `sigma-live-`) | Demo switch only (`fixtureSubject.ts:68-71`; `src/lib/streams/demoRoomIds.ts:21-33`) |

### 3.4 Constants and shared libraries
**`src/lib/launchpad/callouts.ts`** (pure functions):
- `CALLOUT_COOLDOWN_MS` = 6 h (`:9`); `CALLOUT_BASE_REWARD` = 100 (`:23`); `CALLOUT_RESOLVE_WINDOW_MS` = 7 d (`:27`); `CALLOUT_MAX_MULTIPLE` = 50 (`:30`).
- `calculateCalloutReward(m)` (`:45-50`): 100, plus 100 per 1x up to 10x, plus 200 per 1x beyond. By arithmetic, 50x = 9,000.
- `calloutRewardDelta` (`:56-64`); `simulateCalloutMultiple`, the demo curve (`:75-93`); `formatCalloutCooldown` (`:96-103`).

**`src/lib/callouts/fixtureSubject.ts`:**
- `fixtureCatalogMints()` (`:48-54`);
- `isFixtureCalloutSubject()` (`:58-74`);
- `fixtureCalloutIds()`: a DB scan plus a check that a real row wins (`:81-111`);
- `cachedFixtureCalloutIds`: `unstable_cache`, 300 s (`:120-122`).

**`src/lib/launchpad/postCallout.ts`** is the only client-side POST:
- `calloutRequestBody` drops side and price unless the subject is MARKET (`:49-70`).
- It POSTs `/api/callouts` (`:77-81`).
- On 429 it calls `setCalloutCooldown(remainingMs)` and resolves `{ok:false, reason:"COOLDOWN"}` (`:86-96`).
- On 401 it throws "Sign in to make a call." (`:98-101`). Any other non-2xx throws (`:103`).
- On success it pushes the full 6 h cooldown into the shared store (`:109`) and returns the reward (`:110-114`).

**`src/lib/launchpad/useCalloutCooldown.ts`:**
- A module-level cache with a 15 s TTL and a deduplicated fetch of `/api/callouts/cooldown` (`:13-35`).
- Ticks every second (`:49-74`).
- Returns 0 when nothing is cached, for example when signed out (`:72`).

### 3.5 Write routes
**POST `/api/callouts`** (`src/app/api/callouts/route.ts:172-360`):
1. **Auth.** `requireUser`, otherwise 401 `{error:"UNAUTHORIZED"}` (`:173-178`). `requireUser` (`src/lib/auth.ts:251-255`) throws unless `getCurrentUser` (`:100`) returns a user. That function reads the Supabase session with `auth.getUser()` (`:117-120`); a dev-only preview mode can return a user by handle first (`:91-93`, `:101-115`).
2. **Body** (zod, `:29-42`): `subjectKind` TOKEN or MARKET; `subjectId` 1-120 characters; `subjectName?` up to 160, free text (`:32`); `quote?` trimmed, up to 280; `side?` YES or NO; `priceCents?` an integer 1-99. A bad body returns 400 `VALIDATION` (`:180-185`).
3. **Baseline** (`:192-211`):
   - TOKEN → `TokenLaunch.marketCapUsd` (`:197-206`).
   - On a DEMO_MODE build only, FAKE_SIGMA_LAUNCHES fills it in (`:207-210`). Otherwise it is 0.
   - MARKET → always 0.
4. **The subject must exist** (`:213-266`), otherwise 404 `SUBJECT_NOT_FOUND`:
   - fixture subjects are accepted only with the viewer's switch on (`:220-228`);
   - TOKEN must be a launch or a `MarketToken` (`:233`);
   - MARKET must be a PredictionMarket that is not SUGGESTED or REJECTED (read at `:237-245`, refusal at `:247-249`). Otherwise the id is tried as a `Stream` id (`:258-265`).
5. **MARKET price.** The server reads `outcomes[label.trim().toUpperCase()===side].currentPrice`, times 100, rounded and clamped to 1-99, and only when `side` was sent (`:250-257`). The client's figure is used only for fixture subjects (`:229-231`).
6. **Reward.** `calculateCalloutReward(1)` = 100 (`:268`; `callouts.ts:23,45-50`).
7. **Transaction** (`:289-332`):
   - takes `pg_advisory_xact_lock(hashtext(userId))` (`:290`);
   - reads the user's last **call** with `CALLS_NOT_THESES` (`:292-297`; `callouts.ts:20`);
   - if that was under 6 h ago (`callouts.ts:9`), returns 429 `{error:"COOLDOWN", cooldownEndsAt, remainingMs}` (check at `:298-309`, response at `:334-343`);
   - otherwise runs `callout.create` with a nested `rewards.create {amount:100, multiple:1}` (`:311-330`). `quote` is written at `:317`; side and price are stored only for MARKET (`:318-322`).
8. **Follower fan-out.** Fire-and-forget, not awaited, and skipped for fixture subjects (`:353-357`).
9. **Response.** 200 `{ok:true, calloutId, reward:100}` (`:359`).
- There is no `rateLimit()` call; the cooldown is the only throttle. Audit finding F073 (`src/app/audit/findings.ts:1261-1274`) is marked `status: "fixed"` and `disposition: "fixed"` (`:1267-1268`). Its description and evidence (`:1269-1272`) describe the code before the fix, which had no transaction; its dispositionNote records the move into one transaction behind a per-user `pg_advisory_xact_lock` (`:1273`). The missing `rateLimit()` the description also names (`:1269`) is still missing.

**GET/POST `/api/launchpad/[mint]/thesis`** (holder thesis, `src/app/api/launchpad/[mint]/thesis/route.ts`):
- **GET** (`:43-69`) returns `{signedIn, holder, hasWallet}` from a live holding read (`checkCommunityAccessForUser`, minHoldRaw 0, fresh, `:33-41`). It needs no sign-in: a signed-out viewer gets `{signedIn:false, holder:false, hasWallet:false}` (`:47-52`). For a signed-in viewer, a bad mint returns 400 `INVALID_MINT` and an unknown one 404 `LAUNCH_NOT_FOUND` (`:55-62`).
- **POST** (`:71-131`):
  - `requireUser`;
  - `rateLimit(SOCIAL_LIMITS.comment)`, 40 per 10 min (`:81`; `src/lib/rateLimit.ts:174`);
  - quote of 3-280 characters;
  - the mint must be a TokenLaunch; external tokens are refused (`:96-100`);
  - holders only, otherwise 403 `NOT_A_HOLDER` or `NO_WALLET` (`:102-108`);
  - `callout.create` with TOKEN, `subjectName = ticker` (`:116`), a baseline only if a cap is known, `status:"RESOLVED"`, `resolvedAt: now`, and no rewards (`:110-129`).
  - Returns `{ok, thesis:{id, quote, heartCount, createdAt}}`.

**POST `/api/callouts/[id]/heart`** (`[id]/heart/route.ts:29-213`):
- `requireUser`. Returns 404 `NOT_FOUND`, which also covers demo ids (`:41-52`), and 403 `OWN_CALLOUT` (`:53-56`).
- An in-memory `rateLimit` of 60 per hour (`:62-66`), then a friendly pre-check (`:70-87`).
- **Transaction** under `pg_advisory_xact_lock(hashtext("callout:heart:"+userId))` (`:113-114`):
  - a durable ceiling of 60 hearts per hour across all callouts (`:119-137`);
  - at most 1 heart per callout per rolling hour (`:143-157`);
  - `calloutHeart.create` (`:160-162`) and `heartCount++` (`:163-167`);
  - **`User.greenDiamonds` is credited to both the caller and the hearter** (`:169-177`).
- The earn multiplier comes from `resolveEarnCredits` (`:98-101`; `src/lib/diamonds/credit.ts:53-67`).
- **Responses:** `{ok:true, hearts}` on success. On refusal, 429 with either `HEART_COOLDOWN {message, retryAfterMs}` or `RATE_LIMITED {retryAfterMs, retryAfterSeconds}` (`src/lib/rateLimit.ts:147-160`). A P2002 race also maps to 429 (`[id]/heart/route.ts:196-206`).
- Theses can be hearted too. The route reads only the row's id and owner (`:41-44`), so a heart on a thesis credits green diamonds to its author and to the hearter (`:169-177`), although a thesis earns no Diamond Points. `TradeViewV2.tsx:2340-2354` hearts theses through this route (§3.8).

**Callout cron, GET or POST `/api/callouts/cron/resolve`** (`src/app/api/callouts/cron/resolve/route.ts`):
- **Schedule and auth:** every 10 min (`vercel.json:8-9`). `isCronAuthorized` accepts a bearer `SIGMA_INTERNAL_TOKEN` or `CRON_SECRET`, or a signed-in admin (`src/lib/cronAuth.ts:61-69`; route `:364-376`).
- **Scan:** pages through OPEN rows by a (createdAt, id) cursor, 500 per page, up to 20,000 (`:72-97`). Theses are RESOLVED from birth, so they are never scanned.
- **Caps:** batched TokenLaunch caps with `ROBINHOOD_NETWORK_FILTER` (`:101-131`; the filter is at `:109-121`).
- **MARKET calls** are counted as `skippedNoPrice` and retired at 7 days with no reward (`:217-224`; `retireIfExpired` at `:154-177`; the 7-day window is `callouts.ts:27`). A baseline of 0, or no cap, is handled the same way (`:225-234`).
- **Paying:**
  - computes `m = min(50, max(1, floor(current/baseline)))` (`:248-251`);
  - if `m` rose past the watermark, the delta is paid (`:259-263`);
  - the row becomes RESOLVED at 7 days or at 50x (`:265-272`);
  - one guarded transaction runs an optimistic `updateMany` (status OPEN, watermark unchanged) and then `calloutReward.create` (`:283-304`).
- **Broadcast:** Supabase channel `callouts:<userId>`, event `climb` with `{subjectName, multiple, amount}` (`:317-332`).
- **Fixtures:** on a DEMO_MODE build, fixture subjects climb on the simulated curve. The watermark moves but **no reward is paid** (`:142-146`, `:211-216`, `:261`; the route header says so at `:12-17`).
- **Budget and output:** a 45 s budget (`:186-192`). Returns `{ok, processed, deferredForBudget, awardedRows, pointsAwarded, resolved, skippedNoPrice, expired, priceSource:{INDEXED_MARKET_CAP, SIMULATED_DEMO_CURVE}}` (`:339-360`).

### 3.6 Read routes
**GET `/api/callouts?limit=`** (`route.ts:58-170`). Public; recent calls across all tokens.
- limit 1-50, default 24 (`:60-64`);
- with the demo switch on, returns `demoRecentCallouts` (`:72-78`);
- otherwise queries TOKEN rows only, with `CALLS_NOT_THESES` and fixtures excluded, uncached (`:85-110`);
- then one batched TokenLaunch read for cap, image, name and ticker (`:115-135`). Its read at `:117-129` has no `ROBINHOOD_NETWORK_FILTER`.
- Returns `{count, callouts:[{id, handle, name, avatarUrl, calledAt, calledAtMarketCapUsd or null, currentMarketCapUsd or null, multiple or null (live, unfloored), mint, subjectName, tokenImageUrl, tokenName, tokenTicker, status, quote, heartCount, hasPosition:null, positionUsd:null, pnlUsd:null, pnlPct:null}]}` (`:137-169`).

**GET `/api/callouts/by-mint?mint=&limit=`** (`by-mint/route.ts:46-165`). Public.
- The mint must match `MINT_RE /^[1-9A-HJ-NP-Za-km-z]{32,44}$/` or pass `isFixtureMint` (`:42`, `:54-59`; `src/lib/launchpad/fixtureMint.ts:15-22`), otherwise 400 `BAD_MINT`. **This rejects Robinhood 0x addresses and "chain:address" keys.**
- limit 1-100, default 24 (`:60-64`, `:44`).
- With demo on, returns `demoCalloutsForMint` for WIF and BONK only (`:70-80`).
- The query is `subjectKind:"TOKEN", subjectId:mint` with **no `CALLS_NOT_THESES`** (`:83-108`, `:85`). Nothing on the wire marks a row as a call or a thesis.
- TokenLaunch supplies the live cap and the art (`:112-131`).
- Returns `{mint, count, callouts:[same shape as GET /api/callouts]}` (`:133-164`).

**GET `/api/callouts/by-market?market=&limit=`** (`by-market/route.ts:35-98`). Public.
- The id must match `/^[a-z0-9-]{8,64}$/i` (`:41-46`).
- The query is `subjectKind:"MARKET", subjectId:market` (`:55-77`).
- Returns `{market, count, callouts:[{id, handle, name, avatarUrl, calledAt, side or null, priceCents or null, quote, heartCount, subjectName}]}` (`:79-97`).
- A call is not a bet, so there is no stake (`:17-18`). There is no demo branch (`:24-25`).

**GET `/api/callouts/cooldown`** (`cooldown/route.ts:10-35`). `requireUser`; reads the last call with `CALLS_NOT_THESES` and returns `{remainingMs}`, where 0 means ready.

**GET `/api/callouts/leaderboard?limit=`** (`leaderboard/route.ts:327-406`). Public.
- IP `rateLimit` of 120 per minute (`:92`, `:346-352`).
- With the switch off, an in-process cache with a 30 s TTL (`:163-164`, `:313-325`).
- `buildCalloutBoard` (`:166-311`):
  - groups Callout by user (`CALLS_NOT_THESES`, fixtures excluded) for the count and the max of `lastMultipleAwarded` (`:191-196`);
  - groups CalloutReward for the sum of `amount` (`:199-203`);
  - recomputes fixture-call points (`:227-232`);
  - ranks by bestMultiple, then points, then username (`:123-129`);
  - finds each user's best call with DISTINCT ON (`:278-292`);
  - badges come from `getBadgesForUsers`.
- With demo on: an uncached `buildCalloutBoard(true)` merged with `demoCalloutLeaders` (`:358-398`).
- Returns `{rows, total}` (`:369-372` when the table is empty, `:393-398` otherwise), or 500 `LEADERBOARD_UNAVAILABLE` (`:399-404`). Rows have the `CalloutLeaderRow` shape (`:96-116`). `limit` defaults to 25, max 100 (`:87-88`).

**Notifications.**
- `fanoutCallout` → `createNotificationsBatch`. It applies the block filter but no preference gate, because `PREF_COLUMN.CALLOUT = null` (`src/lib/notifications.ts:49-50`, `:194-271`, `:517-535`).
- `/api/notifications` selects `callout {id, subjectKind, subjectName}` with **no `subjectId`** (`src/app/api/notifications/route.ts:77-79`, `:140-146`).
- With the switch off, fixture ids are filtered out in that route (`:41-50`), in `unread-count/route.ts:16-27`, and on the page (`src/app/(app)/notifications/page.tsx:47-63`).
- Rendered as "just called X", linking to `/prediction-markets` for MARKET or `/launchpad` for TOKEN (`src/components/notifications/NotificationRow.tsx:228-239`).

**Task A reader (new with this map).** `src/app/api/perps/theses/route.ts:44-136` (working tree):
- `PERP_FEEDS`, the BTC/SOL Pyth feed map, with its doc comment (`:32-37`);
- markets matched by `pythFeedId` (`:52-73`; the match itself at `:56-59`) and limited to `VISIBLE` (`:39`), which leaves out CANCELLED as well as the SUGGESTED and REJECTED its comment names (`:38`);
- MARKET callouts on those markets (`:77-92`);
- merged into `PerpThesis` rows, typed at `src/features/perps/thesisBubbles.ts:10-25`. A call's price is kept only on AMM markets and dropped on pari-mutuel (escrow) ones (`theses/route.ts:112-115`, `:125`; §8.8).

### 3.7 Multiples, rewards and hearts
- **Diamond Points** are the CalloutReward ledger.
  - Summed directly into `computePointsForUser` (`src/lib/points.ts:502-526`, `:580`, `:613`) and the batch variant (`:767-777`, `:828-831`).
  - Fixture-subject calls are excluded via `cachedFixtureCalloutIds` (`:515-523`) and `excludeCalloutIds` (`src/lib/points-leaderboard.ts:63-67`).
  - There is no daily cap (`points.ts:101-106`). The subscriber 2x multiplier applies to the final total (`points.ts:582-622`).
- **Green diamonds** (`User.greenDiamonds`, spent in the Vault). Within callouts they come only from hearts (§3.5), and there is no ledger beyond the CalloutHeart rows. Other code credits the same balance:
  - bounty hearts (`src/app/api/bagwork/bounties/[id]/heart/route.ts:170,176`);
  - admin grants (`src/app/api/diamonds/rewards/grant/route.ts:127`);
  - auction outbid refunds and settlement (`src/app/api/auctions/[id]/bid/route.ts:147`; `src/lib/auctions/settle.ts:107,113`);
  - vault-scan refunds (`src/lib/diamonds/server/vaultLedger.ts:59`);
  - `creditGreenDiamonds` (`src/lib/diamonds/credit.ts:79-89`), for which grep finds no caller.
- **Climb toast.** `CalloutRewardToaster` (`src/components/launchpad/CalloutRewardToaster.tsx:29-63`), mounted at `src/app/(app)/layout.tsx:347`, listens on `callouts:<userId>`.

### 3.8 Client write paths
**Calls.** Every call goes through `postCallout`:

| # | Surface | Composer | Body sent |
|---|---|---|---|
| 1 | `src/components/prediction-markets/MarketEngagementRow.tsx:796-832` | `MarketQuoteComposer` in callout mode (`:1244-1256`, `calloutMode` at `:1249`) | TOKEN if the slug starts with `t-`, otherwise MARKET (a real market or an `sp-` room) (`:803`); `subjectName` = `market.question`; no side or price (`:808-813`) |
| 2 | `src/components/launchpad/CreateCalloutComposer.tsx:124-157` | Its own sheet; quote up to 280 (`:374-381`) | The picked kind, id and name; no side or price (`:132-137`) |
| 3 | `src/components/feed/CreatorTokenTimelineList.tsx:677-705` | `MarketQuoteComposer` (`:1065`) | TOKEN |
| 4 | `src/components/launchpad/tradeViewV2/TradeViewV2.tsx:692-712` (header Call button at `:891-898`) | `MarketQuoteComposer` (`:936-948`) | TOKEN; `subjectName` = `TOKEN.name` |
| 5 | `src/components/dock/DockMarketSemiRedesign.tsx:655-698` | `SemiCalloutDrawer` (`:1483-1490`) | **MARKET with `side` and `priceCents`** (`:675-684`). Skipped, with a "demo — nothing written" toast, for local-only markets: a `demo-market-` id or any `t-` or `sp-` slug (`isLocalOnlyMarket`, `:249-252`; flag at `:499`; branch at `:667-672`). No cooldown pre-check |
| 6 | `src/components/dock/DockSemiExpanded.tsx:1479-1498` | `MarketQuoteComposer` (`:1646-1660`) | TOKEN |
| 7 | `src/components/dock/DockSemiExpanded.tsx:6555-6585` (the band's call) | `SemiCalloutDrawer` (`:7403-7410`; defined at `src/components/dock/semiShared.tsx:541-621`, 280 cap at `:601`) | TOKEN |

- **Quote first, then post.** The rule is: open the composer before the POST, and start the cooldown timer at the POST. It is stated at `MarketEngagementRow.tsx:791-794` and `MarketQuoteComposer.tsx:13-17`. The async submit closes the composer only on success (`MarketQuoteComposer.tsx:193-214`).
- **Holder thesis.** `TradeViewV2.tsx:2304-2339` (HoldersPanel `postThesis`) POSTs the thesis route, then calls `reload()`.
- **Hearts:**
  - `TradeViewV2.tsx:2340-2354`: holder thesis, optimistic, rolled back on refusal.
  - `CalloutHeartButton` (`src/components/liveroom/content/ContentSlot.tsx:4062`); its tap handler is `:4083-4118`. It skips the POST for `demo-callout-` ids (`:4795`). Before that check, a tap that wins a local 60-minute claim calls `rewards.rewardFromHeart` (`:4092-4109`), which raises the client-side `bonus` that the footer adds to its Diamond Points (PTS) counter (`src/components/rewards/DiamondRewards.tsx:18-20`, `:431`, `:446`; `src/components/nav/AccountSwitcherFooter.tsx:249`). The server credits `User.greenDiamonds` instead (`src/app/api/callouts/[id]/heart/route.ts:169-177`), so even a heart that saves shows its reward in a different currency.
  - The chart-bubble `CalloutPopover` heart and repost are local only (§2.5).

### 3.9 Client read paths
**by-mint, through `useTv2Callouts`** (`src/components/launchpad/tradeViewV2/useTv2Tables.ts:547-584`). Shared fetch at `:73-106` and `:108-149`; row type at `:425-472`. Its `reload` (`:582-583`) is what the holder-thesis post calls (`TradeViewV2.tsx:2333`). Consumers:
- The TradeViewV2 chart (`TradeViewV2.tsx:1771-1772` → `useTv2Series.ts:197-241`), which drops calls outside the window.
- The HoldersPanel thesis map: for each handle, the newest row that has a note (`TradeViewV2.tsx:2253-2277`).
- The Recent callouts card (`CalloutsCard`, `TradeViewV2.tsx:4763-4887`; popover mapping `calloutToSelected` at `:4576-4604`).
- `CalloutsList` (`src/components/launchpad/CalloutsList.tsx:120-154`). With the demo switch on, it shows `generateMockCallouts` for every token and skips the real read (`:122-138`). With it off, it computes each row's multiple itself, as the host's `launch.marketCapUsd` over the call's cap (`:146-151`), and ignores the API's live `multiple`.
- `useTimelineCallout`, which joins on mint and author handle and picks the call nearest in time (`src/components/feed/CalloutTimelineHeader.tsx:114-149`). It feeds `src/components/post/PostCard.tsx:335-346` and `:759-762`.
- The token profile's Thesis tab: the dev's rows that have a note (`src/components/communities/TokenProfileTabs.tsx:307-328`).

**GET `/api/callouts` or by-mint, through `useTv2CalloutsFeed`** (`useTv2Tables.ts:537-545`):
- Feeds `TokenCalloutsPanel` (`ContentSlot.tsx:4310`, `:4357`), mounted at `ContentSlot.tsx:5146` and in `src/components/liveroom/decks/DecksDrawer.tsx:1721`.
- The panel's ThesisPeek "Call" button opens `CreateCalloutComposer` (`:4675-4693`, `:4809-4813`).

**by-market** feeds `DockMarketCalloutsTab` (`DockMarketSemiRedesign.tsx:1917-2048`). "Return since the call" is computed on the client only, from the current outcome price (`:2025-2045`).

**cooldown** feeds `useCalloutCooldownRemaining` in:
- MarketQuoteComposer (`:114`), MarketEngagementRow (`:459`), TradeViewV2 (`:681`);
- CreatorTokenTimelineList (`:672`), DockSemiExpanded (`:1440`, `:6552`), CreateCalloutComposer (`:67`).

**leaderboard** has two readers:
- `CalloutLeaderboardBoard` (`src/components/callouts/CalloutLeaderboardModal.tsx:81-185`, its fetch at `:95-136`; the row type is mirrored at `:56-68`). It mounts only in that file's modal and dock shells (`:205`, `:224`), which the left-nav tile opens through `useCalloutLeaderboardLauncher` (`:246-262`; `LeftSidebar.tsx:468`, `:1054-1066` at HEAD).
- `src/components/dock/modules/LeaderboardsModule.tsx` fetches the route itself (`:155`) and maps the rows its own way (`:160-173`).

**Profile "Call Outs" tab** (a server-side read):
- Reads every Callout row for the user, calls and theses alike, takes 30, and excludes fixtures when the switch is off (`src/app/(app)/profile/[username]/page.tsx:398-411`; the missing filter is at `:403-406`).
- Renders `src/components/profile/ProfileCalloutsList.tsx:35-105`.
- Links go to `/trade-view-v2/<mint>` or `/prediction-markets?market=<id>` (`page.tsx:849-852`).

### 3.10 Demo mode
**Two layers:**
- `DEMO_MODE`, the build flag (`src/lib/demoMode.ts:26`).
- `getDemoMode()`, the viewer switch: any **signed-in** viewer with cookie `sigma_demo=1` on a DEMO_MODE build (`src/lib/demoModeServer.ts:8-13`, `:20-36`).

**Behaviour by surface:**
- **POST:** fixture subjects need the switch; the DEMO_MODE build fills in the baseline; fixture calls still write the 100-point base row but skip fan-out (`route.ts:207-231`, `:353`).
- **Reads:** as described in §3.6 and §3.9.
- **Cron:** simulates fixture multiples without paying.
- **Chart fixtures:** `generateChartCallouts` returns `[]` unless demo is on (`chartCallouts.ts:103`). `TokenTradingView.tsx:293-296` computes them but never draws them (§2.1); the TradeViewV2 demo series also uses them (`TradeViewV2.tsx:1398`; cached by `tv2DemoSeries`, `:1414-1429`). The dock's `DockTokenChartCard` falls back to that series, under the viewer's switch, when the indexer has none (`DockSemiExpanded.tsx:2569-2578`). Its series then carry fixture callouts, hidden only by `showBubbles:false` (`:2597`).
- **Demo data sources:** `src/lib/mock-content.ts:956-1400` (`demoCalloutsForMint`, `demoRecentCallouts`, `demoCalloutLeaders`) and `src/lib/profile-demo.ts:574-579`.

### 3.11 Gates
- `scripts/verify-thesis-pass.ts:149-164`: §D, the holder thesis (RESOLVED, no rewards or cooldown, the heart route, `thesisByHandle`).
- `scripts/verify-demo-gate.ts:118-125`: direct DEMO_MODE reads are allowed in `callouts/route.ts` (`:118-121`) and the cron (`:122-125`). `:671-678`: the simulated curve is for fixtures only.
- `scripts/verify-token-profile.ts:88`: the Thesis tab shows the dev's callouts that have a note.
- `scripts/verify-nav-pass.ts:104-109` at HEAD (`:115-120` in the working tree, where the file is modified): the Callout leaderboard tile comes first of the four tiles on the Σ line.
- No unit or e2e tests mention callouts.

---

## 4. Binary thesis markets

### 4.1 "Thesis" means six things

| # | Meaning | Storage | Evidence |
|---|---|---|---|
| T1 | UI name for **all** prediction markets (a copy-only rename on 2026-10-06; routes and models still say "prediction") | PredictionMarket | `src/components/feed/ThesisMarketsPanel.tsx:12-16`; `src/app/(app)/prediction-markets/page.tsx:21,31-34`; LivePredictionCard aria-labels say "Thesis market" (`LivePredictionCard.tsx:499,765`); `/open` error text (`open/route.ts:318`) |
| T2 | **Token thesis market** (beta item 26, 2026-10-23) | PredictionMarket with `tokenMint` set | `prisma/schema.prisma:2391-2396`; `src/app/api/launchpad/[mint]/thesis-markets/route.ts` |
| T3 | **Holder thesis** (beta item 27) | Callout row: TOKEN, `quote`, stored RESOLVED | `src/app/api/launchpad/[mint]/thesis/route.ts:11-18,111-127` |
| T4 | **Market thesis** = `PredictionMarket.description`, shown by the green ThesisPeek magnifier | `description` column | `src/components/cuecards/adapters.ts:192-199`; `PredictionMarketCueCard.tsx:30-40,414`; `/open route.ts:214-217` |
| T5 | **Callout quote** ("the caller's quote/thesis") | `Callout.quote` | `prisma/schema.prisma:3582-3584`; written at `src/app/api/callouts/route.ts:317` |
| T6 | **Perps theses** (Task A, new with this map) | Derived: escrow price markets on the BTC/SOL feeds, plus MARKET callouts on them | `src/app/api/perps/theses/route.ts`, `src/features/perps/thesisBubbles.ts`, `ThesisBubblesLayer.tsx` |

There is no Thesis model. Searching the schema for "thesis" only hits the `tokenMint` comment (`:2391-2395`) and the Callout quote comment (`:3582`).

### 4.2 Models (`prisma/schema.prisma`)
**`PredictionMarket`** (`:2301-2517`):
- **Identity:**
  - `slug @unique` (`:2308`);
  - `conditionId` (`:2314`, comment at `:2310-2313`), never written, with zero references in `src/`;
  - `marketNumber`, an autoincrement shown as the #XXXX chip (`:2362`).
- **Content:**
  - `question`, `description` (T4), `imageUrl`;
  - `category` (PredictionCategory, `:2176`);
  - `marketType`: BINARY, MULTI_OUTCOME, CRYPTO_MICRO or SPORTS (`:2193`);
  - `status`, default SUGGESTED (`:2332`).
- **Clock:** `closesAt` and `resolvesAt` are required; `resolvedAt` is optional.
- **Cached aggregates:** `volumeUsdc`, `betCount`, and counters for hearts, replies, reposts, bookmarks and shares.
- **Diamond rewards:** `diamondRewardBase` and `diamondRewardPerDollar` (`:2369`). Never paid or advertised (`getOpenMarkets.ts:364-370`).
- **Other relations:** `winningOutcomeId` (`:2383`). `streamId` (`:2389`) is never written by any create route.
- **Token link:** `tokenMint` (`:2396`; comment at `:2391-2395`).
  - Added by `prisma/sql/2026-10-23-thesis-market-token.sql`, whose header says "NOT YET APPLIED" (`:6`).
  - Index `@@index([tokenMint, status])` (`:2516`).
- **People:** `createdById` (Restrict), `resolverId`, `rejectedReason`.
- **Parimutuel (V3) columns:**
  - `engine`, PredictionEngine {AMM, PARIMUTUEL}, default AMM (`:2407`; enum at `:2203-2206`);
  - `currency`, SOL or USDC (`:2210-2213`);
  - `resolutionKind`: PRICE_PYTH, LIVE_SOCIAL, HOST or COMMUNITY (`:2216-2221`). The engine/currency/resolutionKind block is at `:2407-2409`;
  - Pyth spec: `pythFeedId`, `comparator` GTE/LTE, `thresholdUsd`, `durationSeconds` (`:2411-2416`);
  - pools: `poolYesRaw`/`poolNoRaw`, BigInt base units (`:2418-2420`);
  - settlement: `winningSide`, `voided`, `totalPotRaw`, `feePlatformRaw`, `feeCreatorRaw`, `platformFeeBps` 400, `creatorFeeBps` 100 (`:2422-2429`);
  - escrow: `escrowAddress @unique` (the market PDA), `escrowBump`, `resolveTxHash @unique` (`:2431-2434`);
  - the `PredictionSide` and `PredictionComparator` enums (`:2290-2299`).
- **Oracle and dispute** (`:2436-2490`):
  - `oracleSource`, MarketOracleSource: AUTOMATED, DISPUTE_ONLY or BONDED_CREATOR (`:2237`);
  - `resolutionState`: UNRESOLVED, PROPOSED, DISPUTED, ARBITRATION or FINAL (`:2260`);
  - both columns at `:2446-2447`;
  - `proposed*` columns, plus legacy `challengeEndsAt`, `proposerAddress`, `disputerAddress`;
  - `disputeWindowSec`/`disputeWindowEndsAt`, `disputeBondBps` 1000 (`:2481`), `creatorBondRaw`, `arbitrated*`.

**Child tables:**
- **`PredictionOutcome`** (`:2576`): `label` (Yes/No for binary markets), `order`, `currentPrice` (0..1, moved by the AMM; admin PATCH can also set it, and `volumeUsdc`, while the market has no bets: `src/app/api/admin/prediction-markets/[id]/route.ts:150-162,218-256`), `volumeUsdc`, and optional sports fields.
- **`PredictionPriceSnapshot`** (`:2620`): one row per outcome per paper bet; feeds the charts.
- **`PredictionBet`** (`:2685`):
  - AMM columns: `stakeUsdc`, `priceAtBet`, `shares`;
  - parimutuel columns: `side`, `currency`, `stakeRaw`, `depositTxHash @unique`, `betPda` (not unique; shared across repeat bets), `payoutRaw`, `claimTxHash @unique` (`:2703-2713`);
  - `status`, PredictionBetStatus: OPEN, WON, LOST or REFUNDED (`:2634`); plus `payoutUsdc`;
  - the schema comment says parimutuel bets put a USD-equivalent in `stakeUsdc` (`:2696-2698`); the escrow bets mirror writes whole tokens there (`stakeRaw` / 1e9 for SOL, / 1e6 for USDC; `src/app/api/predictions/escrow/bets/route.ts:37-39,224,279`), which match dollars only for USDC markets (inferred).
- **`MarketDispute`** (`:2533`): a bonded challenge. Its comment says it "RECORDS THE BOND, IT DOES NOT CUSTODY IT" (`:2519-2531`).
- **`MarketEngagement` / `MarketEngagementKind`** (`:2665`, `:2650`): six kinds, which feed diamonds (`src/lib/points.ts:30-37,126`).
- **Bridge to callouts:** `Callout` (`:3570-3624`) with `subjectKind` MARKET (`:3578`; enum at `:3560-3563`).

### 4.3 What makes a thesis market
- **The test is `tokenMint != null`.**
  - The token reader also requires `engine:"AMM"`, `escrowAddress:null` and `closesAt > now` (`src/lib/predictions/getOpenMarkets.ts:84-93`).
  - Card chrome comes from the `thesis` payload field (`LivePredictionCard.tsx:182-192`, `marketKicker`; `adapters.ts:183-185`).
- **Every resolution path refuses `tokenMint` rows:**
  - the prediction cron (`src/app/api/predictions/cron/resolve/route.ts:63-64,157`);
  - `runAutomatedResolver`, which returns `THESIS_MARKET` (`oracle/service.ts:378`; `tokenMint` is in `RESOLUTION_SELECT`, `:24-27`);
  - propose (`resolution/propose/route.ts:95-99`), challenge (`challenge/route.ts:75-78`) and arbitrate (`arbitrate/route.ts:67-70`), which return 400 `THESIS_MARKET`.
- **The resolution GET does not refuse.** It answers as usual and adds `thesis: market.tokenMint !== null` (`src/app/api/prediction-markets/[slug]/resolution/route.ts:99-102`); the panel reads that flag to say nobody settles (`MarketResolutionPanel.tsx:287-309`).
- **Site-wide markets have `tokenMint == null`.** Every site-wide reader excludes token markets: `/open` (`open/route.ts:97`), `getOpenPredictionMarkets` (`getOpenMarkets.ts:59`), and the For You fill (`scoring.ts:578`).
- **The engine does not decide "thesis".** Token thesis markets are always AMM paper. Escrow markets never set `tokenMint` (`escrow/markets/route.ts:258-300`).
- **Which tokens qualify.** A thesis market may name a Sigma launch or an indexed pair: `knownToken` accepts a `TokenLaunch` row or a `MarketToken` found by `resolveExternalToken` (`src/app/api/launchpad/[mint]/thesis-markets/route.ts:71-79,123-125`; `src/lib/communities/externalCommunity.ts:49-67`). A holder thesis (T3) needs a `TokenLaunch`: its GET (signed in) and POST answer 404 `LAUNCH_NOT_FOUND` otherwise (`src/app/api/launchpad/[mint]/thesis/route.ts:58-62,96-100`). Thesis cards for an indexed pair link to `/launchpad?tab=dex&v2=<mint>` (`src/lib/thesisMarkets/list.ts:59-61`).

### 4.4 Engines

| | AMM (paper) | PARIMUTUEL (escrow) |
|---|---|---|
| Money | Play money; nothing is debited or paid out (`bet/route.ts:3-10`; `marketMode.ts:5-13`) | Real SOL or USDC held in program PDAs |
| How code tells | `isPaperMarket` = `escrowAddress == null` (`src/lib/predictions/marketMode.ts:26-30`) | `engine === "PARIMUTUEL"` routes the card to ParimutuelBetSheet (`LivePredictionCard.tsx:285-291,372-381`) |
| Pricing | `price_i = (vol_i+500)/Σ(vol+500)`, clamped to 0.01-0.99; `shares = stake/priceAtBet` (`paperBet.ts:14-18,107-125`). Bets move `currentPrice` (`src/lib/prediction-markets/paperBet.ts:126-130`) | Shared pot. Winners split it minus 5% (4% platform, 1% creator); odds from `computeOdds` (`src/lib/parimutuel.ts:15-22,69`) |
| Limits | $1-$10,000 per bet; 30 paper bets per user per hour (`paperBet.ts:14-15,23,28-36`) | `Config.min_bet_lamports` / `min_bet_usdc` on chain (`lib.rs:229-233`) |
| Settles | `settlePaperBets` on FINAL (`oracle/service.ts:140-195`) | On-chain `claim`, mirrored to the DB |
| Guard | Paper `/bet` refuses escrow and PARIMUTUEL markets with `NOT_A_PAPER_MARKET` (`paperBet.ts:98-99`) | none |

### 4.5 Statuses
- **`PredictionStatus`** (`:2160-2174`): SUGGESTED, REJECTED, OPEN, CLOSED, PROPOSED, DISPUTED, RESOLVED, CANCELLED. The default is SUGGESTED (`:2332`).
- **PROPOSED and DISPUTED** exist in production only through earlier drift (`:2165-2171`). No code writes them; the dispute layer uses `resolutionState` instead.
- **CLOSED** is written only by admin create and admin PATCH (`admin/prediction-markets/route.ts:49-51`; `[id]/route.ts:61-63`); grep finds no other writer. Nothing closes a market automatically.
- **ARBITRATION** (a `resolutionState`) is never written. Arbitration goes straight from DISPUTED to FINAL (`arbitrate/route.ts:122-136`).
- **Admin create and PATCH** share one status enum: SUGGESTED, OPEN, CLOSED, RESOLVED or REJECTED, with OPEN the create default (admin `route.ts:49-51`; `[id]/route.ts:61-63`). So create can write RESOLVED or CLOSED, never PROPOSED, DISPUTED or CANCELLED. PATCH refuses, with 409 `STATUS_LOCKED`, any change into RESOLVED or out of PROPOSED, DISPUTED, RESOLVED or CANCELLED (`[id]/route.ts:117-130`).

### 4.6 Lifecycles
**4.6a Token thesis market (T2): paper, never resolved**
1. **Create.** The `ThesisMarketsCard` composer (`src/components/launchpad/tradeViewV2/TradeViewV2.tsx:4613-4758`, mounted at `:5055`) POSTs `/api/launchpad/[mint]/thesis-markets` (`route.ts:99-196`). The full steps are in §6.6.
   - The market opens `OPEN` with no moderation: `engine:"AMM"`, `category:"CRYPTO"`, `description:null`, `tokenMint`, and Yes/No at 0.5. The poster's opening paper bet goes into the same SERIALIZABLE transaction (`:144-178`).
   - The UI never sends `closesInHours` (`TradeViewV2.tsx:4636`), so every market closes at the 72 h default.
   - `resolvesAt = closesAt + 24h` (`:141-142`) is never used.
   - Unlike the bet route, create sends no realtime broadcast (inferred).
2. **List.** `getThesisMarketCards({mint?})` (`getOpenMarkets.ts:76-99`) sorts by biggest volume first, then newest. Default 20, max 50 (`:132-133`). Token names come from `resolveThesisTokens` (`src/lib/thesisMarkets/list.ts:24-55`).
3. **Bet.**
   - On the launchpad Thesis tab, the cue card's YES/NO opens the dock semi ticket (`PredictionMarketsPageLayout.tsx:642-654,699-711`), which POSTs `/api/prediction-markets/bet` (`DockMarketSemiRedesign.tsx:962-969`).
   - In the trading modal's presale drawer, a card's YES/NO opens `DrawerBetView`, whose `PredictionBuyForm` POSTs `/api/prediction-markets/bet` (`LaunchModalPresaleDrawer.tsx:248-253,264-266,535`; `PredictionBuyForm.tsx:134`).
   - On the token page and in the live-room deck, `ThesisMarketList` passes no `onBet` (`src/components/thesis/ThesisMarketsBoard.tsx:44-54`). The card falls back to pushing `vm.thesisHref` (`PredictionMarketCueCard.tsx:127-136`), which is the token's own view (`list.ts:59-61`). Inferred: tapping Bet on the token page navigates to the page you are already on.
4. **Close.** Nothing flips the status. Every list read through `getThesisMarketCards` drops the market at `closesAt` (`getOpenMarkets.ts:89-92`), and new bets are refused with `MARKET_PAST_CLOSE` (`paperBet.ts:101-102`). The For You discovery query has no `closesAt` filter (`src/lib/feed/scoring.ts:568-573`: OPEN, AMM, no escrow, `tokenMint` set, newest 3), so a past-close thesis market can keep a discovery slot although it takes no bets (inferred).
5. **Resolve.** Never, by design (founder decision 2026-10-24; `prediction-markets/page.tsx:31-34`).
   - The prediction cron skips these markets: "Thesis markets are never settled (founder 2026-10-24)" (`:63-64`).
   - `runAutomatedResolver` returns `THESIS_MARKET` (`service.ts:378`).
   - Propose, challenge and arbitrate return 400 `THESIS_MARKET` (`src/app/api/prediction-markets/[slug]/resolution/propose/route.ts:95-99`; `challenge/route.ts:75-78`; `arbitrate/route.ts:67-70`).
   - The resolution panel says nobody settles (`MarketResolutionPanel.tsx:287-309`).
6. **Payout.** None. Bets stay OPEN forever (inferred: `settlePaperBets` runs only on FINAL, `service.ts:160`).

**4.6b Site-wide paper market (T1)**
1. **Create.**
   - Admin: POST `/api/admin/prediction-markets` (`route.ts:114-210`). Default OPEN; the status enum includes RESOLVED (`:49-51`); 2-20 outcomes; any marketType. Driven by `PredictionMarketManager` (`src/app/(app)/admin/page.tsx:492`).
   - User: POST `/api/prediction-markets/suggest` creates a SUGGESTED market (`route.ts:52-56,149-168`), but nothing in the UI calls it.
   - Moderation: approve moves only SUGGESTED to OPEN (`approve/route.ts:27-30`). Reject applies only to SUGGESTED markets with no bets and no escrow (`reject/route.ts:36-44`). See §6.8.
2. **Open.** `/open` returns OPEN markets with `tokenMint:null` that are still open (`open/route.ts:97`; `stillOpen` at `getOpenMarkets.ts:104-106`), 50 per page.
3. **Bet.** Paper `/bet` (`bet/route.ts:51-232`), broadcast on `prediction-market:<slug>` (`:183-212`).
4. **Close.** Not automatic. The market drops out of `/open` at `closesAt`.
5. **Resolve.** §4.7 (the DISPUTE_ONLY path).
6. **Payout.** `settlePaperBets`: WON pays `payoutUsdc = shares`, LOST pays 0, and a void pays REFUNDED = stake. No balance is credited anywhere (`service.ts:117-195`).

**4.6c Escrow parimutuel market (real money).** The contract and flows are in §5.
1. **Create.** The wallet signs `create_market` first, then a best-effort DB mirror runs. The composer is reachable only in dev previews (§5.11).
2. **Bet.** ParimutuelBetSheet → `useEscrow.placeBet` → `mirrorEscrowBet` → `/api/predictions/escrow/bets` (§5.12).
3. **Close.** On chain at `resolves_at − 5s`. The DB row stays listed past close (`stillOpen`).
4. **Resolve.** Permissionless on chain for PRICE_PYTH. But the app has no Pyth crank, and nothing calls the resolve mirror (§5.12).
5. **Payout.** On-chain `claim` or `claim_refund` through `ParimutuelClaimButton` (`ParimutuelActions.tsx:113-127`), then the claim mirror. In practice this is blocked (§5.12).

### 4.7 Resolution: the oracle/dispute layer and Pyth
**Path for site-wide paper markets:**
1. `oracleSourceFor` returns DISPUTE_ONLY when there is no Pyth spec and no escrow (`policy.ts:62-81`).
2. **Only an admin may propose** (`policy.ts:348-357`), after `resolvesAt` (`service.ts:236-242`), on an OPEN or CLOSED market (`:252-258`).
3. The dispute window defaults to 4 h, clamped to 15 min-8 h (`policy.ts:30-36`).
4. Any non-proposer can challenge. The bond is max(10% of the pot, $1). It is recorded, never collected (`challenge/route.ts:121-170`, `:151-161`; `service.ts:90-93,456-458`). A challenge moves the market to DISPUTED.
5. An admin arbitrates UPHELD or REJECTED, which moves it to FINAL (`arbitrate/route.ts:50-52,108-148`). If no one challenges, cron pass 2 runs `finalizeIfClean` (prediction cron `:152-188`; `service.ts:328-365`).

**AUTOMATED path.** It needs `pythFeedId`, `comparator` and `thresholdUsd`. No paper create path writes them; the only writer is the escrow create mirror: `pythFeedId` at `escrow/markets/route.ts:283-286` (PRICE_PYTH markets only), `comparator` and `thresholdUsd` at `:287-288`. Inferred: cron pass 1 (`:60-81`) finds nothing.

**`src/lib/predictions/oracle/policy.ts`** (pure functions):
- `oracleSourceFor` (`:62-81`);
- `disputeWindowSecFor` (`:97-107`);
- `bondRawFor` (`:117-121`);
- `disputeSettlement` (`:137-150`): UPHELD pays back the bond plus a reward capped by the proposer's bond;
- `settlementGate` (`:177-253`): FINAL only. The claim mirror's use of this gate is "belt-and-braces"; the real freeze is withholding `resolve` (`:168-176`). `NOT_PROPOSED` is returned at `:198-204`;
- `canPropose` (`:268-358`);
- admin stall-void: allowed 24 h after `resolvesAt`, never for on-chain markets (`:43`, `:314-321`; the on-chain exclusion is at `:299-313`).

**`service.ts`:**
- `RESOLUTION_SELECT` (`:21-59`);
- `potRawFor` (`:73-81`): escrow pools, or paper `volumeUsdc×1e6`;
- `gateFor` (`:105-115`); `settlePaperBets` (`:140-195`);
- `proposeOutcome` (`:220-317`): state-guarded; goes straight to FINAL when the source is AUTOMATED and EXACT;
- `finalizeIfClean` (`:328-365`); `runAutomatedResolver` (`:374-410`);
- `canUserPropose` (`:413-453`): an empty pot needs no bond.

**`resolvers.ts`** (Pyth in the app layer):
- EXACT source: Pyth Hermes, active only when `PYTH_HERMES_URL` is set (`:119-150`).
- APPROXIMATE source: the SOL/USD oracle within 10 minutes (`:63`, `:199-233`), keyed by feed id.
- BTC has no fallback (`:89-95`).
- `resolvePriceMarket` (`:243-311`).

**`usd.ts`:** converts the bond and pot to USD; fails closed (`:27-53`).

**Prediction cron:**
- Runs every 5 minutes (`vercel.json:59-62`), with a 45 s budget (`route.ts:44-53`).
- Skips escrow markets (`escrowAddress:null`, `:73`, `:162`) and thesis markets (`tokenMint:null`, `:64`, `:157`) in both passes (`:60-81`, `:153-167`).
- Its comment says "minute-granular" (`:105-107`).

**On-chain Pyth resolution:** see §5.4 and §5.6.

**Specs:** `docs/PREDICTION_DISPUTE_WINDOW.md`, `PREDICTIONS_V3_SPEC.md`, `ESCROW_PROGRAM_SPEC.md`.

### 4.8 API inventory

| Route | Auth | Purpose |
|---|---|---|
| GET `/api/thesis-markets` (`src/app/api/thesis-markets/route.ts:13-19`) | public | Open token thesis markets not past close, biggest volume first: 20 by default, at most 50 with `?limit=` (`:14-17`; `getThesisMarketCards`, `getOpenMarkets.ts:81,84-93,132-133`). The route header still says "every OPEN thesis market" (`:1`) |
| GET / POST `/api/launchpad/[mint]/thesis-markets` (`:81-89`, `:99-196`) | GET public; POST `requireUser` | Per-token list; create plus seed bet |
| GET / POST `/api/launchpad/[mint]/thesis` (`:43-69`, `:71-131`) | GET public: signed out gets 200 `{signedIn:false, holder:false, hasWallet:false}` (`:47-52`); POST `requireUser`, else 401 (`:75-80`). A signed-in GET and the POST run the live holder check (`:33-41`, `:63`, `:102`); both answer 400 `INVALID_MINT` and 404 `LAUNCH_NOT_FOUND` (`:55-62`; `:86-88`, `:96-100`) | Holder thesis Callout (T3): GET says whether the viewer may post; POST writes one |
| GET `/api/prediction-markets/open` (`:89-324`) | public | Site-wide OPEN markets plus previews (escrow excluded from previews, `:123-125`), plus demo fill (`:296-301`); 503 on DB error (`:315-321`). Escrow markets appear here (`:93-97,282-290`) |
| POST `/api/prediction-markets/bet` | `requireUser` | Paper bet; response says `mode:"PAPER"` |
| POST `/api/prediction-markets/suggest` | `requireUser`, 20 per 10 min | SUGGESTED market (no UI caller) |
| GET `[slug]/resolution`; POST `/propose`, `/challenge`, `/arbitrate` | public / user / user / admin | Dispute layer (§4.7) |
| POST `[slug]/engagement`; GET `[slug]/activity`, `chart`, `traders`; GET `/traders/top` | user / public | Social counters, bet stream, snapshots, leaderboards |
| GET / POST `/api/predictions/cron/resolve` | `isCronAuthorized` | Automated resolve and finalize |
| POST `/api/predictions/escrow/{markets,bets,resolve,claim}` | `requireUser` plus wallet checks | DB mirrors of on-chain actions (§5.9) |
| POST `/api/sim/prediction-bet` (`:73`, `:93-98`) | admin | Simulated bets on paper, non-thesis markets; carries its own copy of the AMM math (`:25-28`) |
| `/api/admin/prediction-markets` (plus `[id]` PATCH/DELETE, approve, reject) | `requireAdmin` | CRUD; settlement statuses locked (`[id]:110-148`); DELETE refused when bets or escrow exist (`:277-320`) |
| POST `/api/upload/prediction-market` | user | S3 cover image |
| POST `/api/callouts` (MARKET), GET `/api/callouts/by-market` | user / public | Market calls (side plus cents, no stake) |
| GET `/api/max-ai/predictions` | public | Unrelated: an external Polymarket/Kalshi board for Max AI; never reads `PredictionMarket` |

### 4.9 Surfaces

| Surface | Data source | Which markets | Bet path |
|---|---|---|---|
| `/launchpad?tab=thesis` (`launchpad/page.tsx:64-111` → `LaunchpadPageLayout.tsx:1991-2040` → `PredictionMarketsPageLayout` in thesis + wide mode) | `getThesisMarketCards` (`page.tsx:99`) plus a `?market=` deep-link card (`:100-111`) | T2 only, plus the deep-linked market | Cue card → dock semi `/bet` (§4.6a). No right rail when wide (`PredictionMarketsPageLayout.tsx:472-499`) |
| Token page Thesis markets card (`TradeViewV2.tsx:4613`) | `useThesisMarkets(mint)` (`src/components/thesis/useThesisMarkets.ts:8-38`) | T2 for this token | `ThesisMarketList` → `thesisHref` (inferred dead end) |
| Trading-modal presale drawer (`LaunchModalPresaleDrawer.tsx:96-115`; mounted with the launch's mint at `LaunchDetailModal.tsx:1803-1805`) | Per-token thesis endpoint (`thesisMarketsEndpoint`, `useThesisMarkets.ts:8-10`) | T2 | Opens on the Thesis tab (`LaunchModalPresaleDrawer.tsx:65`). A card's YES/NO → `onBetIntent` → `DrawerBetView` with `PredictionBuyForm` (`:248-253,264-266,535`), which POSTs `/api/prediction-markets/bet` (`PredictionBuyForm.tsx:134`) |
| Live room Decks "Thesis Markets" tab (`DecksDrawer.tsx:153,4278-4299`) | `/api/thesis-markets` plus demo deck fixtures (`:348-353`) | T2 | Navigates to the token view |
| Live room Predictions tab (`LivePredictionCard.tsx:2574-2600`; `MobileLiveLayout.tsx:4131`) and pinned overlay (client state, `AudioSpaceLayout.tsx:634`; `PinnedPredictionOverlay.tsx`) | `/open` | T1 | LivePredictionCard modal or sheet |
| Feed "Thesis" tab (`FeedTabs.tsx:827-830` → `ThesisMarketsPanel.tsx:38`) | `/open` | **T1 only** | Navigates to `/prediction-markets?market=`, which goes on to the launchpad (`:130-132`) |
| For You discovery (`src/lib/feed/scoring.ts:558-640`; thesis slots at `:568-573`) | 3 newest T2 first, topped up with T1 by volume (`:576-582`); neither query filters on `closesAt` | both | Card |
| Dock Predictions module (`dock/modules/PredictionsModule.tsx:31`) | `/open` | T1 | Dock semi |
| Dock creator-audit drawer (σ): token semi (`DockTokenSemiRedesign`, `DockSemiExpanded.tsx:5670`; drawer `:7470-7482`, toggled from the σ slot `:7758` → `:6659-6667`) and market semi (`DockMarketSemiRedesign.tsx:1506-1519`) | `/open` (one 50-row page, `open/route.ts:45`) filtered to the creator's handle (`DockSemiExpanded.tsx:3631-3638`), listed as "Open predictions" (`:4467-4481`) | T1 by that creator, escrow included | Market detail with `InlineTrade` (`:3984-4012`): `ParimutuelBetSheet` for PARIMUTUEL markets, else the paper `PredictionBuyForm`, plus `MarketResolutionPanel` (`PredictionPageRightRail.tsx`: sheet branch `:708-774`, paper form `:778-817`, panel `:724`, `:829`). Production reach inferred from code, not run |
| `/prediction-markets` (`src/app/(app)/prediction-markets/page.tsx:40-47`; `HashMarketRedirect.tsx`, `:22-26`) | Redirects to `/launchpad?tab=thesis&market=` | n/a | n/a |
| `ThesisMarketsBoard` (`ThesisMarketsBoard.tsx:62-94`) | n/a | n/a | **Not mounted anywhere** (dead code). A gate still reads it: `scripts/verify-thesis-pass.ts:112` pins its `<PredictionMarketsPageLayout markets={markets} thesis wide />` and `:114` its `useThesisMarkets(null)` |
| `MarketViewV2` (`PredictionMarketsPageLayout.tsx:552-559`) and `ExpandedMarketModal` (`:793-802`) | The layout's `markets`; the dev preview feeds it `getOpenPredictionMarkets` (`src/app/token-pages-preview/terminal-markets/page.tsx:21,26`) | T1, dev preview only | Both host `InlineTrade` (`MarketViewV2.tsx:224`; `ExpandedMarketModal.tsx:390`). Neither opens in the wide embed: the V2 page opens from the deep-link effect or a card click only when not wide (`PredictionMarketsPageLayout.tsx:242`, `:650-654`), or from the dock semi's `onExpand` (`:397`), which `DockMarketSemiRedesign` accepts but never renders (`DockMarketSemiRedesign.tsx:472,477-480,1072`); the modal opens only from the rail's Expand (`PredictionMarketsPageLayout.tsx:492`), and the rail registers only when not wide (`:477`). The only non-wide mount is that preview, which 404s outside `next dev` (`terminal-markets/page.tsx:20`) |
| `MarketResolutionPanel`, inside the exported `InlineTrade` (`PredictionPageRightRail.tsx:668-869`; parimutuel branch `:724`, beside `ParimutuelResolveControl` at `:725-730`; paper branch `:829`) | `GET [slug]/resolution` (`MarketResolutionPanel.tsx:136`); it posts propose, arbitrate and challenge itself (`:202`, `:234`, `:257`) | Its host's market | Reachable in production through the dock creator-audit drawer (inferred from code, not run). Its other hosts, the rail's own pinned-market `InlineTrade` (`PredictionPageRightRail.tsx:576`), `MarketViewV2` and `ExpandedMarketModal`, open only in the dev preview |

### 4.10 Demo mode
- **`/open`:** `withDemoPredictionMarkets` adds 16 fixture markets only when the real list is empty and demo is on (`src/lib/launchpad/demoPredictions.ts:58-77,189-202`; `open/route.ts:296-301`).
- **Simulator bets:** `@sim.local` bets are hidden unless demo is on (`getOpenMarkets.ts:30-39`).
- **Thesis readers:** no fixtures at all, and a fixture mint cannot seed a thesis market (`thesis-markets/route.ts:27-28`). The `/open` header claiming the launchpad wraps fixtures (`route.ts:23-25`) is stale.
- **Other fixtures:**
  - the feed's `DEMO_DISCOVERY_MARKET` (`scoring.ts:639,760`);
  - deck fixtures gated by room demo furniture (`DecksDrawer.tsx:348-353`);
  - the dock semi treats `demo-market-*` ids, and any slug starting `t-` or `sp-`, as local-only (`DockMarketSemiRedesign.tsx:249-252`); a bet on one is a sample fill that posts nothing (`:499`, `:929-959`), and the slug test also matches real markets whose question slugs that way (`PredictionMarketsPageLayout.tsx:392-395`);
  - the launchpad live-insert simulator, off by default (`LaunchpadPageLayout.tsx:304,321,399`).

---

## 5. The prediction escrow contract (`programs/prediction-escrow`)

### 5.1 Identity, status, deploy
- **Program id.** `declare_id!("j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma")` (`lib.rs:40`). The same id appears at `Anchor.toml:20` (localnet) and `:135` (devnet). `Anchor.toml:156-159` records the 2026-09-29 vanity deploy.
- **Status.** The header says "FIRST DRAFT — for review/audit, NOT yet built/tested" (`lib.rs:9-22`). The header is stale: the program was built, deployed to devnet with bytes identical to the local build, and run end to end (`docs/deploy-vanity-devnet.md:3-12`, `:29-37`, `:58`). There is still no prediction-escrow test under `tests/` (§5.7).
- **Toolchain.** anchor-lang 0.31.1 with `init-if-needed` (`Cargo.toml:20`). It decodes the Pyth account by hand instead of using the SDK (`Cargo.toml:23-30`, `pyth.rs:1-13`). Those comments still name an anchor-0.30.1 / solana-1.18 toolchain (`Cargo.toml:24`, `pyth.rs:5`).
- **Devnet deploy, 2026-09-29.**
  - Slot 505688369, tx `5DaoVj…` (`docs/deploy-vanity-devnet.md:3-12,24`).
  - The bytecode was dumped back and is byte-identical to the build (`:29-37`).
  - Config was initialized and an end-to-end run done with `scripts/escrow-e2e.ts` (`:58`).
  - The last commit touching `programs/prediction-escrow/` is `886108bf` (2026-09-29), a one-line `declare_id!` change (git log), and the deploy doc compares the deployed bytes with "the local build", not with a commit (`:29-30`). So "the deployed build equals the current source" is inferred, not shown. Against it:
    - three source comments say the deployed build still enforces a 24 h cap (`constants.rs:9-13`, `lib.rs:132-135`, `errors.rs:9-12`); all three were added by 2026-08-29 (git log), and `src/lib/predictions/duration.ts:14-19` says the 7-day redeploy happened on 2026-08-30;
    - `docs/pyth-crank-scope-2026-11-14.md:122` still lists comparing the deployed .so with source as an open P0 step.
- **Mainnet: absent.** The program is on the whitelist in `scripts/mainnet-deploy.sh:92-97`. Its planned init is in `scripts/mainnet-init-configs.mjs:81-88`: same fees, platform_wallet = the deployer.
- **Stale id records.**
  - `src/lib/solana/programIds.ts:25` ("PREDICTION escrow 5a18DpSi… devnet=DEPLOYED (slot 497857450)") and `src/lib/predictions/duration.ts:36` cite `5a18DpSi…`, from the 2026-09-13 key migration (`docs/KEY-MIGRATION.md:110`).
  - The client uses `NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID` and falls back to `j5SS…` (`src/lib/escrow/programs.ts:23-30`). Env values were not read.

### 5.2 PDAs

| Account | Seeds | Where |
|---|---|---|
| Config (singleton) | `["config"]` | `constants.rs:4`; ctx `lib.rs:708` |
| Market (holds the SOL pot; authority over the USDC vault) | `["market", market_count u64 LE]` | `constants.rs:5`; `lib.rs:748-754`; `state.rs:94-119` |
| Position (one per market, user and side) | `["position", market, user, "yes" or "no"]` | `constants.rs:6`; `state.rs:35-43`, `:125-132`; `lib.rs:771-777` |
| USDC vault token account (created on the first USDC bet, at the bettor's expense) | `["vault", market]`, `token::authority = market` | `lib.rs:42`; `lib.rs:785-793` |
| ProgramData (proof of upgrade authority) | `[program_id]` under the BPF upgradeable loader | `lib.rs:727-733` |

### 5.3 State (`state.rs`)
- **Enums:** `Currency{Sol,Usdc}` (`:4-8`), `Resolution{PricePyth,Host,Community}` (`:12-19`), `Comparator{Gte,Lte}` (`:22-27`), `Side{Yes,No}` (`:30-33`), `MarketStatus{Open,Resolved,Voided}` (`:46-50`), `WinningSide{None,Yes,No}` (`:53-57`).
- **`Config`** (`:76-88`): authority, platform_wallet, usdc_mint, platform_fee_bps, creator_fee_bps, create_fee_lamports, min_bet_lamports, min_bet_usdc, paused, market_count, bump. The doc comment says the authority is not a multisig: it is a plain keypair, and the same key is the upgrade authority (`:62-73`).
- **`Market`** (`:94-119`): market_id, creator, currency, resolution, feed_id[32], comparator, threshold_e6 (micro-USD), resolver, closes_at, resolves_at, resolved_at, status, winning_side, pool_yes, pool_no, fee_total, rent_reserve_lamports, bump.
- **`Position`** (`:125-132`): market, user, side, amount (cumulative), claimed, bump.

### 5.4 Instructions

| Instruction | Signer / auth | What it does | Lines |
|---|---|---|---|
| `initialize_config` | Payer must be the upgrade authority | Sets every Config field. Fee cap: platform + creator ≤ `MAX_TOTAL_FEE_BPS` 1000 (`constants.rs:25`) | `lib.rs:52-80`; ctx `:706-735`, upgrade-authority check `:727-733` |
| `update_config` | `has_one = authority` | Partial update of platform_wallet, both fee bps, create fee, min bets, paused. Re-checks the cap. Emits `ConfigUpdated`. **No setter for `authority` or `usdc_mint`** | `lib.rs:83-127`; ctx `:737-742` |
| `create_market(currency, resolution, feed_id, comparator, threshold_e6, duration_secs)` | Creator (pays) | See the steps below | `lib.rs:137-217`; ctx `:744-762` |
| `place_bet(side, amount)` | User (pays) | See the steps below | `lib.rs:222-312`; ctx `:764-796` |
| `resolve(host_outcome?)` | Any signer for PricePyth; must equal `market.resolver` for Host or Community | Requires status Open and `now ≥ resolves_at` (`:319-333`); see the detail below | `lib.rs:317-521`; ctx `:798-822` |
| `claim` | User | Requires Resolved, not yet claimed, and the winning side. Payout = `amount × (pot − fee_total) / winning_pool`, floored (`math.rs:19-31`). Pays through `pay_out`: SOL lamports, or a USDC transfer signed by the market seeds (`lib.rs:647-680`). Sets claimed; emits `PayoutClaimed` | `lib.rs:524-555`; ctx `:824-845` |
| `claim_refund` | User | Requires Voided and not yet claimed. Refunds the full `position.amount`; emits `RefundClaimed` | `lib.rs:558-577` |
| `close_market` | `has_one = authority` | Resolved or Voided only (`:600-607`), and only once `now ≥ resolved_at + CLAIM_GRACE_SECS` (90 days, `constants.rs:41`). `close = platform_wallet` sweeps the whole PDA, **unclaimed winners' SOL included**. **USDC markets are refused** with `UsdcVaultWouldStrand` (`:635-638`) | `lib.rs:579-640`; ctx `:847-863` |

**`create_market` steps:**
1. Fails if paused (`:147`).
2. Duration must be 300-604,800 s (`:148-151`; `constants.rs:14-15`).
3. A PricePyth market only needs `feed_id != 0`. There is no feed allowlist on chain (`:152-154`).
4. Sets `resolves_at = now + duration` and `closes_at = resolves_at − 5s` (`:156-163`; `constants.rs:19`).
5. Transfers the flat create fee from the creator to the platform wallet (`:165-177`).
6. Sets `resolver = creator` (`:188`).
7. Snapshots rent into `rent_reserve_lamports` (`:197-198`).
8. Increments `market_count` (`:201-202`).
9. Emits `MarketCreated` (`:204-215`).

**`place_bet` steps:**
1. Checks: not paused, status Open, `now < closes_at`, and `amount ≥ min_bet_*` (`:223-234`).
2. SOL: a System transfer onto the Market PDA (`:238-249`).
3. USDC: the vault mint must equal `config.usdc_mint` (`:266-269`), then an SPL transfer into the vault (`:250-281`). The vault is created on the first USDC bet, at the bettor's expense (`:785-793`).
4. Adds the amount to that side's pool (`:285-293`).
5. Creates the Position if needed (the bettor pays rent) and adds to its amount (`:295-301`).
6. Emits `BetPlaced` (`:303-310`).

**`resolve` detail:**
- **PricePyth** reads `pyth::read_price_e6`, anchored at `resolves_at` (`:337-355`).
  - **Any read error becomes a void** (`Err(_) => None`, `:353`).
  - A missing price_update account makes the transaction fail instead (`:338-342`).
- **Host/Community:** the signer must equal the resolver and supply `host_outcome` (`:370-373`). The code carries a warning that the creator is the oracle and posts no bond (`:356-369`).
- **Voids:** a one-sided pot or no outcome gives Voided, with no fee. Emits `MarketVoided` with reason 0 = oracle, 1 = one-sided (`:376-387`).
- **Fees:** otherwise fees come off the pot (`:390-393`; fee code `:389-502`).
  - SOL pays the platform wallet and the creator, both key-checked (`:399-422`).
  - USDC first requires the token-account owners to be the platform wallet and the creator, and the mints to equal `usdc_mint`, then transfers from the vault (`:423-501`).
- **Finish:** sets winning_side, status Resolved and resolved_at, and emits `MarketResolved` (`:504-519`).

### 5.5 Fees, authorities, gas
- **Create fee.** A flat `config.create_fee_lamports`, paid to `config.platform_wallet` (`lib.rs:165-177`).
  - On devnet it is 0.1 SOL. `scripts/escrow-e2e.ts:86-96` initialized 400 / 100 bps, a 0.1 SOL create fee, a 0.01 SOL minimum bet and a 5 USDC minimum bet, with platform wallet = authority = deployer.
  - The key-migration readback found the same values (`docs/KEY-MIGRATION.md:375-377`), but on the 2026-09-13 deploy at `5a18DpSi…` (`:110`), not on `j5SS…`. The `j5SS…` Config was initialized by this script during the 2026-09-29 deploy (`docs/deploy-vanity-devnet.md:58`); that doc records no readback of its values.
- **Resolve fee.**
  - `platform_cut = pot × platform_bps / 1e4` goes to the platform wallet.
  - `creator_cut = pot × creator_bps / 1e4` goes to `market.creator`.
  - Both are floored (`math.rs:10-17`; `lib.rs:390-393`).
  - The bps are read from Config **at resolve time**, not snapshotted at create (inferred from `lib.rs:391-392`). Voids pay no fee.
  - The DB copies Config bps at create time (§5.9), so the two can diverge if `update_config` runs in between (inferred).
- **Dust.** Floor remainders stay in the vault (`math.rs:1-2`). `close_market` sweeps SOL dust; USDC dust is stranded.
- **Authorities.**
  - Config.authority is a plain keypair that is also the upgrade authority (`state.rs:62-73`).
  - `update_config` cannot rotate it (`lib.rs:83-127`).
  - Every market's resolver is its creator (`lib.rs:188`).
- **Gas.** There is no gas policy on chain, which matches CLAUDE.md. The user pays the tx fee and their own priority fee (`src/lib/escrow/useEscrow.ts:108-119`).

### 5.6 Pyth account check (`pyth.rs`)
- The account must be owned by the Pyth receiver program `rec5EKMG…` (`:22-23`, `:85-89`).
- It is Borsh-decoded past an 8-byte discriminator that is never checked (`:92-95`).
- The feed id must match (`:99`).
- Requires `0 < publish_time ≤ now` and `|publish_time − resolves_at| ≤ 90 s` (`:111-119`; `constants.rs:29`).
- Requires `price > 0` (`:122`).
- Requires `conf/price ≤ 50 bps` (`:125-130`; `constants.rs:32`).
- The price is rescaled to 1e6 (`:133-144`).
- `verification_level` is decoded (`:29-34`) but never checked.
- `pyth.rs:11-13` asks an auditor to check this struct and the receiver id against the live SDK before mainnet. `docs/pyth-crank-scope-2026-11-14.md` lists decoder layout drift after Pyth's 2026-08-26 Core upgrade as a risk (`:149`) and leaves the decode check to P0 (`:125`).
- The same doc says it is unverified who owns a freshly posted update after that upgrade; a "Core Compatible" receiver `rec2HHDD…` is documented (`:97-99`). If the owner is no longer `rec5EK…`, the owner check (`pyth.rs:85-89`) fails and `lib.rs:353` turns that into a void, so every PRICE_PYTH market would void (inferred).

### 5.7 Errors, IDL, tests
- **Errors.** `errors.rs:3-59` defines 25 errors, 6000-6024 (Paused … MathOverflow, NotCloseable, UsdcVaultWouldStrand). `MarketClosed` is 6006.
- **IDL.** The committed `src/lib/escrow/prediction_escrow.json` matches the source: 8 instructions, 3 accounts, 7 events, errors 6000-6024. It is reference-only; nothing imports it at runtime.
- **Gates.**
  - `scripts/verify-client-ordinals.ts:170-173,439-458` checks the builders against `target/idl/prediction_escrow.json`.
  - `scripts/verify-caller-accounts.ts` checks Anchor call sites in `tests/` and `scripts/` against the IDLs (`:2-3`) and lists `prediction_escrow` (`:86-90`); a listed program with no IDL on disk fails it (`:80-81`). It runs in `verify:all` (`package.json:72`, `:93`).
  - The program id is also listed in `scripts/verify-deployed-programs.sh:111`, and the program name in `scripts/test-localnet.sh:212`.
  - `scripts/verify-fee-invariants.ts` has no prediction-escrow checks.
- **Tests.** `tests/` has no prediction-escrow test. Only the HOST path was exercised on devnet (`scripts/escrow-e2e.ts:106-118`).

### 5.8 TypeScript client (`src/lib/escrow/`)
**`programs.ts`** uses hand-rolled borsh and web3.js, with no Anchor client (`:1-8`).
- **Program id:** `DEVNET_PROGRAM_ID = j5SS…` (`:23`). The env can override it via `pickProgramId(NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID[_MAINNET])` (`:25-30`). `isEscrowConfigured()` is true only on devnet or when the env names an id (`:40-43`).
- **USDC mint:** from solanaConfig (`:47`). Devnet USDC is `4zMMC9…` (`src/lib/solanaConfig.ts:45-55`), the mint `scripts/escrow-e2e.ts:90` writes into Config at init.
- **Constants:** enums (`:51-56`), instruction discriminators (`:63-72`), account discriminators (`:74-78`).
- **PDA helpers:** `deriveConfig/Market/Position/Vault/ProgramData` (`:87-134`).
- **Instruction builders:**
  - `ixInitializeConfig` (`:206-236`);
  - `ixCreateMarket` (`:252-279`; args type `:238-250`). It emits only PRICE_PYTH or HOST, never COMMUNITY (`:245`, `:261`);
  - `ixPlaceBet` (`:294-329`);
  - `ixClaim`, which also builds the refund (`:341-363`);
  - `ixResolve` (`:382-415`);
  - **no builder for `update_config` or `close_market`**;
  - optional accounts use the program id as a sentinel (`:182-184`).
- **Decoders and fetchers:** `decodeConfig/Market/Position`, `fetchConfig/Market`, `fetchPositionByMarketPda` (`:433-629`). The Config decode, including the create fee, is at `:450`.

**`useEscrow.ts`** (signs with the Privy wallet exposed on `window`):
- RPC (`:89-92`); `sendInstructions` (`:94-171`).
- `createMarket` (`:180-215`).
- `placeBet` (`:218-248`): USDC bets use the user's associated token account.
- `claim` / refund (`:251-276`).
- `resolve` (`:281-313`): HOST only, passes no priceUpdate and no USDC fee accounts, and **has no callers anywhere** (grep).
- `fetchPositions`, `fetchMarketByPda` (`:316-351`).

**`verifyTx.ts`:**
- `getParsedTransaction` at "confirmed", deliberately not "finalized" (`:41-81`; rationale at `:47-57`). Part of that rationale is stale: it says `mirrorEscrowBet` gives up after about 3.6 s and never retries a 4xx (`:52-57`), but `mirrorEscrowBet` retries `TX_NOT_FOUND` and the other not-yet-visible codes for up to 6 attempts, about 18 s (`mirrorBet.ts:26-43`).
- `verifyPlaceBetTx` (`:139-183`) decodes side and amount and the accounts `[config, market, position, user]`. It requires exactly one `place_bet` and the bettor's signature.
- `verifyEscrowTxTouches` (`:191-211`) is used by the resolve and claim mirrors.

**`mirrorBet.ts`:**
- Retries 5xx, 429 and "not yet visible" codes such as `TX_NOT_FOUND` and `MARKET_NOT_ONCHAIN`, up to 6 attempts, about 18 s (`:26-43`).
- `mirrorEscrowBet` **throws** "Your bet WAS placed on-chain … Do NOT place it again" (`:53-84`).
- `postEscrowMirror` **never throws**: it logs and returns false (`:101-133`). Its docblock names create, resolve and claim (`:86-100`), but its only callers are create (`PredictionMarketsPageLayout.tsx:179`) and claim (`ParimutuelActions.tsx:122`); nothing calls it for resolve (grep).

### 5.9 Mirror routes, cron, admin
**Create mirror, POST `/api/predictions/escrow/markets`** (`src/app/api/predictions/escrow/markets/route.ts:65-301`):
1. `requireUser` (`:66-71`). Validates `marketId` and a question of at least 8 characters (`:80-95`).
2. Derives the PDA from `marketId` and re-reads the Market and Config on the server RPC (`:98-111`). Returns 409 `MARKET_NOT_ONCHAIN` if the account is absent (`:112-117`).
3. The on-chain creator must be one of the user's wallets, embedded or primary (`:126-138`). Otherwise 403 `NOT_ONCHAIN_CREATOR`.
4. **Refuses anything that is not PRICE_PYTH** with 409 `CREATOR_RESOLVED_MARKET_REFUSED` (`:166-175`).
5. Idempotent on `escrowAddress` (`:177-185`).
6. Writes the row (`:258-300`): `engine PARIMUTUEL`, `status OPEN`, currency, resolutionKind, pools from chain, fee bps from Config (falling back to 400/100), `escrowAddress` and bump, the Pyth fields (`pythFeedId` as hex without 0x, `:283-286`), and Yes/No outcomes seeded at 0.5 (`:293-294`). The slug is retried on P2002 (`:210-246`).
- The `signature` is neither verified nor stored; it is only echoed back (`:82-83`, `:256`).

**Bet mirror, POST `/api/predictions/escrow/bets`** (`route.ts:41-360`):
1. Checks (overall `:78-167`):
   - dedupes on `depositTxHash` (`:79-85`);
   - runs `verifyPlaceBetTx` (`:90-97`);
   - the market must match (`:100-108`);
   - the bettor wallet must be linked (`:111-123`);
   - the Position PDA must be canonical (`:126-132`);
   - the client's hints must agree (`:134-167`).
2. Re-reads the Market and Position (`:182-218`).
3. One transaction writes the bet and refreshes `poolYesRaw/poolNoRaw/totalPotRaw`, the USD `volumeUsdc` (via `fetchSolUsd`) and `betCount` (`:250-309`).
   - It writes only pools, never outcome prices (`:292-306`).
   - `stakeUsdc` holds the stake in whole tokens: lamports ÷ 1e9 for SOL, base units ÷ 1e6 for USDC (`:37-39`, `:224`, `:279`). That is dollars on a USDC market but a SOL count on a SOL market, against the schema's "USD-equivalent" comment (`schema.prisma:2696-2698`).
4. Handles P2002 on `depositTxHash` and `betPda` (`:317-351`).

**Resolve mirror, POST `/api/predictions/escrow/resolve`** (`route.ts:38-215`):
1. Any signed-in user may call it (`:39-43`).
2. Re-reads the Market PDA and returns 409 if it is still Open (`:78-89`). An optional signature must touch `resolve` on this market (`:94-104`).
3. Splits fees: creator = `pot × creatorBps`, capped at `fee_total`; platform = the rest (`:115-131`).
4. Writes (overall `:133-203`):
   - RESOLVED, or CANCELLED with `voided=true`, plus `winningSide`, the pools, `totalPotRaw`, both fee columns and `resolveTxHash` from the signature (`:140-148`);
   - `oracleSource AUTOMATED`, `resolutionState FINAL`, and a dispute window of 0 (`:150-186`);
   - LOST on the losing side's bets (`:191-202`).
- **Nothing calls this route** (grep).

**Claim mirror, POST `/api/predictions/escrow/claim`** (`route.ts:40-292`):
1. Applies the `gateFor` settlement gate (`:102-112`).
2. Requires RESOLVED and the winning side, unless voided (`:116-126`).
3. Every Position PDA must read `claimed=true` (`:144-171`). An optional signature must touch `claim` or `claim_refund` (`:176-189`).
4. Computes the payout from the chain's `fee_total` (`:199-224`).
5. Stamps WON, REFUNDED or LOST, plus `payoutRaw` and `claimTxHash` (`:239-281`).

**Other server touch points:**
- The prediction cron skips escrow markets in both passes (§4.7).
- Paper `/bet` refuses escrow markets (`bet/route.ts:3-10`; `paperBet.ts:98-99`).
- Admin PATCH/DELETE cannot hide or delete escrow markets (`[id]/route.ts:131-147,302-318`), and reject only takes SUGGESTED markets with no escrow and no bets (`reject/route.ts:36-44`). The refusal messages say to void the market through the resolution flow (`[id]/route.ts:143`, `:297`, `:314`; `reject/route.ts:63`).
- Oracle policy excludes on-chain markets from that stall void (`policy.ts:299-313`).

### 5.10 DB ↔ chain fields

| On chain | DB column | Written by |
|---|---|---|
| Market PDA address | `PredictionMarket.escrowAddress @unique` (`schema.prisma:2431-2434`) | Create mirror |
| Market bump | `escrowBump` | Create mirror |
| Numeric `market_id` | Not stored; only the PDA is (inferred from `markets/route.ts:258-300`) | n/a |
| `currency`, `resolution` | `currency`, `resolutionKind` (`:2407-2409`) | Create mirror |
| `feed_id`, `comparator`, `threshold_e6` | `pythFeedId` (hex, no 0x), `comparator`, `thresholdUsd` (`:2411-2414`) | Create mirror only (`markets/route.ts:283-288`) |
| (none: the Market account has no duration field, `state.rs:94-119`) | `durationSeconds` (`:2415-2416`), taken from the client body and clamped (`markets/route.ts:85-89`, `:199-202`) | Create mirror (`markets/route.ts:274`) |
| `pool_yes`, `pool_no` | `poolYesRaw`, `poolNoRaw` (`:2418-2420`); `totalPotRaw` (`:2425`) | Pools: create mirror, read from chain (`markets/route.ts:275-276`), then refreshed by the bets mirror (`bets/route.ts:296-297`) and the resolve mirror (`resolve/route.ts:143-144`). `totalPotRaw`: only those two (`bets/route.ts:298`, `resolve/route.ts:145`); the create mirror leaves it unset |
| Config fee bps | `platformFeeBps`, `creatorFeeBps` | Create mirror (from Config; fallback 400/100) |
| Create tx signature | Not stored (`markets/route.ts:82-83`, `:256`) | n/a |
| `place_bet` tx | `PredictionBet.depositTxHash @unique` (`:2703-2713`) | Bets mirror |
| Position PDA | `PredictionBet.betPda` (not unique) | Bets mirror |
| Bet amount | `stakeRaw` (base units); `stakeUsdc` holds whole tokens, so a SOL count on a SOL market, not dollars (`bets/route.ts:37-39`, `:224`, `:279`) | Bets mirror |
| `status`, `winning_side`, `fee_total` | `status` RESOLVED/CANCELLED, `winningSide`, `voided`, `feePlatformRaw`, `feeCreatorRaw`, `resolutionState FINAL`, `oracleSource AUTOMATED` (`:2422-2429`) | Resolve mirror (no caller) |
| Resolve tx | `resolveTxHash @unique` (`:2434`) | Resolve mirror only, after it verifies the signature (`resolve/route.ts:94-104`, `:148`); nothing calls that route, so it is never set in practice |
| `claimed`, payout | `claimTxHash @unique`, `payoutRaw`, bet status WON/REFUNDED/LOST | Claim mirror |
| (none: parimutuel has no price) | `PredictionOutcome.currentPrice`, seeded at 0.5 (`markets/route.ts:293-294`) | Create mirror seed. After that the only runtime writer is admin PATCH, and only while the market has no bets (admin `[id]/route.ts:150-162`, `:218-256`) |

### 5.11 How the escrow ties into market creation
**Order of operations: the wallet signs first, the DB row comes second.**
1. **Reachability.**
   - `CreatePredictionComposer` mounts only when `!thesis` (`PredictionMarketsPageLayout.tsx:538-544,776-782`).
   - The only production mount of the layout passes `thesis` (`LaunchpadPageLayout.tsx:2026-2028`). `/prediction-markets` redirects to `/launchpad?tab=thesis` (`src/app/(app)/prediction-markets/page.tsx:40-47`).
   - The other mounts are dev-only:
     - `src/app/token-pages-preview/terminal-markets/page.tsx:20,26`, which is wired but passes no `autoSuggest`. There the composer opens only from the empty-state "Suggest a market" button (`PredictionMarketsPageLayout.tsx:528-535`), which renders only when the open-market feed is empty (`:501`);
     - `src/app/create-preview/page.tsx:20` → `src/components/preview/CreateSurfacesPreview.tsx:205`, which passes no `onCreate`.
   - **In production no UI reaches on-chain create** (inferred from the mounts).
2. **Composer form:** see §6.7.
3. **`handleCreateMarket`** (`PredictionMarketsPageLayout.tsx:140-192`). It refuses anything but PRICE_PYTH before the wallet is asked to sign (`:156-160`), then calls `escrow.createMarket` (`:162-172`).
4. **`useEscrow.createMarket`** (`src/lib/escrow/useEscrow.ts:180-215`):
   - `requireReady`: `isEscrowConfigured()` (devnet by default, or an env program id; `src/lib/escrow/programs.ts:22-43`) and a wallet address (`useEscrow.ts:173-177`).
   - Reads Config for `market_count` and `platform_wallet` (`:190`), and derives the Market PDA from that count (`:190-206`).
   - Builds `ixCreateMarket` (`programs.ts:252-279`).
   - `sendInstructions` (`useEscrow.ts:94-171`): a legacy Transaction with the creator as fee payer and a ComputeBudget price prepended (`:108-119`).
     - Signs through `globalThis.__sigmaWalletSigner__`, the Privy wallet published by `<SigmaWalletBridge/>` (`src/lib/solana/useSigma.ts:3609-3623`; `useEscrow.ts:60-70`, `:121-131`).
     - Sends with preflight and confirms at "confirmed" on `SOLANA_RPC_URL` (`:133-166`).
   - Returns `{signature, market, marketId}`.
5. **On chain, `create_market`** (`lib.rs:137-217`; accounts at `:744-762`):
   - checks paused, duration and feed (`:147-154`);
   - the creator pays the create fee (to the platform wallet; the UI never reads its value from Config, which `programs.ts:450` decodes), plus Market rent, the tx fee and the priority fee;
   - sets `market.creator` and `market.resolver = creator` (`:182`, `:188`).
6. **Mirror call.**
   - `postEscrowMirror("/api/predictions/escrow/markets", {marketId, signature, question, imageUrl, durationSeconds})` (`PredictionMarketsPageLayout.tsx:179-185`). It is best-effort with retries and never throws (`src/lib/escrow/mirrorBet.ts:101-133`).
   - Then `router.refresh()`, and the signature is returned (`:186-189`).
   - The done screen ("Market is live") shows an explorer link (`CreatePredictionComposer.tsx:1084-1123`).
7. **The mirror route writes the row** (§5.9). It is OPEN immediately, with no moderation; the /admin card's subtitle says "Review, edit and reject markets" and calls it "post-hoc moderation" (`src/app/(app)/admin/page.tsx:489`), as does the JSX comment above it (`:470-486`). Reject and hide both refuse escrow markets (§5.9). `tokenMint` is not set.

**Failure handling:**
- **The chain transaction fails:** no DB row is written, and the composer shows the error (`CreatePredictionComposer.tsx:422-423`).
- **The chain succeeds but the mirror fails or is refused:**
  - The result is a paid on-chain market with no DB row, while the UI still shows success (`PredictionMarketsPageLayout.tsx:173-189`).
  - The only repair is to re-POST the same body; the route is idempotent on `escrowAddress`.
  - There is no reconciliation and no indexer: `events.rs:5-6` claims an indexer exists, but `scripts/sigma-indexer.ts` has no prediction or escrow code.
- **Wallet mismatch:** 403 `NOT_ONCHAIN_CREATOR`.
- **A non-PRICE_PYTH market created directly on chain:** the mirror refuses it with 409 `CREATOR_RESOLVED_MARKET_REFUSED`.
- **Two creates at once:** the second fails the seeds check, and nothing retries (inferred, `useEscrow.ts:190-206`).

### 5.12 After creation: bet, resolve, claim, close
**Bet**
1. The bet flow lives in `LivePredictionCard.tsx:310-359` and in `useParimutuelPlaceBet` (`PredictionPageRightRail.tsx:639-666`), which the dock market semi reuses (hook `src/components/dock/DockMarketSemiRedesign.tsx:1014`, sheet `:1636`).
   - `InlineTrade` (`PredictionPageRightRail.tsx:668`) runs the same hook (`:706`) through `ParimutuelBetSheet` (`:760-771`), and also mounts `ParimutuelResolveControl` (`:725-730`) and `ParimutuelClaimButton` under the same `pmResolved` rule (`:703`, `:749-759`).
   - In production `InlineTrade` renders in the dock's creator-audit drawer (`src/components/dock/DockSemiExpanded.tsx:4007`; drawer `:7470`), which lists the token creator's markets from `/api/prediction-markets/open` (`:3631-3638`), escrow ones included (`src/app/api/prediction-markets/open/route.ts:97`) (inferred from code, not run).
2. `ParimutuelBetSheet` takes the stake in USD and converts it to SOL at the live rate, or 1:1 for USDC (`ParimutuelBetSheet.tsx:148-152`). Minimums are 0.01 SOL / 5 USDC (`:77-80`).
3. `escrow.placeBet` sends `place_bet`. The user's wallet is debited **directly** in SOL or USDC; there is no backend swap.
4. `mirrorEscrowBet` calls the bets mirror, then the pools are folded in locally (`LivePredictionCard.tsx:341-353`).

**Resolve**
- On chain, anyone can resolve a PRICE_PYTH market by passing a `PriceUpdateV2`.
- In the app, nothing does:
  - there is no crank (`docs/pyth-crank-scope-2026-11-14.md:5,19-24`, §1);
  - `ParimutuelResolveControl` has been neutered to a "Resolution moved" note for legacy host markets (`ParimutuelActions.tsx:171-254`). Its docblock says resolution "now runs through propose → challenge → arbitrate" (`:183-185`), but the oracle policy refuses the stall void for on-chain markets (`policy.ts:299-313`);
  - `useEscrow.resolve` has no callers;
  - the prediction cron skips escrow markets in both passes (`src/app/api/predictions/cron/resolve/route.ts:73`, `:162`);
  - the composer has only a developer comment about this, inside `handleSubmit` (`CreatePredictionComposer.tsx:372-386`); price-market creators see no warning, and its only on-chain warning panel is for social markets (`:537-557`).
- **Nothing calls the resolve mirror** (grep). After an on-chain resolve, the DB stays OPEN / UNRESOLVED.

**Claim**
- `ParimutuelClaimButton` renders only when the DB has `winningSide` or `voided` set (`LivePredictionCard.tsx:1233-1245`; `pmResolved` at `:306`). It reads the on-chain Positions, signs `claim` or `claim_refund`, then calls the claim mirror (`ParimutuelActions.tsx:70-134`).
- **Blocked in practice.** The DB is updated only by the resolve mirror, which nothing calls. So the button never appears, and the claim mirror's gate would return `NOT_PROPOSED` (`policy.ts:198-204`). A direct on-chain claim would still pay (inferred).

**Close**: authority only, SOL markets only, after 90 days. There is no TypeScript builder or script for it.

### 5.13 What does not use the escrow
- **Thesis markets.** They are paper AMM rows with `tokenMint` set.
  - The route says so: "Paper (AMM) markets only — an on-chain parimutuel market is created elsewhere and never through here" (`thesis-markets/route.ts:30-31`). The create data is at `:146-166` and the opening bet at `:170-176`.
  - The board filter is `engine:"AMM", escrowAddress:null, tokenMint` (`getOpenMarkets.ts:84-93`).
  - They are never settled (§4.6a).
- **Holder theses.** These are Callout rows, with no market and no escrow (`thesis/route.ts:1-18`, `:110-129`).
- **`programs/bounty-escrow`.** It is for Bag Work only (`programs/bounty-escrow/src/lib.rs:1-9`).
  - Its client, `src/lib/bagwork/escrow.ts`, is imported only by `src/app/api/bagwork/**`, `src/components/bagwork/**` and `src/lib/marketing/client/send.ts`.
  - Nothing under `src/components/thesis`, `src/lib/thesisMarkets` or the thesis routes references any escrow (grep).

### 5.14 Design history
- **Drift from `ESCROW_PROGRAM_SPEC.md`.** The spec:
  - stored a fixed price-update account and used the Pyth SDK (`:178-192`);
  - limited durations to 24 h (`:24`);
  - planned an events indexer and a resolve cron (`:196-208`).
- **Unmerged branch `origin/prediction-market-resolution` (f25b343e).** It implements on-chain propose / dispute / finalize / `void_expired`. It was not adopted because it changes the Market account layout (`docs/PREDICTION_DISPUTE_WINDOW.md:7-40`). A non-breaking alternative, a separate Dispute PDA, is sketched at `:89-118`.
- **Pyth crank plan** (`docs/pyth-crank-scope-2026-11-14.md:60-172`).
  - It lists six contract changes, C1-C6 (`:107-115`): C1-C4 are marked "yes needed", C5 (an on-chain feed allowlist) "recommended yes", C6 optional.
  - Phases P0-P5 (`:119-132`); P1 is "C1–C5 plus tests" (`:128`).
  - Ten founder decisions, each with a recommended answer in brackets (`:161-172`); decision 3 is C5 (`:165`). The doc records no answers, so "still pending" is inferred.

---

## 6. The Create flow end to end

### 6.1 Entry points (line numbers at HEAD)

| # | Entry point | Where | Goes to |
|---|---|---|---|
| E1 | Left rail footer "Create" button and dropdown (desktop, rail expanded) | `src/components/nav/LeftSidebar.tsx:1224` `CreateMenu`; options at `:1218-1222`; passed in at `:1047` (`createSlot={<CreateMenu />}`) | Create Post → `quote?.openCompose()` (`:1278-1294`, `:1286`). Create Coin → `/create`. Create Thesis Market → `/launchpad?create=thesis`. Create Callout → `/launchpad?create=callout` (`router.push` at `:1319-1323`) |
| E1a | Footer panel layout | `src/components/nav/AccountSwitcherFooter.tsx:1092-1115`: `{createSlot}` (`:1104`), then the rank bar (`:1105`; a `<Link href="/leaderboard">`, `:754-757`), then the Σ wallet row and tiles (`:1106-1113`) | Points come from `src/app/(app)/layout.tsx:299` (`getLayoutPoints`, 30 s cache) and rank from `:304` (`layoutDiamondRank`), passed through `src/components/nav/AppShell.tsx:308-310` |
| E1b | Collapsed rail: one green "+" | `LeftSidebar.tsx:1005-1021`; `expandToCreate` at `:398-401` | Only expands the rail, so Create takes two steps. On Perps it switches to the "nav" view |
| E1c | Perps rail, market-list view | `LeftSidebar.tsx:1003` (`{!perpsMarkets && (` wraps the whole footer); `:643-650` is the portalled market list ("no header, no footer") | At HEAD, no Create button, points or rank render here. They appear only in the Perps "Navigation" view (`perpsNav`, `:382`). The Task B edits put the Create button and rank bar under the market list (§8.8) |
| E2 | Mobile | `src/components/nav/MobileNavDrawer.tsx:299-300` ("The drawer has no Create button"); `src/components/nav/BottomMobileNav.tsx:91-95` (the Σ button is "Create a post" only) | No mobile entry for Create Coin, Thesis or Callout (inferred) |
| E3 | Dashboard "Creator tools" | `src/components/dashboard/DashboardPanels.tsx:2171` "Thesis markets — Create and resolve markets on your token" → `/prediction-markets`; `:2172` "Callouts" → `/launchpad?create=callout`; `:2174` "Launch a token" → `/launchpad?create=coin` (`?create=presale` when `PRESALES_SURFACED`) | `/prediction-markets` redirects to `/launchpad?tab=thesis` (`src/app/(app)/prediction-markets/page.tsx:40-47`; `HashMarketRedirect.tsx:22-26`) |
| E4 | `/create` console | `src/app/(app)/create/page.tsx:12-20` → `src/components/create/CreateConsole.tsx` | Coins / NFTs / Hybrid "404". Pre-sale only if `PRESALES_SURFACED`, which is `false` (`src/lib/launchpad/presaleSurface.ts:13`). **No callout or thesis tab** |
| E5 | TradeViewV2 (`/launchpad?…&v2=<mint>` and `/trade-view-v2/[mint]`) | Header Call button `TradeViewV2.tsx:891-898`; Holders "Post your thesis" `:2490-2526`; Thesis markets card `:4613`, mounted at `:5055` under `<CalloutsCard />` (`:5054`) | Callout (MarketQuoteComposer), holder thesis, thesis market |
| E6 | Classic token view | `src/components/launchpad/TokenTradingView.tsx:1155` → `CreateCalloutComposer` at `:1224-1228` (single subject, `:685-698`) | Callout |
| E7 | Cue-card engagement row (feed, boards) | `MarketEngagementRow.tsx:778` `handleCall` → callout-mode composer at `:1244-1257` | Callout (TOKEN if the slug starts with `t-`, otherwise MARKET; `:803`) |
| E8 | Feed creator-token rows | `src/components/feed/CreatorTokenTimelineList.tsx:677-705`, `:1065` | Callout (TOKEN) |
| E9 | Dock | `DockSemiExpanded.tsx:1479-1498` plus composer `:1646-1660`; band call `:6555-6585`; `DockMarketSemiRedesign.tsx:655-698` via `SemiCalloutDrawer` (`semiShared.tsx:541`) | Callout (TOKEN; MARKET with a side) |
| E10 | Live room callouts tab | `ContentSlot.tsx:4675-4693` (ThesisPeek `onCall`) → `CreateCalloutComposer` at `:4809-4813` (single subject, `:4812`) | Callout |
| E11 | Dev-only | `/create-preview` (`src/app/create-preview/page.tsx:20`, notFound outside dev) → `CreateSurfacesPreview.tsx:204-206` mounts `CreatePredictionComposer` **without `onCreate`**. `/token-pages-preview/terminal-markets` (`page.tsx:20,26`) mounts `PredictionMarketsPageLayout` **without `thesis`** and without `autoSuggest`. Its composer is wired to `handleCreateMarket` but opens only from the empty-state "Suggest a market" button, which renders only when the open-market feed is empty (`PredictionMarketsPageLayout.tsx:501`, `:528-535`; `setSuggestOpen(true)` is called only at `:132` and `:530`) | The only places the on-chain composer renders. Its mounts are `PredictionMarketsPageLayout.tsx:539` and `:777` and `CreateSurfacesPreview.tsx:205`. `/create-console-preview` mounts only `<CreateConsole embedded />` (`src/app/create-console-preview/page.tsx:25`), which has no prediction composer (grep) |

### 6.2 Flow A: left nav "Create Callout" (CreateCalloutComposer)
1. **Click.** Goes to `/launchpad?create=callout` (`LeftSidebar.tsx:1218-1222` → `router.push` at `:1319-1323`). The dashboard tile has the same href (`DashboardPanels.tsx:2172`).
2. **The server page `/launchpad` loads the subject sources** (`src/app/(app)/launchpad/page.tsx`):
   - thesis markets via `getThesisMarketCards({ demo })` (`:99`): OPEN, AMM, no escrow, has `tokenMint`, not past close, biggest pool first (`getOpenMarkets.ts:76-99`). No `limit` is passed, so the list stops at the default 20 (`getOpenMarkets.ts:81`, `:132`);
   - a `?market=` deep-linked card, put first when it is not on that list. It can be a site-wide or past-close market, in any status except SUGGESTED or REJECTED (`:100-111`; `getOpenMarkets.ts:113-130`);
   - FAIR_LAUNCH launches in LIVE or GRADUATED status, top 100 (`:115-130`);
   - demo fixtures when the viewer's switch is on (`:184`);
   - presales, emptied at `:189`.
   - All go to the layout as props (`:225-232`).
3. **The layout opens the composer.** `LaunchpadPageLayout` reads `create` (`src/components/launchpad/LaunchpadPageLayout.tsx:991`). Its effect (`:993-1017`) handles `callout` by setting the tab to `dex` and calling `setCalloutOpen(true)` (`:1011-1013`), then strips the param with `router.replace('/launchpad?tab=dex')` (`:1016`). The comment above the effect is stale: it says `callout` only lands on the board ("there's no subject-less composer") and `?create=prediction` opens a "suggest-market drawer" (`:981-990`).
4. **Subjects** (`:760-784`):
   - TOKEN = every fair launch and presale, deduped by mint, with id = mint and `marketCapUsd` from the launch row.
   - MARKET = every card in the page's `thesisMarkets` array (`:776-782`): the open thesis markets from step 2, plus any `?market=` deep-linked card, which need not be a thesis market.
   - Spot check: `page.tsx:189` empties presales while `PRESALES_SURFACED` is false, so in practice TOKEN subjects are fair launches only.
   - Not included: external indexed DEX tokens, and site-wide markets unless one arrives as that deep link.
5. **The composer.** `CreateCalloutComposer` mounts through a portal (`LaunchpadPageLayout.tsx:1818-1824`) → `src/components/launchpad/CreateCalloutComposer.tsx:38`.
   - It resets on open and auto-selects when only one subject is passed (`:70-87`, `:78`).
   - Search plus an All/Tokens/Markets filter, capped at 60 results (`:110-122`).
   - A cooldown banner shows before any pick (`:67-68`, `:233-246`), using `useCalloutCooldownRemaining` → GET `/api/callouts/cooldown` (`src/app/api/callouts/cooldown/route.ts:10-35`).
   - For a TOKEN pick it shows "Calling X at $Y market cap", or "No market cap on record" (`:349-371`).
   - An optional thesis textarea, max 280 (`:373-383`).
   - The button is disabled when nothing is picked, while submitting, or during cooldown (`:387-421`).
6. **Submit** (`:124-157`) calls `postCallout({subjectKind, subjectId, subjectName, quote})` (`:132-137`). **No `side` or `priceCents` is ever sent for MARKET picks.**
7. **`postCallout`** (§3.4) POSTs `/api/callouts` (`postCallout.ts:49-70`, `:77-81`). A 429 adopts the server's remaining time; a 401 throws; success starts the 6 h countdown and returns the reward.
8. **Server:** POST `/api/callouts` (§3.5). In short: auth, zod, baseline, subject check, reward of 100, the advisory-lock transaction with the cooldown, the `Callout` row with its nested `CalloutReward` (schema `prisma/schema.prisma:3570-3624`, `:3656-3679`), follower fan-out (`src/lib/notifications.ts:523-535`), and the response `{ok, calloutId, reward}`.
9. **What the user sees.** "Called! … +100 Diamond Points", then the sheet closes itself after 2.2 s (`CreateCalloutComposer.tsx:146-147`, `:211-226`). Every Call button on screen now shows the 6 h countdown.
10. **Afterwards.**
    - The callout cron (`vercel.json:8`) pays climb bonuses on TOKEN calls.
    - **MARKET calls are never priced** (`src/app/api/callouts/cron/resolve/route.ts:217-224`); they retire after 7 days (`retireIfExpired`, `:154-177`; `callouts.ts:27`).
    - The climb toast is `CalloutRewardToaster` (`layout.tsx:347`), listening on `callouts:<userId>`.
- No wallet, no chain and no admin step are involved.

### 6.3 Flow A2: Call from a subject (MarketQuoteComposer `calloutMode`)
Used by E5, E7, E8 and E9.
1. **Cooldown first.** The trigger checks the shared cooldown. If the user is on cooldown, it shows a toast or notice and stops (`TradeViewV2.tsx:683-691`; `MarketEngagementRow.tsx:778-795`).
2. **Composer.** Opens `src/components/prediction-markets/MarketQuoteComposer.tsx` with `calloutMode` (`:86`).
   - The body mounts fresh on each open (`:91-109`).
   - The call-mode wrapper subscribes to the countdown (`:113-116`), and the button is blocked during cooldown (`:190-191`).
   - Token subjects arrive through `launchToPredictionShape`, with slug `t-…` and id = mint (`src/lib/launchpad/launchToPredictionShape.ts:94,97`).
3. **Submit** (`:193-212`). The caller's async `onSubmit` calls `postCallout(...)` (`TradeViewV2.tsx:692-712`; `MarketEngagementRow.tsx:796-832`). The server path is the same as Flow A step 8.
   - Only `DockMarketSemiRedesign.tsx:675-684` sends `side` and `priceCents`.
   - A local-only market there writes nothing and toasts "(demo — nothing written)" (`:667-672`). `isLocalOnlyMarket` counts a `demo-market-` id or any `t-` or `sp-` slug as local-only, not only demo markets (`:249-252`, used at `:499`).
4. **Quote post.** Without `calloutMode`, the same composer makes a quote post: it POSTs `/api/posts` with a share line (`:213-249`).

### 6.4 Flow A3: holder thesis (text, stored as a Callout row)
1. **Holder check.** TradeViewV2's HoldersPanel (`TradeViewV2.tsx:2240`) asks GET `/api/launchpad/[mint]/thesis` whether the viewer holds the token (`:2283-2297`). The composer shows only for holders (`:2490-2526`). Text must be 3-280 characters.
2. **Post.** `postThesis` (`:2304-2339`) POSTs `/api/launchpad/[mint]/thesis` (`thesis/route.ts:71-131`; detail in §3.5):
   - rate limit (`:81`; `rateLimit.ts:174`);
   - TokenLaunch only (`:96-100`);
   - a live holding check (`:33-41`, `:102-108`);
   - `callout.create` with RESOLVED, `resolvedAt: now` and no reward (`:111-129`). So it never starts the cooldown and earns no Diamond Points (`callouts.ts:12-20`). Hearts on it still credit green diamonds to its author and to the hearter, as on any callout (`src/app/api/callouts/[id]/heart/route.ts:168-177`).
3. **After posting.** The UI shows "Thesis posted." and reloads the callouts list (`TradeViewV2.tsx:2330-2333`). The thesis is read back through by-mint and shown inline on holder rows (`:2253-2277`).
4. **Hearts.** POST `/api/callouts/[id]/heart`, applied optimistically and rolled back on refusal (`TradeViewV2.tsx:2340-2354`).

### 6.5 Flow B: left nav "Create Thesis Market" (no composer)
1. **Click.** Goes to `/launchpad?create=thesis` (`LeftSidebar.tsx:1220`; `router.push` at `:1319-1323`).
2. **Layout.** `LaunchpadPageLayout.tsx:1008-1010` sets `targetTab="thesis"` and calls `setSuggestPrediction(true)`. The param is stripped to `?tab=thesis` (`:1016`).
3. **Thesis tab.** It mounts `<PredictionMarketsPageLayout markets={liveMarkets} thesis autoSuggest={suggestPrediction}>` (`:2026-2038`). `liveMarkets` is `thesisMarkets` unless the preview-only simulator is on (`:447-456`).
4. **Hint instead of composer.** In thesis mode, `PredictionMarketsPageLayout.tsx:128-134` calls `setThesisHint(true)` instead of `setSuggestOpen`, then tells the parent it consumed the trigger.
5. **What the user sees.** A fixed toast: "A thesis market is posted from a token's trading view — open any token on the DEX and use 'Post a thesis market' under Recent callouts" (`:783-792`).
   - **The toast renders only when the board has markets.** With zero thesis markets, the early return (`:501-547`) shows "No thesis markets yet" (`:512`) with a "Post one from a token" link to `/launchpad?tab=dex` (`:520-526`), and the hint never appears.
6. **No create control.** `CreatePredictionComposer` mounts only when `!thesis` (`:538-544`, `:776-782`), and the thesis page header has no create button (`:828-832`).

### 6.6 Flow B2: "Post a thesis market" in TradeViewV2 (the only live thesis-market create)
1. **The card.** `ThesisMarketsCard` (`TradeViewV2.tsx:4613-4758`).
   - Its list comes from `useThesisMarkets(mint)` → GET `/api/launchpad/[mint]/thesis-markets` (`src/components/thesis/useThesisMarkets.ts:8-38`).
   - The "Post a thesis market" toggle (`:4667-4674`) opens an inline composer (`:4680-4737`) with:
     - a question textarea, max 200 characters (`:4685`), with the 15-character minimum checked on the client (`:4629`, `:4729`);
     - a YES/NO side;
     - opening stake presets of $10/$25/$100/$500 (`:4712`), $25 by default.
   - **There is no duration field.** A PaperBadge (`:4666`) and `PaperExplainerLine` (`:4690`) mark the stake as play money.
2. **Post.** `post()` (`:4628-4652`) sends POST `/api/launchpad/{mint}/thesis-markets` with `{question, side, stakeUsdc}` (`:4636`).
3. **Server** (`src/app/api/launchpad/[mint]/thesis-markets/route.ts:99-196`):
   1. `requireUser`, otherwise 401 (`:103-108`). An in-memory rate limit, `thesis-market:<userId>`, uses `SOCIAL_LIMITS.postCreate` = 20 per 10 min (`:109-110`; `rateLimit.ts:170`). The limiter is per server instance (`rateLimit.ts:1-19`).
   2. The mint must be 1-128 characters (`:114-116`). Zod (`:91-97`) checks the question (15-200), the side, the stake ($1-$10,000, `src/lib/prediction-markets/paperBet.ts:14-15`) and `closesInHours` (1-720, **default 72**, `:96`).
   3. The token must be known: a TokenLaunch or a `MarketToken` row, otherwise 404 `TOKEN_NOT_FOUND` (`:75-79`, `:123-125`). A demo fixture mint cannot seed one (`:27-28`). The holder thesis takes a TokenLaunch only (§6.4; `thesis/route.ts:96-100`), so an indexed external token can carry thesis markets but no holder theses. Its thesis cards link to `/launchpad?tab=dex&v2=<mint>` (`src/lib/thesisMarkets/list.ts:59-61`).
   4. Paper-bet allowance: 30 bets per hour, the seed bet included (`:128-137`; `paperBet.ts:23`). Unlike the limiter in step 1, this is a database count, so it holds across server instances (`paperBet.ts:28-36`).
   5. `closesAt = now + hours` and `resolvesAt = close + 24h` (`:138-142`).
   6. One SERIALIZABLE transaction (`:144-178`, run through `serializableTransaction`, `paperBet.ts:46-61`):
      - `predictionMarket.create` with a slug made from the question plus a random suffix, category CRYPTO, **status OPEN**, **engine AMM**, `createdById`, **`tokenMint = mint`**, and Yes/No outcomes at 0.5 (`:144-166`);
      - then `placePaperBet` with the poster's stake (`:170-176`; `paperBet.ts:88-183`). That updates outcome prices and volumes, writes snapshot rows and a `PredictionBet` row, and increments the market's volume and betCount. **No balance is debited anywhere.**
      - A slug collision (P2002) is retried, with 3 attempts in all, so at most 2 retries (`SLUG_ATTEMPTS`, `:57`; loop `:179-188`). Any other error is rethrown (`:186`), including a failed seed bet thrown as `Error(bet.code)` (`:176`), so it reaches the poster as a 500 (inferred).
   7. Returns `{ ok, marketId, markets }`, with a fresh list (`:194-195`).
4. **What the user sees.** "Market open — you seeded YES with $25 in paper (play money). It leads the timeline's discovery cards now." (`TradeViewV2.tsx:4646`). Error copy for 401, 429, VALIDATION and TOKEN_NOT_FOUND is at `:4640`.
5. **Where the new market appears:**
   - this token's card;
   - the launchpad Thesis tab (`getOpenMarkets.ts:76-99`);
   - the first For You discovery slots (`scoring.ts:558-575`). That query (`:568-573`) has no `closesAt` filter, so a thesis market past its close can still fill one of those slots while its bets fail with MARKET_PAST_CLOSE (`paperBet.ts:101-102`);
   - the trading modal's drawer (`LaunchModalPresaleDrawer.tsx:96-115`);
   - the live-room deck.
   - It is excluded from the site-wide feeds (`getOpenMarkets.ts:47-68`; `open/route.ts:93-97`).
6. **What it never has:** no wallet, no chain, **no admin approval**, no fee and **no settlement** (§4.6a).
   - Schema: `tokenMint` at `prisma/schema.prisma:2396`, added by hand SQL in `prisma/sql/2026-10-23-thesis-market-token.sql`, whose header still says "NOT YET APPLIED" (`:6`). Index at `:2516`.

### 6.7 Flow C: CreatePredictionComposer → on-chain escrow (built, unreachable in the live app)
1. **The composer** (`src/components/prediction-markets/CreatePredictionComposer.tsx:183`; dialog label "Create thesis market", `:469`) offers:
   - **Type:** Crypto price or Live/Social.
   - **Price markets:** SOL or BTC, each with a fixed Pyth feed id (`:62-79`), Above/Below, a USD threshold, and an auto-composed question (`:276-288`).
   - **Social markets:** a 12-140 character question (`:94-95`). These are blocked (`onChainCreateBlocked`, `:306`): `canSubmit` is false (`:309`), submit refuses (`:331-336`), and a panel explains why (`:537-557`).
   - **Duration:** a slider from 5 min to 7 days (`DurationSlider`, `:799-919`, mounted at `:655`; presets `:138-146`; bounds at `:54-55`; `src/lib/predictions/duration.ts:25-53`).
   - **Currency:** SOL or USDC (`:85-88`).
   - **Image:** optional, max 8 MB (`:96`, `:315-323`).
   - **Fees:** fixed at 4% platform + 1% creator (`:56-58`). The create fee is shown as a **hardcoded 0.1 SOL** (`:757`, `:1096`, `:1134`).
   - **Gate:** `canSubmit` also needs a live SOL/USD price (`:308-313`).
2. **Submit** (`:325-449`):
   - the optional image upload, POST `/api/upload/prediction-market` (`requireUser`), happens **before** signing (`:349-370`);
   - builds the `CreateMarketPayload` (interface `:150-164`; built at `:387-404`);
   - calls `onCreate(payload)` (`:409`).
   - With no `onCreate` (the `/create-preview` stub), it shows "Market ready" and closes itself (`:417-421`, `:1124-1140`).
3. **Handler, chain and mirror steps:** §5.11.
4. **Reachability:** §5.11 step 1.
   - Even if a PARIMUTUEL market were created, it would fail the Thesis-board filter (`getOpenMarkets.ts:84-93`). With `tokenMint` null it would show in `/api/prediction-markets/open`, which feeds production surfaces such as the feed's Thesis tab (`ThesisMarketsPanel.tsx:38`) and the dock's creator-audit drawer (`DockSemiExpanded.tsx:3631-3638`). It would also top up the For You discovery slots when there are fewer than three thesis markets, since that query has no escrow filter (`scoring.ts:576-582`), and it would load for deep links (`getOpenMarkets.ts:113-130`).
   - A developer comment inside `handleSubmit` says PRICE_PYTH markets have no resolve path in the app (`CreatePredictionComposer.tsx:372-386`). The user sees no such warning: the composer's only on-chain warning panel is the social-market block, which says price markets "still settle on chain, trustlessly, from a price feed" (`:537-557`, `:553-554`).

### 6.8 Flow D: Suggest plus admin moderation (SUGGESTED → OPEN or REJECTED)
1. **Suggest route.** POST `/api/prediction-markets/suggest` (`src/app/api/prediction-markets/suggest/route.ts:38-200`):
   - `requireUser`, 20 per 10 min (`:52-56`);
   - validates a 15-200 character question, a description up to 2000, a category, and closesAt/resolvesAt (`:66-138`);
   - creates a **SUGGESTED** market with Yes/No outcomes (`:149-168`).
   - **Nothing in `src` calls it** (grep). The `SuggestMarketDrawer` named in comments (`PredictionMarketManager.tsx:17`; `CreatePredictionComposer.tsx:4`) no longer exists.
2. **Admin moderation.** The "Thesis markets" card on `/admin` (`src/app/(app)/admin/page.tsx:487-493`) hosts `PredictionMarketManager`, which shows Approve/Reject on SUGGESTED rows (`PredictionMarketManager.tsx:345-363`).
   - **Approve:** `updateMany where status SUGGESTED → OPEN` (`approve/route.ts:27-30`). A market that is already OPEN is a no-op; anything else returns 409 (`:38-46`).
   - **Reject:** only if the market is SUGGESTED, has no escrow and has **no bets** (`reject/route.ts:36-44`).
   - **Admin create:** SUGGESTED, OPEN, CLOSED, RESOLVED or REJECTED, default OPEN. It cannot write PROPOSED, DISPUTED or CANCELLED (`route.ts:49-51`, `:114-210`).
   - **PATCH:** moving to REJECTED or SUGGESTED is refused when the market has bets **or** an `escrowAddress` (`[id]/route.ts:131-147`; one guard, `:136-138`). PATCH takes the same five statuses as create (`[id]/route.ts:61-63`) and refuses, with 409 STATUS_LOCKED, any change into RESOLVED or out of PROPOSED, DISPUTED, RESOLVED or CANCELLED (`:117-130`).
   - **DELETE:** refused when bets exist (`[id]/route.ts:292-301`) or the market has an escrow (`:302-318`).
3. **Consequence for thesis markets.** A thesis market always has its seed bet, so it **cannot be rejected, hidden, deleted or resolved**. Only field edits and (inferred) PATCH → CLOSED remain; `[id]/route.ts:110-147` does not block CLOSED.

### 6.9 Who writes the rows

| Writer | Row and status | Trigger |
|---|---|---|
| POST `/api/callouts` | Callout OPEN plus CalloutReward 100 | Flows A, A2 |
| POST `/api/launchpad/[mint]/thesis` | Callout RESOLVED, no reward | Flow A3 |
| POST `/api/launchpad/[mint]/thesis-markets` | PredictionMarket OPEN, AMM, `tokenMint`, plus a seed PredictionBet | Flow B2 (live) |
| POST `/api/predictions/escrow/markets` | PredictionMarket OPEN, PARIMUTUEL, `escrowAddress` | Flow C (dev-only) |
| POST `/api/prediction-markets/suggest` | PredictionMarket SUGGESTED | No UI caller |
| POST `/api/admin/prediction-markets` | PredictionMarket in SUGGESTED, OPEN, CLOSED, RESOLVED or REJECTED (default OPEN) | Admin only |

`PredictionStatus` defaults to SUGGESTED (`prisma/schema.prisma:2332`); the enum is at `:2160-2174`.

### 6.10 Demo mode on the create paths
- **Callouts:**
  - fixture subjects need the viewer's switch on (`callouts/route.ts:220-231`);
  - the `DEMO_MODE` env fills in fixture caps (`:207-210`);
  - fixtures get no follower fan-out (`:353-357`);
  - GET is seeded with fixtures when the switch is on (`:72-78`);
  - the cron runs a simulated climb with no diamonds for fixtures (`cron/resolve/route.ts:12-17`).
- **Create Callout picker:** includes demo fair launches when the switch is on (`launchpad/page.tsx:184`).
- **Thesis markets:** fixture mints are refused with TOKEN_NOT_FOUND. The reader injects no fixtures; demo only reveals simulator bets (`getOpenMarkets.ts:37-39`).
- **Dock market call:** on a local-only market (a `demo-market-` id, or any `t-` or `sp-` slug) it writes nothing, whatever the viewer's switch (`DockMarketSemiRedesign.tsx:249-252`, `:667-672`).
- **Escrow composer:** no demo branch; it is gated by network (`programs.ts:40-43`).

### 6.11 Other things Create offers (brief)
- **`/create` console** (`CreateConsole.tsx`):
  - tabs at `:116-131`; what each tab can submit is spelled out at `:723-787`;
  - NFTs on Solana: POST `/api/collections` (`:832-867`), then `createCollectionOnChain`, which creates an mpl-core collection and initializes the royalty program with one Sigma-wallet signature (`:889-913`);
  - coins on Solana: `runFairLaunchPipeline`, signed by the Sigma wallet (Gold / Big Red / Zero Capital; Bagwork not wired) (`:969-1130`), with optional `FeeShareSetup` (`:1133-1150`);
  - Robinhood coin or pre-sale hands off to `/launchpad?create=coin|presale` (`:771-783`);
  - Hybrid "404" is disabled because its contract is not deployed (`:784-787`).
- **`?create=coin`** opens `LaunchCreateInline`, a full-page Terminal composer (`LaunchpadPageLayout.tsx:997-1007`, `:1594-1607`).
- **Create Post** goes through AppShell `openCompose` to `CreatePostModal` (`AppShell.tsx:227`, `:415`).
- **Diamonds "+" menu** (listing / auction / collection), and `/diamonds?create=collection` (`src/components/diamonds/DiamondsView.tsx:250-260`).

### 6.12 Gates that pin the Create paths
- `scripts/verify-thesis-pass.ts`, part of `verify:all` (`package.json:88,93`), pins:
  - the exact embed `<PredictionMarketsPageLayout markets={liveMarkets} thesis autoSuggest={suggestPrediction}` (`:130`);
  - thesis mode's missing composer (`{!thesis && (<CreatePredictionComposer`), the "No thesis markets yet" empty state and `data-testid="thesis-create-hint"` (`:113`), which is Flow B's "no composer" behaviour (§6.5);
  - ThesisMarketsBoard's embed `<PredictionMarketsPageLayout markets={markets} thesis wide />` (`:112`);
  - the nav label `{ key: "thesis", label: "Create Thesis Market"` (`:142`);
  - the thesis-market create and the holder-thesis route (§B `:81-99`, §D `:149-164`);
  - the `/prediction-markets` → `/launchpad?tab=thesis` redirect (`:133`);
  - the resolution refusals: THESIS_MARKET in propose, challenge and arbitrate, plus the automated-resolver and cron guards (`:134`).
- `scripts/verify-nav-pass.ts`, also in `verify:all` (`package.json:80,93`), pins the desktop footer panel at HEAD: the order Create → rank bar → the Σ/tiles line (`:95`), and `createSlot={<CreateMenu />}` on the rail (`:101`). The working tree edits this gate: those checks sit at `:103` and `:112`, and a new §B2 (`:127-151`) pins Create + rank under the Perps market list (`variant="createRank"`).
- `scripts/verify-demo-gate.ts:118-125` pins the callouts routes.

---

## 7. Where callouts and thesis markets already touch or overlap (observations)

**Shared tables and links**
1. **One table, three meanings of "thesis".** `Callout` holds calls, holder theses (T3) and the optional quote text (T5). `CALLS_NOT_THESES` (a `CalloutReward` exists) is the only marker any query tests (`callouts.ts:11-20`); the holders tab and the token Thesis tab go by whether a row has a note instead (§3.2). The rows also differ: a thesis is born RESOLVED with `resolvedAt` = `createdAt` = now, while a call takes the schema default OPEN (`schema.prisma:3603`); a thesis is always TOKEN on a TokenLaunch mint, always has a 3-280 character quote, and stores the bare ticker as `subjectName` (`thesis/route.ts:28`, `:96-100`, `:110-126`). The client wire type has no `status` field (`src/components/launchpad/tradeViewV2/useTv2Tables.ts:474-492`).
2. **MARKET callouts point at PredictionMarket ids through a loose string** (`subjectId String` with no relation, `schema.prisma:3575-3579`; the index comment calls it "a loose string, not an FK", `:3622`).
   - Any engine is accepted, including token thesis markets and PARIMUTUEL escrow markets (`route.ts:237-257`).
   - Prediction code never reads or writes Callout: grep in `src/app/api/predictions`, `src/app/api/prediction-markets` and `src/lib/predictions` finds only comments.
3. **Rooms share the MARKET kind.**
   - `Stream.id` is stored as MARKET (`route.ts:258-265`).
   - `PredictionMarket.streamId` (`:2389`) is never written.
   - Profile links point room calls at `/prediction-markets?market=<streamId>` (`page.tsx:849-852`).

**Where markets show up in callout flows**
4. **Markets in callout UI.**
   - The callout picker lists thesis markets, plus any `?market=` deep-linked card, as MARKET subjects (`LaunchpadPageLayout.tsx:776-782`; §6.2 step 4).
   - The dock market semi posts calls with a side (`DockMarketSemiRedesign.tsx:675-684`).
   - MarketEngagementRow posts calls with no side, on markets and rooms (`MarketEngagementRow.tsx:808-813`).
   - by-market reads them back into `DockMarketCalloutsTab` (`DockMarketSemiRedesign.tsx:1917-2048`).
5. **Price coupling.** `marketPriceCents` is read from `PredictionOutcome.currentPrice` (`route.ts:250-257`).
   - Paper bets move that price (`paperBet.ts:126-130`).
   - Escrow markets seed it at 0.5 (`escrow/markets/route.ts:290-294`), and the bets mirror writes only pools (`escrow/bets/route.ts:296`).
   - So a call with a side on an escrow market records 50¢, unless an admin PATCH changed that outcome's price while the market had no bets (`admin/prediction-markets/[id]/route.ts:150-162`, `:223-225`). Confirmed by grep on 2026-11-29: the only writers of `currentPrice` are the create seeds (0.5, or the admin's value on admin create, `admin/prediction-markets/route.ts:22`, `:182`), paper bets (`paperBet.ts:130`), the simulator (`sim/prediction-bet/route.ts:198`, which skips escrow markets, `:93-94`) and that admin PATCH. The DB was not queried.
6. **No scoring coupling.**
   - The callout cron never prices MARKET calls (`:217-224`), so they always earn exactly the 100 base points.
   - A market's resolution or winning side never touches a callout.
   - Creating a thesis market or an escrow market creates no Callout.

**Shared surfaces**
7. **Stacked on the same token page.** `<CalloutsCard/>` (`TradeViewV2.tsx:5054`) sits directly above `<ThesisMarketsCard/>` (`:5055`), and `verify-thesis-pass.ts:115` pins that order. The thesis-market hint sends users to "'Post a thesis market' under Recent callouts" (`PredictionMarketsPageLayout.tsx:783-792`).
8. **Holder theses ride the callout pipeline.**
   - They draw as plain "Callout" bubbles (§2).
   - They appear in Recent callouts, the timeline header and the profile Call Outs list, and are hearted through the callout heart route.
   - In reverse, the holders tab maps every row that has a note by handle, so calls with quotes appear there as theses (`TradeViewV2.tsx:2260-2269`).
9. **Two kinds of "thesis text".** `Callout.quote` (T5) vs `PredictionMarket.description` (T4).
   - ThesisPeek shows the market description on cue cards (`adapters.ts:192-199`; `PredictionMarketCueCard.tsx:30-40,414`).
   - In the live-room TokenCalloutsPanel, ThesisPeek's "Call" button opens `CreateCalloutComposer` (`ContentSlot.tsx:4675-4693`, `:4809-4813`; ThesisPeek at `:4167-4297`).
10. **A shared composer and a shared data shape.**
    - `MarketQuoteComposer` serves both quote posts and calls (`calloutMode`, `MarketQuoteComposer.tsx:86`, `:213-249`).
    - Tokens enter that prediction-shaped path through `launchToPredictionShape`, with slug `t-…` (`src/lib/launchpad/launchToPredictionShape.ts:94,97`).
    - `MarketEngagementRow` picks TOKEN vs MARKET by the `t-` prefix (`MarketEngagementRow.tsx:803`).

**Parallel mechanics**
11. **Hearts and engagement run in parallel.** Callouts use `CalloutHeart`, `heartCount` and green diamonds. Markets use `MarketEngagement` (`prisma/schema.prisma:2665`; `points.ts:30-37,126`), whose six kinds include no CALL kind (`:2650-2657`).
12. **Diamonds.** `CalloutReward` feeds Diamond Points. The market columns `diamondRewardBase/PerDollar` are never paid (`getOpenMarkets.ts:364-370`).
13. **Notifications.** One CALLOUT type covers both subject kinds, linking to `/prediction-markets` or `/launchpad` (`NotificationRow.tsx:228-239`).
14. **Feeds mix the two populations.**
    - For You puts the 3 newest T2 first and tops up with T1 (`scoring.ts:558-640`).
    - The feed's "Thesis" tab shows T1 only (`ThesisMarketsPanel.tsx:38`).
    - The launchpad's Thesis tab shows T2, plus any `?market=` deep-linked market, which can be a site-wide one (`launchpad/page.tsx:99-111`).

**Gates, admin and the Task A route**
15. **The same gate pins both.** `verify-thesis-pass.ts` covers the thesis-market create (§B, `:81-99`), the holder thesis (§D, `:149-164`) and the card order (`:115`).
16. **The Task A route joins the two.**
    - It defines perps theses as escrow price markets matched by `pythFeedId`, plus MARKET callouts on them (`src/app/api/perps/theses/route.ts:32-37`, `:52-73` with the feed match at `:56-59`, `:77-92`, working tree). Its `VISIBLE` list (`:39`) leaves out CANCELLED as well as SUGGESTED and REJECTED.
    - Its bubble placement copies Tv2Chart (`thesisBubbles.ts:1-6`).
    - Only the escrow create mirror writes `pythFeedId` (`markets/route.ts:283-286`; confirmed by grep), and production cannot create escrow markets. So it returns nothing for real users today. The calls' recorded prices are the 0.5 seed, which the route does not show (§8.8).
17. **Admin naming.** The admin card titled "Thesis markets" moderates every PredictionMarket row (`admin/page.tsx:487-493`; `PredictionMarketManager.tsx:233`).

---

## 8. Gaps and inconsistencies

### 8.1 Chart bubbles
1. **Bubbles from real rows lack `isReal`** (`useTv2Series.ts:215-236`). So the popover opened from a chart bubble disables the profile link for real callers (`CalloutDetailModal.tsx:271`). The Recent callouts card sets `isReal:true` (`TradeViewV2.tsx:4583`).
2. **Thesis text never shows on a bubble.** `quote`/`note` is not mapped into `ChartCallout` (`useTv2Series.ts:215-236`). by-mint has no `CALLS_NOT_THESES` filter (`by-mint/route.ts:83-87`), so holder theses (`thesis/route.ts:111-129`) render as plain "Callout" bubbles that look identical to calls.
3. **Four "multiples" can disagree:**
   - the hover card divides CLOSE by the candle high (`Tv2Chart.tsx:621-623`), while its own called-at figure prefers `calledAtMcUsd` (`:732-738`);
   - the popover uses `calledAtMcUsd ?? candle high` (`:549`);
   - Recent callouts uses the API's live cap / `calledAtMarketCapUsd` (`by-mint/route.ts:137-138`);
   - `CalloutsList` ignores the API's multiple and divides the host's `launch.marketCapUsd` by `calledAtMcUsd` (`CalloutsList.tsx:146-151`).
4. **The popover ignores `positionKnown`.** It prints "No open position — call only." for every real row (`CalloutDetailModal.tsx:531-534`), while the hover card says "Position not tracked" (`Tv2Chart.tsx:750-754`).
5. **The popover's social actions show success but save nothing.**
   - The heart bumps the client PTS bonus and a localStorage cooldown, but never POSTs `/api/callouts/[id]/heart` and never takes the bonus back (`CalloutDetailModal.tsx:207-227`; `DiamondRewards.tsx:431,446`).
   - Repost and Quote are local state (`:229-248`).
   - The real `heartCount` is not passed in, so counts are blank for real rows (`:100-107,201-203`).
6. **The popover is centered, not anchored to the bubble.** `anchorX/anchorY` are always 0 and unused (`Tv2Chart.tsx:553-554`; `TradeViewV2.tsx:4601-4602`; `CalloutDetailModal.tsx:281`), despite the comments (`:3-5,33-34`).
7. **Placement is by candle index, not time.**
   - The chart uses a synthetic hourly axis (`Tv2Chart.tsx:406-408`), and call times are interpolated linearly (`useTv2Series.ts:208-209`).
   - The chart route emits one bucket per trade when trades ≤ points (`chart/route.ts:301`).
   - So on low-activity tokens a bubble can land on a candle that does not contain the call (inferred).
8. **Recent calls on quiet tokens are dropped** if they fall after the last bucket or before the first bucket's end time (`useTv2Series.ts:207`; `chart/route.ts:341,351`) (inferred).
9. **Only the 24 newest callouts can become bubbles.** `useTv2Callouts` sends no limit (`useTv2Tables.ts:549`), so by-mint's default of 24 applies (`by-mint/route.ts:44`), even on the 1Y range.
10. **New calls and theses do not appear until a remount (inferred):**
    - the header Call submit does not reload callouts (`TradeViewV2.tsx:692-712`);
    - the HoldersPanel reload refreshes only its own hook instance (`:2333`);
    - `useJson` never polls (`useTv2Tables.ts:122-146`).
11. **Bubbles go stale vertically after a %/log scale toggle or a price-axis drag (inferred).** `reposition()` is tied only to time-range changes, resize and data (`Tv2Chart.tsx:350-358,400-451`), not to the scale-mode effect (`:482-493`).
12. **The 240 px hover card can spill past the chart edges (inferred).** It has no viewport or edge clamping (`Tv2Chart.tsx:680`), and the overlay root does not clip (`:559`).
13. **Inside TradeViewV2, the procedural fixture is gated by token identity, not by the viewer's switch** (`TradeViewV2.tsx:1775,1785-1786`). Only the dev-only `/trade-view-v2` page renders that token (`src/app/trade-view-v2/page.tsx:29`, `:51`; the mappers set each token's own mint, `entryToTv2Token.ts:102-103`, `fakeLaunchToTv2Token.ts:61-62`), so the risk there is low. The dock differs: `DockTokenChartCard` calls the same exported `tv2DemoSeries` with the viewer's demo switch whenever the indexer has no series (`DockSemiExpanded.tsx:2569-2578`; export note at `TradeViewV2.tsx:1407-1413`). Those series carry `generateChartCallouts`' invented callouts (`TradeViewV2.tsx:1398`, `:1424`), hidden only by `showBubbles:false` (`DockSemiExpanded.tsx:2597`).
14. **The bubble layer cannot be reused as a component:**
    - it is inline JSX plus state (`Tv2Chart.tsx:163-166,183-219,614-776`);
    - it needs `Tv2TokenProvider` (`tokenContext.tsx:93`) and TradeViewV2 helpers (`Tv2Chart.tsx:35-45`);
    - it uses market-cap "K" formatting;
    - the popover body is built around market cap.
15. **Max AI interplay.**
    - The provider starts enabled before localStorage is read (`MaxAiProvider.tsx:57-77`), so bubbles may hide and then reappear on mount (inferred).
    - On perps, the overlays dropdown exists only when Max AI is subscribed and enabled (HEAD `PerpsTab.tsx:1569`, working tree `:1579`; HEAD `ChartConfidenceChips.tsx:62`). On the meme chart, turning Max AI on hides bubbles (`MaxAiTv2Embed.tsx:55-73`). The two behave in opposite directions.
16. **At HEAD the overlay store remembers only entries switched OFF** (`store.ts:52,79-87,111`; `overlayTypes.ts:13-14`). An entry that defaults to off cannot be expressed without changing those semantics. The Task A edit (working tree) changes exactly this.
17. **Two copies of the row mapper.** `useTv2Callouts` inlines one (`useTv2Tables.ts:551-581`) next to `toCalloutRows` (`:497-525`), contrary to its own "one mapper" note (`:532-535`).
18. **Trade-mark snapping uses the synthetic step.** It applies the 3600 s step to real millisecond fill times (`Tv2Chart.tsx:226-239`), so a fill lands "N hours from the right edge" whatever the range (inferred).
19. **TokenTradingView's callout wiring is dead** (§2.1): `TokenTradingView.tsx:292-329` vs `:449-455`; the popover at `:489-498` is unreachable; `chartCallouts.ts:4-5` points at the wrong file.
20. **No verify script pins chart-bubble behaviour.** `verify-thesis-pass.ts:115,154-158` pins only the cards and the thesis route.

### 8.2 Callout data
1. **Calls and theses are told apart only by "has a CalloutReward row"** (`callouts.ts:20`).
   - by-mint (`by-mint/route.ts:85`) and the profile tab (`profile/[username]/page.tsx:403-406`) do not filter, and the wire has no `isThesis` flag.
   - by-mint does send `status` (`by-mint/route.ts:148`), and a thesis is born RESOLVED (`thesis/route.ts:124-125`), but the client's response type drops it (`useTv2Tables.ts:474-492`); a call also turns RESOLVED at 7 days or 50x (`cron/resolve/route.ts:265-272`).
   - So theses render as calls: in chart bubbles, Recent callouts, the "CALLED AT" timeline header, and the profile list with a "resolved" chip.
   - And calls with quotes render as theses in the holders tab (`TradeViewV2.tsx:2260-2269`).
2. **Only one surface posts MARKET side and price** (`DockMarketSemiRedesign.tsx:675-684`). `MarketEngagementRow.tsx:808-813` and `CreateCalloutComposer.tsx:132-137` post MARKET calls with no side, so most market calls have no side in by-market and in the in-flight perps route.
3. **Calls on escrow markets record 50¢.** Escrow outcomes are seeded at 0.5 (`escrow/markets/route.ts:293-294`), and POST `/api/callouts` reads that column (`route.ts:250-257`). Paper bets and the simulator refuse escrow markets (`paperBet.ts:98-99`; `sim/prediction-bet/route.ts:93-94`, `:164-165`), and the bets mirror writes only pools (`escrow/bets/route.ts:293-306`). Admin PATCH can still edit an escrow market's outcome prices, but only while it has no bets (`admin/prediction-markets/[id]/route.ts:150-162`, `:218-256`), so after the first mirrored bet nothing moves the seed (writers listed in §7.5).
4. **MARKET calls never earn more than the 100 base points** (`cron/resolve/route.ts:217-224`). "Return since" is client display only (`DockMarketSemiRedesign.tsx:2025-2045`). Market resolution never touches callouts.
5. **Live rooms are stored as MARKET with `Stream.id`** (`route.ts:258-265`; `LiveSpacesGrid.tsx:81-86`; `findings.ts:903`). The profile link then points at `/prediction-markets?market=<streamId>` (`page.tsx:849-852`), and the notification bell links to `/prediction-markets`.
6. **No SQL creates `marketSide` or `marketPriceCents`;** they appear only in `schema.prisma:3592-3593`. The live DB was not checked, and every insert writes them (`route.ts:320-322`).
7. **`subjectName` is free client text.**
   - Up to 160 characters (`route.ts:32`), never derived from the row the route already reads.
   - It is still shown in notifications (`NotificationRow.tsx:232-234`), on the leaderboard (`bestSubjectName`) and in the climb toast.
   - Its meaning varies by writer: the token name in most places, the ticker for theses (`thesis/route.ts:116`), the market question or room title for MARKET.
8. **External-token calls (MarketToken) always get baseline 0** (`route.ts:192-211`; `MarketToken.marketCapUsd` exists, `schema.prisma:5339`). They never climb and show a null multiple.
9. **by-mint rejects Robinhood and external tokens.** Its `MINT_RE` (`by-mint/route.ts:42`) rejects Robinhood 0x launch mints (`evm/record/route.ts:511-512`) and chain:address keys with 400 `BAD_MINT`. `CalloutTimelineHeader` skips them in advance (`CalloutTimelineHeader.tsx:93`, `:123`).
10. **The popover heart is local only** (`CalloutDetailModal.tsx:207-227`). Its comment saying Callout stores no heart aggregate (`:95-99`) is stale (`heartCount`, `schema.prisma:3607-3611`). The live-room and holder-thesis hearts do persist (`ContentSlot.tsx:4115-4117`; `TradeViewV2.tsx:2340-2354`). The live-room heart also calls `rewards.rewardFromHeart` (`ContentSlot.tsx:4092-4109`), which adds to the footer's client-side `bonus` on top of its server `points` (`DiamondRewards.tsx:18-20`, `:431`, `:446`), while the server credits `greenDiamonds` (`[id]/heart/route.ts:168-177`). So the footer shows that saved heart's reward in a different currency (inferred).
11. **`CalloutsList` with the demo switch on shows mock callouts for every token, real ones included,** and skips the real read (`CalloutsList.tsx:120-138`). That contradicts by-mint's rule that a real mint is never mixed with fixtures.
12. **Notifications carry no `subjectId`** (`notifications/route.ts:77-79`), so CALLOUT bells cannot deep-link to the called token or market (`NotificationRow.tsx:235-238`).
13. **`fanoutCallout` is fire-and-forget** (`route.ts:353-357`). On serverless it may be cut off before it finishes (inferred, unverified).
14. **POST `/api/callouts` has no `rateLimit()`.** It accepts MARKET calls on CLOSED or RESOLVED markets (`route.ts:247`) and on any Stream row (`route.ts:259-264`). Audit finding F073 is recorded as fixed (`findings.ts:1267-1268`); its note says the cooldown read and insert moved into one transaction behind a per-user advisory lock (`:1273`). Its description and evidence (`:1269-1272`) still describe the code before that fix, and their "no rateLimit()" part still holds.
15. **The dock market semi's Call drawer does not pre-check the shared cooldown** (it does not import `useCalloutCooldownRemaining`), so the user only finds out from the 429 (`:685-688`). Separately, `DockSemiExpanded.tsx:1479-1498` closes without a success toast.
16. **Fixture-subject calls still write the 100-point base row** (`route.ts:311-327`). Display totals exclude it through fixture-id filters (`points.ts:515-523`; `points-leaderboard.ts:63-67`), but the ledger keeps the rows.
17. **Comments disagree on who can use the demo switch.** They say "admin only" (`route.ts:349-350`; `leaderboard/route.ts:73`; `demoMode.ts:17-19`), but the code honours it for any signed-in viewer on a DEMO_MODE build (`demoModeServer.ts:8-13`, `:34-35`).
18. **A ContentSlot comment is wrong about the timeline.** It says a call "lands on the timeline through POST /api/callouts" (`ContentSlot.tsx:4362-4366`), but that route creates no Post. Calls reach the timeline only through notifications and the `CalloutTimelineHeader` join on existing posts.
19. **Two TokenLaunch reads skip `ROBINHOOD_NETWORK_FILTER`:** the GET feed's (`route.ts:117-129`) and the POST baseline read (`:198-203`). The cron applies it (`cron/resolve/route.ts:109-121`). Minor and inferred.

### 8.3 Thesis markets
1. **The two "Thesis" tabs read different sets, joined by one hand-off.** The feed tab reads `/open` with `tokenMint` null (`ThesisMarketsPanel.tsx:38`; `open/route.ts:97`). The launchpad tab reads `getThesisMarketCards` with `tokenMint` set (`launchpad/page.tsx:99`), plus a `?market=` deep-linked card, which can be a site-wide market (`:100-111`). A Bet tap on the feed tab sends exactly that deep link (`ThesisMarketsPanel.tsx:130-132` → `/prediction-markets?market=` → `/launchpad?tab=thesis&market=`, `src/app/(app)/prediction-markets/page.tsx:40-42`), so the tapped site-wide market then shows first on the launchpad tab.
2. **Never resolved.** Bets stay OPEN forever, with no win/loss record even in paper terms (`thesis-markets/route.ts:30-31`; `getOpenMarkets.ts:86-87`; `service.ts:378`; `service.ts:160`, inferred).
3. **No place to bet on the token page itself (inferred).** `ThesisMarketsBoard.tsx:44-54` → `PredictionMarketCueCard.tsx:127-136` → `list.ts:59-61` sends you back to the same page. The comment describing hover-to-prep and quick buy (`TradeViewV2.tsx:4606-4612`) is stale.
4. **Every market gets 72 h.** The composer sends no `closesInHours` (`TradeViewV2.tsx:4636`), so all markets use the default (`thesis-markets/route.ts:96`). `resolvesAt` is never used (`:141-142`). There is no moderation, no holder gate, and no realtime broadcast (the bet route has one, `bet/route.ts:183-212`).
5. **Unremovable.** The seed bet blocks reject, hide and delete, and resolution returns 400 (§6.8).
6. **Play money with no balance.** `placePaperBet` debits nothing (`paperBet.ts:88-183`). Stakes are limited only to $1-$10k per bet (`paperBet.ts:14-15`) and 30 paper bets per user per hour (`:20-23`). That cap is a database count of the last hour's bets with no `depositTxHash` (`recentPaperBetCount`, `:28-36`), checked by the create route (`thesis-markets/route.ts:128`) and the bet route (`bet/route.ts:110-111`). Only the create route's separate in-memory limiter, 20 per 10 min (`thesis-markets/route.ts:109`; `rateLimit.ts:170`), is per server instance (`rateLimit.ts:1-19`).
7. **For You can show past-close markets (inferred).** Neither discovery query has a `closesAt`/`stillOpen` filter (the three newest thesis markets, `scoring.ts:568-573`; the site-wide fill, `:576-582`), and paper markets never leave OPEN, so their Bet buttons fail with 409 `MARKET_PAST_CLOSE` (`paperBet.ts:101-102`; `bet/route.ts:164`).
8. **Escrow bet amounts can show as dollars (inferred).** `getOpenMarkets.loadMarketCards` includes escrow bets in previews (`getOpenMarkets.ts:156-169`), unlike `/open` (`route.ts:123-125`). Escrow `stakeUsdc` holds whole SOL or USDC tokens (`escrow/bets/route.ts:37-39`, `:224`, `:279`), so a deep link through `getMarketCardByRef` (`getOpenMarkets.ts:113-130`) would show a SOL market's stakes, in SOL, as dollars; USDC stakes already equal dollars.
9. **The production bet ticket (dock semi) shows no "Paper" label (inferred).** Its `$` drawer mounts `MarketBetTicket` (`DockMarketSemiRedesign.tsx:1574-1596`, defined at `:1661`), not `InlineTrade` as the header comment (`:25`) and the mount comment (`:1568`) say; `InlineTrade` is the component that carries a PaperBadge (`PredictionPageRightRail.tsx:789`). In this file the word appears only in header comments (`:25`, `:30`), and the wide embed passes `hidePaper={wide}` to its cards (`PredictionMarketsPageLayout.tsx:769`). The token page, by contrast, shows a PaperBadge (`TradeViewV2.tsx:4666`).
10. **Unused columns.** Admin diamond-reward settings are never paid and are hidden on cards (`getOpenMarkets.ts:364-370`). `conditionId` (`schema.prisma:2314`, no reference in `src/`) and `streamId` (`:2389`, no writer; grep) are never written, so markets that originate in a room do not exist, and live-room pins are client-only state.
11. **Status drift.** PROPOSED and DISPUTED are never written (schema `:2165-2171`). CLOSED is written only through the admin routes, whose enums allow SUGGESTED, OPEN, CLOSED, RESOLVED and REJECTED (admin `route.ts:49-51`; `[id]/route.ts:61-63`). Admin create writes the status as given (`route.ts:160`), and the admin form offers all five (`PredictionMarketManager.tsx:101-106`, `:669-680`), so an admin can create a market already RESOLVED, outside the resolution flow. PATCH refuses any change into RESOLVED, or out of PROPOSED, DISPUTED, RESOLVED or CANCELLED, with 409 `STATUS_LOCKED` (`[id]/route.ts:117-130`). ARBITRATION (a `resolutionState`) is never written.
12. **Dispute bonds are bookkeeping only** (schema `:2519-2531`; `challenge/route.ts:151-161`).
13. **The resolution UI is reachable in production only through the dock's creator-audit drawer (inferred from code, not run).**
    - `MarketResolutionPanel` mounts inside the exported `InlineTrade` (`PredictionPageRightRail.tsx:668`): at `:724` in the parimutuel branch and `:829` in the paper branch. It makes the propose, arbitrate and challenge calls itself (`MarketResolutionPanel.tsx:202`, `:234`, `:257`) and shows "No settlement" for thesis markets (`:287-309`).
    - The audit drawer of the dock token semi (`DockSemiExpanded.tsx:7470-7482`, toggled at `:6665`) and of the dock market semi (`DockMarketSemiRedesign.tsx:1506-1519`) lists the creator's "Open predictions" (`DockSemiExpanded.tsx:4467`), read from `/api/prediction-markets/open` and filtered to the creator's handle (`:3631-3638`). A market's detail there renders `InlineTrade` (`:4007`).
    - The other hosts cannot open in the wide production embed. The rail, and the `ExpandedMarketModal` it opens (`PredictionMarketsPageLayout.tsx:492`), register only when not wide (`:477`). `MarketViewV2` opens from the deep-link effect, which returns early when wide (`:242`), from a card click only when not wide (`:650-654`), or from `onExpand` (`:397`), which `DockMarketSemiRedesign` accepts but never calls (`DockMarketSemiRedesign.tsx:472-480`).
    - The admin pages have no propose or arbitrate UI (grep of `src/app/(app)/admin`).
14. **The simulator keeps its own copy of the AMM math** (`sim/prediction-bet/route.ts:25-28`), which can drift from `placePaperBet`.
15. **The `tokenMint` SQL header says "NOT YET APPLIED"** (`prisma/sql/2026-10-23-thesis-market-token.sql:6`). If the live DB lacks the column, every PredictionMarket read fails with P2022. Not checked.

### 8.4 Escrow contract and mirrors
1. **The production UI cannot create an escrow market** (§5.11 step 1).
2. **The app has no PRICE_PYTH resolve path.** There is no crank, `ParimutuelResolveControl` is neutered, `useEscrow.resolve` has no callers, and the cron excludes escrow markets (§5.12).
3. **Nothing POSTs the resolve mirror.** So the DB stays OPEN/UNRESOLVED, the claim button never renders (`LivePredictionCard.tsx:306,1233-1245`), and the claim mirror's gate would refuse with `NOT_PROPOSED` (`policy.ts:198-204`).
4. **Anyone can void any PRICE_PYTH market once `resolves_at` passes.**
   - Any Pyth read error voids the market, including a junk account owned by the wrong program (`pyth.rs:85-89`; `Err(_) => None` at `lib.rs:353`, then the void at `:376-387`).
   - The crank scope lists contract changes C1-C6, each needing a founder yes (`docs/pyth-crank-scope-2026-11-14.md:105-115`): C1-C4 "yes needed", C5 (an on-chain feed allowlist) "recommended yes", C6 optional. P1 is "C1–C5 plus tests" (`:128`). Its §8 gives recommended answers in brackets (`:161-172`); whether they are still open is inferred.
5. **Host and Community markets make the creator an oracle with no bond** (`lib.rs:188,356-373`).
   - The app refuses to mirror them (`markets/route.ts:166-175`), but they can still be created directly on chain.
   - There is no `void_expired`. An Open market that is never resolved cannot be closed (`lib.rs:600-607`), so a host market whose creator walks away locks its funds.
6. **`close_market` gaps.**
   - It forfeits unclaimed SOL winnings to the platform after 90 days (`lib.rs:579-611`).
   - It refuses USDC markets (`:635-638`), so USDC vault dust and rent can never be reclaimed.
   - Position and vault rent are never returned.
   - No TypeScript builder exists for `close_market` or `update_config`.
7. **Fee bps can change after a market opens.**
   - The program reads them at resolve, not at create (`lib.rs:391-392`), so `update_config` can reprice open markets (cap 10%).
   - The UI hardcodes 400/100 bps and the 0.1 SOL create fee (`CreatePredictionComposer.tsx:56-58,757,1096,1134`) instead of reading Config.
8. **`Config.authority` can never be rotated** (`lib.rs:83-127`). It is a plain keypair that is also the upgrade authority (`state.rs:62-73`). The Pyth feed allowlist exists only in the UI (`lib.rs:152-154`).
9. **Pyth reader gaps.**
   - `verification_level` is not checked, and the discriminator is skipped (`pyth.rs:91-99`).
   - The layout has not been checked against Pyth's 2026-08-26 Core upgrade; the crank scope leaves that to a P0 decode test (`docs/pyth-crank-scope-2026-11-14.md:125`, `:149`).
   - The same doc leaves unverified who owns an update posted after that upgrade (`:97-99`). If it is no longer `rec5EK…`, the owner check (`pyth.rs:85-89`) fails and `lib.rs:353` turns that into a void, so every PRICE_PYTH resolve would void (inferred).
   - There are no PricePyth tests; only the HOST path was exercised on devnet (`scripts/escrow-e2e.ts:106-118`).
10. **The create mirror stores no create-tx hash** (`markets/route.ts:82-83,256`). A paid market can be left with no DB row. `events.rs:5-6` claims an indexer that does not exist.
11. **Market-id race (inferred).** The PDA comes from a client-side read of `market_count` (`useEscrow.ts:190-206`), with no retry.
12. **Escrow `stakeUsdc` holds whole SOL or USDC tokens** (`bets/route.ts:37-39`, `:224`, `:279`). For USDC markets that equals dollars; for SOL markets it contradicts the schema's "USD-equivalent" comment (`schema.prisma:2696-2698`). `/open` leaves escrow markets out of its previews to compensate (`open/route.ts:118-125`), and its comment there calls the stake "lamports-scale", which it is not (`:118-120`).
13. **Devnet only.** `isEscrowConfigured()` is false on mainnet unless `NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID_MAINNET` is set (`programs.ts:40-43`). Which cluster production points at cannot be checked read-only.
14. **Conflicts with the CLAUDE.md display fiction.** Escrow bets debit SOL or USDC directly, with no backend swap to USDC (`useEscrow.ts:218-248`; `ParimutuelBetSheet.tsx:148-152`). The user also pays gas and priority fees directly (`useEscrow.ts:108-119`).
15. **Escrow cards keep Bet buttons after `closes_at` (inferred).** `canBet` ignores close time (`LivePredictionCard.tsx:476-477`), and `stillOpen` keeps escrow markets in the feed (`getOpenMarkets.ts:104-106`). Those bets then fail on chain with `MarketClosed` (6006).
16. **The program header is stale.** It still says "FIRST DRAFT — for review/audit, NOT yet built/tested" (`lib.rs:9-22`), but the program was deployed to devnet on 2026-09-29, byte-identical to the local build (`docs/deploy-vanity-devnet.md:3-12`, `:29-37`), and run end to end with `scripts/escrow-e2e.ts` (`:58`). `Cargo.toml:24` and `pyth.rs:5` still name an anchor-0.30.1 toolchain, while `Cargo.toml:20` pins 0.31.1. The authority is a single keypair (item 8).

### 8.5 Create flow
1. **"Create Thesis Market" opens no composer**, and its hint renders only when the board is not empty (`PredictionMarketsPageLayout.tsx:128-134`, `:783-792`; early return at `:501-547`). `scripts/verify-thesis-pass.ts:113` pins this: no composer in thesis mode, the "No thesis markets yet" empty state and `data-testid="thesis-create-hint"`.
2. **On-chain create is unreachable** (§5.11). `/create-preview` mounts the composer with no `onCreate`, so it is a stub (`CreateSurfacesPreview.tsx:205`). The dev-only `/token-pages-preview/terminal-markets` passes no `thesis` and no `autoSuggest` (`page.tsx:26`), so its wired composer opens only from the empty-board "Suggest a market" button (`PredictionMarketsPageLayout.tsx:501`, `:528-535`).
3. **A PARIMUTUEL market would not appear on the Thesis board** (`getOpenMarkets.ts:84-93`). It would appear in `/open` (`open/route.ts:97`), which feeds the feed's Thesis tab (`ThesisMarketsPanel.tsx:38`) and the dock's creator-audit list (`DockSemiExpanded.tsx:3631-3638`); in the For You fill when fewer than three thesis markets are open (`scoring.ts:576-582`, no escrow filter); and through a `?market=` deep link (`getOpenMarkets.ts:113-130`; `launchpad/page.tsx:100-111`).
4. **The escrow defaults to devnet** (`programs.ts:22-43`), and PRICE_PYTH has no resolver in the app. Only a developer comment inside the submit handler says so (`CreatePredictionComposer.tsx:372-386`); the form shows no such warning for price markets, and its only on-chain warning panel is the social-market block (`:537-557`).
5. **The create fee is hardcoded at 0.1 SOL** (`:757,1096,1134`), while the real charge is `Config.create_fee_lamports` (`lib.rs:165-177`), which `programs.ts:450` decodes but the UI never reads.
6. **Moderation exists for SUGGESTED rows, but no user-facing UI creates them** (`approve/route.ts:27-30`; `reject/route.ts:36-44`; `PredictionMarketManager.tsx:345-363`). Only the admin create form can, through its Status select (`PredictionMarketManager.tsx:669-680`; POST at `:604-608`).
   - The copy still says "Use Suggest a market" (`CreatePredictionComposer.tsx:333`, `:552`).
   - The "Suggest a market" button (`PredictionMarketsPageLayout.tsx:528-535`) opens that same composer (`:538-544`). It renders only on an empty board outside thesis mode (`:501`, `:519-536`).
7. **User thesis markets skip moderation, then cannot be removed** (§6.8).
8. **The `/admin` card and its API give wrong guidance.**
   - A JSX comment on the card says a user-created market is an on-chain parimutuel escrow that the card can reject after the fact (`admin/page.tsx:470-486`); the visible subtitle offers "Review, edit and reject markets" as post-hoc moderation (`:489`). The real user path creates paper AMM thesis markets (§6.6), and neither kind can be rejected: reject needs SUGGESTED, no escrow and no bets (`reject/route.ts:36-44`), and PATCH refuses to hide a market with bets or an escrow account, in one guard (`holdsMoney`, `[id]/route.ts:131-147`).
   - The admin API's refusals advise voiding "through the resolution flow" (`[id]/route.ts:143`, `:297`, `:314`; `reject/route.ts:63`). That flow refuses a DB void for on-chain markets (`policy.ts:299-313`) and any proposal on a thesis market (400 `THESIS_MARKET`, `resolution/propose/route.ts:97-99`).
9. **The picker is narrower than the route.**
   - The picker lists Sigma FAIR_LAUNCH tokens (LIVE/GRADUATED, top 100; `launchpad/page.tsx:115-130`) and the page's `thesisMarkets` array (`LaunchpadPageLayout.tsx:760-784`, MARKET entries at `:776-782`). That array holds the open token thesis markets (`launchpad/page.tsx:99`) plus any `?market=` deep-linked card, which can be a site-wide or past-close market (`:100-111`). Presales are emptied while `PRESALES_SURFACED` is false (`:189`).
   - POST accepts external tokens, any moderated market and rooms (`callouts/route.ts:232-266`).
10. **The Dashboard tile overpromises.** It reads "Create and resolve markets on your token" (`DashboardPanels.tsx:2171`), but it only links to the board, and thesis markets never resolve.
11. **The `CreateSurfacesPreview` descriptions are stale** (`:51-52`, `:72-74`). `LaunchpadPageLayout.tsx:985-990` has the same staleness: it says `?create=callout` lands on the board with "no subject-less composer" and `?create=prediction` opens a "suggest-market drawer", while the effect opens the `CreateCalloutComposer` picker (`:1011-1013`) and, for thesis or prediction, only sets the hint trigger (`:1008-1010`).
12. **Mobile has no Create menu** (`MobileNavDrawer.tsx:299-300`). The bottom nav offers Post only.
13. **Context for Task B.** At HEAD, the Perps market-list view renders no footer (`LeftSidebar.tsx:1003`, `:643-650`). The Task B edits change this (§8.8).

### 8.6 Records, naming and stale docs
1. **"Thesis" names six things** (§4.1).
2. **The escrow program id is recorded two ways:**
   - `j5SS…`: `lib.rs:40`; `Anchor.toml:20` (localnet), `:135` (devnet) and `:156-159` (the 2026-09-29 deploy note); `escrow/programs.ts:23`; `docs/deploy-vanity-devnet.md:12`;
   - `5a18DpSi…`: `programIds.ts:25`; `duration.ts:36`.
3. **Duration notes conflict.**
   - Three program comments say the deployed build still enforces 24 h (`constants.rs:8-13`; `lib.rs:129-135`; `errors.rs:9-12`); two add that `duration.ts` keeps `DEPLOYED_MAX_DURATION_SEC` at 86_400 (`constants.rs:11-13`; `lib.rs:133-134`). `CreatePredictionComposer.tsx:135-137` says the program still caps at 24 h.
   - `duration.ts` says the opposite: the two ceilings have agreed at 7 days since 2026-08-30, with `DEPLOYED_MAX_DURATION_SEC = 604_800` (`duration.ts:14-19`, `:30-47`). The source max is 604,800 s (`constants.rs:14-15`).
   - Only the spec, at the repo root, states 24 h as the bound (`ESCROW_PROGRAM_SPEC.md:24`).
   - The last commit touching `programs/prediction-escrow/` is `886108bf` (2026-09-29, git log), the day of the byte-identical devnet deploy (`docs/deploy-vanity-devnet.md:3`, `:29-37`), which points to the 7-day reading (inferred). The crank scope still lists comparing the deployed .so with source as a P0 step (`docs/pyth-crank-scope-2026-11-14.md:122`).
4. **Stale references:**
   - the `/open` header about demo fixtures (`route.ts:23-25`);
   - mentions of a `/prediction-markets/<slug>` page that does not exist (`thesis-markets/route.ts:25-26`; schema `:2304-2305`);
   - `ThesisMarketsBoard` is exported but never mounted (grep; only `ThesisMarketList` from the same file is imported, `TradeViewV2.tsx:150`, `DecksDrawer.tsx:107`). `scripts/verify-thesis-pass.ts:112` pins its `<PredictionMarketsPageLayout markets={markets} thesis wide />`, so removing it turns that gate red;
   - the prediction cron comment says "minute-granular" (`predictions/cron/resolve/route.ts:105-107`), but it runs every 5 minutes (`vercel.json:59-62`);
   - `verifyTx.ts:52-57` says `mirrorEscrowBet` gives up after about 3.6 s and never retries a 4xx, but `mirrorBet.ts:26-43` retries `TX_NOT_FOUND` and the other not-yet-visible codes for up to 6 attempts, about 18 s;
   - `ParimutuelActions.tsx:183-185` says resolution "now runs through propose → challenge → arbitrate", but escrow markets are excluded from the DB void (`policy.ts:299-313`) and skipped by the prediction cron (`predictions/cron/resolve/route.ts:73`, `:162`).
5. **The admin card titled "Thesis markets" moderates every PredictionMarket row** (`admin/page.tsx:487-493`; `PredictionMarketManager.tsx:233`).
6. **`SuggestMarketDrawer` is named in comments but no longer exists** (`PredictionMarketManager.tsx:17`; `CreatePredictionComposer.tsx:4`).

### 8.7 Gates that any merge will turn red
These fail by design when the area changes:
- `scripts/verify-thesis-pass.ts` (in `verify:all`, `package.json:88`, `:93`):
  - `:112` ThesisMarketsBoard's `<PredictionMarketsPageLayout markets={markets} thesis wide />`, so removing the unmounted board turns it red;
  - `:113` thesis mode has no composer (`{!thesis && (<CreatePredictionComposer`), plus "No thesis markets yet" and `data-testid="thesis-create-hint"`;
  - `:115` `<CalloutsCard />` then `<ThesisMarketsCard />`, plus the card's composer;
  - `:130` the thesis-mode embed in LaunchpadPageLayout;
  - `:133` the `/prediction-markets` → `/launchpad?tab=thesis` redirect;
  - `:134` the `THESIS_MARKET` refusals in propose, challenge and arbitrate, the resolver's guard and the cron's two `tokenMint: null` filters;
  - `:142` the "Create Thesis Market" nav label (checked at `:144`);
  - `:149-164` §D, the holder thesis.
- `scripts/verify-demo-gate.ts`: `:118-125` (direct `DEMO_MODE` reads allowed in `callouts/route.ts` and the callout cron), `:552` (`ActivityBubbles demo={false}`), `:671-678` (the simulated curve prices only fixture subjects).
- `scripts/verify-token-profile.ts:88` (the token profile's Thesis tab: the dev's write-up plus only the dev's noted callouts).
- `scripts/verify-nav-pass.ts`, at HEAD: `:95` (the footer panel order, Create → rank bar → the Σ/tiles line), `:101` (`createSlot={<CreateMenu />}` in the desktop rail footer) and `:104-109` (the tile order, Callout leaderboard first). The working tree already edits this gate: the same checks sit at `:103`, `:112` and `:115-120`, and a new §B2 (`:127-151`) pins the Perps rail (§8.8). One check already fails at HEAD: the rail-width check (HEAD `:122`, working tree `:160`) expects `const navCollapsed = navChoice ?? !navWide;`, while `LeftSidebar.tsx:383` reads `const navCollapsed = perps.active …` at HEAD, on `main` and in the working tree. **Spot check** (2026-11-29): the working-tree gate runs 21 passed, 1 failed, and this is the one failure.
- Escrow program gates: `scripts/verify-client-ordinals.ts:170-173`, `:439-458` checks the builders against `target/idl/prediction_escrow.json`; `scripts/verify-caller-accounts.ts:86-90`, `:161-162` requires that IDL and judges callers against it (in `verify:all`, `package.json:72`, `:93`); `scripts/verify-deployed-programs.sh:111` and `scripts/test-localnet.sh:212` also list the program.

There are no unit or e2e tests for callouts, no prediction-escrow tests, and no escrow checks in `verify-fee-invariants.ts`.

### 8.8 Task A/B work (ships with this map, not part of the existing system)
**Task A: "Thesis bubbles" on the perps chart.**
- Files: new `src/app/api/perps/theses/route.ts`, `src/features/perps/thesisBubbles.ts`, `thesisBubbles.check.ts` and `ThesisBubblesLayer.tsx`. Working-tree `overlayTypes.ts` adds `{ key: "theses", label: "Thesis bubbles", defaultOn: false }`, and `store.ts` now keeps each entry's chosen state, so an entry that defaults to off can be turned on (§8.1 item 16).
- **Source.** Escrow price markets on the coin's Pyth feed, BTC and SOL only (`PERP_FEEDS` with its doc comment, `route.ts:32-37`), plus the MARKET callouts on them (`:77-92`). The market query (`:52-73`) matches `pythFeedId` with or without `0x` (`:56-59`) and keeps only `VISIBLE` statuses (`:39`), which leave out CANCELLED as well as SUGGESTED and REJECTED, although its comment names only those two.
  - Only the escrow create mirror writes `pythFeedId` (`escrow/markets/route.ts:283`), and production cannot create escrow markets (§5.11). So the overlay is empty for real users today.
  - On 2026-11-29 the dev server's database returned `{"coin":"BTC","items":[]}`.
- **Prices.** Escrow outcomes keep their 0.5 seed (§7.5), so a call with a side on one records 50¢. The route shows the side without a price on pari-mutuel markets (`route.ts:112-125`).
- **Mount.** Working-tree `PerpsTab.tsx` imports `ThesisBubblesLayer` (`:117`) and mounts it next to `ConfidenceOverlayLayer` inside the subscriber-only `analysisOverlay` (`:1570-1578`). The overlays menu itself renders only for Max AI subscribers with Max AI on (`:1579`; HEAD `ChartConfidenceChips.tsx:62`).

**Task B: the Perps rail.**
- Files: working-tree `MarketList.tsx`, `PerpsTab.tsx`, `LeftSidebar.tsx` and `AccountSwitcherFooter.tsx`. The gate `scripts/verify-nav-pass.ts` is modified too: its §B checks now anchor on the panel mount (`:108-112`), and a new §B2 pins the Perps rail (`:127-151`).
- **Token bubble.** In the rail, every token row sits in one bubble (`MarketList.tsx:298`, `data-perps-token-bubble`). ADA, XMR, PAXG, SUI and kPEPE are pinned at its foot (`BUBBLE_COINS`, `:96`; group at `:352`). A typed search still searches every market (`:213-219`).
- **Create and rank.** Under the list, the nav footer's Create button and rank bar render with no container of their own (`LeftSidebar.tsx:653-671`, `data-perps-create-rank`; `AccountSwitcherFooter` `variant="createRank"`, `:1092-1101`). This replaces the HEAD fact that the market-list view has no footer (E1c).

None of these were reviewed as part of the existing system.

### 8.9 Spot checks: line numbers
1. **LeftSidebar and AccountSwitcherFooter, HEAD vs working tree.**
   - HEAD: `CREATE_OPTIONS` at `LeftSidebar.tsx:1218-1222`, `{!perpsMarkets && (` at `:1003`, `createSlot` at `:1047`, `router.push` at `:1319`; AccountSwitcherFooter `{createSlot}` at `:1104`.
   - Working tree: each of those four LeftSidebar lines moves by +23, to `:1241`, `:1026`, `:1070` and `:1342`.
   - In the working tree, Task B adds a second `createSlot={<CreateMenu />}` (`LeftSidebar.tsx:661`) and a `createRank` branch whose `{createSlot}` is at `AccountSwitcherFooter.tsx:1099` (the panel's moves to `:1114`). So the HEAD-only fact that the Perps market-list view has no Create button (E1c) is changed by the Task B work (§8.8).
2. **DashboardPanels lines.** The Creator tools tiles Thesis markets, Callouts and Launch a token sit at `DashboardPanels.tsx:2171`, `:2172` and `:2174`; `:2170` is "Go live".