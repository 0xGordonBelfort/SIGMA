"use client";

// The owner's first tools, as a phone's drawer has them: putting a collection on its network,
// opening it to buyers, and claiming what it has brought in. What they stand on and what they
// do is the desktop's panels' (collections/CollectionChainPanel, EvmCollectionChainPanel).

import type { ReactNode } from "react";
import { RoyaltiesBlock, type RoyaltyTools, type SolanaTools } from "@/components/collections/CollectionChainPanel";
import type { EvmTools } from "@/components/collections/EvmCollectionChainPanel";
import { pieceNo } from "@/components/diamonds/phone/pieceFace";
import { DASH } from "@/components/pools/phone/parts";
import { usdFull } from "@/components/token/phone/phoneTokenMath";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import s from "./manage.module.css";
import { plain } from "./words";

export function Tool({ name, line, error, children }: { name: string; line?: ReactNode; error?: string | null; children?: ReactNode }) {
  return (
    <section className={s.tool} aria-label={name}>
      <h3 className={s.name}>{name}</h3>
      {line ? <p className={s.line}>{line}</p> : null}
      {children}
      {error ? (
        <p className={s.no} role="alert">
          {plain(error)}
        </p>
      ) : null}
    </section>
  );
}

/** One thing it does, in one slide. `free`: none of the others is on its way. */
export function Act({ label, doing, busy, free, onConfirm }: { label: string; doing: string; busy: boolean; free: boolean; onConfirm: () => void }) {
  return (
    <div className={s.act}>
      <SlideToConfirm label={busy ? doing : label} side="buy" ready={free} busy={busy} onConfirm={onConfirm} />
    </div>
  );
}

const OPEN = { soon: "Open to everybody when it starts", live: "Open to everybody", over: "It has ended for buyers" } as const;
const royaltyWords = (bps: number) => (bps > 0 ? `your ${bps / 100}% royalty` : "having no royalty");

export function SolanaToolsView({ live, soldOut, publicMint, when, minted, royaltyBps, collectionMint, busy, error, onCreate, onOpen, onMint, onDone, royalties }: SolanaTools & { /** In the place of the real ones. */ royalties?: ReactNode }) {
  const free = busy === null;
  if (!live) {
    return (
      <Tool name="Put it on Solana" line={`After that ${royaltyWords(royaltyBps)} can't be changed.`} error={error}>
        <Act label="Slide to create" doing={"Creating\u2026"} busy={busy === "create"} free={free} onConfirm={onCreate} />
      </Tool>
    );
  }
  return (
    <>
      <Tool name="Minting" line={soldOut ? "All of them are minted" : publicMint ? OPEN[when] : "Only you can mint it now"} error={error}>
        {soldOut || publicMint ? null : <Act label="Slide to open to buyers" doing={"Opening\u2026"} busy={busy === "enable"} free={free} onConfirm={onOpen} />}
        {soldOut ? null : <Act label={`Slide to mint ${pieceNo(minted + 1)}`} doing={"Minting\u2026"} busy={busy === "mint"} free={free} onConfirm={onMint} />}
      </Tool>
      {royalties ?? (collectionMint ? <RoyaltiesBlock collectionMint={collectionMint} view={RoyaltyView} onDone={onDone} /> : null)}
    </>
  );
}

function Claim({ name, usd, some, loading = false, busy, error, onClaim, onAgain }: { name: string; usd: number | null; some: boolean; loading?: boolean; busy: boolean; error: string | null; onClaim: () => void; onAgain?: () => void }) {
  if (error && usd === null && !some) {
    return (
      <Tool name={name} line={plain(error)}>
        {onAgain ? (
          <button type="button" className={s.button} disabled={loading} onClick={onAgain}>
            Try again
          </button>
        ) : null}
      </Tool>
    );
  }
  return (
    <Tool name={name} error={error}>
      <p className={s.figure}>{usd === null ? DASH : usdFull(usd)}</p>
      {some || busy ? <Act label="Slide to claim" doing={"Claiming\u2026"} busy={busy} free={!loading} onConfirm={onClaim} /> : null}
    </Tool>
  );
}

export function RoyaltyView({ stranger, ...claim }: RoyaltyTools) {
  const name = "Resale royalties";
  if (stranger) return <Tool name={name} line="Only the wallet it was created with can claim them." />;
  return <Claim name={name} {...claim} />;
}

export function EvmToolsView({ network, live, pending, royaltyBps, usd, some, busy, error, onCreate, onClaim }: EvmTools) {
  if (live) return <Claim name="Your proceeds" {...{ usd, some, error, onClaim }} busy={busy === "claim"} />;
  const on = network === "robinhood" ? "Robinhood" : "Ethereum";
  if (pending) {
    return (
      <Tool name={`It's on ${on}`} error={error}>
        <button type="button" className={s.button} disabled={busy !== null} onClick={onCreate}>
          {busy ? "Finishing\u2026" : "Finish"}
        </button>
      </Tool>
    );
  }
  return (
    <Tool name={`Put it on ${on}`} line={`After that the price, how many there are and ${royaltyWords(royaltyBps)} can't be changed.`} error={error}>
      <Act label="Slide to create" doing={"Creating\u2026"} busy={busy === "deploy"} free={busy === null} onConfirm={onCreate} />
    </Tool>
  );
}
