"use client";

// A live room on the phone's front page, in the carousel's place.
//
// Founder, 2026-12-27, over a picture of X's live video with "Live Chat | Replies"
// under it: "If the user clicks on the live rooms [bubble] in the header it opens a
// live room. Which means the [carousel] banner extends upward taking over the real
// estate that the user funds and deposit [button] sit on. And below it appear like the
// reference photo. With three tabs at the top and a small button [beside] the first tab,
// this looks like the Sigma logo. That button flips the chat back to the dex screen but
// the video screen stays put. ... Live room 3 tabs consist of Live Chat, [Stage] and
// the linked token / trading chart." (Stage was the timeline's comments for an hour:
// RoomStage.tsx has the words that changed it.)
//
// So while a room is on, the top of the page stands still: the mark, search, the room's
// red pill (RoomTop) and the orb, then the video where the balance and the carousel
// were. Under it is one of two halves, and the Sigma button goes between them:
//   room   Live Chat, Stage, Chart: the panel here, over the page. Live Chat is the Stage
//          Chat as well, to whoever is on stage (ChatTools' button, StageChat)
//   dex    Tokens, Perps, Thesis: the page's own board (feed/home/HomeBoard)
// The video is one element under both. A flip never draws it again.
//
// The timeline's comments on the room are behind the pill of the bar under it (RoomBar):
// the room's own post with its card, and everything written under that there, as a page
// that leaves the video in sight (roomPost.ts, post/phone/PhonePostPage). The post is the
// timeline's own card, so a comment, a reply, a heart and a reshare are what they are there.
// The room's bar stays where it is over that page and any other post's, with the box to
// reply in over it: X's ("they can see the spaces navigation bar on the bottom center").
//
// Beside the video is what those on stage have pinned from the timeline, a swipe away
// (RoomReel, pinning.ts).
//
// The names on it: "supposed to fade away as they start to talk and fade back in 2-4
// seconds after they stop", and whole, however long (the founder, the same day).
//
// ⚠️ ONE PAGE FOR BOTH KINDS OF ROOM. A sample one has its people from roomCast.ts and does
// everything here, in memory. A real one runs on real/RealRoom, mounted for the whole app: it
// writes the desk this shows (roomDesk.ts) and takes from it whatever is done here. What a real
// room's server has nothing for yet is not on the page (Desk.can): cameras, a clip, the room
// handed to another.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Volume2, VolumeX } from "lucide-react";
import h from "@/components/feed/home/home.module.css";
import { MaxSubscribeDrawer } from "@/components/feed/home/MaxSubscribeDrawer";
import nav from "@/components/nav/bottomNav.module.css";
import { PostCard } from "@/components/post/PostCard";
import { closePages, usePostPageOnTop } from "@/components/post/phone/onTop";
import { useKeyboardLeaves } from "@/components/post/phone/PhonePostPage";
import { ownReplies } from "@/components/post/phone/sampleReplies";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList } from "@/components/ui/EmptyList";
import type { FollowedRoom } from "@/lib/streams/followedRooms";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { sendLiveChat } from "../chat/liveChatStore";
import { ReactionsOverlay, type FloatingReaction } from "../stage/ReactionsOverlay";
import { setSpeakingVideoId } from "../stage/speakingVideoStore";
import { VideoStageGrid, type VideoParticipant } from "../stage/VideoStageGrid";
import { ChatTools } from "./ChatTools";
import { firstDesk } from "./firstDesk";
import { inFull } from "./inFull";
import { MaxxKnows } from "./MaxxKnows";
import { UNDER_VIDEO, clearRoom, isStrip, placeRoom, showUnder, type OpenRoom } from "./openRoom";
import { RoomBar, type MicState } from "./RoomBar";
import { pinnedSoon, sampleDesk } from "./roomCast";
import { RoomChart } from "./RoomChart";
import { RoomChat } from "./RoomChat";
import { SQUARES, YOU, askToSpeak, engine, everybody, openDesk, pinPost, setPilot, turnMic, turnSound, useDesk, type Desk, type PinnedPost, type Seat } from "./roomDesk";
import { RoomDots, RoomEdge } from "./RoomEdge";
import { RoomFlip } from "./RoomFlip";
import { RoomGuests } from "./RoomGuests";
import { hostDrawer } from "./roomLazy";
import { asAuthor, samplePost } from "./roomPost";
import { RoomReel } from "./RoomReel";
import { RoomStage, type Pop } from "./RoomStage";
import { ShareClip } from "./ShareClip";
import { StageChat } from "./StageChat";
import { useStill, useUnused } from "./still";
import { RealSuperChat, SampleSuperChat, type Paid } from "./SuperChatSheet";
import { useReader } from "./useReader";
import s from "./phoneRoom.module.css";

const RoomHost = hostDrawer.Component;

const TABS = ["chat", "stage", "chart"] as const;
type RoomTab = (typeof TABS)[number];

/** What somebody's camera shows in a sample room, and that of whoever is none of these. */
const SAMPLE_CAMERAS: Readonly<Record<string, string>> = {
  junodelta: "https://picsum.photos/id/64/900/600",
  leofounder: "https://picsum.photos/id/1005/900/600",
  ariascout: "https://picsum.photos/id/823/900/600",
  ronanmint: "https://picsum.photos/id/669/900/600",
  kirawave: "https://picsum.photos/id/836/1400/900",
  shippingdaily: "https://picsum.photos/id/1027/900/1100",
  tobimakes: "https://picsum.photos/id/1012/900/1100",
};
const OTHER_CAMERAS = [1011, 996, 839, 342, 646].map((id) => `https://picsum.photos/id/${id}/900/600`);
const cameraOf = (p: Seat) => SAMPLE_CAMERAS[p.username] ?? (p.id === YOU ? OTHER_CAMERAS[0] : OTHER_CAMERAS[1 + (p.username.length % (OTHER_CAMERAS.length - 1))]);

/** Whoever has a square: with their camera in it, or their picture until that is on. Where
 *  there are no cameras it is whoever is on stage. */
const isOnVideo = (p: Seat) => p.video !== "none";
const inSquares = (desk: Desk, seats: readonly Seat[]) => (desk.can.video ? seats.filter(isOnVideo) : seats.filter((p) => p.role !== "listener").slice(0, SQUARES));
const onVideo = (people: readonly Seat[]): VideoParticipant[] =>
  people.map((p) => ({
    host: {
      userId: p.id,
      username: p.username,
      displayName: null,
      avatarUrl: p.video === "on" ? cameraOf(p) : inFull(p.avatarUrl),
      badges: [...p.badges],
      isCreator: p.role === "host",
    },
    role: p.role === "host" ? undefined : "cohost",
    cameraOn: p.video === "on",
  }));

/** Who of a sample room is talking on the video: one after the other of those whose
 *  microphone is on, with a silence between long enough to see the name come back. In a
 *  real room the audio itself says so (RoomSpeakingBridge). */
const TALK_MS = 5_000;
const QUIET_MS = 5_500;
function useTalking(seats: readonly Seat[]) {
  const who = seats
    .filter((p) => isOnVideo(p) && p.live)
    .map((p) => p.id)
    .join(" ");
  useEffect(() => {
    if (!who) return;
    const ids = who.split(" ");
    let turn = 0;
    let timer = 0;
    const next = () => {
      const talks = turn % 2 === 0;
      setSpeakingVideoId(talks ? ids[(turn / 2) % ids.length] : null);
      turn += 1;
      timer = window.setTimeout(next, talks ? TALK_MS : QUIET_MS);
    };
    timer = window.setTimeout(next, QUIET_MS / 2);
    return () => {
      window.clearTimeout(timer);
      setSpeakingVideoId(null);
    };
  }, [who]);
}

/** How long a reaction is in the air, and over the reader's own picture. */
const FLIGHT_MS = 2_600;

function useReactions(): { floats: FloatingReaction[]; pop: Pop | null; react: (emoji: string) => void } {
  const [floats, setFloats] = useState<FloatingReaction[]>([]);
  const [pop, setPop] = useState<Pop | null>(null);
  const count = useRef(0);
  const react = (emoji: string) => {
    const key = ++count.current;
    const id = String(key);
    setFloats((all) => [...all.slice(-30), { id, left: 22 + Math.random() * 20, emoji, duration: FLIGHT_MS }]);
    setPop({ who: YOU, emoji, key });
    window.setTimeout(() => {
      setFloats((all) => all.filter((f) => f.id !== id));
      setPop((now) => (now?.key === key ? null : now));
    }, FLIGHT_MS);
  };
  return { floats, pop, react };
}

/** No handle is this long: they all stand whole. */
const WHOLE = 40;
const NOBODY: readonly Seat[] = [];

function Stage({ room, desk, seats, strip }: { room: FollowedRoom; desk: Desk | null; seats: readonly Seat[]; /** The keyboard has left it no more than a strip. */ strip: boolean }) {
  const people = useMemo(() => (desk ? onVideo(inSquares(desk, seats)) : []), [desk, seats]);
  const row = strip && people.length > 2;
  const sound = desk?.sound ?? true;
  useTalking(isDemoRoomId(room.id) ? seats : NOBODY);
  return (
    <section className={s.stage} aria-label={room.title}>
      {desk?.graphic ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={desk.graphic} alt="" className={s.graphic} />
      ) : people.length > 0 ? (
        <VideoStageGrid participants={people} orientation={row ? "row" : "landscape"} compact={row} handleChars={WHOLE} namesYield offDim={0.05} />
      ) : null}
      <button type="button" className={s.sound} data-room-sound="" aria-label={sound ? "Turn the sound off" : "Turn the sound on"} aria-pressed={!sound} onClick={() => turnSound(!sound)}>
        {sound ? <Volume2 size={17} strokeWidth={2.2} /> : <VolumeX size={17} strokeWidth={2.2} />}
      </button>
    </section>
  );
}

const NOTHING: readonly PinnedPost[] = [];
/** In a sample room, until somebody pins a post in front of the reader. */
const PINS_SOON_MS = 8_000;

export function PhoneRoom({
  open,
  maxx: has,
  viewer,
}: {
  open: OpenRoom;
  /** The reader has MAXX AI, whose co-pilot a room of theirs needs. */
  maxx: boolean;
  /** Who reads, to the posts here: nobody signed out comments. */
  viewer: string | null;
}) {
  // A practice run has whatever there is to try.
  const maxx = has || practiceOn();
  const { room, under, mine } = open;
  const inRoom = under === "room";
  const [tab, setTab] = useState<RoomTab>("chat");
  const me = useReader();
  const sample = isDemoRoomId(room.id);
  // Before the first frame, so that nothing of it is drawn without its people.
  useLayoutEffect(() => openDesk(sample ? sampleDesk(room, mine, maxx) : firstDesk(room, mine)), [sample, room, mine, maxx]);
  const desk = useDesk();
  const ready = desk?.ready ?? false;
  const all = useMemo(() => (desk ? everybody(desk, me) : NOBODY), [desk, me]);
  const linked = desk?.linked ?? null;
  const { floats, pop, react } = useReactions();
  // The host's own drawer, a listener's Super Chat, those from the bar under the room,
  // where a host's guests have their controls, and MAXX AI's: what it should know, and
  // its offer.
  const [drawer, setDrawer] = useState<"menu" | "super" | "guests" | "clip" | "link" | "knows" | "offer" | null>(null);
  const shut = () => setDrawer(null);
  useEffect(() => {
    if (mine) void hostDrawer.warm();
  }, [mine]);

  // Whoever is on stage turns their own microphone on and off; whoever listens asks
  // for one.
  const speaks = desk !== null && desk.you.role !== "listener";
  const mic: MicState = !desk ? "ask" : speaks ? (desk.you.live ? "on" : "off") : desk.you.hand ? "asked" : "ask";

  // From the audience up on stage, and from there on the video, with their own camera in the
  // top row (RoomTop).
  const host = all.find((p) => p.role === "host");
  const filmed = desk !== null && desk.you.video !== "none";
  const before = useRef<{ speaks: boolean; filmed: boolean } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const was = before.current;
    before.current = { speaks, filmed };
    if (!was || mine || !host) return;
    if (speaks && !was.speaks) toast(`@${host.username} brought you on stage`);
    else if (filmed && !was.filmed) toast(`@${host.username} unlocked your video`);
  }, [ready, speaks, filmed, mine, host]);

  // What hangs beside the video, and word of it when somebody else hangs something there.
  const pins = desk?.pins ?? NOTHING;
  const hung = useRef<readonly PinnedPost[] | null>(null);
  useEffect(() => {
    if (!ready) return;
    const was = hung.current;
    hung.current = pins;
    const [last] = pins;
    if (was && pins.length > was.length && last.by) toast(`@${last.by.username} pinned a post`);
  }, [ready, pins]);
  useEffect(() => {
    const soon = isDemoRoomId(room.id) ? pinnedSoon(room) : null;
    if (!soon) return;
    const timer = window.setTimeout(() => pinPost(soon), PINS_SOON_MS);
    return () => window.clearTimeout(timer);
  }, [room]);

  // Its post on the timeline, and the comments under that.
  const [now] = useState(() => Date.now());
  const inside = desk ? desk.seats.length + 1 + desk.more : room.others + 1;
  const post = useMemo(() => (sample ? samplePost(room, mine, me, inside, now) : null), [sample, room, mine, me, inside, now]);
  const author = useMemo(() => (sample ? asAuthor(me) : undefined), [sample, me]);
  const [commenting, setCommenting] = useState(false);
  const [written, setWritten] = useState(() => (post ? ownReplies(post.id).length : 0));
  const countComment = useCallback((by: 1 | -1) => setWritten((n) => n + by), []);
  const shutComments = useCallback(() => setCommenting(false), []);

  // The first tab is one of two chats: the room's, or that of those on stage.
  const [onStage, setOnStage] = useState(false);
  const staged = speaks && onStage;
  const backstage = desk?.stage.length ?? 0;
  const [heard, setHeard] = useState(0);
  const flip = () => {
    setHeard(backstage);
    setOnStage(!onStage);
  };
  const names: Readonly<Record<RoomTab, string>> = { chat: staged ? "Stage Chat" : "Live Chat", stage: "Stage", chart: "Chart" };

  // The bar's arrow puts the reader in the box, inside the tap: a phone brings its
  // keyboard up for nothing later. Out of the box, the bar is back.
  const [writing, setWriting] = useState(false);
  const going = useUnused(writing);
  const box = useRef<HTMLTextAreaElement>(null);
  const stageBox = useRef<HTMLTextAreaElement>(null);
  const write = () => {
    flushSync(() => {
      closePages();
      showUnder("room");
      setTab("chat");
      setWriting(true);
    });
    (staged ? stageBox : box).current?.focus();
  };
  const [paid, setPaid] = useState<ReadonlyMap<string, Paid>>(() => new Map());
  const say = (body: string) => sendLiveChat({ username: YOU, body });
  const sayInRoom = (body: string) => {
    const real = engine();
    if (real) real.say(body);
    else say(body);
  };

  // The keyboard is up for the room's own box, or for that of a post's page over it. The
  // video gives way for either.
  const left = useKeyboardLeaves();
  const typing = inRoom && writing ? left : null;
  const replying = usePostPageOnTop();
  const giving = typing ?? (replying ? left : null);

  useLayoutEffect(() => placeRoom(giving), [giving]);
  useLayoutEffect(() => clearRoom, []);
  // The room opens from the top row, and its video takes the page's own top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, []);

  // The icons over the chat and the bar under it are away while nobody touches the screen.
  const body = useRef<HTMLDivElement>(null);
  const still = useStill(inRoom && tab !== "chart" && !writing && !drawer && !commenting && !replying && !open.searching, body);

  // The token page has the bar of this tab; a room with nothing linked keeps its own.
  const charting = tab === "chart" && linked !== null;
  // A real room that has not let the reader in: why, in the chat's place, and nothing to do in it.
  const closed = desk?.shut ?? null;

  const bar = (
    <RoomBar
      mic={mic}
      onMic={() => (speaks ? turnMic(mic === "off") : askToSpeak(mic === "ask"))}
      asking={mine ? all.filter((p) => p.hand).length : 0}
      onGuests={speaks ? () => setDrawer("guests") : undefined}
      onReact={(emoji) => {
        react(emoji);
        engine()?.react(emoji);
      }}
      onClip={desk?.can.clip ? () => setDrawer("clip") : undefined}
      onWrite={write}
      comments={post ? Math.max(0, (post.counts?.comments ?? 0) + written) : null}
      reading={commenting}
      onComments={() => {
        closePages();
        setCommenting(!commenting);
      }}
    />
  );

  return createPortal(
    <div className="lg:hidden" data-phone-room={room.id}>
      <div className={s.plate} aria-hidden="true" />
      <RoomReel pins={pins} me={author} reader={me} viewer={viewer}>
        <Stage room={room} desk={desk} seats={all} strip={isStrip(giving)} />
      </RoomReel>
      {inRoom ? null : (
        <div className={s.edge}>
          <RoomDots />
        </div>
      )}
      <section
        className={cn(nav.root, s.panel, !inRoom && s.away)}
        style={typing ? { bottom: window.innerHeight - typing.top - typing.height } : undefined}
        aria-label="Live room"
        data-still={still ? "" : undefined}
      >
        <RoomEdge />
        <div className={cn(h.head, s.head, typing && s.away)}>
          <RoomFlip to="dex" />
          <div role="tablist" aria-label="Live room" className={h.views}>
            {TABS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`room-${key}`}
                aria-selected={tab === key}
                aria-controls="room-under"
                onClick={() => setTab(key)}
                className={h.view}
              >
                {names[key]}
              </button>
            ))}
          </div>
        </div>
        <div ref={body} id="room-under" role="tabpanel" aria-labelledby={`room-${tab}`} className={cn(s.body, typing && s.bodyAlone)}>
          <div className={cn(s.half, tab !== "chat" && s.away)}>
            <div className={cn(s.half, staged && s.away)}>
              {closed ? (
                <EmptyList words={closed.words} action={closed.act ? { label: closed.act, onClick: () => engine()?.knock() } : undefined} />
              ) : (
                <RoomChat room={room} me={me} box={box} writing={writing} going={going} up={typing !== null} paid={paid} say={sayInRoom} onOut={() => setWriting(false)} />
              )}
            </div>
            {desk && speaks ? (
              <div className={cn(s.half, !staged && s.away)}>
                <StageChat
                  desk={desk}
                  me={me}
                  box={stageBox}
                  writing={writing}
                  going={going}
                  up={typing !== null}
                  onPilot={() => (maxx || desk.pilot.on ? setPilot({ on: !desk.pilot.on }) : setDrawer("offer"))}
                  onKnows={() => setDrawer("knows")}
                  onOut={() => setWriting(false)}
                />
              </div>
            ) : null}
            {writing ? null : (
              <ChatTools
                room={room}
                stage={speaks ? { open: staged, news: !staged && backstage > heard, flip } : null}
                onSuperChat={speaks || closed || !desk?.can.superChat ? undefined : () => setDrawer("super")}
                onHost={mine ? () => setDrawer("menu") : undefined}
                ends={mine}
              />
            )}
          </div>
          <div className={cn(s.half, tab !== "stage" && s.away)}>
            <RoomStage
              seats={all}
              more={desk?.more ?? 0}
              pop={pop}
              copilot={desk?.pilot.on ?? false}
              onCopilot={
                speaks
                  ? () => {
                      setOnStage(true);
                      setTab("chat");
                    }
                  : undefined
              }
            />
          </div>
          {tab === "chart" && !linked ? (
            <div className={s.half}>
              <EmptyList words="No chart linked yet" action={mine ? { label: "Link chart", onClick: () => flushSync(() => setDrawer("link")) } : undefined} />
            </div>
          ) : null}
        </div>
        {charting || writing || closed ? null : bar}
      </section>
      {replying && !left ? <div className={cn(nav.root, s.over)}>{bar}</div> : null}
      {inRoom && charting ? <RoomChart linked={linked} /> : null}
      <div className={s.sky} aria-hidden="true">
        <ReactionsOverlay reactions={floats} />
      </div>
      {drawer === "super" && host && !sample ? <RealSuperChat host={host.username} onClose={shut} /> : null}
      {drawer === "super" && host && sample ? (
        <SampleSuperChat
          host={host.username}
          reader={me?.username ?? null}
          onClose={shut}
          onSend={(sent, words) => {
            const id = say(words);
            setPaid((was) => new Map(was).set(id, sent));
            shut();
          }}
        />
      ) : null}
      {mine && (drawer === "menu" || drawer === "guests" || drawer === "link") ? <RoomHost first={drawer} onClose={shut} /> : null}
      {!mine && desk && drawer === "guests" ? <RoomGuests seats={all} more={desk.more} can={desk.can} top={UNDER_VIDEO} onClose={shut} /> : null}
      {drawer === "clip" && host ? (
        <ShareClip
          title={room.title}
          host={host}
          onClose={shut}
          onPost={() => {
            shut();
            toast("Clip posted");
          }}
        />
      ) : null}
      {drawer === "knows" && desk ? (
        <MaxxKnows
          knows={desk.pilot.knows}
          onSave={(knows) => {
            setPilot({ knows });
            shut();
            // A real room says so once it is.
            if (sample) toast("Saved");
          }}
          onClose={shut}
        />
      ) : null}
      {drawer === "offer" ? <MaxSubscribeDrawer onClose={shut} /> : null}
      {post ? <PostCard post={post} viewerUserId={viewer} me={author} room={{ open: commenting, onCount: countComment, onBack: shutComments }} /> : null}
      {inRoom ? <ScrollLock /> : null}
    </div>,
    document.body
  );
}
