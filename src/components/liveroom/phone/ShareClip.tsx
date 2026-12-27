"use client";

// The scissors: the last half minute of the room, to post.
//
// The founder's picture of X's "Share Clip" (2026-12-27): the cross on the left, the
// clip on a card as the timeline will show it (whose room, the sound, what was heard and
// how long, the title, "Joined"), and one button to go on. X's question mark and its
// three dots open help and an editor, neither of which there is here. After "Next" it
// is the app's own way to post: words, and a slide.
//
// ⚠️ Drawn. A real room cannot be cut yet: nothing records one (clip/ClipRecorder).

import { useMemo, useState } from "react";
import { Play, Volume2, VolumeX, X } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { GO } from "@/components/token/phone/SeedMarket";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { WordsField } from "@/components/token/phone/WordsField";
import { Avatar } from "@/components/ui/Avatar";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { mulberry32, seedFrom } from "@/lib/cuecards/seeds";
import { cn } from "@/lib/utils";
import type { Seat } from "./roomDesk";
import g from "./roomDrawers.module.css";

const LONG = "0:30";
const BARS = 46;
const WORDS_MAX = 280;

export function ShareClip({ title, host, onPost, onClose }: { title: string; host: Seat; onPost: (words: string) => void; onClose: () => void }) {
  const [posting, setPosting] = useState(false);
  const [sound, setSound] = useState(false);
  const [words, setWords] = useState("");
  const keyboard = useKeyboardRoom();
  const heard = useMemo(() => {
    const next = mulberry32(seedFrom(title));
    return Array.from({ length: BARS }, () => 3 + Math.round(23 * next() ** 2.2));
  }, [title]);
  const name = host.name || `@${host.username}`;

  if (posting)
    return (
      <ChartSheet title="Post clip" onBack={() => setPosting(false)} onClose={onClose} wide>
        <WordsField label="Your words" suggestion="Say something about it" value={words} maxLength={WORDS_MAX} rows={2} onChange={setWords} />
        <div className={g.kept}>
          <span className={g.keptPicture} aria-hidden="true">
            <Play size={19} strokeWidth={0} fill="currentColor" />
          </span>
          <span className={g.keptWords}>
            <span className={g.keptTitle}>{title}</span>
            <span className={g.keptUnder}>
              {LONG} · @{host.username}
            </span>
          </span>
        </div>
        <SlideToConfirm label="Slide to post clip" side="buy" ready busy={false} onConfirm={() => onPost(words.trim())} />
        {keyboard > 0 ? <div style={{ height: keyboard }} aria-hidden="true" /> : null}
      </ChartSheet>
    );
  return (
    <ChartSheet title="Share Clip" onClose={onClose} wide>
      <button type="button" className={g.clipClose} aria-label="Close" onClick={onClose}>
        <X size={21} strokeWidth={2.4} aria-hidden="true" />
      </button>
      <div className={g.clip}>
        <span className={g.clipMark} aria-hidden="true">
          <SigmaMark size={92} title="" />
        </span>
        <span className={g.clipWho}>
          <Avatar src={host.avatarUrl} alt={host.username} size={20} className="!rounded-[5px]" />
          <span className="truncate">{name}</span>
          {host.badges.length > 0 ? <BadgeRow badges={[...host.badges]} size={14} /> : null}
        </span>
        <button type="button" className={g.clipSound} aria-label={sound ? "Turn the clip's sound off" : "Turn the clip's sound on"} aria-pressed={sound} onClick={() => setSound(!sound)}>
          {sound ? <Volume2 size={18} strokeWidth={2.3} aria-hidden="true" /> : <VolumeX size={18} strokeWidth={2.3} aria-hidden="true" />}
        </button>
        <span className={g.heard} aria-hidden="true">
          {heard.map((tall, i) => (
            <i key={i} style={{ height: tall }} />
          ))}
          <b>{LONG}</b>
        </span>
        <span className={g.clipFoot}>
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <span className={g.joined}>Joined</span>
        </span>
      </div>
      <button type="button" className={cn(GO, "flex-none bg-white text-black")} onClick={() => setPosting(true)}>
        Next
      </button>
    </ChartSheet>
  );
}
