"use client";

// One frat on the phone, for its room and for its page: who is in it, what the reader is in it,
// and what can be changed about it. The server is the judge of every change (app/api/frats), and
// what it answers is what stands on the screen.
//
// Two kinds are not with the server: a practice run's own (samples.ts), and the sample ones of the
// Demo switch. What is done to those changes the screen only.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { practiceOn } from "@/components/token/phone/practice";
import { demoFrats, type FratVM } from "@/lib/frats/demo";
import type { SerializedFrat } from "@/lib/frats/serialize";
import { fratFromServer } from "@/lib/frats/store";
import { dressed, edited, isStale, keepingWorn, LOST_WORDS, refusalWords, roleIn, type Edit, type Refusal, type Role } from "./frat";
import { leftSample } from "./sampleTalk";

/** The reader, as the server knows them. */
export interface Me {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

/** /sq/practice?practice=1, in development only. */
const PRACTICE = "practice";
/** A phone without a connection would wait for minutes. */
const WAIT_MS = 20_000;

type Answer = Refusal & { frat?: SerializedFrat };

/** What the server said. Null: no answer. */
async function ask(url: string, method = "GET", body?: unknown): Promise<{ status: number; said: Answer | null } | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const res = await fetch(url, {
      method,
      cache: "no-store",
      signal: stop.signal,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    return { status: res.status, said: (await res.json().catch(() => null)) as Answer | null };
  } catch {
    // Every caller says itself what it means that none came.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** So that a slide in a practice run is seen to do something. */
const moment = () => new Promise((done) => setTimeout(done, 700));

const names = (frat: FratVM) => frat.members.filter((m) => !m.founder).map((m) => m.handle);

interface Held {
  state: "reading" | "lost" | "none" | "here";
  frat: FratVM | null;
}
const READING: Held = { state: "reading", frat: null };

export interface TheFrat extends Held {
  /** What the reader is in it. */
  role: Role | null;
  /** It is not with the server. */
  pretend: boolean;
  /** Reads it again. */
  reread: () => Promise<void>;
  /** Each says why not, and null once it is done. */
  save: (edit: Edit) => Promise<string | null>;
  link: (mint: string) => Promise<string | null>;
  leave: () => Promise<string | null>;
  /** The room's own word that somebody is not in it any more. */
  gone: (who: { id?: string | null; handle: string }) => void;
}

/** `start`: the frat as the server had it with the page. Null: it is asked for here. */
export function useFrat(id: string, start: SerializedFrat | null, me: Me | null): TheFrat {
  const demo = useDemoMode();
  const sample = useMemo(() => {
    const one = start ? undefined : demoFrats(demo).find((f) => f.id === id);
    return one ? dressed(one) : null;
  }, [start, demo, id]);
  const [held, setHeld] = useState<Held>(() => (start ? { state: "here", frat: fratFromServer(start) } : sample ? { state: "here", frat: sample } : READING));
  const [practice, setPractice] = useState(false);
  const pretend = practice || sample !== null;

  // What is on the screen, for an answer that comes later.
  const now = useRef(held);
  const put = useCallback((next: Held) => {
    now.current = next;
    setHeld(next);
  }, []);
  const change = useCallback((to: (was: FratVM) => FratVM) => now.current.frat && put({ state: "here", frat: to(now.current.frat) }), [put]);
  /** A read that began before something was changed does not put it back. */
  const turn = useRef(0);

  const url = `/api/frats/${encodeURIComponent(id)}`;
  const reread = useCallback(async () => {
    if (pretend) return;
    const at = turn.current;
    const got = await ask(`${url}?badges=1`);
    if (at !== turn.current) return;
    if (got?.status === 200 && got.said?.frat) put({ state: "here", frat: keepingWorn(fratFromServer(got.said.frat), now.current.frat) });
    else if (got?.status === 404) put({ state: "none", frat: null });
    // What is on the screen stays there.
    else if (!now.current.frat) put({ state: "lost", frat: null });
  }, [pretend, url, put]);

  useEffect(() => {
    if (start) return;
    if (id === PRACTICE && practiceOn()) {
      let live = true;
      void import("./samples").then(({ practiceFrat }) => {
        if (!live) return;
        setPractice(true);
        put({ state: "here", frat: practiceFrat(me, new URLSearchParams(window.location.search).get("as") === "member") });
      });
      return () => void (live = false);
    }
    if (sample) return put({ state: "here", frat: sample });
    void reread();
    // The page is opened for one frat and one reader.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, start, sample]);

  /** One change. What the server answers is the frat from then on. */
  const send = useCallback(
    async (to: string, method: "PATCH" | "DELETE", body: unknown, otherwise: string): Promise<string | null> => {
      turn.current += 1;
      const at = turn.current;
      const got = await ask(`${url}/${to}`, method, body);
      if (at === turn.current) turn.current += 1;
      if (!got) return LOST_WORDS;
      if (got.status !== 200) {
        if (isStale(got.said?.error)) await reread();
        return refusalWords(got.status, got.said, otherwise);
      }
      if (got.said?.frat) put({ state: "here", frat: keepingWorn(fratFromServer(got.said.frat), now.current.frat) });
      return null;
    },
    [url, reread, put]
  );

  const save = useCallback(
    async (edit: Edit) => {
      const was = now.current.frat;
      if (!was) return null;
      const next = { ...was, members: edited(was.members, edit) };
      if (pretend) {
        await moment();
        put({ state: "here", frat: next });
        return null;
      }
      // `base`: the list it was changed from. Somebody who has gone since is not put back.
      const no = await send("members", "PATCH", { members: names(next), base: names(was) }, "That didn't save. Try again.");
      // The answer says nothing of what somebody new wears.
      if (no === null) void reread();
      return no;
    },
    [pretend, put, send, reread]
  );

  const link = useCallback(
    async (mint: string) => {
      if (pretend) {
        change((f) => ({ ...f, linkedMint: mint }));
        return null;
      }
      return send("link", "PATCH", { mint }, "That didn't link. Try again.");
    },
    [pretend, change, send]
  );

  const leave = useCallback(async () => {
    if (pretend) {
      await moment();
      leftSample(id);
      return null;
    }
    const got = await ask(`${url}/members`, "DELETE");
    if (!got) return LOST_WORDS;
    // Not in it: then they are out of it, as they asked.
    return got.status === 200 || got.said?.error === "NOT_A_MEMBER" ? null : refusalWords(got.status, got.said, "That didn't work. Try again.");
  }, [pretend, id, url]);

  const gone = useCallback(
    (who: { id?: string | null; handle: string }) => {
      const theirs = (m: FratVM["members"][number]) => (who.id && m.userId ? m.userId === who.id : m.handle.toLowerCase() === who.handle.toLowerCase());
      turn.current += 1;
      change((f) => ({ ...f, members: f.members.filter((m) => m.founder || !theirs(m)) }));
      void reread();
    },
    [change, reread]
  );

  // The reader is in every sample there is.
  const role = !held.frat ? null : sample ? "member" : roleIn(held.frat, me);
  return { ...held, role, pretend, reread, save, link, leave, gone };
}
