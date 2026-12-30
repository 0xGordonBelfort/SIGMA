"use client";

// Quick trades on a perps market: the token page's drawer (QuickTrades) with a line for
// Long and one for Short, and beside its title the leverage they are made at (screen 8 of
// the approved drawings). One tap on an amount opens the trade, and so does one on the
// page's Long or Short while the bolt is lit (quickTap.ts has the founder's words). An
// amount the balance cannot carry at that leverage is dimmed.

import { QuickDrawer, QuickLine } from "@/components/token/phone/QuickTrades";
import { stoppedBy, useQuickTap, type QuickTap } from "@/components/token/phone/quickTap";
import s from "@/components/token/phone/phoneTrade.module.css";
import { toast } from "@/lib/ui/toast";
import { marginOf, type PerpSide } from "./perpMath";
import { PERP_MIN_USD, TOO_MUCH, TOO_SMALL, type PerpDone, type PhonePerp } from "./usePhonePerp";

const LINES: readonly { side: PerpSide; name: string }[] = [
  { side: "long", name: "Long" },
  { side: "short", name: "Short" },
];

export interface PerpPick {
  side: PerpSide;
  usd: number;
}

/** A trade against what is open takes some of it off: it needs no cash. */
const over = ({ position, availableUsd, leverage }: PhonePerp, { side, usd }: PerpPick) =>
  (!position || position.side === side) && availableUsd != null && marginOf(usd, leverage) > availableUsd;

/** A long or a short of so many dollars, for the page's bar and its drawer alike. */
export function useQuickPerp(perp: PhonePerp, onDone: (done: PerpDone) => void): QuickTap<PerpPick> {
  return useQuickTap(async (pick) => {
    if (stoppedBy(perp.gate)) return;
    const not = pick.usd < PERP_MIN_USD ? TOO_SMALL : over(perp, pick) ? TOO_MUCH : null;
    if (not) {
      toast(not);
      return;
    }
    const out = await perp.open(pick.side, pick.usd);
    if (out.status === "done") onDone(out.perp);
    else toast(out.message);
  });
}

export function PerpQuick({ perp, trading, onClose }: { perp: PhonePerp; trading: QuickTap<PerpPick>; onClose: () => void }) {
  return (
    <QuickDrawer cash={perp.availableUsd} chip={<span className={s.quickLev}>x{perp.leverage}</span>} closeWords="Done" onClose={onClose}>
      {LINES.map(({ side, name }) => (
        <QuickLine
          key={side}
          name={name}
          way={side}
          busy={trading.busy?.side === side ? trading.busy.usd : null}
          locked={trading.busy !== null}
          over={(usd) => over(perp, { side, usd })}
          onTap={(usd) => trading.tap({ side, usd })}
        />
      ))}
    </QuickDrawer>
  );
}
