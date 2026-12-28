"use client";

// What is in the reader's wallet, as rows to pick from: what a Super Chat is paid with, and
// what is sent from a profile.

import { Fragment } from "react";
import { ArtTile, GemTile } from "@/components/diamonds/phone/parts";
import { SideArt } from "@/components/pools/phone/parts";
import p from "@/components/pools/phone/pools.module.css";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { cn } from "@/lib/utils";
import { hasText, payName, type Pay } from "./purse";
import s from "./purse.module.css";

const corner = (size: number) => Math.round(size * 0.22);

export function PayArt({ of, size }: { of: Pay; size: number }) {
  if (of.kind === "cash") return <SideArt side={{ kind: "cash" }} size={size} />;
  if (of.kind === "points")
    return (
      <span className={s.points} style={{ width: size, height: size, borderRadius: corner(size) }} aria-hidden="true">
        <DiamondGlyph size={Math.round(size * 0.56)} />
      </span>
    );
  if (of.kind === "token") return <ThesisAssetArt name={of.name} ticker={of.ticker} imageUrl={of.imageUrl} chain={of.chain} assetClass={of.assetClass} size={size} plate={Math.round(size * 0.42)} radius={corner(size)} />;
  if (of.tier) return <GemTile tier={of.tier} size={size} />;
  return of.face || of.imageUrl ? <ArtTile face={of.face!} imageUrl={of.imageUrl} chain={of.chain} size={size} /> : null;
}

const HEADS: Partial<Record<Pay["kind"], string>> = { token: "Tokens", nft: "NFTs" };

export function PurseRows({ purse, onPick }: { purse: readonly Pay[]; onPick: (pay: Pay) => void }) {
  return (
    <div>
      {purse.map((pay, i) => {
        const head = pay.kind === purse[i - 1]?.kind ? undefined : HEADS[pay.kind];
        const under = pay.kind === "token" ? pay.name : pay.kind === "nft" && pay.floorUsd !== null ? `Floor ${usdFull(pay.floorUsd)}` : null;
        return (
          <Fragment key={pay.key}>
            {head ? <h3 className={s.head}>{head}</h3> : null}
            <button type="button" className={cn(p.row, s.row)} onClick={() => onPick(pay)}>
              <PayArt of={pay} size={42} />
              <span className={p.rowWords}>
                <span className={p.rowName}>{payName(pay)}</span>
                {under ? <span className={p.rowUnder}>{under}</span> : null}
              </span>
              {pay.kind === "nft" ? null : (
                <span className={p.rowRight}>
                  <span className={p.rowFigure}>{hasText(pay)}</span>
                </span>
              )}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
