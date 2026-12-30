"use client";

// Who it is: the cover, the picture, the name, and the few figures over the
// chart. The founder's references: the reader's own page (2026-12-25), and on
// 2026-12-26 somebody else's, before and after following them, with "keep the
// metrics above the personal profile chart simple like these screenshots".

import Image from "next/image";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ChevronLeft, Gift, History, Pencil, Settings, Share } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { Avatar } from "@/components/ui/Avatar";
import { LaurelStar } from "@/components/ui/LaurelStar";
import { LiveFace } from "@/components/ui/LiveFace";
import type { LiveAt } from "@/lib/streams/livePeople";
import { cn } from "@/lib/utils";
import type { Trading } from "./book";
import { BarsMark, BellMark, FollowedMark, HoldMark, JoinedMark, PlaneMark, TradesMark } from "./marks";
import s from "./profile.module.css";
import type { PersonHead } from "./types";
import { holdWords, mutualWords, oneLine } from "./worthMath";

/** The reader's own page. */
export interface OwnerActs {
  onShare: () => void;
  onHistory: () => void;
  onEdit: () => void;
  onReach: () => void;
}

/** Somebody else's: the buttons on the cover. */
interface CoverActs {
  onBack: () => void;
  onHistory: () => void;
  onShare: () => void;
  onBell: () => void;
  /** It rings for what they post, or for what they trade. */
  rung: boolean;
}

/** Somebody else's. */
export interface VisitorActs {
  /** Their drawer has none, and its head is a little lower for it (PersonDrawer). */
  cover?: CoverActs;
  /** Following them turns Follow into Send and brings the bell. */
  follows: boolean;
  busy: boolean;
  onFollow: () => void;
  onSend: () => void;
  /** The rest of what can be done: the plane before following them, the person
   *  after. */
  onMore: () => void;
  /** Goes into the live room they are in. */
  onRoom?: () => void;
}

function Act({ label, className, onClick, dialog, children }: { label: string; className: string; onClick: () => void; dialog?: boolean; children: ReactNode }) {
  return (
    <button type="button" className={className} aria-label={label} aria-haspopup={dialog ? "dialog" : undefined} onClick={onClick}>
      {children}
    </button>
  );
}

function OwnerButtons({ onShare, onHistory }: OwnerActs) {
  return (
    <div className={s.rounds}>
      <Act label="Share" className={s.round} onClick={onShare}>
        <Share size={17} strokeWidth={2.2} />
      </Act>
      <Act label="History" className={s.round} onClick={onHistory} dialog>
        <History size={18} strokeWidth={2.2} />
      </Act>
      <Link href="/settings" className={s.round} aria-label="Settings">
        <Settings size={18} strokeWidth={2.1} />
      </Link>
    </div>
  );
}

function VisitorButtons({ onBack, onHistory, onShare, onBell, follows, rung }: CoverActs & Pick<VisitorActs, "follows">) {
  return (
    <div className={s.rounds}>
      <Act label="Back" className={cn(s.round, s.first)} onClick={onBack}>
        <ChevronLeft size={21} strokeWidth={2.6} />
      </Act>
      <div className={s.pill}>
        <Act label="History" className={s.inPill} onClick={onHistory} dialog>
          <History size={20} strokeWidth={2.3} />
        </Act>
        <Act label="Share" className={s.inPill} onClick={onShare}>
          <Share size={19} strokeWidth={2.3} />
        </Act>
        {follows ? (
          <Act label={rung ? "Notifications: on" : "Notifications: off"} className={cn(s.inPill, rung && s.rung)} onClick={onBell} dialog>
            <BellMark on={rung} />
          </Act>
        ) : null}
      </div>
    </div>
  );
}

/** Founder, 2026-12-26: "after following it flips to a send button", and "the
 *  person icon with a check takes the place of where we just had the bell". */
function FollowOrSend({ username, follows, busy, onFollow, onSend, onMore }: VisitorActs & { username: string }) {
  return follows ? (
    <>
      <button type="button" className={cn(s.main, s.short)} aria-label={`Send to @${username}`} disabled={busy} onClick={onSend}>
        Send
      </button>
      <Act label={`You follow @${username}`} className={cn(s.square, s.small)} onClick={onMore} dialog>
        <FollowedMark />
      </Act>
    </>
  ) : (
    <>
      <Act label={`Send to @${username}`} className={cn(s.square, s.small)} onClick={onMore} dialog>
        <PlaneMark />
      </Act>
      <button type="button" className={cn(s.main, s.short)} disabled={busy} onClick={onFollow}>
        Follow
      </button>
    </>
  );
}

export function ProfileTop({
  person,
  trading,
  followers,
  topHundred,
  live,
  owner,
  visitor,
  onPeople,
}: {
  person: PersonHead;
  /** Null until it is known. */
  trading: Trading | null;
  followers: number;
  topHundred: boolean;
  live: LiveAt | null;
  owner?: OwnerActs;
  visitor?: VisitorActs;
  onPeople: (kind: "followers" | "following") => void;
}) {
  const joined = `Joined ${new Date(person.createdAt).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`;
  const name = person.displayName || `@${person.username}`;
  const held = trading && trading.tradeCount > 0 ? trading.avgHoldSeconds : null;
  const hold = trading && (held !== null ? `${holdWords(held)} avg. hold` : "No hold time");
  const trades = trading && `${countCompact(trading.tradeCount)} ${trading.tradeCount === 1 ? "trade" : "trades"}`;
  const following = countCompact(person.followingCount);
  const followed = countCompact(followers);
  const mutuals = (visitor && person.mutualFollowers) || [];
  const known = mutuals.length > 0 ? mutualWords(Math.max(person.mutualCount ?? 0, mutuals.length)) : null;
  const countsFit = oneLine(`${following} Following${followed} Followers${known ?? ""}`.length, 6.65, known ? 79 : 14);
  const factsFit = oneLine(`${hold ?? ""}${trades ?? ""}${joined}`.length, 6.3, topHundred ? 156 : 79);
  const picture = (
    <LiveFace at={live} big>
      <Avatar src={person.avatarUrl} alt={person.username} size={60} className="!rounded-[12px]" />
    </LiveFace>
  );
  return (
    <header className={cn(!person.bannerUrl && s.bare, visitor && s.theirs, visitor && !visitor.cover && s.inDrawer)}>
      <div className={s.cover}>{person.bannerUrl ? <Image src={person.bannerUrl} alt="" fill sizes="430px" className="object-cover" priority /> : null}</div>
      {owner ? <OwnerButtons {...owner} /> : null}
      {visitor?.cover ? <VisitorButtons {...visitor.cover} follows={visitor.follows} /> : null}
      <div className={s.edge}>
        {owner ? (
          <button type="button" className={s.face} aria-label="Edit profile" aria-haspopup="dialog" onClick={owner.onEdit}>
            {picture}
            {live?.host ? null : (
              <span className={s.pencil} aria-hidden="true">
                <Pencil size={8} strokeWidth={2.8} />
              </span>
            )}
          </button>
        ) : live && visitor?.onRoom ? (
          <button type="button" className={s.face} aria-label={live.host ? `Join @${person.username}'s live room` : `Join the live room @${person.username} is in`} onClick={visitor.onRoom}>
            {picture}
          </button>
        ) : (
          <span className={s.face}>{picture}</span>
        )}
        {owner ? (
          <>
            <Act label="Reach" className={cn(s.square, s.reach)} onClick={owner.onReach}>
              <BarsMark />
            </Act>
            <Link href="/portfolio" className={s.main}>
              <Gift size={16} strokeWidth={2.3} aria-hidden="true" />
              Rewards
            </Link>
          </>
        ) : null}
        {visitor ? <FollowOrSend username={person.username} {...visitor} /> : null}
      </div>
      <div className={s.who}>
        <h1 className={s.name}>
          <span className={s.nameWords}>{name}</span>
          {person.badges && person.badges.length > 0 ? <BadgeRow badges={person.badges} size={19} /> : null}
        </h1>
        <p className={s.handle}>@{person.username}</p>
        {person.bio ? <p className={s.bio}>{person.bio}</p> : null}
        <p className={s.counts} style={{ "--fit": countsFit } as CSSProperties}>
          <button type="button" className={s.count} onClick={() => onPeople("following")}>
            <b>{following}</b> Following
          </button>
          <button type="button" className={s.count} onClick={() => onPeople("followers")}>
            <b>{followed}</b> {followers === 1 ? "Follower" : "Followers"}
          </button>
          {known ? (
            <button type="button" className={cn(s.count, s.mutual)} onClick={() => onPeople("followers")}>
              <span className={s.mutualFaces} aria-hidden="true">
                {mutuals.slice(0, 3).map((m) => (
                  <Avatar key={m.id} src={m.avatarUrl} alt="" size={20} className="!rounded-[5px]" />
                ))}
              </span>
              {known}
            </button>
          ) : null}
        </p>
        <ul className={cn(s.facts, topHundred && s.four)} style={{ "--fit": factsFit } as CSSProperties}>
          {topHundred ? (
            <li>
              <Link href="/leaderboard" className={s.top}>
                <LaurelStar />
                Top 100
              </Link>
            </li>
          ) : null}
          {trading ? (
            <>
              <li className={held !== null ? undefined : s.none}>
                <HoldMark />
                {hold}
              </li>
              <li>
                <TradesMark />
                {trades}
              </li>
            </>
          ) : null}
          <li>
            <JoinedMark />
            {joined}
          </li>
        </ul>
      </div>
    </header>
  );
}
