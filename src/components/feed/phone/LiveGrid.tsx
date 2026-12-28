"use client";

// Live, the third tab of the phone's home page (founder, 2026-12-28: "we are adding a third
// tab: Live … the current live room grid that we have", and "make sure it all is up to date
// with our current mobile design"). The rooms are the Live page's own. Their cards are the
// timeline's (post/phone/LiveRoom, EndedRoom), stood up so that two go side by side:
//
//   ┌ [host] Name ✓    Live ┐   ┌ The title             ┐
//   │                       │   │                       │
//   │ [coin] GOAT $46.7M MC │   │ [host] Name ✓         │
//   │ The title             │   │ 1.2K     • Ended 7hrs │
//   │ [o][o][o] 893 listen… │   └───────────────────────┘
//   └───────────────────────┘
//
// A tap on one that is on goes into the room, as anywhere (LiveRoomController). One that is
// over is played where it was recorded, and otherwise leads to whoever held it.

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Headphones, Play } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { warmableLazy } from "@/components/dock/warmableLazy";
import h from "@/components/feed/home/home.module.css";
import { HomeRow, useHomeRow } from "@/components/feed/home/HomeRow";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { inFull } from "@/components/liveroom/phone/inFull";
import { marksOf, wearing } from "@/components/liveroom/phone/marks";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { ThesisAssetArt } from "@/components/thesis/ThesisBubble";
import { countCompact, usdCompact } from "@/components/token/phone/phoneTokenMath";
import { agoShort } from "@/components/token/phone/tabMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { RelativeTime } from "@/components/ui/RelativeTime";
import { getPersonaByHandle, isDemoCohortHandle } from "@/lib/mock-content";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import type { ClipCardVM, LiveGridData, LiveStreamCardVM, ReplayCardVM } from "@/lib/streams/liveTypes";
import { cn } from "@/lib/utils";
import g from "./liveGrid.module.css";

const Replay = warmableLazy<typeof import("@/components/streams/ReplayModal"), { title: string; recordingUrl: string; poster?: string | null; onClose: () => void }>(
  () => import("@/components/streams/ReplayModal"),
  (m) => m.ReplayModal
);

const PILLS = [
  ["most", "Most Viewed"],
  ["tokens", "Creator Tokens"],
  ["creators", "Top Creators"],
  ["clips", "Clips"],
  ["past", "Past Streams"],
] as const;
type Pill = (typeof PILLS)[number][0];
const LIST_ID = "home-live-list";
const FACES = 3;
/** Rooms start and end all day. */
const AGAIN_MS = 60_000;

interface Host {
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: readonly UserBadge[];
}
const nameOf = (host: Host) => host.displayName || `@${host.username}`;
const ago = (at: Date) => agoShort(at.getTime(), Date.now());

/** A card: a picture, else the host's own, and what is written on it. */
function Card({ picture, host, label, onOpen, children }: { picture: string | null | undefined; host: Host; label: string; onOpen: () => void; children: ReactNode }) {
  const src = picture || inFull(host.avatarUrl);
  return (
    <div className={g.card}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className={cn(g.ground, !picture && g.portrait)} loading="lazy" decoding="async" draggable={false} />
      ) : null}
      <button type="button" className={g.in} aria-label={label} onClick={onOpen}>
        {children}
      </button>
    </div>
  );
}

function Who({ host, live, children }: { host: Host; live?: boolean; children?: ReactNode }) {
  const demoOn = useDemoMode();
  // A sample person wears the same everywhere, whichever list they come from.
  const sample = isDemoCohortHandle(host.username, demoOn);
  const worn = (sample ? getPersonaByHandle(host.username)?.badges : null) ?? host.badges ?? [];
  const marks = sample ? wearing(host.username, worn) : marksOf(worn);
  return (
    <span className={g.head}>
      <span className={cn(g.host, live && g.hostLive)}>
        <Avatar src={host.avatarUrl} alt="" size={18} />
      </span>
      <span className={g.name}>{nameOf(host)}</span>
      {marks.length > 0 ? (
        <span className={g.marks}>
          <BadgeRow badges={marks} size={14} />
        </span>
      ) : null}
      {children}
    </span>
  );
}

function RoomCard({ room, onOpen }: { room: LiveStreamCardVM; onOpen: () => void }) {
  const { host, token, viewerCount } = room;
  const faces = viewerCount > 0 ? room.audienceSample.slice(0, FACES) : [];
  return (
    <Card picture={room.thumbnailUrl ?? room.backgroundUrl} host={host} label={`Join ${nameOf(host)}'s live room: ${room.title}`} onOpen={onOpen}>
      <Who host={host} live>
        <span className={g.live}>Live</span>
      </Who>
      <span className={g.low}>
        {token ? (
          <span className={g.coin}>
            {token.emoji ? (
              <span className={g.sign} aria-hidden="true">
                {token.emoji}
              </span>
            ) : (
              <ThesisAssetArt name={token.name} ticker={token.ticker} imageUrl={token.imageUrl} chain="solana" assetClass="MEME" size={18} plate={0} radius={4} />
            )}
            <b>{token.ticker}</b>
            {token.marketCapUsd !== null ? <span>{usdCompact(token.marketCapUsd)} MC</span> : null}
          </span>
        ) : null}
        <span className={g.title}>{room.title}</span>
        <span className={g.foot}>
          {faces.length > 0 ? (
            <span className={g.faces}>
              {faces.map((p, i) => (
                <span key={p.id} className={g.face} style={{ zIndex: FACES - i }}>
                  <Avatar src={p.avatarUrl} alt="" size={20} />
                </span>
              ))}
            </span>
          ) : null}
          {viewerCount > 0 ? (
            <span className={g.count}>
              {countCompact(viewerCount)} {room.mode === "VIDEO" ? "watching" : "listening"}
            </span>
          ) : room.startedAt ? (
            <span className={g.count}>
              Started <RelativeTime date={room.startedAt} format={ago} />
            </span>
          ) : null}
        </span>
      </span>
    </Card>
  );
}

/** `high`: over a title that stands at the foot. */
const Sign = ({ high = false }: { high?: boolean }) => (
  <span className={cn(g.play, high && g.playHigh)} aria-hidden="true">
    <Play size={17} fill="currentColor" strokeWidth={0} />
  </span>
);

function PastCard({ past, onOpen }: { past: ReplayCardVM; onOpen: () => void }) {
  const { host } = past;
  return (
    <Card picture={past.thumbnailUrl ?? past.backgroundUrl} host={host} label={past.recordingUrl ? `Play ${past.title}` : `${past.title}: open ${nameOf(host)}'s profile`} onOpen={onOpen}>
      <span className={cn(g.title, g.titleTop)}>{past.title}</span>
      {past.recordingUrl ? <Sign /> : null}
      <span className={g.low}>
        <Who host={host} />
        <span className={g.foot}>
          {past.tunedInTotal ? (
            <span className={g.heard} aria-label={`${countCompact(past.tunedInTotal)} tuned in`}>
              <Headphones aria-hidden="true" />
              {countCompact(past.tunedInTotal)}
            </span>
          ) : null}
          <span className={g.over}>
            <span className={g.dot} aria-hidden="true" />
            Ended
            {past.endedAt ? <RelativeTime date={past.endedAt} format={ago} /> : null}
          </span>
        </span>
      </span>
    </Card>
  );
}

function ClipCard({ clip, onOpen }: { clip: ClipCardVM; onOpen: () => void }) {
  return (
    <Card picture={clip.thumbnailUrl} host={clip.author} label={`Play ${clip.title}`} onOpen={onOpen}>
      {clip.videoUrl ? <Sign high /> : null}
      <span className={g.low}>
        <span className={g.title}>{clip.title}</span>
        <Who host={clip.author} />
        <span className={g.count}>{countCompact(clip.views)} views</span>
      </span>
    </Card>
  );
}

/** The samples of a developers' room speak of the networks builders try things on, which is
 *  no word for a phone. */
const shown = (demoOn: boolean) => (room: { id: string; title: string }) => !isDemoRoomId(room.id) || (demoOn && !/\b(test|dev)\s?net/i.test(room.title));

export function LiveGrid() {
  const demoOn = useDemoMode();
  const router = useRouter();
  const live = useLiveRoom();
  const row = useHomeRow<Pill>("sigma:home:live", PILLS);
  const read = useRead<LiveGridData>("/api/streams/live/grid", AGAIN_MS);
  const [playing, setPlaying] = useState<{ title: string; recordingUrl: string; poster: string | null } | null>(null);

  const data = read.data;
  const rooms = (data?.rooms ?? []).filter(shown(demoOn));
  const past = (data?.past ?? []).filter(shown(demoOn));
  const clips = data?.clips ?? [];
  const some = (ids: readonly string[] | undefined) => (ids ?? []).flatMap((id) => rooms.find((r) => r.id === id) ?? []);
  const lists = { most: rooms, tokens: some(data?.tokens), creators: some(data?.creators), clips, past };
  // The first of the pills is always there. Any other is while it has something.
  const pills = PILLS.filter(([key], i) => i === 0 || lists[key].length > 0);
  const pill = pills.some(([key]) => key === row.pill) ? row.pill : PILLS[0][0];
  // While the rooms are on their way the row has its place, so that nothing moves when they come.
  const switched = pills.length > 1 || (!data && !read.failed);

  const enter = (s: LiveStreamCardVM) => {
    // Whose room it is, is whoever made it: the host a card shows can be somebody they
    // brought on stage, and the room gives whoever is named here the host's own buttons.
    const made = s.creatorId != null;
    live.openRoom(s.id, {
      surface: "dock",
      meta: {
        title: s.title,
        hostName: made ? (s.creatorDisplayName ?? s.creatorUsername ?? s.host.username) : (s.host.displayName ?? s.host.username),
        hostUsername: s.creatorUsername ?? s.host.username,
        hostUserId: s.creatorId ?? s.host.id,
        hostAvatarUrl: made ? (s.creatorAvatarUrl ?? null) : s.host.avatarUrl,
        backgroundUrl: s.backgroundUrl,
        listenerCount: s.viewerCount,
      },
    });
  };
  const play = (title: string, recordingUrl: string | null | undefined, poster: string | null | undefined, username: string) => {
    if (!recordingUrl) return router.push(`/profile/${username}`);
    void Replay.warm();
    setPlaying({ title, recordingUrl, poster: poster ?? null });
  };

  const cards =
    pill === "clips"
      ? clips.map((c) => <ClipCard key={c.id} clip={c} onOpen={() => play(c.title, c.videoUrl, c.thumbnailUrl, c.author.username)} />)
      : pill === "past"
        ? past.map((p) => <PastCard key={p.id} past={p} onOpen={() => play(p.title, p.recordingUrl, p.thumbnailUrl ?? p.backgroundUrl, p.host.username)} />)
        : lists[pill].map((r) => <RoomCard key={r.id} room={r} onOpen={() => enter(r)} />);

  return (
    <>
      {switched ? <HomeRow label="Live lists" listId={LIST_ID} pills={pills} row={{ ...row, pill }} star={false} /> : null}
      <div id={LIST_ID} role={switched ? "tabpanel" : undefined} aria-labelledby={switched ? `${LIST_ID}-${pill}` : undefined} className={h.list}>
        {data ? (
          cards.length > 0 ? (
            <div className={g.grid}>{cards}</div>
          ) : data.failed ? (
            <ReadAgain onAgain={read.reload} />
          ) : (
            <EmptyList words="No one is live right now" />
          )
        ) : read.failed ? (
          <ReadAgain onAgain={read.reload} />
        ) : (
          <div className={g.grid} role="status" aria-label="Loading">
            {[1, 0.8, 0.55, 0.3].map((opacity) => (
              <span key={opacity} className={cn(g.card, g.wait)} style={{ opacity }} />
            ))}
          </div>
        )}
      </div>
      {playing ? <Replay.Component {...playing} onClose={() => setPlaying(null)} /> : null}
    </>
  );
}
