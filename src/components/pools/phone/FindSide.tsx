"use client";

// What a side of a swap can be, where that is a long list: every coin and every stock,
// with a box to find one by its name. The drawer is the app's tall one, and the box the
// one its other lists have.

import { useDeferredValue, useMemo, useState } from "react";
import { Find } from "@/components/profile/phone/Find";
import { LayerRoot } from "@/components/profile/phone/layerRoot";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { EmptyList } from "@/components/ui/EmptyList";
import { companyOf } from "@/lib/stocks/companies";
import { matchRank } from "@/lib/thesis/math";
import { PickRows, sideKey, sideTicker, type PickProps, type PickRow } from "./parts";

/** How well a row answers what is typed, the best first; under nothing for one that
 *  doesn't. A stock goes by its share's own ticker too, right behind its token's: "AAPL" is
 *  the list's APPLX, and "CRCL" is CRCL before it is CRCLX. */
function rankOf(asked: string, { side, under }: PickRow): number {
  const own = matchRank(asked, { ticker: sideTicker(side), name: under, key: sideKey(side) });
  const share = side.kind === "coin" && side.coin.stock ? companyOf(side.coin.stock.symbol)?.ticker : undefined;
  const byShare = share ? matchRank(asked, { ticker: share, name: "" }) : -1;
  if (byShare < 0) return own;
  return own < 0 ? byShare + 0.5 : Math.min(own, byShare + 0.5);
}

export function FindSide({ title, rows, onPick, onClose }: PickProps) {
  // The drawer stands in what it was opened from, which may be over the keypad.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [typed, setTyped] = useState("");
  const asked = useDeferredValue(typed).trim();
  const keyboard = useKeyboardRoom();
  const found = useMemo(() => {
    if (asked === "") return rows;
    return rows
      .map((row, i) => ({ row, i, rank: rankOf(asked, row) }))
      .filter((one) => one.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((one) => one.row);
  }, [rows, asked]);
  return (
    <div ref={setHost}>
      {host ? (
        <LayerRoot value={host}>
          <TallSheet
            label={title}
            room={keyboard}
            onClose={onClose}
            over={
              <>
                <h2 className={people.title}>{title}</h2>
                <Find value={typed} onChange={setTyped} of="coins and stocks" />
              </>
            }
          >
            {found.length > 0 ? <PickRows rows={found} wide onPick={onPick} onClose={onClose} /> : <EmptyList words="Nothing by that name" />}
          </TallSheet>
        </LayerRoot>
      ) : null}
    </div>
  );
}
