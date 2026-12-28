"use client";

// A real room on a phone: what it runs on, and no screen. The screen is the front page's
// (phone/PhoneRoom), the same one the sample rooms have. It shows the room's desk, which is
// written from here, and hands what is done in it to the driver this gives it (roomDesk.ts).
//
// LiveRoomHost keeps it mounted over every page of the app, so the room is heard while its
// reader looks at something else, until they leave it or it ends: "The live space must stay
// running and not be terminated" (founder).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { DisconnectReason } from "livekit-client";
import type { RoomPerson } from "@/lib/streams/followedRooms";
import { toast } from "@/lib/ui/toast";
import { MIC_COPY } from "../../audioCopy";
import { resetLiveChatForRoom } from "../../chat/liveChatStore";
import { useRoomChat } from "../../hooks/useRoomChat";
import { useRoomConnection } from "../../hooks/useRoomConnection";
import type { LiveRoomMeta } from "../../LiveRoomController";
import type { PreviewCurrentUser } from "../../NewLiveRoomPreview";
import { RoomAudioProvider } from "../../RoomAudioProvider";
import type { LiveParticipantRow } from "../../stage/liveAudience";
import { RoomParticipantsBridge } from "../../stage/RoomParticipantsBridge";
import { RoomSpeakingBridge } from "../../stage/RoomSpeakingBridge";
import { firstDesk, roomAsOpened } from "../firstDesk";
import { enterRoom, foundOut, roomNow } from "../openRoom";
import { REAL, YOU, drive, openDesk, write, type Driver } from "../roomDesk";
import { useMarks } from "../useMarks";
import { send } from "./ask";
import { deskOf, isRefusal, shutBy } from "./room";
import { RoomAway } from "./RoomAway";
import { RoomSoundBridge } from "./RoomSoundBridge";
import { useHand } from "./useHand";
import { useHearts } from "./useHearts";
import { useHosting } from "./useHosting";
import { useLinked } from "./useLinked";
import { usePilot } from "./usePilot";
import { usePins } from "./usePins";
import { useServerRoom } from "./useServerRoom";
import { useStageChat } from "./useStageChat";
import { useSuperChats } from "./useSuperChats";

const Subscribe = dynamic(() => import("@/components/creator-subs/CreatorSubscribeModal").then((m) => m.CreatorSubscribeModal), { ssr: false });

const NOBODY: ReadonlySet<string> = new Set();
/** A line that dropped is tried again after these, and at once when the phone is back. */
const AGAIN_MS = [2_000, 5_000, 10_000, 30_000];
/** Names whose marks are read before anybody looks for them: the stage's, and as many of the
 *  listeners as its page draws. */
const MARKED = 80;

const HEART = "\u2764\uFE0F";

/** The desktop's sentences on a microphone that stayed off (audioCopy.ts), as a phone says them. */
const MIC_WORDS: Readonly<Record<string, string>> = {
  [MIC_COPY.notReady]: "The sound isn't connected yet. Try again in a moment",
  [MIC_COPY.notPermitted]: "Leave the live room and come back in to speak",
  [MIC_COPY.blocked]: "Your microphone is blocked. Allow it in your browser's settings",
  [MIC_COPY.noDevice]: "No microphone found",
  [MIC_COPY.inUse]: "Another app is using your microphone",
};
const HOST_MUTED = "The host muted you";

export interface RealRoomProps {
  roomId: string;
  meta: LiveRoomMeta | null;
  currentUser: PreviewCurrentUser | null;
  /** To where its screen is. */
  onBack: () => void;
  onClose: () => void;
  /** It is over: no door opens it again. */
  onEnded: () => void;
}

export function RealRoom({ roomId, meta, currentUser, onBack, onClose, onEnded }: RealRoomProps) {
  const me = useMemo<RoomPerson | null>(() => (currentUser ? { id: currentUser.id, username: currentUser.username, displayName: currentUser.displayName ?? null, avatarUrl: currentUser.avatarUrl ?? null } : null), [currentUser]);
  const [opened] = useState(() => roomAsOpened(roomId, meta ?? undefined));
  const [asHost] = useState(meta?.viewerIsHost === true);
  // Its screen has it from the door it came through. One that was opened as wide as a desktop
  // is new to it.
  useLayoutEffect(() => {
    if (roomNow()?.room.id === roomId) return;
    enterRoom(opened, asHost);
    openDesk(firstDesk(opened, asHost));
  }, [roomId, opened, asHost]);

  // ── What its server says ──
  /** The reader ends it, so nobody has to tell them that it is over. */
  const ending = useRef(false);
  const over = useCallback(() => {
    if (ending.current) return;
    ending.current = true;
    toast("The live room has ended");
    onEnded();
  }, [onEnded]);
  const { room, mine, muted, read, stale, soon } = useServerRoom({ id: roomId, me: me?.id ?? null, asHost, onOver: over });

  // ── Its sound, and who is in it ──
  const connection = useRoomConnection(roomId, "AUDIO", { asHost: true, enabled: true });
  const { status, error, retry, micOn, micError, dismissMicError } = connection;
  const [wanted, setWanted] = useState(true);
  const [blocked, setBlocked] = useState(false);
  const [onAir, setOnAir] = useState<ReadonlySet<string>>(NOBODY);
  const [rows, setRows] = useState<LiveParticipantRow[]>([]);
  const start = useRef<(() => void) | null>(null);
  // A line that dropped takes nobody off the screen: they are there as they were.
  const here = useRef<LiveParticipantRow[] | null>(null);
  if (status === "connected") here.current = rows;
  const people = here.current;

  const tries = useRef(0);
  useEffect(() => {
    if (status === "connected") tries.current = 0;
    if (status !== "failed" || isRefusal(error)) return;
    const again = () => {
      tries.current += 1;
      retry();
    };
    const timer = window.setTimeout(again, AGAIN_MS[Math.min(tries.current, AGAIN_MS.length - 1)]);
    const seen = () => {
      if (document.visibilityState === "visible") again();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [status, error, retry]);

  const gone = (why: DisconnectReason | undefined) => {
    if (ending.current) return;
    if (why === DisconnectReason.ROOM_DELETED) return void read();
    if (why === DisconnectReason.PARTICIPANT_REMOVED) toast("The host took you out of the live room");
    else if (why === DisconnectReason.DUPLICATE_IDENTITY) toast("You're in this live room on another device");
    else return;
    onClose();
  };

  // ── At its door ──
  const { hand, raiseHand } = useHand({ id: roomId, me: me?.id ?? null, room, read, stale });
  const refused = status === "failed" && isRefusal(error) ? error : null;
  const host = room?.creator?.username ?? opened.creator.username;
  const shut = useMemo(() => shutBy(refused, host, hand), [refused, host, hand]);
  const [subscribing, setSubscribing] = useState(false);
  useEffect(() => {
    if (refused === "ENDED" || refused === "NOT_FOUND") return over();
    if (refused !== "BANNED" && refused !== "UNAUTHORIZED") return;
    toast(refused === "BANNED" ? "You can't join this live room" : "Sign in again to join a live room");
    onClose();
  }, [refused, over, onClose]);
  // Its host has answered whoever asked to come in, and the door says how.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && !hand && refused === "ACCESS_REQUEST_REQUIRED") retry();
    asked.current = hand;
  }, [hand, refused, retry]);

  // ── What is said and done in it ──
  // Before the chat's own effects, which read into the list this empties.
  useEffect(() => resetLiveChatForRoom(roomId, false), [roomId]);
  const chat = useRoomChat(roomId, { viewer: me, enabled: shut === null, onRefused: toast });
  const heart = useHearts(roomId);
  /** Whoever is on the screen: that is where the host has just tapped them. */
  const nameOf = (who: string): string => desk.seats.find((p) => p.id === who)?.username ?? "guest";
  const hosting = useHosting({ id: roomId, room, nameOf, read, stale });
  const { thoughts } = hosting;

  // ── Onto its desk ──
  const names = useMemo(() => [host, ...(room?.stage ?? []).map((p) => p.username), ...(room?.asking ?? []).map((a) => a.who.username), ...(people ?? []).slice(0, MARKED).map((p) => p.username)].filter(Boolean), [host, room, people]);
  const marksOf = useMarks(names);
  const known = opened.creator.username ? opened.creator : null;
  const desk = useMemo(
    () => deskOf({ me, known, asHost, room, muted, here: people, onAir, mic: micOn, hand, thoughts, others: opened.others, marksOf }),
    [me, known, asHost, room, muted, people, onAir, micOn, hand, thoughts, opened.others, marksOf]
  );
  const { you } = desk;
  const { pilot, setPilot } = usePilot({ id: roomId, room, read, stale });
  const { linked, link } = useLinked({ id: roomId, room, read, stale });
  const { pins, ready: hung, pin, unpin } = usePins({ id: roomId, me: me?.id ?? null, room, read, stale });
  const { stage, answering, sayOnStage } = useStageChat({ id: roomId, me: me?.id ?? null, onStage: you.role !== "listener" });
  const sound = wanted && !blocked && status !== "failed" && status !== "unavailable";
  const superChats = room?.superChats === true;
  const { paid, paying, payable, superChat } = useSuperChats({ id: roomId, me, enabled: shut === null && superChats, aloud: pilot.aloud && you.role === "host" });
  const can = useMemo(() => ({ ...REAL, superChat: superChats && payable }), [superChats, payable]);
  useLayoutEffect(() => {
    write(roomId, { can, ready: room !== null && !chat.loading && hung, shut, sound, reader: me ? { username: me.username, name: me.displayName, avatarUrl: me.avatarUrl } : undefined, ...desk, linked, pins, stage, answering, paid, paying, pilot: { on: pilot.on, aloud: pilot.aloud, knows: pilot.knows }, ...(room ? { graphic: room.graphic } : {}) });
  }, [roomId, can, room, chat.loading, hung, shut, sound, me, desk, linked, pins, stage, answering, paid, paying, pilot.on, pilot.aloud, pilot.knows]);
  useLayoutEffect(() => {
    if (room) foundOut(roomId, { ...(room.title ? { title: room.title } : {}), backgroundUrl: room.backgroundUrl, ...(room.creator ? { creator: room.creator, who: room.creator } : {}), beside: room.stage[0] ?? null }, mine);
  }, [roomId, room, mine]);

  // ── What the reader has to be told ──
  useEffect(() => {
    if (!micError) return;
    toast(you.muted ? HOST_MUTED : (MIC_WORDS[micError] ?? "Your microphone didn't turn on. Try again"));
    dismissMicError();
  }, [micError, dismissMicError, you.muted]);
  const wasMuted = useRef(false);
  useEffect(() => {
    if (you.role !== "listener" && wasMuted.current !== you.muted) toast(you.muted ? HOST_MUTED : "You can speak again");
    wasMuted.current = you.role !== "listener" && you.muted === true;
  }, [you.role, you.muted]);

  const leave = async (ends: boolean) => {
    if (!ends) return onClose();
    ending.current = true;
    const said = await send("POST", `/api/streams/${roomId}/end`, null);
    if (said.ok || said.code === "NOT_FOUND") {
      toast("Live room ended");
      onEnded();
      return;
    }
    ending.current = false;
    if (said.code === "FORBIDDEN") onClose();
    else toast("The live room is still on. Try again");
  };
  const driver: Driver = {
    ...hosting,
    room: roomId,
    link,
    pin,
    unpin,
    mic: (on) => {
      if (on && you.muted) toast(HOST_MUTED);
      else if (on !== micOn) void connection.toggleMic();
    },
    ask: raiseHand,
    sound: (on) => {
      setWanted(on);
      if (!on) return;
      if (status === "unavailable") toast("Sound isn't available right now");
      else if (status === "failed") retry();
      else start.current?.();
    },
    say: (words) => void chat.send(words),
    sayOnStage,
    superChat,
    pilot: setPilot,
    // Its server counts none of a host's own.
    react: (emoji) => {
      if (emoji === HEART && you.role !== "host") heart();
    },
    knock: () => {
      if (refused === "SUBSCRIBER_ONLY") setSubscribing(true);
      else if (refused === "ACCESS_REQUEST_REQUIRED") raiseHand(!hand);
    },
    leave: (ends) => void leave(ends),
  };
  // Every time it is drawn: what is done has to find the room as it is now.
  useLayoutEffect(() => drive(driver));

  const tiles = useMemo(() => Object.fromEntries([...desk.seats.map((p) => [p.username, p.id] as const), ...(me ? [[me.username, YOU] as const] : [])]), [desk.seats, me]);
  return (
    <>
      <div hidden>
        <RoomAudioProvider connection={connection} silent={!wanted}>
          <RoomParticipantsBridge onChange={setRows} onResync={soon} />
          <RoomSpeakingBridge identityToUserId={tiles} />
          <RoomSoundBridge onAir={(ids) => setOnAir(new Set(ids))} onBlocked={setBlocked} onGone={gone} start={start} />
        </RoomAudioProvider>
      </div>
      <RoomAway onBack={onBack} />
      {refused === "SUBSCRIBER_ONLY" ? (
        <Subscribe
          creator={{ username: connection.gate?.creatorUsername ?? host }}
          open={subscribing}
          onClose={() => setSubscribing(false)}
          onSubscribed={() => {
            setSubscribing(false);
            retry();
          }}
        />
      ) : null}
    </>
  );
}
