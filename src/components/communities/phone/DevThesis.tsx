"use client";

// What a coin's dev says of it: what they wrote when they launched it, and every thesis of theirs
// on it since. Nobody else's are here: the token page has those.

import { useMemo } from "react";
import { useNow } from "@/components/diamonds/phone/parts";
import { usdCompact, usdPrice } from "@/components/token/phone/phoneTokenMath";
import { age } from "@/components/token/phone/tabMath";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { thesesUrl } from "@/components/token/phone/tabToken";
import { Words } from "@/components/token/phone/ThesisTab";
import { useRead } from "@/components/token/phone/useRead";
import type { TokenThesesAnswer, TokenThesis } from "@/lib/thesis/tokenTheses";
import s from "./community.module.css";
import type { Asked } from "./useCoinHolders";
import { useMadeLists } from "./useMadeLists";

const calledAt = (t: TokenThesis): string => (t.entryCapUsd !== null ? `Called at ${usdCompact(t.entryCapUsd)} MC` : t.entryUsd !== null ? `Called at ${usdPrice(t.entryUsd)}` : "Called");

export function DevThesis({ coin, token }: Asked) {
  const now = useNow();
  const by = coin.creator.isReal ? coin.creator.handle : null;
  const made = useMadeLists(coin);
  const read = useRead<Partial<TokenThesesAnswer>>(by ? thesesUrl(token) : null);
  const theirs = useMemo(() => read.data?.theses?.filter((t) => t.text.trim() && t.author.handle.toLowerCase() === by?.toLowerCase()), [read.data, by]);
  const calls = made?.calls ?? theirs ?? [];
  const words = coin.description?.trim();
  const lost = by !== null && !coin.made && !read.loading && !theirs;
  if (!words && calls.length === 0) {
    if (lost) return <ReadAgain onAgain={read.reload} />;
    return read.loading ? <WaitingRows rows={3} /> : <EmptyList words="The dev hasn't written a thesis yet" />;
  }
  return (
    <div className={s.said}>
      {words ? (
        <section>
          <h2>{by ? `@${by}'s thesis` : "The dev's thesis"}</h2>
          <Words text={words} />
        </section>
      ) : null}
      {calls.map((c) => (
        <section key={c.id}>
          <h2>
            {calledAt(c)}
            {now > 0 ? <span>{age(c.at, now)}</span> : null}
          </h2>
          <Words text={c.text} />
        </section>
      ))}
      {lost ? <ReadAgain onAgain={read.reload} /> : null}
    </div>
  );
}
