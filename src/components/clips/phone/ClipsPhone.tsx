"use client";

// Clips on a phone: the way back, and the clips two to a row. Each wears the card a clip has in
// the home page's Live tab (feed/phone/LiveGrid), stood up taller, with how long it runs.
//
// A tap plays it over the whole screen in the reel the desktop plays them in
// (post/ClipViewerModal): its player, its buttons, and the next clip a swipe away.

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ChevronLeft, Play, X } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useIdleWarm, warmableLazy } from "@/components/dock/warmableLazy";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import g from "@/components/feed/phone/liveGrid.module.css";
import { inFull } from "@/components/liveroom/phone/inFull";
import { marksOf, wearing } from "@/components/liveroom/phone/marks";
import { BadgeRow } from "@/components/org/BadgeIcon";
import r from "@/components/rewards/phone/rewards.module.css";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { isFixtureClipId } from "@/lib/clips/reelClipShape";
import { isDemoCohortHandle, type MockClip } from "@/lib/mock-content";
import { formatDuration } from "@/lib/streams/format";
import { cn } from "@/lib/utils";
import c from "./clips.module.css";

/** Late: the reel comes with the studio a clip is made in. */
const Reel = warmableLazy(
  () => import("@/components/post/ClipViewerModal"),
  (m) => m.ClipReel
);

/** One of the samples speaks of the networks builders try things on, which is no word for a
 *  phone (the Live tab leaves such a room out too). */
const shown = (clip: MockClip) => !isFixtureClipId(clip.id) || !/\b(test|dev)\s?net/i.test(clip.title);

function ClipTile({ clip, onPlay }: { clip: MockClip; onPlay: () => void }) {
  const demoOn = useDemoMode();
  const name = clip.authorDisplayName || `@${clip.authorUsername}`;
  const picture = clip.thumbnailUrl || inFull(clip.authorAvatarUrl || null);
  const marks = isDemoCohortHandle(clip.authorUsername, demoOn) ? wearing(clip.authorUsername, clip.authorBadges ?? []) : marksOf(clip.authorBadges ?? []);
  return (
    <div className={cn(g.card, c.card)}>
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picture} alt="" className={cn(g.ground, !clip.thumbnailUrl && g.portrait)} loading="lazy" decoding="async" draggable={false} />
      ) : null}
      <button type="button" className={g.in} aria-label={`Play ${clip.title}`} onClick={onPlay}>
        {/* A clip nobody has measured says nothing of how long it is. */}
        {clip.durationSec > 0 ? <span className={c.long}>{formatDuration(clip.durationSec)}</span> : null}
        <span className={cn(g.play, g.playHigh)} aria-hidden="true">
          <Play size={17} fill="currentColor" strokeWidth={0} />
        </span>
        <span className={g.low}>
          <span className={g.title}>{clip.title}</span>
          <span className={g.head}>
            <span className={g.host}>
              <Avatar src={clip.authorAvatarUrl || null} alt="" size={18} />
            </span>
            <span className={g.name}>{name}</span>
            {marks.length > 0 ? (
              <span className={g.marks}>
                <BadgeRow badges={marks} size={14} />
              </span>
            ) : null}
          </span>
          <span className={g.count}>{countCompact(clip.views)} views</span>
        </span>
      </button>
    </div>
  );
}

function ClipScreen({ clips, first, onClose }: { clips: MockClip[]; first: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <>
      <div className={c.screen} role="dialog" aria-modal="true" aria-label="Clips">
        <Reel.Component clips={clips} initialClipId={first} className={c.reel} />
        <button type="button" className={c.close} aria-label="Close" onClick={onClose}>
          <X size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <ScrollLock />
    </>,
    document.body
  );
}

export function ClipsPhone({ clips: read, failed }: { clips: MockClip[]; /** They could not be read. */ failed: boolean }) {
  const router = useRouter();
  const clips = useMemo(() => read.filter(shown), [read]);
  const [playing, setPlaying] = useState<string | null>(null);
  useIdleWarm([Reel.warm]);
  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push("/feed");
  };
  return (
    <div className={c.page}>
      <PhoneGround />
      <header className={c.top}>
        <button type="button" className={cn(r.round, c.back)} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
      </header>
      <h1 className={c.title}>Clips</h1>
      {clips.length > 0 ? (
        <div className={c.grid}>
          {clips.map((clip) => (
            <ClipTile key={clip.id} clip={clip} onPlay={() => setPlaying(clip.id)} />
          ))}
        </div>
      ) : failed ? (
        <ReadAgain onAgain={() => router.refresh()} />
      ) : (
        <EmptyList words="No clips yet" />
      )}
      {playing ? <ClipScreen clips={clips} first={playing} onClose={() => setPlaying(null)} /> : null}
    </div>
  );
}
