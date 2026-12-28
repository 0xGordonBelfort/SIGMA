// npx tsx src/lib/streams/followedRooms.check.ts
// The live bubble's rooms: only those somebody the reader follows is live in, whose
// pictures it shows, and what it counts.

import { followedRooms, inPlace, listenersOf, othersWords, type RoomNow, type RoomPerson } from "./followedRooms";

let bad = 0;
function check(name: string, ok: boolean, got?: unknown): void {
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got: ${JSON.stringify(got)}`}`);
}

const person = (id: string): RoomPerson => ({ id, username: id, displayName: null, avatarUrl: null });
const room = (id: string, hosts: string[], inside: string[], listening?: number): RoomNow => ({
  room: { id, title: `Room ${id}`, backgroundUrl: null, creator: person(hosts[0]) },
  hosts: hosts.map(person),
  inside,
  listening,
});
const known = (...ids: string[]) => new Map(ids.map((id) => [id, person(id)]));
const ids = (rooms: readonly { id: string }[]) => rooms.map((r) => r.id).join();

const ana = room("a", ["ana", "ben"], ["ana", "ben", "eve", "fay", "gus"]);
const cy = room("c", ["cy"], ["cy", "eve", "fay"]);
const dee = room("d", ["dee", "hal"], ["dee", "hal"]);
const rooms = [cy, ana, dee];

check("nobody followed: nothing", followedRooms(rooms, new Set()).length === 0);
check("only the rooms somebody followed hosts", ids(followedRooms(rooms, new Set(["cy"]))) === "c");
check("somebody followed who only listens makes no room", followedRooms(rooms, new Set(["eve"])).length === 0);
check("the fullest first", ids(followedRooms(rooms, new Set(["cy", "ana"]))) === "a,c", ids(followedRooms(rooms, new Set(["cy", "ana"]))));
check("a room they host before one they co-host, however full", ids(followedRooms(rooms, new Set(["ben", "cy"]))) === "c,a", ids(followedRooms(rooms, new Set(["ben", "cy"]))));

const [byHost] = followedRooms(rooms, new Set(["ana", "ben"]));
check("it is the host's, where the host and a co-host are both followed", byHost.who.id === "ana" && byHost.beside?.id === "ben", byHost);
const [byCohost] = followedRooms(rooms, new Set(["ben"]));
check("a co-host's has the host behind them", byCohost.who.id === "ben" && byCohost.beside?.id === "ana", byCohost);
check("everybody in it but them is counted", byHost.others === 4 && byCohost.others === 4, [byHost.others, byCohost.others]);

const alone = (known_: ReadonlyMap<string, RoomPerson>, ...follows: string[]) => followedRooms([cy], new Set(["cy", ...follows]), known_)[0].beside?.id ?? null;
check("a host alone: a listener they know a picture of", alone(known("eve", "fay")) === "eve", alone(known("eve", "fay")));
check("the one the reader follows first", alone(known("eve", "fay"), "fay") === "fay", alone(known("eve", "fay"), "fay"));
check("nobody known: nobody behind them", alone(known()) === null);
check("the listeners, the followed ones first, without the host", listenersOf(["cy", "eve", "fay"], "cy", new Set(["fay"])).join() === "fay,eve");

const [sample] = followedRooms([room("s", ["kim"], [], 893)], new Set(["kim"]));
check("a sample room's own count", sample.others === 893, sample.others);
check("it does not say who is inside", !("inside" in byHost) && !("hosts" in byHost));

const live = (...hosts: string[]) => hosts.map((id) => followedRooms([room(id, [id], [])], new Set([id]))[0]);
check("the first time they stand as they come", ids(inPlace([], live("c", "a"))) === "c,a");
check("read again, each keeps its place", ids(inPlace(live("a", "b", "c"), live("c", "a", "b"))) === "a,b,c");
check("the new ones after them, as they come", ids(inPlace(live("a", "b"), live("x", "b", "y", "a"))) === "a,b,x,y", ids(inPlace(live("a", "b"), live("x", "b", "y", "a"))));
check("the ended ones gone", ids(inPlace(live("a", "b", "c"), live("c", "a"))) === "a,c");
check("and it says what was read last", inPlace(live("a"), [{ ...live("a")[0], others: 7 }])[0].others === 7);

const said = (n: number) => {
  const w = othersWords(n);
  return w && `${w.count} ${w.word}`;
};
check("nobody else: no words", said(0) === null && said(-1) === null);
check("one other", said(1) === "+1 other", said(1));
check("893 others", said(893) === "+893 others", said(893));
check("the thousands with a comma", said(1_204) === "+1,204 others", said(1_204));
check("from ten thousand in thousands", said(12_900) === "+12K others", said(12_900));

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
