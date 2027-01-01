"use client";

// A collection's own page: its picture where a token's chart is, how much of it is
// minted, the newest pieces, and Buy with its lightning bolt (Buying.tsx), which mints as
// many as are asked for. It opens over the marketplace's list, and by its own address
// (collections/phone/OneCollection). A real one also has who minted it, every piece as it
// is scrolled to, and its tools for whoever made it (collections/phone).

import { useCallback, useEffect, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { MintedBy } from "@/components/collections/phone/MintedBy";
import { PieceGrid } from "@/components/collections/phone/PieceGrid";
import type { ManageProps } from "@/components/collections/phone/Manage";
import type { Made } from "@/components/collections/phone/made";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DASH, Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { DoorRow } from "@/components/rewards/phone/parts";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { collectionHref } from "@/lib/collections/href";
import { useQuickBuy } from "@/lib/quickbuy";
import type { BoughtNow } from "./Bought";
import { SWEEP_MOST } from "./buyMath";
import { BuyRow, Buying, useQuickOne, type BuyWay, type ForSale } from "./Buying";
import { CHAINS, count, stageOf, starOfCollection } from "./Collections";
import type { CollectionDesk } from "./desk";
import { Hero, ItemPage, SHUT } from "./ItemPage";
import m from "./market.module.css";
import { Art, ArtTile, Stage, nameOf, untilText } from "./parts";
import { pieceFace, pieceNo } from "./pieceFace";
import { useDrop } from "./realCollections";
import type { Collection, Piece } from "./types";

const said = (usd: number | null) => (usd === null ? DASH : usdFull(usd));

/** Fetched for whoever made one: nobody else has a use for it. */
const manage = warmableLazy<typeof import("@/components/collections/phone/Manage"), ManageProps>(
  () => import("@/components/collections/phone/Manage"),
  (it) => it.Manage
);

export function CollectionPage({
  one,
  now,
  desk,
  first = null,
  onBought,
  onChanged,
  onClose,
  made = null,
}: {
  one: Collection;
  now: number;
  desk: CollectionDesk;
  first?: BuyWay | null;
  onBought: (now: BoughtNow) => void;
  /** Whoever made it has changed it: it is to be read again. */
  onChanged?: () => void;
  onClose: () => void;
  /** What stands in the server's place on a practice run. */
  made?: Made | null;
}) {
  const { real } = one;
  const [open, setOpen] = useState<BuyWay | null>(first);
  const shut = useCallback(() => setOpen(null), []);
  const [managing, setManaging] = useState(false);
  const own = !!real?.owned;
  useEffect(() => {
    if (own) void manage.warm();
  }, [own]);
  /** How often it has been minted from here: who did and what are asked for again. */
  const [turn, setTurn] = useState(0);
  const { on: bolt } = useQuickBuy();
  // On a practice run nothing is asked about it, and nothing it is bought with is real.
  const asked = made ? { ...one, real: undefined } : one;
  const drop = useDrop(asked, open !== null || bolt);
  const { minted, price } = drop;
  const stage = stageOf({ ...one, minted }, now);
  const pct = one.supply > 0 ? (minted / one.supply) * 100 : 0;
  // Sigma's cut is added to the price on Solana, and comes out of it on the others.
  const each = price && (one.chain === "solana" ? price.usd + price.feeUsd : price.usd);
  const done = stage === "out" || stage === "over";
  const mints = stage === "live" && (real?.mintable ?? true);
  const network = real ? real.network : one.chain;
  const left = Math.max(0, one.supply - minted);
  const money = desk.money(one);
  const buy = async (many: number, next: (n: number) => boolean) => {
    const got = await desk.mint(one, many, next);
    if (got === null) return false;
    drop.again();
    setTurn((n) => n + 1);
    onBought({ ...got, one: asked, usd: got.count * (each ?? 0) });
    return true;
  };
  const what: ForSale = {
    name: one.name,
    sub: `${count(left)} left`,
    beside: "each",
    art: <ArtTile face={one.face} imageUrl={one.imageUrl} chain={network} size={48} />,
    each,
    extra: drop.extraUsd,
    most: Math.min(SWEEP_MOST, left),
    money: drop.shut ? { ...money, gate: { label: drop.shut } } : money,
    buy,
  };
  const quick = useQuickOne(what, setOpen);
  return (
    <ItemPage
      id={starOfCollection(one)}
      path={collectionHref(one.slug)}
      name={one.name}
      art={<ArtTile face={one.face} imageUrl={one.imageUrl} chain={network} size={48} />}
      title={
        <span className="inline-flex items-center gap-[6px]">
          {one.name}
          {one.verified ? <VerifiedCheck size={16} /> : null}
        </span>
      }
      sub={
        <>
          {nameOf(one.by)}
          {one.by.badges?.length ? <BadgeRow badges={one.by.badges} size={13} max={2} /> : null}
        </>
      }
      by={real ? one.by.username : undefined}
      under={open !== null || managing}
      onClose={onClose}
      foot={
        mints ? (
          <BuyRow one={quick} onOpen={setOpen} />
        ) : (
          <button type="button" className={s.buy} disabled style={SHUT}>
            {stage === "out" ? "Sold out" : stage === "over" ? "Ended" : stage === "soon" ? `Opens in ${untilText(one.opens ?? 0, now)}` : real && !real.owned?.publicMint ? "Not open yet" : "Buy"}
          </button>
        )
      }
      over={
        open ? (
          <Buying way={open} what={what} one={quick} onClose={shut} />
        ) : managing && real?.owned ? (
          <manage.Component
            row={real.owned}
            made={made}
            onChanged={() => {
              drop.again();
              setTurn((n) => n + 1);
              onChanged?.();
            }}
            onClose={() => setManaging(false)}
          />
        ) : null
      }
    >
      <Hero figure={said(price?.usd ?? one.mintUsd)} under={<span className={s.flat}>{done ? "Mint price" : "To mint one"}</span>} stat={count(done ? minted : one.supply - minted)} label={done ? "Minted" : "Left to mint"}>
        <Stage glow="74, 222, 128">
          <span className={m.picture}>
            <Art face={one.face} imageUrl={one.imageUrl} />
          </span>
        </Stage>
      </Hero>
      <div className={p.poolBody}>
        <div>
          <div className={m.bar} role="img" aria-label={`${Math.floor(pct)}% minted`}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className={m.barWords}>
            <span>
              <b>{count(minted)}</b> of {count(one.supply)} minted
            </span>
            {stage === "live" && one.closes !== null ? <span>{untilText(one.closes, now)} left</span> : null}
          </div>
        </div>
        <Facts
          facts={[
            { name: "Kind", value: one.category === "PFPs" ? "PFP" : one.category },
            { name: "Resale royalty", value: `${one.royaltyPct}%` },
            ...(network ? [{ name: "Network", value: CHAINS.find(([key]) => key === network)?.[1] }] : []),
          ]}
        />
        {own ? <DoorRow mark={<SlidersHorizontal size={19} strokeWidth={2.1} />} name="Manage" dialog onClick={() => setManaging(true)} /> : null}
        {one.about ? <p className={m.about}>{one.about}</p> : null}
        {one.mine.length > 0 ? <Pieces title="Yours" one={asked} pieces={one.mine} /> : null}
        {!real && drop.newest.length > 0 ? <Pieces title="Newest pieces" one={one} pieces={drop.newest} /> : null}
        {real && minted > 0 ? <MintedBy id={real.id} turn={turn} made={made} /> : null}
        {real ? <PieceGrid one={one} minted={minted} turn={turn} made={made} /> : null}
      </div>
    </ItemPage>
  );
}

function Pieces({ title, one, pieces }: { title: string; one: Collection; pieces: readonly Piece[] }) {
  return (
    <section aria-label={title}>
      <p className={m.label} style={{ marginBottom: 8 }}>
        {title}
      </p>
      <div className={m.pieces}>
        {pieces.map(({ id, n, imageUrl }) => (
          <span key={id} className={m.piece}>
            {/* A real one is never drawn: until its own picture is made, it has its collection's. */}
            <Art face={one.real ? one.face : pieceFace(one.face, n ?? 0)} imageUrl={imageUrl ?? (one.real ? one.imageUrl : null)} />
            {n === null ? null : <span className={m.pieceNo}>{pieceNo(n)}</span>}
          </span>
        ))}
      </div>
    </section>
  );
}
