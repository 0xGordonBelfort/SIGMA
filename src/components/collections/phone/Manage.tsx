"use client";

// What whoever made a collection does with it, in a drawer over its page: the desktop's own
// panels (collections/), drawn for a phone.

import { useState } from "react";
import dynamic from "next/dynamic";
import { CollectionChainPanel, type ToolDone } from "@/components/collections/CollectionChainPanel";
import { CollectionRenderPanel } from "@/components/collections/CollectionRenderPanel";
import { CollectionTraitsPanel } from "@/components/collections/CollectionTraitsPanel";
import { EvmCollectionChainPanel } from "@/components/collections/EvmCollectionChainPanel";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import type { CollectionVM } from "@/lib/collections/types";
import { toast } from "@/lib/ui/toast";
import { EvmToolsView, SolanaToolsView } from "./ChainTools";
import { LayerToolsView, PictureToolsView } from "./LayerTools";
import type { Made } from "./made";
import s from "./manage.module.css";

const PracticeTools = dynamic(() => import("./PracticeTools").then((it) => it.PracticeTools), { ssr: false });

const SAID: Partial<Record<ToolDone, string>> = {
  create: "It's created",
  enable: "Anybody can mint it now",
  mint: "Minted. It's in your wallet.",
  claim: "Claimed. It's in your wallet.",
};

const whenOf = ({ status }: CollectionVM) => (status === "UPCOMING" ? "soon" : status === "LIVE" ? "live" : "over");

export interface ManageProps {
  row: CollectionVM;
  made: Made | null;
  /** It is to be read again. */
  onChanged: () => void;
  onClose: () => void;
}

export function Manage({ row, made, onChanged, onClose }: ManageProps) {
  const keyboard = useKeyboardRoom();
  /** How often the pieces have been made while this is open: their pictures are asked about again. */
  const [pools, setPools] = useState(0);
  const onDone = (what: ToolDone) => {
    const words = SAID[what];
    if (words) toast(words);
    if (what === "generate") setPools((n) => n + 1);
    onChanged();
  };
  const { id, name, chain = null, royaltyBps = 0, minted, supply } = row;
  return (
    <TallSheet label="Manage" room={keyboard} over={<h2 className={people.title}>Manage</h2>} onClose={onClose}>
      <div className={s.tools}>
        {made ? (
          <PracticeTools row={row} made={made} onDone={onDone} />
        ) : (
          <>
            <CollectionChainPanel
              collectionId={id}
              {...{ name, chain, royaltyBps, minted, supply, onDone }}
              onChain={!!row.onChain}
              collectionMint={row.collectionMint ?? null}
              publicMint={!!row.publicMint}
              when={whenOf(row)}
              view={SolanaToolsView}
            />
            <EvmCollectionChainPanel collectionId={id} {...{ chain, royaltyBps, onDone }} onChain={!!row.onChain} contractAddress={row.contractAddress ?? null} view={EvmToolsView} />
            <CollectionTraitsPanel collectionId={id} supply={supply} view={LayerToolsView} onGenerated={() => onDone("generate")} />
            <CollectionRenderPanel key={pools} collectionId={id} view={PictureToolsView} />
          </>
        )}
      </div>
    </TallSheet>
  );
}
