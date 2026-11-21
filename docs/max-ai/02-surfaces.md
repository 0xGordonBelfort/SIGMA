# Max AI — 02 · The four surfaces

One core, four places it shows up. "Built" means working code on this branch; "mock" means a
rendered mockup using the real components.

| # | Surface | Status | Entry |
|---|---|---|---|
| 1 | maxai.xyz — landing + chart view | built (inside the Sigma app for now) | `/max-ai/site`, `/max-ai` |
| 2 | Embed in Sigma | built on the expanded trading view, flagged | `NEXT_PUBLIC_MAX_AI_EMBED=1` |
| 3 | Browser extension | mock + reuse plan | `/max-ai-preview` (bottom) |
| 4 | Sigma shortcut | built, flagged, additive | `NEXT_PUBLIC_MAX_AI_CHART_VIEW=1` |

## 1. maxai.xyz

- **Landing** (`site/MaxAiLanding.tsx`, `screenshots/landing.png`). Header with the mark and
  "Open the chart". Hero: one line of promise, one of explanation, the primary button, a
  disabled "Browser extension — coming soon", the long disclaimer — and beside it the real
  overlay running on a real chart, not an image. Four feature cards: detections, pre-trade
  check, bring your own bot, on every chart.
- **Chart view** (`standalone/MaxAiChartView.tsx`, `screenshots/standalone-on.png`,
  `standalone-off.png`). Spec in `01-design-spec.md` §3.
- **To stand alone:** a small Next app that imports `features/max-ai` and replaces
  `host.ts` (four helpers). Sigma's Tailwind config (ink scale, radius scale, Inter) and the
  two animation classes come with it. Nothing else in the module imports from Sigma except
  `sigma/MaxAiTv2Embed.tsx`, which stays behind.

## 2. Embed in Sigma

- `sigma/MaxAiTv2Embed.tsx` wraps Sigma's own `Tv2Chart` and lays `MaxAiWidget` over it
  (`screenshots/sigma-embed.png`). Flag off → `TradeViewV2` renders `Tv2Chart` exactly as
  before.
- The pill sits top-right, inside the price axis. Callout / thesis bubbles are hidden by
  default while Max AI is on, and come back when it is off.
- **Other Sigma charts** (launch modal, dock ticket, live-room mini DEX, swap panel) all run
  on `charts/TradingViewCandles.tsx`. The widget attaches the same way once that component
  exposes the same optional handle. Not done in this pass — those mounts include live rooms,
  and nothing near MAXX AI's live-space mechanics was changed.
- Detections on Sigma's charts come from the mock detector over the real candles. They are
  design filler until the model is wired.

## 3. Browser extension

Mockup: `extension/ExtensionSidePanel.tsx` — a 360 px side panel with the mark and the small
toggle in its header, the market it read from the tab, the compact signals rail, the compact
pre-trade check, and "Open full chart".

Reuse plan:

| Extension part | Comes from | New work |
|---|---|---|
| Side panel UI | `core/*` + `widget/*` unchanged | panel shell, extension manifest |
| On-page overlay | `OverlayLayer` + `MaxAiWidget` in a shadow root | per-site `ChartAdapter` |
| Reading the host chart | — | content script: TradingView / exchange DOM or their chart APIs → bars + coordinates |
| Toggle state | `MaxAiProvider` | swap `localStorage` for `chrome.storage.sync` (one function) |
| Styles | Tailwind build of the module | scoped to the shadow root so nothing leaks into the host page |

The hard part is the adapter per charting site, which is why the adapter is three functions.
The linear adapter is the fallback where a site exposes only a price series.

## 4. Sigma shortcut

A second row under MAXX AI in `nav/LeftSidebar.tsx`: "Max AI chart · Signals", linking to
`/max-ai`. It renders only when `NEXT_PUBLIC_MAX_AI_CHART_VIEW=1`. The MAXX AI row, the modal,
the dock view and every live-space mechanic are unchanged. Whether this row should replace
the modal is open question 1 in `01-design-spec.md`.

## Consistency rules across all four

1. One toggle component, one stored setting, one meaning: off removes the overlay and the
   rail.
2. One overlay renderer. A bull flag looks the same at 1700 px and at 360 px.
3. "Detection, not advice." wherever a detection is visible.
4. Orders exist only where the bot panel exists (standalone), and only after Confirm.
