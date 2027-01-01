"use client";

// A collection's page by its own address on a phone (/collections/<slug>, its /mint, and
// /diamonds/collection/<slug>): the page the marketplace opens over its list, by itself, for
// every collection there is: one that is on no network yet, which the marketplace does not
// have, among them. Whoever made it comes here from the create page, for its tools.

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { BoughtScreen, type BoughtNow } from "@/components/diamonds/phone/Bought";
import { CollectionPage } from "@/components/diamonds/phone/CollectionPage";
import { stageOf } from "@/components/diamonds/phone/Collections";
import { useNow } from "@/components/diamonds/phone/parts";
import { useRealCollection, type CollectionRow } from "@/components/diamonds/phone/realCollections";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { practiceOn } from "@/components/token/phone/practice";
import { PhoneWait } from "@/components/ui/PhoneWait";
import { Lost } from "./Lost";

const DrawnCollection = dynamic(() => import("./DrawnCollection").then((it) => it.DrawnCollection), { ssr: false, loading: PhoneWait });

/** What either kind of page is given. */
export interface OnePage {
  row: CollectionRow;
  /** Its address asks to mint it. */
  mint: boolean;
  now: number;
  onBought: (now: BoughtNow) => void;
  /** The server is to send its row again. */
  onChanged: () => void;
  onClose: () => void;
}

/** `row`: null where the server could not read it. */
export function OneCollection({ row, mint = false }: { row: CollectionRow | null; mint?: boolean }) {
  const now = useNow();
  const router = useRouter();
  const [bought, setBought] = useState<BoughtNow | null>(null);
  const over = useCallback(() => setBought(null), []);
  const close = useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.replace("/diamonds?tab=collections");
  }, [router]);
  const again = useCallback(() => router.refresh(), [router]);
  const page = { mint, now, onBought: setBought, onChanged: again, onClose: close };
  const practice = now !== 0 && practiceOn();
  return (
    <>
      <PhoneGround />
      {!row ? (
        <Lost onAgain={again} onClose={close} />
      ) : now === 0 ? (
        <PhoneWait />
      ) : row.demo || practice ? (
        <DrawnCollection row={row} practice={practice} {...page} />
      ) : (
        <Real row={row} {...page} />
      )}
      {bought ? <BoughtScreen now={bought} onSell={over} onClose={over} /> : null}
    </>
  );
}

function Real({ row, mint, ...page }: OnePage) {
  const { one, desk } = useRealCollection(row, page.onChanged);
  return <CollectionPage {...page} one={one} desk={desk} first={mint && stageOf(one, page.now) === "live" && one.real?.mintable ? "pad" : null} />;
}
