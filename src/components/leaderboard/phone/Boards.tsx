"use client";

// Sigma's other boards, under the first tab beside Traders: diamond points, theses, the
// communities of coins, and the posts of a pre-launch. Each is the desktop's own, read from the
// same route, in the rows of this page.

import Link from "next/link";
import type { ReactNode } from "react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import type { UserBadge } from "@/components/org/BadgeIcon";
import { wearing } from "@/components/liveroom/phone/marks";
import { countCompact, pctAbs, usdCompact } from "@/components/token/phone/phoneTokenMath";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { demoExtrasFor } from "@/lib/communities/demo";
import type { CommunityCardVM } from "@/lib/communities/discovery";
import type { XLeaderboardRow } from "@/lib/marketing/leaderboard";
import { cn } from "@/lib/utils";
import type { Somebody } from "./board";
import b from "./board.module.css";
import { Face, Names, Rank, YourRank } from "./parts";
import { useBoardRead, type BoardRead } from "./useBoard";

type Named = Pick<Somebody, "id" | "username" | "displayName" | "avatarUrl"> & { badges?: UserBadge[] };

/** Somebody of a board that says no more of them than who they are. */
const somebody = (r: Named, place: number | null = null): Somebody => ({
  id: r.id,
  username: r.username,
  displayName: r.displayName,
  avatarUrl: r.avatarUrl,
  badges: r.badges ? wearing(r.username, r.badges) : [],
  place,
  frat: null,
  follows: null,
  sample: false,
});

function Listed<T>({ read, words, children }: { read: BoardRead<readonly T[]>; words: string; children: (rows: readonly T[]) => ReactNode }) {
  return (
    <div className={b.list}>
      {!read.data ? (
        read.failed ? (
          <ReadAgain onAgain={read.again} />
        ) : (
          <WaitingRows rows={7} />
        )
      ) : read.data.length === 0 ? (
        <EmptyList words={words} />
      ) : (
        <ol className={b.rows}>{children(read.data)}</ol>
      )}
    </div>
  );
}

function PersonLine({ who, place, under, right }: { who: Somebody; place: number; under?: ReactNode; right: ReactNode }) {
  return (
    <li className={b.row}>
      <Rank place={place} />
      <Face who={who} size={40} />
      <span className={b.who}>
        <Names who={who} />
        <span className={cn("block", b.sub)}>{under ?? `@${who.username}`}</span>
      </span>
      <span className={b.right}>{right}</span>
      <Link href={`/profile/${who.username}`} className={b.hit} aria-label={`Open @${who.username}'s profile`} />
    </li>
  );
}

interface PointsBoard {
  top: (Named & { points: number })[];
  me: (Named & { points: number | null; rank: number | null }) | null;
}

function Points({ many }: { many: number }) {
  return (
    <span className={b.points}>
      <DiamondGlyph size={14} glow={false} />
      {Math.round(many).toLocaleString("en-US")}
    </span>
  );
}

export function Diamonds() {
  const read = useBoardRead<PointsBoard>("/api/points/leaderboard?limit=50");
  const me = read.data?.me;
  return (
    <>
      {me?.rank ? <YourRank first who={me} place={me.rank} figure={<Points many={me.points ?? 0} />} /> : null}
      <Listed read={{ ...read, data: read.data?.top ?? null }} words="Nobody has diamond points yet">
        {(rows) => rows.map((r, i) => <PersonLine key={r.id} who={somebody(r)} place={i + 1} right={<Points many={r.points} />} />)}
      </Listed>
    </>
  );
}

interface ThesisLeader {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges: UserBadge[];
  bestMultiple: number;
  calloutCount: number;
  bestSubjectName: string | null;
}

export function Theses() {
  const read = useBoardRead<{ rows: ThesisLeader[] }>("/api/callouts/leaderboard?limit=50");
  return (
    <Listed read={{ ...read, data: read.data?.rows ?? null }} words="No theses to rank yet">
      {(rows) =>
        rows.map((r, i) => (
          <PersonLine
            key={r.userId}
            who={somebody({ ...r, id: r.userId })}
            place={i + 1}
            under={r.bestSubjectName ? `Best on ${r.bestSubjectName}` : undefined}
            right={
              <>
                <span className={cn(b.gain, b.up)}>{r.bestMultiple.toLocaleString("en-US")}x</span>
                <span className={b.under}>
                  {countCompact(r.calloutCount)} {r.calloutCount === 1 ? "thesis" : "theses"}
                </span>
              </>
            }
          />
        ))
      }
    </Listed>
  );
}

/** The coins with the most behind them. Theirs is the coin's own page. */
export function Communities() {
  const read = useBoardRead<{ rows: CommunityCardVM[] }>("/api/leaderboard/communities");
  return (
    <Listed read={{ ...read, data: read.data?.rows ?? null }} words="No communities to rank yet">
      {(rows) =>
        rows.map((c, i) => {
          const art = demoExtrasFor(c.ticker);
          return (
            <li key={c.mint} className={b.row}>
              <Rank place={i + 1} />
              <span className={b.fratPic}>
                <CommunityArt ticker={c.ticker} motif={art.motif} hue={art.hue} imageUrl={c.imageUrl} tag="tile" />
              </span>
              <span className={b.who}>
                <span className={b.top}>
                  <span className={b.name}>{c.name}</span>
                </span>
                <span className={cn("block", b.sub)}>
                  ${c.ticker.replace(/^\$/, "")} &middot; {countCompact(c.memberCount)} {c.memberCount === 1 ? "member" : "members"}
                </span>
              </span>
              <span className={b.right}>
                <span className={b.gain}>{c.marketCapUsd === null ? "—" : usdCompact(c.marketCapUsd)}</span>
                <span className={cn(b.under, c.change24hPct > 0 && b.up, c.change24hPct < 0 && b.down)}>
                  {c.change24hPct === 0 ? "0%" : `${c.change24hPct > 0 ? "+" : "\u2212"}${pctAbs(c.change24hPct)}`}
                </span>
              </span>
              <Link href={`/trade-view-v2/${encodeURIComponent(c.mint)}`} className={b.hit} aria-label={`Open ${c.name}`} />
            </li>
          );
        })
      }
    </Listed>
  );
}

/** Points for posts about a coin before its launch. */
export function Engagement() {
  const read = useBoardRead<{ rows: XLeaderboardRow[] }>("/api/marketing/leaderboard?limit=20");
  return (
    <Listed read={{ ...read, data: read.data?.rows ?? null }} words="No posts to rank yet">
      {(rows) =>
        rows.map((r) => (
          <PersonLine
            key={r.userId}
            who={somebody({ ...r, id: r.userId })}
            place={r.rank}
            under={`${countCompact(r.postCount)} ${r.postCount === 1 ? "post" : "posts"}`}
            right={<span className={cn(b.gain, b.up)}>{Math.round(r.points).toLocaleString("en-US")}</span>}
          />
        ))
      }
    </Listed>
  );
}
