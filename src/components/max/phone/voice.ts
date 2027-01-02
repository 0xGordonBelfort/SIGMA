"use client";

// Max's voice in the phone's drawer (max/maxVoice speaks): one thing after the other, and cut off
// the moment the person holds the button.
//
// The voice comes from the server, so a line can still be on its way when it is cut off. That one
// is dropped as it comes: the gate maxVoice asks before it plays stays shut until it has, and only
// then the next line is asked for.

import { cancelSpeech, getVoiceGate, setVoiceGate, speakText, unlockVoice, type VoiceGateState } from "@/components/max/maxVoice";

/** A line that is on its way for longer than this is not waited for. */
const MOST_WAIT_MS = 3_000;

let lines: string[] = [];
/** What is said now belongs to this round. Cutting him off ends it. */
let round = 0;
let busy = false;
let onItsWay: Promise<unknown> = Promise.resolve();
let tell: (talking: boolean) => void = () => {};
/** The gate as it was before the drawer: a live room keeps its own. */
let before: VoiceGateState | null = null;

/** With an iPhone's ringer off a page's sound is off too, unless the page says that it is there to be
 *  listened to. It is, while he speaks; and a microphone is only opened when it says nothing. */
function listened(on: boolean): void {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  try {
    session.type = on ? "playback" : "auto";
  } catch {
    // A browser that won't have it: he is heard with the ringer on.
  }
}

async function next(mine: number): Promise<void> {
  const text = lines.shift();
  if (text === undefined) {
    busy = false;
    listened(false);
    tell(false);
    return;
  }
  await Promise.race([onItsWay, new Promise((r) => setTimeout(r, MOST_WAIT_MS))]);
  if (mine !== round) return;
  before ??= { ...getVoiceGate() };
  listened(true);
  setVoiceGate({ muted: false, privateMode: false });
  let over = false;
  const ended = () => {
    if (over || mine !== round) return;
    over = true;
    void next(mine);
  };
  onItsWay = speakText(text, { onStart: () => mine === round && tell(true), onEnd: ended, onError: ended }).catch(ended);
}

export function say(text: string, onTalking: (talking: boolean) => void): void {
  tell = onTalking;
  lines.push(text);
  if (busy) return;
  busy = true;
  void next(round);
}

/** Not another word. */
export function hush(): void {
  round += 1;
  lines = [];
  busy = false;
  before ??= { ...getVoiceGate() };
  setVoiceGate({ muted: true });
  cancelSpeech();
  listened(false);
  tell(false);
}

/** The drawer is gone: whoever had the voice before has it back. */
export function giveBack(): void {
  hush();
  if (before) setVoiceGate(before);
  before = null;
}

let unlocked = false;
/** As a finger is lifted. A phone plays nothing by itself until a touch has started a sound: this one
 *  is its own voice, saying nothing. */
export function unlock(): void {
  unlockVoice();
  if (unlocked) return;
  unlocked = true;
  try {
    const nothing = new SpeechSynthesisUtterance("");
    nothing.volume = 0;
    window.speechSynthesis.speak(nothing);
  } catch {
    // A browser without a voice of its own: there is nothing to unlock.
  }
}
