"use client";

// A conversation on the phone: its messages, kept live, and everything that can be done in it. The
// routes, the channel and the read mark are the desktop's (messages/ConversationThread); how an
// answer and the list on the screen go together is threadLines.ts.
//
// `local`: it is not on the server, as the inbox's own ones with the demo switch on are not: nothing
// is read, and what is done there changes the screen only. That last is so in a practice run too.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { tapped } from "@/components/chat/phone/lines";
import type { DMAttachment } from "@/lib/dmAttachment";
import { createClient } from "@/lib/supabase/client";
import { practiceOn } from "@/components/token/phone/practice";
import { actRefused, caughtUp, inShort, nameOf, PAGE, replaced, sameWords, sendRefused, settled, withOlder, type ThreadMessage, type ThreadUser } from "./threadLines";

const NONE: readonly ThreadMessage[] = [];
/** Enough for what comes one by one; a phone that was away reads a whole page. */
const FEW = 20;
/** How far up it looks for a message that was answered or pinned. */
const PAGES_UP = 8;
/** A phone without a connection would wait for minutes. */
const WAIT_MS = 20_000;

interface Said {
  status: number;
  message?: ThreadMessage;
  messages?: ThreadMessage[];
  reactions?: ThreadMessage["reactions"];
  conversation?: { others?: ThreadUser[] };
  error?: string;
}

/** What the server said. Null: no answer. */
async function ask(url: string, method = "GET", body?: unknown): Promise<Said | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const res = await fetch(url, {
      method,
      signal: stop.signal,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const said = (await res.json().catch(() => null)) as Omit<Said, "status"> | null;
    if (!res.ok) return { status: res.status, error: said?.error };
    return said && { ...said, status: 200 };
  } catch {
    // Every caller says itself what it means that none came.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function useThread({
  id,
  me,
  others: first,
  local,
  say,
}: {
  id: string;
  me: string;
  others: readonly ThreadUser[];
  local: readonly ThreadMessage[] | null;
  /** What was done with a message was refused, and why. Always the same function. */
  say: (words: string) => void;
}) {
  const base = `/api/conversations/${id}`;
  const [messages, setMessages] = useState(NONE);
  const [state, setState] = useState<"waiting" | "here" | "failed">("waiting");
  const [tries, setTries] = useState(0);
  const [others, setOthers] = useState(first);
  const [older, setOlder] = useState({ more: false, loading: false, failed: false });

  // What is on the screen, for an answer that comes later: several can be on their way at once.
  const now = useRef(messages);
  const change = useCallback((to: (was: readonly ThreadMessage[]) => readonly ThreadMessage[]) => {
    now.current = to(now.current);
    setMessages(now.current);
  }, []);
  const there = useRef(true);
  useEffect(() => {
    there.current = true;
    return () => {
      there.current = false;
    };
  }, []);

  /** Nothing of this goes to the server. */
  const dry = useCallback(() => local !== null || practiceOn(), [local]);

  /** The messages are on the screen, and not a word that they could not be loaded. */
  const shown = useRef(false);
  /** The reader has seen it all: this route moves their mark and takes the bells away. */
  const seen = useCallback(() => {
    if (dry() || !there.current || !shown.current || document.visibilityState !== "visible") return;
    fetch(base).catch(() => {
      // Opening it again marks it read.
    });
  }, [base, dry]);

  // ── What is there ──

  // Not before it is on the phone: the server writes the times in its own time zone.
  useLayoutEffect(() => {
    if (!local) return;
    change(() => local);
    setState("here");
  }, [change, local]);

  useEffect(() => {
    if (local) return;
    let on = true;
    setState("waiting");
    void ask(`${base}/messages`).then((said) => {
      if (!on) return;
      const page = said?.messages;
      if (!page) return setState("failed");
      change((was) => caughtUp(was, page, me));
      setOlder({ more: page.length >= PAGE, loading: false, failed: false });
      setState("here");
      shown.current = true;
      seen();
    });
    return () => {
      on = false;
    };
  }, [base, change, local, me, seen, tries]);

  const reading = useRef<Promise<boolean> | null>(null);
  /** The page over the oldest one. False: there is no more, or no answer. */
  const up = useCallback((): Promise<boolean> => {
    const oldest = now.current.find((m) => !m.going);
    if (local || !oldest) return Promise.resolve(false);
    reading.current ??= (async () => {
      setOlder({ more: true, loading: true, failed: false });
      const page = (await ask(`${base}/messages?cursor=${encodeURIComponent(oldest.createdAt)}`))?.messages;
      if (page) change((was) => withOlder(was, page));
      const more = !page || page.length >= PAGE;
      setOlder({ more, loading: false, failed: !page });
      reading.current = null;
      return Boolean(page?.length);
    })();
    return reading.current;
  }, [base, change, local]);

  /** To a message that may be further up than what is loaded. */
  const reach = useCallback(
    async (mid: string): Promise<boolean> => {
      for (let i = 0; i < PAGES_UP && !now.current.some((m) => m.id === mid); i++) if (!(await up())) break;
      return now.current.some((m) => m.id === mid);
    },
    [up]
  );

  // ── What comes ──

  const busy = useRef(false);
  const due = useRef(0);
  /** The newest ones again. Ticks that come while it reads are one more read after it. */
  const sync = useCallback(
    async (many: number) => {
      due.current = Math.max(due.current, many);
      if (busy.current) return;
      busy.current = true;
      while (due.current > 0) {
        const take = due.current;
        due.current = 0;
        const page = (await ask(`${base}/messages?limit=${take}`))?.messages;
        // None: the next tick, or the next time the page is looked at, reads again.
        if (!page || !there.current) continue;
        const had = new Set(now.current.map((m) => m.id));
        change((was) => caughtUp(was, page, me));
        if (page.some((m) => m.sender.id !== me && !had.has(m.id))) seen();
      }
      busy.current = false;
    },
    [base, change, me, seen]
  );

  useEffect(() => {
    if (local) return;
    const supabase = createClient();
    let before = false;
    // The channel says that something happened, never what: that comes over the signed-in routes.
    const channel = supabase
      .channel(`dm:${id}`)
      .on("broadcast", { event: "message" }, ({ payload }) => {
        const { type, messageId } = (payload ?? {}) as { type?: string; messageId?: string };
        if (type === "members_changed") {
          // `peek`: who is in it is asked, and nothing is marked read.
          void ask(`${base}?peek=1`).then((said) => said?.conversation?.others && setOthers(said.conversation.others));
          return;
        }
        if (typeof messageId !== "string") return;
        const has = now.current.some((m) => m.id === messageId);
        if (type === "new_message" && !has) void sync(FEW);
        // One further up than what is loaded comes as it is then, with its page.
        if (type === "message_updated" && has) void ask(`${base}/messages/${messageId}`).then((said) => said?.message && change((was) => replaced(was, said.message as ThreadMessage)));
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        // What was said before it listened, and while it was cut off.
        void sync(before ? PAGE : FEW);
        before = true;
      });
    const look = () => {
      if (document.visibilityState !== "visible") return;
      // A phone hears nothing while it is in a pocket.
      void sync(PAGE);
      seen();
    };
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      void supabase.removeChannel(channel);
    };
  }, [base, change, id, local, seen, sync]);

  // ── What the reader says ──

  const count = useRef(0);
  const line = useRef<Promise<void>>(Promise.resolve());

  const post = useCallback(
    async (own: ThreadMessage, again: boolean) => {
      const url = `${base}/messages`;
      /** Whether the server has it already. Null: no answer to that either. */
      const isThere = async () => {
        const page = (await ask(url))?.messages;
        const it = page && sameWords(page, now.current, own, me);
        if (it) change((was) => settled(was, own.id, it));
        return page ? Boolean(it) : null;
      };
      // No second one of a message whose answer was lost: it goes again once it is known not to be there.
      const had = again ? await isThere() : false;
      if (had) return;
      const said = had === null ? null : await ask(url, "POST", { body: own.body, ...(own.attachment ? { attachment: own.attachment } : {}), ...(own.replyTo ? { replyToId: own.replyTo.id } : {}) });
      const sent = said?.message;
      if (sent) return change((was) => settled(was, own.id, sent));
      if (!said && had !== null && (await isThere())) return;
      const why = sendRefused(said?.status ?? null, said?.error);
      // What it answered is gone: it goes as a message of its own the next time.
      const replyTo = said?.error === "REPLY_TARGET_NOT_FOUND" ? null : own.replyTo;
      change((was) => was.map((m) => (m.id === own.id ? { ...m, going: "failed", why, replyTo } : m)));
    },
    [base, change, me]
  );

  const send = useCallback(
    (body: string, attachment: DMAttachment | null, answers: ThreadMessage | null) => {
      const own: ThreadMessage = {
        id: `own-${(count.current += 1)}-${Date.now()}`,
        body,
        attachment,
        createdAt: new Date().toISOString(),
        sender: { id: me, username: "", displayName: null, avatarUrl: null },
        replyTo: answers ? { id: answers.id, senderId: answers.sender.id, displayName: nameOf(answers.sender), text: inShort(answers), unavailable: false } : null,
        reactions: [],
        going: dry() ? undefined : "sending",
      };
      change((was) => [...was, own]);
      // One after the other, or they could stand there in another order.
      if (own.going) line.current = line.current.then(() => post(own, false));
    },
    [change, dry, me, post]
  );

  const again = useCallback(
    (own: ThreadMessage) => {
      const going = dry() ? undefined : "sending";
      change((was) => was.map((m) => (m.id === own.id ? { ...m, going, why: undefined } : m)));
      if (going) line.current = line.current.then(() => post(own, true));
    },
    [change, dry, post]
  );
  const drop = useCallback((own: ThreadMessage) => change((was) => was.filter((m) => m.id !== own.id)), [change]);

  // ── What is done with a message. It is on the screen at once, and goes back if it was refused. ──

  const put = useCallback((mid: string, over: Partial<ThreadMessage>) => change((was) => was.map((m) => (m.id === mid ? { ...m, ...over } : m))), [change]);

  const act = useCallback(
    async (mid: string, action: "pin" | "unpin" | "delete") => {
      const was = now.current.find((m) => m.id === mid);
      if (!was) return;
      put(mid, action === "delete" ? { body: "", attachment: null, image: undefined, deleted: true, pinnedAt: null, reactions: [] } : { pinnedAt: action === "pin" ? new Date().toISOString() : null });
      const said: Said | null = dry() ? { status: 200, message: now.current.find((m) => m.id === mid) } : await ask(`${base}/messages`, "PATCH", { action, messageId: mid });
      const next = said?.message;
      if (next) return change((list) => replaced(list, next));
      put(mid, was);
      say(actRefused(said?.status ?? null, said?.error));
    },
    [base, change, dry, put, say]
  );

  /** How many taps each message had: only what the last one is answered with is drawn. */
  const taps = useRef(new Map<string, number>());
  const react = useCallback(
    async (mid: string, emoji: string) => {
      const was = now.current.find((m) => m.id === mid);
      if (!was || was.deleted || was.going) return;
      put(mid, { reactions: tapped(was.reactions ?? [], emoji) });
      if (dry()) return;
      const nth = (taps.current.get(mid) ?? 0) + 1;
      taps.current.set(mid, nth);
      const said = await ask(`${base}/messages/${mid}/reactions`, "POST", { emoji });
      // Of two in a row the first answer does not know the second yet: that one would blink.
      if (said?.reactions && taps.current.get(mid) !== nth) return;
      put(mid, { reactions: said?.reactions ?? was.reactions });
      if (!said?.reactions) say(actRefused(said?.status ?? null, said?.error));
    },
    [base, dry, put, say]
  );

  return {
    messages,
    state,
    /** The first page once more. */
    retry: useCallback(() => setTries((n) => n + 1), []),
    older: { ...older, load: up },
    reach,
    others,
    setOthers,
    send,
    again,
    drop,
    act,
    react,
  };
}
