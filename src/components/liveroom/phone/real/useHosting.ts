"use client";

// What a host does to the people of their room: up on the stage and down again, their
// microphone taken and given back, out of the room. It stands on the screen with the tap, goes
// to the room's server, and is as that has it as soon as it has been read again.
//
// ⚠️ THE STAGE AND THE SOUND ARE TWO ANSWERS. The room's own record is changed first, and then
// the running sound is told, which can fail by itself (audioCopy.ts, STAGE_COPY). Somebody still
// heard after their microphone was taken is said out loud.

import { useCallback, useRef, useState } from "react";
import { toast } from "@/lib/ui/toast";
import type { StageChangeResult } from "../../audioCopy";
import type { SeatRole } from "../roomDesk";
import { ask } from "./ask";
import type { ServerRoom, Thought } from "./room";

const NONE: ReadonlyMap<string, Thought> = new Map();
/** Whoever was sent out stays in the sound's own list for a moment. */
const GONE_MS = 6_000;

type Live = StageChangeResult | undefined;
const missed = (live: Live) => live?.status === "failed" || live?.status === "not_configured";
const stillHeard = (live: Live) => missed(live) || live?.stillPublishing === true;

export interface Hosting {
  thoughts: ReadonlyMap<string, Thought>;
  place: (who: string, role: SeatRole) => void;
  mute: (who: string) => void;
  unmute: (who: string) => void;
  muteAll: (muted: boolean) => void;
  sayNo: (who: string) => void;
  sendOut: (who: string) => void;
}

export function useHosting({ id, room, nameOf, read, stale }: { id: string; room: ServerRoom | null; nameOf: (who: string) => string; read: () => Promise<void>; stale: () => void }): Hosting {
  const [thoughts, setThoughts] = useState(NONE);
  const turns = useRef(new Map<string, number>());
  /** Until whoever asked for this forgets it, or something later is thought of the same person. */
  const think = useCallback((who: string, thought: Thought) => {
    const turn = (turns.current.get(who) ?? 0) + 1;
    turns.current.set(who, turn);
    setThoughts((all) => new Map(all).set(who, { ...all.get(who), ...thought }));
    return () => {
      if (turns.current.get(who) !== turn) return;
      setThoughts((all) => new Map([...all].filter(([one]) => one !== who)));
    };
  }, []);
  /** `sends` says for how long it stands after that has been read. */
  const act = async (who: readonly string[], thought: Thought, sends: () => Promise<number | void>) => {
    const forget = who.map((one) => think(one, thought));
    const done = () => forget.forEach((f) => f());
    stale();
    const stands = await sends();
    stale();
    await read();
    if (stands) window.setTimeout(done, stands);
    else done();
  };

  const path = `/api/streams/${id}`;
  const stage = room?.stage ?? [];
  const requestsOf = (who: string) => room?.asking.find((a) => a.who.id === who)?.ids ?? [];
  const moderate = <T extends object>(action: string, who: string | null, otherwise: string) => ask<T>("POST", `${path}/moderation`, { action, ...(who ? { userId: who } : {}) }, otherwise);

  const takeDown = (who: string) =>
    act([who], { down: true }, async () => {
      const name = nameOf(who);
      const said = await ask<{ live?: StageChangeResult }>("DELETE", `${path}/hosts/${who}`, null, `@${name} is still on stage. Try again`);
      if (said && stillHeard(said.live)) toast(`@${name} is still heard. Take them out of the room`);
    });
  /** Somebody who has asked is let up. To anybody else it is an invitation, theirs to accept. */
  const bringUp = async (who: string) => {
    const name = nameOf(who);
    const [request] = requestsOf(who);
    if (!request) {
      if (await ask("POST", `${path}/cohost-invites`, { userId: who }, `@${name} wasn't invited. Try again`)) toast(`@${name} is invited to the stage`);
      return;
    }
    await act([who], { answered: true }, async () => {
      const said = await ask<{ admitted?: boolean; live?: StageChangeResult }>("PATCH", `${path}/requests/${request}`, { action: "promote" }, `@${name} isn't on stage. Try again`);
      // Where a room lets people in one by one, the first yes is to come in.
      if (said?.admitted) toast(`@${name} can listen now`);
      else if (said && missed(said.live)) toast(`@${name} can speak once they come back in`);
    });
  };

  return {
    thoughts,
    place: (who, role) => {
      const up = stage.some((p) => p.id === who);
      if (role === "listener") {
        if (up) void takeDown(who);
      } else if (!up) void bringUp(who);
    },
    mute: (who) =>
      void act([who], { muted: true }, async () => {
        const said = await moderate<{ live?: StageChangeResult }>("mute", who, `@${nameOf(who)} isn't muted. Try again`);
        if (said && stillHeard(said.live)) toast(`@${nameOf(who)} is still heard. Try again`);
      }),
    unmute: (who) =>
      void act([who], { muted: false }, async () => {
        const said = await moderate<{ live?: StageChangeResult }>("unmute", who, `@${nameOf(who)} is still muted. Try again`);
        if (said && missed(said.live)) toast(`@${nameOf(who)} can speak once they come back in`);
      }),
    muteAll: (muted) => {
      if (stage.length === 0) {
        toast("Nobody else is on stage yet");
        return;
      }
      void act(
        stage.map((p) => p.id),
        { muted },
        async () => {
          const said = await moderate<{ failed?: number; stillPublishing?: number }>(muted ? "muteAll" : "unmuteAll", null, muted ? "They aren't muted. Try again" : "They're still muted. Try again");
          if (said && muted && (said.failed || said.stillPublishing)) toast("Not everybody is muted yet. Try again");
        }
      );
    },
    sayNo: (who) =>
      void act([who], { answered: true }, async () => {
        for (const request of requestsOf(who)) await ask("DELETE", `${path}/requests/${request}`, null, `@${nameOf(who)} is still asking. Try again`);
      }),
    sendOut: (who) =>
      void act([who], { out: true }, async () => {
        const name = nameOf(who);
        const said = await moderate<{ live?: StageChangeResult["status"] }>("kick", who, `@${name} is still in the room. Try again`);
        if (!said) return 0;
        const stays = said.live === "failed" || said.live === "not_configured";
        toast(stays ? `@${name} is off the stage, and still in the room. Try again` : `@${name} is out of the live room`);
        return stays ? 0 : GONE_MS;
      }),
  };
}
