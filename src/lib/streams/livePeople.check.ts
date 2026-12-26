// npx tsx src/lib/streams/livePeople.check.ts
// Who gets a border: what it tells of a person, and that it tells of nobody
// else.

import { liveAmong, type LiveRoomNow } from "./livePeople";

let bad = 0;
function check(name: string, ok: boolean, got?: unknown): void {
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  got: ${JSON.stringify(got)}`}`);
}

const room = (id: string, hosts: string[], inside: string[]): LiveRoomNow => ({
  id,
  title: `Room ${id}`,
  backgroundUrl: null,
  creator: { id: hosts[0], username: hosts[0], displayName: null, avatarUrl: null },
  hosts,
  inside,
});
const rooms = [room("a", ["ana", "ben", "cy", "dee"], ["ana", "ben", "eve", "fay"]), room("b", ["gil"], ["gil", "ana", "hal"]), room("c", ["fay"], ["eve"])];
const seen = liveAmong(rooms, ["ana", "ben", "dee", "eve", "fay", "gil", "hal", "ivy"]);

check("the host hosts it", seen.ana?.host === true && seen.ana.room.id === "a", seen.ana);
check("so does a co-host", seen.ben?.host === true && seen.ben.room.id === "a", seen.ben);
check("a co-host who has not come in yet too", seen.dee?.host === true, seen.dee);
check("somebody listening is in it", seen.hal?.host === false && seen.hal.room.id === "b", seen.hal);
check("a host who listens in another room still hosts their own", seen.ana?.room.id === "a", seen.ana);
check("whoever hosts one room and is in an earlier one hosts", seen.fay?.host === true && seen.fay.room.id === "c", seen.fay);
check("in two rooms: the first", seen.eve?.room.id === "a", seen.eve);
check("somebody in none is not in the answer", !("ivy" in seen), Object.keys(seen));
check("nobody it was not asked about is in the answer", Object.keys(liveAmong(rooms, ["hal"])).join() === "hal", Object.keys(liveAmong(rooms, ["hal"])));
check("the room says who made it, and not who is inside", !("inside" in seen.hal.room) && !("hosts" in seen.hal.room) && seen.hal.room.creator.id === "gil", seen.hal);
check("no rooms: nobody", Object.keys(liveAmong([], ["ana"])).length === 0);

console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
