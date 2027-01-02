"use client";

// What is said in a frat's room, for its page on the phone. A frat of the server's talks with the
// rooms API (talk.ts); a practice run and the Demo switch's own frats talk in a room that is
// nowhere but here (madeRoom.ts).

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { seededHeartsFor } from "@/lib/chat/store";
import { FRAT_MIN_MEMBERS, type FratVM } from "@/lib/frats/demo";
import { markSeen } from "@/lib/frats/seen";
import { roomKeyOf } from "./frat";
import { madeRoom } from "./madeRoom";
import { HEART, lineMaker, pinnedIn, wornIn, type Others } from "./roomLines";
import { keepInSample, keptId, lookedAt, sampleRoom } from "./sampleTalk";
import { openTalk, READING, type Talk, type TalkState, type Wire } from "./talk";
import type { Me, TheFrat } from "./useFrat";
import { useGiven } from "./useGiven";

/** An answer of a room that is made up takes this long, so that a slide is seen to do something. */
const PAUSE_MS = 350;
const nobody: Others = () => [];

const idIn = (m: FratVM["members"][number]) => m.userId ?? `u_${m.handle}`;

/** Three are left: the server keeps them together too (lib/frats/roster). */
const keptTogether = (frat: FratVM | null) => (userId: string) => (frat && frat.members.length <= FRAT_MIN_MEMBERS && frat.members.some((m) => idIn(m) === userId) ? "NEED_TWO_MEMBERS" : null);

/** The room that is made up for this frat, and what others gave in it. */
async function made(id: string, practice: boolean, me: Me, frat: () => FratVM | null): Promise<{ wire: Wire; others: Others }> {
  const it = frat() as FratVM;
  const first = it.members.find((m) => m.founder) ?? it.members[0];
  const room = { me, founder: first ? idIn(first) : "", pause: PAUSE_MS, refuses: (who: string) => keptTogether(frat())(who) };
  if (!practice) {
    return {
      wire: madeRoom({ ...room, first: sampleRoom(it, me, Date.now()), onSaid: (m) => keepInSample(id, m) }),
      others: (of) => {
        const count = seededHeartsFor(keptId(of));
        return count > 0 ? [{ emoji: HEART, count }] : [];
      },
    };
  }
  const { said, reactions } = (await import("./samples")).practiceTalk(it, me, Date.now());
  return { wire: madeRoom({ ...room, first: said }), others: (of) => reactions[of] ?? [] };
}

export function useFratChat(id: string, the: TheFrat, me: Me | null, counter: RefObject<HTMLElement | null>) {
  const roomKey = roomKeyOf(id);
  const { frat, pretend, gone } = the;
  const practice = pretend && id === "practice";
  const [state, setState] = useState<TalkState>(READING);
  const [talk, setTalk] = useState<Talk | null>(null);
  const [others, setOthers] = useState<Others>(() => nobody);

  // For what comes later: the frat as it is by then.
  const now = useRef({ frat, gone, me });
  useEffect(() => {
    now.current = { frat, gone, me };
  });

  const there = frat !== null;
  const reader = me?.id;
  useEffect(() => {
    const who = now.current.me;
    if (!there || !who || !reader) return;
    let live = true;
    let one: Talk | null = null;
    const begin = (wire?: Wire) => {
      one = openTalk({ roomKey, me: who, wire, onChange: setState, onGone: (x) => now.current.gone(x) });
      setTalk(one);
    };
    setState(READING);
    if (pretend) {
      void made(id, practice, who, () => now.current.frat).then((room) => {
        if (!live) return;
        setOthers(() => room.others);
        begin(room.wire);
      });
    } else begin();
    const seen = () => document.visibilityState === "visible" && one?.wake();
    document.addEventListener("visibilitychange", seen);
    return () => {
      live = false;
      one?.close();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [id, roomKey, there, reader, pretend, practice]);

  const { given, give, hearts, diamonds } = useGiven({ roomKey, made: pretend, practice, counter });

  const name = me?.username ?? "";
  const lineOf = useMemo(() => lineMaker(name, others), [name, others]);
  const worn = useMemo(() => wornIn({ members: frat?.members ?? [] }), [frat?.members]);
  const { rows, why, pinnedAt, standing } = state;
  const lines = useMemo(() => rows.map((m) => lineOf(m, { worn, given, why })), [rows, lineOf, worn, given, why]);
  const pins = useMemo(() => pinnedIn(rows, pinnedAt), [rows, pinnedAt]);

  // Read up to here: My Frats marks what comes after it.
  const newest = useMemo(() => rows.filter((m) => !m.status && !m.id.startsWith("sys-")).at(-1)?.ts, [rows]);
  useEffect(() => {
    if (standing !== "here" || practice) return;
    if (pretend) lookedAt(id);
    else if (newest !== undefined) markSeen(id, newest);
  }, [standing, newest, id, pretend, practice]);

  const again = useCallback((of: string) => talk?.again(of), [talk]);
  const drop = useCallback((of: string) => talk?.drop(of), [talk]);
  return { standing, admin: state.admin, lines, pins, talk, again, drop, give, hearts, diamonds, practice };
}
