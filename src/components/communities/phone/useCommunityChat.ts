"use client";

// What is said in a coin's room, for its page on the phone: the engine of the frats' rooms
// (frats/phone/talk) over the rooms API. Three answers are a coin's alone, and are read as they go
// by: that the reader holds too little, that its creator launched it without a chat, and that they
// are not in it any more.

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { lineMaker, pinnedIn, wornIn, type Others } from "@/components/frats/phone/roomLines";
import { openTalk, READING, SERVER, type Standing as TalkStanding, type Talk, type TalkState, type Wire } from "@/components/frats/phone/talk";
import { useGiven } from "@/components/frats/phone/useGiven";
import { ROOM_CHAT_DISABLED, ROOM_GATE_NOT_MET } from "@/lib/chat/serverSync";
import { doneWords, putOut, roomKeyOf, type Me } from "./rules";

/** A room that is nowhere but on this phone, and what others gave in it. */
export type Made = () => Promise<{ wire: Wire; others: Others }>;

/** "locked": they hold too little. "shut": the server lets them read nothing, and not for that. */
export type Standing = "reading" | "lost" | "here" | "locked" | "no-chat" | "banned" | "shut" | "none";

const STANDS: Record<TalkStanding, Standing> = { reading: "reading", lost: "lost", here: "here", outside: "shut", "signed-out": "shut", banned: "banned", removed: "shut", none: "none" };

const nobody: Others = () => [];
/** The rooms API says nothing about who wears what. */
const plain = wornIn({ members: [] });

interface Heard {
  joined: () => boolean;
  /** Why it is closed to them, where it is one of a coin's own reasons. */
  onShut: (why: "locked" | "no-chat" | null) => void;
  /** They are not in it any more. */
  onOut: () => void;
  /** What was open to them is not. */
  onClosed: () => void;
  /** `status`: null where no answer came. */
  onRefused: (of: string, status: number | null, error: string) => void;
}

function heard(wire: Wire, me: Me, { joined, onShut, onOut, onClosed, onRefused }: Heard): Wire {
  /** The newest of what was read. Null: nothing was yet. */
  let since: string | null = null;
  return {
    ...wire,
    read: async (...of) => {
      const said = await wire.read(...of);
      onShut(said === ROOM_GATE_NOT_MET ? "locked" : said === ROOM_CHAT_DISABLED ? "no-chat" : null);
      if (typeof said === "object" && said !== null) {
        if (since !== null && putOut(said.messages, me.id, since)) onOut();
        since ??= "";
        for (const { createdAt } of said.messages) if (createdAt > since) since = createdAt;
      } else if (since !== null && said === ROOM_GATE_NOT_MET && joined()) {
        // Nobody who is in it is asked what they hold: they are not in it any more, and the line
        // that says who took them out is not theirs to read.
        onOut();
        onClosed();
      } else if (since !== null && said === ROOM_CHAT_DISABLED) onClosed();
      return said;
    },
    send: async (...of) => {
      const out = await wire.send(...of);
      if (out.kind === "refused" && out.error === "JOIN_REQUIRED") onOut();
      return out;
    },
    moderate: async (room, id, action) => {
      const out = await wire.moderate(room, id, action);
      if (!out.ok) onRefused(id, out.status, out.error);
      return out;
    },
    unban: async (room, userId) => {
      const out = await wire.unban(room, userId);
      if (!out.ok) onRefused(userId, out.status, out.error);
      return out;
    },
  };
}

export function useCommunityChat({
  mint,
  me,
  there,
  made,
  practice,
  joined,
  gone,
  counter,
}: {
  mint: string;
  me: Me | null;
  /** It can be read: its row is with the server, and it has a chat. */
  there: boolean;
  /** Null: the server's. */
  made: Made | null;
  /** Nothing is kept. */
  practice: boolean;
  joined: boolean;
  /** Somebody was taken out of it: the reader, or whom they took out themself. */
  gone: (reader: boolean) => void;
  /** Where the room's diamonds stand. */
  counter: RefObject<HTMLElement | null>;
}) {
  const roomKey = roomKeyOf(mint);
  const [state, setState] = useState<TalkState>(READING);
  const [why, setWhy] = useState<"locked" | "no-chat" | null>(null);
  const [engine, setEngine] = useState<Talk | null>(null);
  const [others, setOthers] = useState<Others>(() => nobody);
  const [round, setRound] = useState(0);
  /** It is asked from the start, as by somebody who just came. */
  const reopen = useCallback(() => setRound((n) => n + 1), []);
  const { rows, why: unsent, pinnedAt } = state;

  // For what comes later: the reader and the page as they are by then.
  const now = useRef({ me, joined, gone, rows });
  useEffect(() => {
    now.current = { me, joined, gone, rows };
  });
  const refused = useRef(new Map<string, { status: number | null; error: string }>());

  const reader = me?.id;
  useEffect(() => {
    const who = now.current.me;
    if (!there || !who || !reader) return;
    let live = true;
    let one: Talk | null = null;
    const begin = (wire: Wire) => {
      one = openTalk({
        roomKey,
        me: who,
        wire: heard(wire, who, {
          joined: () => now.current.joined,
          onShut: (is) => live && setWhy(is),
          onOut: () => live && now.current.gone(true),
          onClosed: () => live && reopen(),
          onRefused: (of, status, error) => void refused.current.set(of, { status, error }),
        }),
        onChange: setState,
        onGone: ({ id, handle }) => live && now.current.gone(id ? id === who.id : handle === who.username),
      });
      setEngine(one);
    };
    setState(READING);
    setWhy(null);
    if (made) {
      void made().then((room) => {
        if (!live) return;
        setOthers(() => room.others);
        begin(room.wire);
      });
    } else begin(SERVER);
    const seen = () => document.visibilityState === "visible" && one?.wake();
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false;
      one?.close();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [roomKey, there, reader, made, round, reopen]);

  const { given, give, hearts, diamonds } = useGiven({ roomKey, made: made !== null, practice, counter });

  const name = me?.username ?? "";
  const lineOf = useMemo(() => lineMaker(name, others), [name, others]);
  const lines = useMemo(() => rows.map((m) => lineOf(m, { worn: plain, given, why: unsent })), [rows, lineOf, given, unsent]);
  const pins = useMemo(() => pinnedIn(rows, pinnedAt), [rows, pinnedAt]);

  // The engine words a refusal for a frat: here it is a community's, and its creator's.
  const talk = useMemo<Talk | null>(() => {
    if (!engine) return null;
    const said = (of: string, handle: string, no: string | null) => {
      if (no === null) return null;
      const { status, error } = refused.current.get(of) ?? { status: null, error: "" };
      return doneWords(status, error, handle);
    };
    return {
      ...engine,
      moderate: async (id, action) => {
        const handle = now.current.rows.find((r) => r.id === id)?.handle ?? "";
        return said(id, handle, await engine.moderate(id, action));
      },
      unban: async (who) => said(who.userId, who.handle, await engine.unban(who)),
    };
  }, [engine]);

  const stands = STANDS[state.standing];
  return { standing: stands === "shut" && why ? why : stands, admin: state.admin, lines, pins, talk, reopen, give, hearts, diamonds };
}
