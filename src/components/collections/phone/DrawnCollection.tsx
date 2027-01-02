"use client";

// A collection's page where nothing on it is sent anywhere: a practice run's, and one of the
// Demo switch's samples. Fetched only for those (OneCollection).

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CollectionPage } from "@/components/diamonds/phone/CollectionPage";
import { stageOf } from "@/components/diamonds/phone/Collections";
import type { CollectionDesk } from "@/components/diamonds/phone/desk";
import { collectionOf } from "@/components/diamonds/phone/realCollections";
import { pieceOf } from "@/components/diamonds/phone/samples";
import { useSampleDesk } from "@/components/diamonds/phone/samplesDesk";
import type { Piece } from "@/components/diamonds/phone/types";
import { Lost } from "./Lost";
import type { Made } from "./made";
import type { OnePage } from "./OneCollection";
import { lookOf, practiceMinters, practicePieces, practiceRow } from "./samples";

const NOTHING = {};

export function DrawnCollection({ row, mint, practice, ...page }: OnePage & { practice: boolean }) {
  const as = lookOf(useSearchParams().get("as"));
  const [vm, setVm] = useState(() => (practice ? practiceRow(row, as, page.now) : { ...row, description: null }));
  const [mine, setMine] = useState<readonly Piece[]>(() => (practice && as === "mine" ? [1211, 804, 77].map(pieceOf) : []));
  const [generated, setGenerated] = useState(vm.minted > 0);
  const sample = useSampleDesk(page.now, NOTHING);
  const one = { ...collectionOf({ ...vm, category: row.category }, null, mine), ...(vm.demo && vm.mintPriceUsd == null ? { mintUsd: null } : null) };
  const made = useMemo<Made | null>(
    () =>
      practice
        ? {
            pieces: (skip, take) => practicePieces(vm, generated, skip, take),
            minters: practiceMinters(vm.minted),
            change: (next) => setVm((was) => ({ ...was, ...next })),
            generated,
            generate: () => setGenerated(true),
          }
        : null,
    [practice, vm, generated]
  );
  const desk: CollectionDesk = {
    money: sample.money,
    mint: async (what, many, next) => {
      const got = await sample.mint(what, many, next);
      if (got) {
        const last = vm.minted + got.count;
        setMine((was) => [...Array.from({ length: got.count }, (_, i) => pieceOf(last - i)), ...was]);
        setVm((was) => ({ ...was, minted: last }));
      }
      return got;
    },
  };
  if (as === "lost") return <Lost onAgain={page.onChanged} onClose={page.onClose} />;
  return <CollectionPage {...page} one={one} desk={desk} made={made} first={mint && stageOf(one, page.now) === "live" && (one.real?.mintable ?? true) ? "pad" : null} />;
}
