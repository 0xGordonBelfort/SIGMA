# Max AI Confidence score: the baseline (2026-11-28)

This is the founder's master pass on Max AI scoring, and it supersedes every earlier version. "Confluence" is now **Confidence** everywhere. Mitchell and Shock refine it in follow-up passes, so every rule below points at the one constant or function that holds it. The numbers are baselines, not measured edges.

## 1. The timeframe is the master switch

A compact cycler sits to the right of the Confidence wheel on the order ticket. It shows **one timeframe at a time** between a left and a right arrow, stepping through **5M 1H 1D 1W 1M** and wrapping at the ends (founder, 2026-11-28; 15M and 4H were dropped the same day). The value is in a fixed-width box, so stepping moves nothing. Picking one does five things:

1. Every signal reads that timeframe's **closed** candles. The forming candle is never read, so the score can't flicker tick by tick.
2. The signals are reweighted for that timeframe (§2).
3. Support and resistance come from a **higher timeframe**: 5M→1H, 1H→4H, 1D→1W, 1W→1M. 1M reads its own candles. The four-hour stays a candle interval for this, though it is no longer a choice.
4. The liquidation threshold and reach change (§4).
5. The prediction-market horizon changes (§6).

Stepping the cycler also moves the main chart to that timeframe, so the chart and its overlays show what was scored. The chart's own row under the chart changes only the chart.

- **The month:** it isn't on the chart's row, because the one-minute "1m" is drawn upper-case there and would read the same. When 1M moves the chart to monthly candles, no button on the row is lit.

Code: `src/features/max-ai/confidence/timeframes.ts` (`CONFIDENCE_TFS`, `HIGHER_TF`, `TF_WEIGHTS`, `TF_LIQUIDITY`, `TF_HORIZON`). The state and the chart move live in `src/features/perps/PerpsTab.tsx` (`confidenceTf`, `pickConfidenceTf`). The cycler lives in `MaxAiAdvanced.tsx` (`TimeframeCycler`, mounted in `MaxAiTopRow`).

## 2. The weights

**Trend + the 21 and 50 EMAs carry 50 of 100 on every timeframe.** That 50 is non-negotiable. Only its inner split between swing structure and the EMAs moves.

The other 50 splits across five signals, with per-timeframe baselines:

| TF | Structure | EMAs | Liquidation | Fear & Greed | Patterns | Predictions | Volume |
|---|---|---|---|---|---|---|---|
| 5M | 25 | 25 | 18 | 5 | 7 | 5 | 15 |
| 1H | 25 | 25 | 13 | 8 | 11 | 8 | 10 |
| 1D | 30 | 20 | 9 | 10 | 12 | 13 | 6 |
| 1W | 32 | 18 | 8 | 10 | 11 | 15 | 6 |
| 1M | 35 | 15 | 6 | 11 | 10 | 17 | 6 |

The founder's leanings, and how each row honours them:
- **5M** leans on momentum and liquidation clusters: volume and liquidation are the heaviest flexible signals.
- **Daily and weekly** lean on trend and prediction markets: structure takes the larger share of the trend half, and prediction markets are the heaviest flexible signal.
- The 4H row (leaning on the EMAs and chart patterns) went with the 4H choice.

## 3. The score

Every signal is a strength from −1 (bearish) to +1 (bullish), or **no data**. No data is never 0.

```
trend half    = 50 × side × trend strength                        (−50 … +50)
flexible half = 50 × Σ(weight × side × strength) / Σ weight      (signals with data only)
score         = round(50 + (trend half + flexible half) / 2) + divergence bonus, held to 0 … 100
```

- **Every signal fully with the side** gives 100. Every signal fully against gives 0. An all-neutral read gives 50.
- **No trend data** (too few candles) gives no score. The trend is half the score and is never left out.
- **A flexible signal with no data** (prediction markets on an obscure coin, for example) gives its weight to the flexible signals that have data, inside their own half. The trend stays at exactly half.
- **RSI divergence is an event, not a weight.** Present and on the trade's side, it adds a flat **+6** (`DIVERGENCE_BONUS`). Absent, or against the trade, it adds nothing: it is never a deduction. The wheel's panel shows the event either way.
- **MACD and raw RSI are gone.** MACD is gone from the score, from the main chart's tools menu and from the Signals card's chart. The RSI pane stays on both charts, so a divergence can be seen.
- **The ticket's size, stop loss and take profit are not inputs.** They belong to the seven risk checks. The risk checks' own figure was renamed **"passed weight"**, so the two numbers can never be confused.

Code: `confidenceFor` and `readMarket` in `src/features/max-ai/core/marketRead.ts`.

### Two reads

- **The market's own read** (the BULLISH / BEARISH badge and Signal metrics) is taken at the last close, with nothing from the ticket in it.
- **The wheel's read** is taken at the ticket's **entry and side**. Three comparisons are made at the entry: whether it sits in a sweep block, in the Fibonacci zone, or at or beyond the liquidity hunt.
- **What describes the market stays at the market's price in both reads.** The higher-timeframe levels, and so the hunt target and Fear and Greed's location, never move with the ticket: a limit long placed into the pool under support must not turn that support into "resistance".

## 4. The signals

### Trend + 21 / 50 EMA (50) — `confidence/trend.ts`
- **Structure** comes from the last two confirmed swing highs and lows (zigzag, 2 ATR).
  - Higher highs and higher lows: +0.8, or +1 when price is above the last high.
  - Lower highs and lower lows: the mirror.
  - A range: 0.
  - **Trend is your friend until it ends:** a close through the trend's last swing is "turning", ±0.4 against the old trend.
- **EMAs:** 21 above 50 with price above both is +1. Price back between them (a pullback) is +0.5. Price under both while they are still stacked up is 0. The mirror for a downtrend. Under 50 candles, the 21 is read alone at half strength.

### Liquidation levels (cascade) — `confidence/liquidation.ts`
- **The crowded side gets hunted.** Within the timeframe's reach of price, long liquidations (below price) are weighed against short liquidations (above).
  - At 1.5× or more one side is crowded, and the read leans toward that side's pool. Longs crowded leans **short**.
  - It is at full strength by 3×.
- **Thresholds:** the crowded pool must be at least $2M (5M), $7M (1H), **$20M (1D)**, **$100M (1W)** or $250M (1M). Below that it is "not meaningful", which reads 0.
- **Reach:** 1.5% (5M), 4% (1H), then the whole ±10% map.
- **The path:** the hunt target is the largest pool on the crowded side, past the nearest higher-timeframe support (for longs) or resistance (for shorts). The model expects price to sweep it before reversing.
- **Entry is not the bounce; entry is the hunt into it.** An entry at or beyond the hunt target takes the reversal's side. An entry short of it is "early" and takes the hunt's side.
- **Every Sigma liquidation estimate is sized on the real market's open interest** (mainnet, read-only): the score's map, the Liquidation levels card and the chart's bands, so every dollar figure on screen is on one basis.
  - Without that, a coin traded on the test network has test-network open interest (about $3.5M on BTC, against about $2B on the real market). The founder's dollar thresholds would never trip, and the card sat beside a header strip that already shows the real market's open interest.
  - Prices and candles stay the market's own, so every level sits on the chart's axis.

### Fear and Greed (V-shaped, never alone) — `confidence/fearGreed.ts`
- **The V:** at 50 it contributes nothing.
  - From 50 down to 25 the bullish pull grows gently (to 0.30). Below 25 it ramps steeply, to 1 at 0.
  - From 50 up to 60 the bearish pull grows gently (to 0.12). Above 60 it ramps steeply, to 1 at 100.
- **Read through the trend and the nearest significant higher-timeframe support and resistance** (`confidence/levels.ts`). "At" a level means within half a higher-timeframe ATR, and never less than 0.25% of price.
  - A level keeps its role inside its band: a group of swing lows is support, a group of swing highs is resistance. A dip a hair under a support is price at that support (the sweep), never "at resistance".

| Reading | At support | At resistance | Between them |
|---|---|---|---|
| Fear | bullish (a bounce candidate, in a downtrend too) | bearish in a downtrend (the fear is justified), else 0 | half bullish in an uptrend, else 0 |
| Greed | bullish in an uptrend (the trend continuing), else 0 | bearish (a pullback candidate, in an uptrend too) | half bearish in a downtrend, else 0 |

### Chart patterns — `core/patterns.ts`, `confidence/lsob.ts`, `confidence/fib.ts`
The pattern signal is the sum of three parts, held to ±1:
1. **The strongest confirmed pattern:** head and shoulders, double top or bottom, or cup and handle. It counts as ± its rule fit. A forming pattern is named and counts nothing.
2. **LSOB (liquidity sweep order block),** ±0.8:
   - A wick takes a swing high or low's liquidity and the candle closes back without the body going through.
   - That candle, body plus wick, is the zone. Among candles sweeping the same level, the longest wick is the signal candle.
   - Price leaving the zone and then **returning into it is the entry trigger**. The stop sits just beyond the wick's extreme.
   - A close through the wick side cancels the zone.
3. **Fibonacci entry zone,** ±0.6 in the trend's direction. It is measured on the active trend's last impulse (last swing low to the highest high since, or the mirror). The qualifiers are measured on the impulse itself: its volume against the candles before it, and how strong and fast the trend was. Pullbacks trade light, so judging them by the last few candles would push a strong trend's 0.382 deeper exactly when price reached it. The zone stays fixed while price retraces into it:
   - a strong, fast, high-volume trend: **0.382**;
   - a strong trend on heavy volume: **0.5**;
   - medium volume: **0.5 – 0.618 – 0.786**;
   - low volume: **0.882 – 0.941**.

### Prediction markets — `macro/predictionBoard.ts`
- **What it scans:** every open crypto and tech/equity market on Polymarket and Kalshi.
- **Strict horizon, both ways:** a market counts only if it resolves inside the timeframe's band. It counts in full up to the ideal, then less and less to the cutoff:

  | TF | Not before | Full weight to | Cutoff |
  |---|---|---|---|
  | 5M | now | 15 min | 1 h |
  | 1H | 15 min | 4 h | 24 h |
  | 1D | 4 h | 3 days | 14 days |
  | 1W | 1 day | 14 days | 60 days |
  | 1M | 7 days | 45 days | 180 days |

  A 5-minute trade reads the live 5- and 15-minute windows. A daily trade reads tomorrow's daily markets and the week's ladders, never a 5-minute window. Code: `TF_HORIZON` in `timeframes.ts`, `horizonFit` in `macro/predictionBoard.ts`.
- **Correlation:** each market's asset is correlated into the traded coin, using realised correlation of daily returns from Hyperliquid's real-market candles, with a static fallback table. So a BTC trade also reads ETH, SOL and the altcoin complex.
- **Ranking:** by resolution proximity and correlation strength.
- **Direction:**
  - an up/down market reads its own odds (2p − 1), current window only;
  - a strike ladder reads the move of the odds at the strike nearest price;
  - range and touch markets are not read in this baseline.

### Volume — `confidence/volume.ts`
- **A volume extreme** (the last closed candle at 2.5× its 50-candle average) is a **trend-shift warning**, scored ±0.7 against the leg that led into it.
- **Price rising while volume diminishes** (the last 6 candles' volume at 0.75× the 6 before) is a **trap warning**: −0.6 on a bounce, −0.4 otherwise.
- **Price falling while volume shrinks** is a **breakdown-trap warning:** +0.6 / +0.4.
- **Price and volume rising together** confirm the move: ±0.4.
- **The regime** (the last 5 candles against the average) picks the Fibonacci zone.

## 5. What the chart shows

After the score has run, the main chart draws the overlays:
- LSOB zones as rectangles, with the stop dashed;
- head and shoulders and cup and handle as connected lines;
- double tops and bottoms as horizontal markers (the peaks and the neckline);
- the Fibonacci levels as horizontal lines, with the entry zone emphasised.

An **Overlays** checkbox at the top of the chart shows or hides them, independently of the score. It is remembered per browser.

A small green **microscope** at the top of the chart opens, on hover, a concise verbal breakdown of what the model thinks is happening (`confidence/read.ts`). Every sentence in it is one of the read's own facts, so the words can't disagree with the number. There is no model call: production has no Anthropic key, and a rule-based read is reproducible.

"Pass the active timeframe into the scoring prompt" is met by the timeframe being an input of the score and of the read. Every sentence names it.

## 6. Open decisions for the founder

1. **Kalshi terms.** Kalshi's developer agreement says that calling the API is binding acceptance, and it bars sharing API data with third parties without written authorization.
   - The Kalshi reader is built, but it runs only with the server env `MAX_AI_KALSHI=on`. It is off by default, and nothing calls Kalshi until that is set.
   - Polymarket's terms (§4.2) carry a similar restriction for fintech companies. The product already reads Polymarket, so that is the existing founder/legal call.
2. **Divergence against the trade.** The spec defines the bonus (aligned) and absence (zero). This baseline also gives zero to a divergence against the trade, and names it in the wheel's panel as "no bonus". A deduction would be a one-line change in `divergence.ts` `divergenceBonus`.
3. **Pre-IPO and ETFs:** unchanged from PR 105.

## 7. Verify

```
npx tsx src/features/max-ai/confidence/confidence.check.ts
npx tsx src/features/max-ai/macro/fearGreed.check.ts
npx tsx src/features/max-ai/macro/polymarket.check.ts
NODE_OPTIONS=--conditions=react-server npx tsx src/features/max-ai/macro/predictionBoard.check.ts
npx tsc --noEmit -p tsconfig.json
```
