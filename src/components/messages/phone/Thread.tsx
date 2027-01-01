"use client";

// A conversation on the phone. Founder, 2026-12-30, of the desktop's thread in a phone's width: it
// does not look like the rest of the app, it is hard to tell how to get out of it, and what can be
// done with a message hangs on 24 px dots. So it is a page of its own: the chat kit
// (chat/phone/ChatShell) over the same routes as the desktop's (useThread).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Pin, PinOff, Reply, Trash2 } from "lucide-react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { CHAT_REACTION_EMOJIS } from "@/components/chat/MessagePrimitives";
import { Bubble, DayLine, type HeldLine } from "@/components/chat/phone/Bubble";
import { ChatMiddle, ChatShell, ChatWaiting, type ChatShellHandle } from "@/components/chat/phone/ChatShell";
import { Composer, StagedCard, type ComposerHandle } from "@/components/chat/phone/Composer";
import { chatRows } from "@/components/chat/phone/lines";
import { MessageMenu, type MenuRow } from "@/components/chat/phone/MessageMenu";
import { PinnedBar, type PinnedItem } from "@/components/chat/phone/PinnedBar";
import { copyText } from "@/components/token/phone/copyText";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { demoThreadMessages } from "@/lib/demoMessages";
import type { DMAttachment } from "@/lib/dmAttachment";
import { takePendingShare } from "@/lib/pendingShare";
import { markDemoConversationSeen } from "../useUnreadMessages";
import { forget } from "./listPlace";
import { SmallCard, ThreadCard } from "./ThreadCard";
import { LIST, ThreadHead, threadName, useWayBack } from "./ThreadHead";
import { ThreadMembers } from "./ThreadMembers";
import { inShort, lineMaker, MOST, nameOf, pinsOf, type ThreadLine, type ThreadMessage, type ThreadUser } from "./threadLines";
import { useThread } from "./useThread";

export interface ThreadProps {
  id: string;
  /** The reader's own id. */
  me: string;
  isGroup: boolean;
  title: string | null;
  /** Everybody else in it. */
  others: ThreadUser[];
  /** A practice run's own conversation (threadSamples.ts): it is nowhere else. */
  sample?: ThreadMessage[];
}

export function Thread({ id, me, isGroup, title, others: first, sample: given }: ThreadProps) {
  const router = useRouter();
  const demo = useDemoMode();
  // The server makes another one with every refresh: what was said in this one stays.
  const [sample] = useState(given);
  const local = useMemo(() => {
    const own: ThreadMessage[] = sample ?? demoThreadMessages(id, me, demo);
    return own.length > 0 ? own : null;
  }, [demo, id, me, sample]);
  const shell = useRef<ChatShellHandle>(null);
  const say = useCallback((words: string) => shell.current?.say(words), []);
  const thread = useThread({ id, me, others: first, local, say });
  const { messages, others, act, react, reach } = thread;
  const back = useWayBack(id);

  const box = useRef<ComposerHandle>(null);
  const [held, setHeld] = useState<HeldLine<ThreadLine> | null>(null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [card, setCard] = useState<DMAttachment | null>(null);
  const [people, setPeople] = useState(false);
  const [goal, setGoal] = useState<string | null>(null);

  // Something shared to this person from the trading desk waits for them once.
  useEffect(() => {
    const shared = takePendingShare();
    if (!shared?.attachment) return;
    setCard(shared.attachment);
    if (shared.text) box.current?.put(shared.text);
  }, []);
  useEffect(() => markDemoConversationSeen(id, demo), [id, demo]);

  // ── What is drawn ──
  const badges = useMemo(() => new Map(others.map((o) => [o.id, o.badges ?? []])), [others]);
  const lineOf = useMemo(() => lineMaker(me, badges), [me, badges]);
  // A day later "Today" is another one: the days are read again with every message.
  const rows = useMemo(() => chatRows(messages.map(lineOf), Date.now()), [messages, lineOf]);
  const pins = useMemo(() => pinsOf(messages), [messages]);
  const answered = answering === null ? undefined : messages.find((m) => m.id === answering && !m.deleted);

  /** To a message, which can be further up than what is loaded. */
  const jump = useCallback(
    (to: string) => {
      if (shell.current?.jumpTo(to)) return;
      void reach(to).then((found) => (found ? setGoal(to) : say("Couldn't load that message. Try again.")));
    },
    [reach, say]
  );
  useEffect(() => {
    if (goal !== null && shell.current?.jumpTo(goal)) setGoal(null);
  }, [goal, rows]);

  const hold = useCallback((one: HeldLine<ThreadLine>) => one.line.state === undefined && setHeld(one), []);
  const tapReaction = useCallback((line: ThreadLine, emoji: string) => void react(line.id, emoji), [react]);
  const { again, drop } = thread;
  const tryAgain = useCallback((line: ThreadLine) => again(line.message), [again]);
  const discard = useCallback((line: ThreadLine) => drop(line.message), [drop]);

  const menu: MenuRow[] = held
    ? [
        {
          key: "reply",
          label: "Reply",
          icon: <Reply size={20} strokeWidth={2} aria-hidden="true" />,
          onPick: () => {
            setAnswering(held.line.id);
            box.current?.focus();
          },
        },
        held.line.pinned
          ? { key: "pin", label: "Unpin", icon: <PinOff size={20} strokeWidth={2} aria-hidden="true" />, onPick: () => void act(held.line.id, "unpin") }
          : { key: "pin", label: "Pin", icon: <Pin size={20} strokeWidth={2} aria-hidden="true" />, onPick: () => void act(held.line.id, "pin") },
        ...(held.line.text.trim() ? [{ key: "copy", label: "Copy", icon: <Copy size={20} strokeWidth={2} aria-hidden="true" />, onPick: () => void copyText(held.line.text).then((ok) => say(ok ? "Copied" : "Couldn't copy it")) }] : []),
        ...(held.line.mine ? [{ key: "delete", label: "Delete", red: true, slide: "Slide to delete", icon: <Trash2 size={20} strokeWidth={2} aria-hidden="true" />, onPick: () => void act(held.line.id, "delete") }] : []),
      ]
    : [];

  /** Out of the group, and out of its page. */
  const gone = () => {
    forget();
    router.replace(LIST);
  };

  const name = threadName(isGroup, title, others);
  return (
    <>
      <ChatShell
        ref={shell}
        label={name}
        onBack={back}
        older={thread.state === "here" ? thread.older : undefined}
        head={<ThreadHead isGroup={isGroup} title={title} others={others} onPeople={() => setPeople(true)} onBack={back} />}
        pinned={<PinnedBar items={pins.map((m): PinnedItem => ({ id: m.id, words: inShort(m), onUnpin: () => void act(m.id, "unpin") }))} onOpen={(pin) => jump(pin.id)} />}
        foot={
          <Composer
            ref={box}
            most={MOST}
            emojis={CHAT_REACTION_EMOJIS}
            reply={answered ? { name: answered.sender.id === me ? "yourself" : nameOf(answered.sender), words: inShort(answered) } : null}
            onReplyOff={() => setAnswering(null)}
            filled={card !== null}
            over={
              card ? (
                <StagedCard label="Remove the card" onOff={() => setCard(null)}>
                  <SmallCard card={card} />
                </StagedCard>
              ) : null
            }
            onSend={(words) => {
              // What was said stands among the messages: they are read once more.
              if (thread.state === "failed") thread.retry();
              thread.send(words, card, answered ?? null);
              setCard(null);
              setAnswering(null);
              shell.current?.toEnd();
            }}
          />
        }
      >
        {thread.state === "waiting" ? (
          <ChatWaiting />
        ) : thread.state === "failed" ? (
          <ChatMiddle>
            <ReadAgain onAgain={thread.retry} />
          </ChatMiddle>
        ) : rows.length === 0 ? (
          <ChatMiddle>
            <EmptyList words="Say hello." />
          </ChatMiddle>
        ) : (
          rows.map((row) =>
            row.kind === "day" ? (
              <DayLine key={row.key} words={row.words} />
            ) : (
              <Bubble
                key={row.line.message.key ?? row.line.id}
                line={row.line}
                first={row.first}
                last={row.last}
                people={isGroup}
                card={row.line.message.attachment ? <ThreadCard card={row.line.message.attachment} /> : undefined}
                onHold={hold}
                onReact={tapReaction}
                onJump={jump}
                onAgain={tryAgain}
                onDrop={discard}
              />
            )
          )
        )}
      </ChatShell>
      {held ? <MessageMenu held={held} emojis={CHAT_REACTION_EMOJIS} onReact={tapReaction} rows={menu} onClose={() => setHeld(null)} /> : null}
      {people ? <ThreadMembers id={id} me={me} name={name} others={others} fixed={local !== null && !sample} onAdded={thread.setOthers} onLeft={gone} onClose={() => setPeople(false)} /> : null}
    </>
  );
}
