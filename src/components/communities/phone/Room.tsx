"use client";

// A coin's community on the phone: the chat kit (chat/phone/ChatShell) over the rooms API, with
// what the desktop's page has round its room (../CommunityPage). Who may read it and who may write
// in it is the server's to say, with every look at the room. Here it is only drawn: whoever holds
// too little reads what it takes, and has the way to buy.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Ban, ChartLine, Copy, Diamond, Heart, Loader2, Lock, MoreHorizontal, Pin, PinOff, Reply, Trash2, User, UserMinus } from "lucide-react";
import { Bubble, DayLine, NoticeLine, type HeldLine } from "@/components/chat/phone/Bubble";
import { ChatHead, HeadButton } from "@/components/chat/phone/ChatHead";
import { ChatMiddle, ChatShell, ChatWaiting, type ChatShellHandle } from "@/components/chat/phone/ChatShell";
import { Composer, type ComposerHandle } from "@/components/chat/phone/Composer";
import { chatRows } from "@/components/chat/phone/lines";
import { MessageMenu, type MenuRow } from "@/components/chat/phone/MessageMenu";
import { PinnedBar, type PinnedItem } from "@/components/chat/phone/PinnedBar";
import { Banned } from "@/components/frats/phone/Banned";
import { inShort, keyOf, type RoomLine } from "@/components/frats/phone/roomLines";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { useEnterRoom } from "@/components/liveroom/phone/useEnterRoom";
import { copyText } from "@/components/token/phone/copyText";
import { timeLeft } from "@/components/token/phone/tabMath";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import type { RoomModerationAction } from "@/lib/chat/serverSync";
import { PRE_LAUNCH_BOARD } from "@/lib/marketing/boardRows";
import { REACTION_EMOJIS } from "@/lib/reactionEmojis";
import { formatCount } from "@/lib/streams/format";
import { ClaimPane } from "./ClaimPane";
import { CoinArt } from "./CoinArt";
import s from "./community.module.css";
import { chartOf, holdWords, profileAt, type Me, type RoomOf } from "./rules";
import { RoomMenu, type RoomWay } from "./RoomMenu";
import { useBack } from "./useBack";
import { useCommunityChat, type Made } from "./useCommunityChat";
import { useMembership } from "./useMembership";
import { useOpened } from "./useOpened";
import { usePractice } from "./usePractice";
import { useProfilePin } from "./useProfilePin";

/** The desktop's list in a room. */
const EMOJIS = [...REACTION_EMOJIS, "💎"];
/** What is left of an airdrop is told to the minute. */
const TICK_MS = 30_000;

const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const;

/** The time, and 0 until the page is awake. */
function useTicking(on: boolean): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

export function Room({ of, me }: { of: RoomOf; me: Me | null }) {
  const router = useRouter();
  const back = useBack();
  const enter = useEnterRoom();
  const { openRoom } = useLiveRoom();
  const { mint, name, ticker, creator, airdrop, claim, demo = false, gated = true, chatEnabled = true } = of;
  /** From elsewhere: everybody is in it. */
  const far = of.memberCount === null;
  const practice = usePractice(of.sample !== undefined);

  // ── The room and who is in it ──
  const member = useMembership(of, practice === true);
  const opened = useOpened({ mint, there: of.there, practice });
  const first = useRef({ of, me });
  const made = useMemo<Made | null>(() => {
    const { of: room, me: who } = first.current;
    if (!who) return null;
    if (practice) return async () => (await import("./samples")).practiceRoom(room, who);
    return demo ? async () => (await import("./sampleRoom")).sampleRoom(room, who) : null;
  }, [practice, demo]);
  const counter = useRef<HTMLSpanElement>(null);
  const { standing, admin, lines, talk, give, ...chat } = useCommunityChat({
    mint,
    me,
    there: chatEnabled && practice !== null && opened.state === "here",
    made,
    practice: practice === true,
    joined: member.joined,
    gone: member.gone,
    counter,
  });
  const shelf = useProfilePin({ mint, ticker, mine: me !== null && member.joined && !far && !demo && practice !== null, practice: practice === true });

  const shell = useRef<ChatShellHandle>(null);
  const box = useRef<ComposerHandle>(null);
  const [held, setHeld] = useState<HeldLine<RoomLine> | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<"more" | "banned" | null>(null);
  const shut = () => setDrawer(null);
  const say = (words: string) => shell.current?.say(words);

  // ── What is drawn ──
  // A day later "Today" is another one: the days are read again with every message.
  const rows = useMemo(() => chatRows(lines, Date.now()), [lines]);
  const answered = answering === null ? undefined : lines.find((l) => l.id === answering);
  const jump = useCallback((to: string) => void shell.current?.jumpTo(to), []);
  const hold = useCallback((one: HeldLine<RoomLine>) => one.line.state === undefined && setHeld(one), []);
  const react = useCallback((line: RoomLine, emoji: string) => give(line.id, emoji, () => [...document.querySelectorAll<HTMLElement>("[data-line]")].find((el) => el.dataset.line === line.id)?.querySelector('button[aria-pressed="true"]') ?? null), [give]);
  const tryAgain = useCallback((line: RoomLine) => talk?.again(line.id), [talk]);
  const discard = useCallback((line: RoomLine) => talk?.drop(line.id), [talk]);

  // ── Where else it leads ──
  const chart = airdrop?.trades === false ? null : chartOf(mint);
  const page = profileAt(of);
  const live = of.creatorLive === true && creator.handle !== "";
  const host = of.creatorStreamHost;
  const join = () => {
    if (!of.creatorStreamId) return openRoom(`space-${creator.handle}`);
    const by = host ?? { id: "", username: creator.handle, displayName: null, avatarUrl: creator.avatarUrl };
    enter({ id: of.creatorStreamId, title: of.creatorStreamTitle || `$${ticker} space`, backgroundUrl: null, creator: by, who: by, beside: null, others: 0 }, me !== null && by.id === me.id);
  };
  const now = useTicking(airdrop !== undefined);
  const left = airdrop && now > 0 ? timeLeft(Date.parse(airdrop.closesAt), now) : "Closed";

  // ── What is pinned: what goes on now, and then what was pinned last ──
  const act = async (id: string, action: RoomModerationAction, done?: string) => {
    const no = await talk?.moderate(id, action);
    if (no) say(no);
    else if (done && no === null) say(done);
  };
  const pins: (PinnedItem & { open: () => void })[] = [];
  if (live) pins.push({ id: "live", words: `@${host?.username ?? creator.handle} is live`, picture: host?.avatarUrl ?? creator.avatarUrl, act: { label: "Join", onPress: join }, open: join });
  if (airdrop && left !== "Closed") {
    const open = () => router.push(`/leaderboard?board=${PRE_LAUNCH_BOARD}&coin=${encodeURIComponent(airdrop.tag)}`);
    pins.push({ id: "airdrop", words: `Airdrop leaderboard · ${left} left`, act: { label: "Open", onPress: open }, open });
  }
  for (const { m } of chat.pins) pins.push({ id: m.id, words: inShort(m), onUnpin: admin ? () => void act(m.id, "unpin") : undefined, open: () => jump(m.id) });

  // ── What can be done ──
  const open = standing === "here" || standing === "reading" || standing === "lost";
  const writes = chatEnabled && open && me !== null && (member.joined || admin);
  const turn = async (joining: boolean) => {
    const no = await member.turn(joining);
    if (no) return no;
    if (joining) {
      talk?.announce("You joined the chat");
      shell.current?.toEnd();
    } else {
      // Whoever holds too little reads it only while they are in it.
      chat.reopen();
      say("You left the chat");
    }
    return null;
  };
  const who = held?.line;
  const menu: MenuRow[] = who
    ? [
        ...(writes
          ? [
              {
                key: "reply",
                label: "Reply",
                icon: <Reply {...ICON} />,
                onPick: () => {
                  setAnswering(who.id);
                  box.current?.focus();
                },
              },
            ]
          : []),
        ...(admin ? [who.pinned ? { key: "pin", label: "Unpin", icon: <PinOff {...ICON} />, onPick: () => void act(who.id, "unpin") } : { key: "pin", label: "Pin", icon: <Pin {...ICON} />, onPick: () => void act(who.id, "pin") }] : []),
        ...(who.text.trim() ? [{ key: "copy", label: "Copy", icon: <Copy {...ICON} />, onPick: () => void copyText(who.text).then((ok) => say(ok ? "Copied" : "Couldn't copy it")) }] : []),
        ...(admin && !who.mine ? [{ key: "warn", label: "Warn", icon: <AlertTriangle {...ICON} />, onPick: () => void act(who.id, "warn") }] : []),
        ...(admin ? [{ key: "delete", label: "Delete", red: true, slide: "Slide to delete", icon: <Trash2 {...ICON} />, onPick: () => void act(who.id, "delete", "Message deleted") }] : []),
        ...(admin && !who.mine
          ? [
              { key: "kick", label: "Kick", red: true, slide: "Slide to kick", icon: <UserMinus {...ICON} />, onPick: () => void act(who.id, "kick") },
              { key: "ban", label: "Ban", red: true, slide: "Slide to ban", icon: <Ban {...ICON} />, onPick: () => void act(who.id, "ban") },
            ]
          : []),
      ]
    : [];
  const ways: RoomWay[] = [
    ...(page ? [{ name: "View profile", icon: <User {...ICON} />, onPick: () => router.push(page) }] : []),
    ...(shelf.on === null ? [] : [{ name: shelf.on ? "Unpin from profile" : "Pin to profile", icon: shelf.on ? <PinOff {...ICON} /> : <Pin {...ICON} />, onPick: () => void shelf.turn().then(say) }]),
    ...(admin && open ? [{ name: "Banned users", icon: <Ban {...ICON} />, onPick: () => setDrawer("banned") }] : []),
  ];
  const mine = !far && me !== null && (member.joined || admin);

  // ── How it stands ──
  const lost = opened.state === "lost" || standing === "lost";
  const closed = !chatEnabled || standing === "no-chat" ? "No community chat" : me === null || standing === "shut" || standing === "none" ? "You can't read this chat right now." : standing === "banned" ? "You've been banned from this chat" : standing === "locked" ? `${holdWords(of)} to read this chat.` : null;
  const members = member.members;
  return (
    <>
      <ChatShell
        ref={shell}
        label={name}
        onBack={back}
        head={
          <ChatHead
            onBack={back}
            picture={<CoinArt ticker={ticker} imageUrl={of.imageUrl} size={40} />}
            name={name}
            href={page ?? undefined}
            under={
              <span className={s.under}>
                <span>{members === null ? `$${ticker}` : `${formatCount(members)} ${members === 1 ? "member" : "members"}`}</span>
                {gated && chatEnabled ? <Lock size={12} strokeWidth={2.4} className={s.lock} role="img" aria-label={holdWords(of)} /> : null}
                {chat.hearts > 0 && open && chatEnabled ? (
                  <span className={s.total} aria-label={`${chat.hearts} hearts`}>
                    <Heart size={12} strokeWidth={2.4} fill="currentColor" className={s.heart} aria-hidden="true" />
                    {formatCount(chat.hearts)}
                  </span>
                ) : null}
                {chat.diamonds > 0 && open && chatEnabled ? (
                  <span ref={counter} className={s.total} aria-label={`${chat.diamonds} diamonds`}>
                    <Diamond size={12} strokeWidth={2.4} className={s.diamond} aria-hidden="true" />
                    {formatCount(chat.diamonds)}
                  </span>
                ) : null}
              </span>
            }
            aside={
              <>
                {chart ? (
                  <HeadButton label={`${name} chart`} onClick={() => router.push(chart)}>
                    <ChartLine size={20} strokeWidth={2.2} aria-hidden="true" />
                  </HeadButton>
                ) : null}
                {mine ? (
                  <HeadButton label="More" onClick={() => setDrawer("more")}>
                    <MoreHorizontal size={21} strokeWidth={2.2} aria-hidden="true" />
                  </HeadButton>
                ) : null}
              </>
            }
          />
        }
        pinned={
          <>
            {claim && practice !== null ? <ClaimPane claim={claim} practice={practice} /> : null}
            <PinnedBar items={pins} onOpen={(pin) => pins.find((p) => p.id === pin.id)?.open()} />
          </>
        }
        foot={
          writes ? (
            <Composer
              ref={box}
              emojis={EMOJIS}
              photos={{ to: "/api/upload/chat-media", practice: practice === true || demo }}
              reply={answered ? { name: answered.mine ? "yourself" : answered.name, words: inShort(answered) } : null}
              onReplyOff={() => setAnswering(null)}
              onSend={(words, image) => {
                talk?.send(words, image, answered?.message ?? null);
                setAnswering(null);
                shell.current?.toEnd();
              }}
            />
          ) : standing === "here" && chatEnabled ? (
            <div className={s.foot}>
              <button type="button" className={s.go} disabled={member.busy} onClick={() => void turn(true).then((no) => no && say(no))}>
                {member.busy ? <Loader2 size={18} className="animate-spin" aria-label="Joining" /> : "Join"}
              </button>
            </div>
          ) : standing === "locked" && chart ? (
            <div className={s.foot}>
              <button type="button" className={s.go} onClick={() => router.push(chart)}>
                Buy ${ticker}
              </button>
            </div>
          ) : null
        }
      >
        {closed ? (
          <ChatMiddle>
            <EmptyList words={<span className={s.even}>{closed}</span>} under={closed === "No community chat" ? `The creator launched ${name} ($${ticker}) without a community chat.` : undefined} />
          </ChatMiddle>
        ) : rows.length > 0 ? (
          rows.map((row) =>
            row.kind === "day" ? (
              <DayLine key={row.key} words={row.words} />
            ) : row.line.notice ? (
              <NoticeLine key={row.line.id} line={row.line} />
            ) : (
              <Bubble key={keyOf(row.line)} line={row.line} first={row.first} last={row.last} people onHold={hold} onReact={react} onJump={jump} onAgain={tryAgain} onDrop={discard} />
            )
          )
        ) : lost ? (
          <ChatMiddle>
            <ReadAgain onAgain={() => (opened.state === "lost" ? opened.again() : talk?.wake())} />
          </ChatMiddle>
        ) : standing === "reading" ? (
          <ChatWaiting />
        ) : (
          <ChatMiddle>
            <EmptyList words="No messages yet" />
          </ChatMiddle>
        )}
      </ChatShell>
      {held ? <MessageMenu held={held} emojis={EMOJIS} onReact={react} rows={menu} onClose={() => setHeld(null)} /> : null}
      {drawer === "banned" && talk ? <Banned talk={talk} onClose={shut} /> : null}
      {drawer === "more" ? <RoomMenu name={name} ways={ways} leave={member.joined ? () => turn(false) : undefined} onLeft={shut} onClose={shut} /> : null}
    </>
  );
}
