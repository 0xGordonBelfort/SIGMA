"use client";

// The tabs of a collection that trades (FloorPage), in the founder's order, 2026-12-27:
// "the first tab is NFTs that display a grid two wide of NFTs for sale. Next tab over is
// holders and that looks just like the tokens holders tab, next is thesis", and "about back
// as the 4th tab". What was traded is in the drawer beside its floor (VolumeDrawer).
//
// The holders' rows are the token page's own. What is held is whole NFTs, so a holder has
// how many beside their name, and what they came in at is a floor. All of it is samples:
// no network has who would sell theirs, for how much, or what one last sold for.

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import p from "@/components/pools/phone/pools.module.css";
import { Line } from "@/components/token/phone/AboutTab";
import { HolderRow, ThesisBlock } from "@/components/token/phone/HolderRow";
import { ClosedList, HoldersControls } from "@/components/token/phone/HoldersParts";
import { useHolderWords } from "@/components/token/phone/HoldersTab";
import s from "@/components/token/phone/phoneToken.module.css";
import { SAMPLE_HANDLES, usdFull, usdPrice } from "@/components/token/phone/phoneTokenMath";
import { useSampleFollows } from "@/components/token/phone/sampleFollows";
import { EmptyList } from "@/components/token/phone/TabParts";
import { sampleClosed, sampleFloorEntry, samplePieces } from "@/components/token/phone/tabSamples";
import type { TabBodies } from "@/components/token/phone/TokenTabs";
import x from "@/components/token/phone/tokenTabs.module.css";
import { cn } from "@/lib/utils";
import { CHAINS, count } from "./Collections";
import type { Floor, Listing } from "./floorSamples";
import m from "./market.module.css";
import { Art } from "./parts";
import { pieceFace, pieceNo } from "./pieceFace";
import type { Collection, Face, Piece } from "./types";

const HOLDERS = 20;

// ── NFTs ──

/** How long after its last step the page has stopped. */
const STOPPED_MS = 140;

/** A grid of pictures, two wide. While the page under it moves there is nothing on them;
 *  as it stops, each has its number and its price (founder, 2026-12-27: "make the floor
 *  price and nft collection number appear on hover over each square in the grid as the
 *  page stops scrolling"). */
function Wall({ children }: { children: ReactNode }) {
  const wall = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0;
    const moved = (e: Event) => {
      const at = wall.current;
      if (!at || !(e.target instanceof Node) || !e.target.contains(at)) return;
      at.dataset.moving = "";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => delete at.dataset.moving, STOPPED_MS);
    };
    // A scroll does not bubble: it is caught on its way down.
    document.addEventListener("scroll", moved, { capture: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("scroll", moved, { capture: true });
    };
  }, []);
  return (
    <div className={m.wall} ref={wall}>
      {children}
    </div>
  );
}

function Tile({ face, imageUrl, name, figure, tone, onOpen }: { face: Face; imageUrl?: string | null; name: string; figure: string; tone?: "up" | "quiet"; onOpen: () => void }) {
  return (
    <button type="button" className={m.nft} onClick={onOpen}>
      <Art face={face} imageUrl={imageUrl} />
      <span className={m.nftWords}>
        <span>{name}</span>
        <span className={cn(tone === "up" && "!text-[#4ade80]", tone === "quiet" && "!text-[#b4b5bd]")}>{figure}</span>
      </span>
    </button>
  );
}

/** The cheapest first. The reader's own stand before them, and before those a new one,
 *  while the collection is still being minted. */
export function ForSaleGrid({
  one,
  own,
  forSale,
  asks,
  mintUsd,
  onOpen,
  onMint,
}: {
  one: Collection;
  own: readonly Piece[];
  forSale: readonly Listing[];
  /** What the reader's own are up for sale at, by number. */
  asks: Readonly<Record<number, number>>;
  /** What a new one costs; null where none can be minted. */
  mintUsd: number | null;
  onOpen: (n: number) => void;
  onMint: () => void;
}) {
  if (mintUsd === null && own.length + forSale.length === 0) return <EmptyList words="None for sale right now" />;
  return (
    <Wall>
      {mintUsd !== null ? <Tile face={one.face} imageUrl={one.imageUrl} name="Mint new" figure={usdFull(mintUsd)} onOpen={onMint} /> : null}
      {own.map(({ id, n, imageUrl }) => {
        if (n === null) return null;
        const asked = asks[n];
        return <Tile key={id} face={pieceFace(one.face, n)} imageUrl={imageUrl} name={pieceNo(n)} figure={asked ? usdFull(asked) : "Yours"} tone={asked ? "up" : "quiet"} onOpen={() => onOpen(n)} />;
      })}
      {forSale.map(({ n, usd }) => (
        <Tile key={n} face={pieceFace(one.face, n)} name={pieceNo(n)} figure={usdFull(usd)} onOpen={() => onOpen(n)} />
      ))}
    </Wall>
  );
}

/** More of the same, on one NFT's own page. */
export function MoreForSale({ one, more, onOpen }: { one: Collection; more: readonly Listing[]; onOpen: (n: number) => void }) {
  if (more.length === 0) return null;
  return (
    <section aria-label={`More ${one.name}`}>
      <p className={cn(m.label, p.rowUnder)}>More {one.name}</p>
      <Wall>
        {more.map(({ n, usd }) => (
          <Tile key={n} face={pieceFace(one.face, n)} name={pieceNo(n)} figure={usdFull(usd)} onOpen={() => onOpen(n)} />
        ))}
      </Wall>
    </section>
  );
}

// ── Holders ──

const Holds = ({ n }: { n: number }) => (
  <span className={m.holds}>
    {n} {n === 1 ? "NFT" : "NFTs"}
  </span>
);

export function FloorHolders({ floor, priceNow, priceAtOpen, tools }: { floor: Floor; priceNow: number; priceAtOpen: number; tools: TabBodies }) {
  const { following, onFollowing, book, onBook, opened, now, on, onMarket, theses } = tools;
  const { key } = floor;
  const follows = useSampleFollows();
  const words = useHolderWords(theses, key, opened);
  const rows = useMemo(
    () =>
      Array.from({ length: HOLDERS }, (_, i) => ({ i, handle: SAMPLE_HANDLES[i % SAMPLE_HANDLES.length], pieces: samplePieces(key, i), entryUsd: priceAtOpen * sampleFloorEntry(key, i) })).sort((a, b) => b.pieces - a.pieces || a.i - b.i),
    [key, priceAtOpen]
  ).filter(({ handle }) => !following || follows(handle));
  const closed = useMemo(
    () =>
      sampleClosed(key, priceAtOpen, opened, [1.2, 2.4])
        .map((row, i) => ({ ...row, tokens: samplePieces(key, 40 + i) }))
        .sort((a, b) => b.tokens * ((b.exitRatio ?? 0) - (b.entryRatio ?? 0)) - a.tokens * ((a.exitRatio ?? 0) - (a.entryRatio ?? 0))),
    [key, priceAtOpen, opened]
  ).filter((row) => !following || (row.handle !== null && follows(row.handle)));
  return (
    <>
      <HoldersControls following={following} onFollowing={onFollowing} book={book} onBook={onBook} onMarket={onMarket} />
      {book === "closed" ? (
        closed.length > 0 ? (
          <ClosedList rows={closed} priceAtRead={priceAtOpen} chip={(row) => <Holds n={row.tokens ?? 1} />} />
        ) : (
          <EmptyList words="No one you follow has closed a trade" />
        )
      ) : rows.length > 0 ? (
        <div className={s.list}>
          {rows.map(({ i, handle, pieces, entryUsd }) => {
            const said = words.ofSample(handle, i);
            return (
              <HolderRow key={handle} name={`@${handle}`} handle={null} avatarUrl={null} chip={<Holds n={pieces} />} entry={usdPrice(entryUsd)} valueUsd={pieces * priceNow} movePct={(priceNow / entryUsd - 1) * 100}>
                {said ? <ThesisBlock t={said} now={now} on={on} /> : null}
              </HolderRow>
            );
          })}
        </div>
      ) : (
        <EmptyList words="No one you follow is holding" />
      )}
    </>
  );
}

// ── About ──

export function FloorAbout({ one, floor, priceNow, topUsd, lastUsd, forSale }: { one: Collection; floor: Floor; priceNow: number; topUsd: number; lastUsd: number; forSale: number }) {
  const lines: readonly (readonly [name: string, value: string])[] = [
    ["Floor", usdFull(priceNow)],
    ["Top offer", usdFull(topUsd)],
    ["Last sold", usdFull(lastUsd)],
    ["For sale", count(forSale)],
    ["Holders", count(floor.holders)],
    ["Minted", `${count(one.minted)} of ${count(one.supply)}`],
    ["Kind", one.category === "PFPs" ? "PFP" : one.category],
    ["Resale royalty", `${one.royaltyPct}%`],
    ["Network", CHAINS.find(([chain]) => chain === one.chain)?.[1] ?? ""],
  ];
  return (
    <div className={x.about}>
      <h3 className={x.aboutTitle}>About {one.name}</h3>
      {one.about ? <p className={x.aboutWords}>{one.about}</p> : null}
      <div className={x.lines}>
        {lines.map(([name, value]) => (
          <Line key={name} line={{ name, value }} />
        ))}
      </div>
    </div>
  );
}
