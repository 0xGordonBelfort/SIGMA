"use client";

// Max himself, at the top of his drawer: the orb on the app's dots, his name, and the model behind
// him with its money. Nothing stands round the orb (founder, 2027-01-01). Whose turn it is shows in
// the dots, which swell with a voice and run while he thinks, and in the button that is held
// (TalkBar): cyan while it listens, amber while he waits for "confirm".

import type { HTMLAttributes } from "react";
import Image from "next/image";
import { ChevronDown, Volume2, VolumeX } from "lucide-react";
import { MaxOrb } from "@/components/max/MaxOrb";
import nav from "@/components/nav/bottomNav.module.css";
import { APP_LABEL, APP_LOGO } from "@/lib/connected-apps/providers";
import type { ModelId } from "@/lib/max/agent/types";
import { cn } from "@/lib/utils";
import { Dots } from "./Dots";
import m from "./max.module.css";
import { shortUsd } from "./turn";

export type Mood = "listening" | "thinking" | "waiting" | "idle";

export function Head({
  mood,
  talking,
  model,
  usd,
  reading,
  grip,
  onModels,
  mute,
  onMute,
}: {
  mood: Mood;
  talking: boolean;
  /** Who stands behind him. None: he answers by himself. */
  model: ModelId | null;
  usd: number | null;
  /** Which one it is is not known yet. */
  reading: boolean;
  grip: HTMLAttributes<HTMLDivElement>;
  onModels: () => void;
  /** His voice is off. */
  mute: boolean;
  onMute: (mute: boolean) => void;
}) {
  const logo = model ? APP_LOGO[model] : null;
  return (
    <header className={m.head}>
      <Dots mood={mood} talking={talking} />
      <div className={m.grab} {...grip}>
        <span className={m.handle} aria-hidden="true" />
        <div className={m.orb} data-mood={mood}>
          <div className={m.light}>
            <MaxOrb size={132} breathing={!talking} talking={talking} bare />
          </div>
        </div>
        {model || reading ? <h2 className={m.name}>Maxx</h2> : null}
      </div>
      <button type="button" className={cn(nav.glass, m.voice, mute && m.voiceOff)} aria-label={mute ? "Turn Maxx\u2019s voice on" : "Turn Maxx\u2019s voice off"} aria-pressed={mute} onClick={() => onMute(!mute)}>
        {mute ? <VolumeX size={19} strokeWidth={2} aria-hidden="true" /> : <Volume2 size={19} strokeWidth={2} aria-hidden="true" />}
      </button>
      <button type="button" className={cn(nav.glass, m.pill)} aria-haspopup="dialog" aria-label={model ? `${APP_LABEL[model]}${usd === null ? "" : `, ${shortUsd(usd)}`}. Change who Maxx works with` : "Maxx. Pick who he works with"} onClick={onModels}>
        {reading ? (
          <span className={m.pillWait} role="status" aria-label="Loading" />
        ) : model && logo ? (
          <>
            <Image src={logo.src} alt="" width={logo.w} height={logo.h} unoptimized />
            <span>
              {APP_LABEL[model]}
              {usd === null ? null : <span className={m.pillUsd}> · {shortUsd(usd)}</span>}
            </span>
          </>
        ) : (
          "Maxx"
        )}
        <ChevronDown size={16} strokeWidth={2.6} aria-hidden="true" />
      </button>
    </header>
  );
}
