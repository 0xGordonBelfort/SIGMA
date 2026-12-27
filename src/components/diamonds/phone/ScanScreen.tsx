"use client";

// A scan, from the slide to what it found, on the after-trade celebration's own screen:
// its ripple, its sparks and confetti, its two buttons. While it runs, the scanner's own
// lines (lib/diamonds/vault) type under a gem that is not known yet, at the desktop's
// own pace.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DotRipple } from "@/components/rewards/DotRipple";
import { AWARD_CSS, Confetti, SPARKS, SPARK_PATH, reducedNow, reducedOnServer, subscribeReduced } from "@/components/rewards/SignupAward";
import { PRIMARY_CLASS } from "@/components/signin/tokens";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { shareLink } from "@/components/token/phone/shareLink";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { SECOND_CLASS, SLOWER, TRADE_RIPPLE } from "@/components/token/phone/TradeDone";
import { TIERS } from "@/lib/diamonds/tiers";
import { BEAM_MS, SCAN_CHAR_MS, SCAN_HEAVY_GAP_MS, SCAN_HEAVY_LINES, SCAN_LINES, SCAN_LINE_GAP_MS } from "@/lib/diamonds/vault";
import { cn } from "@/lib/utils";
import { rarityText } from "./Diamonds";
import m from "./market.module.css";
import { GemClip, GemShade } from "./parts";
import type { Outcome } from "./types";

const HERO_W = 220;
const HERO_H = 190;
/** How many lines stand under the gem. */
const SHOWN = 4;

const nothing = () => {};

/** The scanner's lines, a letter at a time; `done` after the last. */
function useLines(onDone: () => void): { line: number; chars: number } {
  const [at, setAt] = useState({ line: 0, chars: 0 });
  const end = useRef(onDone);
  end.current = onDone;
  useEffect(() => {
    let line = 0;
    let chars = 0;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      if (chars < SCAN_LINES[line].length) {
        chars += 1;
        setAt({ line, chars });
        timer = setTimeout(step, SCAN_CHAR_MS);
        return;
      }
      const gap = SCAN_HEAVY_LINES.has(line) ? SCAN_HEAVY_GAP_MS : SCAN_LINE_GAP_MS;
      line += 1;
      chars = 0;
      timer = setTimeout(line < SCAN_LINES.length ? step : () => end.current(), gap);
    };
    timer = setTimeout(step, SCAN_LINE_GAP_MS);
    return () => clearTimeout(timer);
  }, []);
  return at;
}

export function ScanScreen({ end, again, onSell, onClose }: { end: Promise<Outcome>; again: ReactNode; onSell: () => void; onClose: () => void }) {
  const [found, setFound] = useState<Outcome | null>(null);
  // The bar runs to its far end, where the page's own one was left.
  const [running, setRunning] = useState(false);
  useEffect(() => setRunning(true), []);
  const root = useRef<HTMLDivElement>(null);
  const reduced = useSyncExternalStore(subscribeReduced, reducedNow, reducedOnServer);
  // The celebration's animations, at its own pace.
  useLayoutEffect(() => {
    if (found === null) return;
    for (const one of root.current?.getAnimations?.({ subtree: true }) ?? []) one.playbackRate = SLOWER;
  }, [found]);
  const won = found !== null && found !== "nothing" ? found : null;
  return createPortal(
    <div ref={root} className="fixed inset-0 z-[160] isolate flex flex-col overflow-hidden bg-black text-white antialiased" role="dialog" aria-modal="true" aria-label="Vault">
      <style>{AWARD_CSS}</style>
      {found !== null ? (
        <button type="button" aria-label="Close" onClick={onClose} className="absolute right-3 top-3 z-20 inline-flex h-10 w-10 items-center justify-center rounded-[12px] text-[#8b8b94]">
          <X size={22} strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
      <main className="relative flex min-h-full flex-1 flex-col items-center px-6 pt-[clamp(28px,12dvh,120px)]">
        <div className="flex w-full max-w-[440px] flex-1 flex-col">
          <div className="flex flex-col items-center text-center">
            <div className="relative flex flex-none items-center justify-center" style={{ width: HERO_W, height: HERO_H }}>
              <div aria-hidden="true" className="pointer-events-none absolute left-1/2 -z-10" style={{ top: HERO_H / 2 - TRADE_RIPPLE.cy, marginLeft: -TRADE_RIPPLE.w / 2 }}>
                <DotRipple spec={TRADE_RIPPLE} tint="green" animate={found !== "nothing"} className="aw-ripple" />
              </div>
              {won ? <Won tier={won} /> : <Unknown over={found === "nothing"} />}
            </div>
            {found === null ? (
              <Scanning
                reduced={reduced}
                onDone={() => {
                  void end.then(setFound);
                }}
              />
            ) : (
              <div className="aw-fade flex flex-col items-center">
                {won ? (
                  <div className="mt-[26px] text-[13px] font-bold uppercase leading-[normal] tracking-[0.14em]" style={{ color: `rgb(${TIERS[won].glowRgb})` }}>
                    Rarity {rarityText(won)}
                  </div>
                ) : null}
                <h1 className={cn("text-balance text-[26px] font-bold leading-[1.2] tracking-[-0.015em] text-white", won ? "mt-[10px]" : "mt-[26px]")}>{won ? `You found a ${TIERS[won].label}` : "Nothing this time"}</h1>
                <p className="mt-[10px] max-w-[320px] text-balance text-[16px] font-normal leading-6 text-[#c4c4cc]">{won ? "It\u2019s in your diamonds." : "Half of all scans find a diamond."}</p>
              </div>
            )}
          </div>
          <div className="relative z-10 mt-auto">
            {found === null ? (
              <div className="pb-[calc(28px+env(safe-area-inset-bottom))]">
                <SlideToConfirm label="Scanning" side="buy" ready busy={running} onConfirm={nothing} />
              </div>
            ) : won ? (
              <div className="flex flex-col gap-3 px-3 pb-[calc(32px+env(safe-area-inset-bottom))] pt-3">
                <button type="button" className={PRIMARY_CLASS} onClick={() => void shareLink(`I found a ${TIERS[won].label} in the Sigma Vault`, "/diamonds?tab=vault")}>
                  Post it
                </button>
                <button type="button" className={SECOND_CLASS} onClick={onSell}>
                  Sell it
                </button>
              </div>
            ) : (
              <div className="-mx-6">{again}</div>
            )}
          </div>
        </div>
      </main>
      {won ? <Confetti /> : null}
      <ScrollLock />
    </div>,
    document.body
  );
}

/** A gem nobody knows the colour of yet, under the beam; or one that is not there. */
function Unknown({ over }: { over: boolean }) {
  return (
    <>
      {over ? null : <GemShade size={228} />}
      <span className={over ? m.dim : m.unknown}>
        <GemClip tier="blue" size={228} />
      </span>
      {over ? null : <span className={m.beam} aria-hidden="true" />}
    </>
  );
}

function Won({ tier }: { tier: Exclude<Outcome, "nothing"> }) {
  const { rgb } = TIERS[tier];
  return (
    <>
      <span aria-hidden="true" className="absolute -inset-16" style={{ background: `radial-gradient(closest-side, rgba(${rgb}, 0.34), rgba(${rgb}, 0) 78%)` }} />
      <span aria-hidden="true" className="absolute inset-0">
        {SPARKS.map(([dx, dy], k) => (
          <span key={k} className="aw-pt absolute left-1/2 top-1/2 -ml-[7px] -mt-[7px] opacity-0" style={{ transform: `translate(${dx}px, ${dy}px) scale(1)` }}>
            <svg width="14" height="14" viewBox="0 0 24 24" className="block">
              <path d={SPARK_PATH} fill="#ffffff" fillOpacity="0.92" />
            </svg>
          </span>
        ))}
      </span>
      <GemShade size={250} className="aw-gem" />
      <span className={cn("aw-gem relative", m.light)}>
        <GemClip tier={tier} size={250} />
      </span>
    </>
  );
}

function Scanning({ reduced, onDone }: { reduced: boolean; onDone: () => void }) {
  const [last, setLast] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  const { line, chars } = useLines(() => setLast(true));
  // The beam runs on alone, then the end.
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => done.current(), BEAM_MS);
    return () => clearTimeout(timer);
  }, [last]);
  const from = Math.max(0, line - SHOWN + 1);
  return (
    <div className={m.lines} style={{ height: SHOWN * 25 }} aria-live="off">
      {SCAN_LINES.slice(from, line + 1).map((words, i) => {
        const now = from + i === line;
        return (
          <span key={words} data-now={now ? "" : undefined}>
            {now && !reduced ? words.slice(0, chars) : words}
            {now && !last ? "\u2588" : null}
          </span>
        );
      })}
    </div>
  );
}
