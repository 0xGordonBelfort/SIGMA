"use client";

// The owner's tools on a practice run: the same drawings, acting on nothing but themselves.

import { useEffect, useRef, useState } from "react";
import type { ToolDone } from "@/components/collections/CollectionChainPanel";
import type { CollectionVM } from "@/lib/collections/types";
import { EvmToolsView, RoyaltyView, SolanaToolsView } from "./ChainTools";
import { LayerToolsView, PictureToolsView } from "./LayerTools";
import type { Made } from "./made";
import { practiceLayers } from "./samples";

const nothing = () => {};

export function PracticeTools({ row, made, onDone }: { row: CollectionVM; made: Made; onDone: (what: ToolDone) => void }) {
  const live = !!row.onChain;
  const [busy, setBusy] = useState<string | null>(null);
  const [owed, setOwed] = useState(row.minted > 0 ? 312.4 : 0);
  const [layers, setLayers] = useState(practiceLayers);
  const [dirty, setDirty] = useState(false);
  const [pictures, setPictures] = useState(row.minted > 0 ? Math.round(row.supply * 0.62) : 0);
  const [running, setRunning] = useState(row.minted > 0);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const act = (what: string, then: () => void) => () => {
    setBusy(what);
    timer.current = window.setTimeout(() => {
      setBusy(null);
      then();
    }, 1100);
  };
  useEffect(() => {
    if (!running) return;
    const turn = window.setInterval(() => setPictures((n) => Math.min(row.supply, n + Math.ceil(row.supply / 60))), 400);
    return () => window.clearInterval(turn);
  }, [running, row.supply]);
  const done = (what: ToolDone, next: Partial<CollectionVM>) => {
    made.change(next);
    onDone(what);
  };
  const claim = act("claim", () => {
    setOwed(0);
    onDone("claim");
  });
  const create = act("create", () => done("create", { onChain: true }));
  const combos = layers.reduce((n, l) => n * (l.values.length + (l.required ? 0 : 1)), layers.length ? 1 : 0);
  return (
    <>
      {row.chain === "SOLANA" ? (
        <SolanaToolsView
          live={live}
          soldOut={row.minted >= row.supply}
          publicMint={!!row.publicMint}
          when={row.status === "UPCOMING" ? "soon" : row.status === "LIVE" ? "live" : "over"}
          minted={row.minted}
          royaltyBps={row.royaltyBps ?? 0}
          collectionMint={null}
          busy={busy === "create" || busy === "mint" || busy === "enable" ? busy : null}
          error={null}
          onCreate={create}
          onOpen={act("enable", () => done("enable", { publicMint: true }))}
          onMint={act("mint", () => done("mint", { minted: row.minted + 1 }))}
          royalties={<RoyaltyView usd={owed} some={owed > 0} stranger={false} loading={false} busy={busy === "claim"} error={null} onClaim={claim} onAgain={nothing} />}
        />
      ) : (
        <EvmToolsView
          network={row.chain === "ETHEREUM" ? "ethereum" : "robinhood"}
          live={live}
          pending={false}
          royaltyBps={row.royaltyBps ?? 0}
          usd={owed}
          some={owed > 0}
          busy={busy === "create" ? "deploy" : busy === "claim" ? "claim" : null}
          error={null}
          onCreate={create}
          onClaim={claim}
        />
      )}
      <LayerToolsView
        layers={layers}
        supply={row.supply}
        generated={made.generated ? row.supply : 0}
        combos={combos}
        dirty={dirty}
        namesOk={layers.every((l) => l.name.trim() && l.values.length > 0 && l.values.every((v) => v.name.trim()))}
        busy={busy === "save" || busy === "generate" ? busy : null}
        error={null}
        edit={(fn) => {
          setLayers(fn(layers.map((l) => ({ ...l, values: [...l.values] }))));
          setDirty(true);
        }}
        addImages={nothing}
        onSave={act("save", () => setDirty(false))}
        onGenerate={act("generate", () => {
          made.generate();
          onDone("generate");
        })}
        onAgain={nothing}
      />
      {made.generated ? (
        <PictureToolsView
          total={row.supply}
          rendered={pictures}
          percent={Math.floor((pictures / row.supply) * 100)}
          done={pictures >= row.supply}
          running={running}
          failed={false}
          busy={false}
          error={null}
          onStart={() => setRunning(true)}
          onStop={() => setRunning(false)}
        />
      ) : null}
    </>
  );
}
