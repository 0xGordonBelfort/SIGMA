// phoneFeed's own checks: npx tsx --tsconfig tsconfig.json src/components/feed/phoneFeed.check.ts

import type { PostCardData } from "@/components/post/PostCard";
import type { FeedItem } from "./FeedTabs";
import { phoneFeed } from "./phoneFeed";

let bad = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (!ok) bad += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || said === undefined ? "" : ` → ${JSON.stringify(said)}`}`);
};

const post = (id: string, by = "ana", room: string | null = null, body: string | null = room ? null : "words"): FeedItem => ({ kind: "post", post: { id, body, author: { id: by }, stream: room ? { id: room } : null } as unknown as PostCardData });
const space = (id: string, slot: number, by = "ana") => ({ kind: "space", id: `s${slot}`, space: { id, creator: { id: by } } }) as unknown as FeedItem;
const market = (id: string, slot: number, thesis = true) => ({ kind: "market", id: `m${slot}`, market: { id, thesis: thesis ? { tokenMint: "x" } : null } }) as unknown as FeedItem;
const token = (id: string, phase: string) => ({ kind: "token", id, launch: { phase } }) as unknown as FeedItem;
const names = (items: readonly FeedItem[]) => items.map((it) => (it.kind === "post" ? it.post.id : it.id)).join(" ");
const drawn = (items: readonly FeedItem[], suggested: PostCardData[] = []) => names(phoneFeed(items, suggested));

check("posts are as they came", drawn([post("a"), post("b", "ben"), post("a2")]) === "a b a2");
check("a suggested room is there once", drawn([post("a"), space("r1", 2), post("b"), space("r1", 5), space("r2", 8)]) === "a s2 b s8");
check("not under the post it was opened with", drawn([post("live", "ana", "r1"), space("r1", 2)]) === "live");
check("nor over it", drawn([space("r1", 2), post("a"), post("live", "ana", "r1")]) === "s2 a");
check("two posts of a host's with one room are two", drawn([post("live", "ana", "r1"), post("live2", "ana", "r1")]) === "live live2");
check("somebody else who shares the room has a post of their own", drawn([space("r1", 2), post("share", "ben", "r1"), post("said", "ana", "r1", "Come in")]) === "s2 share said");
check("a market is there once", drawn([market("m", 1), post("a"), market("m", 4)]) === "m1 a");
check("an old market is not, and a sample has its place", drawn([market("old", 1, false), post("a")]) === "a" && drawn([market("old", 1, false), post("a")], [{ id: "sample" } as PostCardData]) === "sample a");
check("a pre-sale is not", drawn([token("t1", "presale"), token("t2", "live")]) === "t2");

console.log(bad === 0 ? "\nall passed" : `\n${bad} failed`);
process.exit(bad === 0 ? 0 : 1);
