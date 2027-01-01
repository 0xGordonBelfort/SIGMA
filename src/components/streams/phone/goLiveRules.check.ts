// npx tsx --tsconfig tsconfig.json src/components/streams/phone/goLiveRules.check.ts

import { bodyOf, calledOf, madeBy, moreWords, opening, pinOf, refusal, slotWords, tagOf, wants, type Coin, type Setup } from "./goLiveRules";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};

const MINT = "So11111111111111111111111111111111111111112";
const ON_ROBINHOOD = "0x1111111111111111111111111111111111111111";
const NOW = new Date(2027, 0, 1, 12, 0).getTime();
const set = (over: Partial<Setup>): Setup => ({ ...opening(), slot: { date: "2027-01-02", time: "09:00" }, ...over });
const kept = (chain: string, address: string) => ({ ticker: "WIF", name: "dogwifhat", imageUrl: "https://pictures.test/wif.png", chain, address, launch: false, priceUsd: 2, change24h: 1, marketCapUsd: 3 });
const coinOn = (chain: string, address: string, over: Partial<Coin> = {}): Coin => ({ ticker: "WIF", name: "dogwifhat", imageUrl: "https://pictures.test/wif.png", maker: null, token: { chain, address }, page: { kept: kept(chain, address) }, ...over });
const sol = coinOn("solana", MINT);
const robinhood = coinOn("robinhood", ON_ROBINHOOD);
const perp: Coin = { ticker: "BTC", name: "Bitcoin", imageUrl: null, maker: null, token: null, page: { coin: "BTC" } };
const want = (over: Partial<Setup>, sending = false) => wants(set(over), sending, NOW);

// ── What the slide waits for ──
const says = (what: string, over: Partial<Setup>, words: string | null, at?: string | null, sending = false) => {
  const w = want(over, sending);
  check(what, (w?.words ?? null) === words && (at === undefined || w?.at === at), w);
};
says("nothing filled in", {}, "Add a title", "title");
says("a title of spaces", { title: "   " }, "Add a title", "title");
says("a title is enough", { title: "Market open" }, null);
says("the title comes before the graphic", {}, "Add a title", "title", true);
says("the graphic is on its way", { title: "a" }, "Your graphic is still on its way", null, true);
says("a time to come", { title: "a", later: true }, null);
says("a time gone by", { title: "a", later: true, slot: { date: "2027-01-01", time: "11:55" } }, "Pick a later time", "starts");
says("this very minute", { title: "a", later: true, slot: { date: "2027-01-01", time: "12:00" } }, "Pick a later time", "starts");
says("no time at all", { title: "a", later: true, slot: { date: "", time: "" } }, "Pick a later time", "starts");
says("a time gone by counts for nothing when it starts now", { title: "a", slot: { date: "2020-01-01", time: "09:00" } }, null);
says("holders of what", { title: "a", who: "TOKEN_GATE" }, "Add the NFT's address", "more");
says("an address of another network", { title: "a", who: "TOKEN_GATE", gateMint: ON_ROBINHOOD }, "Check the NFT's address", "more");
says("one NFT is enough", { title: "a", who: "TOKEN_GATE", gateMint: ` ${MINT} ` }, null);
says("how many tokens", { title: "a", who: "TOKEN_GATE", gate: "SOLANA_SPL", gateMint: MINT }, "Set how many they must hold", "more");
says("none is not a number of tokens", { title: "a", who: "TOKEN_GATE", gate: "SOLANA_SPL", gateMint: MINT, gateLeast: "0" }, "Set how many they must hold", "more");
says("so many tokens", { title: "a", who: "TOKEN_GATE", gate: "SOLANA_SPL", gateMint: MINT, gateLeast: "250.5" }, null);
says("what was written for holders counts for nothing once everybody comes in", { title: "a", gateMint: "x" }, null);
says("a charity with no address", { title: "a", paidTo: "CHARITY" }, "Add the charity's address", "more");
says("a charity with half an address", { title: "a", paidTo: "CHARITY", charity: "So111" }, "Check the charity's address", "more");
says("a charity", { title: "a", paidTo: "CHARITY", charity: MINT }, null);
says("no charity without Super Chats", { title: "a", superChats: false, paidTo: "CHARITY" }, null);

// ── What its rows say ──
check("when it starts", slotWords(set({})) === "Sat, Jan 2, 9:00 AM", slotWords(set({})));
check("what is on", moreWords(set({})) === "Everybody · Super Chats" && moreWords(set({ who: "TOKEN_GATE", superChats: false, pilot: true })) === "Token holders · MAXX AI");

// ── The coin: with the create call, or right after it ──
check("a mint on Solana goes with the call", tagOf(sol)?.mint === MINT && tagOf(sol)?.ticker === "WIF" && pinOf(sol) === null);
check("a coin on Robinhood goes after it", tagOf(robinhood) === null && pinOf(robinhood)?.tradeToken.address === ON_ROBINHOOD && pinOf(robinhood)?.tradeToken.chain === "robinhood", pinOf(robinhood));
check("a perp goes after it, by its coin", tagOf(perp) === null && pinOf(perp)?.tradeToken.coin === "BTC", pinOf(perp));
check("a coin has its sign, a perp is called what it is", calledOf(sol) === "$WIF" && calledOf({ ...perp, ticker: "BTC-PERP" }) === "BTC-PERP");
check("no coin, nothing to say", tagOf(null) === null && pinOf(null) === null);
check("a ticker as long as the call takes", tagOf({ ...sol, ticker: "A".repeat(30) })?.ticker.length === 20);
const mine = coinOn("solana", MINT, { maker: "AbC" });
check("made by one of the host's wallets", madeBy(mine, [null, "x", "aBc"]) && !madeBy(mine, [null, undefined, "x"]) && !madeBy(sol, [null, undefined]) && !madeBy(null, ["abc"]));

// ── The request: what the desktop's form sent for the same answers on 2027-01-01 ──
const same = (what: string, s: Setup, body: string) => check(what, JSON.stringify(bodyOf(s, false)) === body, `\n  ${JSON.stringify(bodyOf(s, false))}\n  ${body}`);
same(
  "a title and nothing else",
  set({ title: "Market open" }),
  `{"title":"Market open","description":"","mode":"VIDEO","recordingEnabled":false,"charityWalletAddress":null,"shareToTimeline":false,"requestAccessRequired":false,"superChatsEnabled":true,"superChatReceiverWallet":null,"subscriberGateEnabled":false,"tokenGateEnabled":false,"tokenGateChain":null,"tokenGateMint":null,"tokenGateMinAmount":null,"coPilotEnabled":false,"coPilotContext":null,"goLive":true}`
);
same(
  "everything filled in",
  set({
    title: "$WIF Live Space",
    about: "  We go over the day.  ",
    picture: "https://pictures.test/room.png",
    coin: sol,
    record: true,
    who: "TOKEN_GATE",
    gate: "SOLANA_SPL",
    gateMint: MINT,
    gateLeast: "250.5",
    paidTo: "CHARITY",
    charity: MINT,
    pilot: true,
    knows: "Keep it short.",
    openOnChart: true,
  }),
  `{"title":"$WIF Live Space","description":"  We go over the day.  ","mode":"VIDEO","backgroundUrl":"https://pictures.test/room.png","recordingEnabled":true,"charityWalletAddress":"${MINT}","shareToTimeline":false,"requestAccessRequired":false,"superChatsEnabled":true,"superChatReceiverWallet":"${MINT}","subscriberGateEnabled":false,"tokenGateEnabled":true,"tokenGateChain":"SOLANA_SPL","tokenGateMint":"${MINT}","tokenGateMinAmount":250.5,"coPilotEnabled":true,"coPilotContext":"Keep it short.","goLive":true,"spaceType":"COMMUNITY","tagMint":"${MINT}","tagTicker":"WIF","showTradingViewDefault":true}`
);
const planned = set({ title: "Friday call", who: "REQUEST_ACCESS", later: true });
same(
  "planned, and kept off the timeline",
  { ...planned, share: false },
  `{"title":"Friday call","description":"","mode":"VIDEO","recordingEnabled":false,"charityWalletAddress":null,"shareToTimeline":false,"requestAccessRequired":true,"superChatsEnabled":true,"superChatReceiverWallet":null,"subscriberGateEnabled":false,"tokenGateEnabled":false,"tokenGateChain":null,"tokenGateMint":null,"tokenGateMinAmount":null,"coPilotEnabled":false,"coPilotContext":null,"goLive":false,"scheduledFor":"${new Date(2027, 0, 2, 9, 0).toISOString()}"}`
);
check("planned, and posted with the same call", bodyOf(planned, false).shareToTimeline === true && bodyOf(planned, false).goLive === false);
check("a room that goes live is the server's to post", bodyOf(set({ title: "a", share: true }), false).shareToTimeline === false);
check("the host's own coin", (bodyOf(set({ title: "a", coin: sol }), true) as { spaceType?: string }).spaceType === "CREATOR");
check("a coin the call can't take is not in it", !("tagMint" in bodyOf(set({ title: "a", coin: robinhood }), false)));

// ── What a phone never says ──
const NEVER = /devnet|testnet|deferred|not live|deployed|coming soon|available yet|sample|demo|preview|practice|paper|may have|might have|unclear|converting|bridge|route|signing|gas|server|HTTP|_/i;
const all = [null, "UNAUTHORIZED", "INVALID_BODY", "CREATOR_SUBS_NOT_ENABLED", "RATE_LIMITED", "SOMETHING_ELSE"].flatMap((code) => [refusal(code, false), refusal(code, true)]);
check("plain words for every refusal", all.every((w) => w.length > 0 && w.length <= 56 && !NEVER.test(w)), all.filter((w) => w.length > 56 || NEVER.test(w)));

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
