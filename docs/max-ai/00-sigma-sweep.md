# Max AI — 00 · Sigma sweep

Audit of Sigma at `b24769cc` (main), done before any Max AI design. Everything Max AI
looks like, says and reuses comes from this list. Paths are relative to `src/` unless they
start with a top-level folder.

## 1. Design system

**How tokens are defined.** There are no CSS custom-property tokens. `app/globals.css` sets
`color-scheme: dark`, the page colour and a set of hand-written animation classes.
`tailwind.config.ts` adds three things: the `ink` scale, a sharpened radius scale and Inter.
Newer surfaces write literal hex, because of TwoToneTheme (below).

| Token | Value | Source |
|---|---|---|
| Page | `#0e100e` | `components/launchpad/tradeViewV2/TradeViewV2.tsx:140` palette comment |
| Card | `#151815`, border `#232723`, `rounded-2xl` | `TradeViewV2.tsx:144` `CARD` |
| Tile / hover | `#1e221e` | `lib/ui/surface.ts` `ROW` |
| Control | `#161916` | `components/filters/primitives/styles.ts` `INPUT`, `ICON_BTN` |
| Text | white · soft `#c9d1c9` · muted `#8b938b` · faint `#646c64` | `TradeViewV2.tsx:140`, `surface.ts:109` |
| Up / primary | `#4ade80` (green-400), hover `#86efac`, ink-on-green `#052e16` | `TradeViewV2.tsx:3485-3661` |
| Down | text `#f87171` / `#fb7185`, candle `#dd6b76`, ink-on-rose `#450a12` | `TradeViewV2.tsx:972`, `Tv2Chart.tsx:76` |
| Radii | sm 2 · DEFAULT 3 · md 4 · lg 5 · xl 8 · 2xl 10 · 3xl 16 px | `tailwind.config.ts:60-68` |
| Font | Inter, default weight 500 | `tailwind.config.ts:71`, `globals.css:10-27` |

**Theme.** Dark only — no `dark:` variants, no light mode. `components/chrome/TwoToneTheme.tsx`
injects `!important` overrides that repaint `bg-ink-*` / `border-ink-*` into the green-charcoal
palette. It is mounted by `components/nav/AppShell.tsx` (every `(app)` route) and two previews.
Outside `(app)`, `bg-ink-800` renders a step lighter. **Consequence for Max AI:** `/max-ai`
lives outside `(app)`, so the module writes the literal hex above (`features/max-ai/tokens.ts`),
exactly as `TradeViewV2.tsx` and `surface.ts` do.

**Type.** Arbitrary pixel sizes; 11, 12, 13 and 10 px do most of the work. `tabular-nums` on
every number. Micro-label: `text-[10px] font-extrabold uppercase tracking-wider`. Section
heading: `text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]` (`surface.ts`
`SECTION_H`). Hero number: `text-[34px] font-bold leading-none tracking-tight`
(`TradeViewV2.tsx:966`).

**Surfaces.** `lib/ui/surface.ts`: `SURFACE`, `CUE_CARD`, `WELL`
(`rounded-lg border border-[#232723]`), `ROW`, `PILL_TRACK`
(`rounded-xl border bg-[#0e100e] p-1`). No shadows on cards and no row dividers (`NO_LINES`).

**Motion.** CSS only; framer-motion is not installed. `duration-150` with `ease-out`
dominates. Named classes in `globals.css`: `animate-sigma-overlay-in` (opacity, 140 ms) and
`animate-sigma-pop-in`. ⚠️ `animate-sigma-fade-in` carries `translate(-50%)` for centred
popovers — it shifted the overlay half a chart to the left during this build. Max AI uses
`animate-sigma-overlay-in`.

**Icons.** `lucide-react`, sizes 12 / 14 / 16 / 18, default stroke.

**Primitives.** No generic Tabs, Tooltip, Modal or Skeleton (skeletons are ad hoc
`animate-pulse`). Switches: `components/filters/primitives/FilterSwitch.tsx` (`h-5 w-9`,
`h-4 w-7`) and the inline 46×26 switch in `components/create/CreateConsole.tsx:3541`.
Segments: `components/dashboard/DashboardTabs.tsx` (active `bg-[#1e221e] text-white`).
Helper: `cn` in `lib/utils.ts`.

## 2. Voice

- Sentence case everywhere; feature names in Title Case ("Quick Buy"); uppercase comes from
  CSS, not from the strings.
- Loading uses the ellipsis character: "Loading the Sigma DEX…", "Loading holders…".
- Empty states: "No launches yet.", "No trades yet", "Nothing live right now".
- Failures: "Couldn't reach Sigma. Try again.", "Couldn't load swaps." — a plain sentence,
  never a machine code. Toasts go through `lib/ui/toast`.
- Em dashes, and periods on sentences; none on short labels. No emoji or slang in trade UI.
- CTAs: "Buy", "Sell {ticker}", "Connect wallet", "Sign in to trade".
- Numbers: `lib/portfolio/format.ts` — `formatCompactUsd` ("$1.84B", "$610K"), `formatPct`
  ("+6.4%"); unknown is "—". Ages: `formatRelative` ("45s", "3m", "5h").
- Categories in use: Trending, Memes, Stocks, NFTs, Top Gainers, Movers
  (`components/launchpad/dexScreenerData.ts`). Perps appears only as "COMING SOON".
- **No disclaimer wording exists anywhere in `src`.** "Detection, not advice." is new copy.

## 3. The expanded trading view (the benchmark)

`components/launchpad/tradeViewV2/TradeViewV2.tsx`; routes `/trade-view-v2` (dev preview) and
`(app)/trade-view-v2/[mint]`.

- **Layout** (`:4658-4805`): page `#0e100e`; sticky 60 px top bar; container
  `max-w-[1720px] px-4 py-5 lg:px-6`; grid `lg:grid-cols-[minmax(0,1fr)_400px] gap-5`; right
  column `space-y-3.5`.
- **Chart** — `tradeViewV2/Tv2Chart.tsx`, lightweight-charts 4.2.3, loaded with
  `dynamic(ssr:false)`. Transparent background, `#8b938b` 11 px axis text, grid
  `rgba(255,255,255,0.028 / 0.04)`, no axis borders, candles `#4ade80` / `#dd6b76`, dashed
  last-price line, volume band in the bottom 22 %. Pane `h-[430px]`, OHLC legend top-left at
  12 px.
- **Timeframes** — footer buttons `rounded px-2 py-0.5 font-semibold`, active
  `bg-[#242824] text-white`. Indicators: EMA 9 `#eab308`, EMA 21 `#38bdf8`, SMA, RSI.
- **Order panel** (`:2993`): Buy / Sell tabs `h-11 rounded-xl text-[13px] font-extrabold
  uppercase`; presets `[50,100,250,500]` as `bg-green-500/[0.16] text-green-300`; submit
  `h-12 rounded-xl text-[15px] font-bold`, disabled `bg-[#232723] text-[#8b938b]`.
- **Overlay API:** none. No chart component exposed its instance or a coordinate converter.
  Callout bubbles and trade marks are positioned inside `Tv2Chart` itself.

The older launch modal (`components/launchpad/LaunchDetailModal.tsx` with
`components/charts/TradingViewCandles.tsx`) uses the `ink` scale and timeframe labels
`1M 5M 15M 1H 4H 1D 1W`. Max AI takes its candle intervals from there and everything else
from TradeViewV2.

## 4. MAXX AI today — not touched by this branch

- A chat copilot with optional voice: `components/max/*` (`MaxAIModal`, `MaxOrb`,
  `MaxCoHostTile`, `MaxStageChatDrawer`, `MaxCopilotVideoOverlay` and others),
  `components/dock/MaxDockView.tsx`, `app/api/max/{chat,speak,prewarm}`. It also co-hosts
  live spaces.
- Entry: the "MAXX AI" row in `components/nav/LeftSidebar.tsx` (`openMax`) → dock view on wide
  desktop, `MaxAIModal` otherwise.
- Brand: "MAXX" + green "AI" with `text-shadow: 0 0 6px rgba(74,222,128,0.55)`.

## 5. Conventions used

- Flags are build-time env checks (`lib/demoMode.ts`, `lib/diamonds/onchain/config.ts`).
- Design previews are `app/<name>-preview/page.tsx`, hard-404 outside `next dev`.
- No Storybook and no `src/features` before this branch. Alias `@/*` → `src/*`.

## 6. What Max AI reuses

| Reused | From |
|---|---|
| `cn`, `formatRelative` | `lib/utils.ts` |
| `formatCompactUsd`, `formatPct` | `lib/portfolio/format.ts` |
| Card / well / pill-track / row recipes, palette | `TradeViewV2.tsx`, `lib/ui/surface.ts` |
| Chart engine and options | `tradeViewV2/Tv2Chart.tsx` (lightweight-charts) |
| Buy / Sell / preset / submit recipes | `TradeViewV2.tsx` `TradePanel` |
| Switch tracks | `CreateConsole.tsx:3541`, `FilterSwitch.tsx` |
| Brand mark treatment | `components/nav/LeftSidebar.tsx` MAXX AI row |
| `animate-sigma-overlay-in`, `animate-pulse` | `globals.css`, Tailwind |

The four imported helpers go through one file, `features/max-ai/host.ts`.
