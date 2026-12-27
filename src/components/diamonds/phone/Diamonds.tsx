"use client";

// Diamonds: the ones won in the Vault and put up for sale, as the DEX page's rows, and
// the reader's own.

import { useMemo } from "react";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import { DASH } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { EmptyList } from "@/components/ui/EmptyList";
import { TIERS, serialTag, type DiamondTier } from "@/lib/diamonds/tiers";
import { VAULT_PRIZES } from "@/lib/diamonds/vault";
import { cn } from "@/lib/utils";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";
import { GemTile } from "./parts";
import type { Diamond } from "./types";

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

export function Diamonds({ forSale, mine, tiles, onOpen }: { forSale: readonly Diamond[]; mine: readonly Diamond[]; tiles: boolean; onOpen: (one: Diamond) => void }) {
  const row = useHomeRow("sigma:market:diamonds", PILLS);
  const { isStarred } = useMarketStars();
  const own = !row.starred && row.pill === "mine";
  const rows = useMemo(() => {
    if (row.starred) return forSale.filter((one) => isStarred(starOf(one)));
    if (row.pill === "mine") return [...mine].sort(inOrder);
    if (row.pill === "all") return mixed(forSale);
    return forSale.filter((one) => one.tier === row.pill).sort(inOrder);
  }, [forSale, mine, row.pill, row.starred, isStarred]);
  const worth = (one: Diamond) => one.usd ?? lowestOf(forSale, one.tier);
  const [whole, cents] = usdFull(mine.reduce((sum, one) => sum + (worth(one) ?? 0), 0)).split(".");
  return (
    <>
      <HomeRow label="Diamonds" listId={LIST_ID} pills={PILLS} row={row} />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length === 0 ? (
          <EmptyList words={row.starred ? "Star one to keep an eye on it here" : own ? "No diamonds yet" : "No diamonds for sale yet"} />
        ) : (
          <>
            {own ? (
              <>
                <p className={p.sum}>Your diamonds</p>
                <p className={p.sumFigure}>
                  {whole}
                  <span>.{cents}</span>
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
                  <DiamondRow key={one.id} one={one} usd={own ? worth(one) : one.usd} says={own ? (one.usd === null ? "Lowest price" : "For sale") : `Rarity ${rarityText(one.tier)}`} sold={own && one.usd !== null} onOpen={onOpen} />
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
        <span className={p.rowUnder}>{one.seller ? `@${one.seller.username}` : `Rarity ${rarityText(one.tier)}`}</span>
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
