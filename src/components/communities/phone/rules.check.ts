// npx tsx --tsconfig tsconfig.json src/components/communities/phone/rules.check.ts

import type { ServerRoomMessage } from "@/lib/chat/serverSync";
import { parseRoomKey } from "@/lib/rooms/roomKey";
import { LOST_WORDS } from "@/components/frats/phone/frat";
import type { LinkedToken } from "@/components/frats/useLinkedToken";
import { chartOf, COIN_TABS, coinTab, countsOf, creatorWords, doneWords, holdWords, joinWords, meOf, pinSaid, profileAt, putOut, roomAt, roomKeyOf, shortWallet, standsAt, webLink } from "./rules";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said === undefined ? "" : JSON.stringify(said));
  }
};

const SOL = "So11111111111111111111111111111111111111112";
const EVM = "0x1111111111111111111111111111111111111111";

// Its room is the one the rooms API knows by that key.
const ref = parseRoomKey(roomKeyOf(SOL));
check("the room's key is a community's", ref?.kind === "community" && ref.mint === SOL, ref);
const far = parseRoomKey(roomKeyOf(`base:${EVM}`));
check("a coin from elsewhere too", far?.kind === "community" && far.mint === `base:${EVM}`, far);

// Its chart is found by the address alone.
check("the chart of a launch", chartOf(SOL) === `/trade-view-v2/${SOL}`, chartOf(SOL));
check("the chart of a coin from elsewhere", chartOf(`base:${EVM}`) === `/trade-view-v2/${EVM}`, chartOf(`base:${EVM}`));

// Its own page: a coin from elsewhere has none, and nor has one that does not trade yet.
const at = (over: Partial<Parameters<typeof profileAt>[0]>) => profileAt({ mint: SOL, memberCount: 3, ...over });
check("the room and the page of a launch", roomAt({ mint: SOL }) === `/c/${SOL}` && at({}) === `/c/${SOL}/profile`, at({}));
check("a coin from elsewhere has the room alone", at({ memberCount: null }) === null);
check("so has one before its launch", at({ airdrop: { tag: "ABC", closesAt: "", trades: false } }) === null && at({ airdrop: { tag: "ABC", closesAt: "", trades: true } }) !== null);
check("a practice run's own stand in no database", roomAt({ mint: SOL, sample: "" }) === "/c/practice" && at({ sample: "long" }) === "/c/practice/profile");

// What has to be held, in each chain's own decimals.
check("any amount", holdWords({ gateMint: SOL, minHoldRaw: "0", ticker: "ABC" }) === "Hold any $ABC");
check("on Solana six decimals", holdWords({ gateMint: SOL, minHoldRaw: "1000000000", ticker: "ABC" }) === "Hold 1,000 $ABC or more", holdWords({ gateMint: SOL, minHoldRaw: "1000000000", ticker: "ABC" }));
check("on Robinhood eighteen", holdWords({ gateMint: EVM, minHoldRaw: "1000000000000000000000", ticker: "ABC" }) === "Hold 1,000 $ABC or more", holdWords({ gateMint: EVM, minHoldRaw: "1000000000000000000000", ticker: "ABC" }));
check("never rounded over what is asked", holdWords({ gateMint: SOL, minHoldRaw: "999999", ticker: "ABC" }) === "Hold 0.999999 $ABC or more", holdWords({ gateMint: SOL, minHoldRaw: "999999", ticker: "ABC" }));

// Put out of the room while it was open.
const note = (over: Partial<ServerRoomMessage>): ServerRoomMessage => ({ id: "n", body: "", imageUrl: null, deleted: false, replyToId: null, pinnedAt: null, createdAt: "2027-01-01T10:00:00.000Z", sender: { id: "u_boss", handle: "boss", displayName: "Boss", avatarUrl: null }, kind: "kick", target: { id: "u_me", handle: "me" }, ...over });
check("a kick that came after what was read", putOut([note({})], "u_me", "2027-01-01T09:59:59.000Z"));
check("a ban too", putOut([note({ kind: "ban" })], "u_me", ""));
check("one of before is none", !putOut([note({})], "u_me", "2027-01-01T10:00:00.000Z"));
check("a warning is none", !putOut([note({ kind: "warn" })], "u_me", ""));
check("nor is somebody else's", !putOut([note({ target: { id: "u_x", handle: "x" } })], "u_me", ""));

// What the server refused.
check("joined, but banned", joinWords(403, "BANNED", "ABC", true) === "You've been banned from this chat.");
check("joined, but does not hold enough", joinWords(403, "GATE_NOT_MET", "ABC", true) === "You don't hold enough $ABC to join.");
check("no answer", joinWords(null, undefined, "ABC", true) === LOST_WORDS && doneWords(0, "NO_ANSWER", "ana") === LOST_WORDS);
check("signed out", joinWords(401, "UNAUTHORIZED", "ABC", false).startsWith("You're signed out"));
check("anything else says which of the two it was", joinWords(500, "JOIN_FAILED", "ABC", true) === "Couldn't join. Try again." && joinWords(500, "LEAVE_FAILED", "ABC", false) === "Couldn't leave. Try again.");
check("somebody who is gone already", doneWords(409, "NOT_A_MEMBER", "ana") === "@ana isn't in this community any more.");
check("the creator themself", doneWords(400, "CANNOT_MODERATE_OWNER", "ana") === "That can't be done to the creator.");
check("nothing of it speaks of a frat", !/frat|founder/i.test(["NOT_ADMIN", "NOT_FOUND", "NOT_A_MEMBER", "ROSTER_CHANGED", "CANNOT_MODERATE_SELF", "X"].map((e) => doneWords(400, e, "ana")).join(" ")));

// On the profile: what the server read back, never what was asked for.
check("pinned", pinSaid({ status: 200, pinned: [SOL], max: 2 }, SOL, "ABC", true).words === "$ABC pinned to your profile");
check("removed", pinSaid({ status: 200, pinned: [], max: 2 }, SOL, "ABC", false).words === "$ABC removed from your profile");
const other = pinSaid({ status: 200, pinned: [], max: 2 }, SOL, "ABC", true);
check("it says it did and it is not there", other.on === false && other.words === "Couldn't change your profile. Try again.", other);
const full = pinSaid({ status: 409, error: "CAP_REACHED", pinned: ["x", "y"], max: 2 }, SOL, "ABC", true);
check("full", full.on === false && full.words === "You can pin up to two communities. Unpin one from your profile first.", full);
check("nowhere to keep it", pinSaid({ status: 503, error: "NOT_PROVISIONED" }, SOL, "ABC", true).words === "Couldn't change your profile. Try again.");
check("an answer without the list vouches for nothing", pinSaid({ status: 200 }, SOL, "ABC", true).on === undefined && pinSaid({ status: 200 }, SOL, "ABC", false).words === "Couldn't change your profile. Try again.");

// The reader: no more of them than the page draws.
const row = { id: "u_me", username: "me", displayName: null, avatarUrl: null, email: "me@example.com" };
check("a phone is sent four things of its reader", JSON.stringify(meOf(row)) === '{"id":"u_me","username":"me","displayName":null,"avatarUrl":null}', meOf(row));
check("nobody is nobody", meOf(null) === null);

// Its own page: the tab a link asks for.
check("the five tabs", COIN_TABS.map((t) => t.id).join() === "posts,holders,thesis,devwallet,swaps");
check("a tab by its name, and Posts for any other", coinTab("devwallet") === "devwallet" && coinTab("nonsense") === "posts" && coinTab(null) === "posts");

// What it stands at.
const live = (marketCapUsd: number | null, priceUsd: number, change24h: number) => ({ marketCapUsd, launch: { priceUsd, change24h } }) as LinkedToken;
const came = { marketCapUsd: 41_200, change24hPct: 3.4 };
check("as the page came, until it is read", JSON.stringify(standsAt(came, null)) === '{"capUsd":41200,"priceUsd":null,"movePct":3.4}', standsAt(came, null));
check("as it is read after that", JSON.stringify(standsAt(came, live(50_000, 0.00005, -2))) === '{"capUsd":50000,"priceUsd":0.00005,"movePct":-2}', standsAt(came, live(50_000, 0.00005, -2)));
const untraded = standsAt({ marketCapUsd: 0, change24hPct: 0 }, live(null, 0, 0));
check("one nobody has traded stands at nothing", untraded.capUsd === null && untraded.priceUsd === null && untraded.movePct === null, untraded);

// The figures under its name.
const counts = (...of: Parameters<typeof countsOf>) => countsOf(...of).map((c) => `${c.value} ${c.name}`).join(", ");
check("all four", counts({ capUsd: 41_200, movePct: -12.34 }, 1_240, 1) === "$41.2K MC, 12.34% 24h, 1.2K Members, 1 Holder", counts({ capUsd: 41_200, movePct: -12.34 }, 1_240, 1));
check("nothing that nobody knows", counts({ capUsd: null, movePct: null }, null, null) === "" && counts({ capUsd: null, movePct: null }, 1, 0) === "1 Member", counts({ capUsd: null, movePct: null }, 1, 0));

// Who made it, and where its links lead.
check("its creator", creatorWords({ handle: "ana", avatarUrl: null, isReal: true }) === "@ana" && creatorWords({ handle: "7xKX…gAsU", avatarUrl: null, isReal: false }) === "7xKX…gAsU" && creatorWords({ handle: "", avatarUrl: null, isReal: false }) === "Creator unknown");
check("a web address is a link", webLink(" https://example.com/a ") === "https://example.com/a");
check("nothing else is", [undefined, "", "example.com", "javascript:alert(1)", "data:text/html,x", "https://a b"].every((raw) => webLink(raw) === null));
check("a wallet, short", shortWallet(SOL) === "So1111…111112" && shortWallet("abc") === "abc", shortWallet(SOL));

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
