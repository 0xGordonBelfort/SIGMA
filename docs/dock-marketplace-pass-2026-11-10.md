# Dock cycling + Diamond Marketplace — UI/UX pass (2026-11-10)

Worktree: `/Users/maxgains/SIGMA/.claude/worktrees/dock-marketplace-pass` (origin/main 2d8e01f4). All paths below are relative to it. This note is read-only audit output; no code was changed. "Demo" means the beta header demo switch (`DEMO_MODE`), which beta runs with. A surface marked "fixture-only" disappears when the switch is OFF. Verifier corrections are already folded into the rows. One trade-area claim was refuted and dropped, and so was the holdings privacy finding (G17), because a founder decision covers it (`api/marketplace/holdings/[handle]/route.ts:16-22`).

---

## 0. TL;DR

- **The dock holds one anonymous ReactNode** (`DockUxContext.tsx:72-78,144`). It has no kind, no id and no history, and the module picker is CSS-hidden while a surface is up (`AppShell.tsx:770-779`). Today nothing lets you cycle between surfaces.
- **Each surface kind has only one or two entry points:**
  - Thesis-market semi: only `/launchpad?tab=thesis` (`PredictionMarketsPageLayout.tsx:330`).
  - NFT semi: only `/preview?view=collection` (`CollectionPreviewClient.tsx:6824,6979`).
  - Pre-sale semi: only by accident (`PRESALES_SURFACED=false`, `presaleSurface.ts:13`).
- **Recommended cycler is "history-stack" with grafts.** It adds a 28px rail inside labelled `DockTakeoverFrame`s and on DockStation's module view, tracks the slot by node identity, and mounts one `DockSurfaceDriver` outside the rail. The new `useOpenMarketSemi` opens markets. Empty kinds show an empty card instead of a dead chip. Phase 1 changes none of the existing writers.
- **No thesis fixtures exist anywhere** (`getOpenMarkets.ts:116-120` uses `demo` only to filter bets). The market chip needs an empty state whether demo is ON or OFF.
- **The dock's "Thesis Markets" module never shows a thesis market.** It reads `tokenMint:null` rows (`open/route.ts:95`). Its YES/NO redirect throws away `?market=` (`prediction-markets/page.tsx:29-35`), even though the Terminal would honour it (`LaunchpadPageLayout.tsx:1757`).
- **Browse → mint → trade breaks at the item grid.**
  - `/collections/[slug]` tiles are inert `<article>`s (`CollectionItemGrid.tsx:182-219`).
  - Expanding an item shows a *fixture* NFT (`NftDetailPreviewClient.tsx:185-199`).
  - Collection NFTs have no secondary buy, list, offer or auction anywhere in production.
- **Minting has several dead ends.**
  - A Diamonds-priced collection mints free (`mint/quote/route.ts:71`).
  - Picking Solana with no wallet connected creates a permanently chainless row (`CreateConsole.tsx:702`).
  - Robinhood is offered but cannot mint (`CreateConsole.tsx:192`).
  - Minted pieces never show unless traits were generated, and no UI generates them (`CollectionItemGrid.tsx:162`).
  - Solana `Mint.itemIndex` is ignored, so minted items show no owner (`items.ts:215-235`).
- **The Collections tab only partly works.**
  - The header search does nothing on it (`DiamondsView.tsx:506`).
  - Below 1200px only the 6 newest collections can be reached (`MarketplaceCollectionsLanding.tsx:1177`).
  - The hero puts the minted count under "Listed" and an always-null 24h volume under "Total volume" (`:1103-1105`).
  - With demo ON, real rows get a forced verified seal (`:1100`).
- **Diamonds trading has false-success and dead-control paths.**
  - The demo "List" reports success but creates nothing (`DiamondSellForm.tsx:53-56`).
  - A real Vault win cannot be listed when the on-chain flag is off (`DiamondListModal.tsx:63-67`).
  - A refunded win is shown as a loss (`useVaultScan.ts:160-166`).
  - Switching tabs mid-scan throws away a paid reveal (`DiamondsView.tsx:655-668`).
  - SOL auctions end in a fake "Claimed ✓" (`AuctionDetailView.tsx:462-467`).
- **Two app-wide rules are broken across the marketplace.** The Diamonds tab, DiamondHero, collection page, item grid, Vault and modal shells all hop at breakpoints. The `TwoToneTheme` `!important` rules kill `hover:` on ink-token controls on every (app) route (`TwoToneTheme.tsx:17-31`).

---

## 1. Docking Station

### 1.1 Surface inventory

| Surface | Component | Openers | Identity | Close / exit | Data |
|---|---|---|---|---|---|
| Module view | `DockStation.tsx` over `DOCK_MODULES` (`modules/index.ts:131-165`) | Auto on `DOCK_PAGE_PREFIXES` (`constants.ts:23-43`) or `pageDock` (`LaunchpadPageLayout.tsx:939-942`) at ≥1200px (`AppShell.tsx:654,727`). View is chosen only with the strip picker (`DockStation.tsx:256-342`). | `view` is **local state** (`DockStation.tsx:62`). Page default from `constants.ts:324-342`; Collections is pinned on marketplace routes (`:312-321`). | Not closable. Hidden by an override (`AppShell.tsx:770-772`) or retracted by the orb. | Per module. Saved view via GET/PUT `/api/me/dock` (`DockStation.tsx:101-160`). |
| Clips takeover | `DockStation.tsx:185-208` + `ClipsModule` | Picker only | — | Floating ✕ → `pick(pageDefault)`, which **PUTs** `/api/me/dock` (`:196-204`) | `/api/clips`, MOCK_CLIPS backfill under demo |
| Token semi (shared) | `useOpenTokenSemi.tsx` → `DockTokenSemiView` | PostCard (`PostCard.tsx:838-866`), TokenProfileTabs (`:113-132`), CreatorTokenTimelineList no-dock (`:552,654`), useCenterDockOpen modal branch (`:193`), FeedTabs DiscoveryCard (`:1248-1331`) | mint (+ favoriteKey / aggregated) | Hero ✕ (`useOpenTokenSemi.tsx:88-91,124-131`), pathname or unmount release (`useDockOrModal.tsx:194-203`), ⤢ → `/trade-view-v2/[mint]` (`:111-114`) | Launch → `entryToTv2Token` (`:105-109`) |
| Token semi (center board) | `useCenterDockOpen.tsx`, `CreatorTokenTimelineList.tsx` | Creators workspace rows (`CreatorsWorkspace.tsx:77`), timeline tiles (`CreatorTokenTimelineList.tsx:634-662`) | key / mint; local `dockedKey` | ✕ drop; ⤢ `tokenHref` / `routeToToken` | BoardToken → `toLaunch` |
| Token semi (dock module) | `TokensModule.tsx:72-113` | "Creator Tokens" card | local `dockedMint` | ✕ `clear()`; ⤢ `tokenHref` or `?tab=dex&v2=` for fixtures (`:76-78`) | `useLiveLaunches()`, falling back to `liveFairLaunches(demo)` (`:47-60`) |
| Token / pre-sale semi (Terminal Q-tabs) | `LaunchpadPageLayout.tsx:1011-1041` (raw override, `-mx-3` div, no frame, `:1025`) | `?tab=creator` card (`:1850-1866`) | `selectedByTab` | ✕ deselect (`:1034-1036`); unguarded clears (`:1016-1018,1040`); ⤢ in-page `?v2=` (`:681-689`) | liveFair / livePresales (`:886-894`) |
| Thesis-market semi | `DockMarketSemiRedesign` in `PredictionMarketsPageLayout.tsx:356-397` | **Only** `/launchpad?tab=thesis` card or `?market=` (`:330-356`, `LaunchpadPageLayout.tsx:1742-1765`) | market id (`:373`) | ✕ `setDockSemiId(null)` (`:379,393`); unguarded clears (`:362-366,397`); `onExpand` never rendered (`DockMarketSemiRedesign.tsx:477-480`) | Server `getThesisMarketCards`; **no by-id loader, no fixtures** |
| NFT semi | `useOpenNftSemi.tsx` → `DockNftSemiView` | **Only** `/preview?view=collection` (`CollectionPreviewClient.tsx:6824,6971-6984`) | `{collectionKey, itemIndex, lister, sigmaLaunched}` | ✕ (`useOpenNftSemi.tsx:119-122`); ⤢ `/preview?view=nft…` (`:98-102`), which renders a fixture | `useCollection` / `useItem` (`DockNftSemiView.tsx:1512-1513`) |
| Collection Insights | `CollectionPreviewClient.tsx:6996-7031` | Insights toggle (preview) | hand-rolled guard | onClose | page state |
| Go Live | `GoLiveDockView` | Top bar (`TopBarContext.tsx:495-541,776`) | useDockOrModal | Own copied strip ✕ (`GoLiveDockView.tsx:107-121`) | form |
| Max AI | `MaxDockView` | Left nav (`LeftSidebar.tsx:383-402,760`) | own guard, no room check (`:375`) | Own strip ✕; pathname clear (`:408-416`) | — |
| Dex Boosts / Trade Settings / Badges / Diamond LB / Callout LB | `TopBarContext.tsx:602,750-770`; `SigmaTopBar.tsx:540-556`; `BadgesDockView`; `DiamondLeaderboardDockView`; `CalloutLeaderboardModal.tsx:216,260` | Top bar, left nav, footer | useDockOrModal | Frame strip ✕ (Trade Settings trigger also toggles) | various |
| Communities panels | `CommunitiesView.tsx:363-460,646-700` | `/communities` Communities tab always docks; Create; chat-off card | raw | TopCommunitiesPanel has **no close** (`:1131-1150`) | `/api/launchpad/[mint]`; peek is demo-only (`:371`) |
| `/c/[mint]` dock | `CommunityPage.tsx:244-246,817-884` | auto on entry | raw | ✕ → chat | demo registry or `/api/launchpad/[mint]` (`:856-870`) |
| `/sq/[id]` dock | `FratRoom.tsx:161-289` | room header | raw | per panel | Chart and leaderboard are **fixture-only** (`:197-205,268-277`) |
| Docked live room | `LiveRoomController` | `openRoom(id,{surface:'dock'})` (`LiveSpacesModule.tsx:125-144`, `LaunchpadPageLayout.tsx:966-985`) | roomId | Room Leave/End; click-outside minimizes (`LiveRoomController.tsx:355-371`) | Hides the whole dock shell (`AppShell.tsx:609,734`) |
| Dev catalog | `/dock-semi-preview` | dev only (`page.tsx:16`) | — | — | Already a token / prediction / presale kind cycler (`DockSemiPreviewClient.tsx:40-48`), and the only precedent |

### 1.2 Current gaps

- **No primitive for cycling.**
  - The slot is a single `ReactNode`, and every opener closes the current surface before opening its own (`useOpenTokenSemi.tsx:116-133`, `useOpenNftSemi.tsx:143-170`, `TokensModule.tsx:96-114`, `useCenterDockOpen.tsx:136-146`).
  - The only back stack anywhere is the private `detail` state in DockDevAudit (`DockSemiExpanded.tsx:3225-3229,3380`).
- **Three writer styles exist:**
  - (a) `useDockOrModal`: identity-guarded, released on pathname change and on unmount, room-aware.
  - (b) Hand-rolled guards: Max and Insights.
  - (c) Raw state-derived effects with unguarded clears: LaunchpadPageLayout, PredictionMarketsPageLayout, CommunitiesView, CommunityPage, FratRoom.
  
  Style (c) causes a dead re-click (B-02), evictions (I-05), and surfaces that load invisibly behind a docked room (B-07).
- **Kind reachability:**
  - token: many entry points.
  - presale: flag-gated off.
  - market: one page.
  - nft: the `/preview` page only.
  - Dock rows mostly navigate away; only Creator Tokens opens a semi.
- **Escape works in the modal branch only** (`useDockOrModal.tsx:343-353`). No `[ ] { }` key handlers exist in `src/`.

### 1.3 Recommended cycler design (judged winner: history-stack + grafts)

Scores: history-stack 32, kind-switcher 27, unified-open-api 23. History-stack is the only design whose Phase 1 leaves every existing writer untouched.

**Rail placement and layout**
- One **28px rail** is the first row of every *labelled* `DockTakeoverFrame`. It also sits on DockStation's module view, above the strip (`DockStation.tsx:217-231`).
- It is not drawn over Clips. It costs no shell height because the frame body is `min-h-0 flex-1` (`useDockOrModal.tsx:306`), and the semis measure `[data-dock-frame]` (`DockSemiExpanded.tsx:634-645`).
- Layout: `[▦ Dock] [Tokens] [Markets] [NFTs] (Pre-sales)   ‹ 3/20 ›`
  - Chips are a 12px lucide icon plus a 10px uppercase label.
  - The active chip uses the green-400 tint DockViewMenu already uses.
  - Radius is `rounded-md` (scale only). No breakpoints, because the column is a fixed 520px.

**Rail behaviour**
- **Chip click:** reopens that kind's last item; with none, it opens item 0.
- **Empty kind:** a clickable chip that opens an empty card with one link to the board (e.g. "No open thesis markets"). Never a dead chip.
- **‹ ›:** steps through the active kind's list and wraps. Shows `– / N` when the current item isn't in the list.
- **`▦ Dock`:** returns to the module view. It never PUTs `/api/me/dock`.
- **Pre-sales chip:** rendered only if `PRESALES_SURFACED` is true. It must be imported in the exact form `scripts/verify-presale-surface.ts:55` matches, and added to that script's site list.

**What gets no rail**
- Shell panels.
- Live rooms. A docked room hides the shell (`AppShell.tsx:734`), and `dockAvailable` goes false (`useDockOrModal.tsx:116-124`).
- Anything below 1200px. Openers keep their `TakeoverModalShell` fallback.

**State in `DockUxContext`**
- Types:
  - `DockSurfaceKind = token | presale | market | nft`
  - `DockSurfaceRef` is per kind. The nft ref carries `collectionKey`, `itemIndex`, `lister` and `sigmaLaunched`.
- Session memory: a module-scope `sessionLastByKind`, like `sessionDockExtended`.
- New fields:
  - `tagDockSurface(node, ref)`
  - `dockSurface = tag.node === dockOverride ? tag.ref : null`. Matching by node identity means it can never go stale.
  - `lastByKind`
  - `cycler` / `registerCycler`
- Every new value goes into the `useMemo` deps. Two shipped regressions came from that array going stale (`DockUxContext.tsx:178-184`).

**API**
- `openInDock(node, ref?)` tags the slot right after `setDockOverride`.
- `DockTakeoverFrame` gains `surface?: DockSurfaceRef`, which renders the rail.
- `DockSurfaceDriver` is mounted once next to `<DockStation/>` (`AppShell.tsx:770-772`). It owns:
  - one `useOpenTokenSemi`, one `useOpenNftSemi` and one new `useOpenMarketSemi`
  - the lazy lists
  - the keydown listener

  The openers must live outside the rail: an owner unmounting or a route change releases its surface (`useDockOrModal.tsx:196-203`).

**Default list per kind**

| Kind | List | Default | Without fixtures |
|---|---|---|---|
| token | `useLiveLaunches("fair")` (orders by `volume24hUsd`) | row 0 | `liveFairLaunches(demo)` when the API is empty, like `TokensModule.tsx:47-52`; `[]` with demo OFF |
| presale (gated) | `useLiveLaunches("presale")` | row 0 | `activePresales(demo)` |
| market | `GET /api/thesis-markets?limit=50` (`getOpenMarkets.ts:72-92`). Keep the whole card in `lastByKind`; no by-id route exists. | row 0 | **None.** Empty card whether demo is ON or OFF. |
| nft | `GET /api/marketplace/collections` | first collection, item 0 | `items` is `r.supply` (`collections/route.ts:262`) and `items/[index]` can 404 (`:47-51`). Skip to the next collection on 404, and skip `items === 0`. |

**Keyboard**
- `]` / `[`: next / previous item. `}` / `{`: next / previous kind. `Esc`: back to the module view, only while a labelled surface is docked.
- Ignored when focus is in an input, textarea, select or contenteditable; when Ctrl, Meta or Alt is held; when `defaultPrevented` is set; or when any `[role="dialog"]` is open.
- Residual risk for QA: about 30 components handle Escape on their own and don't set `role=dialog`.

**Rejected ideas**
- A single-writer controller in Phase 1: about 15 owners at risk in one PR.
- A shell-level rail: it would clip 28–32px off every takeover, because of the fixed `h-[min(908px,calc(100vh-94px))]` (`useDockOrModal.tsx:279`) and `overflow-hidden` (`AppShell.tsx:765`).
- Back/forward history, `?dock=` deep links, a `⋯` shell-panel overflow, and Live as a kind.
- Disabled chips for empty kinds.
- The claim that "market fixtures come from the server": false.

### 1.4 Build phases

**Phase 0** (two independent PRs)
- (a) D7: pass `favoriteKey` / `aggregated` in the modal portal (`useOpenTokenSemi.tsx:151-159`).
- (b) One exported constant for the takeover height, replacing the copies at `useDockOrModal.tsx:279` and `DockStation.tsx:192`. `DOCK_FRAME_H` is at `DockSemiExpanded.tsx:592`.

**Phase 1 (MVP)**
- Edited files:
  - `DockUxContext.tsx`: types, tag, `lastByKind`, cycler registration.
  - `useDockOrModal.tsx`: `openInDock(node, ref?)` and the frame's `surface` prop with the rail.
  - `useOpenTokenSemi.tsx:121-132` and `useOpenNftSemi.tsx:160-171`: pass the ref.
  - `PredictionMarketsPageLayout.tsx:356-397`: add `surface={{kind:"market",id}}` and tag it.
  - `LaunchpadPageLayout.tsx:1024-1036`: wrap the raw div in `DockTakeoverFrame bare seamless surface`. Heights match: shell `min(910,100vh-92)` against frame `min(908,100vh-94)`.
  - `DockStation.tsx`: rail above the strip.
  - `AppShell.tsx`: mount the driver (one line).
- New files: `useOpenMarketSemi.tsx` (mounts `DockMarketSemiRedesign`, `:470-480`), `surfaces/DockSurfaceDriver.tsx`, `surfaces/DockSurfaceRail.tsx`.
- Done means:
  - Every kind can be summoned cold on `/feed` at ≥1200px, with demo ON and OFF.
  - The market empty state renders.
  - The token engagement bar is fully visible at 1440×900. The chart floor is 104px and measures 108px (`DockSemiExpanded.tsx:557-564`). Fallback if it fails: draw the chips on the hero's ✕ line.

**Phase 2**
- Collapse the hand-rolled token copies onto `useOpenTokenSemi`: `TokensModule.tsx:72-113`, `useCenterDockOpen.tsx:126-198`, `CreatorTokenTimelineList`.
- LiveTokens, Terminal and Collections rows call `cycler.open(ref)`.
- PredictionsModule switches to `/api/thesis-markets`.

**Phase 3**
- `onReplaced`, so owners clear their selection when replaced (fixes B-02).
- Owner-guarded clears (fixes I-05 at `LaunchpadPageLayout.tsx:1016-1018,1040` and `PredictionMarketsPageLayout.tsx:360-366,397`).
- Until then, those clears can evict a surface the driver opened. That is a known limitation, not a blocker.

**Later, optional:** `GET /api/thesis-markets/[id]`, a descriptor back-stack, a room kind via `openRoom`, mobile ‹ ›, and a Vault kind (P-23).


### 1.5 Phase 1 as built (2026-11-11, branch `claude/dock-marketplace-pass`)

Built: `src/components/dock/surfaces/{context.ts,DockSurfaceRail.tsx,DockSurfaceDriver.tsx}` and `src/components/dock/useOpenMarketSemi.tsx`. `DockTakeoverFrame` gained `surface?`, and the driver wraps the dock column in `AppShell`. The rail sits on the module view and on every token, pre-sale, market and NFT frame: `useOpenTokenSemi`, `useOpenNftSemi`, `TokensModule`, `useCenterDockOpen`, `CreatorTokenTimelineList`, the thesis board, and the Terminal Q-tab ticket, which is now wrapped in a seamless frame. The pre-sales chip is gated on `PRESALES_SURFACED` and pinned in `scripts/verify-presale-surface.ts`.

The build departs from §1.3 in four ways:
- **Registration goes through the frame.** A mounted rail registers `{ref, close}` with the driver, so `openInDock` kept its signature and no node-identity tag was needed. ▦ Dock and Esc call the surface's *own* close, so page owners deselect the way their ✕ does.
- **Stepping closes first, then opens.** Stepping away from a surface calls its close and opens the next one only once the slot is empty (300ms fallback). Without this, the cleanup effects on the Terminal and the thesis board (`return () => setDockOverride(null)`) would evict the new surface on the next commit. With it, stepping over page-owned surfaces is verified safe.
- **The key guard ignores off-screen dialogs.** It skips only dialogs that are visible on screen. The mobile nav drawer is an `aside[role=dialog]` that stays mounted off-canvas on every (app) page, and a bare `querySelector` disabled the keys everywhere.
- **NFT items are probed when the list loads.** Candidates are checked in parallel batches of 12 when the list loads, and the first openable item opens right away. A collection card's `items` is its supply, and the item route 404s until art is generated. Locally only 1 of 5 collections had an item 0. The probes log 404s in the console, which is expected.

Verified in the worktree dev server at 1440×900:
- Tokens, Markets (empty card) and NFTs can each be summoned cold from `/feed`.
- `}` `{` `]` `[` and Esc work.
- On `/launchpad?tab=creator`, the Q-tab ticket carries the rail, and stepping to Markets and back causes no eviction.
- The engagement bar stays fully visible under the 28px rail.

A cold NFT summon took 20–35s locally, because `.env.development.local` pins `connection_limit=1` and every item route queued behind it (~6s each). Production uses the pooler without that cap.

Not built (Phases 2–3): module rows opening semis, `onReplaced`, owner-guarded clears, and collapsing the hand-rolled token copies.

---

## 2. Diamond Marketplace map

### 2.1 Route and tab map

**Entry points**
- Nav "Marketplace" → `/diamonds` (`LeftSidebar.tsx:474`). The row is active only on the `/diamonds` prefix (`:627-630`).
- Tabs (`DiamondsView.tsx:95-99`): `diamonds` (default and any unknown value), `collections` (alias `market`), `auctions`, `bagwork` (`/bag-work` 307s here), `vault`. Tab writes go through `router.replace` (`:182-192`), and a query-only change re-syncs the tab (`:242-247`).

**Detail routes**

| Route | Notes |
|---|---|
| `/diamonds/[id]` | No loading.tsx |
| `/diamonds/auctions/[id]` | No loading.tsx. Real rows only. |
| `/collections/[slug]` | Not a dock route. No loading or error boundary. |
| `/preview?view=marketplace\|collection\|nft` | Public on beta (`preview/page.tsx:14-25`) |

**Server shell:** `page.tsx:34-69` loads every tab's data on each request, and `layout.tsx:14` calls `getDiamondMarketData` a second time.

### 2.2 Sections (what each does today)

**Shell / tabs**
- Header row: tab strip, global search (all tabs except Vault, `DiamondsView.tsx:452-464`) and the Create (+) menu.
  - Listing → DiamondListModal.
  - Auction → Auctions tab plus a nonce (`:474-485`).
  - Collection → legacy `CreateCollectionModal` (`:486,686-688`).
- The dock is page-closed and floats on non-Collections tabs (`:220-230`).

**Diamonds tab**
- `DiamondHero` uses breakpoint layout and has copy-only CTAs (`DiamondHero.tsx:194-237,208-211`).
- Browse grid of `DiamondBundleCard`: 2→6 columns at breakpoints (`DiamondsView.tsx:564`).
- Fixture-only unless `DIAMONDS_ONCHAIN` is set (`diamondMarketData.ts:26-41`).
- Filters are `useState`, not in the URL (`DiamondsView.tsx:282-284`).

**Collections tab** (`MarketplaceCollectionsLanding.tsx`, no props, `:1128`)
- Token rail: Trending NFTs ⇄ Dex Boost.
  - The Trending NFTs side is fixture-only (`TrendingCueRail.tsx:317`).
  - On mount it writes the app-wide trending store to "nfts" (`:1142-1144`).
  - Clicks push `/launchpad?tab=dex&v2=` (`PageRailAlternator.tsx:88-95`).
- Hero carousel: real `take=12` with the first 6 rows (`:1155,1177`); the fixture is used only with demo ON.
- Featured Artists: fixture-only (`:770-787,1220`).
- 404 Collections grid: fixture-only (`:992-999,1224`).
- All cards link to `/collections/[slug]`.
- The pinned dock CollectionsModule paginates every collection, 24 per page up to 96, with category and chain filters (`CollectionsModule.tsx:102,123-124,316-331,382`). That only exists at ≥1200px.

**Dock rows (marketplace-relevant)**

| Module | Behaviour |
|---|---|
| Collections | `router.push('/collections/<slug>')` (`:550,597`); the dock vanishes |
| 404s | Empty state plus a link to `?tab=market` (`Hybrid404sModule.tsx:76-85`) |
| Creator Tokens | Opens a semi |
| Live Tokens / Terminal / Pre-Sales | Navigate to `?v2=` |
| Top Gainers | `window.open` to DexScreener |
| Thesis Markets | Wrong source; redirect drops the id |
| Trending | `/posts/<id>` |

**Token listings**
- Only via the rail and the dock modules above. The landing has no token grid.
- The 404 grid links to collections, not tokens (`:987-999,1010`).

**Collection detail `/collections/[slug]`**
- Shows: banner, identity, description, and 4 stats in a 2×2 / 4×1 hop (`page.tsx:52-120`).
- Creator-only: Solana chain panel and render panel (`:124-141`).
- `PublicMintButton`: only for signed-in non-creators when the drop is public and on Solana (`:145-149`).
- `CollectionItemGrid`: reads `/api/collections/[id]/generate`, has inert tiles and no filters (`CollectionItemGrid.tsx:79,182-219`).
- `CollectionCommunity` chat.
- The demo sample shows a sentence in place of items (`:157-160`).

**NFT grid (rich, preview only)**
- `CollectionPreviewClient`: marketplace items API with sort, traits, status, price and search (`:6884-6893,1630-1653,2109-2313`).
- Its fixture fallback ignores the demo switch (`:6906-6918`).
- Tile click → `openNftSemi`.

**NFT detail**
- `DockNftSemiView`:
  - Real collection and item data, SAMPLE prices.
  - Buy always refused.
  - Offers kept in process memory.
- `/preview?view=nft`: `DEMO_COLLECTION` only, and its actions are inert (`NftDetailPreviewClient.tsx:13-14,35-38,266-272,320-330`).

**Create / mint**
- Two doors: the marketplace modal (royalty 0, DIAMONDS currency, cNFT toggle, dead-end receipt) and `/create` → NFTs tab (royalty slider, redirects to the page).
- The Hybrid "404" tab is disabled.
- Solana create, enable and mint are real on devnet (mpl-core plus the royalty program).
- EVM has no deploy or mint client.

**Trade / list / auction**
- Diamonds:
  - Buy, list and cancel are real only behind `DIAMONDS_ONCHAIN`, settling in SOL 90/10.
  - Demo buy and list are play money, and the list is fake.
- Auctions:
  - SOL bids are signed memos only; Diamonds bids lock real greenDiamonds.
  - Claim only stamps `claimedAt`.
  - An auction is not tied to an NFT.
- Collection NFTs: no secondary path at all.

**Vault**
- Real scans: server RNG, debit and cNFT delivery (`useVaultScan.ts:128`).
- Recent Reveals, the floor chart, the Top-10 and supply figures are fixtures or constants (`DiamondVault.tsx:58-59,84-110`).
- Uniform scale at ≥1024px; below that the layout hops (`VaultFitStage`).
- A compact twin lives in the live-room drawer (`DecksDrawer.tsx:5763-5866`).

---

## 3. Findings

IDs are new. Source IDs from the area audits are in brackets.

### 3.1 Broken

| ID | Area | Finding | Location | Fix |
|---|---|---|---|---|
| B-01 | Dock | The single anonymous slot has no kind, id, history or next/prev. The picker is hidden while a surface is up. [SEMI-06, DR-15] | `src/components/dock/DockUxContext.tsx:72` | Cycler per §1.3 |
| B-02 | Dock | Re-clicking the same card after a shell takeover replaced its ticket does nothing. Page state is unchanged, so the effect never re-fires. Affects the Terminal, Thesis, Communities (`CommunitiesView.tsx:409-412`), `/c` and `/sq`. [D1] | `src/components/launchpad/LaunchpadPageLayout.tsx:1863` | `onReplaced` (Phase 3) or derive "is mine" from node identity |
| B-03 | Dock | `/communities` and the two preview pages call the **session** `setDockExtended(false)`, which retracts the dock app-wide for the rest of the session. Also `CollectionPreviewClient.tsx:7037-7039` and `NftDetailPreviewClient.tsx:163-165`. [D2, MP-05] | `src/components/communities/CommunitiesView.tsx:333` | `setPageDockExtended(false)` with a null cleanup, as `DiamondsView.tsx:220-230` does |
| B-04 | Dock / Thesis | The "Thesis Markets" module reads `/api/prediction-markets/open`, which filters `tokenMint:null` (`open/route.ts:95`), so it never shows a thesis market. Under demo it shows prediction fixtures while every real thesis surface is empty. [D3, T1, T15] | `src/components/dock/modules/PredictionsModule.tsx:29` | Read `/api/thesis-markets` (`useThesisMarkets(null)`) or rename it "Predictions" |
| B-05 | Dock / Thesis | Module YES/NO → `/prediction-markets?market=` → `void market; redirect('/launchpad?tab=thesis')` drops the id the Terminal would honour (`LaunchpadPageLayout.tsx:1757`). The clicked tokenMint:null market isn't on that board anyway. The dock survives (page dock, `:932-942`). Stale comments at `PredictionsModule.tsx:8-10,107-111`. [DR-1, T2, SEMI-01] | `src/app/(app)/prediction-markets/page.tsx:29-35` | Open the market semi in place via `useOpenMarketSemi`; forward `?market=` meanwhile |
| B-06 | Dock | The modal branch drops `favoriteKey` / `aggregated`, so a star below 1200px (or with a room docked) writes the bare mint. `aggregated` is partly recovered through `isSigma`/`isAggregatedSubject` (`:108`, `DockSemiExpanded.tsx:6212`). [D7, SEMI-02, G4] | `src/components/dock/useOpenTokenSemi.tsx:151-159` | Pass `modalTicket.opts?.favoriteKey/aggregated` (Phase 0) |
| B-07 | Dock | Surfaces that bypass `useDockOrModal` dock invisibly behind a docked room: Max, Terminal, Thesis, Communities, `/c`, `/sq`, Insights (`CommunitiesView.tsx:356`, `CommunityPage.tsx:237`, `FratRoom.tsx:159`, `CollectionPreviewClient.tsx:7015-7031`). [D8] | `src/components/nav/LeftSidebar.tsx:375` | One gate for every opener, plus `useHandOffLiveRoom` on explicit open |
| B-08 | Thesis | TradeViewV2's Thesis card YES/NO `router.push`es to the token view the user is already on, so the controls are dead. The comment at `:3816-3822` describes a quick-buy that doesn't exist. [T4-thesis] | `src/components/launchpad/tradeViewV2/TradeViewV2.tsx:3959` | Pass `onBet` and a body click to the market semi |
| B-09 | Semi | The σ creator audit ignores thesis markets: it reads `/open` (tokenMint:null) filtered by creator (`:3593-3598`). [T6-thesis] | `src/components/dock/DockSemiExpanded.tsx:3593` | Union in `/api/thesis-markets` |
| B-10 | Semi | The market semi's σ audit is always empty for real markets. `creator.wallet: ""` makes `walletOk` false (`DockSemiExpanded.tsx:3377,3561-3672`), so it only works on demo fixtures. [SEMI-03] | `src/components/dock/DockMarketSemiRedesign.tsx:325` | Resolve the author's wallet, or hide σ |
| B-11 | Semi | The audit drawer's diamond Buy settles on a demo ledger even when the listings are real on-chain PDAs (`onchainLive={false}`). With demo OFF it reports "Not enough funds"; with demo ON a fake "purchased". [SEMI-04] | `src/components/dock/DockSemiExpanded.tsx:3331` | `onchainLive={DIAMONDS_ONCHAIN && !fixture}`, or read-only |
| B-12 | Semi | Dead ⋮ menus on audit market bubbles and diamond cards (`onMenu={() => {}}`; also `:4478-4484`). [SEMI-05, T16-thesis] | `src/components/dock/DockSemiExpanded.tsx:4431` | Wire `standardItemActions`, or hide the button |
| B-13 | Dock | The Swaps tape shows `$0.00` when the SOL oracle misses (`activity/route.ts:76`). [SEMI-09] | `src/components/dock/modules/SwapsModule.tsx:160` | Nullable value, render "—" |
| B-14 | Dock | Trending fixture rows link to `/posts/p_tr_*`, which 404s (`posts/[id]/page.tsx:30-31`). The rows are also unlabelled. [DR-4] | `src/components/dock/modules/TrendingModule.tsx:109` | Make fixture rows inert and add a sample banner |
| B-15 | Dock | The 404s view's only control (`?tab=market`) is a no-op on the Collections tab: same tab, same pinned default (`DockStation.tsx:75-80`). The "404 pill" it promises lives in the dock's Collections view (`CollectionsModule.tsx:102`). [DR-5, MP-11] | `src/components/dock/modules/Hybrid404sModule.tsx:81` | Switch the dock to Collections with category=404; emit `collections` |
| B-16 | Dock | Pre-Sales is compiled out (`presaleSurface.ts:13`). A saved layout falls back silently (`DockStation.tsx:173-176`), and the module navigates rather than opening the presale semi (`PresalesModule.tsx:100-104`). [DR-3, D13, SEMI-12] | `src/components/dock/modules/index.ts:161-163` | Founder decision; route through `useOpenTokenSemi` before any flip |
| B-17 | Feed | The quoted token card in the composer is a live `<Link>`, so clicking it destroys the draft (`CreatorTokenCueCard.tsx:819-825`). [G7] | `src/components/post/CreatePostModal.tsx:716` | Wrap it in `pointer-events-none` like the quoted post (`:705-710`) |
| B-18 | Shell | The header search does nothing on the Collections tab. The landing takes no props (`MarketplaceCollectionsLanding.tsx:1128`). Comments at `:262-263,411-413` claim otherwise. [MP-01, CL-01] | `src/components/diamonds/DiamondsView.tsx:506` | Pass `search` and filter, or `q=` to the route (`route.ts:119,181-187`) |
| B-19 | Collections tab | No in-column browse past the 6 newest (`take=12`, `:1155`). Below 1200px there is no dock list, so the rest can't be reached. [MP-02, CL-04] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1177` | A paged "All collections" grid |
| B-20 | Hero | On real rows "Listed" shows the minted count and "Total volume" shows `vol24hUsd`, which is always null (`route.ts:270`). [CL-02, VC-05] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1103-1105` | Labels "Minted" and "24h volume" |
| B-21 | Shell | Portfolio "Scan the Vault", "Open the Vault" and "List" all go to bare `/diamonds`. No `tab=vault` link exists in `src`, and there is no `?create=listing` handler (`DiamondsView.tsx:256-261`). [MP-06, V7] | `src/components/portfolio/PortfolioPanels.tsx:485,703,774` | `?tab=vault`; add a `?list=<assetId>` / `?create=listing` handler |
| B-22 | Collection | Item tiles are inert, so the NFT semi can't be reached from the production page, `/diamonds` or the dock. `useOpenNftSemi` has one caller (`CollectionPreviewClient.tsx:6824/6979`), although its header (`:3-5`) claims otherwise. [CD-1, D5, MINT-19, VC-02, SEMI-07] | `src/components/collections/CollectionItemGrid.tsx:182-219` | Tiles become buttons calling `openNftSemi({collectionKey, itemIndex})` and render `{portal}` |
| B-23 | Trade | Collection NFTs have no secondary path: no buy, list, offer or auction. Buy "CANNOT SUCCEED TODAY" (`buy/route.ts:8-26`); offers are kept in memory (`offers/route.ts:29-35`). [T6-trade, MP-03] | `src/app/(app)/collections/[slug]/page.tsx:143-169` | Generalize the diamonds listing PDA to mpl-core, or show "Trading opens soon" |
| B-24 | NFT detail | ⤢ Expand and share open a fixture item. The page ignores `collection` and takes `index % fixture` (`:35-38`). Prev/next drop the collection (`:203,235`); Close lands on the default collection (`:248`); share copies the `/preview` URL (`DockNftSemiView.tsx:2078-2090`). This happens with demo ON and OFF. [MP-04, CD-4, D6, SEMI-08, G3] | `src/app/preview/NftDetailPreviewClient.tsx:185-199` | `useItem(collection, index)`, or point Expand at `/collections/[slug]` and hide ⤢ |
| B-25 | NFT detail | The full page's actions are inert: Buy and Offer (`:320-330`); Website, X, Copy and More (`:266-272`). [CD-5] | `src/app/preview/NftDetailPreviewClient.tsx:320` | Reuse the semi's ticket logic or hide them |
| B-26 | Collection | The rich collection view is orphaned. Only the switcher, its own share URL (`CollectionPreviewClient.tsx:1270`) and the NFT Close reach it. The comment at `PreviewShell.tsx:722-724` and header `CollectionPreviewClient.tsx:3-4` are stale. [CD-3, MP-14] | `src/app/preview/PreviewShell.tsx:722` | Port it into `/collections/[slug]` (see §5) |
| B-27 | Data | Solana `Mint.itemIndex` (schema ~:4180, written at `mints/route.ts:104-132` and `mint/submit/route.ts:145-185`) is ignored. Owner joins are EVM tokenId only; `holdings.ts:335-348` and `holders.ts:205-206` are the same. Minted pieces show no owner, holders or σ holdings. The headers at `items.ts:16-27` are stale. [CD-7, MINT-18, G2] | `src/lib/marketplace/items.ts:215-235` | Join on `itemIndex` when non-null, with tokenId as the EVM fallback, in one helper |
| B-28 | NFT semi | The chat-drawer Follow is labelled "Follow @creator" but reads and toggles the lister (`:1589-1593,1460`). [CD-8] | `src/components/dock/DockNftSemiView.tsx:2411-2415` | Bind it to `subjectHandle`, or give it its own instance |
| B-29 | NFT semi | An owner wallet passed as `lister` produces a fake `@0x…`, a 404 profile, a failing Follow and "Listed by" on an unlisted piece (`DockNftSemiView.tsx:1607-1615,1998`). [CD-9] | `src/app/preview/CollectionPreviewClient.tsx:6982` | Pass `lister` only when there is a handle; label it "Owned by" |
| B-30 | NFT semi | A 200 response with `{x:null,error:'READ_FAILED'}` shows "isn't available" with no retry (demo OFF) or a fixture (demo ON), and the error is cached for 20s (`client.ts:95,127,168-173`). [CD-10] | `src/components/dock/DockNftSemiView.tsx:2017` | Treat `error` as failed: inline retry, don't cache |
| B-31 | NFT semi | Buy now and the quick-buy bolt are live controls that always refuse (`:2743-2785,2700-2701,1831-1834`). [CD-12] | `src/components/dock/DockNftSemiView.tsx:2381-2390` | Disable with the reason inline; no bolt for NFTs |
| B-32 | Collection | No mint block for signed-out viewers, closed drops or non-Solana rows, and no clock (`clockIso`, `getCollections.ts:171`). EVM creators get no panel (`CollectionChainPanel.tsx:48`). The modal's done copy claims "open for mints" (`CreateCollectionModal.tsx:410`). [CD-15, MINT-11] | `src/app/(app)/collections/[slug]/page.tsx:145-149` | Always render a stateful mint block |
| B-33 | Collection | The creator link goes to `/${username}`, but no root `[username]` route exists. The real route is `/profile/[username]` (`identity.ts:27-28`). [CD-17] | `src/app/(app)/collections/[slug]/page.tsx:85` | `profileHref` |
| B-34 | Mint | A Diamonds-priced collection mints free. `mintPriceMicroUsd` is null, so the quote is 0 (`submit:155`, `nftMintQuote.ts:24`). The card shows "◆ 1800" and the page "—". [MINT-01] | `src/app/api/collections/[id]/mint/quote/route.ts:71` | Drop DIAMONDS from the modal; refuse non-SOL priced rows |
| B-35 | Mint | The modal swallows a failed chain step: `setError` then `setPhase('done')`, and the done pane says the record "is being created" (`:413`). [MINT-02] | `src/components/collections/CreateCollectionModal.tsx:337-348` | A separate chain result plus a link to finish on the page |
| B-36 | Mint | Step 3 says "no transaction is signed", but Solana prompts a signature that pays rent. It cites the retired `COLLECTIONS_ONCHAIN` flag (`:24-28,414`, `route.ts:287-288`). [MINT-03] | `src/components/collections/CreateCollectionModal.tsx:717-724` | Chain-aware copy |
| B-37 | Mint | Picking Solana with no wallet connected saves `chain:null`, and the panel never renders (`CollectionChainPanel.tsx:48`). The RPC downgrade reason isn't shown (`route.ts:185-187`). [MINT-04] | `src/components/create/CreateConsole.tsx:702` | Prompt `sigma.connect()`, always store SOLANA, show `onchain.reason` |
| B-38 | Mint | Robinhood is selectable for NFTs but saves chainless. EVM deploy is `ready:false` (`adapter.ts:193-197`), the reason is shown only in a tooltip (`:957-963`), and no EVM client exists. [MINT-05] | `src/components/create/CreateConsole.tsx:192` | `nfts.ROBINHOOD=false` until a client ships |
| B-39 | Mint | Empty or invalid supply or price posts and shows a raw `INVALID_BODY` (`:722`); `fieldsReady` checks neither (`:591-606`). [MINT-06] | `src/components/create/CreateConsole.tsx:706` | Validate; map to copy |
| B-40 | Mint | Minted pieces are invisible unless GeneratedItems exist, and no UI POSTs `/traits` or `/generate`. The console promises "upload the layers" (`CreateConsole.tsx:1695-1702`). [MINT-07] | `src/components/collections/CollectionItemGrid.tsx:162` | Fall back to Mint rows; build the generate UI or drop the copy |
| B-41 | Mint | The first mint locks the art forever (`ALREADY_MINTED`). The panel allows minting right away (`CollectionChainPanel.tsx:155-166`); metadata falls back to the avatar (`metadata.json/route.ts:25-36`). [MINT-08] | `src/app/api/collections/[id]/generate/route.ts:132-140` | Gate mint on art being settled, or warn |
| B-42 | Mint | The creator self-mint gets stuck after an index collision. Terminal codes never clear the pending localStorage entry, and `itemIndex` comes from stale props (`CollectionChainPanel.tsx:87`). [MINT-09] | `src/lib/solana/nftCoreClient.ts:276-283` | Clear on terminal codes; reserve the index server-side |
| B-43 | Mint | An idempotent re-post returns no figures, so the UI prints "paid 0 SOL … undefined/undefined" (`PublicMintButton.tsx:45`, `nftCoreClient.ts:448-456`). [MINT-10] | `src/app/api/collections/[id]/mint/submit/route.ts:121-123` | Return the recorded figures |
| B-44 | Auctions | SOL auction: Claim → "Claimed ✓" plus "Settle the winning amount", with no payment path. The claim only stamps `claimedAt` (`claim/route.ts:41-53`); `settle.ts:14-15` contradicts `BidModal.tsx:525`. [T1-trade] | `src/components/auctions/AuctionDetailView.tsx:462-467` | Honest copy, hide Claim for SOL |
| B-45 | Auctions | Loot box "Claim & open box" opens nothing (`claim/route.ts:12-16`). [T2-trade] | `src/components/auctions/AuctionDetailView.tsx:523` | Implement the reveal or relabel |
| B-46 | Auctions | An "NFT auction" isn't tied to any asset: a free-form title and upload (`CreateAuctionModal.tsx:553`), `assetId` dropped (`api/auctions/route.ts:50-55`), a memo that doesn't prove ownership (`list/route.ts:13-19`). The menu promises "a diamond you hold". [T3-trade] | `src/components/diamonds/MarketplaceCreateMenu.tsx:37` | Owned-asset picker plus verified `assetId`, or fix the copy |
| B-47 | Auctions | Ended auctions vanish from the board (LIVE only). No winner notification, no LIVE cancel, no home for orphan DRAFTs (`[id]/route.ts:8-27`). [T5-trade] | `src/lib/auctions/getAuctions.ts:47` | "Mine" view, notify from `settleOne`, zero-bid cancel |
| B-48 | Diamonds | The off-chain List shows "Listed ✓" (`:157`) and creates nothing; it promises cancel (`:159-161`). [T7, V2] | `src/components/diamonds/DiamondSellForm.tsx:53-56` | Label it as a sample, or close the loop locally |
| B-49 | Vault | With the flag off, a real Vault win can't be listed. The form reads a hardcoded `ownedTiers(demo)` (`DiamondSellForm.tsx:21-23`), not `addOwned` (`DiamondsView.tsx:278`), although the scan always delivers a real cNFT (`scan/route.ts:245-336`). [V1, T9 part] | `src/components/diamonds/DiamondListModal.tsx:63-67` | Read the real cNFTs whatever the market flag |
| B-50 | Vault | `assetId` is dropped after a win, and the on-chain form gets no `defaultTier` (`DiamondListModal.tsx:64`). It preselects `nfts[0]` from DAS, which can lag (`DiamondListOnchainForm.tsx:56`; `DiamondsView.tsx:691-695` passes the tier). [V8, T9] | `src/components/diamonds/DiamondVault.tsx:885-889` | Carry `assetId`/tier through and merge the fresh asset into the picker |
| B-51 | Diamonds | After list or cancel, the grid and My listings go stale (30s `unstable_cache`, `market.ts:78-79`). A cancelled row still shows Buy (`MyListings.tsx:86-87`, `DiamondListOnchainForm.tsx:106-118`). [T10] | `src/components/diamonds/MyListings.tsx:78-80` | `router.refresh` + `revalidateTag` + a reload key |
| B-52 | Diamonds | The seller is offered Buy on their own listing, which fails `SelfTrade` after signing (`lib.rs:198-201`; also `DiamondListingView.tsx:203-240`). [T11] | `src/components/diamonds/DiamondsView.tsx:334-337` | Compare the seller wallet; show "Your listing · Cancel" |
| B-53 | Diamonds | "More from @seller" is always empty for profile-resolved sellers (handle vs `shortAddr`, `market.ts:36`). [T12] | `src/lib/diamonds/diamondMarketData.ts:109-112` | Match on wallet |
| B-54 | Diamonds | Buy can be confirmed while the price reads "—" (`:224,297-306`), unlike list and bid. [T13] | `src/components/diamonds/DiamondBuyModal.tsx:96` | Gate on `buySolUsd != null` |
| B-55 | Diamonds | "Connect wallet" is a `disabled` button (also `DiamondListingView.tsx:212-219`). [T15] | `src/components/diamonds/DiamondBuyModal.tsx:281-288` | Wire the header connect opener |
| B-56 | Vault | A won-but-refunded scan is rewritten to "nothing", so the UI says "No Anomaly / NO MATCH" (`scan/route.ts:296-305,341-349`, `DiamondVault.tsx:1512-1524,1662`). [V3] | `src/components/diamonds/useVaultScan.ts:160-166` | Pass `refunded` and `reason`; add a distinct state |
| B-57 | Vault | Switching tabs mid-scan unmounts a paid reveal. The tab strip has no busy lock; the drawer guards this (`DecksDrawer.tsx:5782-5787`). [V4] | `src/components/diamonds/DiamondsView.tsx:655-668` | Lift `busy` and lock tabs and Create |
| B-58 | Vault | The drawer Vault always quotes the 2,000 maximum. Discounted users with a balance of 500–1,999 are locked out permanently (`useVaultScan.ts:76-94,137-139`). [V5] | `src/components/liveroom/decks/DecksDrawer.tsx:5774` | Seed the charge from the server |
| B-59 | Vault | The balance is always treated as "known". Signed out with demo ON gives a 12,480 fixture balance and then a 401 "session expired"; demo OFF gives "Insufficient" (`DiamondVault.tsx:670`, `page.tsx:51`). [V6] | `src/components/diamonds/DiamondsView.tsx:658-666` | `balanceKnown={!!user}` plus a sign-in CTA |
| B-60 | Preview / 404 | The 404 tab buys and sells a **real** token matched by a ticker coincidence. `how` is discarded (`peg.ts:217-229,667`), and the panel never checks it (`CollectionPreviewClient.tsx:3101,3145-3199`). Public on beta. [G1] | `src/lib/marketplace/peg.ts:585` | Carry `how`; refuse unless `how==='column'` |
| B-61 | Holdings | The token leg enumerates `TOKEN_PROGRAM_ID` only, so Token-2022 (Gold/hooked) positions are missing (`useSigma.ts:1817-1821`). [G5] | `src/lib/marketplace/holdings.ts:575` | Enumerate both programs |
| B-62 | Preview / 404 | Sub-cent prices print `1 X = $0.00` (`money.ts:100-105,129`). [G6] | `src/app/preview/CollectionPreviewClient.tsx:3388` | Small-price formatter in money.ts |
| B-63 | Collections tab | The 404 grid scales as 3 columns while rendering 1 below md, so cards draw at 0.5 scale (7px names) on phones (`:1238`). [VC-01, CL-06 part] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1187` | Pick columns from measured width; drop `md:` |

### 3.2 Inconsistent

| ID | Area | Finding | Location | Fix |
|---|---|---|---|---|
| I-01 | Dock / Thesis | The market semi has one opener and no `useOpenMarketSemi`. It gates on matchMedia only (`:331-333`) with raw writes. `ThesisMarketsBoard` (the other `wide` caller, `:89`) is never imported. Feed, timeline and room cards `router.push` (`PredictionMarketCueCard.tsx:127-135`; `PostCard.tsx:876`, `FeedTabs.tsx:1382` pass no `onBet`). [D4, T3, G14] | `src/components/prediction-markets/PredictionMarketsPageLayout.tsx:296,330` | `useOpenMarketSemi` on `useDockOrModal` |
| I-02 | Dock | The token semi is mounted seven ways with different frames, labels and expand targets: `useOpenTokenSemi.tsx:126` "Creator token"; `TokensModule.tsx:100`; `useCenterDockOpen.tsx:146` "Token"; `LaunchpadPageLayout.tsx:1017-1040` raw `-mx-3`; `FratRoom.tsx:277-288`, `CommunitiesView.tsx:674-688` and `CommunityPage.tsx:843-874` raw with no bleed (12px inset). Expand goes to `/trade-view-v2`, `?tab=dex&v2=` or in-page `?v2=`. [D9, SEMI-15] | `src/components/dock/modules/TokensModule.tsx:72` | One opener, one Expand rule, always bare+seamless |
| I-03 | Dock | Rows bypass the semi-first rule (`useOpenTokenSemi.tsx:3-5`): Live Tokens (`:343-345`), Terminal (`TerminalModule.tsx:416-420`) and Pre-Sales navigate; only Creator Tokens docks, on the same feed. Swaps rows are inert (`SwapsModule.tsx:274-301`). [D10, DR-6, SEMI-10] | `src/components/dock/modules/LiveTokensModule.tsx:343` | Shared token opener |
| I-04 | Dock | Top Gainers `window.open`s DexScreener and refuses rows with "no in-app page", although the aggregated semi exists (`useCenterDockOpen.tsx:193-196`, `LaunchpadPageLayout.tsx:1903-1913`). [DR-7, SEMI-11] | `src/components/dock/modules/TopGainersModule.tsx:220-228` | `openTokenSemi(toLaunch, {aggregated, favoriteKey})` |
| I-05 | Dock | Unguarded `setDockOverride(null)` in every page owner evicts later takeovers: `LaunchpadPageLayout.tsx:1016-1018,1040`; `PredictionMarketsPageLayout.tsx:362-366,397`; `CommunitiesView.tsx:662,666,698,700`; `CommunityPage.tsx:825,840,850,868,883`; `FratRoom.tsx:173-288`; `LeftSidebar.tsx:408-416`. [D11] | `src/components/launchpad/LaunchpadPageLayout.tsx:1017` | Owner-guarded clears (Phase 3) |
| I-06 | Dock | Close affordances differ: hero ✕, strip ✕, Max and Go Live hand-copied strips (`MaxDockView.tsx:37`, `GoLiveDockView.tsx:107`), no close on TopCommunitiesPanel (`CommunitiesView.tsx:1131-1150`), Clips floating ✕ that PUTs. Escape works in the modal only. [D12, SEMI-13] | `src/components/dock/useDockOrModal.tsx:284,343` | One frame contract, Esc in the dock |
| I-07 | Dock | The modal branch shows two ✕ of different shapes: the shell's `rounded-full` and the semi's own (`useDockOrModal.tsx:425-433`, `semiShared.tsx:38-39`). [SEMI-14] | `src/components/dock/useOpenTokenSemi.tsx:154` | A `bare` mode for TakeoverModalShell |
| I-08 | Dock | Raised/selected cards go stale after replacement or a modal close (`CreatorTokenTimelineList.tsx:559-561`, `TokensModule.tsx:89-98`, `useCenterDockOpen.tsx:188`). TokensModule has no seq guard and falls back to navigation. [D14, SEMI-20, G20] | `src/components/feed/creators/useCenterDockOpen.tsx:125-127` | Derive from `isDocked`/`dockSurface`; add an `onDismiss` option |
| I-09 | Dock | Fixture-only docked views: FratRoom chart and leaderboard (`:197-205,268-277`), the CommunitiesView peek (by design; real cards fall through to `/c`). [D15] | `src/components/frats/FratRoom.tsx:270` | Resolve via `/api/launchpad/[mint]` |
| I-10 | Dock | Live-room hand-off differs per caller: PostCard has none; FeedTabs, useCenterDockOpen and the timeline hand off. [G13] | `src/components/post/PostCard.tsx:865` | Hand off inside the openers |
| I-11 | Dock | The market card's art and title have no click; only the YES/NO chips respond, unlike the token and pre-sale cards (`PreSaleCueCard.tsx:240-276`). [DR-2] | `src/components/cuecards/PredictionMarketCueCard.tsx:277-345` | `onOpen` prop |
| I-12 | Dock | Fixture labelling is uneven: Live Tokens and Collections are labelled; Creator Tokens (`TokensModule.tsx:49-52`), Pre-Sales (`PresalesModule.tsx:38-41`) and Trending (`TrendingModule.tsx:92-94`) are not, against the rule at `DockListRow.tsx:312-316`. [DR-9] | `src/components/dock/modules/TokensModule.tsx:49` | Derive a sample flag; `DockSampleBanner` |
| I-13 | Formatting | About 11 USD formatters. `compactMoney` has no billions tier ("$1500.0M", `money.ts:108-111`); `formatUsdCompact` in cue cards; inline `toFixed(2)` with no separators (`DiamondBundleCard.tsx:147`, `CollectionCard.tsx:77-78`, diamond views); `realToHero` money gives "$35.1" (`MarketplaceCollectionsLanding.tsx:1088-1093`); Trending `formatCount`. `formatSol` is imported in 8 diamond files and never called. [DR-10, VC-08] | `src/lib/marketplace/money.ts:100-130` | One module: usd/compactUsd (K/M/B), one pct, `usdFromNative` |
| I-14 | Dock | Plated (`bg-ink-900/60`, which skips TwoTone, `constants.ts:151-158`) and plateless views use different tones. [DR-11] | `src/components/dock/DockStation.tsx:242` | Opaque themed plate, or all plateless |
| I-15 | Dock | Two state grammars. Card modules use plain text and pill retry (`TokensModule.tsx:115-139`, `PresalesModule.tsx:56-80`). Thesis has no Retry (`PredictionsModule.tsx:61-67`). Collections has inline banners (`:447`). [DR-12] | `src/components/dock/modules/TokensModule.tsx:115` | `DockListRow` state components |
| I-16 | Dock | Collections rows drifted from `DockListRow`: flex `truncate` (`:556`), no `min-w-0`, no `onError`/ring on art (`:274-283`), no focus ring (`:599`), untoned inline `toFixed` change (`:573-582`), banner and empty-state type. [DR-13, VC-10] | `src/components/dock/modules/CollectionsModule.tsx:270-599` | Move to `DockListRow`/`DockRowArt` |
| I-17 | Dock | Collections filters live in-panel with their own dropdown (`:194-264`); others use `DockStripSelect` (`LeaderboardsModule.tsx:244-247`). Token lists can't be sorted. [DR-14] | `src/components/dock/modules/CollectionsModule.tsx:394` | Publish to the strip |
| I-18 | Dock / Diamonds | Visiting Collections overwrites the saved dock module on return to other tabs (`DockStation.tsx:78-82,101-130`). Non-Collections tabs default to trading modules. [MP-07] | `src/components/dock/DockStation.tsx:78-82` | Remember the resolved saved module; choose a marketplace default |
| I-19 | Dock / Collection | `/collections` isn't a dock prefix, so a dock row click kills the dock. `isMarketplaceDockPath` covers `/preview` only (`:258-272`), and the nav row isn't lit there (`LeftSidebar.tsx:627-630`). No back link. [MP-08, DR-8, MP-18] | `src/components/dock/constants.ts:23-43` | Add `/collections`; extend pinned/marketplace helpers; nav matcher; back link |
| I-20 | Semi | Audit details use three back gestures (`:3816-3830,3858-3873,4029-4045`). The token detail is chart-only. Launched rows have a hover but no click (`:4064,4366-4395`). [SEMI-16, SEMI-17] | `src/components/dock/DockSemiExpanded.tsx:3858` | One BackHeader; "Open ticket" |
| I-21 | Semi | No semi is pre-warmed (`AppShell.tsx:181-188`); chunks load at click with no feedback (`useOpenTokenSemi.tsx:96-101`, `useOpenNftSemi.tsx:128`). Inner charts use plain `dynamic()` (`DockSemiExpanded.tsx:480-530`). [SEMI-19] | `src/components/nav/AppShell.tsx:181` | `warmableLazy` plus idle and hover warm |
| I-22 | Semi | "Open predictions" copy survives the Thesis rename (`:4419,4446`). The market semi header lists the wrong tabs (`DockMarketSemiRedesign.tsx:17` vs `:795,1224`). [SEMI-18] | `src/components/dock/DockSemiExpanded.tsx:4419` | Rename; fix header |
| I-23 | Thesis | The live-room deck mixes the cue card (real; YES/NO leaves the room) with `MarketBubble` (fixtures stay in the room). [T5-thesis] | `src/components/liveroom/decks/DecksDrawer.tsx:4240-4251` | One bubble grammar; in-room semi |
| I-24 | Thesis | The LaunchDetailModal drawer uses the legacy `LivePredictionCard` plus a `PredictionBetModal` clone (`:274-368,531-536`). It has its own fetch with no Retry and no refresh after a bet (`:93-119,362,502`). Its presale tab is fixture-only (`:396`). [T7, T8, T13-thesis] | `src/components/launchpad/LaunchModalPresaleDrawer.tsx:93,396,531` | Cue card + `useThesisMarkets` + `reload()`; hide the empty presale tab |
| I-25 | Marketplace | Two Create Collection doors. The modal hardcodes `royaltyBps:0` (`CreateCollectionModal.tsx:308,339`) with no redirect and no `onCreated`. The console has a royalty slider and redirects (`CreateConsole.tsx:698,727,744`); `LeftSidebar.tsx:1090-1105` says they were merged. [MP-09, MINT-12] | `src/components/diamonds/DiamondsView.tsx:485-487,686-688` | Point "+" at `/create?kind=nfts`, retire the modal |
| I-26 | Shell | Stripping `?create=collection` replaces the whole query and drops the tab. [MP-10] | `src/components/diamonds/DiamondsView.tsx:256-261` | Delete only `create` |
| I-27 | Shell | The skeleton always draws the Diamonds tab (`:47`). Detail routes have no `loading.tsx` and inherit the board skeleton. [MP-12] | `src/app/(app)/diamonds/loading.tsx:35-73` | A tab-neutral skeleton; per-route loading |
| I-28 | Preview | The preview marketplace has diverged. Its tabs switch nothing (`:254,262`), Create is a no-op (`:264`) and cards have no links. It adds a Swap tab and a single-search decision (founder 2026-10-07, `:242-247`) that never shipped (`DiamondsView.tsx:455-463`, `DiamondBrowseToolbar.tsx:94-103`). [MP-13] | `src/app/preview/MarketplacePreviewClient.tsx:253-265` | Mount production components; decide on Swap and single search |
| I-29 | Auctions | Demo auctions have no detail link (`:200-202`; `LootBoxCard.tsx:178-180`), while demo collections and listings do route through. [MP-15] | `src/components/auctions/AuctionCard.tsx:200-202` | Resolve demo ids in `getAuctionDetail` |
| I-30 | Shell | Filters, sort and search are not in the URL, so they're lost on "Back to market" (`DiamondListingView.tsx:88-94`). [MP-16] | `src/components/diamonds/DiamondsView.tsx:264,282-284` | Mirror them into the query |
| I-31 | Responsive | Breakpoint hops, against the one-scale rule: browse grid (`DiamondsView.tsx:564`) and strip slide (`:439-450`); DiamondHero (`DiamondHero.tsx:194,205,237`); collection page (`page.tsx:52,101`); item grid (`CollectionItemGrid.tsx:180`); Vault (`DiamondVault.tsx:989,1083,1347,1517,1775`); hero rail 2→1 (`:629-634`); artist cards (% width, px height, `:849-851,925-927`); modal ✕ (`useDockOrModal.tsx:430-433`); `XConnectModal.tsx:72`; `SigmaFiltersModal.tsx:1184`. [MP-17, CL-20, VC-13, CD-18, V13, CL-06, SEMI-24, G22] | `src/components/diamonds/DiamondHero.tsx:194` | Shared `useMeasuredWidth`/`clampScale` hook per block |
| I-32 | Collections tab | Fixture clicks land on a sample page: creator always `@sigma`, null banner, a sentence instead of items (`page.tsx:52-62,157-163`). `/preview` fills fixtures whatever the switch (`CollectionPreviewClient.tsx:6900-6918`). [CL-03, CD-23] | `src/lib/collections/getCollections.ts:297-339` | One rule: sample items marked SAMPLE, or label the cards |
| I-33 | Collections tab | The landing sets the global trending store to "nfts" with no cleanup, so rails elsewhere park on Dex Boost (`useTrendingCategory.ts:25,38-42`, `PageRailAlternator.tsx:57-58`). [CL-05] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1142-1144` | A page-scoped default |
| I-34 | Verification | The seal disagrees across surfaces. The hero forces `demo || c.verified` (`:1100`). Fixture flags differ (`:290-295,339` vs `:995,998`, `landingFixtures.ts:18,21`). There's no seal on the collection page (`page.tsx:74-76`) or in the NFT semi. There are three implementations (`:111-123`, `CollectionsModule.tsx:142-154`, BadgeRow), and CollectionCard ignores `c.verified` (`:97-102`). [CL-07, VC-06, VC-07] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1100` | One `<CollectionSeal>` bound to the real flag |
| I-35 | Collections tab | The "404 Collections" cards link to collections, not tokens; their categories are mostly not 404 and the chain subtitle is wrong (`landingFixtures.ts:16-21`, `:1231`). They use invented %. The dock 404s view refuses fixtures (`Hybrid404sModule.tsx:11-39`). [CL-08, VC-16] | `src/components/collections/MarketplaceCollectionsLanding.tsx:987-999` | Source from the peg and open the token semi, or rename; one fixture rule |
| I-36 | Collections tab | Token rail clicks leave for the Terminal instead of opening the dock token semi. [CL-09] | `src/components/launchpad/PageRailAlternator.tsx:88-95` | `useOpenTokenSemi` |
| I-37 | Collections tab | Artist metrics are hover-only, so touch users never see them (cf. `TrendingDiamondCard.tsx:92`). [CL-10] | `src/components/collections/MarketplaceCollectionsLanding.tsx:866-873` | `[@media(hover:none)]` |
| I-38 | Collections tab | Demo ON flashes the fixture hero while loading. A single real row renders half-empty 2-up. Demo OFF renders null while loading, then shifts (`:577-578,637-638`). Hover differs per card type (VC-17). [CL-11, VC-17] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1174-1182` | Fixture only after `rows!==null`; skeleton; `perView=1` when <2 |
| I-39 | Collections tab | The first frame uses the dock-closed layout, then reflows (`useWideDesktop` initializes false, `DockUxContext.tsx:233-241`). [CL-12] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1131-1134` | Lazy matchMedia initializer |
| I-40 | Type | Three section-header grammars on one page (`:951-956` amber vs `:1227`). Stat labels and values vary (`:507-514,894,1043`, `DiamondHero.tsx:23`, `page.tsx:194-197`, `DockNftSemiView.tsx:686-691`). "Volume" has four names. [CL-13, VC-14] | `src/components/collections/MarketplaceCollectionsLanding.tsx:951` | Marketplace type tokens |
| I-41 | Collections tab | Status, clock, category and chain are fetched but not shown, and the landing has no Mint CTA. The only Mint cards are dev-gated (`CollectionCard.tsx:244-252`). [CL-15] | `src/components/collections/MarketplaceCollectionsLanding.tsx:56-73,445-450` | Status pill, clock, Mint/View CTA |
| I-42 | Fixtures | Two collection fixture universes (`demoCohort.ts:203-269` vs landingFixtures). The landing's creators aren't personas, and the hero invents `@<symbol|chain>` (`:1099`). [CL-16, VC-18] | `src/lib/collections/getCollections.ts:304-306` | Fold into the persona cohort; real creator or nothing |
| I-43 | Collection | Two item grids, `/generate` vs the marketplace items API, with different labels and radii (`CollectionItemGrid.tsx:184-217` vs `CollectionPreviewClient.tsx:2563-2600`). [CD-2] | `src/components/collections/CollectionItemGrid.tsx:79` | The marketplace pipeline only |
| I-44 | NFT semi | Demo ON shows the fixture header, identity and chat subject while pending (`:1647-1651`; inner blocks do show skeletons). [CD-11] | `src/components/dock/DockNftSemiView.tsx:1521-1522` | Skeleton while pending |
| I-45 | NFT semi | "Top holders" labels data the route defines as minters (`:2438,2742`). [CD-13] | `src/components/dock/DockNftSemiView.tsx:2451` | "Top minters" when the gap is present |
| I-46 | Collection | The grid polls `/render` every 5s forever with no job-status check, contradicting `:121`. Buyers see an amber render label (`:175-177`). [CD-14] | `src/components/collections/CollectionItemGrid.tsx:135` | Gate on QUEUED/RUNNING; hide the label from buyers |
| I-47 | Share | Three share targets, none of them the real page: cards → `/diamonds` (`:24-26`), preview → `/preview?view=collection`, semi → `/preview?view=nft`. The page has no heart or share. [CD-16, MP-24] | `src/components/collections/CollectionShareMenu.tsx:24` | `collectionHref(slug)`; add heart and share to the page |
| I-48 | Mint | Numbering is 0-based on chain, in metadata and on the mint buttons, but 1-based in the grids (`nftCoreClient.ts:291,414-416`, `metadata.json/route.ts:33`, `PublicMintButton.tsx:87`, `items.ts:292-293`). [CD-6, MINT-17] | `src/components/collections/CollectionChainPanel.tsx:165` | Founder decision; 1-based display |
| I-49 | Mint | The cNFT toggle is stored, then `/confirm` writes `compressed:false`; mints are mpl-core (`confirm/route.ts:200`). [MINT-13] | `src/components/collections/CreateCollectionModal.tsx:587-597` | Remove or disable it |
| I-50 | Mint | The royalty warning contradicts the slider and the persisted value (`:1622-1653`). [MINT-14] | `src/components/create/CreateConsole.tsx:1499-1504` | Delete the warning and comment |
| I-51 | Mint | Whitelist, hashtag and artwork mode are collected and never sent (body `:680-709`). The whitelist has a "Coming" badge but live inputs; the hashtag and artwork fields have none. [MINT-15] | `src/components/create/CreateConsole.tsx:1120-1127` | Dim under "Coming" |
| I-52 | Mint | Submit refuses only UPCOMING, so a re-post after the window closes still mints (the quote refuses non-LIVE). [MINT-20] | `src/app/api/collections/[id]/mint/submit/route.ts:110-112` | Refuse unless LIVE |
| I-53 | Auctions | Diamonds currency is offered to non-admin NFT sellers and refused (403) on leaving step 2 (`route.ts:115-124`). [T4-trade] | `src/components/auctions/CreateAuctionModal.tsx:644-662` | Hide when `kind==='NFT' && !canLoot` |
| I-54 | Diamonds | Seller proceeds differ by surface: full ask (demo), ×0.9 hardcoded (`DiamondListOnchainForm.tsx:185`), and `sellerProceeds` (`DiamondBuyModal.tsx:230-235`). [T8, V14, VC-19] | `src/components/diamonds/DiamondSellForm.tsx:144-147` | `sellerProceeds()` everywhere |
| I-55 | Money | Diamonds settle in native SOL fixed at list time, so the USD ask drifts (`DiamondBundleCard.tsx:146-147`). Affordability is SOL-only. Mint and auction copy name SOL (`PublicMintButton.tsx:44,69-70`, `realtime.ts:16`, `CreateAuctionModal.tsx:646`). This conflicts with the USD-display/USDC rule. [T14, G12, T21] | `src/components/diamonds/DiamondListOnchainForm.tsx:68-86` | USD (USDC) ask, swap path; USD copy |
| I-56 | Diamonds | The demo buy isn't labelled as play money (resets on reload, `DiamondAccountProvider.tsx:131,237-240`); the BidModal labels it (`:358`). [T16] | `src/components/diamonds/DiamondBuyModal.tsx:197-205` | Sample caption |
| I-57 | Diamonds | Three DiamondAccountProviders (`diamonds/layout.tsx:19`, `DockSemiExpanded.tsx:3332-3335`, `DecksDrawer.tsx:5733-5736`). Dock and room are always demo. [T17] | `src/components/dock/DockSemiExpanded.tsx:3332` | One provider at the shell |
| I-58 | Diamonds | Raw RPC/program errors reach users (`DiamondBuyModal.tsx:106,318`, `DiamondListOnchainForm.tsx:89,216`, `MyListings.tsx:89,170`). [T18] | `src/lib/diamonds/onchain/useDiamondSettlement.ts:107-139` | Map to sentences |
| I-59 | Auctions | "verified cNFT" appears only on demo rows; real rows are hardcoded false (`demo.ts:24,29`, `getAuctions.ts:88`). [T19] | `src/components/auctions/AuctionCard.tsx:162` | Drop it from the demo rows |
| I-60 | Diamonds | Share-menu "Post" publishes immediately with no preview. [T24] | `src/components/diamonds/DiamondActionsMenu.tsx:173` | Route through the quote composer |
| I-61 | Vault | The balance is never shown in the Vault (header `:7-8` claims it is). It only appears in the top-bar dropdown (`SigmaTopBar.tsx:393-397`), with no earn guidance (`DiamondVault.tsx:806,1709,1852`). [V9] | `src/components/diamonds/DiamondsView.tsx:7-8` | Balance chip plus an earn link |
| I-62 | Vault | Two "diamond" leaderboards rank different numbers, and neither is the spendable `greenDiamonds` (`demoCohort.ts:45-58`, `mock-content.ts:102-146`, `credit.ts:8-13`). [V10] | `src/components/diamonds/DiamondLeaderboard.tsx:40-52` | One ranked quantity |
| I-63 | Vault | Three tier-media renderers with different fallbacks (`TierDiamondVideo.tsx:58-82`, `DiamondBundleCard.tsx:93-127`, glyph in the List forms). [V11] | `src/components/diamonds/DiamondVault.tsx:132-189` | One `TierDiamondMedia` |
| I-64 | Vault | The copy claims behaviour analysis ("INSUFFICIENT ENGAGEMENT METRICS", a fixed Hold Potential score) on a flat CSPRNG draw (`DiamondVault.tsx:1590,1599,2271`). [V12] | `src/lib/diamonds/vault.ts:136-145` | Reword as a chance reveal |
| I-65 | Vault | Supply (750/4000/15000, "not enforced") and Recent Reveals are fixtures; no read route exists. [V15] | `src/components/diamonds/DiamondVault.tsx:58-59` | A read route, or hide them |
| I-66 | Theme | `TwoToneTheme` `!important` bases kill `hover:` ink variants on (app) routes, e.g. `MarketplaceCollectionsLanding.tsx:1012`, `DiamondsView.tsx:591`, `MyListings.tsx:122,159`, `DiamondVault.tsx:270-285`. It is mounted at `nav/AppShell.tsx:330`, and some previews (`/marketplace-preview`) mount it too. [VC-03] | `src/components/chrome/TwoToneTheme.tsx:17-31` | White-alpha hovers, or `!important` hover rules |
| I-67 | Loading | Skeletons painted the same tone as their plate: NFT semi `Bar` (`:361-368`, AU_CARD `:892`) and the drawer `SkeletonCard` (`LaunchModalPresaleDrawer.tsx:569-578`). Trending's skeleton fill is ink-800 vs ink-700 (`TrendingModule.tsx:78`; the corner claim was refuted). [VC-04, T12-thesis, DR-19] | `src/components/dock/DockNftSemiView.tsx:364` | `bg-ink-700` |
| I-68 | Hero | The synthesized floor is marked SAMPLE in the dock and semi but not in the hero (`listings.ts:235`). [VC-09] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1101` | Carry the gap flag |
| I-69 | Radii | The same art shows 6, 8 or 10px depending on surface. NftTile is `rounded-2xl` at any size (`:485-497`), AU_ART `rounded-[6px]` (`:894`), dock `rounded-xl`, and `px(8)`/`px(10)` on the landing. DiamondHero is `rounded-3xl` (`:170`), the collection page `rounded-2xl`. The semi ring isn't concentric (`semiShared.tsx:218,226`), and there are literals at `DockSemiExpanded.tsx:4067,6644,6688`. All four radius sources are involved. [VC-12, CL-14, CD-19, SEMI-25] | `src/components/dock/DockNftSemiView.tsx:487` | Art ratio helper (`tailwind.config.ts:56-58`); one card and one hero radius |
| I-70 | Chain | No chain marker anywhere a buyer looks, yet the dock filters by chain (`DockListRow.tsx:28-37`, `DockNftSemiView.tsx:2169-2172`). [VC-15] | `src/components/dock/modules/CollectionsModule.tsx:194` | Founder decision; `ChainChipLogo` |
| I-71 | Trade backend | The buy quote says NO_FEE_MODEL / no royalty, although `SIGMA_NFT_TRADE_FEE_BPS=100` (`nftCore.ts:86-101`) and `royaltyBps` exist (`collection.ts:265-268`). The prose and header (`:19-28,218-221,801-806`) predate mpl-core. [G8, G9] | `src/lib/marketplace/purchase.ts:504` | Read the fee and royalty; rewrite the prose |
| I-72 | Trade backend | The blockers registry is stale. `mockedCount` is always 0, the obsolete GAP_NFT_CHAT_ROOM is listed (`gaps.ts:264-290`), local gaps are missing (`peg.ts:79,97,116`, `holdings.ts:136`), and `field` is a plain `string` (`types.ts:61`). [G10] | `src/app/api/marketplace/blockers/route.ts:104` | Consolidate into `gaps.ts`; literal union |
| I-73 | Money | One module-level display rate is shared by the page and the dock semi; last effect wins (`client.ts:467-483`). [G11] | `src/lib/marketplace/money.ts:60` | Per-surface context |
| I-74 | Trade | Sweep shows raw refusal codes and "Filled N" with no `txHash` check; the semi strips codes (`DockNftSemiView.tsx:1830-1841`). [G15] | `src/app/preview/CollectionPreviewClient.tsx:2416-2431` | Shared formatter and success predicate |
| I-75 | Fixtures | The synthesized listed count (supply×0.72) and floor scan window don't follow the grid predicate (demo only). [G16] | `src/lib/marketplace/listings.ts:151-165` | Count within the window, or label as approximate |

### 3.3 Polish

| ID | Area | Finding | Location | Fix |
|---|---|---|---|---|
| P-01 | Dock | The same ticket is titled "Creator token", "Pre-sale" and "Token" (`LaunchpadPageLayout.tsx:1883-1886,1910`, `useCenterDockOpen.tsx:146`). [D16] | `src/components/dock/useOpenTokenSemi.tsx:147` | Derive the label from the kind |
| P-02 | Thesis | Dead `onExpand` on the thesis semi; stale comments at `LaunchpadPageLayout.tsx:909-914`. [D17] | `src/components/prediction-markets/PredictionMarketsPageLayout.tsx:390` | Drop it or document it |
| P-03 | Shell | The "Search diamonds…" placeholder is the same on every tab. [MP-19] | `src/components/diamonds/DiamondsView.tsx:460` | Per-tab placeholder |
| P-04 | Shell | Two search fields with different chrome (`rounded-xl` vs `rounded-2xl`) and redundant seller matching (`DiamondsView.tsx:309-321,455`). [MP-20] | `src/components/diamonds/DiamondBrowseToolbar.tsx:94` | Drop the toolbar search |
| P-05 | Shell | The error page says "team notified" but only calls `console.error`, and is titled "Diamond Exchange". [MP-21] | `src/app/(app)/diamonds/error.tsx:15-27` | Wire the reporter or drop the claim; use "Marketplace" |
| P-06 | All | Stale comments: `DiamondMarketTabs.tsx:3`, `page.tsx:7`, `DiamondsView.tsx:3-8,492-494`, `MarketplacePreviewClient.tsx:23-24`, `MarketplaceCollectionsLanding.tsx:210-213,1080-1082,1202-1203`, `PageRailAlternator.tsx:10-11`, `diamonds-preview/page.tsx:1-4`, `CollectionsModule.tsx:375-376`, `DockListRow.tsx:8-10`, `PresalesModule.tsx:4-5`, `useOpenNftSemi.tsx:92-97`, `CollectionCommunity.tsx:10-18,35-37` (user-visible "being wired up"), `[slug]/page.tsx:13-17`, `settle.ts:14-15`, `DiamondBuyModal.tsx:11`, `DiamondBundleCard.tsx:141,162`, `DiamondVault.tsx:17`, `ClipsModule.tsx:3-6`, `DockStation.tsx:191`, `nftCore.ts:98-100` (claims 500 bps; contracts are 100), `holdings/[handle]/route.ts:7-8,97-117`, `listings.ts:28-31`, `LaunchModalPresaleDrawer.tsx:3-26,593-597` plus aria-labels `:155,236`, `ThesisMarketsBoard.tsx:4-8` (dead export). [MP-22, CL-17, CD-22, T26, V19, SEMI-23, G19, T11/T14-thesis, MINT-16 part] | `src/components/diamonds/DiamondMarketTabs.tsx:3` | Fix in the PRs that touch each file |
| P-07 | Dead code | DockCueBands' paired branch (`DockStation.tsx:214`); the TokensModule `dockedMint` ring (`:144-151`); ~1,800 dead lines in DockSemiExpanded (`:186-197`, ~825-2311, 2776-2985); unused `DiamondCube`, `formatSol` and the ScanConsole `outcome` prop. `MAX_DOCK_MODULES` and the full defaults are *not* dead (`api/me/dock/route.ts:11-64`). [DR-16, SEMI-22, V19] | `src/components/dock/modules/DockCueBands.tsx:42` | Delete or archive |
| P-08 | Server | Every tab's loaders run on every request, and the market is fetched twice (`layout.tsx:14`, no `cache()`). [MP-23] | `src/app/(app)/diamonds/page.tsx:35-45` | React `cache()`; tab-aware loading |
| P-09 | Collections tab | Flex `truncate` doesn't ellipsize (`:466,1033`); 3px dot targets (`:742`); invented aria numbers (`:537`). [CL-18] | `src/components/collections/MarketplaceCollectionsLanding.tsx:466` | Span truncate, padded hit area, `aria-hidden` |
| P-10 | Hero | Newest-first order can put test rows in "Featured" (`route.ts:163-167,298-300`). [CL-19] | `src/components/collections/MarketplaceCollectionsLanding.tsx:1177` | Curated ordering |
| P-11 | Collection | Status shows the raw enum; no clock. [CD-20] | `src/app/(app)/collections/[slug]/page.tsx:119` | Map to copy with `clockIso` |
| P-12 | Collection | No empty state or first-load skeleton for the grid (`:238-241`). [CD-21] | `src/components/collections/CollectionItemGrid.tsx:162` | Header plus message plus skeleton |
| P-13 | Mint | The EVM chain reason is CLI text shown to creators (`CreateCollectionModal.tsx:641-651`). The fee half of MINT-16 was refuted: contracts are 100 bps. [MINT-16] | `src/lib/mint/adapter.ts:119-124` | User copy |
| P-14 | Mint | A free drop reads "$0.00" on the card and "Free" / "—" on the page. [MINT-21] | `src/components/collections/CollectionCard.tsx:77-78` | Shared `mintLabel` |
| P-15 | Mint | The mint result headlines SOL and raw addresses (`CollectionChainPanel.tsx:58,127`), against `page.tsx:99-100`. [MINT-22] | `src/components/collections/PublicMintButton.tsx:45` | Lead with USD; explorer link |
| P-16 | Mint | The done pane prints `/{slug}` as plain code, and it's the wrong path. [MINT-23] | `src/components/collections/CreateCollectionModal.tsx:416-420` | "View collection" button |
| P-17 | Trade | Money modals differ in z-index and radius (`DiamondBuyModal.tsx:114,126`, `DiamondActionsMenu.tsx:315`). [T22] | `src/components/auctions/BidModal.tsx:349-351` | One TradeSheet shell |
| P-18 | Auctions | A leading bidder can't raise their bid (the server supports it, `bid/route.ts:202-204`). [T23] | `src/components/auctions/BidModal.tsx:536` | "Raise to $X" |
| P-19 | Auctions | Toast deps miss `avSolUsd`. [T25] | `src/components/auctions/AuctionsView.tsx:136-139` | Add the dep |
| P-20 | Vault | "Added to your collection" has no serial or link. [V16] | `src/components/diamonds/DiamondVault.tsx:1543` | Portfolio or explorer link |
| P-21 | Vault | Share omits the URL that Post includes (`:938`). [V17] | `src/components/diamonds/DiamondVault.tsx:950-957` | Add `diamondShareUrl()` |
| P-22 | Vault | Portfolio hardcodes the odds. [V18] | `src/components/portfolio/PortfolioPanels.tsx:768` | From `VAULT_PRIZES` |
| P-23 | Dock | No Vault or diamond dock surface; the Vault tab shows the generic stack. [V20] | `src/components/dock/constants.ts:322-340` | Founder decision (later cycler kind) |
| P-24 | Dock | Card caps differ (4 / 4 / 12 / 12 / 25 / 96), with no "see more" on the card modules. [DR-17] | `src/components/dock/modules/TokensModule.tsx:33` | One cap plus a footer |
| P-25 | Dock | Top Gainers paints a flat 0.00% green. [DR-18] | `src/components/dock/modules/TopGainersModule.tsx:193-198` | Neutral for 0 |
| P-26 | Theme | Hairlines that TwoTone doesn't repaint: `ring-ink-700` (`DockListRow.tsx:101,110`, `DockNftSemiView.tsx:894`), `border-ink-700/70` (`CollectionsModule.tsx:428`), `border-white/10` (`DockNftSemiView.tsx:2134`). [VC-11] | `src/components/dock/modules/DockListRow.tsx:101` | Literal `#232723` |
| P-27 | Thesis | Drawer empty copy claims admin approval (`[mint]/thesis-markets/route.ts:10-24`). [T9-thesis] | `src/components/launchpad/LaunchModalPresaleDrawer.tsx:503` | "Post one from the token page" with a link |
| P-28 | Thesis | Esc closes the whole drawer from the dropdown or bet view. [T10-thesis] | `src/components/launchpad/LaunchModalPresaleDrawer.tsx:134-140` | Layered Esc |
| P-29 | Dock | Leaderboards "Rooms" is always empty. [SEMI-21] | `src/components/dock/modules/LeaderboardsModule.tsx:143-144` | Hide or disable |
| P-30 | Holdings | Up to ~40s cache after a mint (`holdings route.ts:242`, `client.ts:95`). [G18] | `src/components/collections/PublicMintButton.tsx:46` | Cache bust |
| P-31 | Auctions | Auctions aren't reachable from NFTs (`Auction` has no `collectionId`, `gaps.ts:292-309`). [G21] | `src/components/auctions/useAuctionChannel.ts:49` | `Auction.collectionId` + `itemIndex` |

---

## 4. Ideal flow: browse → mint → trade

| # | Step | Ideal | Today |
|---|---|---|---|
| 1 | Enter | Nav "Marketplace" lit on `/diamonds` and `/collections/*`. Every CTA deep-links its intent (`?tab=vault`, `?list=<assetId>`, `?tab=collections&category=404`). | **Partial**: nav works; Vault and List links are wrong (B-21); the row is unlit on collections (I-19) |
| 2 | Browse collections | Featured hero (curated, status/clock/chain/floor, correct labels, SAMPLE where synthesized) plus a paged "All collections" grid filtered by the header search, category and chain, at every width | **Partial**: hero ≤6, mislabelled (B-19, B-20); search dead (B-18); full list only in the dock at ≥1200px |
| 3 | Dock companion | Dock stays on `/diamonds/*` and `/collections/*`, Collections pinned, saved module preserved | **Partial**: dock lost on `/collections` (I-19); saved module clobbered (I-18) |
| 4 | Token side (404 / pegged) | Rail and 404 cards open the token semi in the dock (column-linked peg only) | **Missing**: rail navigates (I-36); 404 grid is fixtures linking to collections (I-35); the peg heuristic trades on `/preview` (B-60) |
| 5 | Collection page | Back link; heart and share to the real URL; seal; stateful mint block for every viewer | **Partial**: page exists; no back, share, seal or mint states (B-32, I-34, I-47) |
| 6 | Create | One door (`/create` NFTs); Solana only, wallet prompted; validated; failures land on the page with "Finish on chain" | **Partial**: two doors (I-25); chainless traps (B-37, B-38); false success (B-35, B-36); free Diamonds mint (B-34) |
| 7 | Art | Single-art edition or trait layers → Generate → Render before the first mint | **Missing**: no generate UI (B-40); first mint locks the art (B-41) |
| 8 | Mint | Buyer mints the next index; USD copy; result links to the item; grid tile flips to "Owned by @you"; numbering consistent | **Partial**: Solana mint is real; owner not attributed (B-27); numbering split (I-48); SOL copy (P-15); creator stuck case (B-42) |
| 9 | Item | Grid tile → NFT semi in the dock (modal below 1200px) with real owner, traits and activity; honest failure states | **Missing in production**: tiles inert (B-22); semi works only on `/preview`, with lister/follow/failure bugs (B-28 to B-30) |
| 10 | Expand | ⤢ → real `/collections/[slug]/[index]` page using the same data, prev/next in the collection, share to that URL | **Missing**: fixture page (B-24, B-25) |
| 11 | Trade: buy | One TradeSheet, USD price, fee + royalty from one source, USDC under the hood; until settlement exists, Buy is disabled with the reason | **Missing** for collection NFTs (B-23, B-31, I-71). Diamonds: **partial**, real behind the flag with self-buy, null-price and dead-connect bugs (B-52 to B-55) |
| 12 | Trade: list | Owner lists fixed-price from the item or "Mine" with the asset preselected | **Missing** for collection NFTs. Diamonds: **partial**, fake demo list, flag-off Vault win unlistable, stale grid (B-48 to B-51) |
| 13 | Trade: auction | Auction an owned, escrowed asset; USD bids; atomic settle; notifications; "Mine" view | **Partial**: board, bids and Diamonds locks are real; not tied to an asset (B-46); SOL claim fake (B-44); ended auctions vanish (B-47) |
| 14 | Cycle | Rail chips and `[ ] { }` reach token, market, NFT (and pre-sale if flagged) on demand | **Missing** (B-01); the §1.3 plan builds it |

---

## 5. Proposed order of work and open questions

### 5.1 PR-sized slices

Each slice is independent unless noted.

1. **Phase 0a (D7):** pass the modal opts (B-06). One line.
2. **Phase 0b:** one exported takeover-height constant.
3. **Session dock fix:** `setPageDockExtended` in CommunitiesView and both preview clients (B-03).
4. **Deep links:** Vault links → `?tab=vault`, a `?list=` / `?create=listing` handler, and `?create=collection` param preservation (B-21, I-26).
5. **Thesis redirect stop-gap:** forward `?market=` (B-05). PredictionsModule switches to `/api/thesis-markets` (B-04, I-11).
6. **Cycler Phase 1:** context tag, rail, driver, `useOpenMarketSemi`, Terminal frame wrap, market tag, empty cards, keys (B-01, part of I-01).
7. **Collections tab correctness:**
   - wire the search (B-18)
   - hero labels, verified flag and SAMPLE floor (B-20, I-34, I-68)
   - fixture only after load (I-38)
   - layout-effect `dockOut` (I-39)
   - trending store cleanup (I-33)
   - 404 grid scale (B-63)
8. **All-collections paged grid** in the column (B-19), reusing the dock row grammar or `DockListRow`.
9. **`/collections` as a dock route:** prefix, pinned default, nav matcher, back link, `profileHref` (I-19, B-33).
10. **Item click-through:** `CollectionItemGrid` tiles → `useOpenNftSemi`; semi fixes for lister/follow/failure/pending (B-22, B-28 to B-30, I-44); disable Buy with the reason (B-31).
11. **Solana owner attribution** via `Mint.itemIndex` in items, holders and holdings, plus Token-2022 (B-27, B-61).
12. **Real item route** `/collections/[slug]/[index]` and repointing ⤢ and share (B-24, B-25, I-47). Hide ⤢ until it exists.
13. **Mint safety:**
    - refuse Diamonds-priced or unpriced rows (B-34)
    - wallet prompt and no chainless Solana (B-37)
    - Robinhood off (B-38)
    - validation (B-39)
    - submit window end (I-52)
    - re-post figures (B-43)
    - stuck pending (B-42)
14. **Single create door:** marketplace "+" → `/create`; retire the modal (I-25, B-35, B-36, I-49, P-16).
15. **Stateful mint block plus numbering decision** (B-32, I-48, P-11).
16. **Art step:** generate UI or a single-edition choice; gate the first mint (B-40, B-41).
17. **Vault honesty:**
    - refunded state (B-56)
    - tab lock mid-scan (B-57)
    - `balanceKnown` (B-59)
    - drawer price seed (B-58)
    - copy reword (I-64)
    - balance chip (I-61)
18. **Diamonds list loop:**
    - real owned cNFTs regardless of flag (B-49)
    - carry `assetId` (B-50)
    - drop the fake success (B-48)
    - refresh after list or cancel (B-51)
    - self-buy guard, null-price gate, connect button, error mapping (B-52 to B-55, I-58)
    - one proceeds helper (I-54)
19. **Auctions honesty:** SOL claim copy, loot box CTA, asset picker or copy, "Mine" plus notify plus cancel, currency gating (B-44 to B-47, I-53, I-59).
20. **Cycler Phase 2:** collapse the token copies; dock rows open semis; Top Gainers aggregated (I-02 to I-04, I-08).
21. **Cycler Phase 3:** `onReplaced` and owner-guarded clears; route the remaining raw writers through the gate (B-02, B-07, I-05).
22. **Semi internals:**
    - thesis in the creator audit (B-09)
    - market audit wallet (B-10)
    - audit diamond buy (B-11)
    - dead menus (B-12)
    - one BackHeader (I-20)
    - pre-warm (I-21)
23. **Visual system:**
    - shared scale hook applied to DiamondHero, browse grid, collection page, item grid and Vault (I-31)
    - formatter consolidation (I-13)
    - radii in all four sources (I-69)
    - TwoTone-safe hovers (I-66)
    - skeleton tones (I-67)
    - one seal (I-34)
    - type tokens (I-40)
    - `CollectionsModule` → `DockListRow` (I-16)
24. **Trade backend truth:** fee and royalty in the quote, prose, blockers registry, per-surface rate (I-71 to I-73); peg refusal unless column-linked (B-60).
25. **Preview retirement:** `/preview` mounts production components; decide Swap and single search (I-28, B-26).
26. **Comment and dead-code sweep** (P-06, P-07), folded into each PR above where possible.

### 5.2 Open questions for the founder

1. **Pre-sales:** flip `PRESALES_SURFACED` so pre-sales join the cycler and dock, or keep them hidden? (B-16)
2. **Keyboard:** are `[ ] { }` and `Esc` acceptable global dock keys at ≥1200px?
3. **Vault in the cycler:** should the Vault or diamonds be a cycler kind or dock module? (P-23)
4. **Thesis module:** should the dock "Thesis Markets" module show thesis markets (and prediction markets elsewhere), or be renamed "Predictions"? Should regular prediction markets get a browsable surface at all? (B-04)
5. **Canonical collection page:** is CollectionPreviewClient the spec for `/collections/[slug]`, to be ported block by block, or should production stay simple and link out to it? (B-26, I-43)
6. **Dock on collection pages:** should `/collections/[slug]` open with the dock extended or retracted? (I-19)
7. **Numbering:** 1-based display everywhere? Should metadata and asset names change for new mints only? (I-48)
8. **Diamonds as currency:** remove Diamonds pricing for user collections, or build a diamond-debit mint? (B-34)
9. **Robinhood NFTs:** hide Robinhood for NFTs until an EVM deploy and mint client exists? (B-38)
10. **Diamond settlement:** keep SOL-fixed asks with visible drift, or move to USD (USDC) asks with a silent swap? (I-55)
11. **Collection NFT secondary market:** extend the diamonds listing program to mpl-core, or label it "Trading opens soon"? Same question for auctions: escrowed asset plus USD bids? (B-23, B-46, P-31)
12. **Vault copy:** accept a chance-based reveal, or actually feed behaviour into the odds? (I-64)
13. **Chain marker:** do NFT rows inherit TokenRow's no-chain-badge rule, or show a chain marker? (I-70)
14. **404 grid:** hide it until a peg column exists, or keep the fixtures with a SAMPLE banner? (I-35)
15. **Hero order:** curated featured ordering (admin flag) vs newest-first? (P-10)
16. **Leaderboards:** which number do the diamond leaderboards rank: spendable Green Diamonds or engagement points? (I-62)
17. **Earlier decisions to confirm:** the single-search decision and the Swap tab from the 2026-10-07 preview. Ship or drop? (I-28)