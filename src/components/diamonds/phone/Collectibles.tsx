"use client";

// Collectibles: the NFT collections, and the auctions as one of their pills (founder,
// 2026-12-26: "Auctions will be a sub tab under collections"). The other pills are the
// desktop's own, and the network is picked at the end of the row (founder, 2026-10-08:
// "the chain dropdown on the right using the world icon for all chains").

import { useMemo, useState } from "react";
import { Check, Globe } from "lucide-react";
import { HomeRow, rowLabelId, useHomeRow } from "@/components/feed/home/HomeRow";
import h from "@/components/feed/home/home.module.css";
import { ChainPlate } from "@/components/filters/primitives/ChainMark";
import p from "@/components/pools/phone/pools.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { ChainCorner } from "@/components/ui/ChainCorner";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { EmptyList } from "@/components/ui/EmptyList";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { cn } from "@/lib/utils";
import { useMarketStars } from "./marketStars";
import m from "./market.module.css";
import { Art, ArtTile, BoxTile, GemTile, untilText } from "./parts";
import type { Auction, Collection } from "./types";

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

const LIST_ID = "market-collectibles";

type Chain = Collection["chain"];
/** Robinhood first, Solana second, wherever they are listed. */
export const CHAINS: readonly (readonly [Chain, string])[] = [
  ["robinhood", "Robinhood"],
  ["solana", "Solana"],
  ["ethereum", "Ethereum"],
];

export const starOfCollection = (one: Collection) => `collection:${one.slug}`;
export const starOfAuction = (one: Auction) => `auction:${one.id}`;

export const pieceNo = (n: number) => `#${String(n).padStart(4, "0")}`;
export const stageOf = (one: Collection, now: number): "live" | "soon" | "out" => (one.minted >= one.supply ? "out" : one.opens !== null && one.opens > now ? "soon" : "live");
export const topBid = (one: Auction) => one.bids[0]?.amount ?? one.opened;

/** A bid, in dollars, or in Green Diamonds where the auction is for those. */
export function BidText({ one, amount }: { one: Auction; amount: number }) {
  if (!one.inDiamonds) return <>{usdFull(amount)}</>;
  return (
    <span className={m.gemsOf}>
      {Math.round(amount).toLocaleString("en-US")}
      <DiamondGlyph size={14} glow={false} />
    </span>
  );
}

export function AuctionArt({ one, size }: { one: Auction; size: number }) {
  if (one.tier) return <GemTile tier={one.tier} size={size} />;
  if (one.box) return <BoxTile size={size} />;
  return <ArtTile face={one.face} chain={one.chain} size={size} />;
}

export function Collectibles({
  collections,
  auctions,
  now,
  first,
  tiles,
  onOpen,
  onAuction,
}: {
  collections: readonly Collection[];
  auctions: readonly Auction[];
  now: number;
  /** The address asked for the auctions. */
  first: boolean;
  tiles: boolean;
  onOpen: (one: Collection) => void;
  onAuction: (one: Auction) => void;
}) {
  const row = useHomeRow("sigma:market:collectibles", PILLS);
  const [asked, setAsked] = useState(first);
  const pill = asked ? "auctions" : row.pill;
  const shown = { ...row, pill, starred: !asked && row.starred, pick: (next: typeof pill) => (setAsked(false), row.pick(next)), star: () => (setAsked(false), row.star()) };
  const [chain, setChain] = useState<Chain | null>(null);
  const [picking, setPicking] = useState(false);
  const { isStarred } = useMarketStars();
  const onChain = (one: { chain: Chain }) => chain === null || one.chain === chain;
  const sold = auctions.filter((one) => onChain(one) && one.ends > now && (shown.starred ? isStarred(starOfAuction(one)) : pill === "auctions")).sort((a, b) => a.ends - b.ends);
  const place = { live: 0, soon: 1, out: 2 };
  const rows = useMemo(
    () =>
      collections
        .filter((one) => (shown.starred ? isStarred(starOfCollection(one)) : pill === "mine" ? one.mine.length > 0 : pill === "all" || one.category === pill))
        // Open ones first, Robinhood's before the others.
        .sort((a, b) => place[stageOf(a, now)] - place[stageOf(b, now)] || CHAINS.findIndex(([c]) => c === a.chain) - CHAINS.findIndex(([c]) => c === b.chain)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` moves by the second; the order only with the list
    [collections, pill, shown.starred, isStarred]
  ).filter(onChain);
  const words = shown.starred ? "Star one to keep an eye on it here" : pill === "mine" ? "No collectibles yet" : pill === "auctions" ? "No auctions right now" : "Nothing here yet";
  return (
    <>
      <HomeRow
        label="Collectibles"
        listId={LIST_ID}
        pills={PILLS}
        row={shown}
        end={
          <button type="button" className={h.tool} style={{ marginRight: 16 }} aria-haspopup="dialog" aria-label="Network" onClick={() => setPicking(true)}>
            {chain ? <ChainPlate chain={chain} size={19} className="rounded-[5px]" /> : <Globe size={18} strokeWidth={2} aria-hidden="true" />}
          </button>
        }
      />
      <div id={LIST_ID} role="tabpanel" aria-labelledby={rowLabelId(LIST_ID, shown)}>
        {rows.length + sold.length === 0 ? (
          <EmptyList words={words} />
        ) : tiles && pill !== "auctions" ? (
          <div className={m.tiles}>
            {rows.map((one) => (
              <CollectionTile key={one.slug} one={one} now={now} onOpen={onOpen} />
            ))}
          </div>
        ) : (
          <div className={p.rows}>
            {sold.map((one) => (
              <AuctionRow key={one.id} one={one} now={now} onOpen={onAuction} />
            ))}
            {pill === "auctions" && !shown.starred ? null : rows.map((one) => <CollectionRow key={one.slug} one={one} now={now} own={pill === "mine" && !shown.starred} onOpen={onOpen} />)}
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

function CollectionRow({ one, now, own, onOpen }: { one: Collection; now: number; own: boolean; onOpen: (one: Collection) => void }) {
  const stage = stageOf(one, now);
  return (
    <button type="button" className={p.row} onClick={() => onOpen(one)}>
      <ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={44} />
      <span className={p.rowWords}>
        <span className={cn(p.rowName, "!flex items-center gap-[5px]")}>
          <span className="truncate">{one.name}</span>
          {one.verified ? <VerifiedCheck size={14} /> : null}
        </span>
        <span className={p.rowUnder}>{own ? one.mine.map(pieceNo).join(", ") : stage === "soon" ? `${one.supply.toLocaleString("en-US")} to mint` : `${one.minted.toLocaleString("en-US")} of ${one.supply.toLocaleString("en-US")} minted`}</span>
      </span>
      <span className={p.rowRight}>
        {own ? (
          <>
            <span className={p.rowFigure}>{one.mine.length}</span>
            <span className={p.rowUnder}>{one.mine.length === 1 ? "Piece" : "Pieces"}</span>
          </>
        ) : stage === "out" ? (
          <span className={p.rowUnder}>Sold out</span>
        ) : (
          <>
            <span className={p.rowFigure}>{usdFull(one.mintUsd)}</span>
            <span className={p.rowUnder}>{stage === "soon" ? `Opens in ${untilText(one.opens ?? 0, now)}` : one.closes === null ? "Mint" : `${untilText(one.closes, now)} left`}</span>
          </>
        )}
      </span>
    </button>
  );
}

function CollectionTile({ one, now, onOpen }: { one: Collection; now: number; onOpen: (one: Collection) => void }) {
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
        <span className={p.rowFigure}>{stage === "out" ? "Sold out" : usdFull(one.mintUsd)}</span>
        <span className={p.rowUnder}>{stage === "out" ? "" : stage === "soon" ? `In ${untilText(one.opens ?? 0, now)}` : one.closes === null ? "Mint" : `${untilText(one.closes, now)} left`}</span>
      </span>
    </button>
  );
}

function AuctionRow({ one, now, onOpen }: { one: Auction; now: number; onOpen: (one: Auction) => void }) {
  return (
    <button type="button" className={p.row} onClick={() => onOpen(one)}>
      <AuctionArt one={one} size={44} />
      <span className={p.rowWords}>
        <span className={p.rowName}>{one.name}</span>
        <span className={p.rowUnder}>
          @{one.by.username} · {one.count} bids
        </span>
      </span>
      <span className={p.rowRight}>
        <span className={p.rowFigure}>
          <BidText one={one} amount={topBid(one)} />
        </span>
        <span className={cn(p.rowUnder, now > 0 && one.ends - now < 3_600_000 && m.soon)}>{untilText(one.ends, now)} left</span>
      </span>
    </button>
  );
}
