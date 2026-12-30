"use client";

// Traders: whoever made the most over a day, a week, a month and all of it, on the founder's
// picture of 2026-12-30. A tap on anybody brings up their drawer (profile/phone/openPerson).

import Link from "next/link";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { WorthRange } from "@/components/profile/phone/worthMath";
import { useSampleFollows } from "@/components/token/phone/sampleFollows";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { PickSheet } from "@/components/token/phone/TabSheets";
import { cn } from "@/lib/utils";
import { ranked, type TraderRow } from "./board";
import b from "./board.module.css";
import { Face, FilterButton, Follow, Gain, Holds, Names, Rank, Windows, YourRank } from "./parts";
import type { BoardRead } from "./useBoard";

type Whose = "everyone" | "following";
const WHOSE: readonly { key: Whose; label: string }[] = [
  { key: "everyone", label: "Everyone" },
  { key: "following", label: "Following" },
];
/** As many as a board has. */
const MOST = 50;

export function Traders({ read, me }: { read: BoardRead<readonly TraderRow[]>; /** The reader's own account. */ me: string | null }) {
  const [over, setOver] = useState<WorthRange>("24h");
  const [whose, setWhose] = useState<Whose>("everyone");
  const [picking, setPicking] = useState(false);
  const samples = useSampleFollows();
  const all = useMemo(() => (read.data ? ranked(read.data, (r) => r.gain[over], (r) => r.who.username).map((row, i) => ({ row, place: i + 1 })) : null), [read.data, over]);
  const mine = all?.find((r) => r.row.who.id === me);
  const rows = all?.filter(({ row: { who } }) => whose === "everyone" || (who.sample ? samples(who.username) : who.follows === true)).slice(0, MOST);
  return (
    <>
      <Windows value={over} onPick={setOver} end={<FilterButton on={whose !== "everyone"} label={`Whose: ${WHOSE.find((w) => w.key === whose)?.label}`} onClick={() => setPicking(true)} />} />
      {mine ? <YourRank who={mine.row.who} place={mine.place} figure={<Gain usd={mine.row.gain[over]} />} /> : null}
      <div className={b.list}>
        {!rows ? (
          read.failed ? (
            <ReadAgain onAgain={read.again} />
          ) : (
            <WaitingRows rows={7} />
          )
        ) : rows.length === 0 ? (
          <EmptyList words={whose === "following" ? "Nobody you follow is here yet" : "Nobody is here yet"} />
        ) : (
          <ol className={b.rows}>
            {rows.map(({ row, place }) => (
              <li key={row.who.id} className={b.row}>
                <Rank place={place} />
                <Face who={row.who} size={40} />
                <span className={b.who}>
                  <Names who={row.who} />
                  {row.who.id === me ? <span className={cn("block", b.alone)}>You</span> : <Follow who={row.who} />}
                </span>
                <span className={b.right}>
                  <Gain usd={row.gain[over]} />
                  <Holds of={row.holds} more={row.more} />
                </span>
                <Link href={`/profile/${row.who.username}`} className={b.hit} aria-label={`Open @${row.who.username}'s profile`} />
              </li>
            ))}
          </ol>
        )}
      </div>
      {picking
        ? createPortal(
            <>
              <PickSheet title="Show" options={WHOSE} value={whose} onPick={setWhose} onClose={() => setPicking(false)} />
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </>
  );
}
