// npx tsx --tsconfig tsconfig.json src/components/messages/phone/threadLines.check.ts

import { actRefused, arrived, caughtUp, groupName, inShort, lineMaker, PAGE, pinsOf, replaced, sameWords, sendRefused, settled, withOlder, type ThreadMessage } from "./threadLines";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

const ME = "me";
const user = (id: string) => ({ id, username: id, displayName: null, avatarUrl: null });
/** `at`: minutes into the day. */
const msg = (id: string, from: string, at: number, over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id,
  body: id,
  createdAt: new Date(Date.UTC(2027, 0, 1, 0, at)).toISOString(),
  sender: user(from),
  ...over,
});
const ids = (list: readonly ThreadMessage[]) => list.map((m) => `${m.id}${m.going ? `(${m.going})` : ""}`).join(" ");

// ── sending ──
const going = msg("t1", ME, 5, { body: "ok", going: "sending" });
const said = settled([msg("a", "kira", 1), going], "t1", msg("m9", ME, 5, { body: "ok" }));
check("an answer takes the place of the bubble on its way", ids(said) === "a m9", ids(said));
check("and keeps its place on the screen", said[1].key === "t1" && !said[1].going);
const early = settled([msg("a", "kira", 1), msg("m9", ME, 5, { body: "ok" })], "t1", msg("m9", ME, 5, { body: "ok" }));
check("its tick was here first: once", ids(early) === "a m9", ids(early));
const late = settled([msg("a", "kira", 1), msg("b", "kira", 9), going], "t1", msg("m9", ME, 5, { body: "ok" }));
check("the server's time decides where it stands", ids(late) === "a m9 b", ids(late));

// ── a tick ──
check("somebody else's", ids(arrived([msg("a", "kira", 1)], msg("b", "kira", 2), ME)) === "a b");
check("one that is there is not there twice", ids(arrived([msg("a", "kira", 1)], msg("a", "kira", 1), ME)) === "a");
const twice = [msg("t1", ME, 5, { body: "ok", going: "sending" }), msg("t2", ME, 5, { body: "ok", going: "sending" })];
const one = arrived(twice, msg("m1", ME, 5, { body: "ok" }), ME);
check("the same words twice in a row: a tick takes one of them", ids(one) === "m1 t2(sending)", ids(one));
const theirs = arrived(twice, msg("m1", "kira", 5, { body: "ok" }), ME);
check("the same words from somebody else take none", ids(theirs) === "m1 t1(sending) t2(sending)", ids(theirs));
const unsent = arrived([msg("t1", ME, 5, { going: "failed" })], msg("b", "kira", 9), ME);
check("one that did not go stays under what comes", ids(unsent) === "b t1(failed)", ids(unsent));
const earlier = arrived([msg("t1", ME, 60, { body: "ok", going: "failed" })], msg("m0", ME, 1, { body: "ok" }), ME);
check("the same words from an hour before are another message", ids(earlier) === "m0 t1(failed)", ids(earlier));

// ── older ones, and after being away ──
check("an older page goes over it, once", ids(withOlder([msg("c", "kira", 3)], [msg("a", "kira", 1), msg("c", "kira", 3)])) === "a c");
const back = caughtUp([msg("a", "kira", 1), msg("t1", ME, 2, { going: "sending" })], [msg("a", "kira", 1, { deleted: true }), msg("b", "kira", 3)], ME);
check("away for a moment: what came, what changed, and what is on its way", ids(back) === "a b t1(sending)" && back[0].deleted === true, ids(back));
const full = Array.from({ length: PAGE }, (_, i) => msg(`n${i}`, "kira", 100 + i));
const gap = caughtUp([msg("a", "kira", 1), msg("t1", ME, 2, { going: "failed" })], full, ME);
check("away for long: no hole between what was there and what is", gap.length === PAGE + 1 && gap[0].id === "n0" && gap[PAGE].id === "t1", gap.length);
const met = caughtUp([msg("a", "kira", 1), full[0]], full, ME);
check("a full page that meets what was there keeps it", met.length === PAGE + 1 && met[0].id === "a", met.length);
check("a tick that overtook the page stays", ids(caughtUp([msg("a", "kira", 1), msg("z", "kira", 9)], [msg("a", "kira", 1)], ME)) === "a z");

// ── an answer that was lost ──
const lost = msg("t1", ME, 5, { body: "ok", going: "sending" });
check("it is there all the same", sameWords([msg("m1", ME, 5, { body: "ok" })], [lost], lost, ME)?.id === "m1");
check("the same words from before are another message", sameWords([msg("m0", ME, 1, { body: "ok" })], [msg("m0", ME, 1, { body: "ok" }), lost], lost, ME) === undefined);
const unread = msg("t1", ME, 60, { body: "ok", going: "sending" });
check("also where the chat could not be read before", sameWords([msg("m0", ME, 1, { body: "ok" })], [unread], unread, ME) === undefined);
check("somebody else's are", sameWords([msg("m1", "kira", 5, { body: "ok" })], [lost], lost, ME) === undefined);
const answer = { id: "q", senderId: "kira", displayName: "Kira", text: "?", unavailable: false };
check("and so is an answer to something", sameWords([msg("m1", ME, 5, { body: "ok", replyTo: answer })], [lost], lost, ME) === undefined);

// ── one that changed ──
const pair = [msg("q", "kira", 1, { key: "k" }), msg("r", ME, 2, { replyTo: answer })];
const gone = replaced(pair, msg("q", "kira", 1, { body: "", deleted: true }));
check("what answered a deleted message says so", gone[1].replyTo?.unavailable === true && gone[1].replyTo.text === "Message unavailable");
check("it keeps its place on the screen", gone[0].key === "k" && gone[0].deleted === true);

// ── as lines ──
const line = lineMaker(ME, new Map());
const first = msg("a", "kira", 1, { body: "", attachment: { type: "pnl_card", variant: "token", title: "PnL", primary: "+1", up: true, name: "Kira", username: "kira", url: "https://sigmadex.io" } });
check("the same message is the same line", line(first) === line(first));
check("a card is no message of an unknown kind", line(first).gone === null);
check("nothing in it at all is one", line(msg("x", "kira", 1, { body: " " })).gone === "Unsupported attachment");
check("a deleted one", line(msg("x", "kira", 1, { body: "", deleted: true, pinnedAt: "2027" })).gone === "Message deleted" && line(msg("x", "kira", 1, { deleted: true, pinnedAt: "2027" })).pinned === false);
check("an answer to the reader's own", line(msg("x", "kira", 1, { replyTo: { ...answer, senderId: ME, text: "📈 Shared card" } })).quote?.name === "You" && line(msg("x", "kira", 1, { replyTo: { ...answer, text: "📈 Shared card" } })).quote?.words === "Shared card");
check("in one line", inShort(first) === "Shared card" && inShort(msg("hello", "kira", 1)) === "hello");
const pins = pinsOf([msg("a", "kira", 1, { pinnedAt: "2027-01-01T01" }), msg("b", "kira", 2, { pinnedAt: "2027-01-01T02" }), msg("c", "kira", 3), msg("d", "kira", 4, { pinnedAt: "2027-01-01T03", deleted: true })]);
check("the last one pinned first, and none that is gone", ids(pins) === "b a", ids(pins));
check("a group with no name is who is in it", groupName(" ", [user("kira"), { ...user("tobi"), displayName: "Tobi" }]) === "kira, Tobi" && groupName("Alpha", []) === "Alpha" && groupName(null, []) === "Group");

// ── why not ──
check("blocked, and not in it", sendRefused(403, "BLOCKED") !== sendRefused(403, "FORBIDDEN"));
check("no answer at all", sendRefused(null).startsWith("Check your connection") && actRefused(null).startsWith("Couldn't reach"));
check("something broke there", sendRefused(500) === "Try again." && actRefused(500) === "Couldn't do that. Try again.");

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
