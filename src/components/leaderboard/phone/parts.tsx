"use client";

// What the rows of every board are made of: the place, the picture, the name with what stands
// beside it, Follow, and the figure on the right.

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Share, User } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { BadgeRow } from "@/components/org/BadgeIcon";
import type { Held } from "@/components/profile/phone/book";
import { noteFollow, setFollow, useFollowNotes } from "@/components/profile/phone/follow";
import { WORTH_RANGES, signedUsd, type WorthRange } from "@/components/profile/phone/worthMath";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { toggleSampleFollow, useSampleFollows } from "@/components/token/phone/sampleFollows";
import { shareLink } from "@/components/token/phone/shareLink";
import { Avatar } from "@/components/ui/Avatar";
import { LaurelStar } from "@/components/ui/LaurelStar";
import { LiveFace } from "@/components/ui/LiveFace";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { medalOf, type FratMark, type Somebody } from "./board";
import b from "./board.module.css";

const MEDAL = { 1: b.gold, 2: b.silver, 3: b.bronze } as const;

export function Rank({ place }: { place: number }) {
  const medal = medalOf(place);
  return <span className={cn(b.rank, medal && MEDAL[medal])}>{place}.</span>;
}

/** The first three frats wear their number in the laurel. */
export function Wreath({ place }: { place: number }) {
  const medal = medalOf(place);
  if (!medal) return <Rank place={place} />;
  return (
    <span className={cn(b.wreath, MEDAL[medal])} role="img" aria-label={`Number ${place}`}>
      <LaurelStar place={medal} />
    </span>
  );
}

/** Their picture, with their place on Sigma's points at its corner, as on the home page. Whoever
 *  hosts a room has LIVE in that corner. */
export function Face({ who, size }: { who: Pick<Somebody, "id" | "username" | "displayName" | "avatarUrl" | "place">; size: 24 | 40 }) {
  const live = useLiveAt(who.id);
  return (
    <span className={b.pic} style={size === 24 ? { height: 24 } : undefined}>
      <LiveFace at={live}>
        <Avatar src={who.avatarUrl} alt={who.displayName ?? who.username} size={size} className={size === 40 ? "!rounded-[10px]" : "!rounded-[6px]"} />
      </LiveFace>
      {size === 24 || live?.host || who.place === null || who.place > 100 ? null : (
        <span className={cn(b.place, who.place === 1 && b.gold)} role="img" aria-label={who.place === 1 ? "First on diamond points" : "In the top 100 on diamond points"}>
          <LaurelStar place={medalOf(who.place)} />
        </span>
      )}
    </span>
  );
}

export function FratTile({ of }: { of: FratMark }) {
  return (
    <span className={b.fratTile} role="img" aria-label={of.name}>
      <CommunityArt ticker={of.artSeed} motif={of.motif} hue={of.hue} imageUrl={of.imageUrl} tag="mark" />
    </span>
  );
}

export function Names({ who }: { who: Somebody }) {
  return (
    <span className={b.top}>
      <span className={b.name}>{who.displayName || `@${who.username}`}</span>
      {who.badges.length > 0 ? (
        <span className={b.marks}>
          <BadgeRow badges={[...who.badges]} size={14} />
        </span>
      ) : null}
      {who.frat ? <FratTile of={who.frat} /> : null}
    </span>
  );
}

/** Follow, in a row. A sample person's is kept for the visit, somebody's is sent. */
export function Follow({ who, className }: { who: Somebody; className?: string }) {
  const samples = useSampleFollows();
  const notes = useFollowNotes();
  const [busy, setBusy] = useState(false);
  const following = who.sample ? samples(who.username) : (notes(who.username) ?? who.follows);
  if (following === null) return null;
  const toggle = async () => {
    if (who.sample) return toggleSampleFollow(who.username);
    if (busy) return;
    setBusy(true);
    noteFollow(who.username, !following);
    const no = await setFollow(who.username, !following);
    setBusy(false);
    if (!no) return;
    noteFollow(who.username, following);
    toast(no);
  };
  return (
    <button type="button" className={cn(b.follow, following && b.following, className)} aria-pressed={following} aria-label={`${following ? "Unfollow" : "Follow"} @${who.username}`} onClick={() => void toggle()}>
      {following ? "Following" : "Follow"}
    </button>
  );
}

export const toneOf = (usd: number) => (Math.abs(usd) < 0.005 ? b.flat : usd > 0 ? b.up : b.down);

export function Gain({ usd }: { usd: number | null }) {
  return <span className={cn(b.gain, usd === null ? b.flat : toneOf(usd))}>{usd === null ? "—" : signedUsd(usd)}</span>;
}

/** What somebody holds, over one another, and how many more there are. */
export function Holds({ of, more }: { of: readonly Held[]; more: number }) {
  return (
    <span className={b.stack} aria-hidden="true">
      {of.map((on) => (
        <ThesisAssetArt key={on.marketMint ?? on.ticker} name={on.name} ticker={on.ticker} imageUrl={on.imageUrl} chain={null} assetClass={on.assetClass} size={20} plate={0} radius={6} />
      ))}
      {more > 0 ? <span className={b.more}>{more}+</span> : null}
    </span>
  );
}

export function Fans({ many }: { many: number }) {
  return (
    <span className={b.fans} aria-label={`${countCompact(many)} followers`}>
      <User size={12} strokeWidth={0} fill="currentColor" aria-hidden="true" />
      {countCompact(many)}
    </span>
  );
}

/** The reader's own place, over the list. */
export function YourRank({ who, place, figure, first = false }: { who: Pick<Somebody, "username" | "avatarUrl">; place: number; figure: ReactNode; /** Straight under the row of boards. */ first?: boolean }) {
  return (
    <div className={cn(b.mine, first && b.mineFirst)}>
      <Link href={`/profile/${who.username}`} className={b.hit} aria-label="Open your profile" />
      <span className={b.minePic}>
        <Avatar src={who.avatarUrl} alt={who.username} size={48} className="!rounded-[11px]" />
      </span>
      <span className={b.mineWords}>
        <span className={b.mineSaid}>Your rank</span>
        <span className={b.mineRank}>
          <i>#</i>
          {place.toLocaleString("en-US")}
        </span>
      </span>
      <span className={b.mineGain}>{figure}</span>
      <button type="button" className={b.mineShare} aria-label="Share your rank" onClick={() => void shareLink(`@${who.username} is #${place.toLocaleString("en-US")} on Sigma`, "/leaderboard")}>
        <Share size={18} strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  );
}

/** 24h, 7d, 30d, All, and what stands at the end of that row. */
export function Windows({ value, onPick, first = false, end }: { value: WorthRange; onPick: (window: WorthRange) => void; /** Straight under the page's tabs. */ first?: boolean; end?: ReactNode }) {
  return (
    <div className={cn(b.windows, first && b.windowsFirst)} role="group" aria-label="Over">
      {WORTH_RANGES.map((r) => (
        <button key={r.key} type="button" aria-pressed={value === r.key} className={cn(b.window, value === r.key && b.windowOn)} onClick={() => onPick(r.key)}>
          {r.label}
        </button>
      ))}
      {end}
    </div>
  );
}

/** The three lines at the end of that row. */
export function FilterButton({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className={cn(b.end, on && b.endOn)} aria-haspopup="dialog" aria-label={label} onClick={onClick}>
      <svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <path d="M1 1.4H15M3.6 6H12.4M6.2 10.6H9.8" />
      </svg>
    </button>
  );
}
