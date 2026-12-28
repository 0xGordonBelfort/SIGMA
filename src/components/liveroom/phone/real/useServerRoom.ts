"use client";

// What its server says of a real room, read again whenever something in it moves.
//
// ⚠️ A broadcast says that something has changed and nothing else. Its channels are open to
// anybody with the app's public key, so what has changed is read from the server every time, and
// the desktop's room (NewLiveRoomPreview, hydrateStage and the effect under it) has the same
// limits: a burst of them is one read, a steady stream is one every second and a half, and one
// that was missed is made up for as soon as the channel or the reader is back.

import { useCallback, useEffect, useRef, useState } from "react";
import { onBroadcast } from "@/lib/realtime/sharedBroadcast";
import { readRoom, type RoomAnswer, type ServerRoom } from "./room";

const TOGETHER_MS = 250;
/** Listeners do not all read at once. */
const APART_MS = 500;
const LONGEST_MS = 1_500;
/** A read that takes this long holds up no other. */
const HANGS_MS = 8_000;
const NOBODY: ReadonlySet<string> = new Set();

export interface FromServer {
  room: ServerRoom | null;
  /** The reader is its host. */
  mine: boolean;
  /** Whose microphone its host has taken. Only the host and those on stage are told. */
  muted: ReadonlySet<string>;
  /** Reads it now: what it says is in when this is done. */
  read: () => Promise<void>;
  /** The reader is about to change it, so a read already on its way is of no use. */
  stale: () => void;
  /** Reads it in a moment, with whatever else asks for it by then. */
  soon: () => void;
}

export function useServerRoom({ id, me, asHost, onOver }: { id: string; me: string | null; /** The door it was opened by said so. */ asHost: boolean; onOver: () => void }): FromServer {
  const [{ room, muted }, setNow] = useState<{ room: ServerRoom | null; muted: ReadonlySet<string> }>({ room: null, muted: NOBODY });
  const begun = useRef(0);
  const shown = useRef(0);
  const over = useRef(onOver);
  over.current = onOver;
  const mine = room?.creator ? room.creator.id === me : asHost;
  const host = useRef(mine);
  host.current = mine;
  const here = useRef(false);

  const read = useCallback(async () => {
    const turn = ++begun.current;
    const get = (path: string) => fetch(`/api/streams/${id}${path}`, { cache: "no-store" });
    const moderation = () => get("/moderation").catch(() => null);
    try {
      // The host may read both at once. Anybody else is on stage or refused, and only the first
      // of them says which.
      const both = host.current ? moderation() : null;
      const res = await get("");
      if (!res.ok) return;
      const next = readRoom((await res.json()) as RoomAnswer);
      if (!next) return;
      if (next.over) {
        if (here.current) over.current();
        return;
      }
      const onStage = me !== null && next.stage.some((p) => p.id === me);
      const told = await (both ?? (onStage || (me !== null && next.creator?.id === me) ? moderation() : null));
      let hushed = NOBODY;
      if (told?.ok) {
        const { mutedSpeakers = [] } = (await told.json().catch(() => ({}))) as { mutedSpeakers?: { userId: string }[] };
        hushed = new Set(mutedSpeakers.map((m) => m.userId));
      } else if (told?.status === 403 && onStage && me) {
        // Somebody on stage is refused for one reason: their own microphone is taken.
        hushed = new Set([me]);
      }
      // A later read is in already.
      if (turn <= shown.current) return;
      shown.current = turn;
      setNow({ room: next, muted: hushed });
    } catch {
      // Offline for a moment: what is known stands.
    }
  }, [id, me]);
  const stale = useCallback(() => {
    shown.current = ++begun.current;
  }, []);

  const again = useRef<(() => void) | null>(null);
  const soon = useCallback(() => again.current?.(), []);
  useEffect(() => {
    here.current = true;
    void read();
    const apart = host.current ? 0 : Math.random() * APART_MS;
    let timer = 0;
    let first = 0;
    let reading = false;
    let more = false;
    let gone = false;
    const run = async () => {
      timer = 0;
      if (reading) {
        more = true;
        return;
      }
      reading = true;
      await Promise.race([read(), new Promise((done) => window.setTimeout(done, HANGS_MS))]);
      reading = false;
      if (more && !gone) {
        more = false;
        next();
      }
    };
    const next = () => {
      if (gone) return;
      const now = Date.now();
      if (timer === 0) first = now;
      else window.clearTimeout(timer);
      timer = window.setTimeout(run, Math.max(0, Math.min(TOGETHER_MS + apart, first + LONGEST_MS - now)));
    };
    again.current = next;
    const topic = `stream:${id}`;
    const back = { onSubscribed: next };
    const offs = [
      // Whether it is over is for the server to say as well: that read closes the room.
      onBroadcast(topic, ["ended"], next),
      onBroadcast(`${topic}:hosts`, ["host_added", "host_removed"], next, back),
      onBroadcast(`${topic}:requests`, ["request_created", "request_resolved"], next, back),
      onBroadcast(`${topic}:moderation`, "*", next, back),
      onBroadcast(`${topic}:copilot`, ["toggled"], next),
      onBroadcast(`${topic}:layout`, ["changed"], next, back),
    ];
    const seen = () => {
      if (document.visibilityState === "visible") next();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      here.current = false;
      gone = true;
      window.clearTimeout(timer);
      if (again.current === next) again.current = null;
      for (const off of offs) off();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [id, read]);

  return { room, mine, muted, read, stale, soon };
}
