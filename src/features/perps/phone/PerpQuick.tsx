"use client";

// Quick trades on a perps market: the token page's drawer (QuickTrades) with a
// line for Long and one for Short, and beside its title the leverage they are
// made at (screen 8 of the approved drawings). An amount takes two taps, as
// every bolt in the app does; one the balance cannot carry at that leverage is
// dimmed.

import { useCallback, useEffect, useState } from "react";
import { ARM_MS, QuickDrawer, QuickLine } from "@/components/token/phone/QuickTrades";
import s from "@/components/token/phone/phoneTrade.module.css";
import { toast } from "@/lib/ui/toast";
import { marginOf, type PerpSide } from "./perpMath";
import type { PerpDone, PhonePerp } from "./usePhonePerp";

const LINES: readonly { side: PerpSide; name: string }[] = [
  { side: "long", name: "Long" },
  { side: "short", name: "Short" },
];

export function PerpQuick({ perp, onClose, onDone }: { perp: PhonePerp; onClose: () => void; onDone: (done: PerpDone) => void }) {
  const [armed, setArmed] = useState<{ side: PerpSide; usd: number } | null>(null);
  const [busy, setBusy] = useState<{ side: PerpSide; usd: number } | null>(null);

  useEffect(() => {
    if (!armed) return;
    const lapse = window.setTimeout(() => setArmed(null), ARM_MS);
    return () => window.clearTimeout(lapse);
  }, [armed]);

  const tap = useCallback(
    async (side: PerpSide, usd: number) => {
      if (busy) return;
      const second = armed?.side === side && armed.usd === usd;
      const { gate } = perp;
      if (gate && !gate.act) {
        toast(gate.notice ?? gate.label);
        return;
      }
      if (gate?.act && (second || !gate.asks)) {
        setArmed(null);
        gate.act();
        return;
      }
      if (!second) {
        setArmed({ side, usd });
        if (gate) toast(`Tap again to ${gate.label.toLowerCase()}`);
        return;
      }
      setArmed(null);
      setBusy({ side, usd });
      const out = await perp.open(side, usd);
      setBusy(null);
      // Said even where this drawer was closed meanwhile: the trade went on.
      if (out.status === "done") onDone(out.perp);
      else toast(out.message);
    },
    [busy, armed, perp, onDone]
  );

  const held = perp.position;
  return (
    <QuickDrawer cash={perp.availableUsd} chip={<span className={s.quickLev}>x{perp.leverage}</span>} closeWords="Done" onClose={onClose}>
      {LINES.map(({ side, name }) => (
        <QuickLine
          key={side}
          name={name}
          way={side}
          armed={armed?.side === side ? armed.usd : null}
          busy={busy?.side === side ? busy.usd : null}
          locked={busy !== null}
          // A trade against what is open takes some of it off: it needs no cash.
          over={(usd) => (!held || held.side === side) && perp.availableUsd != null && marginOf(usd, perp.leverage) > perp.availableUsd}
          onTap={(usd) => void tap(side, usd)}
        />
      ))}
    </QuickDrawer>
  );
}
