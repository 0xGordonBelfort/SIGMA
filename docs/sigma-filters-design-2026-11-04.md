# Sigma Filters: graded breakdown and component spec (2026-11-04)

**Design only. Nothing is implemented.** Nothing here changes code, data or the database until you say go.

- **Code:** `94feea33`.
- **How it was checked:**
  - Three agents inventoried the code in parallel: the DEX board's filter and data, the Terminal's filter and data, and the UI, state and gate layer. Every field below is cited to the file and line its data comes from.
  - I mapped each Axiom field against that inventory and wrote the first draft.
  - Four independent reviewers then checked the draft: the citations in §2, the citations in §3–§5, coverage against your brief and insert, and gates plus internal consistency. They found 37 issues. I re-checked the two high-severity ones against the code; both held:
    - the Hyperliquid slug, which is `hyperevm`;
    - a Stage 1 step that would have reopened finding F215, which you deferred.
  - A second pass, one citation check and one consistency check, read the revision and found 10 more. The main one: coverage must be worked out per tab, not only per board (§3.3).

  Every verified fix from both passes is in this revision.
- **Axiom reference:** your four Pulse Filters screenshots. Axiom's own behaviour beyond what those screenshots show (for example, exactly how its presets save) is inferred, not observed.
- **Not seen:** beta, a production build, or any of this in a browser. No vendor (DexScreener) payload was inspected live.
- **Abbreviations:**
  - DS = `src/components/launchpad/DexScreener.tsx`
  - DSD = `src/components/launchpad/dexScreenerData.ts`
  - UDR = `src/components/launchpad/useDexRows.ts`
  - TB = `src/components/launchpad/TerminalBoard.tsx`
  - TBR = `src/app/api/terminal/board/route.ts`
  - TSRC = `src/lib/terminal/source.ts`
  - LPL = `src/components/launchpad/LaunchpadPageLayout.tsx`
  - TSP = `src/components/chrome/TradeSettingsPanel.tsx`

## 1. The short version

**Today's filter grades F against Axiom's.** Sigma has about 5 of Axiom's roughly 55 controls, in any form: Market Cap, Volume and Liquidity ranges on the DEX board, keyword search, and Clear all. The Terminal has three column checkboxes. On live data two of them do nothing and the third empties every column (§2.4). Most areas grade D: the data or a reusable pattern exists, but the control does not.

**The foundations grade C.** Sigma already stores the data behind about half of Axiom's fields. Much of it is never served to the boards:
- **Holders, socials, lifecycle phase and the creator's wallet** are on `/api/launchpad/live`, but the DEX join throws them away (DSD:211-226).
- **Website and Telegram** are on `TokenLaunch`, but the Terminal route never serializes them (TBR:139-220).
- **Buys and sells** are recorded per trade (`TokenTrade.side` on the curve, `DexSwap.solToToken` after graduation) and counted per mint by `/api/launchpad/[mint]/trades` (:166-177), but never served to either board.

**What the spec does:**
- One Sigma Filters modal replaces the DEX Filter dropdown and the Terminal's per-column Filters popovers.
- One store drives both boards, with one on/off switch beside every Filter button.
- The layout follows Axiom verbatim, restyled in the warm charcoal and green palette.

**It never fakes a field.** Each field is in one of four states:

| State | What it means for the field |
|---|---|
| Real today | Enabled. |
| Stored but not served | Enabled once it is served. That is a code change with no migration (Stage 2). |
| Needs a migration or new ingest | Shown disabled, marked "No data yet" (Stage 3, which needs your explicit go). |
| No source at all, or mock-only | Shown disabled, marked "No data yet". |

**Recommended decisions the spec is built on.** Each one is open for you to overturn (§5):
- **The on/off switch** is one master switch shared by the DEX board and the Terminal.
- **Chain scope.** Axiom's header chain icon picks which chain's rows the filters govern, and the default is All chains. The Apply pill is a single button reading "Apply to ◎ only" for a chosen chain, or "Apply to all chains".
- **The DEX board follows the Migrated tab's filter set.** It lists pools that are already trading.
- **An unknown value is not zero.** It fails a bound that is set, instead of being coerced to 0. A field a board doesn't carry is skipped on that board, not failed.
- **The switch takes the layout toggle's footprint in the DEX nav,** and row density moves to the Display tab. The Filter cluster stays the same width, so the CI gate `verify-dex-droplet` holds unchanged.
- **Stage 1 does not reopen F215,** your 2026-09-27 deferral of the Terminal's null-to-0 USD figures. The filter adapter treats the Terminal's 0 cap and volume as unknown instead.

## 2. Graded breakdown: current Sigma filter vs the Axiom reference

### 2.1 Scale

| Grade | Meaning |
|---|---|
| **A** | Matches Axiom's control and mechanic on both boards, with real data on both. |
| **B** | Matches on every board that serves the data. Any gap is cosmetic. |
| **C** | A weaker form of the control exists, or it exists on one board while the other board serves the data but has no control. |
| **D** | Only a precursor exists: the data, or a reusable pattern, but no control. |
| **F** | Nothing: no control, and no data on either board. |

**Data codes**, per board:
- **R**: real today.
- **P**: partial. The caveat is in the note.
- **S**: stored but not served. Needs a code change, no migration.
- **M**: needs a migration, a new ingest source or a vendor integration. Not authorized.
- **mock**: the API hardcodes the value (0, null or false), so it must never back a filter.
- **—**: no source at all.

### 2.2 By area

| Area | Axiom | Sigma today | Grade |
|---|---|---|---|
| Presentation | Centered modal, gradient blur behind it | DEX: a 300px dropdown (DS:2748-2886). Terminal: an upward body-portal popover per column over an unblurred transparent scrim; only the 224px panel itself has `backdrop-blur-md` (TB:478-605). | **D** |
| Header | Search, title, chain icon, presets 1/2/3, import, export, share, close | One saved slot on the DEX (`sigma:dex:savedFilters`, DS:2436). No import, export or share. Terminal P1/P2/P3 are **trade** presets, not filter presets (`tradePresets.ts:40`). | **D** |
| Column tabs | New Pairs / Final Stretch / Migrated, each with its own filter set | DEX: one shared set (DS:3069). Terminal: three columns (New / Rising / Graduated), each holding its own set of 3 unpersisted booleans (TB:87-95, 236-240). | **D** |
| Display tab | (your addition) | The views, layout toggle, time range and Age sort exist on the DEX. Only the view persists, and only through Save Filters. Density, time range and Age sort reset on reload (DS:2907-2912). | **C** |
| Keywords | Search and Exclude chip inputs | DEX: one free-text query. Terminal: a global query plus a per-column query, ANDed (TB:206, 260-268). No exclude, no chips. | **D** |
| Protocols | 12 launchpad chips, Show more 17, Select All, count badge | Venue IDs exist for Pump, Moonshot, Four.meme, Meteora DBC and LaunchLab (DSD:828-835), used only by the Memes tab. "Sigma launches only" is a switch. | **D** |
| Quote Tokens | SOL / USDC / USD1 / STOCK / OTHER | No control. The data is real on both boards. | **D** |
| Audit | 8 min/max rows, unit dropdown on Age | Nothing on the DEX. The Terminal's "Hide bundled" is a fixed threshold on a mock field. | **D** |
| Metrics | 8 min/max rows | DEX: Market Cap, Volume (24h) and Liquidity (DS:2812-2835). Terminal: none. | **C−** |
| Socials | Socials toggles, handle lists, X metrics | No control. Sigma rows store Twitter, Website and Telegram. | **D** |
| Footer | One "Apply to ◎ only" pill | Live-apply. Persisting needs a separate Save Filters button (DS:2861-2866). | **D** |
| Shared state | (your brief: same state on DEX and Terminal) | The DEX filter is component-local and not exported (DS:2391, 3069). The Terminal's lives in each column's useState. | **F** |
| Accessibility | n/a | The DEX switch has no `role=switch` (DS:2836-2858). The Terminal CheckRow has no checked state (TB:660-686). | **D** |

**Overall: F on parity** (about 5 of 55 controls), **C on foundations.**

### 2.3 Field by field

The column "Stage" gives the stage at which the field becomes enabled. "off" means it is shown disabled until Stage 3, and Stage 3 needs your explicit go. Stages are given per board. A field is enabled only on the tabs where a board that carries it reads the set, and the DEX reads only Migrated (§3.3).

**Header, tabs and footer**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| Search (find a filter) | — | F | n/a | n/a | 1 |
| Chain icon (scope) | — (no chain control anywhere; UDR never sends `?chain=`, UDR:113) | D | R (`row.chain`, DSD:48-54) | R (`chain` served, `solana` or `robinhood` only, TBR:141) | 1 |
| Presets 1/2/3 | DEX: one Save slot | D | R (local) | R (local) | 1 |
| Import / Export / Share | — | D | R (the set is plain JSON) | R | 1 |
| Reset | DEX: Clear all → empty, persisted (DS:2756-2779) | C | R | R | 1 |
| New Pairs tab | DEX: a "New Pairs" *view* (<72h). Terminal: New column | D | R (age) | R (bucket, TBR:130-136) | 1 |
| Final Stretch tab | Terminal: Rising column (≥35% curve, not "near graduation") | D | S (Sigma rows only; `bondPct` is only on `/newest`) | P (Rising ≠ final stretch) | 1 |
| Migrated tab | Terminal: Graduated column | D | S (phase dropped by the join, DSD:211-226) | R | 1 |
| Apply to ◎ only | Save Filters (DS:2861-2866) | D | R | R | 1 |

**Keywords**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| Search Keywords | DEX top-bar query (DS:3123-3134); Terminal global plus column search (TB:260-268) | C | R (ticker, name, address, creator; creator is empty on real rows, DSD:301) | R (ticker, name, creator handle) | 1 |
| Exclude Keywords | — | D | R | R | 1 |

**Protocols**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| **Sigma** (Sigma-only chip, not in Axiom) | "Sigma launches only" switch (DS:2511) | C | R (`isSigma`; the join is capped at the top 100, live/route.ts:66) | R (every row) | 1 |
| Pump | Memes-tab venue check only | D | P (`pumpfun`/`pumpswap`, deepest pool only, null on a database missing the 2026-10-23 SQL) | — | 1 |
| Pump variant sub-icons | — | F | — (no variant field) | — | off |
| Moonshot | same as Pump | D | P (`moonshot`) | — | 1 |
| Bonk | same as Pump | D | P (`launchlab` is a shared engine, so mapping it to Bonk is unverified) | — | off until verified |
| Mayhem, Bags, Bonkers, Rise Rich, Stonkfun, Printr, Liquid, Surge, Soar | — | F | — | — | off |
| Show more (Axiom: 17 more launchpads) → Sigma: Four.meme, Meteora DBC, Other DEX, Unknown venue | — | D | P (`fourmeme`, `meteoradbc`, raw `dexId`) | — | 1 |
| Select All / count badge | — | F | UI | UI | 1 |

**Quote Tokens**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| SOL | — | D | R (`quoteSymbol`, W-prefix normalised) | R (a null or native key on a `solana` row; a Robinhood row's null key is native ETH, which counts as OTHER under All chains) | 1 |
| USDC | — | D | R | R, but 0 rows today: non-native pairs are off (quoteAssets.ts:207) | 1 |
| USDT (your text) / USD1 (Axiom) | — | D | R (symbol match; `USDT0` variant) | — (no registry key, so the chip matches nothing) | 1 |
| STOCK | — | D | P (the mapper applies the equity registry to the row's own token, never to its quote, DSD:146-169. The filter adapter classifies `quote.address` against the registry itself, so no mapper change) | R (`isEquityQuote`), but 0 rows today: STRCx is refused by the same interlock (quoteAssets.ts:156-160, 207) | 1 |
| OTHER | — | D | R (the complement; null-quote rows land here) | R | 1 |

**Audit**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| Recent Visitors | — | F | — | mock (`views` = 0, TBR:183) | off |
| Age (min/max, unit s/m/h/d) | DEX: Age sort only (DS:3387-3396) | D | R (`pairCreatedAt`; null for old pairs) | R (`liveAt ?? createdAt`) | 1 |
| Top 10 Holders % | — | F | — | mock (`top10Pct` = 0, TBR:180). The real figure needs M: a per-mint RPC route, not batchable, never called | off |
| Dev Holding % | — | F | — | M | off |
| Snipers % | — | F | — | mock (and a wallet count, not a %) | off |
| Insiders % | — | F | — | mock | off |
| Bundle % | Terminal "Hide bundled" (>12%) | D | — | mock (`bundlePct` = 0) | off |
| Holders | — | D | S (`/live` serves `holders`; the join drops it, and the row hardcodes null, DSD:370) | R (`holderCount`) | 1 Terminal, 2 DEX |

**Metrics**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| Liquidity | DEX range (DS:2828-2835) | B | R (null coerced to 0, DSD:366) | — on the board (curve reserves are served only as a %; graduated pool reserves are not mirrored) | 1 DEX, off Terminal |
| Volume | DEX range, always 24h (DS:2507) | C | R (24h, plus 5m/1h/6h) | R (24h only) | 1 |
| Market Cap | DEX range + $3K default | C | R (null → 0, DSD:342) | R (null → 0, TBR:149; F215, deferred) | 1 |
| B. curve % | — | D | S (Sigma rows only) | R | 1 Terminal, 2 DEX |
| Global Fees Paid | — | D | — | S, partial (graduated `DexSwap` fees only; curve trades carry no fee column) | off (a whole-life figure needs Stage 3's curve fee aggregate) |
| Txns | — | D | R (24h; the by-window map keeps nulls) | P (lifetime curve count; a 24h count needs serving) | 1 DEX, 2 Terminal |
| Num Buys / Num Sells | — | D | M (the vendor sends them, and the sync sums them away, dexscreener.ts:442-449) | S (`TokenTrade.side` + `DexSwap.solToToken`; counted per mint today by `/api/launchpad/[mint]/trades`) | 2 Terminal, off DEX |

**Socials**

| Axiom | Sigma today | Grade | DEX | Terminal | Stage |
|---|---|---|---|---|---|
| **Sigma Handles** include/exclude (your insert) | — | D | S (`/live` serves only the creator's **wallet**, serialize.ts:196; the handle needs a `createdBy` include, as `/newest` has; external rows have none) | R (`creator.handle`), but it falls back to the wallet or `"unknown"` (TBR:165), so the adapter must drop those | 1 Terminal, 2 DEX |
| Dex Paid | — | F | — (the vendor's paid-profile endpoint is not called anywhere) | n/a | off |
| Twitter | — | D | S Sigma rows, M external | P (the mapper invents `x.com/<handle>` when empty, TSRC:297) | 2 |
| Website / Telegram | — | D | S Sigma rows, M external | S (not serialized). The Telegram icon is fabricated as `t.me/<creator>` today | 2 |
| TikTok | — | F | — | — (no column) | off |
| At Least One Social | — | D | as above | as above | 2 |
| Only Pump Live → Only Live (Sigma rooms) | — | D | S (two different `creatorLive` exist, neither on `/live`: `/newest` means the creator has any LIVE stream (:21, 135-150); `/api/launchpad/[mint]/live-rooms` means the creator is live **featuring this mint** as TRADE or OVERLAY, and only when `?creator=` is passed (:140-151, 208-211)) | S (`Stream.creatorId` and the `StreamToken` index are stored; not served on the board route) | 2 (adopts the featuring-this-mint meaning, §3.11) |
| X profile only / No X link / Only X, no other links | — | D | derived from the URLs above | same | 2 |
| Include Twitter Handles (≤10) | — | D | derived from the Twitter URL | same | 2 |
| Twitter Followers / Following | — | F | — (no X enrichment) | — (`creator.followers` is the **Sigma** count) | off |
| X Reuses / Hide reused X (Above N) | — | D | S Sigma rows (group-by on `twitterUrl`) | S | 2 (Sigma rows) |
| X Renames | — | F | — | — | off |

### 2.4 What today's filters get wrong, which the redesign fixes

1. **The Terminal checkboxes, on live data** (TB:273-278; TBR:175, 180, 182):
   - "Pro holders only" empties every column, because `proTraders` is hardcoded 0.
   - "Hide bundled" does nothing, because `bundlePct` is always 0.
   - "Hide dev-sold" does nothing, because `soldAgoMinutes` is always null.
2. **The $3K comment is wrong.** The comment says the default "excludes nothing today" (DS:2426-2427). In fact it hides every row with an unknown market cap, because the mapper turns null into 0 (DSD:342).
3. **The Volume filter ignores the time range.** It always reads 24h (DS:2507), and so does Top Gainers (DSD:916-917), whatever window the table shows.
4. **Edits revert on reload** unless you press Save. Only Save and Clear all write storage (DS:2774, 2864).
5. **The Terminal Filters button gives no sign that a filter is on** once its panel closes (TB:450-457).
6. **The pair tile and graduation tile are wrong on real rows.** The pair tile says "Pairs with SOL" on every external pair (DSD:236). The graduation tile reads "Not graduated yet" on graduated Sigma rows, because the join drops `phase` (DSD:333).

## 3. Component spec

### 3.1 Surfaces and entry points

**Covered:** the two token boards that have a Filter button today:
- the DEX board (LPL `activeTab === 'dex'` → DexScreener);
- the Terminal board (TerminalBoard).

The two never mount at the same time (LPL:1658-1712), which is why shared state has to be a persisted store and not React state (§3.2).

The DEX board itself is gated. DexScreener mounts only under `NEXT_PUBLIC_DEMO_MODE`, the review-only `forceDexScreener`, or a development build on the mock terminal source (LPL:1670-1672). Any other build shows the "DEX screener coming online" placeholder (LPL:1686-1699). The store and switch reach the DEX wherever DexScreener is mounted. Ungating the screener is a separate decision, outside this spec.

**Not covered** (§5 Q7):
- `/dex` (DexPageLayout), which has no Filter button;
- the dock's Terminal module, which has its own feed and bucket rule (TerminalModule.tsx:42-75);
- the Liquidity section's pool Filters (LiquiditySection.tsx:728-739), which filter pools, not tokens;
- the trending rail;
- the NFTs tab. On NFTs, the Filter button and its switch are disabled, as they are today.

**The control pair: `SigmaFiltersButton`.** One component, used on both boards:
- **Filter button.** It opens the modal on a given tab.
  - **The dot.** It shows a green dot while the set that board uses has any active filter constraint, including the $3K baseline (DS:2697, 2737). The dot is solid while filters are on and hollow while they are off.
  - **The view.** It keeps the active view's icon (DS:2741-2745). Today a selected view also lights the dot (`filtersActive`, DS:2484-2486). Now the view is a Display setting (§3.6), so it shows only through the icon.
- **The switch, immediately to its right.** It has `role="switch"`, `aria-checked`, and an `aria-label` of "Sigma Filters on" or "Sigma Filters off". It is bound to the store's single `enabled` flag.
  - **On:** the active set narrows the rows on both boards.
  - **Off:** the filter sets are suspended and every setting is kept. Display settings (view, density) stay in force, because they are board controls (§3.6).
  - Flipping it anywhere flips it everywhere.

**DEX placement.** The pair lives in the far-left cluster, `farLeftRef` (DS:3268-3271).
- The switch takes the layout toggle's footprint, `h-10` and 40px wide. The layout toggle becomes the Display tab's Row density control (§3.6).
- The order flips to `[Filter][switch]`, so the switch reads as Filter's state. Filter moves to `left-0` and the switch sits where Filter ends. The cluster's width is unchanged.
- These stay exactly as they are, all pinned by the CI gate `verify-dex-droplet` §C (`scripts/verify-dex-droplet.ts:166-211`, cluster and keep-out pins :204-211):
  - the cluster's class string, `absolute left-0 top-0 inline-flex h-10 items-center gap-1.5`;
  - the time range's `ml-[176px] shrink-0 lg:ml-[221px]`;
  - the droplet keep-out set.
- At lg and above, `alignStrip` re-measures the cluster, so the strip still centres NFTs over 7d.

**Terminal placement.** The pair replaces the Filters ToolButton in each column toolbar (TB:450-457).
- In that toolbar the switch is the compact size: a `h-4 w-7` track inside the `h-7` tool chip row.
- Each column's Filter button opens the modal on its own tab: New → New Pairs, Rising → Final Stretch, Graduated → Migrated. This wires the `bucket` prop that ColumnToolbar declares but never reads (TB:379-385).
- The three switches are bound to the same flag, so they move together. That is the "same state" made visible.
- Opening the modal closes any open toolbar popover. Their scrim portals at z-index 2147483646 and their panel at 2147483647 (TB:486, 496), so they would otherwise sit above the modal.

### 3.2 State: one store, draft and apply

**The new module `src/lib/filters/sigmaFilters.ts`** combines two house patterns:
- **Persistence:** the key, custom event and `storage` listener of `src/lib/quickbuy.ts:61-131`. Here that is `localStorage` key `sigma:filters:v1`, the event `sigma:filters-changed`, and a `storage` listener for other tabs.
- **Reading state:** the module-level state and `useSyncExternalStore` of `src/components/launchpad/liquidityWatchlist.ts:13-64`. The hook is `useSigmaFilters()`.

`clearUserLocalState` already sweeps every `sigma:*` key on sign-out and account switch (`src/lib/clearUserLocalState.ts:37-71`). After a sweep the store finds no key, so the baseline applies again, exactly as it does today.

```ts
type TabKey = "newPairs" | "finalStretch" | "migrated";
type Bound = string;                       // raw text, parsed by parseAbbrev ("1.5m", "500k"); "" = unset
type Range = { min: Bound; max: Bound };
type AgeUnit = "s" | "m" | "h" | "d";
type ChainScope = "all" | DexChain;        // DexChain = solana | base | bnb | robinhood | ethereum | hyperevm (DSD:48-54)
                                           // "hyperevm" is the slug; "Hyperliquid" is only its label. Never "hyperliquid" (dexscreener.ts:24-34).

type FilterSet = {
  keywords: { include: string[]; exclude: string[] };          // ≤ 20 each, case-insensitive
  protocols: ProtocolKey[] | "all";                            // "all" = no protocol filter
  quotes: QuoteKey[] | "all";
  audit: {
    age: Range & { minUnit: AgeUnit; maxUnit: AgeUnit };
    top10Pct: Range; devPct: Range; snipersPct: Range; insidersPct: Range; bundlePct: Range;
    holders: Range; recentVisitors: Range;
    hideDevSold: boolean;                                      // Terminal carry-over, §3.10
  };
  metrics: {
    liquidity: Range; volume24h: Range; mcap: Range; curvePct: Range;
    feesPaid: Range; txns24h: Range; buys24h: Range; sells24h: Range;
  };
  socials: {
    dexPaid: boolean; twitter: boolean; website: boolean; telegram: boolean; tiktok: boolean;
    atLeastOne: boolean; onlyLive: boolean; xProfileOnly: boolean; noX: boolean; onlyX: boolean;
    twitterHandles: string[];                                  // ≤ 10
    sigmaHandles: { handle: string; mode: "include" | "exclude" }[]; // ≤ 10
    followers: Range; following: Range; xReuses: Range;
    hideReusedX: { on: boolean; above: Bound };
    xRenames: Range;
  };
};

type FilterConfig = {                      // one preset slot; what export / import / share carry
  scope: ChainScope;                       // the header chain icon
  sets: Record<TabKey, FilterSet>;
};

type SigmaFiltersState = {
  v: 1;
  enabled: boolean;                        // the master switch
  active: 0 | 1 | 2;                       // preset slot in use
  slots: [FilterConfig, FilterConfig, FilterConfig];  // presets 1 / 2 / 3
  display: { view: DexView | null; density: "comfortable" | "compact" };  // board controls, outside the slots
};
```

**Rules:**
- **The live configuration is `slots[active]`.** There is no separate "saved" copy, which is what makes the presets Axiom's presets.
- **The modal edits a draft.** The draft is a deep copy of `slots[active]`, taken when the modal opens.
  - **Apply** writes the draft into `slots[active]`, persists it, and turns `enabled` on, because applying means you want the filters on.
  - **Close** (X or Esc) discards the draft. Esc and a scrim click close only when the draft is unchanged. With unsaved edits they show an inline "Discard changes?" confirm in the header instead. A stray click on the backdrop never loses a long edit.
- **Preset slots.** Clicking slot 2 loads `slots[1]` into the draft and marks 2 as the pending slot; Apply commits both. Every slot starts as a copy of the baseline. A slot's context menu (right-click or long-press) offers "Copy current into this slot" and "Reset this slot".
- **The baseline,** used on first visit when there is no key:
  - `enabled: true`, `active: 0`, `scope: "all"`, `display: { view: null, density: "comfortable" }`;
  - `mcap.min = "3K"` in the **Migrated** set only, on all three slots.

  What each board then shows:
  - **DEX:** it follows Migrated (§3.3), so it shows the same rows as today, with the dot lit as today.
  - **Terminal New and Rising columns:** unfloored, because many fresh launches are not yet indexed and their cap is still unknown.
  - **Terminal Graduated column:** it also uses Migrated, so it gains a $3K floor it doesn't have today. Graduation needs 85 SOL or 4.2 ETH raised, so every indexed graduated token clears $3K. A graduated row whose cap is unknown hides until it is indexed. This is a behaviour change, so it is §5 Q4.
- **Reset** (the icon beside Display) clears the **current tab's** set in the draft to empty, not to the baseline. It keeps the part of today's Clear all that matters (DS:2756-2779): clearing really removes the floor. Two things differ from Clear all:
  - It persists on Apply, not at once.
  - It no longer clears the view, which is now a Display setting.

  Reset is hidden while the Display tab is active.
- **Carry-over.** On first load, if `sigma:dex:savedFilters` exists, convert it into slot 1's Migrated set, then delete the old key:
  - Market Cap, Volume and Liquidity carry over as they are.
  - `sigmaOnly` becomes `protocols: ["sigma"]`.
  - `view` becomes `display.view`.
  - `enabled` is set to true.

  One meaning changes. Today an unknown value is read as 0, so it passes a saved **max** bound. After the carry-over an unknown value fails it (§3.3). This is a browser-storage carry-over, not a database migration.
- **Validation.** Imports and shared links are parsed with zod (already a dependency, `package.json:166`). Unknown keys are stripped, lists are capped, and a wrong `kind` or `v` is rejected with a toast.

### 3.3 The predicate: how a set filters a row

`src/lib/filters/predicate.ts` exports `rowPasses(row: FilterableRow, set: FilterSet, surface: "dex" | "terminal"): boolean`.

**Adapters.** Two adapters, `fromDexRow` and `fromTerminalEntry`, map each board's row onto one `FilterableRow`, with `null` for anything unknown.

**DEX adapter:**
- **Volume and Txns** are read from the by-window maps, `volumeByWindow["24h"]` and `txnsByWindow["24h"]`. Those maps already keep nulls (DSD:347-358).
- **Market Cap and Liquidity** have no such map. Stage 1 drops their `orZero` (DSD:342 cap, DSD:366 liquidity), which makes `DexRow.marketCapUsd` (DSD:421) and `liquidityUsd` (DSD:435) `number | null`. Constraints that come with this:
  - `fmtUsd` (DS:181) widens to `number | null`. `Number.isFinite(null)` already prints "—", so the Liquidity cell keeps the exact literal `{fmtUsd(row.liquidityUsd)}`. The CI gate `verify-dex-droplet` §B locates that literal with `indexOf` (`scripts/verify-dex-droplet.ts:157-161`); a ternary there would fail `npm run build`.
  - `byTrending` (DSD:807-816), `rowsForTab('top100')` (DSD:890-891), and every other consumer the type-checker surfaces treat null exactly as they treat 0 today. Only the filter sees the difference.
- **STOCK quote:** the adapter classifies `quote.address` against the equity registry (QUOTE_ASSETS / PUMP_PAIRS) itself, so the mapper stays as it is.

**Terminal adapter:**
- **Cap:** it reads a `marketCapUsd` of 0 as null. A cap of 0 only means the launch has no price.
- **Volume:** it reads a `volumeUsd24h` of 0 as null only when the cap is also 0. The price withhold clears all four USD columns together, so a 0 cap with 0 volume means unpriced. A priced row with 0 volume is a real, quiet token, and its 0 stays 0 (the sweep writes a measured 0, `src/lib/launchpad/aggregateSweep.ts:441-447`).
- **Coercion stays in the route.** The route itself is **not** changed: its null-to-0 coercion is open finding F215, which you deferred on 2026-09-27 (`src/app/audit/findings.ts:219-236`). Changing it would ripple through `TerminalApiToken` and the `Launch` type into dozens of consumers, which is F215's own round (§5 Q5).
- **Creator handle:** it maps the handle to null when it equals the creator's wallet or `"unknown"`, the route's two fallbacks (TBR:165). Otherwise `@unknown` would match every creatorless row. Stage 2 serializes the username separately so the adapter never has to guess.
- **Native quote:** a null or native `quoteAssetKey` is SOL only on a `solana` row. On a `robinhood` row it is native ETH (TBR:141 serializes the chain).

**Field registry.** `FIELD_REGISTRY` in `src/lib/filters/fields.ts` is the single source of truth for every field. Each entry carries:
- `key`, `label`, `kind` (range, chip or chips), and `unit` ("$", "%", "age" or none);
- `surfaces: { dex: Coverage; terminal: Coverage }`, where `Coverage` is `"all" | "sigma-rows" | "none"`.

**Coverage is worked out per tab,** because each tab has different readers:

| Tab | Read by |
|---|---|
| Migrated | the DEX board and the Terminal's Graduated column |
| New Pairs | the Terminal's New column only |
| Final Stretch | the Terminal's Rising column only |

A field's effective coverage on a tab is the coverage of the boards that read that tab. The registry drives both the predicate and the UI from that:
- **No board covers the field anywhere:** it is rendered disabled, with a small "No data yet" tag.
- **Covered somewhere, but by no reader of this tab:** it is disabled on this tab, with a "Not used on this tab" tag. For example, Liquidity, Txns 24h in Stage 1, and the external protocol chips (Pump, Moonshot, Four.meme, Meteora DBC, Other DEX, Unknown venue) are enabled on Migrated only.
- **Covered by a reader of this tab:** it is enabled, with muted coverage tags for this tab: "DEX · Terminal", "Terminal only", "DEX only", or "DEX: Sigma launches". On New Pairs, Market Cap reads "Terminal only".

Moving a field from Stage 1 to Stage 2 is a one-line registry change, once its data is served.

**Semantics:**
1. **A field the board doesn't cover is skipped on that board.** Holders min 100 narrows the Terminal and leaves the DEX alone until Stage 2. The Filter button on the DEX then shows "1 filter not applied here" in its tooltip.
2. **An unknown value on a covered board fails a bound that is set.** It is never 0, never a pass. This is fail-safe, which is what a trader wants from a filter such as "Top 10 ≤ 30%". The coverage tag explains why external rows disappear when you filter on a Sigma-rows-only field.
3. **Ranges are inclusive.** If min is greater than max, the row turns red, says "Min is above max", and Apply is disabled.
4. **Chip groups.** Protocols and Quotes are inclusion sets: `"all"` filters nothing; a subset keeps rows in it. Rows with an unknown venue pass only if Unknown venue is selected. Null-quote DEX rows count as OTHER.
5. **Socials toggles are ANDed.** "At Least One Social" is the OR of Twitter, Website, Telegram and TikTok. Mutually exclusive pairs deselect each other:
   - Twitter ↔ No X link;
   - X profile only ↔ No X link;
   - Only X ↔ Website, Telegram and TikTok.
6. **Keywords.** A row passes if every include keyword is a substring of its haystack and no exclude keyword is. The haystacks are today's: DEX ticker, name, address and creator (empty on real rows); Terminal ticker, name and creator handle. They AND with the top-bar and column searches, which stay where they are.
7. **Sigma Handles.** A row passes if its creator handle is in the include list (when the list isn't empty) and not in the exclude list. Rows without a Sigma handle, meaning external DEX rows and creatorless Terminal rows, fail a non-empty include list and pass an exclude list.
8. **Chain scope.** Rows on a chain outside the scope pass through unfiltered. That is what "Apply to ◎ only" means: these filters govern ◎ rows only. The Terminal serves only `solana` and `robinhood` rows (TBR:141), so any other scope leaves the Terminal unfiltered.

**Tab routing**, meaning which tab's set filters a given row:
- **Terminal:** by column. New uses New Pairs, Rising uses Final Stretch, Graduated uses Migrated.
- **DEX board:** every row uses the **Migrated** set. Everything DexScreener lists is a pool already trading on a DEX.
  - When the modal opens from the DEX, it opens on the Migrated tab, with a one-line caption under the tabs: "The DEX board lists pools already trading, so it follows Migrated."
  - A later refinement could route Sigma curve rows on the DEX by curve %, once Stage 2 serves `phase` and `bondPct`.

**Where filtering happens.** Stage 1 filters on the client, on the rows each board already has. The Terminal route returns only the top 100 by market cap and buckets them on the client (TBR:69-72, 99), so its New column is starved by that limit, with or without filters. In Stage 2 the route receives the set in a POST body, never in the query string, so keywords and handle lists stay out of request logs. That is the same reason Share uses the URL fragment (§3.7).

### 3.4 The modal

**Shell: `SigmaFiltersModal`.**
- It portals to `body` inside `PortalRootProvider`, so the unit menus portal inside it (`src/components/nav/PortalRootContext.tsx:17`).
- `z-[200]` clears `BottomMobileNav` (`z-[100]`) and `TakeoverModalShell` (`z-[120]`). The precedent is `src/app/(app)/settings/SettingsModalCard.tsx:150-166`.
- It is `role="dialog"`, `aria-modal="true"`, `aria-labelledby` the title.
- It has a focus trap that returns focus to the Filter button that opened it. The repo has no shared trap, so lift the inline one in `src/components/nav/MobileNavDrawer.tsx:236-280` into a primitive.
- Size: `w-[min(720px,calc(100vw-32px))]` and `max-h-[min(86vh,820px)]`. The header, tabs and footer are fixed; the body scrolls.
- Below `md` it is a full-screen sheet.
- **Orb-to-dock exemption.** It always opens centred, as you specified. The house `useDockOrModal` rule, which would dock it on wide dock routes (`src/components/dock/useDockOrModal.tsx:3-62`), does not apply, and a comment at the mount says so.

**Backdrop: the gradient blur.** Two fixed layers under the plate. The feathered precedent is `src/components/nav/AppShell.tsx:677-695`.
1. **Blur:** `backdrop-filter: blur(4px)` over the full screen, plus a second layer at `blur(14px)` masked with `radial-gradient(ellipse at center, transparent 30%, #000 75%)`. The page is softly blurred right behind the modal and heavily blurred towards the edges.
2. **Tint:** `radial-gradient(ellipse at center, rgba(14,16,14,0.45) 0%, rgba(14,16,14,0.85) 75%)`. The warm ground `#0e100e` darkens towards the edges, so the modal is the brightest thing on screen.

**Plate:** `bg-[#151815]`, TwoToneTheme's raised panel (`src/components/chrome/TwoToneTheme.tsx:8`). It has a `1px` border in `#232723`, `rounded-2xl` corners, and the shadow `0 24px 80px rgba(0,0,0,.55)`.

**Header** (`h-14 px-5`, one row, left to right, following Axiom's order):
1. **Search** (magnifier, `32×32` icon button). It opens a "Find a filter" field in place of the title. Typing jumps to and highlights matching field labels across all sections, switching section tab if needed. Esc returns to the title.
2. **Title:** "Sigma Filters", `text-[15px] font-extrabold text-white`.
3. **Chain selector** (an `h-8` pill: the scope chain's mark, or a stacked-chains mark for All chains, then the scope's name and a caret; founder 2026-11-04: it must read as a control, not a label). It opens a dropdown of every chain Sigma supports: All chains (the default), Solana, Robinhood, BNB, Hyperliquid (slug `hyperevm`), Base, Ethereum Mainnet. Nothing Sigma does not support is listed (no ARK). The pick belongs to the draft and takes effect on Apply; the pill reads "Apply to all chains" until a chain is picked.
4. **Presets:** a segmented track with buttons 1, 2 and 3 (`28×28`, numerals). The active slot uses the house active idiom, `bg-green-500 text-black`.
5. **Import** (download glyph), **Export** (upload glyph), **Share**, **Close (X)**: `32×32` icon buttons on `#161916`, hover `#1e221e`. The glyphs follow your brief. Each has an explicit `aria-label` ("Import filters", "Export filters", "Share filters") so the glyph direction never confuses a screen reader.

**Column tab strip** (`px-5`):
- **Left:** a segmented track with New Pairs, Final Stretch and Migrated, `role="tablist"`, active `bg-green-500 text-black`. Each tab shows a small count of active constraints in its set.
- **Right:** a **Display** tab in the same style, then the **Reset** icon (RotateCcw, Axiom's spot), `aria-label="Reset this tab"`.

**Keyword row** (Axiom's position, above the section tabs): **Search Keywords** and **Exclude Keywords**, two `ChipInput`s side by side on `md` and up, stacked below `md`.
- Search chips use the include variant and Exclude chips the exclude variant (§3.8).
- Both belong to the current column tab's set.

**Section tabs:** Protocols, Audit, $ Metrics and Socials. These are small pill tabs (`h-8 text-[12px]`): inactive text `#8b938b`; active `bg-[#1e221e] text-white`. Each tab carries a count badge (`bg-green-500/20 text-green-300`) once its section has active constraints. Only one section shows at a time, as in Axiom.

**Footer** (`px-5 py-4`, `flex justify-end`): the single green pill button, right-aligned, as your insert specifies.
- `h-10 rounded-full bg-green-500 px-5 text-black font-extrabold`.
- **Label:** it reads **"Apply to ◎ only"**, where ◎ is the scoped chain's mark, for example Solana's. With the scope set to All chains it reads **"Apply to all chains"** (§5 Q2).
- It is one button with no chevron. The scope lives on the header chain icon, where Axiom puts it.
- **Disabled** (min above max anywhere): it keeps its shape at 40% opacity, with a tooltip naming the first bad field.

### 3.5 Sections

Each group is a house `WELL` (`rounded-lg border border-[#232723] p-2.5`, `src/lib/ui/surface.ts:88`). Under the one-tone rule a well paints no fill (surface.ts:84-87).
- **Headings** are styled like TSP's `SettingsSectionHeader`: `font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[#8b938b]` (TSP:56-62). That component is lifted and exported alongside `SettingsSwitch`.
- **Group actions** sit on the right as text buttons (`text-[11px] font-bold text-green-300`).
- There are no hairline dividers anywhere (NO_LINES, `src/lib/ui/surface.ts:126-133`).

**Protocols**
- **Protocols group:** a chip grid, 4 columns on `md`, 2 below. The heading carries a count badge (selected / total), and the actions are **Sigma only** and **Select All**. Chips, in order:
  1. **Sigma** (first, always enabled);
  2. Pump, Mayhem, Bags, Bonk, Bonkers, Rise Rich, Stonkfun, Printr, Liquid, Surge, Soar, Moonshot.

  A chip with no source renders disabled with "No data yet" (§2.3), so the visible grid matches Axiom's. Every Terminal row is a Sigma launch, so on New Pairs and Final Stretch the external chips read "Not used on this tab" (§3.3). **Sigma only** selects just the Sigma chip; it is today's "Sigma launches only", one click as before.

  Two places depart from Axiom, because Sigma has no data for them:
  - **Show more N** lists Sigma's four sourced venues: Four.meme, Meteora DBC, Other DEX and Unknown venue. It does not list Axiom's 17 further launchpads.
  - **The Pump chip has no variant sub-icons,** because no variant field exists.

  Protocol marks are square tiles (`16×16`, `rounded-[4px]`), because `verify-square-branding` flags round logos (`scripts/verify-square-branding.ts:77, 134`).
- **Quote Tokens group:** chips SOL, USDC, USDT, STOCK and OTHER, as in your list, with **Unselect All** (and Select All once every chip is off).
  - The first chip is the scope chain's native coin. Under All chains and Solana it reads **SOL**, and other chains' natives count as OTHER.
  - It reads ETH when the scope is Ethereum, Base or Robinhood, BNB on BNB, and HYPE on Hyperliquid.
  - The STOCK chip reuses the `StockPairChip` styling (`src/components/launchpad/StockPairChip.tsx`).

**Audit**

Range rows in a two-column grid on `md`:
- **Recent Visitors** (off);
- **Age**, with a unit select on each side (s / m / h / d), as Axiom shows;
- **Top 10 Holders %**, **Dev Holding %**, **Snipers %**, **Insiders %** and **Bundle %**, each with a `%` adornment (all off);
- **Holders**.

Below the grid sits one toggle row, **Hide dev-sold**, carried over from the Terminal (off until Stage 2 computes `soldAgoMinutes`).

**$ Metrics**

Range rows, two columns on `md`:
- **Liquidity ($)** (DEX only, so Migrated tab only), **Volume 24h ($)**, **Market Cap ($)**: `$` adornment, `parseAbbrev` input.
- **B. Curve %**.
- **Global Fees Paid ($)**: USD, not SOL, because Sigma's display is USD. Off.
- **Txns 24h**, **Num Buys 24h**, **Num Sells 24h**.

Volume and Txns are labelled "24h". The board's time range stays a display control. Labelling the window ends the current silent mismatch, where the column shows 5m but the filter reads 24h.

**Socials**
- **Toggle chips**, in a grid in your order: Dex Paid, Twitter, Website, Telegram, TikTok, At Least One Social, Only Live, X profile only, No X link, Only X no other links. "Only Live" is Sigma's analog of Only Pump Live (§5, Q10).
- **Include Twitter Handles:** a `ChipInput`, up to 10, with the counter "3/10".
- **Sigma Handles** (your insert): one `ChipInput` with a two-state **Include / Exclude** segmented control at its left edge.
  - **Adding.** Type a handle and press Enter to add it as a chip in the current mode. The input normalizes with `normalizeHandle` (strip `@`, lowercase, `src/lib/launchpad/whitelist.ts:83`) and validates against Sigma's handle format `/^[a-z0-9_]{3,20}$/` (`src/lib/reserved-handles.ts:56-59`).
  - **Chips.** They use the same chip component and variants as the keyword inputs (§3.8): an include chip looks exactly like a Search Keywords chip, prefixed `@`; an exclude chip looks exactly like an Exclude Keywords chip, prefixed `−@`. Clicking a chip's mode glyph flips it.
  - **Suggestions.** As you type, the input suggests handles from the existing people search, `/api/users/search` (via `src/components/messages/usePeoplePicker.ts`). A handle that doesn't exist is still accepted once its format is valid, because a creator may not have launched yet.
  - The cap is 10, matching Twitter Handles.
- **Ranges:** Twitter Followers, Twitter Following, X Reuses (min/max), and X Renames.
- **Hide reused X:** a switch with an **Above** number field (enabled once the switch is on).

### 3.6 Display tab

The Display tab replaces the section body with display settings. It has no keyword row and no section tabs. These are the DEX board's controls; the Terminal has no display options today (TB:379-608).
- **View:** New Pairs (renamed **Newest**, §5 Q9), Top Gainers, Top Movers, Watch List. These are today's four `DEX_VIEWS` (DSD:33-43), with the same mechanic: one at a time, tap the active one to clear, `role="group" aria-label="View"`, `aria-pressed`.
- **Row density:** Comfortable or Compact (today's LayoutToggle).

**Display settings apply live, outside the draft,** as today's toggles do:
- They write `display` at once and persist it.
- They are not part of any preset slot.
- They never change `enabled`, and the master switch never suspends them.
- A one-line caption under the tab says "Display changes apply right away."
- The Apply pill stays for the filter tabs.

### 3.7 Import, export and share

- **Export** downloads `sigma-filters-YYYY-MM-DD.json`, containing `{ kind: "sigma-filters", v: 1, config: slots[active] }`. It uses the Blob plus `a.download` pattern (`src/app/cue-card-review/CueCardReviewClient.tsx:263-266`).
- **Import** opens a `.json` file picker and validates the file (§3.2). It loads into the **draft**; nothing changes until Apply.
- **Share** encodes the same payload, with defaults omitted, as base64url in the URL **fragment**: `…/launchpad#sigma-filters=…`.
  - A fragment is never sent to a server, which keeps filter contents out of request logs and query strings.
  - It uses `navigator.share` (`src/components/launchpad/TerminalBottomBar.tsx:1280-1281`). Where that is unavailable, it copies the link with `navigator.clipboard.writeText`, as that file's separate copyLink action does (:1287-1290). The fallback itself is new.
  - Opening a shared link opens the modal with the shared configuration as the draft and a banner: "Shared filters. Apply to use them." It never applies automatically.

### 3.8 Primitives and palette

**New primitives** go in `src/components/filters/primitives/`. `src/components/ui` has no chip, chip input, switch or focus-trap primitive.

| Primitive | Built from | Spec |
|---|---|---|
| `FilterChip` | the DEX View toggle (DS:2788-2810) | `h-8 px-3 rounded-lg text-[12px] font-bold`. **Off:** `bg-[#161916]`, 1px `#232723`, text `#c9d1c9`. **On:** `bg-green-500/20 text-green-300`, inset ring `rgba(74,222,128,.45)` (TSP:281). **Disabled:** 40% opacity plus a "No data yet" micro-tag. `aria-pressed`. |
| `ChipGrid` | new | Heading, count badge, actions, Show more N. |
| `RangeRow` | `FilterRangeRow` (DS:2618-2662), lifted and exported | Label, coverage tags, Min and Max inputs (`h-8 bg-[#161916]`, border `#232723`, focus `border-green-400/50`, `inputMode="decimal"`), optional `$` or `%` adornment, optional `UnitSelect`. |
| `UnitSelect` | new; menus portal through `PortalRootProvider` | 36px inline select inside the input's right edge: s / m / h / d. |
| `ChipInput` | the Enter-to-add pattern in `src/components/bagwork/PostBountyModal.tsx:759-764` | Enter or comma adds a chip; Backspace on empty removes the last; each chip has an `×` with `aria-label="Remove <value>"`; optional cap with a counter; optional mode switch (Sigma Handles). One chip style, two variants, used everywhere a chip is typed in:<br>• **include:** `bg-[#161916]`, 1px `green-400/55` outline, text `green-300`;<br>• **exclude:** `bg-[#161916]`, 1px `rose-400/40` outline, text `rose-300/80`, `line-through`. |
| `FilterSwitch` | `SettingsSwitch` (TSP:64-87), lifted and exported | `role="switch"`, `aria-checked`. Track off `#2a2e2a`, on `green-500`, white knob. Two sizes: nav (`h-5 w-9`, in an `h-10` hit box) and toolbar (`h-4 w-7`). |
| `FocusTrap` | the inline trap in `src/components/nav/MobileNavDrawer.tsx:236-280`, lifted | Tab cycling plus focus restore on close. |
| `parseAbbrev` | DS:2473-2483, lifted to `src/lib/filters/parse.ts` | Unchanged. |

**Palette.** Import from `src/lib/ui/surface.ts` where a constant exists, as it asks of new and restyled surfaces (surface.ts:47-49), and write literal hex otherwise:

| Role | Colour |
|---|---|
| Ground | `#0e100e` |
| Plate | `#151815` |
| Control | `#161916` |
| Active | `#1e221e` |
| Border | `#232723` |
| Strong border | `#2c322c` |
| Switch off | `#2a2e2a` |
| Muted text | `#8b938b` |
| Body text | `#c9d1c9` |
| Accent | Tailwind `green-500` / `green-400` / `green-300` |

Wells paint no fill (one-tone rule). No alpha ink classes such as `bg-ink-950/70`, because they slip the TwoToneTheme remap (`src/components/dock/constants.ts:146-151`). No blue anywhere in Sigma's own controls: your insert made the pill green, and Sigma has no blue CTA. The one exception is the twelve Axiom-grid venue chips under Protocols (Pump, Mayhem, Bags, Bonk, Bonkers, Rise Rich, Stonkfun, Printr, Liquid, Surge, Soar, Moonshot): each wears its protocol's own glyph and colour, sampled from the Axiom reference (founder 2026-11-04: "same glyph, same color for each protocol"), so Soar, Stonkfun and Liquid are blue. Sigma and the Show-more venues (Four.meme, Meteora DBC, Other DEX, Unknown venue) keep the green pressed state. Otherwise the muted rose of exclude chips is the only non-green accent.

### 3.9 Accessibility, keyboard, mobile, motion

**Keyboard:**
- Focus is trapped inside the modal and returns to the Filter button that opened it.
- Esc closes (or asks first, when the draft has changes).
- Tab order: header, column tabs, keywords, section tabs, body, Apply.
- Arrow keys move within each tablist, and each tab is `aria-controls` its panel.

**Labels:**
- Range inputs are labelled "Liquidity minimum", "Liquidity maximum" and so on.
- Unit selects are labelled "Age minimum unit".
- A disabled field's "No data yet" is real text, so a screen reader announces it.

**Today's accessibility debts this retires:** the DEX switch with no ARIA (DS:2836-2858), and the Terminal checkbox with no checked state (TB:660-686).

**Mobile** (below `md`): a full-screen sheet.
- The header splits into two rows: the title row (search, title, chain), then the presets and icons row.
- The column tabs and section tabs scroll horizontally.
- Range grids drop to one column.
- The footer is sticky, with the pill still right-aligned.

**Motion:** the backdrop fades in over 150ms, and the plate scales from .97 to 1 with an opacity change over 150ms, ease-out. Under `prefers-reduced-motion` the plate only fades.

### 3.10 How the existing behaviour folds in

| Today | Where it goes |
|---|---|
| $3K market cap default (DS:2414-2433) | Metrics → Market Cap min `3K` in the Migrated set: the baseline. It still lives in the filter, not in ingestion, as you specified on 2026-08-28. The dot still lights for it. The wrong "excludes nothing" comment is corrected. It newly floors the Terminal's Graduated column too (§5 Q4). |
| Sigma launches only (DS:2511) | The Sigma chip in Protocols, plus a "Sigma only" action that selects it alone. |
| Views: New Pairs / Top Gainers / Top Movers / Watch List | Display → View, same mechanic, applied live. "New Pairs" is renamed "Newest" so it no longer collides with the New Pairs tab. |
| Layout toggle (comfortable/compact) | Display → Row density, applied live, now persisted. Its nav footprint goes to the on/off switch. |
| Market Cap, Volume (24h), Liquidity ranges | Metrics, the same `parseAbbrev` syntax. Volume is labelled 24h. |
| Save Filters / Clear all | Apply (always persists) and Reset (clears this tab's set, persisted on Apply; no longer clears the view). |
| Time range 5m/1h/6h/24h, Age sort, sub-tabs, top-bar search | Unchanged, where they are. They are board controls, not filters. |
| Terminal: Hide bundled launches (>12%) | Audit → Bundle % max `12`. The field stays disabled until bundle data exists, so it does not pretend to filter. Today the checkbox does nothing on live data. |
| Terminal: Hide dev-sold | Audit → Hide dev-sold. Disabled until Stage 2 computes `soldAgoMinutes`. Today it does nothing on live data. |
| Terminal: Pro holders only | **Retired** (§5 Q11). `proTraders` is hardcoded 0 (TBR:180), so today it empties every live column. It returns only if a real pro-holder count is ever served. |
| Terminal: per-column search, quick buy, trade presets P1–P3, sound, exit strategy | Unchanged. The modal's presets are numbered 1/2/3 inside the modal and never labelled P1–P3. |

### 3.11 Stages

1. **Stage 1: UI and store, no API change.**
   - The modal, the store, presets, import/export/share, `SigmaFiltersButton` on both boards, the fold-ins, and the field registry.
   - The adapters with their null rules and the STOCK quote classification (§3.3), plus the DEX mapper's two `orZero` removals and the `fmtUsd` widening.
   - No route changes shape. F215 stays deferred.
   - Fields enabled: everything marked Stage 1 in §2.3.
2. **Stage 2: serve what Sigma already stores. Code only, no migration.**
   - **DEX join and `/live`:**
     - Widen `SigmaLaunchFacts` (DSD:211-226) with `holders`, socials, `phase`, `launchedAt`, `bondPct`, `onlyLive` and the creator's username.
     - On `/live`, add a `createdBy` include (as `/newest` has) for the username, plus `bondPct`.
   - **Terminal route:**
     - Serialize `websiteUrl`, `telegramUrl`, `kind` and `creator.username` (separately from the fallback `handle`).
   - **Only Live:** one batched `StreamToken` lookup serves an `onlyLive` flag on both routes. It adopts live-rooms' meaning: the token's creator is LIVE and featuring this mint as TRADE or OVERLAY. That is the closer analog of "Pump Live", the coin's own stream, than `/newest`'s "the creator is live anywhere". The data is stored (`Stream`, `StreamToken`, prisma/schema.prisma:994), so no migration.
     - Remove the mapper's inventions: the `x.com/<handle>` fallback (TSRC:297, 374) and the `t.me/<creator>` icon (TerminalTokenRow.tsx:1561).
   - **Counts:**
     - Compute 24h txns, buys and sells from `TokenTrade.side` and `DexSwap.solToToken`, batched across the board. `/api/launchpad/[mint]/trades` does this per mint today (:166-177).
     - Compute `soldAgoMinutes`.
     - Group-by X reuse over `TokenLaunch.twitterUrl`.
   - **Filtering:** move the Terminal's filtering into the route, with the set in a POST body.
   - **Bonk:** verify the LaunchLab mapping.
3. **Stage 3: needs your explicit go, because it needs migrations or new data sources.**
   - `MarketToken` columns for buys and sells and for socials.
   - A holder-analytics aggregate: top 10, dev holding, snipers, insiders, bundle.
   - A token view counter (Recent Visitors).
   - The vendor's paid-profile flag (Dex Paid).
   - TikTok.
   - X enrichment (followers, following, renames).
   - A mirror of graduated pool reserves (Terminal liquidity).
   - A curve fee column or a fee aggregate (Global Fees Paid).
   - A Pump variant field (the Pump chip's sub-icons).
   - Ingest for the other launchpads.

### 3.12 Gates

| Gate | Runs | Effect of this spec |
|---|---|---|
| `verify-dex-droplet` §C (`scripts/verify-dex-droplet.ts:166-211`) | CI (`dex-droplet-gate`) and `npm run build` | **Holds unchanged.** The cluster div's class, the `h-10` neighbours, the time range's `ml-[176px] … lg:ml-[221px]` wrapper and the keep-out set are all untouched, because the switch takes the layout toggle's footprint. If you prefer to keep the layout toggle in the nav too, the cluster grows by about 46px, the margin below `lg` must widen, and this gate needs a deliberate update. |
| `verify-dex-droplet` §B row check (:157-161) | CI and build | **A constraint the implementer must keep.** The Liquidity cell stays the exact literal `{fmtUsd(row.liquidityUsd)}`, which is why `fmtUsd` widens instead of the cell gaining a ternary (§3.3). |
| `verify-dex-pass` §I (`scripts/verify-dex-pass.ts:222, 224, 265, 281-294`) and §C (:162) | `verify:all` only | **Fails by design, re-cut deliberately:**<br>• :224 pins the View group before `label="Market Cap"`, `mcapMin: "3K"`, and the label string `New Pairs · Top Gainers · Top Movers · Watch List`. It moves to the Display tab and the Migrated baseline, and the string becomes `Newest · Top Gainers · Top Movers · Watch List`.<br>• :265 pins the literal `<DexFilterMenu … disabled={nftTab} />`. It becomes `<SigmaFiltersButton surface="dex" disabled={nftTab} />`.<br>• :222 pins `const [compact, setCompact] = useState(false);` and the LayoutToggle JSX. They become `display.density` and the Display density control.<br>• :162 pins `applyDexView(sorted, filters.view, …)`. It becomes `display.view`.<br>• The strip-alignment pins (:281-294) adapt by themselves. |
| `verify-square-branding` | `verify:all` | Protocol marks are square tiles, so no `circle-ok` markers are needed. |
| `verify-usd-surfaces` (F215 section) | `verify:all` | **Untouched**, because Stage 1 leaves the Terminal route's coercion in place. |
| `verify-fee-invariants` §4c, `verify-badges` | `verify:all` | **Untouched.** The spec adds no contract chips (Split, Big Red, Gold, Marketing), so the `split \| bigRed` badge vocabulary and the fee split are out of play. A Sigma-only "Contracts" chip group is possible later, since the Terminal route already serves those features (TBR:191-207), but it is not in your brief and is not specced. |
| Terminal filter UI | ungated today | **New gate `scripts/verify-sigma-filters.ts`**, added to `verify:all`. It pins:<br>• one store key, which both boards read;<br>• no per-column filter `useState` left in TB;<br>• no `orZero` or `?? 0` in the adapters' bounded fields;<br>• the Terminal adapter's rules: cap 0 → null, volume 0 → null only when the cap is 0, and wallet / `"unknown"` → null for the handle;<br>• every registry field whose source is mock-only (Recent Visitors, Top 10, Snipers, Insiders, Bundle on the Terminal) is `none` on both boards;<br>• per-tab coverage: a field is enabled on a tab only when a reader of that tab covers it (Migrated = DEX + Graduated; New Pairs and Final Stretch = Terminal only);<br>• these socials fields stay `none` on the Terminal until the mapper fallbacks are gone: Twitter, Website, Telegram, At Least One Social, X profile only, No X link, Only X, Include Twitter Handles. Sigma Handles is exempt; it is pinned by the handle rule above instead;<br>• `role="switch"` with `aria-checked` beside the Filter button on both boards;<br>• the Apply pill is one green, right-aligned button (`justify-end`, `bg-green-500`);<br>• chain scopes use `hyperevm`, never `hyperliquid`;<br>• share uses the fragment, and no filter contents go in a query string. |

### 3.13 Acceptance

1. **Modal chrome.** Clicking Filter on either board opens the centred Sigma Filters modal, with the gradient blur, the header (search, title, chain, presets, import, export, share, close), the column tabs with Display, the keywords, the four section tabs and the green right-aligned Apply pill, all in the warm palette.
2. **Shared state.** Applying a set on the DEX and then switching to the Terminal shows the same set in effect, routed by tab (§3.3). Applying on the Terminal is reflected on the DEX the same way.
3. **The switch.** Flipping the switch beside any Filter button turns the filter sets off or on for both boards at once. The settings survive, the Filter dot goes hollow while the switch is off, and the view and density stay in force.
4. **First visit.** The DEX shows the same rows as today, with the dot lit, and the Terminal's Graduated column has a $3K floor. Reset then Apply removes the floor, and it stays removed after a reload.
5. **Per-tab coverage.** On New Pairs, Liquidity reads "Not used on this tab" and Market Cap reads "Terminal only".
6. **Disabled fields.** No disabled field accepts input, and every field with a mock source is disabled.
7. **Sigma Handles.** Typing `@Alice` and pressing Enter adds the include chip `@alice`. Flipping it to exclude hides that creator's tokens on the Terminal, and on the DEX's Sigma rows from Stage 2. Its chips render identically to the keyword chips of the same mode.
8. **Presets and portability.** Presets, import, export and share round-trip a configuration exactly. A shared link never applies without a click.
9. **Gates.** `npm run build` (with `verify-dex-droplet`) passes without editing that gate. `verify:all` passes after the deliberate re-cuts in §3.12.
10. **Layout.** At 375, 768, 1024 and 1440 px: no horizontal page scroll, NFTs still centred over 7d at `lg` and up, and the droplet still drawn.

## 4. What changes, file by file (for when you say go)

- **New:**
  - `src/lib/filters/sigmaFilters.ts` (store);
  - `src/lib/filters/fields.ts` (registry);
  - `src/lib/filters/predicate.ts` (predicate and adapters);
  - `src/lib/filters/parse.ts`;
  - `src/components/filters/SigmaFiltersModal.tsx`;
  - `src/components/filters/SigmaFiltersButton.tsx`;
  - `src/components/filters/primitives/*`;
  - `scripts/verify-sigma-filters.ts`.
- **Changed:**
  - DS: `DexFilterMenu`, `DexFilters` and the local filter state go; the far-left cluster mounts `SigmaFiltersButton`; `applyFilters` calls `rowPasses`; LayoutToggle leaves the nav; `fmtUsd` takes `number | null`.
  - TB: the Filters ToolButton and popover, `ColumnFilters` and `CheckRow` go; `ColumnToolbar` reads `bucket`; the column filter calls `rowPasses`.
  - DSD: `orZero` goes from market cap and liquidity only (:342, :366); `DexRow` types widen; null-tolerant sorts.
  - `scripts/verify-dex-pass.ts` §I and §C: re-cut.
  - TSP: export `SettingsSwitch` and `SettingsSectionHeader`.
  - MobileNavDrawer: its trap is lifted into `FocusTrap`.
- **Not changed in Stage 1:** `prisma/schema.prisma`, every API route (including TBR, so F215 stays as you left it), `verify-dex-droplet.ts`, the contracts and the fee split.

## 5. Open questions, each with my recommendation

1. **What the switch beside Filter controls.** *Recommendation:* one master on/off flag, shared by the DEX and the Terminal. That reads "same state" literally; the three Terminal switches move together. *Alternative:* one flag per board, so you can filter the Terminal and not the DEX.
2. **"Apply to ◎ only" and chain scope.** *Recommendation:* the header chain icon sets the scope (Axiom's spot). The filters govern only that chain's rows, and other chains pass through. The default is All chains. **This changes your label by default:** under All chains the pill reads "Apply to all chains", and it reads "Apply to ◎ only" once a chain is picked. *Alternative:* default the scope to Solana, so your label shows from the first visit. Then the filters, including the $3K floor, leave Base, BNB, Ethereum, Robinhood and Hyperliquid rows unfiltered until you widen the scope.
3. **The DEX board and the three tabs.** *Recommendation:* the DEX follows Migrated, because it lists pools already trading. *Alternative:* route DEX rows by age (new under 72h → New Pairs), which splits one board across two filter sets.
4. **The $3K floor on the Terminal's Graduated column.** It comes with "same state", since Graduated and the DEX both use Migrated. *Recommendation:* accept it. Every indexed graduated token clears $3K; a graduated row with an unknown cap hides until indexed. *Alternative:* no floor on the Terminal. That needs a DEX-only baseline flag, which breaks "same state".
5. **F215.** Stage 1 deliberately leaves it deferred: the adapter reads the Terminal's 0 cap and volume as unknown, and no route changes. *Recommendation:* keep it deferred. Fixing it is its own round (`TerminalApiToken`, `Launch`, and their consumers), not a rider on the filter work. Say go if you want F215 reopened alongside.
6. **Fields with no data.** *Recommendation:* show them disabled with "No data yet", which keeps Axiom's layout and fakes nothing. *Alternative:* hide them until their data lands.
7. **Which surfaces count as "app-wide".** *Recommendation:* the DEX board and the Terminal board, the two with a Filter button today. The dock's Terminal module, `/dex` and the Liquidity pools Filters stay as they are. *Alternative:* the dock Terminal module also reads the store (it buckets differently: under 24h old = new).
8. **Quote chips.** *Recommendation:* USDT, per your text. USD1 has no registry key or catalogue entry anywhere in Sigma (quoteAssets.ts:400-603). The first chip reads SOL under All chains, as you wrote, and follows the native coin only when one non-Solana chain is scoped.
9. **Placement and naming.**
   - *Keywords:* above the section tabs, as Axiom shows, rather than inside Socials as your text lists them.
   - *"Printr":* Axiom's spelling, not "Printer".
   - *The view's name:* rename the "New Pairs" view to "Newest", so it can't be confused with the New Pairs tab.
10. **Pump-specific labels.**
    - *Only Pump Live → "Only Live":* Sigma's own live rooms. Pump.fun's livestreams aren't a Sigma concept.
    - *Dex Paid:* keep it, disabled, until the vendor's paid-profile flag is stored. *Alternative:* back it with Sigma's own boosts (`/api/dex/boosts`, keyed by ticker), relabelled "Boosted".
11. **The Terminal's "Pro holders only".** *Recommendation:* retire it. Today it empties every live column. Bring it back only when a real pro-holder count exists.
12. **The layout toggle's nav slot.** *Recommendation:* give its footprint to the switch and move density into Display. That keeps the CI gate untouched. *Alternative:* keep both in the nav and re-cut `verify-dex-droplet` deliberately.

## 6. Stage 1b: the Sigma Contracts and Pre-Launch tabs (founder 2026-11-04)

> "Two new tabs added to the Sigma Filters modal column strip, alongside New Pairs, Final Stretch, and Migrated. One — Sigma Contracts tab: contains Big Red, Gold Standard, and Bagwork as its own set of filter controls inside that tab. Two — Pre-Launch tab: shows only tokens that are pre-launch on Sigma with a live countdown timer, not yet trading. The column tabs still scroll independently with Display fixed at the right on mobile."
>
> On where Pre-Launch reads from: "there is already a pre launch tab under communities. this feature is in the modal to act as another filter."

### 6.1 The strip
New Pairs · Final Stretch · Migrated · **Sigma Contracts** · **Pre-Launch**, then Display pinned right. Only the column tabs scroll (below `md`); Display stays outside the scroller and is never stranded offscreen (§3.4 tab row). Reset resets whichever tab is open.
- At `md` and up the plate is 720px at every width, so the five tabs fit beside Display and Reset **with all five counted**: 12.5px labels, `px-2`, a 14px count badge, `gap-0.5` between tabs (measured at 1440×900: 552px of 574). `verify-sigma-filters` sums it from the classes.
- The selected tab is kept clear of the edge fade whenever it or the strip resizes (a first count badge widens it), not only when the tab changes. Scrolling never re-runs it, so a swipe is not fought.

### 6.2 Sigma Contracts: a cross-cutting set
- **Not a column.** It is one set of controls per preset slot, `FilterConfig.contracts`, applied on **every surface whose rows carry contract facts**, on top of that surface's own column set. Like every filter it belongs to the draft, applies on Apply, and is suspended by the master switch.
- **A row's contract** is read through the one badge resolver every surface already uses (`resolveTokenBadges`, `src/lib/launchpad/badges.ts`):
  - **Big Red:** `contract === "bigRed"`.
  - **Gold Standard:** not Big Red, and the resolved split's holders share is above 0. This is the product rule at creation ("Gold Standard: holders > 0"), and it includes a legacy Gold row read as 0 / 0 / leg.
  - **Bagwork:** never. It is shown at creation as "Coming soon" and is not selectable, so no launch carries it. Its chip is disabled with **"No data yet"** (the founder's grey-out rule).
  - **Anything else:** "no contract". That covers an external pair, a legacy plain launch, and a split with no holders share and no Big Red.
- **Controls:**
  - A **chip group**, Big Red · Gold Standard · Bagwork, with Select All. `"all"` filters nothing. A narrower pick passes only rows whose contract is picked, so a no-contract row fails, the same as an unpicked venue chip.
  - The pick **never collapses to `"all"`**, unlike Protocols: "no contract" is a real row state with no chip of its own, so Big Red + Gold Standard is a narrower pick ("launches with a Sigma contract") that hides plain launches and external pairs. Only Select All gives `"all"`; the modal draws the two apart (Bagwork lit only for `"all"`, the badge counting lit chips, 2/3 vs 3/3). A stored, imported or shared pick is kept as written.
  - **Each contract's own controls apply only to rows of that contract.** A Gold min never hides a Big Red row.
    - Big Red: Buyback share % min–max, where the row carries `bigRedBuybackBps`.
    - Gold Standard: Holders share % (bps of the trade ÷ 100) min–max, plus a Golden Hour set toggle, where the row carries `goldHourUtc`.
  - Unknown is not zero: an unknown parameter fails its own set bound.
  - Any control whose data no surface carries is disabled with "No data yet".
- **Coverage:** DEX (the Sigma rows' launch facts) and Terminal (`features`). The Communities Pre-launch list carries no contract facts, so the set is **skipped** there, and the tab says which boards it reaches.

### 6.3 Pre-Launch: the set for Communities → Pre-launch
- **A column tab like the others**, a full `FilterSet` under `sets.preLaunch`. Its reader is the **existing Pre-launch tab under Communities** (`/communities?tab=prelaunch`, `PreLaunchTab`, rows `GrindProjectVM`). That list already shows only pre-launch Sigma tokens, each with its live countdown (`closesAt`, else `hoursLeft`), so the tab's set narrows that list and builds no new one.
- **New surface `communities`.** `TAB_READERS.preLaunch = ["communities"]`. Every field gains a coverage cell for it. The Pre-launch list gets the same **Filter button and on/off switch** as every other surface (the switch is the one shared flag).
- **Fields the list covers:**
  - Search and Exclude Keywords (name, ticker, hashtag).
  - Sigma Handles (the creator's handle when it is a real Sigma user).
  - Market Cap (`card.marketCapUsd`), Holders (`card.holderCount`), Age (`card.ageDays`). The card floors its age to whole days, so Age reads as the bucket [N, N+1) days: a min passes when the bucket's top is above it, a max when its floor is at or below it. A row created today never fails a 10-minute minimum.
  - The Sigma protocol chip. Every row is a Sigma launch.
  - Chain scope (`card.chain`, absent means Solana).
  - No Quote Tokens chip is covered (the list carries no pool quote), so that group's Unselect All is disabled here: a chip group's narrowing bulk action is off on any tab where none of its chips is covered.
- **A Pre-Launch section** appears in the section row only on this tab, first:
  - Countdown (time left, age units), from the live `closesAt`, re-evaluated as the clock runs.
  - Airdrop allocation %, Wallets required, Wallets qualified, Farming (participants), Points.
  - Open only ↔ Whitelist only (mutually exclusive), and Threshold met.
- Every other field reads "Not used on this tab".
- **Open with the founder:** "not yet trading". The list is the airdrop window (`closesAt` = claim_end), and a real row's token trades within a day of creation (`src/lib/grind/types.ts`), so the modal's caption describes the window still counting down and does not claim the token is not trading.

### 6.4 State, compatibility, gates
- **State:** additive under `v: 1`. `normalizeConfig` fills `contracts` (all, empty) and `sets.preLaunch` (empty) for stored, imported or shared payloads that predate them. Nothing stored is migrated or rewritten until the next Apply. The $3K baseline stays Migrated-only.
- **No API change, no migration.** The Pre-launch rows are the ones the Communities page already loads, and the contract facts are the ones the DEX and Terminal rows already carry.
- **Gates:** `verify-sigma-filters` re-pins the tab strip and adds executed checks for the contract resolver mapping, the per-contract parameter scope, Bagwork's "No data yet", the Pre-launch adapter, the Communities wiring and the strip's mobile structure. `verify-dex-droplet` passes unchanged.
