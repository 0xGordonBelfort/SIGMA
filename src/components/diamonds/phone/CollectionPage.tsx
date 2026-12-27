"use client";

// A collection's own page: its picture where a token's chart is, how much of it is
// minted, the newest pieces, and Mint.

import { useCallback, useState } from "react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { Facts } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import s from "@/components/token/phone/phoneToken.module.css";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { VerifiedCheck } from "@/components/verification/VerifiedCheck";
import { Confirm } from "./Confirm";
import { CHAINS, pieceNo, stageOf, starOfCollection } from "./Collectibles";
import { Hero, ItemPage } from "./ItemPage";
import m from "./market.module.css";
import { Art, ArtTile, Stage, untilText } from "./parts";
import { pieceFace } from "./pieceFace";
import type { MarketDesk } from "./samplesDesk";
import type { Collection } from "./types";

/** Sigma's cut of a mint, on every network. It is added to the price on Solana, and
 *  comes out of it on the others. */
const MINT_FEE = 0.01;

export function CollectionPage({ one, now, desk, first = false, onClose }: { one: Collection; now: number; desk: MarketDesk; first?: boolean; onClose: () => void }) {
  const [open, setOpen] = useState(first);
  const [busy, setBusy] = useState(false);
  const shut = useCallback(() => setOpen(false), []);
  const stage = stageOf(one, now);
  const left = one.supply - one.minted;
  const pct = one.supply > 0 ? (one.minted / one.supply) * 100 : 0;
  const fee = one.mintUsd * MINT_FEE;
  const onTop = one.chain === "solana";
  const total = onTop ? one.mintUsd + fee : one.mintUsd;
  const next = Math.min(9, one.minted);
  const mint = async () => {
    setBusy(true);
    const done = await desk.mint(one);
    setBusy(false);
    if (done) setOpen(false);
  };
  return (
    <ItemPage
      id={starOfCollection(one)}
      path={`/collections/${one.slug}`}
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
          @{one.by.username}
          {one.by.badges?.length ? <BadgeRow badges={one.by.badges} size={13} max={2} /> : null}
        </>
      }
      under={open}
      onClose={onClose}
      foot={
        <button type="button" className={s.buy} disabled={stage !== "live"} style={stage === "live" ? undefined : { background: "#151815", color: "#6b6c76" }} onClick={() => setOpen(true)}>
          {stage === "out" ? "Sold out" : stage === "soon" ? `Opens in ${untilText(one.opens ?? 0, now)}` : "Mint"}
        </button>
      }
      over={
        open ? (
          <Confirm
            title={`Mint ${one.name}`}
            art={<ArtTile face={one.face} imageUrl={one.imageUrl} chain={one.chain} size={72} />}
            figure={usdFull(total)}
            lines={
              onTop
                ? [
                    ["Mint price", usdFull(one.mintUsd)],
                    ["Sigma fee, 1%", usdFull(fee)],
                  ]
                : [
                    [`@${one.by.username} gets`, usdFull(one.mintUsd - fee)],
                    ["Sigma fee, 1%", usdFull(fee)],
                  ]
            }
            available={usdFull(desk.cashUsd)}
            slide={total > desk.cashUsd ? "Not enough funds" : "Slide to mint"}
            side="buy"
            ready={total <= desk.cashUsd}
            busy={busy}
            onConfirm={() => void mint()}
            onClose={shut}
          />
        ) : null
      }
    >
      <Hero figure={usdFull(one.mintUsd)} under={<span className={s.flat}>{stage === "out" ? "Mint price" : "To mint one"}</span>} stat={(stage === "out" ? one.supply : left).toLocaleString("en-US")} label={stage === "out" ? "Minted" : "Left to mint"}>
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
              <b>{one.minted.toLocaleString("en-US")}</b> of {one.supply.toLocaleString("en-US")} minted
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
        <p className={m.about}>{one.about}</p>
        {one.mine.length > 0 ? <Pieces title="Yours" one={one} numbers={one.mine} /> : null}
        {next > 0 ? <Pieces title="Newest pieces" one={one} numbers={Array.from({ length: next }, (_, i) => one.minted - i)} /> : null}
      </div>
    </ItemPage>
  );
}

function Pieces({ title, one, numbers }: { title: string; one: Collection; numbers: readonly number[] }) {
  return (
    <section aria-label={title}>
      <p className={m.label} style={{ marginBottom: 8 }}>
        {title}
      </p>
      <div className={m.pieces}>
        {numbers.map((n) => (
          <span key={n} className={m.piece}>
            <Art face={pieceFace(one.face, n)} />
            <span className={m.pieceNo}>{pieceNo(n)}</span>
          </span>
        ))}
      </div>
    </section>
  );
}
