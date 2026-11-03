# The DEX board with demo mode off: trace and minimal fix (2026-11-03)

**Design only. Nothing is implemented.**

- **Code:** `de3e773c`.
- **How it was checked:** I traced it by hand. Four agents then each tried to refute one part of the trace, and a fifth independently looked for paths I had missed. A second set of four reviewed the draft fix: which checks it would break, what else it touches, what false claims remain, and whether it can be smaller. A third round (revision 2, after your note that diamond accrual is by design) checked every diamond promise on these paths against what the server credits. Four skeptics were told to find the server credit that would make each promise honest, and a fifth listed every credit path in the repo. §3a holds the result.
- **Not seen:** beta, a production build, or a populated board in a browser. The local row counts are snapshots from 2026-11-03 and are not beta's.
- **Abbreviations:**
  - DS = `src/components/launchpad/DexScreener.tsx`
  - DSD = `src/components/launchpad/dexScreenerData.ts`
  - UDR = `src/components/launchpad/useDexRows.ts`
  - LPL = `src/components/launchpad/LaunchpadPageLayout.tsx`
  - MT = `src/app/api/market-tokens/route.ts`
  - SEMI = `src/components/dock/DockSemiExpanded.tsx`
  - TV2 = `src/components/launchpad/tradeViewV2/TradeViewV2.tsx`

## 1. The answer

No path fetches live data from DexScreener. The board and everything else that shows its rows read `GET /api/market-tokens`. That route reads the `MarketToken` table and nothing else (MT:96-126). DexScreener is called only by the sync job, which runs every 5 minutes (`vercel.json:56-57` → `src/lib/marketTokens/sync.ts`). The board also loads token logos straight from DexScreener's image servers.

"Demo mode off" means two different things here, and they produce different boards:

| Build | What the DEX tab shows |
|---|---|
| **Production** (`NEXT_PUBLIC_DEMO_MODE` unset) | The placeholder "DEX screener coming online" (LPL:1688-1699). The same stored rows still reach production users through the rails above the tab, the header ⭐ watchlist and `?v2=` links. |
| **Beta** (`NEXT_PUBLIC_DEMO_MODE=1`, the viewer's switch off) | The board, with stored rows only: no demo rows mixed in (UDR:192-193). Each row's figures are whatever DexScreener said the last time the sync saw that token. |
| **Local dev build**, flag off | The placeholder, unless `NEXT_PUBLIC_TERMINAL_DATA_SOURCE=mock`; then the beta board (LPL:1672). |

The tab's gate reads the **build** flag, not the viewer's switch (LPL:1670-1672). Every input to it is fixed when the app is built, so nothing at runtime can flip it. The comment above the gate still says the rows are "fabricated … with a no-op Instant Buy" (LPL:1663-1669; also :236-238). That stopped being true when the rows went real; `scripts/verify-demo-gate.ts:150-153` now records the gate as "a feature toggle: the DexScreener tab shows REAL market-token rows".

The poll runs across the whole app. The header's watchlist calls `useDexRows` on every signed-in page (`src/components/chrome/TopBarContext.tsx:409-429`, :477; `src/components/nav/AppShell.tsx:331`). So both reads (`/api/market-tokens`, about 347 KB per poll locally, and `/api/launchpad/live`) repeat every 30 seconds in any visible tab, on production too, behind the placeholder.

## 2. The trace, from route to render

1. **Route.** The left-nav DEX link goes to `/launchpad` (`LeftSidebar.tsx:215-218`). The page defaults to the `trending` tab (`src/app/(app)/launchpad/page.tsx:59-74`). LPL turns `trending` into `dex` (LPL:271-273, :286-289). Signed-out visitors are sent to /login (`src/app/(app)/layout.tsx`).
2. **Gate** (LPL:1670-1672): `DEMO_MODE || forceDexScreener || (development && !isLiveTerminal)`. Only `/trenches-preview` passes `forceDexScreener`, and that route exists only in development. If the gate is false, the placeholder renders.
3. **Store** (UDR). One shared store, polling every 30 s while the tab is visible. It reads `/api/market-tokens` (UDR:112-115) and `/api/launchpad/live`, the top 100 Sigma launches, joined to the market rows by address (UDR:86-101). With the viewer's switch off it returns the stored rows only (UDR:192-193).
4. **Route** (MT). It reads `MarketToken`, all rows up to a 5,000-row guard. It sets `stale` from the newest row's `lastSyncedAt` alone: older than 20 minutes, or no rows (MT:37, :130-134). One fresh row therefore marks the whole board fresh. It sends each row's `lastSyncedAt` (MT:170) and the newest sync time (MT:173). The client reads neither.
5. **Mapper** (DSD:259-370). Each row becomes a `DexRow`:
   - Its `mint` is `chain:address` (DSD:282), including rows Sigma launched.
   - Unknown price, market cap, liquidity, 24h change and transaction count become 0 (`orZero`, DSD:171). The function's own comment says it is never used for a price or a market cap (DSD:169-170).
   - `diamonds: 0` is fixed (DSD:363).
   - `bucket` is `new` or `mid` by pair age, never `graduated` (DSD:322).
   - `phase: "live"` and `creator: ""` are fixed (DSD:290-292).
6. **Render** (DS:2787-3271). The page states, in order:
   - loading;
   - "Couldn't load the market feed." with Retry, when the read failed and there are no rows;
   - "No tokens match…", when the list is empty (DS:3199-3208);
   - otherwise the rows, with a line above them when the route said stale or the last poll failed: "Prices may be delayed." whatever the age, or "Couldn't refresh — showing the last good prices." (DS:3215-3235).
7. **Row click** → the small token panel (`openDexSemi`, LPL:1004-1007; panel at LPL:1906-1926) → ⤢ → the full token view at `?v2=` (LPL:681-688).

**Why most rows are old.** Each sync run refreshes only the tokens returned that run by its 34 fixed searches and DexScreener's paid boost list (`src/lib/marketTokens/dexscreener.ts:199-218`, :490-506). Locally that is about 99 rows written per run, against about 390 stored. A stored row the run does not return keeps its old figures until a 7-day prune. That prune runs only when a run wrote at least 20 rows and started every planned call (sync.ts:83, :90, :330-341). In a run that does not meet that bar, nothing is pruned, so a row can be older than 7 days.

Locally at 03:26: 284 of 384 listed rows were older than 20 minutes, 282 older than 1 hour, and 238 older than 24 hours. Meanwhile the route reported `stale:false`.

## 3. Each path: Buy, the 24h label, the badges

| | Beta board (switch off) | Production (placeholder) | The small token panel and the full token view |
|---|---|---|---|
| **Buy** | **Looks real, never trades.** Tap 1 arms on every row with no check: yellow, bolt, glow, and the hover text "Confirm — the next tap spends $X" (DS:1906-1909, :2293-2318). Tap 2 runs the chain check, which refuses every `chain:address` mint with "has no tradable mint address — nothing was charged." (DS:1946-1959; `tradeChainGuard.ts:76-79`). The buy call (DS:1990-1991) is never reached, Sigma launches included. A fee breakdown still opens on hover (DS:1821-1829, :2283). | No board Buy. | **Same.** The panel's bolt arms on tap 1 when Quick Buy is on and refuses on tap 2 (SEMI:5937-5990). Its $ button opens the trade panel, and so does the full view (TV2:4256): Buy, Sell, presets and MAX, which can send a wallet with no SOL to "Add Solana" and refuse only at submit (TV2:2957-2960, :3236-3246; `useTokenTrade.ts:77`, :94). Production reaches the full view through the rails, the header ⭐ and `?v2=`. |
| **24h** | **Last-seen figures, not the last 24 hours.** The "24h" and "Vol 24h" headers (DS:3152-3165) show DexScreener's 24-hour figures as of that row's last sync; nothing is recomputed. A row up to 7 days old (or older; see §2) looks exactly like a fresh one. "+0.0%" in green means unknown, not flat. | Rails, ⭐ and the full view print the same stored figures with no age, and "$0" or "+0.0%" for unknowns (DSD:293-296). | The panel's MCap · Price · 24h strip repeats them with no age. The figures are also cached at click time for the rest of the session (LPL:459-467). |
| **Diamond badges** | Checked one by one in §3a. **Backed by the server:** the rocket. **Not backed:** the star's "earn a diamond" (DS:234-235, :1879-1891), and "Top 10 — 2× Diamonds on buys" on a paid boost (DS:1625; `PurchaseDexBoostsModal.tsx:366`, :414, :702). "◆ 0" is true on external rows: no creator exists to credit. | **Not backed:** the rail cards' star ("earn a diamond") and ♥; the ♥ is saved but never credited (`TrendingRailCard.tsx:207-282`). | **Not backed:** on any external or graduated pair, the full view's bar flies 9,950 milestone diamonds every time it opens (TV2:966; `BondingBar.tsx:163`, :186; `BondingCurveBar.tsx:215`, :311-322; `HeaderActionRow.tsx:220-229`). Likes "sends a Diamond to you and the creator" but writes nothing (`HeaderActionRow.tsx:314-332`). See §3a. |
| **Bonding-curve badges** | On the row, the graduation square is drawn only on Sigma rows (DS:846-875), and there are none today. Even on one it would always say "Still filling its bonding curve.": the join drops the `phase` that `/api/launchpad/live` already sends (`serialize.ts:178-198`; DSD:200-224). | — | **The small panel draws a curve on tokens that have none.** It draws the green bar on every subject that is not a presale, at min(100, market cap ÷ $69K) (SEMI:6932-6939; `clip-studio.ts:211-213`), so cbBTC shows 100 %, with milestone "+N 💎" bursts. The full view already shows ATH, not a curve, for external pairs (pinned by `verify-trading-modal.ts:114-115`). |

Other false claims on these paths:
- The pair square says "◎ Pairs with SOL" on every external row (DS:909-930; DSD:225). Its chain badge, on the same row, names the real quote.
- `SigmaOriginBadge` says "Liquidity is locked and burned." with no data behind it (DS:1648). It shows only on Sigma rows, so on no rows today.
- On a row the panel treats as external, its chat seat and 📣 Call still show (SEMI:6445-6519, :6983-7015). By the review's reading, not mine, chat falls back to this device's storage, so messages reach no one.
- The alert bell in the panel and in the full view arms alerts the alert sweep never checks for a `chain:address` mint (review finding; not re-read).

## 3a. Diamonds: what the UI promises against what the server credits

You said diamond accrual is by design: points accrue on the server per trade, creators earn from buys and sells on their tokens, and the bar is optimistic UI for entering the Vault. This section flags only cases where the promise and the server disagree.

**Two balances, both shown with the diamond glyph.**

- **Computed points** (`src/lib/points.ts`). Recomputed from stored rows on every read. They include:
  - trading rewards: floor(0.2 per $1 of buys + 0.05 per $1 of sells) on `TokenTrade` rows from the user's own wallets (:62-67, :508-541);
  - rockets (:286-316);
  - engagement and callout rewards;
  - ×2 for subscribers to an organization tier.

  The footer's "PTS" pill shows these points plus a browser-only bonus (`AccountSwitcherFooter.tsx:215-248`). It links to /leaderboard.
- **Stored `User.greenDiamonds`.** This is the only balance the Vault spends (`/api/diamonds/vault/scan/route.ts:70-72`, :181-182) and auctions lock. The header shows it (`SigmaTopBar.tsx:308`, :393). Only three things increase it: bounty hearts, callout hearts (both through `src/lib/diamonds/credit.ts`) and admin grants. Refunds return a user's own spend.

**The disconnect underneath the rest:** nothing turns computed points into Vault diamonds. Trades, rockets, likes, stars and milestones never add to the stored balance. Every write of it was searched in `src/`, `scripts/` and `prisma/`, triggers included. The schema comment expects "whale balances from trading rewards" in it (`prisma/schema.prisma:123-124`), and no code makes that write. So today, a diamond earned by trading cannot be spent in the Vault. The Vault itself is honest about its own balance: it shows the stored figure and adds neither points nor the bonus.

| What the UI says, on these paths | What the server does | Disconnect? |
|---|---|---|
| Rocket: +1 to you; +1 to the creator when Sigma launched the token (DS:1840-1867) | `DexRocket` row → +1 point each, capped per day (`points.ts:286-316`). The client takes the +1 back when the server refuses it. | **No.** It is backed in points. The file `prisma/sql/2026-10-24-dex-rocket.sql:5` says that SQL is "NOT YET APPLIED". Until it runs, the POST answers 503 and the client takes the +1 back, which is honest. Whether beta has applied it is unverified. |
| Trade: you earn diamonds | Bonding-curve trades are written to `TokenTrade` and earn points at the rate above. | **Partly.** (a) Trades after graduation are written to `DexSwap` (`scripts/sigma-indexer.ts:897`), which `points.ts` never reads, so they earn 0. Yet the panel's plate prints "+floor(usd × 0.2)" and "diamonds credit once the trade indexes" (SEMI:6112-6150). (b) The animation is a flat +1, or +2 when boosted, while the server pays 10 for the default $50 buy and 0 for a $3 one (DS:1915; SEMI:5900-5911). The footer corrects itself on the next refresh. (c) External pairs earn nothing, but no board row can trade. |
| Buy: a diamond flies to the creator, and the row's ◆ "visibly gains the reward" (DS:1918, :1929-1931; `DiamondRewards.tsx:414-419`: "the creator's real credit is server-side") | No rule credits a creator points or diamonds for trades on their token. The trading term reads only the trader's wallet (`points.ts:516-541`, :833-857). What creators earn from trades is the fee split's creator leg, paid in the paired asset. | **Yes**, if creators are meant to earn diamonds from trades: the server has no such path. If you meant the fee leg, the flight shows the wrong currency (D8). |
| Bonding bar milestones: +50 … +6,900 into "Diamond rewards" (`BondingBar.tsx:10-12`, "credits it"; `BondingCurveBar.tsx:13-16`, "the creator is rewarded") | No route, library, program or contract credits a milestone, a market-cap mark or graduation. The graduation cron only records a timestamp. The header counter is component state, never sent, read back or reversed (`HeaderActionRow.tsx:216-230`). | **Yes.** Optimistic UI needs a server write to settle against, and there is none. On an external or graduated pair the bar starts at 0 and fires all seven milestones (9,950) every time the view opens. On those tokens no curve exists. The flight also goes to the viewer's own counter, while the comments say the creator is paid. `TokenTradingView.tsx:943-952` hides the bar once a token graduates; TV2's ATH branch dropped that guard. |
| "Top 10 — 2× Diamonds on buys"; the paid boost modal promises the same | The only 2× on the server is the subscriber multiplier (`subscriptionPerks.ts`). Rank is worked out in the browser (`useDexBoosts.ts:277-283`). | **Yes**, on a product people pay SOL for. |
| Star: "earn a diamond" (board, rails, panel) | The star is saved in the browser only. Neither balance has a rule for it. | **Yes.** |
| ♥ on rail cards and the panel (`useCardEngagement.tsx`) | `POST /api/cue-hearts` stores a `CueHeart` row that nothing credits in either balance. | **Yes.** The heart is saved; the diamond is not. |
| Full view, Likes: "sends a Diamond to you and the creator" | Local state only; no request (`HeaderActionRow.tsx:204`, :309-332). | **Yes.** Fix: send it to `/api/dex-rockets`, which already credits both sides. |
| "◆ N diamond reward points" on a row | External rows have no creator to credit, so 0 is true. On a Sigma row the chip never loads the creator's real rocket credits. | **No**, on today's rows. The draft's "hide ◆" is withdrawn. |
| "📣 Called! +100 Diamond Points" | `CalloutReward` 100 points (`/api/callouts/route.ts:208`, :264-266) | **No.** |

Elsewhere, off this path (review findings, not re-read):
- prediction cards say "Earn N diamonds for betting", and no bet path credits it;
- a resolved Vault scan in the live-room drawer adds +1 to the footer's points while the scan has debited the stored balance;
- the full view's callout popover says "Tap to earn a diamond", but its button never calls the route that pays.

## 4. The minimal change

The aim is no false control, no old figure shown as current, and no badge without data behind it. It needs no SQL, no program change and no change to MT, so MT's three other readers (`TopGainersModule.tsx:106`, `useWorkspaceTokens.ts:249`, UDR) keep their contract.

### A. The board (beta)

**A1. Buy tells the truth before the tap.**
- `canBuy = solanaTradeBlock(launch.mint, launch.ticker) === null && h.sigma.configured`. Write it as a plain call at render, not inside `useMemo`: that form makes `verify-indexer.mjs:1667-1674` demand throw-style refusals. Keep tap 2's existing guard exactly (indexer §6c, :1645-1703).
- When `!canBuy`, which is every row today:
  - The chip never arms.
  - There is no fee popover.
  - There is no "next tap spends" title.
- **Recommended:** leave an empty placeholder in the Buy slot (the action grid keeps its four columns, DS:166) and show one line in the rows area beside the stale banner, not in the nav row or header (`verify-dex-droplet.ts:150`, :186, :202): "Trading from this board isn't live yet. Open a row to see the token."
- **Alternative:** a disabled "No buy" chip on every row, and no line. (D1)
- Keep the `tradeFee` call itself; three checks pin it (`verify-badges.ts:350`, `verify-usd-surfaces.mjs:845-864`, `verify-bigred.mjs:1157-1167`).

**A2. Every old figure shows its age.**
- DSD keeps `lastSyncedAt?: string | null`. It is optional because demo rows and the test helper in `verify-dex-pass.ts:69-95` have none; missing means fresh. The build type-checks `scripts/` too.
- Compute age at render, refreshing on a 60 s tick. Computed in the mapper, a failed poll keeps the old rows and the age would stop counting during exactly the outage it exists for.
- A row last synced more than 20 minutes ago (the route's own limit, MT:37) shows "as of 4d" in ink-400 or lighter.
- The mark goes inside the Price cell:
  - not as a new grid cell;
  - not between Age and the change cells (`verify-dex-pass.ts:196`);
  - not after Liquidity (`verify-dex-droplet.ts:153-157`).
- **The banner** shows whenever any listed row is past the limit: "N of M pairs not updated in the last 20 min — oldest 4d." Keep the demo-only sentence as its own branch (`verify-dex-pass.ts:187`).
- **The empty feed:** check `allRows.length === 0` before the search and filter branches, and say "No market data yet — the feed is empty or down." Every first visit has the $3K market-cap filter on, so today an empty feed reads "try widening the ranges".
- **Not done:** figures are not hidden and rows are not re-sorted. Hiding stale figures would blank about two-thirds of the board locally and push it below the roughly 100 fresh rows. That is the stale-row re-sort you kept as your decision (D2).

**A3. Unknown means "—".**
- Remove `orZero` from the DexRow fields only: price, 24h change, market cap, transaction count and liquidity (DSD:323, :327, :331, :333, :355).
- Keep 24h volume as it is; the sync never stores a null one (`dexscreener.ts:401-402`).
- Keep `orZero` on the row's token record (DSD:293-296). Other surfaces read those fields as plain numbers; the panel calls `l.change24h.toFixed`.
- Widen `fmtUsd` and `fmtPrice` to accept `number | null`. `fmtUsd` already prints "—" for a missing value; `fmtPrice` would crash on null.
- Keep the literal `{fmtUsd(row.liquidityUsd)}`: the merge-blocking check finds the Liquidity cell by that exact text.
- Sorting and filters:
  - Trending: treat a missing liquidity as 0 (`?? 0`).
  - Top Gainers: unknowns sort last (DSD:823 today parks them at 0 %).
  - Any active filter bound drops a row whose figure is unknown, which is what happens today.
- Correct `orZero`'s comment, and change the check at `verify-dex-7d.ts:137` deliberately.

**A4. Diamond promises match the server** (§3a; only the "Yes" rows).
- **The star:** it toggles the watchlist and nothing else. No flight, no ◆ bump, no footer +1, no "earn a diamond" title or aria-label. Change the check at `verify-dex-pass.ts:149` deliberately. The alternative is to save stars on the server with a points rule (D11).
- **The 2× line:** remove "2× Diamonds" (DS:1625; `PurchaseDexBoostsModal.tsx:366`, :414, :702) until the server pays it. Paying it is a points rule keyed to the boost rank at trade time (D9).
- **Unchanged:**
  - the ◆ cell: 0 is true on external rows;
  - the rocket: backed;
  - the rocket's creator-side lines (`verify-dex-pass.ts:156`; `verify-dex-rockets.ts:137-138`).

**A5.** On external rows, the pair square becomes the existing blank square. Leave `pairUsdc` in the type, because a test row sets it.

**A6.** Delete "Liquidity is locked and burned.", unless you confirm it is true (D6).

### B. The panel and the full token view (beta through the board; production through the rails, ⭐ and `?v2=`)

**B1. The small panel.**
- `armBolt` and `toggleSwap` refuse with the existing `sayBolt` message before arming or opening. They use the panel's own tap-2 test: demo lookup, then `solanaTradeBlock`, then `venue.configured`.
- Buy/Sell hide on the same test.
- No change to the shared action bar, the trade panel or the preset row (`verify-trading-modal.ts:128-130` pins it). Tap 2's guard stays.

**B2. The small panel on an external token.**
- No curve bar: `!isAggregated &&`, the same pattern that already hides ⇄ (SEMI:7024).
- The chat seat uses the existing "No community chat" state.
- 📣 Call is hidden like ⇄.

**B3. The full token view.**
- (i) When `solanaTradeBlock(TOKEN.mint)` refuses, show a disabled ticket with the reason in place of the trade panel (at TV2:4256). The trade panel itself is untouched.
- (ii) In ATH mode, pass `fliers={false}` and `milestoneBursts={false}`, as `LiveTopBar` already does. An external or graduated pair has no curve, so no milestone exists to celebrate. Milestones on a live Sigma curve stay as they are until D10 settles whether they pay.
- (iii) Likes: send the tap to `POST /api/dex-rockets` (recommended), which credits you and a Sigma creator +1 point each, as the board's rocket does. The alternative is to drop "sends a Diamond" and the flight.
- (iv) The alert bell refuses on a `chain:address` mint, as the panel already does for external tokens (SEMI:1807).

**B4. The rails above the board** (also on the feed, profile and communities pages): the rail star's "earn a diamond" and the diamond flights on the rail's and panel's ♥. These are the communities design's M4 edit to the rail card and the flag it adds to the card engagement hook. Land them there first, the order the 11-02 pass required, or fold them in here (D5).

### C. The production placeholder

Rewrite the copy at LPL:1688-1699. It no longer gives the "DevNet" reason; proposed: "The DEX board isn't open on this build yet." Also rewrite the old comment at :1663-1669. Leave the `DEMO_MODE ||` line exactly as it is (`verify-demo-gate.ts:150-153`). Writing `DEMO_MODE` in the new copy would also trip that check.

### Checks

- **`verify-dex-droplet`** is the only check that runs in CI and in `npm run build`. Nothing above touches what it reads:
  - the Liquidity literal stays;
  - no grid cell is added;
  - the Buy line sits in the rows area;
  - the action grid keeps its four cells.
- **Changed on purpose** (local checks):
  - `verify-dex-7d.ts:137`, the 24h `orZero` text;
  - `verify-dex-pass.ts:149`, the star's aria-label.
- **Must stay green:**
  - indexer §6c;
  - the fee-call checks in badges, usd-surfaces and bigred;
  - demo-gate: no `DEMO_MODE` in DS, and only the one allowed shape in SEMI;
  - trading-modal's preset row;
  - the rocket's creator lines.
- **`verify-fee-invariants` §4c** reads none of these files. New copy must not say "cashback".
- **Already failing:** a review agent found `verify-bigred.mjs` failing 2 checks at `de3e773c`: "16 routes under a [mint] segment (expected exactly 13)". It is unrelated to this change.

Sizes: A is S–M, B is M, C is XS.

## 5. Left out on purpose

### No effect until a Sigma launch can be a board row

No Sigma launch can be a board row today. Sigma's Solana programs run on devnet, which DexScreener does not list, and whether a Robinhood mainnet launch could be listed is unverified.

- **Carrying the join's `phase`** would fix the graduation square, the profile card's status and the panel's bar on Sigma rows. Two cautions:
  - `bucket: "graduated"` would move the fee popover to the DEX tier. At $15M or more that tier is the large one, but the program always charges the standard tier because `large_cap` is hard-set false (`fees.ts:690-701`). The popover would then show a wrong fee.
  - The join's `creator` is a wallet address or "anon", not a handle. Do not copy it into `launch.creator`.
- **The real mint for Post, Quote Post, ⇄ repost, the Liquidity teardrop and the bell.** Today all of them fail on a Sigma row with LAUNCH_NOT_FOUND or an empty pool.
- **GlobeBadge.** It says "Not launched on Sigma" whenever the join misses: a failed read, or a token outside the top 100.
- **SigmaProfileCard's Follow** changes only local state.
- **Taking back the rocket's +1 past 100 a day.** A person reaches that only after rocketing 100 different tokens in one day.

### Not fixed by this change

- **The rows stay old.** About three-quarters of rows would carry an "as of" mark locally. The fix is F1 from the 11-02 DEX design: the sync re-reads stored rows by address, oldest first, with a cap per run. It is server-only, needs no SQL, and makes figures fresh instead of merely labelled (D3).
- **The other surfaces that read the row's token record:**
  - the header ⭐;
  - the bottom-bar watchlist;
  - the rail cards;
  - the full view's header;
  - the panel's strip.

  They still show stored figures with no age, and "$0" or "+0.0%". On production these are the only places these rows appear (D4).
- **Click-time figures** stay cached in the panel and the full view for the session.
- **The app-wide 30 s poll** keeps running behind the placeholder.
- **The ⋮ menu's two "coming soon" items** remain, as does the full view's "Add liquidity — coming soon".
- **Diamond gaps beyond the board (§3a):**
  - post-graduation trades earn 0 points, while the panel's plate says they will credit;
  - the flat +1 per buy against the server's 0.2 per $1;
  - the creator's flight on a buy;
  - trade points never reaching the Vault.

  Each waits on D8–D10 and D12.
- **"Join community"** links to `/c/<chain:address>`.

## 6. Decisions for you

- **D1.** On rows that cannot trade: an empty Buy slot plus one line (recommended), or a disabled "No buy" chip on every row.
- **D2.** Old figures: mark their age (recommended, the minimal option), or hide window figures past a limit, which blanks and sinks about two-thirds of the board until F1. Limit: 20 minutes, the route's own (recommended).
- **D3.** Go-ahead for F1, the sync re-reading stored rows. It is the only change that makes figures fresh rather than labelled.
- **D4.** Whether the other surfaces in §5 (⭐, bottom bar, rail cards, the full view's header, the panel's strip) are in this change. In means carrying the age on the token record and marking it at those read sites.
- **D5.** The rails' diamond claims: through communities M4 first (keeps the 11-02 order), or in this change.
- **D6.** Is "Liquidity is locked and burned." true for Sigma pools? Keep it, or delete it.
- **D7.** Production: keep the placeholder, or render the board once A and B have landed. The gate's stated reason, made-up rows, no longer holds; rendering means changing the demo-gate check on purpose.
- **D8.** Should creators earn diamonds from buys and sells on their tokens? If yes, that is a new points rule joining `TokenTrade` to the launch's creator. If you meant the fee leg, the purchase flight should stop going to the creator.
- **D9.** "2× Diamonds on buys" for top-10 boosts: build the server rule, which needs the rank at trade time because points are recomputed over a token's whole history, or remove the line.
- **D10.** Bonding-curve milestones on a live Sigma curve: build a server credit (once per token and milestone, to the creator, the viewer or holders; you choose), or show them as celebration only, with no diamond count.
- **D11.** Stars and the ♥ on cards: add points rules for them (gated and capped like rockets), or drop their diamond copy and flight.
- **D12.** Should trade points (and rockets) be spendable in the Vault? The schema comment says trading rewards land in the Vault balance, and no code writes them there. Either add the credit through `credit.ts`, or label the footer's figure as points so it does not read as Vault currency.
- **D13.** Count `DexSwap` (post-graduation trades) in the trading term, or stop the panel's plate from promising diamonds on those trades.

## 7. How this relates to the 11-02 DEX design

This refines M1–M3 of `docs/surface-skill-dex-2026-11-02.md`:

| Item | What changes from 11-02 |
|---|---|
| **M1** | Gains B3(i), the full view's trade panel, which 11-02 left out under Q2. Production reaches that view. The predicate is simpler, and it must be a plain call. |
| **M2** | Becomes one 20-minute limit, computed at render, with the mark in the Price cell. 11-02 also proposed renaming "Age" to "Pair age", which changes `verify-dex-pass.ts:195`; that rename is optional here. |
| **M3** | Gains the blank pair square, the deleted "locked and burned" line and the full view's milestone and Likes fixes (B3 ii–iii). It drops the creator mapping, the rocket-cap revoke and, after revision 2, hiding the ◆ cell (0 is true on external rows). Diamond items now follow §3a's server check. |

New since 11-02:
- the two diamond balances and the missing write from points into the Vault (§3a);
- creators getting no diamonds from trades;
- post-graduation trades earning 0;
- the full view's 9,950 milestone diamonds;
- its Likes;
- the panel's chat and Call on external tokens;
- the app-wide poll;
- production users meeting these rows through the rails, ⭐ and `?v2=`;
- the join dropping `phase`, and the fee-tier caution that comes with it;
- GlobeBadge's negative claim;
- the bigred check already failing.
