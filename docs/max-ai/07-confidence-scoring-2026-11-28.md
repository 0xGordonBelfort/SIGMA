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
- **The feeds:** the Confidence timeframe and its higher timeframe each read up to 240 closed candles (`TF_BARS`, `HTF_BARS`). When the chart is on one of them, the chart's candles stand in, and the chart's window is never shorter than either (`CHART_BARS` in `PerpsTab.tsx`), so moving the chart never changes the score.
  - A failed read retries twice, 3 s apart, while still "loading". It then reports an error (the chart's Retry) and keeps retrying, after 15 s, 30 s and then every 60 s. A feed only the score reads has no button anyone can see, so it must recover on its own.
  - The score's own feeds and the prediction board run only for a viewer with Max AI.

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
- **RSI divergence is an event, not a weight.** Present and on the trade's side, it adds a flat **+6** (`DIVERGENCE_BONUS`), less whatever the 100 cap absorbs. The wheel's panel and the magnifier's read print the points it actually added. Absent, or against the trade, it adds nothing: it is never a deduction. The wheel's panel shows the event either way.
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
- **The path:** the hunt target is the largest pool on the crowded side past the nearest higher-timeframe support (for longs) or resistance (for shorts); with no pool past it, the largest pool. That is where the cascade logic puts the crowded side's stops. The words name the pool ("Hunt target: the largest long pool past the 4H support at 98.10, $30.0M near 97.00"), qualified as past the level because a bigger pool can sit short of it, and never forecast the sweep.
- **Entry is not the bounce; entry is the hunt into it.** An entry at or beyond the hunt target takes the reversal's side, which runs against the crowded side.
  - A long at the long pool is on the side the cascade logic reads for the reversal.
  - A short at the long pool enters at the end of the hunt, against that side. It is scored against the short and worded so.
  - An entry short of the hunt target is "early" and takes the hunt's side.
- **Every Sigma liquidation estimate is sized on the real market's open interest** (mainnet, read-only): the score's map, the Liquidation levels card and the chart's bands, so every dollar figure on screen is on one basis.
  - Without that, a coin traded on the test network has test-network open interest (about $3.5M on BTC, against about $2B on the real market). The founder's dollar thresholds would never trip, and the card sat beside a header strip that already shows the real market's open interest.
  - Prices and candles stay the market's own, so every level sits on the chart's axis.
  - Until that read has answered, the estimate waits ("loading") rather than showing test-network scale. The wait is bounded: if the first read has not answered in 7 s (before the wheel's 8 s loader cap), it counts as failed and the estimate falls back to the market's own open interest. That request still runs (up to 25 s), and if it lands, the estimate moves to the real market's scale then.
  - The Liquidation levels card marks the estimate stale when any of its inputs stands on a kept read: the candles; the mark, which is the test network's market context for a market traded there (a market only mainnet lists takes its mark from mainnet's read); or, once it has answered, the real market's open-interest read.

### Fear and Greed (V-shaped, never alone) — `confidence/fearGreed.ts`
- **The V:** at 50 it contributes nothing.
  - From 50 down to 25 the bullish pull grows gently (to 0.30). Below 25 it ramps steeply, to 1 at 0.
  - From 50 up to 60 the bearish pull grows gently (to 0.12). Above 60 it ramps steeply, to 1 at 100.
- **Read through the trend and the nearest significant higher-timeframe support and resistance** (`confidence/levels.ts`). "At" a level means within half a higher-timeframe ATR, and never less than 0.25% of price.
  - **A level's role is the side price came to it from:** the newest higher-timeframe close outside its band (`approachRole`). Price that came down to a level meets support; price that came up to it meets resistance.
  - Closes inside the band (wicks, sweeps) never move it. So a dip a hair under a support is price at that support (the sweep), never "at resistance".
  - A level price closed through has swapped roles when price comes back to it. A breakout retest meets the old resistance as support, and a breakdown retest meets the old support as resistance.
  - Only a level price has never closed outside of takes its role from its own swings: mostly lows means support, mostly highs resistance, and an even split goes by the newest swing.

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
3. **Fibonacci entry zone,** ±0.6 in the trend's direction. It is measured on the active trend's last impulse (last swing low to the highest high since, or the mirror). Every qualifier is measured on the impulse itself, never on the pullback. Pullbacks trade light and often range wider, so judging them by the last few candles would push a strong trend's 0.382 deeper exactly when price reached it. The qualifiers:
   - **volume:** the impulse's own volume against the candles before it (`impulseRegime`, `FIB_RULES`);
   - **fast, the minimum height and the zone's padding:** in the ATR as the impulse ended;
   - **strong:** the strongest the trend has read in the impulse's direction at any close since the impulse ended.

   So a pullback can never push the zone deeper while price retraces into it. The one change it can make is shallower, and once: a high-volume 0.5 – 0.786 zone (no strong trend yet) lifts to 0.5, or to 0.382 when the leg was fast, at the first close where the trend reads strong. That is usually when the impulse's top is confirmed as a swing a few candles into the pullback. The zones:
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
  - The traded coin's own candles are read only for a coin Hyperliquid lists: in the main and xyz venues' prices, or, for another builder venue (flx:, km:, …), in that venue's own price list. That list is read only for a venue Hyperliquid names (`perpDexs`), so a made-up prefix costs no read beyond one cached list. When a listing cannot be confirmed, the board uses the static table and says so.
  - An asset matches the traded coin by name and group, in the measured correlation and in the static table: main-venue SPX (the SPX6900 coin, crypto) is never the S&P 500 (an index, also "SPX"); without measured data their static correlation is the crypto–tech 0.3.
- **Ranking:** by weight, which is |correlation| × horizon fit × liquidity: resolution proximity and correlation strength together. One strike per asset counts (the heaviest rung), so one asset's dated ladders can't fill the board.
- **Direction:**
  - an up/down market reads its own odds (2p − 1), current window only;
  - a strike ladder reads its rung nearest spot **net of time**. Its odds of finishing above the strike are compared with the odds a flat (driftless lognormal) market would give at Hyperliquid's spot, using the asset's realised daily volatility and the time left. Fifteen points of excess is a full reading (`STRIKE_FULL_EXCESS`). A strike's odds drift toward 0 or 1 as expiry nears even on a flat price, so their day change is shown but never read as a direction. (The founder's pass doesn't specify how a strike is read; this is the baseline's choice.)
    - The volatility is read on the series the strike's spot comes from: the asset's own reference coin (BTC for a BTC strike, whichever venue's bitcoin is traded; xyz:SP500 for the S&P).
    - With no spot or no volatility there is no reading.
    - In the last stretch before expiry there is none either: when the move left (daily volatility × √days) is under 1% of price (`STRIKE_MIN_SIGMA`), roughly the last six hours at 2% a day. There, the few seconds between the spot read and the odds read would decide the reading, not the market.
  - range and touch markets are not read in this baseline.
- **Reading it on the page** (`usePredictionBoard.ts`):
  - the rules are pure and self-checked (`confidence/board.ts`: `boardStep`, `boardView`, `nextBoardChange`);
  - a market is shown and read only while the server would still list it: open, and no nearer than the timeframe's horizon floor (a 1H board drops a window 15 minutes before it closes). This is judged on the **server's clock**, so a browser clock set wrong neither hides live markets nor keeps dead ones. A timer trims the board at the moment a market leaves;
    - each board carries the server's clock twice: when the request came in (`receivedAt`) and when the board was sent (`servedAt`). With the browser's own two stamps, the offset is read the way NTP reads it (`estimateSkew`). That is true to within half the network's round trip, whatever time the server spent reading. A clock inside that band (plus 1 s) counts as correct (offset 0), and an offset already held is kept while a new answer still allows it, so it never flips from answer to answer;
    - the strip's countdowns run on the same clock, so a row that is shown never says "closed";
  - polled once a minute, and again 1.5 s after a market leaves the board. A market that left while the answer was on its way brings the next ask forward once. A failed or hung refresh (20 s) is tried again after 5 s, then 15 s;
  - when every market of a good board has left, that is a re-read in progress: "loading" on the strip until the next board lands (usually a second or two), never "no market resolves". For at most 10 s of it, the score keeps reading the board as it stood just before its last market left (`BOARD_REREAD_HOLD_MS`), so the wheel's figure doesn't dip and jump back at every boundary;
  - the wheel waits for the board only on its **first** read for a coin and timeframe (`firstRead`): until a usable board is in (one with a market still open, or a genuinely empty horizon), through any "still being read" answers. A later re-read never brings its loader back. Each switch to a coin and timeframe starts fresh, so a board held from an earlier visit is never shown as current;
  - a board the server was still reading (`pending`) is asked for again within seconds, up to three times. It counts as loading only while nothing has been shown or failed for that coin and timeframe, so it never turns an error back into "loading". Still pending after the tries, it says "still being read", never "not connected";
  - through failed refreshes, the strip keeps the last good board, marked stale, for 15 minutes. The score reads it for only 5 minutes;
  - an empty board counts as "odds could not be read" (`unread`) when a venue or its odds didn't answer, when a listing (or a later page of one) didn't answer, or when spot didn't (no strike can be read without it). A healthy listing that stopped at its page cap counts only when the board's horizon reaches past the last event it read. A note about candles alone never makes it so.

### Volume — `confidence/volume.ts`
- **A volume extreme** (the last closed candle at 2.5× its 50-candle average) is a **trend-shift warning**, scored ±0.7 against the leg that led into it.
- **Price rising while volume diminishes** (the last 6 candles' volume at 0.75× the 6 before) is a **trap warning**: −0.6 on a bounce, −0.4 otherwise.
- **Price falling while volume shrinks** is a **breakdown-trap warning:** +0.6 / +0.4.
- **Price and volume rising together** confirm the move: ±0.4.
- **The current regime** (the last 5 candles against the average) is described in the volume sentence only. The Fibonacci zone is picked by the impulse's own volume (§4, Chart patterns).

## 5. What the chart shows

After the score has run, the main chart draws the overlays:
- the higher-timeframe support and resistance the score reads, as solid lines across the chart in the market's colours, each named for its timeframe ("4H support");
- LSOB zones as rectangles, with the stop dashed;
- head and shoulders and cup and handle as connected lines;
- double tops and bottoms as horizontal markers (the peaks and the neckline);
- the Fibonacci levels as horizontal lines, with the entry zone emphasised.

**The chart header** (founder, 2026-11-29). The Max AI controls sit at the header's far right, out of the way of the chart's own chips on the left (tools, Liquidations, the P&L):
- an **overlays dropdown**, the same trigger, panel and rows as the chart-tools menu. It lists the overlay types in order: **Levels** (support and resistance), Fibonacci, Sweep blocks, Patterns. Each switches its drawings on or off, independently of the score.
  - Every type is on by default. Only what a reader switched off is remembered (per browser), so a type added later starts on.
  - The list is `confidence/overlayTypes.ts`: a new overlay type is a new drawing kind plus one entry there, and the header never changes. `KIND_TYPE` must name every drawing kind (TypeScript holds it to that).
- the **magnifier** (a magnifying glass, the pin chip's 28px square), last in the header.

On a chart of the score's own interval, every shape is anchored on the chart's own candles exactly, gaps or not (a quiet market skips intervals with no trade). On another interval, every anchor is placed by time at its score candle's centre, so shapes don't zigzag between bar centres and edges.

The green **magnifier** opens, on hover, a concise verbal breakdown of what the model thinks is happening (`confidence/read.ts`). Every sentence in it is one of the read's own facts, so the words can't disagree with the number. There is no model call: production has no Anthropic key, and a rule-based read is reproducible.

"Pass the active timeframe into the scoring prompt" is met by the timeframe being an input of the score and of the read. The headline and the trend line name it ("Confidence 73% for a long on the 1-hour chart.", "1-hour uptrend: …"). Every other sentence is a fact read on that timeframe; the Fear and Greed line names the higher timeframe its levels come from.

The words keep the market and the ticket apart:
- with a ticket entry, the market's price is called "the last close", because on a market order the entry is the live price and the last closed candle can be a day old on 1D;
- the sweep block described is the one the score counted at that price.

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
