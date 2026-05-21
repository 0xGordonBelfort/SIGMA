# Prediction Markets v2 — Design Spec

Comprehensive wireframe + interaction spec for the redesigned prediction markets
surface. Captures every requirement from the design conversation, maps each to
the current architecture, and proposes a phased build order so we ship visible
value at every step without over-investing in infrastructure before the UX is
proven.

**Status:** spec-only. No code shipped from this doc; build phases below.

---

## 1. Design philosophy

Four through-lines for every surface:

1. **One cue card, three mount points.** The cue card is a SINGLE component
   (`<LivePredictionCard />`) that mounts identically in three places: the
   live-room drawer's Predictions tab, the dedicated `/prediction-markets`
   page's middle column, and the carousel surfaces that pull from
   `/api/prediction-markets/open`. Pixel-identical, gesture-identical,
   data-identical. A user who sees a card in the drawer and the same card
   on the page should NOT be able to spot a difference. This is non-
   negotiable — if a design tweak would force the three to diverge, the
   tweak gets pushed into a wrapper, never into the card itself.
2. **Social-first.** The market isn't just a price — it's a feed of traders.
   Every card surfaces who's on it, how much they've put in, and how that
   side is moving. Volume is the headline metric, not a footnote.
3. **Power-user expandable.** Cue cards stay minimal. Detail modal stacks
   every signal a serious trader wants — leaderboard, multi-line chart with
   timeframe + trader filters, trade controls with market/limit toggle,
   crypto-prediction sidebar. Collapsible sections so the default view isn't
   overwhelming.
4. **On-brand cohesion.** Reuses the presale visual language — graphic-as-
   background with gradient overlay, banner cue cards in vertical parallax
   scroll, the same hover/opacity/text-color treatment as Pump.Max cards.
   Prediction markets feel like a sibling surface, not a separate app.

---

## 2. Surface inventory

| Surface | New? | Touches |
|---|---|---|
| **`/prediction-markets` page (3-column)** | **Refresh** | `src/app/(app)/prediction-markets/page.tsx`, new `PredictionMarketsPageLayout.tsx` |
| Cue card (drawer + page + carousel) | Refresh | `LivePredictionCard.tsx` — ONE component, three mount points |
| Pinned overlay | Refresh | `PinnedPredictionOverlay.tsx` |
| Detail modal | NEW | `PredictionMarketDetailModal.tsx` |
| Page right-rail trade panel | NEW | `PredictionPageTradePanel.tsx` |
| Trader leaderboard (full + snippet) | NEW | `TraderLeaderboard.tsx` (modes: `"full"`, `"snippet"`) |
| Multi-line price chart | NEW | `PredictionPriceChart.tsx` |
| Trader filter dropdown | NEW | inside chart component |
| Crypto micro-predictions panel | NEW | `CryptoPredictionRail.tsx` |
| Trader deep-link page | NEW | `/prediction-markets/[slug]/trader/[username]` |
| Bet modal (market + limit) | Refresh | `PredictionBetModal.tsx` |

**Key architectural note:** the AppShell currently renders its standard
`<RightSidebar />` for every route. The new `/prediction-markets` page
needs to take over the right rail with its trade panel. Approach: extend
`AppShell` to accept a per-route right-rail override (via a thin context),
defaulting to the existing sidebar. `/prediction-markets` registers its
own right-rail content. Details in §5.7.

---

## 3. Wireframe — cue card (carousel + drawer)

Same layout in both the `/prediction-markets` feed and the live-room
Predictions tab. The only difference is the wrapper that mounts it.

```
┌─────────────────────────────────────────────┐
│  ┌─────────────────────────────────────┐   │   ← category pill (top-left)
│  │ POLITICS                       Pin* │   │   ← Pin tag if pinned
│  └─────────────────────────────────────┘   │
│                                             │
│        [ Background graphic — 16:9 ]        │   ← graphic-as-background
│        [ Gradient overlay top→bottom ]      │   ← dark fade for legibility
│        [ Multi-line sparkline mid-card ]    │   ← Yes line + No line, two colors
│                                             │
│  ┌─────────────────────────────────────┐   │
│  │ Will US 2026 midterm turnout > 50%? │   │   ← question (line-clamp 3)
│  │                                     │   │
│  │  $24,300 VOLUME · 138 BETS          │   │   ← NEW: volume + bet count
│  │                                     │   │      prominent (was hidden)
│  │  Top: @cameron $202K · @ruby $94K   │   │   ← NEW: top-2 traders inline
│  │                                     │   │
│  │ ┌──────────┐ ┌──────────┐           │   │
│  │ │ YES  41% │ │ NO   59% │           │   │
│  │ └──────────┘ └──────────┘           │   │
│  │                                     │   │
│  │ ┌─────────┐  ┌─────────┐  [⋯]      │   │   ← tap ⋯ → detail modal
│  │ │ Bet Yes │  │ Bet No  │           │   │
│  │ └─────────┘  └─────────┘            │   │
│  └─────────────────────────────────────┘   │
└─────────────────────────────────────────────┘
```

### What's new on the card

- **Volume + bet count row** — large tabular-nums, immediately under question.
  Volume is THE social signal, so it dominates over the existing
  closes-in/liquidity stats (which move to the detail modal).
- **Top-2 traders inline** — two handles + their per-market volume. Tap the
  whole strip to open the detail modal scrolled to the leaderboard.
- **Multi-line sparkline** — two SVG paths instead of one, colored per
  outcome (green for Yes, red for No). Requires chart history (Phase 2).
- **`⋯` button** — opens the detail modal. Whole-card tap still pins
  (keeps tap-to-pin gesture from current implementation).

### What gets demoted off the card

- Closes-in and liquidity stats → moved into the detail modal's header row.
  Cue card stays focused on question + volume + odds.

---

## 3.5 Wireframe — `/prediction-markets` page (3-column)

The dedicated landing page accessed from the left sidebar. Three columns,
full viewport width on desktop (`lg` breakpoint and up). On `md` and below
the right column collapses into a bottom-anchored sticky trade sheet so
the experience stays usable on mobile.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                                                                          │
│  ┌─────────┐  ┌────────────────────────────┐  ┌────────────────────┐   │
│  │ LEFT    │  │       MIDDLE               │  │ RIGHT              │   │
│  │ NAV     │  │  Vertical parallax feed    │  │ TRADE + STATS      │   │
│  │ (Sigma  │  │  of cue cards. SAME        │  │ (focused market)   │   │
│  │  app    │  │  <LivePredictionCard />    │  │                    │   │
│  │  sidebar)│  │  used in the drawer.      │  │                    │   │
│  │         │  │                            │  │                    │   │
│  │ ─ Feed  │  │  ┌──────────────────────┐ │  │ ┌────────────────┐ │   │
│  │ ─ Live  │  │  │ POLITICS             │ │  │ │ POLITICS       │ │   │
│  │ ─ Pred. │  │  │  $24.3K  138 bets    │ │  │ │ Will US 2026   │ │   │
│  │   mkts ●│  │  │  Will US 2026...     │ │  │ │ midterm…       │ │   │
│  │ ─ Pump  │  │  │  ┌────┐ ┌────┐       │ │  │ │ YES 41 / NO 59 │ │   │
│  │ ─ Parlor│  │  │  │YES │ │NO  │  ⋯    │ │  │ │ $24.3K vol     │ │   │
│  │ ─ ...   │  │  │  │41% │ │59% │       │ │  │ └────────────────┘ │   │
│  │         │  │  │  └────┘ └────┘       │ │  │                    │   │
│  │         │  │  └──────────────────────┘ │  │ ┌────────────────┐ │   │
│  │         │  │  ↑ tap card → right       │  │ │ Buy YES @ 41¢  │ │   │
│  │         │  │    column updates         │  │ │ [Market│Limit] │ │   │
│  │         │  │                            │  │ │ Stake $___     │ │   │
│  │         │  │  ┌──────────────────────┐ │  │ │ Shares ── 100 +│ │   │
│  │         │  │  │ CRYPTO               │ │  │ │ Cost $41.00    │ │   │
│  │         │  │  │  $8.5K  47 bets      │ │  │ │ [   Buy Yes  ] │ │   │
│  │         │  │  │  $DOGE2 hit $1B...   │ │  │ └────────────────┘ │   │
│  │         │  │  │  YES 62  NO 38       │ │  │                    │   │
│  │         │  │  └──────────────────────┘ │  │ ┌────────────────┐ │   │
│  │         │  │                            │  │ │ Buy NO @ 59¢   │ │   │
│  │         │  │  ↓ keeps scrolling…       │  │ │ [Market│Limit] │ │   │
│  │         │  │                            │  │ │ … (mirror)      │ │   │
│  │         │  │  ┌──────────────────────┐ │  │ │ [   Buy No   ] │ │   │
│  │         │  │  │ SPORTS               │ │  │ └────────────────┘ │   │
│  │         │  │  │  $1.2K  18 bets      │ │  │                    │   │
│  │         │  │  │  NBA Finals 7 games? │ │  │ ─── ▼ TOP TRADERS ─│   │
│  │         │  │  └──────────────────────┘ │  │ 1. @cameron …      │   │
│  │         │  │                            │  │ 2. @ruby …         │   │
│  │         │  │                            │  │ 3. @junodelta …    │   │
│  │         │  │                            │  │  See all 138 →     │   │
│  │         │  │                            │  │                    │   │
│  │         │  │                            │  │ ─── ▼ VOLUME 24H ──│   │
│  │         │  │                            │  │ YES  $4.2K  +18%   │   │
│  │         │  │                            │  │ NO   $1.9K  +6%    │   │
│  │         │  │                            │  │                    │   │
│  │         │  │                            │  │ ─── ▼ LIVE TICKER ─│   │
│  │         │  │                            │  │ • @ruby NO  $500   │   │
│  │         │  │                            │  │ • @cam  YES $1.2K  │   │
│  │         │  │                            │  │ • @kira YES $250   │   │
│  │         │  │                            │  │                    │   │
│  │         │  │                            │  │ [View full detail] │   │
│  │         │  │                            │  │                    │   │
│  └─────────┘  └────────────────────────────┘  └────────────────────┘   │
└──────────────────────────────────────────────────────────────────────────┘
   ←─ 256px ─→  ←─── flex (max 720px) ────→  ←──── 380px ────→
```

### Behavior

- **Selected market** drives the right column. Default = first card in the
  feed on page load. Clicking any card sets it as selected (right column
  hard-snaps to that market — no scroll-driven auto-selection because that
  flickered noticeably in prototypes of similar surfaces).
- **Selected card visual** — the selected card gets a thin amber ring
  (matches the pin/sticky semantic from earlier) so the user can see at a
  glance which card the right column reflects.
- **Parallax scroll** — middle column's cards translate vertically at
  ~0.92× scroll speed for a subtle depth effect. Subtler than the page-
  level parallax (which is 0.85×) because cards need to stay snappable.
- **Cue card identity** — same `<LivePredictionCard />` from the drawer.
  Wrapper sets a `selected` boolean prop that drives the amber ring,
  nothing else. Tap-to-pin gesture is suppressed on this surface (you can't
  pin a market to a live room from here — there's no room to pin it to).
- **Right column behavior** — `position: sticky; top: 1rem` so the trade
  + stats stay visible while the middle column scrolls. The right column
  itself is independently scrollable when its content exceeds viewport
  height (rare but possible on very compressed laptop screens).
- **"View full detail" button** at the bottom of the right column →
  navigates to `/prediction-markets/[slug]` (the detail modal styled as
  a page per §7.1). For users who want the multi-line chart, full
  leaderboard, crypto micro section, activity feed — anything that doesn't
  fit in the 380px right-rail.

### Right-column section sizes

| Section | Default state | Notes |
|---|---|---|
| Market header (title + odds + volume) | Always visible | Top of the right column, mirrors the cue card's identity row so the user instantly recognizes which market they're trading |
| Buy YES form | Always visible | Order entry — Market/Limit toggle, stake + shares adjuster, cost preview, Buy button. Identical to the equivalent form in the detail modal (§5.4). |
| Buy NO form | Always visible | Same shape, mirrored color |
| Top traders (snippet) | OPEN | Top 3 only. "See all 138 →" expands an in-place list (no nav). |
| Volume breakdown (24h) | OPEN | Side-by-side YES/NO 24h volume + percent change. Trivial to compute (sum of `PredictionBet.stakeUsdc` for that window) |
| Live ticker | OPEN | Real-time bet stream (Supabase channel `prediction-market:${id}` — needs to be added). Last 5 bets in reverse-chrono. New bets push in with a brief flash. |
| View full detail button | Always visible at bottom | Navigates to the detail-modal page |

### Mobile fallback (below `lg`)

- LEFT nav stays (mobile drawer pattern — already wired)
- Middle column takes full width
- Right column collapses into a sticky bottom-anchored sheet showing only
  the market header + Buy YES + Buy NO buttons in a 2-column grid. Tap a
  button → opens the existing `PredictionBetModal` for full controls. The
  stats sections (top traders snippet, volume breakdown, live ticker) move
  INTO the detail modal — no room for them on mobile's right rail.

---

## 4. Wireframe — detail modal

Full-screen modal (or large centered modal on desktop). Vertically scrolls so
all signals stack downward. Each section is independently collapsible.

```
╔══════════════════════════════════════════════════╗
║  ✕                                                ║
║  ┌──────────────────────────────────────────────┐║
║  │ POLITICS                          [Bet Yes]  │║   sticky header
║  │ Will US 2026 midterm turnout > 50%?          │║
║  │ YES 41% · NO 59% · $24.3K vol · 6mo left     │║
║  └──────────────────────────────────────────────┘║
║                                                   ║
║  ─── ▼ PRICE CHART ──────────────────────────────║   collapsible (default open)
║  [1h] [6h] [1d] [1w] [1m] [ALL]                  ║   timeframe pills
║  [Filter traders ▾]                              ║   dropdown
║                                                   ║
║   ┌───────────────────────────────────────────┐  ║
║   │     ╲ ↗ green Yes line                   │  ║
║   │  ── ╱╲╱ red No line                      │  ║
║   │  ◆ ◆       ← trader buy-point markers    │  ║
║   │                                          │  ║
║   └───────────────────────────────────────────┘  ║
║                                                   ║
║  ─── ▼ TRADE ────────────────────────────────────║   collapsible (default open)
║  ┌────────────────────┐  ┌────────────────────┐  ║
║  │ YES  41¢           │  │ NO   59¢           │  ║
║  │ [Market | Limit]   │  │ [Market | Limit]   │  ║
║  │ Limit price: 0.38  │  │ Limit price: 0.62  │  ║
║  │ Shares:   ── 100 + │  │ Shares:   ── 100 + │  ║
║  │ Cost:    $41.00    │  │ Cost:    $59.00    │  ║
║  │ Max payout: $100   │  │ Max payout: $100   │  ║
║  │ [ Buy Yes ]        │  │ [ Buy No ]         │  ║
║  └────────────────────┘  └────────────────────┘  ║
║                                                   ║
║  ─── ▼ TOP TRADERS ──────────────────────────────║   collapsible (default open)
║   1. @cameron     YES   $202,071    -8%   ◆      ║   ◆ = toggle on chart
║   2. @ruby        NO    $ 94,300   +14%   ◆      ║
║   3. @junodelta   YES   $ 41,820    -2%   ◇      ║   ◇ = currently OFF chart
║   4. @ariascout   NO    $ 18,500   +6%   ◇      ║
║   5. @kirawave    YES   $  9,210   -1%   ◇      ║
║   See all 138 traders →                          ║
║                                                   ║
║  ─── ▶ CRYPTO MICRO ─────────────────────────────║   collapsible (default closed)
║   ┌──────────────┐  ┌──────────────┐             ║
║   │ BTC 5-min    │  │ SOL 5-min    │             ║
║   │ UP / DOWN    │  │ UP / DOWN    │             ║
║   │ $73.4K       │  │ $189.40      │             ║
║   │ closes 2:14  │  │ closes 4:08  │             ║
║   │ [Up] [Down]  │  │ [Up] [Down]  │             ║
║   └──────────────┘  └──────────────┘             ║
║                                                   ║
║  ─── ▶ DESCRIPTION + RESOLUTION ─────────────────║   collapsible (default closed)
║   Resolves YES if certified national turnout...  ║
║                                                   ║
║  ─── ▶ ACTIVITY ─────────────────────────────────║   collapsible (default closed)
║   2m ago  @cameron bet YES  $5,000  @ 42¢        ║
║   4m ago  @ruby    bet NO   $1,200  @ 60¢        ║
║   …                                              ║
╚══════════════════════════════════════════════════╝
```

### Section defaults

| Section | Default | Reason |
|---|---|---|
| Price chart | OPEN | The core signal |
| Trade | OPEN | The primary action — don't bury it |
| Top traders | OPEN | Social signal — the headline differentiation |
| Crypto micro | CLOSED | Side-bar feature; not load-bearing for the parent market |
| Description | CLOSED | Reference info — only opened on dispute or first read |
| Activity | CLOSED | Long list; opened by power users |

Collapsible state persists per-market in `localStorage` keyed by `predictionDetail:${marketId}:sections` so a user who customizes once doesn't have to re-collapse on every open.

---

## 5. Component specs

### 5.1 `TraderLeaderboard`

Props: `marketId`, `limit` (default 5 — "See all" expands to 138 modal).

Row layout (left to right):
- Rank (1, 2, 3 …)
- Avatar (24px) + `@handle`
- Side chip (YES green / NO red)
- Volume `$202,071` (tabular-nums, right-aligned within column)
- PnL `−8%` or `+14%` (red/green, signed)
- Filled-diamond toggle — when ON, this trader's buy-points + cost line render on the chart above. Default OFF for all rows except top-2 (top-2 ON so the chart isn't empty).

Tap the @handle → navigates to `/prediction-markets/[slug]/trader/[username]` (deep-link).
Tap the diamond → toggle on-chart visibility in-place (no nav).
Tap the row body → expand inline to show this trader's bets list for THIS market.

### 5.2 `PredictionPriceChart`

Props: `marketId`, `timeframe`, `highlightedTraderUserIds`.

Visual layers (z-stacked):
1. Faint grid (horizontal lines every 10%)
2. Yes line (green `#4ade80`, 2px)
3. No line (red `#f87171`, 2px)
4. Per-highlighted-trader markers: filled diamond at the (timestamp, price-at-bet) of each of their bets. Color cycles through 6 distinct hues for up to 6 simultaneously highlighted traders.
5. Per-highlighted-trader cumulative-cost line: thin dashed line tracking their running stake total over time. Hidden by default (toggle in chart legend).

Timeframe pills determine the visible window AND the bucket size for snapshot aggregation:

| Pill | Window | Bucket |
|---|---|---|
| 1H | last 1h | 1min |
| 6H | last 6h | 5min |
| 1D | last 24h | 15min |
| 1W | last 7d | 1h |
| 1M | last 30d | 6h |
| ALL | market creation → now | adaptive (~50 buckets total) |

Hover (desktop) or scrub (touch) shows tooltip: timestamp, Yes price, No price, and any highlighted trader's holdings at that moment.

### 5.3 Trader filter dropdown

Sits next to the timeframe pills. Shows ALL traders in the market with search filter. Each row has a checkbox. Multi-select. Bound to the same `highlightedTraderUserIds` state as the leaderboard's diamond toggles — flipping in either place updates the other.

Cap: 6 simultaneously highlighted traders (matches the marker color palette).

### 5.4 `PredictionBetModal` (refresh)

Current modal stays but gains:
- **Market / Limit toggle** at the top of the form
- **Limit price input** (only visible when Limit selected; min 0.01, max 0.99, step 0.01)
- **Shares adjuster** alongside the stake input — bidirectionally bound to stake via `shares = stake / price`. Edit either, the other recomputes.
- **Hover/opacity** treatment on the Buy button matches the existing Pump.Max button family (active state: opacity transition + text-color shift to white-90% on hover).

Limit orders need a new `PredictionLimitOrder` model and a matcher job to fill them when the AMM price crosses the limit. Out of scope for v2's first cut — render the toggle but disable Limit with a "Coming soon" tooltip until the matcher exists.

### 5.5 `CryptoPredictionRail`

Two-column grid (`grid-cols-2`) inside the detail modal's "Crypto micro" section. Each column = one asset (BTC, SOL).

Per-card:
- Big spot price (`$73,438.21`)
- 5-minute window indicator: "Closes in 2:14" countdown
- Two outcomes: `UP` (green) / `DOWN` (red) for "Will price be higher in 5 minutes?"
- One-tap Bet buttons (no modal — the window is too short for a multi-step bet flow)
- Tiny sparkline (last 5 min of price)

When the 5-minute window closes, card flips to a 3-second "Resolved: UP +0.4%" state with the winning side glowing, then auto-rolls into the next window.

Parallax scroll: when the user vertically scrolls the detail modal, this section's two cards translate vertically at 0.85× scroll speed for the section-internal effect (matches the cue card carousel feel).

### 5.7 `PredictionMarketsPageLayout` + `PredictionPageTradePanel`

The 3-column layout described in §3.5. Two new components plus a small
AppShell hook.

**`PredictionMarketsPageLayout`** — client component that owns the
selected-market state and renders the middle + right columns. Loaded by
the existing `/prediction-markets/page.tsx` (server) which fetches the
initial market set.

Props:
- `markets: LivePredictionCardData[]` — initial set from the server
- `initialSelectedId?: string` — supports deep-linking to a specific
  market via `?market=<slug>` query param

State:
- `selectedId: string` — the focused market. Defaults to first market's id.
- Setter triggered by clicking a cue card in the middle column.

Layout: top-level `flex` row with three children. Middle column is
`flex-1 min-w-0` with `max-w-[720px]` and `mx-auto` so it stays readable
on ultra-wide displays. Right column is fixed `w-[380px]`. Both columns
have their own internal scrolling.

**`PredictionPageTradePanel`** — the right-column content. Receives the
selected market as a prop. Sections from §3.5 stacked vertically. Buy
forms are the SAME form component as in the detail modal (§5.4) — single
shared `<PredictionBuyForm side="yes" | "no" market={...} />` component
so a layout tweak in one place propagates everywhere.

**AppShell hook — right-rail override.** New context
`<RightRailOverrideProvider>` with a setter that pages can call from a
client wrapper to register custom right-rail content. AppShell's existing
`<RightSidebar />` call site becomes:

```tsx
const override = useRightRailOverride();
{override ?? <RightSidebar currentUsername={username} />}
```

`PredictionMarketsPageLayout` calls `setRightRail(<PredictionPageTradePanel ... />)`
on mount and clears it on unmount. Clean, no per-route conditionals in
AppShell.

This pattern is small now (one consumer) but pays off for any future
surface that wants to take over the right rail (e.g. messages thread,
parlor live view). The override is purely client-side — no SSR concerns.

### 5.6 Trader deep-link page — `/prediction-markets/[slug]/trader/[username]`

Server-rendered. Loads all of one trader's bets on this market. Layout:

```
@cameron on "Will US 2026 midterm turnout > 50%?"

  ┌──────────────────────────────────────────┐
  │ Total stake:        $202,071             │
  │ Current value:      $185,905             │
  │ Realized + unrlzd:  −$16,166 (−8%)       │
  │ Position:           YES, 481,121 shares  │
  └──────────────────────────────────────────┘

  ── Entry timeline ──────────────────────────
  [Same chart component as detail modal, but ONLY this trader's
   buy-points + cumulative cost line over the underlying Yes/No prices]

  ── Bet history ─────────────────────────────
  2026-05-10 14:22  YES  $5,000  @ 0.42  → 11,904 shares
  2026-05-09 09:14  YES  $1,200  @ 0.40  →  3,000 shares
  …
```

Server component. Cacheable per-(slug, username) with a short revalidate window (30s).

---

## 6. Data model — what needs to change

### Already supported by current schema

- Cue card volume display — `PredictionMarket.volumeUsdc`
- Top traders leaderboard — `prisma.predictionBet.groupBy({ by: ['userId'], where: { marketId }, _sum: { stakeUsdc } })` joined to User
- Activity feed — `prisma.predictionBet.findMany({ where: { marketId }, orderBy: { createdAt: 'desc' } })`
- Trader timeline page — same as activity, scoped to one userId

### New schema needed

```prisma
// Captures a price snapshot every time the bet route mutates outcome
// prices. Drives the multi-line chart's historical data. One row per
// (market, outcome, timestamp). The bet route writes one row per
// outcome on every wager; a daily cron compacts rows older than 7
// days into 1h buckets, and older than 30 days into 1d buckets.
model PredictionPriceSnapshot {
  id           String   @id @default(cuid())
  marketId     String
  market       PredictionMarket   @relation(fields: [marketId], references: [id], onDelete: Cascade)
  outcomeId    String
  outcome      PredictionOutcome  @relation(fields: [outcomeId], references: [id], onDelete: Cascade)
  price        Decimal  @db.Decimal(8, 6)
  volumeUsdc   Decimal  @db.Decimal(20, 6)
  capturedAt   DateTime @default(now())

  @@index([marketId, capturedAt])
  @@index([marketId, outcomeId, capturedAt])
}

// Limit-order book. Filled by a matcher job when the AMM price
// crosses the limit. Out of scope for the first cut of v2.
model PredictionLimitOrder {
  id           String   @id @default(cuid())
  marketId     String
  outcomeId    String
  userId       String
  limitPrice   Decimal  @db.Decimal(8, 6)
  shares       Decimal  @db.Decimal(20, 6)
  filled       Boolean  @default(false)
  filledAt     DateTime?
  cancelledAt  DateTime?
  createdAt    DateTime @default(now())

  @@index([marketId, outcomeId, filled, limitPrice])
}

// Short-window crypto markets — one row per asset per 5min window.
// Created by the price-feed worker; resolved automatically when
// closesAt passes by comparing the recorded entry + exit prices.
model CryptoMicroMarket {
  id           String   @id @default(cuid())
  asset        String   // "BTC" | "SOL"
  openedAt     DateTime
  closesAt     DateTime
  entryPrice   Decimal  @db.Decimal(20, 6)
  exitPrice    Decimal? @db.Decimal(20, 6)
  status       String   // "OPEN" | "RESOLVED"
  winningSide  String?  // "UP" | "DOWN"
  // Bets reuse PredictionBet via a polymorphic relation? — open
  // design decision; alternative is a parallel CryptoMicroBet table.
  // See decision 7.3 below.

  @@index([asset, status, closesAt])
}
```

### New external integrations

- **Crypto price feed** for BTC + SOL. Options: Pyth Network (on-chain
  oracle, free), Coinbase WebSocket (free, USD prices), Birdeye (already
  used in lore?). Pick one. Polls every 1s during open windows, writes
  to `CryptoMicroMarket.entryPrice` on window open and `.exitPrice` on
  close.
- **Snapshot capture inside `/api/prediction-markets/bet`** — extend
  the existing transaction to also write a `PredictionPriceSnapshot`
  row per outcome. One extra `tx.predictionPriceSnapshot.create`
  call per outcome inside the existing `for` loop.

### New API routes

| Route | What |
|---|---|
| `GET /api/prediction-markets/[slug]` | Detail-modal data (market + outcomes + top-10 leaderboard) |
| `GET /api/prediction-markets/[slug]/chart?timeframe=1h` | Bucketed snapshot series |
| `GET /api/prediction-markets/[slug]/traders` | Full paginated leaderboard |
| `GET /api/prediction-markets/[slug]/trader/[username]` | One trader's bet history |
| `GET /api/prediction-markets/[slug]/activity?cursor=…` | Paginated activity feed |
| `GET /api/crypto-micro/open?asset=BTC` | Current open micro-window |
| `POST /api/crypto-micro/bet` | Place bet on a micro-window |

---

## 7. Decisions worth pushing back on before we build

### 7.1 Where does the detail modal live?

Three options:

- **(a) New route** `/prediction-markets/[slug]` — full page, deep-linkable, share-friendly. Detail modal is just a page styled as a modal.
- **(b) Modal in place** — `<PredictionMarketDetailModal />` portal'd from anywhere the cue card lives. State-only, not URL-driven.
- **(c) Both** — same component, mounted as a route on desktop / a modal on mobile.

**My recommendation: (a)**. Deep-linkability is a stated requirement (trader pages need it; the detail itself should follow the same pattern). Less state-mgmt overhead than (b). (c) is overengineering.

### 7.2 How do we capture chart history before we have any?

- Option A: Start capturing snapshots NOW (Phase 2). Charts start empty for existing markets, fill in over time.
- Option B: Backfill snapshots from PredictionBet rows (every bet implies a price change → reconstruct historical prices).

**My recommendation: A + B.** Backfill from existing bets on Phase 2 deploy so we have day-one chart data on the four seeded markets; capture-on-write going forward.

### 7.3 Are crypto micro-bets PredictionBets or a separate table?

- Option A: Reuse `PredictionBet`. Add a nullable `cryptoMicroMarketId` FK. Polymorphic ish.
- Option B: New `CryptoMicroBet` table.

**My recommendation: B.** Different lifecycle (5-min vs days), different settlement, different display surface. Reusing PredictionBet would bloat queries everywhere that loads bets for a regular market.

### 7.4 How many traders can be highlighted on the chart simultaneously?

Hard cap matters for visual clarity. My pick: **6**, matching a 6-color palette (`green` / `red` / `amber` / `violet` / `cyan` / `pink`). More than that and the chart becomes noise. Top-N picker auto-selects top 2 ON at modal open; user can flip up to 6.

### 7.5 Are limit orders in scope for v2's first cut?

**Recommend NO.** Render the Market/Limit toggle but disable Limit with "Coming soon" tooltip. Limit orders need a matcher job + cancellation flow + funds-on-hold tracking — that's a whole subsystem. Ship the rest of v2 first, watch how users use Market, decide whether the matcher is worth building.

---

## 8. Phased build order

Each phase is a meaningful slice that ships visible value. Don't start phase
N+1 until phase N is in user hands.

### Phase 1 — Surface refresh (no new infra)

- Volume + bet count promoted on cue cards (carousel + drawer + page)
- Top-2 traders inline on cue cards (single aggregation query per card)
- **`/prediction-markets` page 3-column layout** (§3.5) — middle column
  uses the same `<LivePredictionCard />` as the drawer; right column =
  `<PredictionPageTradePanel />` with sticky trade forms + top-traders
  snippet + 24h volume breakdown + live ticker (live ticker may stub for
  Phase 1 if Supabase channel work needs to come later)
- AppShell right-rail override mechanism (small, generic — see §5.7)
- Detail modal scaffold at `/prediction-markets/[slug]` with the layout
  from §4, but with placeholder content in chart + crypto-micro sections
- Trader leaderboard component (live data — works with current schema; two
  modes: `"full"` for the detail modal and `"snippet"` for the page right
  rail)
- Trader deep-link page (live data)
- Bet modal refresh: Market/Limit toggle (Limit disabled), shares adjuster,
  hover/opacity polish — shared `<PredictionBuyForm />` component used by
  bet modal AND the page right rail AND the detail modal so all three
  trade entry points stay byte-identical

**Ships:** social-first cue cards everywhere + full traders/leaderboard
data via detail modal + dedicated page with sticky trade panel. No charts
yet, no crypto micro yet, but the UX is genuinely better than today AND
every prediction market surface now feels like one cohesive feature.

### Phase 2 — Chart history

- Add `PredictionPriceSnapshot` model + migration
- Backfill snapshots from existing `PredictionBet` rows on deploy
- Extend `/api/prediction-markets/bet` to write a snapshot per outcome inside
  the existing transaction
- `PredictionPriceChart` component with timeframe pills + multi-color Yes/No
  lines (no trader overlays yet)
- Replace placeholder chart in detail modal

**Ships:** real charts with timeframe controls.

### Phase 3 — Trader chart overlays

- Trader filter dropdown
- Diamond toggles on leaderboard rows wired to chart `highlightedTraderUserIds`
- Per-trader markers + cumulative-cost lines on the chart
- 6-trader simultaneous-highlight cap with the 6-color palette

**Ships:** the deep "see who's driving this market" view.

### Phase 4 — Crypto micro

- Crypto price feed worker (Pyth or Coinbase WS — pick on phase entry)
- `CryptoMicroMarket` + `CryptoMicroBet` models
- 5-min window auto-open / auto-resolve cron
- `CryptoPredictionRail` UI in detail modal
- Standalone `/crypto-micro` page for users who want the BTC/SOL view without
  opening a prediction market

**Ships:** the always-on side-bar betting surface.

### Phase 5 (deferred) — Limit orders

- `PredictionLimitOrder` model
- Matcher job (cron or webhook from the bet route)
- Cancel-order flow + funds-on-hold tracking
- Flip Limit toggle from disabled to live in the bet modal

**Ships:** real limit-order book.

---

## 9. Open questions for you

1. **Detail modal: new route or modal-in-place?** (See §7.1 — I recommend new route at `/prediction-markets/[slug]`.)
2. **Crypto price feed source.** Pyth on-chain oracle vs. Coinbase WebSocket vs. Birdeye REST. Pick one before Phase 4 starts.
3. **Trader highlight cap.** I picked 6 in §7.4 — confirm or adjust.
4. **Are limit orders in scope?** I recommend no (§7.5). Tell me if you want them in Phase 1 or as their own Phase.
5. **Pin tag on cue cards.** Current cue card has a "Pinned" indicator when pinned to the live room. Should the new design surface "X is currently betting" or other transient social signals in that same chrome slot? Easy to add.
6. **Mobile vs desktop detail-modal layout.** The detail modal scrolls vertically on both. On wide desktop, should the right column carry the trade form (sticky) while the left column scrolls everything else? Or single vertical scroll on both? Design decision worth confirming before Phase 1.
7. **Page selected-market default.** First market in the feed by default (my pick). Alternatives: most-active in last 24h, most-recently-bet, or remembered-last-selected per user via localStorage. Confirm or pick alternative.
8. **Page mobile fallback — bottom sheet vs. inline trade.** §3.5 proposes a bottom-anchored sticky sheet on mobile that opens the existing `PredictionBetModal` on tap. Alternative: trade forms render inline beneath each cue card in the middle column. Sheet preserves the "tap to select, then trade" affordance; inline is more direct but doubles vertical scroll length. My pick: sheet.
9. **Live ticker channel.** The page right-rail's live ticker needs a Supabase channel `prediction-market:${id}` for bet broadcasts. Add it in Phase 1 (powers the live ticker immediately) or Phase 2 (stub the ticker for Phase 1, wire real data when chart history needs the same broadcast for live updates)? My pick: Phase 1 — the live ticker is a key social signal and the broadcast is small.
10. **AppShell right-rail override pattern.** §5.7 proposes a generic context-based override. Alternative: per-route conditional in AppShell (`if (pathname === "/prediction-markets") return null` for the default sidebar). The override is more reusable but slightly more code; the conditional is simpler but accretes special cases over time. My pick: override pattern.

---

## 10. Roughly sized work estimate

| Phase | Net new files | Schema migration | Estimated build |
|---|---|---|---|
| 1 | ~11 components, ~4 routes, AppShell right-rail override | none | 2–3 days |
| 2 | ~2 components, ~2 routes | 1 new model | 1 day |
| 3 | ~2 components | none | 0.5 day |
| 4 | ~3 components, ~3 routes, 1 worker | 2 new models | 2–3 days |
| 5 | ~2 components, ~3 routes, 1 matcher | 1 new model | 2 days |

Total ≈ 1.5–2 weeks of focused build, phased.
