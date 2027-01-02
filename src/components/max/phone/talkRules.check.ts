// npx tsx --tsconfig tsconfig.json src/components/max/phone/talkRules.check.ts
import { MOST_TALK_BYTES, MOST_TALK_MS } from "@/lib/max/agent/types";
import { LEAST_HOLD_MS, PRACTICE_HOLD_MS, isSaid, loudness, micWords, recordName, recordType } from "./talkRules";

let ok = 0;
let failed = 0;
const check = (name: string, good: boolean, said: unknown = "") => {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `  ${String(said)}`}`);
};

check("a tap says nothing", !isSaid(120, false) && !isSaid(LEAST_HOLD_MS - 1, false));
check("a hold is sent when it is let go", isSaid(LEAST_HOLD_MS, false) && isSaid(MOST_TALK_MS, false));
check("what the phone took the finger off is not", !isSaid(9_000, true));
check("a practice run wants half a second", !isSaid(400, false, PRACTICE_HOLD_MS) && isSaid(500, false, PRACTICE_HOLD_MS));

const all = () => true;
check("an iPhone records in its own kind", recordType(true, all) === "audio/mp4");
check("any other phone in opus", recordType(false, all) === "audio/webm;codecs=opus");
check("one that has the other kind only takes that", recordType(false, (t) => t === "audio/mp4") === "audio/mp4" && recordType(true, (t) => t.startsWith("audio/webm")) === "audio/webm;codecs=opus");
check("one that has neither picks for itself", recordType(true, () => false) === null);
check(
  "the recording is named for its kind",
  [recordName("audio/mp4"), recordName("audio/webm;codecs=opus"), recordName("audio/ogg; codecs=opus"), recordName("")].join() === "said.m4a,said.webm,said.ogg,said.m4a",
  recordName("audio/webm;codecs=opus")
);
// 64 kbit a second, as ears.ts records.
check("the longest hold is well under the largest recording", (MOST_TALK_MS / 1000) * (64_000 / 8) < MOST_TALK_BYTES / 2);

check("silence is silence", loudness(new Uint8Array(512).fill(128)) === 0 && loudness(new Uint8Array(0)) === 0);
const wave = (size: number) => Uint8Array.from({ length: 512 }, (_, i) => 128 + Math.round(Math.sin(i / 5) * size));
check("a voice lights it over halfway", loudness(wave(20)) > 0.5 && loudness(wave(20)) < 1, loudness(wave(20)));
check("a shout is no more than all of it", loudness(wave(127)) === 1);

const lines = ["NotAllowedError", "service-not-allowed", "NotFoundError", "NotReadableError", "SecurityError", "network", "whatever"].map(micWords);
check("every reason is one short line", lines.every((l) => l !== null && l.length <= 84 && !/error|https|undefined/i.test(l)), lines.join(" | "));
check("the phone's own ear says no in the same words", micWords("not-allowed") === micWords("NotAllowedError") && micWords("audio-capture") === micWords("NotFoundError"));
check("what was stopped on purpose says nothing", micWords("aborted") === null);

console.log(`${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
