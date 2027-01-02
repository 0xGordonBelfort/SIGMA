"use client";

// My Frats: the crews the reader is in. A tap opens the frat's own room, where they talk; with
// none yet, the way to make one.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { useNow } from "@/components/diamonds/phone/parts";
import { opening } from "@/components/frats/phone/place";
import { lastInSample } from "@/components/frats/phone/sampleTalk";
import type { FratMark, FratRow } from "@/components/leaderboard/phone/board";
import type { BoardSamples } from "@/components/leaderboard/phone/samples";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyList } from "@/components/ui/EmptyList";
import { isNew } from "@/lib/frats/seen";
import { fetchMyFrats } from "@/lib/frats/store";
import { cn } from "@/lib/utils";
import { ago } from "./alerts";
import a from "./alerts.module.css";

interface Mine {
  mark: FratMark;
  members: FratRow["members"];
  /** The last thing said there. */
  last: { who: string; words: string; at: number; unread: boolean } | null;
  /** Where nothing has been said, how long it is there says where it stands. */
  since: number;
}

const DAY = 86_400_000;

export function MyFrats({ made, onCreate, turn }: { /** Null while the samples are made. */ made: BoardSamples | null; onCreate: () => void; /** One more, and they are read again. */ turn: number }) {
  const now = useNow();
  const [opened] = useState(() => Date.now());
  const [real, setReal] = useState<readonly Mine[] | null>(null);
  const [lost, setLost] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    void fetchMyFrats().then((mine) => {
      if (!live) return;
      setLost(mine === null);
      if (!mine) return setReal((was) => was ?? []);
      setReal(
        mine.map((f) => ({
          mark: { id: f.id, name: f.name, imageUrl: f.imageUrl ?? null, artSeed: f.artSeed, motif: f.motif, hue: f.hue },
          members: f.members.map((m) => ({ handle: m.handle, name: m.displayName, avatarUrl: m.avatarUrl })),
          last: f.last && { who: f.last.mine ? "You" : f.last.by, words: f.last.words || "Picture", at: Date.parse(f.last.at), unread: isNew(f.id, f.last) },
          since: opened - f.ageDays * DAY,
        }))
      );
    });
    return () => void (live = false);
  }, [turn, again, opened]);
  const rows = useMemo(() => {
    if (!real || !made) return null;
    const samples = made.frats.flatMap((f): Mine[] => {
      const last = lastInSample(f.mark.id, f.members[0]?.name ?? "", opened);
      return last ? [{ mark: f.mark, members: f.members, last, since: last.at }] : [];
    });
    const newest = (x: Mine, y: Mine) => (y.last?.at ?? y.since) - (x.last?.at ?? x.since);
    return [...[...real].sort(newest), ...samples.sort(newest)];
  }, [real, made, opened]);
  return (
    <div className={cn(a.list, a.frats)} role="tabpanel" aria-label="My Frats">
      {!rows ? (
        <WaitingRows rows={4} />
      ) : rows.length === 0 && lost ? (
        <ReadAgain
          onAgain={() => {
            setReal(null);
            setAgain((n) => n + 1);
          }}
        />
      ) : rows.length === 0 ? (
        <EmptyList words="You're not in a frat yet" action={{ label: "Create a frat", icon: <Plus size={17} strokeWidth={2.4} aria-hidden="true" />, onClick: onCreate }} />
      ) : (
        <>
          <ol className={a.rows}>
            {rows.map((row) => (
              <li key={row.mark.id} className={cn(a.row, a.talk)}>
                <Link href={`/sq/${encodeURIComponent(row.mark.id)}`} className={a.hit} aria-label={`Open ${row.mark.name}`} onClick={() => opening(row.mark.id)} />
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
                        <Avatar src={m.avatarUrl} alt={m.handle} size={20} className="!rounded-[6px]" />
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
