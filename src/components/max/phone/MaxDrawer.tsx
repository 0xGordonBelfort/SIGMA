"use client";

// Max on the phone. Founder, 2026-12-30: "Max AI is Sigma's voice-first AI trading copilot": hold
// the mic and talk, he reads an order back, and it happens when you say "confirm".
//
// The conversation is useMax's, and what it asks of the server wire's. This is the drawer: his
// head, what was said, and the bar with the mic. What is opened from it (his models, a coin's
// chart) stands over it, and going back from there is going back to him.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Door, warmDoor } from "@/components/post/phone/door";
import { useOnTop } from "@/components/post/phone/onTop";
import type { Held as ChartOf } from "@/components/profile/phone/book";
import { cardOf } from "@/components/profile/phone/chartOf";
import { useSheet } from "@/components/profile/phone/useSheet";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useSeen } from "@/components/token/phone/useKeyboardRoom";
import { useHands } from "@/lib/max/agent/hands";
import type { Looking } from "@/lib/max/agent/types";
import { cn } from "@/lib/utils";
import { Conversation } from "./Conversation";
import { Head, type Mood } from "./Head";
import m from "./max.module.css";
import { ModelsSheet } from "./ModelsSheet";
import { TalkBar } from "./TalkBar";
import { chainsIn, modelOf, waitingOne } from "./turn";
import { ask, holding, notCaught, note, opened, serverHears, setHands, setMute, useMax } from "./useMax";
import { useTalk } from "./useTalk";
import { unlock } from "./voice";

const NOWHERE: Looking = {};

export function MaxDrawer({ looking = NOWHERE, onClose }: { /** What is on the screen behind it. */ looking?: Looking; onClose: () => void }) {
  const hands = useHands();
  const max = useMax();
  const { sheet, leaving, close, grip } = useSheet(onClose);
  const seen = useSeen();
  const [models, setModels] = useState(false);
  const [chart, setChart] = useState<ChartOf | null>(null);
  // A keyboard that is up for what stands over him moves nothing here.
  const under = models || chart !== null;
  const { room, top } = under ? { room: 0, top: 0 } : seen;
  useOnTop();
  useEffect(() => setHands(hands), [hands]);
  useEffect(() => opened(), []);

  const stage = useRef<HTMLDivElement>(null);
  const talk = useTalk({
    hears: serverHears,
    stage,
    busy: max.asking,
    onPress: () => holding(true),
    onRelease: () => holding(false),
    onHeard: (heard) => (heard ? void ask("audio" in heard ? heard : { text: heard.words }, looking, true) : notCaught()),
    onRefused: note,
  });

  // The last thing that is up goes first.
  useEffect(() => {
    if (under) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [under, close]);

  const openChart = useCallback((on: ChartOf) => setChart(on), []);
  const closeChart = useCallback(() => setChart(null), []);
  const closeModels = useCallback(() => setModels(false), []);
  const door = useMemo(() => (chart ? cardOf(chart) : null), [chart]);
  // A collection has a page of its own, and he goes with the page he was opened on.
  const router = useRouter();
  const openCollection = useCallback(
    (slug: string) => {
      close();
      router.push(`/collections/${encodeURIComponent(slug)}`);
    },
    [close, router]
  );
  const chains = chainsIn(max.lines);
  const perps = chains.has("perp");
  const coins = (max.models?.models.some((c) => c.wallet?.held.length) ?? false) || [...chains].some((c) => c !== "perp" && c !== "nft");
  useEffect(() => {
    if (coins) warmDoor(false);
  }, [coins]);
  useEffect(() => {
    if (perps) warmDoor(true);
  }, [perps]);

  const card = modelOf(max.models, max.picked);
  const reading = max.models === null && !max.failed;
  const waits = waitingOne(max.lines);
  const mood: Mood = talk.state === "live" ? "listening" : talk.state === "ending" || max.asking || max.working > 0 ? "thinking" : waits ? "waiting" : "idle";
  return (
    <>
      {createPortal(
        <div className={m.root} style={{ bottom: room, top, ...(chart ? { display: "none" } : {}) }}>
          <div className={cn(m.scrim, leaving && m.scrimLeaving)} onClick={close} aria-hidden="true" />
          <div
            ref={(node) => {
              sheet.current = node;
              stage.current = node;
            }}
            className={cn(m.sheet, leaving && m.leaving, room > 0 && m.keys)}
            role="dialog"
            aria-modal="true"
            aria-label="Maxx"
            onPointerUp={practiceOn() ? undefined : unlock}
          >
            <Head mood={mood} talking={max.talking} model={reading ? max.picked : (card?.model ?? null)} usd={card?.wallet?.usd ?? null} reading={reading && max.picked === null} grip={grip} onModels={() => setModels(true)} mute={max.mute} onMute={setMute} />
            <Conversation lines={max.lines} talk={talk} onChart={openChart} onCollection={openCollection} />
            <TalkBar talk={talk} busy={max.asking || talk.state === "ending"} waits={waits !== null} onSay={(text) => void ask({ text }, looking, false)} />
          </div>
        </div>,
        document.body
      )}
      {models ? <ModelsSheet hidden={chart !== null} onChart={openChart} onClose={closeModels} /> : null}
      {door ? <Door.Component ask={door} onGone={closeChart} /> : null}
      <ScrollLock />
    </>
  );
}
