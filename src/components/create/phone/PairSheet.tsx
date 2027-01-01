"use client";

// What a token is paired with: the coin or stock it is bought with and sold for.
//
// Founder, 2027-01-01: "When someone launches their token they can choose what to pair it
// with." The list, its tabs ("stocks, cryptos, or other supported pairs", 2026-10-17) and
// the answer to what can be picked are the desktop's (launchpad/pairTabs,
// pairAvailability). What can't be picked is greyed out and says nothing.

import { useDeferredValue, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { NativeArt } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { Find } from "@/components/profile/phone/Find";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { EmptyList } from "@/components/ui/EmptyList";
import { pairArtUrl } from "@/lib/launchpad/pairArt";
import { availabilityForPair } from "@/lib/launchpad/pairAvailability";
import { PAIR_TABS, pairPlacementOf, pairRowsFor, type PairRow, type PairTabId } from "@/lib/launchpad/pairTabs";
import { companyOf } from "@/lib/stocks/companies";
import { matchRank } from "@/lib/thesis/math";
import { cn } from "@/lib/utils";
import s from "./create.module.css";

export type PairHome = "solana" | "robinhood";

const TITLE = "Paired with";
/** A list this short needs no search, no tabs and no tall drawer. */
const SHORT = 6;
const ART = 42;

/** The row a launch is on: the chain's own coin until another is picked. */
export function pairOf(home: PairHome, key: string): PairRow {
  const rows = pairRowsFor(home);
  return rows.find((row) => row.key === key) ?? rows.find((row) => row.address === null)!;
}

/** "SOL", "APPLX · Apple". */
export const pairWords = (row: PairRow): string => (row.address === null ? row.symbol : `${row.symbol} · ${row.name}`);

/** `bare`: with no chain's graphic on its corner. */
export function PairArt({ row, home, size, bare = false }: { row: PairRow; home: PairHome; size: number; bare?: boolean }) {
  if (row.address === null) return <NativeArt home={home} size={size} />;
  return (
    <ThesisAssetArt
      name={row.name}
      ticker={row.symbol}
      imageUrl={pairArtUrl(row)}
      chain={home}
      assetClass={row.class === "equity" ? "STOCK" : "MEME"}
      size={size}
      plate={bare ? 0 : Math.round(size * 0.44)}
      radius={Math.round(size * 0.22)}
    />
  );
}

/** How well a row answers what is typed, the best first; under nothing for one that
 *  doesn't. A stock is found by its share's own ticker too. */
function rankOf(asked: string, row: PairRow): number {
  const own = matchRank(asked, { ticker: row.symbol, name: row.name, key: row.address ?? undefined });
  const share = row.class === "equity" ? companyOf(row.symbol)?.ticker : undefined;
  const byShare = share ? matchRank(asked, { ticker: share, name: "" }) : -1;
  if (byShare < 0) return own;
  return own < 0 ? byShare + 0.5 : Math.min(own, byShare + 0.5);
}

interface Picking {
  home: PairHome;
  /** The holders get a share of the fees, which only the chain's own coin pays. */
  holders: boolean;
  value: string;
  onPick: (key: string) => void;
  onClose: () => void;
}

export function PairSheet(props: Picking) {
  const rows = pairRowsFor(props.home);
  if (rows.length > SHORT) return <AllPairs {...props} rows={rows} />;
  return (
    <ChartSheet title={TITLE} onClose={props.onClose}>
      <div className={p.rows} role="radiogroup" aria-label={TITLE}>
        <PairRows {...props} rows={rows} />
      </div>
    </ChartSheet>
  );
}

function AllPairs({ rows, ...picking }: Picking & { rows: readonly PairRow[] }) {
  const [typed, setTyped] = useState("");
  const asked = useDeferredValue(typed).trim();
  const keyboard = useKeyboardRoom();
  const [tab, setTab] = useState<PairTabId>(() => {
    const at = pairPlacementOf(pairOf(picking.home, picking.value).class);
    return at === "pinned" ? PAIR_TABS[0].id : at;
  });
  const shown = useMemo(() => {
    if (asked === "") return rows.filter((row) => pairPlacementOf(row.class) === tab);
    return rows
      .map((row, i) => ({ row, i, rank: rankOf(asked, row) }))
      .filter((one) => one.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((one) => one.row);
  }, [rows, asked, tab]);
  return (
    <TallSheet
      label={TITLE}
      room={keyboard}
      onClose={picking.onClose}
      over={
        <>
          <h2 className={people.title}>{TITLE}</h2>
          <Find value={typed} onChange={setTyped} of="coins and stocks" />
          {asked === "" ? (
            <>
              <div className={s.ownPair} role="radiogroup" aria-label="The chain's own coin">
                <PairRows {...picking} rows={rows.filter((row) => row.address === null)} />
              </div>
              <div className={people.pills} role="radiogroup" aria-label="Show">
                {PAIR_TABS.map(({ id, label }) => (
                  <button key={id} type="button" role="radio" aria-checked={id === tab} className={cn(people.pill, id === tab && people.pillOn)} onClick={() => setTab(id)}>
                    {label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </>
      }
    >
      {shown.length > 0 ? (
        <div role="radiogroup" aria-label={TITLE}>
          <PairRows {...picking} rows={shown} />
        </div>
      ) : (
        <EmptyList words="Nothing by that name" />
      )}
    </TallSheet>
  );
}

function PairRows({ rows, home, holders, value, onPick, onClose }: Picking & { rows: readonly PairRow[] }) {
  // A practice run (a development build only) launches nothing.
  const practice = practiceOn();
  return rows.map((row) => {
    const on = row.key === value;
    const can = practice ? row.address === null || !holders : availabilityForPair(row, { holdersShare: holders }).selectable;
    return (
      <button
        key={row.key}
        type="button"
        role="radio"
        aria-checked={on}
        disabled={!can}
        className={cn(p.row, !can && s.dark)}
        onClick={() => {
          onPick(row.key);
          onClose();
        }}
      >
        <PairArt row={row} home={home} size={ART} />
        <span className={p.rowWords}>
          <span className={p.rowName}>{row.symbol}</span>
          <span className={p.rowUnder}>{row.name}</span>
        </span>
        {on ? (
          <span className={s.pairOn} aria-hidden="true">
            <Check size={14} strokeWidth={3.2} />
          </span>
        ) : null}
      </button>
    );
  });
}
