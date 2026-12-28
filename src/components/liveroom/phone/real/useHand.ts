"use client";

// The reader's hand in a real room: their request for a microphone, or to come in where a room
// lets people in one by one. It goes up and down with the tap, and is as its server has it as
// soon as that has answered the last one.
//
// ⚠️ TWO KINDS OF REQUEST. In a private room the one called SPEAK is what let the reader in, so
// it is refused a second time (ALREADY_APPROVED) and they raise a HAND instead. SPEAK is first:
// to somebody outside, it is the way in.

import { useRef, useState } from "react";
import { refuse, send } from "./ask";
import type { ServerRoom } from "./room";

/** The number of the request, or null. */
async function raise(path: string): Promise<string | null> {
  const kind = (of: "SPEAK" | "HAND") => send<{ request?: { id?: string } }>("POST", path, { kind: of });
  let said = await kind("SPEAK");
  if (!said.ok && said.code === "ALREADY_APPROVED") said = await kind("HAND");
  if (said.ok) return said.answer.request?.id ?? null;
  refuse(said.code, "Your request didn't go out. Try again");
  return null;
}

export function useHand({ id, me, room, read, stale }: { id: string; me: string | null; room: ServerRoom | null; read: () => Promise<void>; stale: () => void }): { hand: boolean; raiseHand: (up: boolean) => void } {
  const [tapped, setTapped] = useState<boolean | null>(null);
  const last = useRef(0);
  const sent = useRef<Promise<string | null>>(Promise.resolve(null));
  const asked = room?.asking.find((a) => a.who.id === me)?.ids ?? [];
  const path = `/api/streams/${id}/requests`;

  const raiseHand = (up: boolean) => {
    const turn = ++last.current;
    setTapped(up);
    stale();
    if (up) sent.current = raise(path);
    void (async () => {
      const one = await sent.current;
      // Another tap since then is what they want now.
      if (turn !== last.current) return;
      if (!up) await Promise.all((asked.length > 0 ? asked : one ? [one] : []).map((n) => send("DELETE", `${path}/${n}`, null)));
      stale();
      await read();
      if (turn === last.current) setTapped(null);
    })();
  };
  return { hand: tapped ?? asked.length > 0, raiseHand };
}
