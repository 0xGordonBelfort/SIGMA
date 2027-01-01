"use client";

// A frat's room on the phone: the chat kit (chat/phone/ChatShell) over the rooms API, with what the
// desktop's room has (frats/FratRoom). Who is in it opens from its head, the token it is linked to
// is pinned with the way to its chart, and what its founder can do stands in the menus of the room
// and of a message.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Ban, Copy, Diamond, Heart, Link2, MoreHorizontal, Pin, PinOff, Reply, Trash2, User, UserMinus, Users } from "lucide-react";
import { Bubble, DayLine, NoticeLine, type HeldLine } from "@/components/chat/phone/Bubble";
import { ChatHead, HeadButton } from "@/components/chat/phone/ChatHead";
import { ChatMiddle, ChatShell, ChatWaiting, type ChatShellHandle } from "@/components/chat/phone/ChatShell";
import { Composer, type ComposerHandle } from "@/components/chat/phone/Composer";
import { chatRows } from "@/components/chat/phone/lines";
import { MessageMenu, type MenuRow } from "@/components/chat/phone/MessageMenu";
import { PinnedBar, type PinnedItem } from "@/components/chat/phone/PinnedBar";
import { copyText } from "@/components/token/phone/copyText";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import type { RoomModerationAction } from "@/lib/chat/serverSync";
import { ensureRoomTokenPin } from "@/lib/chat/store";
import { formatUsdCompact } from "@/lib/communities/format";
import type { SerializedFrat } from "@/lib/frats/serialize";
import { REACTION_EMOJIS } from "@/lib/reactionEmojis";
import { formatCount } from "@/lib/streams/format";
import { toast } from "@/lib/ui/toast";
import { useLinkedToken } from "../useLinkedToken";
import { Banned } from "./Banned";
import { isFounder, mayEnter, membersWords, roomKeyOf } from "./frat";
import { FratMenu, type MenuWay } from "./FratMenu";
import s from "./frats.module.css";
import { LinkToken } from "./LinkToken";
import { Members } from "./Members";
import { FratArt } from "./parts";
import { MY_FRATS, useBack } from "./place";
import { inShort, keyOf, type RoomLine } from "./roomLines";
import { useFrat, type Me } from "./useFrat";
import { useFratChat } from "./useFratChat";

/** The desktop's list in a room. */
const EMOJIS = [...REACTION_EMOJIS, "💎"];
/** The market cap in the bar is read again so often. */
const CAP_MS = 60_000;

const ICON = { size: 20, strokeWidth: 2, "aria-hidden": true } as const;

/** Why there is nothing to read, where that is not for want of an answer. The desktop's words. */
const SHUT = {
  banned: "You've been banned from this chat",
  removed: "You were removed from this chat",
  outside: "Only members can enter this room",
  "signed-out": "You can't read this chat right now.",
  none: "Couldn't find this frat.",
} as const;

export function Room({ id, start, me }: { id: string; start: SerializedFrat | null; me: Me | null }) {
  const router = useRouter();
  const the = useFrat(id, start, me);
  const { frat, role } = the;
  const counter = useRef<HTMLSpanElement>(null);
  const chat = useFratChat(id, the, me, counter);
  const { talk, lines, give, again, drop, admin } = chat;
  const back = useBack(id);

  const shell = useRef<ChatShellHandle>(null);
  const box = useRef<ComposerHandle>(null);
  const [held, setHeld] = useState<HeldLine<RoomLine> | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<"more" | "members" | "link" | "banned" | null>(null);
  const shut = () => setDrawer(null);

  // ── What is drawn ──
  // A day later "Today" is another one: the days are read again with every message.
  const rows = useMemo(() => chatRows(lines, Date.now()), [lines]);
  const answered = answering === null ? undefined : lines.find((l) => l.id === answering);
  const jump = useCallback((to: string) => void shell.current?.jumpTo(to), []);
  const hold = useCallback((one: HeldLine<RoomLine>) => one.line.state === undefined && setHeld(one), []);
  const react = useCallback((line: RoomLine, emoji: string) => give(line.id, emoji, () => [...document.querySelectorAll<HTMLElement>("[data-line]")].find((el) => el.dataset.line === line.id)?.querySelector('button[aria-pressed="true"]') ?? null), [give]);
  const tryAgain = useCallback((line: RoomLine) => again(line.id), [again]);
  const discard = useCallback((line: RoomLine) => drop(line.id), [drop]);

  // ── What is pinned ──
  const mint = frat?.linkedMint ?? null;
  const { token } = useLinkedToken(mint, CAP_MS);
  const roomKey = roomKeyOf(id);
  // When it was linked, as the phone saw it: what is pinned after that stands before it.
  const [linkedAt, setLinkedAt] = useState(0);
  const { practice } = chat;
  const stamp = useCallback((fresh: boolean) => setLinkedAt(practice ? Date.now() : ensureRoomTokenPin(roomKey, fresh).at), [practice, roomKey]);
  const linked = mint !== null;
  useEffect(() => void (linked && stamp(false)), [linked, stamp]);
  const chart = `/trade-view-v2/${encodeURIComponent(mint ?? "")}`;
  const profile = `/sq/${encodeURIComponent(id)}/profile`;
  const act = async (of: string, action: RoomModerationAction, done?: string) => {
    const no = await talk?.moderate(of, action);
    if (no) shell.current?.say(no);
    else if (done && no === null) shell.current?.say(done);
  };
  const pins: (PinnedItem & { at: number })[] = chat.pins.map(({ m, at }) => ({ id: m.id, words: inShort(m), at, onUnpin: admin ? () => void act(m.id, "unpin") : undefined }));
  if (mint && token) {
    const words = [`$${token.ticker}`, ...(token.marketCapUsd === null ? [] : [formatUsdCompact(token.marketCapUsd)]), token.name].join(" · ");
    pins.push({ id: mint, words, picture: token.imageUrl, at: linkedAt, act: { label: "Chart", onPress: () => router.push(chart) } });
    pins.sort((a, b) => b.at - a.at);
  }

  // ── What can be done ──
  const sendable = mayEnter(role) && (chat.standing === "here" || chat.standing === "reading" || chat.standing === "lost");
  const who = held?.line;
  const menu: MenuRow[] = who
    ? [
        ...(sendable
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
        ...(who.text.trim() ? [{ key: "copy", label: "Copy", icon: <Copy {...ICON} />, onPick: () => void copyText(who.text).then((ok) => shell.current?.say(ok ? "Copied" : "Couldn't copy it")) }] : []),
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
  const ways: MenuWay[] = [
    ...(isFounder(role) ? [{ name: "Link a token", icon: <Link2 {...ICON} />, onPick: () => setDrawer("link") }] : []),
    { name: "Members", icon: <Users {...ICON} />, onPick: () => setDrawer("members") },
    { name: "View profile", icon: <User {...ICON} />, onPick: () => router.push(profile) },
    ...(admin ? [{ name: "Banned users", icon: <Ban {...ICON} />, onPick: () => setDrawer("banned") }] : []),
  ];

  // ── How it stands ──
  // Who is not on the list is not let in: that is known before the room has answered.
  const standing = the.state === "none" ? "none" : frat && chat.standing === "reading" && !mayEnter(role) ? "outside" : chat.standing;
  const closed = standing === "here" || standing === "reading" || standing === "lost" ? null : SHUT[standing];
  return (
    <>
      <ChatShell
        ref={shell}
        label={frat?.name ?? "Frat"}
        onBack={back}
        head={
          <ChatHead
            onBack={back}
            picture={frat ? <FratArt frat={frat} size={40} /> : the.state === "none" ? null : <span className={s.art} style={{ width: 40, height: 40, borderRadius: 10 }} />}
            name={frat?.name ?? ""}
            under={
              frat ? (
                <span className={s.under}>
                  {membersWords(frat.members.length)}
                  {chat.hearts > 0 ? (
                    <span className={s.total} aria-label={`${chat.hearts} hearts`}>
                      <Heart size={12} strokeWidth={2.4} fill="currentColor" className={s.heart} aria-hidden="true" />
                      {formatCount(chat.hearts)}
                    </span>
                  ) : null}
                  {chat.diamonds > 0 ? (
                    <span ref={counter} className={s.total} aria-label={`${chat.diamonds} diamonds`}>
                      <Diamond size={12} strokeWidth={2.4} className={s.diamond} aria-hidden="true" />
                      {formatCount(chat.diamonds)}
                    </span>
                  ) : null}
                </span>
              ) : undefined
            }
            onOpen={frat ? () => setDrawer("members") : undefined}
            aside={
              frat ? (
                <HeadButton label="More" onClick={() => setDrawer("more")}>
                  <MoreHorizontal size={21} strokeWidth={2.2} aria-hidden="true" />
                </HeadButton>
              ) : null
            }
          />
        }
        pinned={closed ? null : <PinnedBar items={pins} onOpen={(pin) => (pin.id !== mint ? jump(pin.id) : pins.length === 1 ? router.push(chart) : undefined)} />}
        foot={
          sendable ? (
            <Composer
              ref={box}
              emojis={EMOJIS}
              photos={{ to: "/api/upload/chat-media", practice: the.pretend }}
              reply={answered ? { name: answered.mine ? "yourself" : answered.name, words: inShort(answered) } : null}
              onReplyOff={() => setAnswering(null)}
              onSend={(words, image) => {
                talk?.send(words, image, answered?.message ?? null);
                setAnswering(null);
                shell.current?.toEnd();
              }}
            />
          ) : null
        }
      >
        {closed ? (
          <ChatMiddle>
            <EmptyList words={closed} />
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
        ) : the.state === "lost" || standing === "lost" ? (
          <ChatMiddle>
            <ReadAgain onAgain={() => (the.state === "lost" ? void the.reread() : talk?.wake())} />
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
      {drawer === "members" ? <Members the={the} onClose={shut} /> : null}
      {drawer === "banned" && talk ? <Banned talk={talk} onClose={shut} /> : null}
      {drawer === "link" ? (
        <LinkToken
          the={the}
          onClose={shut}
          onLinked={(ticker) => {
            stamp(true);
            talk?.announce(`You linked $${ticker} to the frat`);
            shell.current?.toEnd();
          }}
        />
      ) : null}
      {drawer === "more" ? (
        <FratMenu
          the={the}
          ways={ways}
          onClose={shut}
          onLeft={() => {
            shut();
            toast(`You left ${frat?.name ?? "the frat"}`);
            router.replace(MY_FRATS);
          }}
        />
      ) : null}
    </>
  );
}
