"use client";

// Everybody in the room, by the part they have in it: the people button's drawer. Whoever
// only listens has no such button (RoomBar), and the Stage tab to see them on.
//
// The founder's picture of X's own "Guests" (2026-12-27), part for part: the arrow that
// puts it away, the title over how many there are, the search; the pills; a head over
// each part with its count under it. It is on the app's tall drawer, and its rows are
// the ones the profile's followers have (profile/phone/People). X also says how many
// places are open on stage; ours does not until that number is settled.
//
// To the host it says first who asks to speak. Beside everybody on stage are the desktop
// host's own buttons (chat/ChatDrawer, "Current stage"), as the founder asked the same day:
// "On the desktop I had a button next to the mute that let me turn their video off. And a
// button to remove them if needed […] I still need this […] in my guests area". The one for
// the video is its lock: "So essentially I would need to go under [speakers] and guests and
// unlock their video. If I mute them or remove them it goes back to normal". So nobody but
// their host puts them on it, and a mute takes them off it too (roomDesk). Off the stage
// takes two taps, as the cross over the chat does. Their part in the room, and out of it,
// are behind the dots.

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Check, ChevronDown, Ellipsis, Lock, Mic, MicOff, Search, UserMinus, UserRound, Video, VideoOff, X } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { EmptyList } from "@/components/token/phone/TabParts";
import { PANE } from "@/components/token/phone/TargetField";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { YOU, inviteToVideo, isMuted, mute, offVideo, place, sayNo, speakAgain, type Can, type Seat, type SeatRole } from "./roomDesk";
import g from "./roomDrawers.module.css";

const PARTS: readonly { role: SeatRole; name: string; one: string; many: string }[] = [
  { role: "host", name: "Host", one: "", many: "" },
  { role: "cohost", name: "Co-hosts", one: "co-host", many: "co-hosts" },
  { role: "speaker", name: "Speakers", one: "speaker", many: "speakers" },
  { role: "listener", name: "Listeners", one: "listening", many: "listening" },
];

function Guest({ of, end, onClose }: { of: Seat; end?: ReactNode; onClose: () => void }) {
  return (
    <div className={p.row}>
      <Link href={`/profile/${of.username}`} className={p.who} onClick={onClose}>
        <Avatar src={of.avatarUrl} alt={of.username} size={46} className="!rounded-[10px]" />
        <span className={p.words}>
          <span className={p.name}>
            <span className={p.nameWords}>{of.name || `@${of.username}`}</span>
            {of.badges.length > 0 ? <BadgeRow badges={[...of.badges]} size={15} /> : null}
          </span>
          <span className={g.handle}>
            <span className={g.handleWords}>@{of.username}</span>
            {of.followsYou ? <span className={g.follows}>Follows you</span> : null}
          </span>
        </span>
      </Link>
      {end}
    </div>
  );
}

export const VIDEO_FULL = "Four fit on the video";

/** The second tap on the way off the stage did not come. */
const ARMED_MS = 4_000;
/** As many of one part as are drawn. The rest is a number, and the search finds them. */
const DRAWN = 80;

/** The host's buttons for somebody on stage. */
function OnStage({ of, video: films, full }: { of: Seat; /** The room has cameras. */ video: boolean; full: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), ARMED_MS);
    return () => window.clearTimeout(timer);
  }, [armed]);
  const who = `@${of.username}`;
  const { video } = of;
  const muted = isMuted(of);
  return (
    <>
      <button type="button" className={cn(g.control, of.live && g.controlOn)} aria-label={muted ? `Unmute ${who}` : `Mute ${who}`} onClick={() => (muted ? speakAgain([of.id]) : mute(of.id))}>
        {muted ? <MicOff size={19} strokeWidth={2.1} aria-hidden="true" /> : <Mic size={19} strokeWidth={2.1} aria-hidden="true" />}
      </button>
      {films ? (
        <button
          type="button"
          className={cn(g.control, video !== "none" && g.controlOn, video === "none" && full && g.controlFull)}
          aria-label={video === "none" ? `Unlock ${who}'s video` : `Lock ${who}'s video`}
          onClick={() => {
            if (video !== "none") offVideo(of.id);
            else if (full) toast(VIDEO_FULL);
            else inviteToVideo(of.id);
          }}
        >
          {video === "off" ? <VideoOff size={20} strokeWidth={2.1} aria-hidden="true" /> : <Video size={20} strokeWidth={2.1} aria-hidden="true" />}
          {video === "none" ? <Lock size={11} strokeWidth={3} className={g.controlLock} aria-hidden="true" /> : null}
        </button>
      ) : null}
      <button type="button" className={cn(g.control, armed && g.controlArmed)} aria-label={armed ? `Take ${who} off the stage: tap again` : `Take ${who} off the stage`} onClick={() => (armed ? place(of.id, "listener") : setArmed(true))}>
        <UserMinus size={19} strokeWidth={2.1} aria-hidden="true" />
      </button>
    </>
  );
}

export function RoomGuests({
  seats,
  more,
  can,
  top,
  host,
  onClose,
}: {
  seats: readonly Seat[];
  more: number;
  can: Can;
  /** Where the drawer starts: under the video. */
  top?: string;
  /** The host's own: everybody's controls, and whether the video has every square taken.
   *  Without it they are nobody's. */
  host?: { full: boolean; onManage: (id: string) => void };
  onClose: () => void;
}) {
  const [part, setPart] = useState<SeatRole | "all">("all");
  const [finding, setFinding] = useState(false);
  const [typed, setTyped] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const keyboard = useKeyboardRoom();
  const words = typed.trim().toLowerCase().replace(/^@/, "");
  const found = words ? seats.filter((s) => s.username.toLowerCase().includes(words) || (s.name ?? "").toLowerCase().includes(words)) : seats;
  const asking = host ? found.filter((s) => s.hand && s.id !== YOU) : [];
  const parts = PARTS.filter((k) => part === "all" || part === k.role)
    .map((k) => {
      const people = found.filter((s) => s.role === k.role && !asking.includes(s));
      const count = seats.filter((s) => s.role === k.role).length + (k.role === "listener" ? more : 0);
      return { ...k, people: people.slice(0, DRAWN), rest: Math.max(0, people.length - DRAWN) + (k.role === "listener" ? more : 0), count };
    })
    .filter((k) => k.people.length > 0);
  // Inside the tap: a phone brings its keyboard up for nothing later.
  const find = () => {
    flushSync(() => setFinding(true));
    field.current?.focus();
  };

  return (
    <TallSheet
      label="Guests"
      room={keyboard}
      top={finding ? undefined : top}
      onClose={onClose}
      over={
        <>
          <div className={g.head}>
            <button type="button" className={g.headTool} aria-label="Close the guests" onClick={onClose}>
              <ChevronDown size={23} strokeWidth={2.3} aria-hidden="true" />
            </button>
            <div className={g.headWords}>
              <h2 className={g.headTitle}>Guests</h2>
              <p className={g.headCount}>
                <UserRound size={11} strokeWidth={2.6} aria-hidden="true" />
                {countCompact(seats.length + more)}
              </p>
            </div>
            <button type="button" className={g.headTool} aria-label="Search the guests" aria-expanded={finding} onClick={find}>
              <Search size={19} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
          {finding ? (
            <div className={cn(p.find, g.find, PANE)}>
              <Search size={16} strokeWidth={2.4} aria-hidden="true" />
              <input
                ref={field}
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Search"
                aria-label="Search the guests by name"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <button
                type="button"
                aria-label="Close the search"
                onClick={() => {
                  setTyped("");
                  setFinding(false);
                }}
              >
                <X size={16} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className={cn(p.pills, g.pills)} role="radiogroup" aria-label="Show">
              {([["all", "All"], ...PARTS.slice(1).flatMap((k) => (can.speakers || k.role !== "speaker" ? [[k.role, k.name] as const] : []))] as const).map(([key, name]) => (
                <button key={key} type="button" role="radio" aria-checked={part === key} className={cn(p.pill, part === key && g.pillOn)} onClick={() => setPart(key)}>
                  {name}
                </button>
              ))}
            </div>
          )}
        </>
      }
    >
      {asking.length > 0 ? (
        <section className={g.part}>
          <h3 className={g.partName}>Asking to speak</h3>
          {asking.map((s) => (
            <Guest
              key={s.id}
              of={s}
              onClose={onClose}
              end={
                <span className={g.answer}>
                  <button type="button" className={g.no} aria-label={`Not now, @${s.username}`} onClick={() => sayNo(s.id)}>
                    <X size={17} strokeWidth={2.6} aria-hidden="true" />
                  </button>
                  <button type="button" className={g.yes} aria-label={`Let @${s.username} speak`} onClick={() => place(s.id, "speaker")}>
                    <Check size={18} strokeWidth={2.8} aria-hidden="true" />
                  </button>
                </span>
              }
            />
          ))}
        </section>
      ) : null}
      {parts.map((k) => (
        <section key={k.role} className={g.part}>
          <h3 className={g.partName}>{k.name}</h3>
          {k.many ? (
            <p className={g.partCount}>
              {countCompact(k.count)} {k.count === 1 ? k.one : k.many}
            </p>
          ) : null}
          {k.people.map((s) => (
            <Guest
              key={s.id}
              of={s}
              onClose={onClose}
              end={
                host && s.id !== YOU ? (
                  <span className={g.controls}>
                    {s.role === "listener" ? null : <OnStage of={s} video={can.video} full={host.full} />}
                    <button type="button" className={g.control} aria-label={`Controls for @${s.username}`} aria-haspopup="dialog" onClick={() => host.onManage(s.id)}>
                      <Ellipsis size={20} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </span>
                ) : null
              }
            />
          ))}
          {k.rest > 0 && !words ? <p className={g.rest}>+{countCompact(k.rest)} more</p> : null}
        </section>
      ))}
      {parts.length + asking.length === 0 ? <EmptyList words={words ? "Nobody by that name" : `No ${PARTS.find((k) => k.role === part)?.name.toLowerCase() ?? "guests"} yet`} /> : null}
    </TallSheet>
  );
}
