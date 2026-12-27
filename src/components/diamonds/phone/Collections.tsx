"use client";

// Collections: the NFT collections, and the auctions as one of their pills (founder,
// 2026-12-26: "Auctions will be a sub tab under collections"). The other pills are the
// desktop's own, and the network is picked at the end of the row (founder, 2026-10-08:
// "the chain dropdown on the right using the world icon for all chains").

import { useMemo, useState } from "react";
import { Check, Globe } from "lucide-react";
import { HomeRow, rowLabelId } from "@/components/feed/home/HomeRow";
import h from "@/components/feed/home/home.module.css";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import { DASH } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { Tri } from "@/components/token/phone/pageParts";
import { pctAbs, usdFull } from "@/components/token/phone/phoneTokenMath";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { cn } from "@/lib/utils";
import type { Listed } from "./desk";
import type { Floor } from "./floorSamples";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";
import { Art, ArtTile, BoxTile, GemTile, NoRows, nameOf, untilText } from "./parts";
import { pieceNo } from "./pieceFace";
import type { Auction, Collection } from "./types";
import { useRowAt } from "./useRowAt";

const PILLS = [
  ["all", "All"],
  ["auctions", "Auctions"],
  ["PFPs", "PFPs"],
  ["404", "404"],
  ["TCG", "TCG"],
  ["Art", "Art"],
  ["Gaming", "Gaming"],
  ["mine", "Yours"],
] as const;

const LIST_ID = "market-collections";

type Chain = Collection["chain"];
/** Robinhood first, Solana second, wherever they are listed. */
export const CHAINS: readonly (readonly [Chain, string])[] = [
  ["robinhood", "Robinhood"],
  ["solana", "Solana"],
  ["ethereum", "Ethereum"],
];

export const starOfCollection = (one: Collection) => `collection:${one.slug}`;
export const starOfAuction = (one: Auction) => `auction:${one.id}`;

export const count = (n: number) => n.toLocaleString("en-US");
/** Being minted, not opened yet, all minted, or closed with some left. */
export type Stage = "live" | "soon" | "out" | "over";
export const stageOf = (one: Collection, now: number): Stage => {
  if (one.minted >= one.supply) return "out";
  if (one.closes !== null && one.closes <= now) return "over";
  return one.opens !== null && one.opens > now ? "soon" : "live";
};
const DONE: Partial<Record<Stage, string>> = { out: "Sold out", over: "Ended" };
const priceText = (one: Collection) => (one.mintUsd === null ? DASH : usdFull(one.mintUsd));
const leftText = (one: Collection, now: number) => (one.closes === null ? "Mint" : `${untilText(one.closes, now)} left`);
export const topBid = (one: Auction) => one.top ?? one.opened;

/** A bid, in dollars, or in Green Diamonds where the auction is for those. */
export function BidText({ one, amount }: { one: Auction; amount: number }) {
  if (!one.inDiamonds) return <>{usdFull(amount)}</>;
  return (
    <span className={m.gemsOf}>
      {count(Math.round(amount))}
      <DiamondGlyph size={14} glow={false} />
    </span>
  );
}

export function AuctionArt({ one, size }: { one: Auction; size: number }) {
  if (one.tier) return <GemTile tier={one.tier} size={size} />;
  if (one.box) return <BoxTile size={size} />;
  return <ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={size} />;
}

/** What one with a floor has at the right: the floor, and its move over a day. */
function FloorWords({ floor }: { floor: Floor }) {
  return (
    <>
      <span className={p.rowFigure}>{usdFull(floor.usd)}</span>
      <span className={cn(p.rowUnder, "!inline-flex items-center gap-[4px]", floor.move < 0 ? "!text-[#fb7185]" : "!text-[#4ade80]")}>
        <Tri n={floor.move} />
        {pctAbs(floor.move)}
      </span>
    </>
  );
}

export function Collections({
  collections,
  auctions,
  now,
  first,
  tiles,
  floorOf,
  onOpen,
  onAuction,
}: {
  collections: Listed<Collection>;
  auctions: Listed<Auction>;
  now: number;
  /** The address asked for the auctions. */
  first: "auctions" | null;
  tiles: boolean;
  floorOf?: (one: Collection) => Floor | null;
  onOpen: (one: Collection) => void;
  onAuction: (one: Auction) => void;
}) {
  const row = useRowAt("sigma:market:collections", PILLS, first);
  const { pill, starred } = row;
  const [chain, setChain] = useState<Chain | null>(null);
  const [picking, setPicking] = useState(false);
  const { isStarred } = useMarketStars();
  const onChain = (one: { chain: Chain | null }) => chain === null || one.chain === chain;
  // One the reader has won waits among them, and among theirs, until it is claimed.
  const won = (one: Auction) => !!one.real?.claim;
  const sold = auctions.rows
    .filter((one) => onChain(one) && (starred ? isStarred(starOfAuction(one)) && one.ends > now : pill === "auctions" ? one.ends > now || won(one) : pill === "mine" && won(one)))
    .sort((a, b) => a.ends - b.ends);
  const place = { live: 0, soon: 1, out: 2, over: 3 };
  const rows = useMemo(
    () =>
      collections.rows
        .filter((one) => (starred ? isStarred(starOfCollection(one)) : pill === "mine" ? one.mine.length > 0 : pill === "all" || one.category === pill))
        // Open ones first, Robinhood's before the others.
        .sort((a, b) => place[stageOf(a, now)] - place[stageOf(b, now)] || CHAINS.findIndex(([c]) => c === a.chain) - CHAINS.findIndex(([c]) => c === b.chain)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` moves by the second; the order only with the list
    [collections.rows, pill, starred, isStarred]
  ).filter(onChain);
  const words = starred ? "Star one to keep an eye on it here" : pill === "mine" ? "No collections yet" : pill === "auctions" ? "No auctions right now" : "Nothing here yet";
  return (
    <>
      <HomeRow
        label="Collections"
        listId={LIST_ID}
        pills={PILLS}
        row={row}
        end={
          <button type="button" className={h.tool} style={{ marginRight: 16 }} aria-haspopup="dialog" aria-label="Network" onClick={() => setPicking(true)}>
            {chain ? <ChainPlate chain={chain} size={19} className="rounded-[5px]" /> : <Globe size={18} strokeWidth={2} aria-hidden="true" />}
          </button>
        }
      />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, row)}>
        {rows.length + sold.length === 0 ? (
          <NoRows list={pill === "auctions" && !starred ? auctions : collections} words={words} />
        ) : tiles && pill !== "auctions" ? (
          <div className={m.tiles}>
            {rows.map((one) => (
              <CollectionTile key={one.slug} one={one} now={now} floor={floorOf?.(one) ?? null} onOpen={onOpen} />
            ))}
          </div>
        ) : (
          <div className={p.rows}>
            {sold.map((one) => (
              <AuctionRow key={one.id} one={one} now={now} onOpen={onAuction} />
            ))}
            {pill === "auctions" && !starred ? null : rows.map((one) => <CollectionRow key={one.slug} one={one} now={now} own={pill === "mine" && !starred} floor={floorOf?.(one) ?? null} onOpen={onOpen} />)}
          </div>
        )}
      </div>
      {picking ? (
        <ChartSheet title="Network" onClose={() => setPicking(false)}>
          <div>
            {[[null, "All networks"] as const, ...CHAINS].map(([key, name]) => (
              <button
                key={name}
                type="button"
                className={cn(p.row, "!px-0")}
                onClick={() => {
                  setChain(key);
                  setPicking(false);
                }}
              >
                <span className={p.tile} style={{ display: "inline-grid", placeItems: "center", width: 38, height: 38, borderRadius: 9 }}>
                  {key ? <ChainPlate chain={key} size={38} className="rounded-none" /> : <Globe size={21} strokeWidth={2} aria-hidden="true" />}
                </span>
                <span className={p.rowWords}>
                  <span className={p.rowName}>{name}</span>
                </span>
                {chain === key ? <Check size={19} strokeWidth={2.6} className={p.up} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </ChartSheet>
      ) : null}
    </>
  );
}

function CollectionRow({ one, now, own, floor, onOpen }: { one: Collection; now: number; own: boolean; floor: Floor | null; onOpen: (one: Collection) => void }) {
  const stage = stageOf(one, now);
  const numbers = one.mine.flatMap((piece) => (piece.n === null ? [] : pieceNo(piece.n)));
  return (
    <button type="button" className={p.row} onClick={() => onOpen(one)}>
      <ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={44} />
      <span className={p.rowWords}>
        <span className={cn(p.rowName, "!flex items-center gap-[5px]")}>
          <span className="truncate">{one.name}</span>
          {one.verified ? <VerifiedCheck size={14} /> : null}
        </span>
        <span className={p.rowUnder}>{own && numbers.length > 0 ? numbers.join(", ") : stage === "soon" ? `${count(one.supply)} to mint` : `${count(one.minted)} of ${count(one.supply)} minted`}</span>
      </span>
      <span className={p.rowRight}>
        {own ? (
          <>
            <span className={p.rowFigure}>{one.mine.length}</span>
            <span className={p.rowUnder}>{one.mine.length === 1 ? "Piece" : "Pieces"}</span>
          </>
        ) : floor ? (
          <FloorWords floor={floor} />
        ) : DONE[stage] ? (
          <span className={p.rowUnder}>{DONE[stage]}</span>
        ) : (
          <>
            <span className={p.rowFigure}>{priceText(one)}</span>
            <span className={p.rowUnder}>{stage === "soon" ? `Opens in ${untilText(one.opens ?? 0, now)}` : leftText(one, now)}</span>
          </>
        )}
      </span>
    </button>
  );
}

function CollectionTile({ one, now, floor, onOpen }: { one: Collection; now: number; floor: Floor | null; onOpen: (one: Collection) => void }) {
  const stage = stageOf(one, now);
  return (
    <button type="button" className={m.tile} onClick={() => onOpen(one)}>
      <span className={m.tileArt}>
        <span className={m.tilePic}>
          <Art face={one.face} imageUrl={one.imageUrl} />
        </span>
        <ChainCorner chain={one.chain} size={30} />
      </span>
      <span className={cn(p.rowName, "!flex items-center gap-[5px]")}>
        <span className="truncate">{one.name}</span>
        {one.verified ? <VerifiedCheck size={14} /> : null}
      </span>
      <span className={m.tileWords}>
        {floor ? (
          <FloorWords floor={floor} />
        ) : (
          <>
            <span className={p.rowFigure}>{DONE[stage] ?? priceText(one)}</span>
            <span className={p.rowUnder}>{DONE[stage] ? "" : stage === "soon" ? `In ${untilText(one.opens ?? 0, now)}` : leftText(one, now)}</span>
          </>
        )}
      </span>
    </button>
  );
}

export const bidsText = (n: number) => `${count(n)} ${n === 1 ? "bid" : "bids"}`;

function AuctionRow({ one, now, onOpen }: { one: Auction; now: number; onOpen: (one: Auction) => void }) {
  const claim = one.real?.claim;
  const until = claim ? claim.until : one.ends;
  return (
    <button type="button" className={p.row} onClick={() => onOpen(one)}>
      <AuctionArt one={one} size={44} />
      <span className={p.rowWords}>
        <span className={p.rowName}>{one.name}</span>
        <span className={cn(p.rowUnder, claim && "!text-[#4ade80]")}>{one.by ? `${nameOf(one.by)} \u00b7 ${bidsText(one.count)}` : "You won"}</span>
      </span>
      <span className={p.rowRight}>
        <span className={p.rowFigure}>
          <BidText one={one} amount={topBid(one)} />
        </span>
        <span className={cn(p.rowUnder, now > 0 && until !== null && until - now < 3_600_000 && m.soon)}>{until === null ? "Claim" : `${untilText(until, now)} left`}</span>
      </span>
    </button>
  );
}
