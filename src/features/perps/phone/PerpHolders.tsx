"use client";

// A perps market's Holders tab: the token page's (token/phone/HoldersTab), of
// the Sigma members with a trade open in the market, each with "x10 LONG" or
// "x5 SHORT" beside the name, and of those who have closed one. The switch, the
// money sign and Open / Closed are the page's own.
//
// THE ROW IS THE FOUNDER'S REFERENCE (2026-12-26, FOMO's own perps holders:
// "Let's use this for our reference"): what the trade is worth, the dollars it
// is up or down under that, and what they have said about it hanging from their
// picture. NOBODY'S MARGIN is in it, nor the percent that is counted on it
// ("What I don't want is for others to see ppls margin metrics").
//
// A holder's figures are their account's as it was read, carried to now by how
// far the market has moved since. A closed trade's gain is of its whole size.
//
// SAMPLES, with the viewer's Demo switch on and nobody real in the list: the
// page's own rule, and with no badge.

import { useMemo } from "react";
import { HolderRow, ThesisBlock } from "@/components/token/phone/HolderRow";
import { ClosedList, HoldersControls } from "@/components/token/phone/HoldersParts";
import { useHolderWords } from "@/components/token/phone/HoldersTab";
import p from "@/components/token/phone/phoneToken.module.css";
import { SAMPLE_HANDLES, usdPrice } from "@/components/token/phone/phoneTokenMath";
import { useSampleFollows } from "@/components/token/phone/sampleFollows";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { sampleClosed, samplePerp } from "@/components/token/phone/tabSamples";
import type { TabBodies } from "@/components/token/phone/TokenTabs";
import { useAtRead, useRead } from "@/components/token/phone/useRead";
import type { ClosedHolder } from "@/lib/holders/types";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import type { PerpHoldersAnswer, PerpWay } from "../holders";
import { SideChip } from "./PerpParts";
import { profitAt, signOf } from "./perpMath";

const EVERY_MS = 60_000;
const SAMPLE_ROWS = 20;

interface Row {
  key: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  side: PerpWay;
  leverage: number;
  coins: number;
  entryUsd: number;
  /** What the market is at now, on the network the trade is on. */
  priceUsd: number;
  words: TokenThesis | undefined;
}

export function PerpHolders({
  coin,
  priceNow,
  priceAtOpen,
  maxLeverage,
  tools,
}: {
  coin: string;
  priceNow: number;
  priceAtOpen: number;
  maxLeverage: number;
  tools: TabBodies;
}) {
  const { following, onFollowing, book, onBook, demo, opened, now, on, onMarket } = tools;
  const query = new URLSearchParams({ coin, who: following ? "following" : "everyone", book });
  const read = useRead<PerpHoldersAnswer>(`/api/perps/holders?${query}`, book === "open" ? EVERY_MS : 0);
  const priceAtRead = useAtRead(read.data, priceNow);
  const moved = priceAtRead !== null && priceAtRead > 0 ? priceNow / priceAtRead : 1;

  const none = (book === "open" ? read.data?.open : read.data?.closed)?.length === 0 || read.status === 401;
  const sample = demo && !read.loading && !read.failed && none;
  const follows = useSampleFollows();
  const words = useHolderWords(tools.theses, coin, opened);

  const rows: Row[] = [];
  if (book === "open" && sample) {
    for (let i = 0; i < SAMPLE_ROWS; i += 1) {
      const handle = SAMPLE_HANDLES[i % SAMPLE_HANDLES.length];
      if (following && !follows(handle)) continue;
      rows.push({
        ...samplePerp(coin, i, priceAtOpen, maxLeverage),
        key: `demo-holder-${i}`,
        name: `@${handle}`,
        handle: null,
        avatarUrl: null,
        priceUsd: priceNow,
        words: words.ofSample(handle, i),
      });
    }
  } else if (book === "open") {
    for (const h of read.data?.open ?? []) rows.push({ ...h, name: `@${h.handle}`, priceUsd: h.markUsd * moved, words: words.ofMember(h.handle) });
  }

  // The list of closed trades is a token's: a figure bought at and one sold at.
  // A short's are the other way round, so the one it got out at is turned over
  // its entry.
  const closed = useMemo<{ rows: ClosedHolder[]; side: ReadonlyMap<string, PerpWay> }>(() => {
    if (book !== "closed") return { rows: [], side: new Map() };
    if (sample) {
      const made = sampleClosed(coin, 1, opened, [1.008, 0.11]);
      return { rows: made, side: new Map(made.map((r, i) => [r.key, samplePerp(coin, 40 + i, 1, maxLeverage).side])) };
    }
    const real = read.data?.closed ?? [];
    return {
      rows: real.map((c) => ({
        key: c.key,
        owner: null,
        handle: c.handle,
        name: c.name,
        avatarUrl: c.avatarUrl,
        tokens: c.coins,
        entryRatio: c.entryUsd,
        exitRatio: c.side === "long" ? c.exitUsd : 2 * c.entryUsd - c.exitUsd,
        closedAt: c.closedAt,
      })),
      side: new Map(real.map((c) => [c.key, c.side])),
    };
  }, [book, sample, coin, opened, maxLeverage, read.data]);
  const sold = sample && following ? closed.rows.filter((r) => r.handle && follows(r.handle)) : closed.rows;

  const nobody =
    book === "open"
      ? following
        ? "No one you follow is holding"
        : "No one on Sigma is holding yet"
      : following
        ? "No one you follow has closed a trade"
        : "No closed trades to show yet";
  const list = read.failed ? (
    <ReadAgain onAgain={read.reload} />
  ) : read.loading ? (
    <WaitingRows />
  ) : !sample && read.status === 401 ? (
    <EmptyList words="Sign in to see this" />
  ) : book === "closed" ? (
    sold.length > 0 ? (
      <ClosedList rows={sold} priceAtRead={1} chip={(row) => <SideChip side={closed.side.get(row.key) ?? "long"} />} />
    ) : (
      <EmptyList words={nobody} />
    )
  ) : rows.length > 0 ? (
    <div className={p.list}>
      {rows.map((r) => (
        <HolderRow
          key={r.key}
          name={r.name}
          handle={r.handle}
          avatarUrl={r.avatarUrl}
          chip={<SideChip side={r.side} leverage={r.leverage} />}
          entry={usdPrice(r.entryUsd)}
          valueUsd={r.coins * r.priceUsd}
          gainUsd={profitAt(signOf(r.side) * r.coins, r.entryUsd, r.priceUsd)}
        >
          {r.words ? <ThesisBlock t={r.words} now={now} on={on} /> : null}
        </HolderRow>
      ))}
    </div>
  ) : (
    <EmptyList words={nobody} />
  );

  return (
    <>
      <HoldersControls following={following} onFollowing={onFollowing} book={book} onBook={onBook} onMarket={onMarket} />
      {list}
    </>
  );
}
