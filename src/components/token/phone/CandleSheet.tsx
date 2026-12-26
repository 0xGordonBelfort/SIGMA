"use client";

// THE CANDLE BUTTON at the head of a chart's range row, and its drawer.
//
// Founder, 2026-12-26, with FOMO's button and drawer for reference: "there is a
// new tool/ button that I want to add in place of the TP/SL button ... that
// button opens a drawer of filters and then when saved it correlates to how the
// chart looks". The words, the groups and their order are the reference's; the
// card is the app's own drawer and the blue is Sigma's cyan. A tap picks, the
// chart behind redraws, and "Close" puts the drawer away.
//
// Which sizes a window can be drawn in, and what a pick does to the window on
// screen, is marketTokens/candleSizes.

import { CANDLE_GROUPS, candleLabel, isSeconds, type CandleSize } from "@/lib/marketTokens/candleSizes";
import { cn } from "@/lib/utils";
import { ChartSheet } from "./ChartSheets";
import s from "./phoneToken.module.css";
import t from "./phoneTrade.module.css";

/** The reference's four small bars. */
function SmallCandles() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="0" y="2" width="2" height="6.7" rx="1" fill="#4ade80" />
      <rect x="3.33" y="4.7" width="2" height="7.3" rx="1" fill="#fb7185" />
      <rect x="6.67" y="0" width="2" height="9.3" rx="1" fill="#4ade80" />
      <rect x="10" y="5.3" width="2" height="4.7" rx="1" fill="#fb7185" />
    </svg>
  );
}

/** "30s", with the small arrows that say there are others. The hairline after
 *  it is the row's own, as the one before the chart tools is. */
export function CandleButton({ size, onOpen }: { size: CandleSize; onOpen: () => void }) {
  return (
    <>
      <button type="button" className={cn(s.candle, candleLabel(size).length > 2 && s.candleLong)} aria-label={`Candle interval, ${candleLabel(size)}`} aria-haspopup="dialog" onClick={onOpen}>
        <SmallCandles />
        <span className={s.candleSize}>{candleLabel(size)}</span>
        <svg width="6" height="10" viewBox="0 0 6 10" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M.9 3.1 3 1l2.1 2.1M.9 6.9 3 9l2.1-2.1" />
        </svg>
      </button>
      <span className={s.divider} aria-hidden="true" />
    </>
  );
}

export function CandleSheet({
  size,
  can,
  seconds = true,
  onPick,
  onClose,
}: {
  /** The size the chart is drawn in. */
  size: CandleSize;
  /** Whether this token can be drawn in a size: a two-day-old one has no week. */
  can: (size: CandleSize) => boolean;
  /** Leave the seconds out: the perps venue has none. */
  seconds?: boolean;
  onPick: (size: CandleSize) => void;
  onClose: () => void;
}) {
  return (
    <ChartSheet title="Candle intervals" under="Choose the time period represented by each candle on the chart." wide onClose={onClose}>
      <div className={s.intervals}>
        {CANDLE_GROUPS.filter((group) => seconds || !isSeconds(group.sizes[0])).map((group) => (
          <section key={group.name} role="group" aria-label={group.name}>
            <h3 className={s.intervalName}>{group.name}</h3>
            <div className={s.intervalRow}>
              {group.sizes.map((one) => (
                <button
                  key={one}
                  type="button"
                  className={cn(s.interval, one === size && s.intervalOn)}
                  aria-pressed={one === size}
                  disabled={!can(one)}
                  onClick={() => onPick(one)}
                >
                  {candleLabel(one)}
                </button>
              ))}
            </div>
          </section>
        ))}
        <button type="button" className={t.quickClose} onClick={onClose}>
          Close
        </button>
      </div>
    </ChartSheet>
  );
}
