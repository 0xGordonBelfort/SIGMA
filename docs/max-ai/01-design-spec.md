# Max AI — 01 · Design spec

First-pass UI/UX for Max AI as its own entity. Working code is in `src/features/max-ai/`;
this document describes what it is and why. **All data is mock** and labelled "Mock data" in
the UI. Screenshots: `docs/max-ai/screenshots/`.

## 1. The idea in one paragraph

Max AI is a trading copilot that draws what it detects on a chart: pattern outlines, a
confidence, possible entry and exit zones, and a plain reason. It never tells the user what to
do. It has **one core** that renders at **two sizes** — a full-page chart view (standalone)
and a small overlay that attaches to any chart (widget). Both sizes mount the same provider,
the same toggle, the same overlay layer and the same signals rail.

## 2. One core, two sizes

```
src/features/max-ai/
  core/        MaxAiProvider   state: enabled, status, detections, selection
               MaxAiToggle     the one on/off switch (md 46×26, sm 28×16), brand mark,
                               Disclaimer, MockTag
               OverlayLayer    SVG over any chart; reads a ChartAdapter
               SignalsRail     detections list + "why" explainer (full | compact)
               PreTradeCheck   seven-check card with PASS / NO TRADE badge
               riskCheck.ts    the seven checks (pure function)
               detect.ts       MOCK detector (bars in → detections out)
  adapters/    lightweightCharts.ts, linear.ts        ChartAdapter implementations
  standalone/  MaxAiChartView, ChartStage, MaxChart, MarketPulse, BotPanel
  widget/      MaxAiWidget                            provider + overlay + pill + mini rail
  sigma/       MaxAiTv2Embed                          glue for Sigma's expanded trading view
  site/        MaxAiLanding                           maxai.xyz landing
  extension/   ExtensionSidePanel                     side-panel mockup
  preview/     MaxAiPreviewGallery, LineChartDemo
  mock/        markets.ts, series.ts
  host.ts      the only imports from Sigma
  flags.ts · types.ts · tokens.ts · copy.ts · format.ts
```

**State model** (`MaxAiProvider`): `enabled`, `status` (`loading | ready | empty | error`),
`detections`, `selectedId`. The toggle is part of the core: when `enabled` is false,
`OverlayLayer` and `SignalsRail` return `null`. Nothing is hidden with CSS, so nothing leaks.
The setting persists in `localStorage["maxai:enabled"]` and every Max AI instance on a page
follows it, so turning Max AI off on one Sigma chart turns it off on all of them.

**Chart adapter** — the whole contract between Max AI and a chart:

```ts
interface ChartAdapter {
  timeToX(time: number): number | null;   // bar time → x px
  priceToY(price: number): number | null; // price → y px
  subscribe(onChange: () => void): () => void; // pan / zoom / resize
  plotWidth?(): number | null;            // to clip off the price axis
}
```

Price series in, overlay coordinates out. Two adapters ship: lightweight-charts (Sigma's
engine) and a linear one for charts with no coordinate API at all.

## 3. Standalone chart view (hero) — `/max-ai`

Benchmarked on `TradeViewV2`: same page tone, container, `1fr / 400px` grid, card, chart
options, timeframe buttons and Buy / Sell recipes.

```
┌ header 60px ─ ← · MAXX AI · [Perps|Memes|Stocks|NFTs] ······ Detection, not advice. · Detections [on] ┐
├──────────────────────────────────────────────────────┬──────────────────────────────┤
│ CHART CARD                                           │ SIGNALS                      │
│  symbol · price 34px · 24h · volume / OI / funding   │  detection rows: dot, name,  │
│  symbol chips for the market type                    │  "Detected 3d", confidence   │
│  chart (430–700px) + overlay                         │  selected row → why, zones,  │
│  1M 5M 15M 1H 4H 1D 1W · Indicators · disclaimer     │  Prefill ticket              │
├──────────────────────────────────────────────────────┼──────────────────────────────┤
│ MARKET PULSE  Trending · Dumping · Hot · Current meta│ YOUR BOT                     │
│                                                      │  connect → ticket → pre-trade│
│                                                      │  check → review → confirm →  │
│                                                      │  order status                │
└──────────────────────────────────────────────────────┴──────────────────────────────┘
```

Below `lg` the grid collapses to one column in the same order.

**Overlay.** Each detection is a polyline outline in its bias colour (green bullish, rose
bearish) plus a label chip "BULL FLAG · 79%". Sentiment has no shape; it is a tinted time
span. The selected detection is full strength and shows its zones; the others sit at 55 %.
Zones are dashed bands: entry in the bias colour, exit in neutral `#c9d1c9`, each captioned
"Possible entry zone" / "Possible exit zone". Labels avoid each other and stay inside the
plot. The standalone chart extends its price axis to keep the selected zones in view.

**Signals rail.** Sorted by confidence. A row opens the "Why this was detected" explainer:
three or four plain sentences, the two zone ranges, the disclaimer, and "Prefill ticket".

**Market pulse.** Four columns. Rows switch the chart to that market. Current meta is a share
bar per narrative.

**Bring-your-own-bot.** Not connected → an empty state with "Connect bot" (one exchange,
Hyperliquid, assumed). Connected → Buy / Sell, Limit / Market, limit price, size, stop loss,
target, size presets, the pre-trade check, then **Review order → Confirm order**. The order
appears in Order status only after Confirm. There is no path that places an order without
that press, and the panel says so: "Orders are sent only after you confirm. Nothing runs on
its own."

**Pre-trade check** (added 2026-11-18 from the founder's note on the seven-check
"gatekeeper"). Seven strict checks on the ticket the user wrote: with the trend · a clear
level · where I would be wrong · stop loss · at least 2:1 · no major news in 24h · not a
revenge trade. Any failure returns a red **NO TRADE** badge and the single biggest reason;
all seven passing returns a green **PASS**. It grades the user's own ticket — it never
proposes a side, price or size — and it does not block Confirm.

## 4. Widget / embed

`<MaxAiWidget bars adapter />` inside any `position: relative` chart box. It renders the
overlay (compact: 9 px labels, no zone captions) and a 28 px pill in a corner:
`MAXX AI · [switch] · 4 ⌄`. The chevron opens the mini rail (248 px, the same `SignalsRail`
in compact). Toggled off, only the pill remains.

On Sigma's expanded trading view the widget also hides the callout / thesis bubbles by
default while it is on (founder 2026-11-18). Sigma's own "Bubbles" control still turns them
back on, and switching Max AI off restores them as they were.

## 5. States

| State | Standalone | Widget |
|---|---|---|
| Loading | pulsing bars + "Loading chart…"; rail "Reading the chart…" + 3 skeleton rows | pill count shows "–" |
| Empty (no price history) | "No price history for this market yet." | no overlay |
| No signals | rail: "No signals on this chart yet." + "Max AI keeps watching. Try another timeframe or market." | pill count 0, same empty rail |
| Bot not connected | "No bot connected." + Connect bot | n/a |
| Error | "Couldn't load the chart. Try again." + Try again; rail "Couldn't load signals. Try again." | no overlay |
| Toggle off | overlay gone; rail card becomes one line "Max AI is off." + Turn on | overlay and rail gone; pill only |

Review links: `/max-ai?state=loading|empty|no-signals|error`, `?bot=connected`, `?max=off`.
Everything side by side: `/max-ai-preview`.

## 6. Tokens reused

Nothing new. `features/max-ai/tokens.ts` names each value and the Sigma file it came from —
see `00-sigma-sweep.md` §1 and §6. The only colours on screen are Sigma's page / card / tile /
border greys, green-400, the two reds, and the two existing indicator colours.

## 7. Copy deck

Single source: `features/max-ai/copy.ts`.

| Where | Copy |
|---|---|
| Compliance, everywhere a signal shows | Detection, not advice. |
| Compliance, long | Max AI flags chart patterns. Detections are not financial advice and can be wrong. |
| Toggle | Detections · On / Off |
| Detections | Cup and handle · Bull flag · Bear flag · Bullish sentiment · Bearish sentiment |
| Row meta | Detected 3d |
| Explainer | Why this was detected |
| Zones | Possible entry zone · Possible exit zone |
| Rail states | Reading the chart… · No signals on this chart yet. · Couldn't load signals. Try again. |
| Off | Max AI is off. Turn it on to see detections on this chart. |
| Bot | No bot connected. · Connect bot · Disconnect · Connected |
| Ticket | Buy · Sell · Limit · Market · Limit price · Size (USD) · Stop loss · Target |
| Order | Review order · Confirm order · Back · Cancel · Open / Filled / Cancelled |
| Order note | Orders are sent only after you confirm. Nothing runs on its own. |
| Pre-trade | Pre-trade check · PASS · NO TRADE · A risk check on your own ticket, not a trade call. |
| Mock | Mock data |

Rules: sentence case; "…" for loading; "Couldn't …" for failure; "possible" on every zone;
no imperatives about trading. "Buy" and "Sell" appear only as the user's own ticket side.

## 7a. Changes after the first pass (2026-11-18)

- **Confidence wheel** on the pre-trade card. The figure is *checks passed, weighted* (stop
  loss 20, at least 2:1 20, where I would be wrong 15, with the trend 15, no major news 10,
  not a revenge trade 10, a clear level 10). Hover, focus or tap opens the definition — "Share
  of the seven checks passed, weighted by how much each one protects the trade. Not a win
  probability." — and the weight each check earned. Reward-to-risk sits beside it and turns
  red under 2:1. The ring is green only on PASS.
- **Reasons** lead with the pattern and the measured move: "Bull flag: 9.2% run-up over 11
  candles from the pole."
- **The order ticket and pre-trade card moved to Sigma's Perps tab** (`04-perps-plan.md`).
  `/max-ai` is signals only; §3's "Bring-your-own-bot" panel and "Prefill ticket" no longer
  appear there. The mock bot connection is gone.
- **Automated orders** panel, opt-in and dry-run (`04-perps-plan.md` §4).

## 8. Assumptions

1. **Module location.** `src/features/max-ai/`, a new convention for this repo, chosen so the
   module can be lifted out whole for maxai.xyz and the extension.
2. **Name.** The UI wears "MAXX AI" (what Sigma's nav shows today); documents say "Max AI".
3. **Exchange.** One exchange to start is assumed to be Hyperliquid, Sigma's perps chain.
4. **Bot connection** is a mock button. No credentials, keys or webhooks are designed yet.
5. **Detector.** `detect.ts` is a deterministic template-matcher that always finds its
   shapes. It exists to drive the UI and stands in for the real model.
6. **Timeframes** are candle intervals (1M … 1W) from the launch modal, not TradeViewV2's
   ranges (1D … 1Y), because perps are read by interval.
7. **Toggle scope** is global per browser, not per chart.
8. **Toggle off keeps** the chart, Market pulse and the bot ticket; it removes the overlay and
   the rail only.
9. **`/max-ai` is outside `(app)`**, so it needs no sign-in in this pass.
10. **The nav shortcut is additive.** The MAXX AI row still opens the chat modal / dock view.

## 9. Open questions

1. **Replace or add?** The brief says the shortcut replaces the modal; the founder also said
   not to undo any MAXX AI mechanic. This pass adds a second, flagged row. Should the chat
   move into the chart view (a "Chat" tab on the right column) so one row can do both?
2. **"NO TRADE" wording.** It is the founder's label and reads as a risk verdict on the
   user's ticket, but it is the one phrase in the product that sounds like an instruction.
   Alternative: "Checks failed". Compliance should pick.
3. **Should NO TRADE block Confirm,** require a second acknowledgement, or only inform (as
   built)?
4. **Prefill ticket** copies a detection's entry zone, target and side into the ticket. Is a
   one-click path from detection to ticket acceptable, even with review and confirm after it?
5. **Bot protocol.** How does a Grok bot receive an order — webhook, API key, signed
   message? This decides the real connect flow and where secrets live.
6. **Confidence.** What does the real model emit, and should a floor hide weak detections?
7. **Where do news events and trade history come from** for checks 6 and 7?
8. **Perps data source** for Sigma (Hyperliquid feed?) — the standalone view has no live
   series yet.
9. **Embed on the other Sigma charts.** `TradingViewCandles` (launch modal, dock, live rooms)
   needs the same optional handle `Tv2Chart` got; see `03-merge-plan.md`.
10. **Mobile.** The layout stacks, but the chart view has not been designed for phones.
11. **Live spaces.** Should Max's live-space co-host be able to point at a detection on the
    room's chart? Nothing here touches live spaces.
