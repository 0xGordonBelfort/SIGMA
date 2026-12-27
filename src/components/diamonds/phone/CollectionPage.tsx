"use client";

// A collection's own page: its picture where a token's chart is, how much of it is
// minted, the newest pieces, and Mint.

import { useCallback, useState } from "react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { DASH, Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { collectionHref } from "@/lib/collections/href";
import { Confirm } from "./Confirm";
import { CHAINS, count, stageOf, starOfCollection } from "./Collections";
import type { MarketDesk } from "./desk";
import { Hero, ItemPage, SHUT } from "./ItemPage";
import m from "./market.module.css";
import { Art, ArtTile, Stage, nameOf, untilText } from "./parts";
import { pieceFace, pieceNo } from "./pieceFace";
import { useDrop } from "./realCollections";
import type { Collection, Piece } from "./types";

const said = (usd: number | null) => (usd === null ? DASH : usdFull(usd));

export function CollectionPage({ one, now, desk, first = false, onClose }: { one: Collection; now: number; desk: MarketDesk; first?: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(false), []);
  const drop = useDrop(one, open);
  const { minted, price } = drop;
  const stage = stageOf({ ...one, minted }, now);
  const pct = one.supply > 0 ? (minted / one.supply) * 100 : 0;
  // Sigma's cut is added to the price on Solana, and comes out of it on the others.
  const onTop = one.chain === "solana";
  const total = price && (onTop ? price.usd + price.feeUsd : price.usd);
  const done = stage === "out" || stage === "over";
  const mints = stage === "live" && (one.real?.mintable ?? true);
  const money = desk.money(one);
  const mint = async () => {
    setBusy(true);
    const theirs = await desk.mint(one);
    setBusy(false);
    if (!theirs) return;
    setOpen(false);
    drop.again();
  };
  return (
    <ItemPage
      id={starOfCollection(one)}
      path={collectionHref(one.slug)}
      name={one.name}
      art={<ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={48} />}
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
      under={open}
      onClose={onClose}
      foot={
        <button type="button" className={s.buy} disabled={!mints} style={mints ? undefined : SHUT} onClick={() => setOpen(true)}>
          {stage === "out" ? "Sold out" : stage === "over" ? "Ended" : stage === "soon" ? `Opens in ${untilText(one.opens ?? 0, now)}` : "Mint"}
        </button>
      }
      over={
        open ? (
          <Confirm
            title={`Mint ${one.name}`}
            art={<ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={72} />}
            figure={said(total)}
            lines={[
              onTop ? ["Mint price", said(price && price.usd)] : [`${nameOf(one.by)} gets`, said(price && price.usd - price.feeUsd)],
              ["Sigma fee, 1%", said(price && price.feeUsd)],
            ]}
            money={drop.shut ? { ...money, gate: { label: drop.shut } } : money}
            needs={total}
            slide="Slide to mint"
            doing={"Minting\u2026"}
            side="buy"
            busy={busy}
            onConfirm={() => void mint()}
            onClose={shut}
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
            { name: "Network", value: CHAINS.find(([key]) => key === one.chain)?.[1] },
          ]}
        />
        {one.about ? <p className={m.about}>{one.about}</p> : null}
        {one.mine.length > 0 ? <Pieces title="Yours" one={one} pieces={one.mine} /> : null}
        {drop.newest.length > 0 ? <Pieces title="Newest pieces" one={one} pieces={drop.newest} /> : null}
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
            <Art face={pieceFace(one.face, n ?? 0)} imageUrl={imageUrl} />
            {n === null ? null : <span className={m.pieceNo}>{pieceNo(n)}</span>}
          </span>
        ))}
      </div>
    </section>
  );
}
