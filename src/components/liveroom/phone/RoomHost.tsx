"use client";

// The host's drawer, from the arrow over the chat (ChatTools).
//
// Founder, 2026-12-27: "a drop down arrow right of the search icon, that activates the
// live room drawer for hosts ... Check web version to see what belongs in that drawer
// such as hand off host position or room, etc." and "Inside that drawer for hosts also
// needs to be a 'link chart button' that lets them search tokens and link them to the
// live room chart tab". And, two hours on: "May have to [simplify] the host drawer for
// mobile users and only apply what is most needed." So of the web's own controls
// (chrome/LiveTopBar's menu, host/HostInfoModal, chat/ChatDrawer's requests) it has the
// four a host needs with a phone in their hand: the chart, the guests, everybody's
// microphone, and handing the room on. MAXX AI's are in the chat it answers in (MaxxMenu).
// The names on the video, its layouts, overlays, OBS and ads stay on the desktop.
//
// Giving a room away is a slide, never a tap (founder, 2026-12-25). Ending it is the
// cross's two taps, in their own later words (ChatTools).

import { useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChartCandlestick, ChevronRight, Crown, Hand, MicOff, UsersRound, Video, X } from "lucide-react";
import { BadgeRow } from "@/components/org/BadgeIcon";
import p from "@/components/profile/phone/people.module.css";
import r from "@/components/rewards/phone/rewards.module.css";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import phone from "@/components/token/phone/phoneToken.module.css";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { CHIP } from "@/components/token/phone/SeedMarket";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList } from "@/components/token/phone/TabParts";
import { PANE } from "@/components/token/phone/TargetField";
import x from "@/components/token/phone/tokenTabs.module.css";
import { ArtImg } from "@/components/ui/ArtImg";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { LinkChart } from "./LinkChart";
import { UNDER_VIDEO, handedOver, leaveRoom } from "./openRoom";
import { COHOSTS, SPEAKERS, everybody, handOver, inviteToVideo, isMuted, link, mute, muteAll, offVideo, place, sendOut, speakAgain, useDesk, videoFull, type Desk, type Seat, type SeatRole } from "./roomDesk";
import g from "./roomDrawers.module.css";
import { RoomGuests, VIDEO_FULL } from "./RoomGuests";
import { useReader } from "./useReader";

/** A line of the drawer: it opens something, or it is a switch. */
function Row({ mark, bare = false, name, under, lit = false, on, end, onClick }: { mark: ReactNode; /** A picture of its own, with no tile round it. */ bare?: boolean; name: string; under?: string; /** Its second line asks for the host. */ lit?: boolean; /** A switch, and how it stands. */ on?: boolean; end?: ReactNode; onClick: () => void }) {
  const inside = (
    <>
      <span className={cn(r.sheetMark, bare && g.bare)} aria-hidden="true">
        {mark}
      </span>
      <span className={r.sheetWords}>
        <span className={cn(r.sheetName, "block truncate")}>{name}</span>
        {under ? <span className={cn(r.sheetUnder, "block truncate", lit && g.lit)}>{under}</span> : null}
      </span>
    </>
  );
  if (on !== undefined)
    return (
      <button type="button" role="switch" aria-checked={on} className={r.sheetRow} onClick={onClick}>
        {inside}
        <span className={cn(phone.switch, g.switch, on && x.switchOn)} aria-hidden="true">
          <span className={phone.knob} />
        </span>
      </button>
    );
  if (end)
    return (
      <div className={r.sheetRow}>
        <button type="button" className={g.rowDoor} aria-haspopup="dialog" onClick={onClick}>
          {inside}
        </button>
        {end}
      </div>
    );
  return (
    <button type="button" className={r.sheetRow} aria-haspopup="dialog" onClick={onClick}>
      {inside}
      <ChevronRight className={r.sheetChevron} size={18} aria-hidden="true" />
    </button>
  );
}

const nameOf = (s: Seat) => s.name || `@${s.username}`;

function Person({ of, desk, onBack, onClose }: { of: Seat; desk: Desk; onBack: () => void; onClose: () => void }) {
  const many = (role: SeatRole) => desk.seats.filter((s) => s.role === role && s.id !== of.id).length;
  const { can } = desk;
  const muted = isMuted(of);
  const parts: readonly { role: SeatRole; name: string; full: boolean }[] = [
    { role: "listener", name: "Listener", full: false },
    ...(can.speakers ? [{ role: "speaker" as const, name: "Speaker", full: many("speaker") >= SPEAKERS }] : []),
    { role: "cohost", name: "Co-host", full: many("cohost") >= COHOSTS },
  ];
  return (
    <ChartSheet title={nameOf(of)} under={`@${of.username}`} onBack={onBack} onClose={onClose} wide>
      <div className={can.speakers ? g.three : g.two} role="radiogroup" aria-label="Their part in the room">
        {parts.map((k) => (
          <button key={k.role} type="button" role="radio" aria-checked={of.role === k.role} disabled={k.full} className={cn(CHIP, "px-0 text-[14px] normal-case tracking-normal", of.role === k.role ? "bg-white text-black" : cn(PANE, k.full ? "text-[#6b6c76]" : "text-white"))} onClick={() => place(of.id, k.role)}>
            {k.name}
          </button>
        ))}
      </div>
      {of.role === "listener" ? null : (
        <div>
          <Row mark={<MicOff size={19} strokeWidth={2.1} />} name="Muted" on={muted} onClick={() => (muted ? speakAgain([of.id]) : mute(of.id))} />
          {can.video ? (
            <Row
              mark={<Video size={20} strokeWidth={2} />}
              name="On video"
              under={of.video === "off" ? "Their camera is off" : undefined}
              on={of.video !== "none"}
              onClick={() => {
                if (of.video !== "none") offVideo(of.id);
                else if (videoFull(desk)) toast(VIDEO_FULL);
                else inviteToVideo(of.id);
              }}
            />
          ) : null}
        </div>
      )}
      <SlideToConfirm
        label="Slide to remove them"
        side="sell"
        ready
        busy={false}
        onConfirm={() => {
          if (sendOut(of.id)) toast(`@${of.username} is out of the room`);
          onBack();
        }}
      />
    </ChartSheet>
  );
}

function HandOff({ desk, onBack, onClose }: { desk: Desk; onBack: () => void; onClose: () => void }) {
  const cohosts = desk.seats.filter((s) => s.role === "cohost");
  const [to, setTo] = useState(cohosts[0]?.id ?? null);
  const [go, setGo] = useState(false);
  const next = cohosts.find((s) => s.id === to);
  return (
    <ChartSheet title="Hand off the room" onBack={onBack} onClose={onClose} wide>
      {next ? (
        <>
          <div role="radiogroup" aria-label="The new host">
            {cohosts.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={s.id === to} className={cn(p.row, g.pick, s.id === to && g.picked)} onClick={() => setTo(s.id)}>
                <Avatar src={s.avatarUrl} alt={s.username} size={42} className="!rounded-[9px]" />
                <span className={p.words}>
                  <span className={p.name}>
                    <span className={p.nameWords}>{nameOf(s)}</span>
                    {s.badges.length > 0 ? <BadgeRow badges={[...s.badges]} size={15} /> : null}
                  </span>
                  <span className={p.handle}>@{s.username}</span>
                </span>
                <span className={g.dot} aria-hidden="true" />
              </button>
            ))}
          </div>
          <div className={g.two} role="radiogroup" aria-label="And you">
            {([false, true] as const).map((out) => (
              <button key={String(out)} type="button" role="radio" aria-checked={go === out} className={cn(CHIP, "px-0 text-[14px] normal-case tracking-normal", go === out ? "bg-white text-black" : cn(PANE, "text-white"))} onClick={() => setGo(out)}>
                {out ? "Leave the room" : "Stay as co-host"}
              </button>
            ))}
          </div>
          <SlideToConfirm
            label="Slide to hand it off"
            side="buy"
            ready
            busy={false}
            onConfirm={() => {
              toast(`@${next.username} is the host now`);
              onClose();
              if (go) leaveRoom();
              else {
                handOver(next.id);
                handedOver();
              }
            }}
          />
        </>
      ) : (
        <EmptyList words="No co-host to hand it to" />
      )}
    </ChartSheet>
  );
}

type At = "menu" | "guests" | "hand" | "link" | { person: string };

/** `first` is what it was opened for: the arrow's drawer, or one of its own by itself (the
 *  guests from the bar under the room, the link from an empty Chart tab). Back from
 *  anything goes there, and out of it closes. */
export function RoomHost({ first, onClose }: { first: "menu" | "guests" | "link"; onClose: () => void }) {
  const desk = useDesk();
  const me = useReader();
  const [at, setAt] = useState<At>(first);
  if (!desk) return null;
  const { linked } = desk;
  const asking = desk.seats.filter((s) => s.hand).length;
  const onStage = desk.seats.filter((s) => s.role !== "listener").length + 1;
  const person = typeof at === "object" ? desk.seats.find((s) => s.id === at.person) : undefined;
  const home = () => (at === first ? onClose() : setAt(first));
  // Inside the tap: the search's box has the reader in it, with the keyboard up.
  const search = () => flushSync(() => setAt("link"));

  let shown: ReactNode;
  if (at === "link") shown = <LinkChart onDone={onClose} onClose={home} />;
  else if (at === "guests") shown = <RoomGuests seats={everybody(desk, me)} more={desk.more} can={desk.can} top={UNDER_VIDEO} host={{ full: videoFull(desk), onManage: (id) => setAt({ person: id }) }} onClose={home} />;
  else if (person) shown = <Person of={person} desk={desk} onBack={() => setAt("guests")} onClose={onClose} />;
  else if (at === "hand") shown = <HandOff desk={desk} onBack={home} onClose={onClose} />;
  else
    shown = (
      <ChartSheet title="Your live room" onClose={onClose} wide>
        <div className={g.rows}>
          <Row
            mark={linked?.imageUrl ? <ArtImg src={linked.imageUrl} /> : <ChartCandlestick size={20} strokeWidth={2} />}
            bare={Boolean(linked?.imageUrl)}
            name="Link chart"
            under={linked ? `${linked.ticker} is on the Chart tab` : undefined}
            end={
              linked ? (
                <button type="button" className={g.off} aria-label={`Take ${linked.ticker} off the Chart tab`} onClick={() => link(null)}>
                  <X size={17} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : undefined
            }
            onClick={search}
          />
          <Row mark={asking > 0 ? <Hand size={19} strokeWidth={2} /> : <UsersRound size={19} strokeWidth={2} />} name="Guests" under={asking > 0 ? `${asking} asking to speak` : `${onStage} on stage`} lit={asking > 0} onClick={() => setAt("guests")} />
          <Row mark={<MicOff size={19} strokeWidth={2.1} />} name="Mute everyone" on={desk.hushed !== null} onClick={() => (desk.hushed ? speakAgain(desk.hushed) : muteAll())} />
          {desk.can.handOff ? <Row mark={<Crown size={19} strokeWidth={2} />} name="Hand off the room" onClick={() => setAt("hand")} /> : null}
        </div>
      </ChartSheet>
    );
  return createPortal(
    <div className="lg:hidden">
      {shown}
      <ScrollLock />
    </div>,
    document.body
  );
}
