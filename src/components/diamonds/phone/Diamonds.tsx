"use client";

// Diamonds: the ones won in the Vault and put up for sale, as the DEX page's rows, and
// the reader's own.

import { useMemo } from "react";
import { HomeRow, rowLabelId } from "@/components/feed/home/HomeRow";
import { DASH } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { VAULT_PRIZES } from "@/lib/diamonds/vault";
import { cn } from "@/lib/utils";
import type { Listed } from "./desk";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";
import { GemTile, NoRows, nameOf } from "./parts";
import type { Diamond } from "./types";
import { useRowAt } from "./useRowAt";

const PILLS = [
  ["all", "All"],
  ["gold", "Gold"],
  ["blue", "Blue"],
  ["green", "Green"],
  ["mine", "Yours"],
] as const;

const LIST_ID = "market-diamonds";

/** The rarest first, the cheapest of each first. */
const inOrder = (a: Diamond, b: Diamond) => TIERS[a.tier].order - TIERS[b.tier].order || (a.usd ?? 0) - (b.usd ?? 0);

/** All of them: the cheapest of each kind, then the next of each, so the three kinds
 *  stand beside each other instead of one after another. */
function mixed(all: readonly Diamond[]): Diamond[] {
  const seen = { gold: 0, blue: 0, green: 0 };
  return [...all]
    .sort(inOrder)
    .map((one) => ({ one, at: seen[one.tier]++ }))
    .sort((a, b) => a.at - b.at || TIERS[a.one.tier].order - TIERS[b.one.tier].order)
    .map(({ one }) => one);
}

/** The least one of its kind is for sale at. */
export function lowestOf(all: readonly Diamond[], tier: DiamondTier): number | null {
  const asked = all.filter((one) => one.tier === tier && one.usd !== null).map((one) => one.usd as number);
  return asked.length > 0 ? Math.min(...asked) : null;
}

/** How many scans in a hundred find one. */
export const rarityText = (tier: DiamondTier) => `${Math.round((VAULT_PRIZES.find((one) => one.key === tier)?.prob ?? 0) * 100)}%`;
export const starOf = (one: Diamond) => `diamond:${one.id}`;

/** `first`: opened to look at the reader's own. */
export function Diamonds({ forSale, mine, first, tiles, onOpen }: { forSale: Listed<Diamond>; mine: Listed<Diamond>; first: "mine" | null; tiles: boolean; onOpen: (one: Diamond) => void }) {
  const row = useRowAt("sigma:market:diamonds", PILLS, first);
  const { isStarred } = useMarketStars();
  const own = !row.starred && row.pill === "mine";
  const rows = useMemo(() => {
    if (row.starred) return forSale.rows.filter((one) => isStarred(starOf(one)));
    if (row.pill === "mine") return [...mine.rows].sort(inOrder);
    if (row.pill === "all") return mixed(forSale.rows);
    return forSale.rows.filter((one) => one.tier === row.pill).sort(inOrder);
  }, [forSale.rows, mine.rows, row.pill, row.starred, isStarred]);
  const worth = (one: Diamond) => one.usd ?? lowestOf(forSale.rows, one.tier);
  const known = mine.rows.flatMap((one) => worth(one) ?? []);
  const [whole, cents] = known.length > 0 ? usdFull(known.reduce((sum, usd) => sum + usd, 0)).split(".") : [DASH];
  return (
    <>
      <HomeRow label="Diamonds" listId={LIST_ID} pills={PILLS} row={row} />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length === 0 ? (
          <NoRows list={own ? mine : forSale} words={row.starred ? "Star one to keep an eye on it here" : own ? "No diamonds yet" : "No diamonds for sale yet"} />
        ) : (
          <>
            {own ? (
              <>
                <p className={p.sum}>Your diamonds</p>
                <p className={p.sumFigure}>
                  {whole}
                  {cents ? <span>.{cents}</span> : null}
                </p>
              </>
            ) : null}
            {tiles && !own ? (
              <div className={m.tiles}>
                {rows.map((one) => (
                  <Tile key={one.id} one={one} onOpen={onOpen} />
                ))}
              </div>
            ) : (
              <div className={p.rows}>
                {rows.map((one) => (
                  <DiamondRow key={one.id} one={one} usd={own ? worth(one) : one.usd} says={own ? (one.listed ? "For sale" : "Lowest price") : `Rarity ${rarityText(one.tier)}`} sold={own && one.listed} onOpen={onOpen} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function DiamondRow({ one, usd, says, sold = false, onOpen }: { one: Diamond; usd: number | null; says: string; sold?: boolean; onOpen: (one: Diamond) => void }) {
  return (
    <button type="button" className={p.row} onClick={() => onOpen(one)}>
      <GemTile tier={one.tier} size={44} />
      <span className={p.rowWords}>
        <span className={p.rowName}>
          {TIERS[one.tier].label} <i>{serialTag(one.serial)}</i>
        </span>
        <span className={p.rowUnder}>{one.seller ? nameOf(one.seller) : `Rarity ${rarityText(one.tier)}`}</span>
      </span>
      <span className={p.rowRight}>
        <span className={p.rowFigure}>{usd === null ? DASH : usdFull(usd)}</span>
        <span className={cn(p.rowUnder, sold && "!text-[#4ade80]")}>{says}</span>
      </span>
    </button>
  );
}

function Tile({ one, onOpen }: { one: Diamond; onOpen: (one: Diamond) => void }) {
  const { rgb, poster, short } = TIERS[one.tier];
  return (
    <button type="button" className={m.tile} onClick={() => onOpen(one)}>
      <span className={m.tileArt}>
        <span className={m.tilePic} style={{ background: `radial-gradient(circle at 50% 46%, rgba(${rgb}, 0.26), rgba(${rgb}, 0.05) 76%), #070807` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={poster} alt="" />
        </span>
      </span>
      <span className={p.rowName}>
        {short} <i>{serialTag(one.serial)}</i>
      </span>
      <span className={m.tileWords}>
        <span className={p.rowFigure}>{one.usd === null ? DASH : usdFull(one.usd)}</span>
        <span className={p.rowUnder}>Rarity {rarityText(one.tier)}</span>
      </span>
    </button>
  );
}
