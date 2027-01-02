"use client";

// Whether the reader is in a coin's community, and how many are. The server keeps it
// (app/api/communities/[mint]/join). One of the Demo switch's own has no row there: that one is
// kept on the phone, under the desktop's own key (../CommunityPage), and a practice run keeps
// nothing at all.

import { useCallback, useEffect, useState } from "react";
import { joinWords, type CommunityOf } from "./rules";

const keptAs = (mint: string) => `sigma:community-joined:${mint}`;
const PAUSE_MS = 350;

const pause = () => new Promise<void>((done) => setTimeout(done, PAUSE_MS));

interface Said {
  status: number | null;
  error?: unknown;
  joined?: unknown;
  memberCount?: unknown;
}

async function ask(mint: string, joining: boolean): Promise<Said> {
  try {
    const res = await fetch(`/api/communities/${encodeURIComponent(mint)}/join`, { method: joining ? "POST" : "DELETE" });
    const said = (await res.json().catch(() => null)) as Omit<Said, "status"> | null;
    return { ...said, status: res.status };
  } catch {
    // No answer at all: whoever asked says so.
    return { status: null };
  }
}

function keep(mint: string, joined: boolean) {
  try {
    if (joined) window.localStorage.setItem(keptAs(mint), "1");
    else window.localStorage.removeItem(keptAs(mint));
  } catch {
    /* A private window keeps nothing: they are in it until the page is left. */
  }
}

export interface Membership {
  joined: boolean;
  /** Null: nobody joins this one. */
  members: number | null;
  busy: boolean;
  /** In, or out again. Null once it is so, else why it is not. */
  turn: (joining: boolean) => Promise<string | null>;
  /** Somebody was taken out of it: the reader, or whom they took out themself. */
  gone: (reader: boolean) => void;
}

export function useMembership({ mint, ticker, joined, memberCount, demo = false }: Pick<CommunityOf, "mint" | "ticker" | "joined" | "memberCount" | "demo">, practice: boolean): Membership {
  const [now, setNow] = useState({ joined, members: memberCount });
  const [busy, setBusy] = useState(false);
  const onPhone = demo && !practice;
  useEffect(() => {
    if (!onPhone) return;
    try {
      if (window.localStorage.getItem(keptAs(mint))) setNow((was) => (was.joined ? was : { joined: true, members: was.members === null ? null : was.members + 1 }));
    } catch {
      /* A private window: nothing was kept. */
    }
  }, [onPhone, mint]);

  const turn = useCallback(
    async (joining: boolean) => {
      setBusy(true);
      const said: Said = demo || practice ? await pause().then(() => ({ status: 200 })) : await ask(mint, joining);
      setBusy(false);
      if (said.status !== 200) return joinWords(said.status, said.error, ticker, joining);
      if (onPhone) keep(mint, joining);
      const many = typeof said.memberCount === "number" ? said.memberCount : null;
      setNow((was) => ({ joined: joining, members: many ?? (was.members === null || was.joined === joining ? was.members : Math.max(0, was.members + (joining ? 1 : -1))) }));
      return null;
    },
    [mint, ticker, demo, practice, onPhone]
  );
  const gone = useCallback(
    (reader: boolean) => {
      if (reader && onPhone) keep(mint, false);
      setNow((was) => (reader && !was.joined ? was : { joined: reader ? false : was.joined, members: was.members === null ? null : Math.max(0, was.members - 1) }));
    },
    [mint, onPhone]
  );
  return { ...now, busy, turn, gone };
}
