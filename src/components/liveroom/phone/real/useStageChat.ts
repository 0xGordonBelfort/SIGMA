"use client";

// What those on stage say among themselves in a real room, with MAXX AI there to answer. The
// desktop's drawer has the same two channels (components/max/MaxStageChatDrawer): the open one,
// where it answers, and the one it is kept out of, which nobody but the stage may listen to.
//
// ⚠️ NOTHING OF IT IS KEPT. A broadcast is the only copy of a line, so it is heard from the
// moment somebody is on stage and not from when the chat is opened. Its channel is open to
// anybody with the app's public key: whatever does not look like a line is no line.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/lib/ui/toast";
import { MAXX_AI, YOU, type StageLine } from "../roomDesk";
import { send } from "./ask";

const MOST_LINES = 100;
/** It has given up by then, whether or not that was said. */
const THINKS_MS = 45_000;
/** The reader's own line, until it comes back from the server with a number. */
const OWN = "own-";
let written = 0;

interface Heard {
  id?: unknown;
  kind?: unknown;
  body?: unknown;
  senderId?: unknown;
  senderUsername?: unknown;
  replyToMessageId?: unknown;
}

export function useStageChat({ id, me, onStage }: { id: string; me: string | null; onStage: boolean }): { stage: readonly StageLine[]; answering: number; sayOnStage: (words: string, quiet: boolean) => void } {
  const [stage, setStage] = useState<readonly StageLine[]>([]);
  const [owed, setOwed] = useState<ReadonlySet<string>>(new Set());
  const supabase = useMemo(() => createClient(), []);

  const answered = useCallback((line: unknown) => {
    if (typeof line === "string") setOwed((all) => (all.has(line) ? new Set([...all].filter((one) => one !== line)) : all));
  }, []);
  const add = useCallback(
    (heard: Heard | null | undefined, quiet: boolean) => {
      if (typeof heard?.id !== "string" || typeof heard.body !== "string") return;
      const words = heard.body;
      const max = heard.kind === "max";
      // An answer comes twice, to everybody and to whoever asked, and only one has a number.
      const id = max && typeof heard.replyToMessageId === "string" ? `to-${heard.replyToMessageId}` : heard.id;
      const who = max ? MAXX_AI : heard.senderId === me ? YOU : heard.senderUsername;
      if (typeof who !== "string") return;
      const line: StageLine = { id, who, words, quiet };
      setStage((all) => {
        if (all.some((one) => one.id === id)) return all;
        const own = who === YOU ? all.findIndex((one) => one.id.startsWith(OWN) && one.words === words && one.quiet === quiet) : -1;
        return own < 0 ? [...all, line].slice(-MOST_LINES) : all.map((one, at) => (at === own ? line : one));
      });
      if (max) answered(heard.replyToMessageId);
    },
    [me, answered]
  );

  useEffect(() => {
    if (!onStage) return;
    const timers = new Set<number>();
    const open = supabase
      .channel(`stream:${id}:max-stage`)
      .on("broadcast", { event: "message" }, ({ payload }) => add(payload as Heard, false))
      .on("broadcast", { event: "composing" }, ({ payload }) => {
        const line = (payload as Heard | null)?.replyToMessageId;
        if (typeof line !== "string") return;
        setOwed((all) => new Set(all).add(line));
        timers.add(window.setTimeout(() => answered(line), THINKS_MS));
      })
      .on("broadcast", { event: "composing_done" }, ({ payload }) => answered((payload as Heard | null)?.replyToMessageId))
      .subscribe();
    const kept = supabase
      .channel(`stream:${id}:max-stage:private`)
      .on("broadcast", { event: "message" }, ({ payload }) => add(payload as Heard, true))
      .subscribe();
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      setOwed(new Set());
      void supabase.removeChannel(open);
      void supabase.removeChannel(kept);
    };
  }, [id, onStage, supabase, add, answered]);

  const sayOnStage = useCallback(
    (words: string, quiet: boolean) => {
      const own = `${OWN}${++written}`;
      const drop = () => setStage((all) => all.filter((one) => one.id !== own));
      setStage((all) => [...all, { id: own, who: YOU, words, quiet }].slice(-MOST_LINES));
      // It reads this at once, whether or not that is broadcast.
      if (!quiet) setOwed((all) => new Set(all).add(own));
      void send<{ userMessage?: Heard; reply?: string | null }>("POST", `/api/streams/${id}/max-stage-chat`, { body: words, viaSTT: false, private: quiet }).then((said) => {
        answered(own);
        if (!said.ok) {
          drop();
          toast(said.code === "RATE_LIMITED" ? "That was too quick. Try again in a moment" : said.code === "NOT_ON_STAGE" ? "Only those on stage can write here" : "That message didn't go out. Try again");
          return;
        }
        const { userMessage, reply } = said.answer;
        // The same words twice in a row are one line.
        if (!userMessage) return drop();
        add(userMessage, quiet);
        if (reply) add({ id: own, kind: "max", body: reply, replyToMessageId: userMessage.id }, false);
      });
    },
    [id, add, answered]
  );
  return { stage, answering: owed.size, sayOnStage };
}
