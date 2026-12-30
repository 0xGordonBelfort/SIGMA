"use client";

// My Frats: the crews the reader is in. A tap opens the frat's own room, where they talk; with
// none yet, the way to make one.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { useNow } from "@/components/diamonds/phone/parts";
import type { FratMark, FratRow } from "@/components/leaderboard/phone/board";
import type { BoardSamples } from "@/components/leaderboard/phone/samples";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyList } from "@/components/ui/EmptyList";
import { fetchServerFrats } from "@/lib/frats/store";
import { cn } from "@/lib/utils";
import { ago } from "./alerts";
import a from "./alerts.module.css";

interface Mine {
  mark: FratMark;
  members: FratRow["members"];
  /** The last thing said there. */
  last: { who: string; words: string; at: number; unread: boolean } | null;
  href: string;
}

const MIN = 60_000;
/** What is being said in the Demo switch's frats. */
const TALK: Readonly<Record<string, readonly [words: string, min: number, unread: boolean]>> = {
  "sq-nightshift": ["adding here, out if it loses the low", 6, true],
  "sq-galleyclub": ["dinner is served, look at the 4h", 48, true],
  "sq-sundaycandles": ["confession: I longed the top again", 340, false],
};

export function MyFrats({ made, onCreate, turn }: { /** Null while the samples are made. */ made: BoardSamples | null; onCreate: () => void; /** One more, and they are read again. */ turn: number }) {
  const now = useNow();
  const [opened] = useState(() => Date.now());
  const [real, setReal] = useState<readonly Mine[] | null>(null);
  useEffect(() => {
    let live = true;
    void fetchServerFrats({ mine: true }).then((mine) => {
      if (!live) return;
      setReal(
        mine.map((f) => ({
          mark: { id: f.id, name: f.name, imageUrl: f.imageUrl ?? null, artSeed: f.artSeed, motif: f.motif, hue: f.hue },
          members: f.members.map((m) => ({ handle: m.handle, name: m.displayName, avatarUrl: m.avatarUrl })),
          last: null,
          href: `/sq/${encodeURIComponent(f.id)}`,
        }))
      );
    });
    return () => void (live = false);
  }, [turn]);
  const rows = useMemo(() => {
    if (!real || !made) return null;
    const samples = made.frats.flatMap((f): Mine[] => {
      const said = TALK[f.mark.id];
      return said ? [{ mark: f.mark, members: f.members, last: { who: f.members[0]?.name ?? "", words: said[0], at: opened - said[1] * MIN, unread: said[2] }, href: `/sq/${encodeURIComponent(f.mark.id)}/profile` }] : [];
    });
    return [...real, ...samples.sort((x, y) => (y.last?.at ?? 0) - (x.last?.at ?? 0))];
  }, [real, made, opened]);
  return (
    <div className={cn(a.list, a.frats)} role="tabpanel" aria-label="My Frats">
      {!rows ? (
        <WaitingRows rows={4} />
      ) : rows.length === 0 ? (
        <EmptyList words="You're not in a frat yet" action={{ label: "Create a frat", icon: <Plus size={17} strokeWidth={2.4} aria-hidden="true" />, onClick: onCreate }} />
      ) : (
        <>
          <ol className={a.rows}>
            {rows.map((row) => (
              <li key={row.mark.id} className={cn(a.row, a.talk)}>
                <Link href={row.href} className={a.hit} aria-label={`Open ${row.mark.name}`} />
                <span className={cn(a.pic, a.fratPic)}>
                  <CommunityArt ticker={row.mark.artSeed} motif={row.mark.motif} hue={row.mark.hue} imageUrl={row.mark.imageUrl} tag="tile" />
                </span>
                <span className={a.words}>
                  <span className={a.nameLine}>
                    <b>{row.mark.name}</b>
                  </span>
                  <span className={cn(a.under, row.last?.unread && a.new)}>{row.last ? `${row.last.who}: ${row.last.words}` : `${countCompact(row.members.length)} ${row.members.length === 1 ? "member" : "members"}`}</span>
                </span>
                <span className={a.right}>
                  {row.last ? (
                    <span className={a.when}>
                      {row.last.unread ? <span className={a.dot} role="img" aria-label="New" /> : null}
                      {now === 0 ? "" : ago(row.last.at, now)}
                    </span>
                  ) : null}
                  <span className={a.crew} aria-hidden="true">
                    {row.members.slice(0, 3).map((m) => (
                      <span key={m.handle}>
                        <Avatar src={m.avatarUrl} alt="" size={20} className="!rounded-[6px]" />
                      </span>
                    ))}
                    {row.members.length > 3 ? <i>{row.members.length - 3}+</i> : null}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          <button type="button" className={a.more} onClick={onCreate}>
            <Plus size={18} strokeWidth={2.4} aria-hidden="true" />
            Create a frat
          </button>
        </>
      )}
    </div>
  );
}
