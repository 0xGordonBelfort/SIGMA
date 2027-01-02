// npx tsx --tsconfig tsconfig.json src/components/chat/phone/lines.check.ts

import { chatRows, dayWords, tapped, timeWords, type ChatLine, type ChatReaction } from "./lines";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

const at = (words: string) => new Date(words).getTime();
const NOW = at("2027-01-01T15:00:00");
let n = 0;
const line = (from: string, when: string, over: Partial<ChatLine> = {}): ChatLine => ({ id: `m${++n}`, from, mine: from === "me", name: from, at: at(when), text: "hi", ...over });
const shape = (lines: ChatLine[]) => chatRows(lines, NOW).map((r) => (r.kind === "day" ? `[${r.words}]` : `${r.line.from}${r.first ? "<" : ""}${r.last ? ">" : ""}`)).join(" ");

// ── the days ──
check("today", dayWords(at("2027-01-01T00:01:00"), NOW) === "Today");
check("yesterday, over the turn of the year", dayWords(at("2026-12-31T23:59:00"), NOW) === "Yesterday", dayWords(at("2026-12-31T23:59:00"), NOW));
check("a day of this winter has no year", dayWords(at("2026-12-28T12:00:00"), NOW) === "Mon, Dec 28", dayWords(at("2026-12-28T12:00:00"), NOW));
check("one of last winter has", dayWords(at("2026-01-05T12:00:00"), NOW) === "Jan 5, 2026", dayWords(at("2026-01-05T12:00:00"), NOW));
check("the time", timeWords(at("2027-01-01T15:04:00")) === "3:04\u202fPM" || timeWords(at("2027-01-01T15:04:00")) === "3:04 PM", timeWords(at("2027-01-01T15:04:00")));

// ── what stands together ──
check("nothing", chatRows([], NOW).length === 0);
check("one alone is first and last", shape([line("a", "2027-01-01T10:00:00")]) === "[Today] a<>", shape([line("a", "2027-01-01T10:00:00")]));
const run = shape([line("a", "2027-01-01T10:00:00"), line("a", "2027-01-01T10:02:00"), line("a", "2027-01-01T10:04:00"), line("me", "2027-01-01T10:04:30")]);
check("three in one go, then an answer", run === "[Today] a< a a> me<>", run);
const gap = shape([line("a", "2027-01-01T10:00:00"), line("a", "2027-01-01T10:05:00")]);
check("five minutes apart, they stand alone", gap === "[Today] a<> a<>", gap);
const night = shape([line("a", "2026-12-31T23:59:00"), line("a", "2027-01-01T00:01:00")]);
check("midnight parts them", night === "[Yesterday] a<> [Today] a<>", night);
const told = shape([line("a", "2027-01-01T10:00:00"), line("a", "2027-01-01T10:01:00", { notice: "warn" }), line("a", "2027-01-01T10:02:00")]);
check("the room's own line is nobody's and parts what is around it", told === "[Today] a<> a<> a<>", told);
const two = chatRows([line("a", "2026-12-30T10:00:00"), line("a", "2026-12-31T10:00:00")], NOW).flatMap((r) => (r.kind === "day" ? [r.key] : []));
check("every day has a key of its own", new Set(two).size === 2, two);

// ── reactions ──
const heart: ChatReaction = { emoji: "❤️", count: 2, mine: false };
check("a first one", JSON.stringify(tapped([], "🔥")) === JSON.stringify([{ emoji: "🔥", count: 1, mine: true }]));
check("one more, in its place", JSON.stringify(tapped([heart, { emoji: "🔥", count: 1, mine: false }], "❤️")) === JSON.stringify([{ emoji: "❤️", count: 3, mine: true }, { emoji: "🔥", count: 1, mine: false }]));
check("the reader's own goes", JSON.stringify(tapped([{ ...heart, mine: true }], "❤️")) === JSON.stringify([{ ...heart, count: 1 }]));
check("the last one goes with its chip", tapped([{ emoji: "💎", count: 1, mine: true }], "💎").length === 0);
check("nothing it was given is changed", heart.count === 2 && heart.mine === false);

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
