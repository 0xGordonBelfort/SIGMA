// npx tsx --tsconfig tsconfig.json src/components/streams/goLive.check.ts

import { formatSlot, goLiveBody, isTaggableMint, type GoLiveAnswers } from "./goLive";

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
/** The form as it opens. */
const plain: GoLiveAnswers = {
  title: "",
  description: "",
  backgroundUrl: undefined,
  recordOption: "LIVE_ONLY",
  shareToTimeline: false,
  superChatsEnabled: true,
  walletChoice: "MINE",
  charityWallet: "",
  privacy: "PUBLIC",
  tokenGateChain: "SOLANA_NFT",
  tokenGateMint: "",
  tokenGateMinAmount: "",
  coPilotEnabled: false,
  coPilotContext: "",
  scheduledFor: undefined,
  taggedToken: null,
  spaceType: "COMMUNITY",
  showTradingViewDefault: false,
};
const sent = (over: Partial<GoLiveAnswers>) => JSON.stringify(goLiveBody({ ...plain, ...over }));
const same = (what: string, over: Partial<GoLiveAnswers>, body: string) => check(what, sent(over) === body, `\n  ${sent(over)}\n  ${body}`);

// ── What the desktop's form sent on 2027-01-01, before the builder was taken out of it ──
same(
  "a title and nothing else",
  { title: "Market open" },
  `{"title":"Market open","description":"","mode":"VIDEO","recordingEnabled":false,"charityWalletAddress":null,"shareToTimeline":false,"requestAccessRequired":false,"superChatsEnabled":true,"superChatReceiverWallet":null,"subscriberGateEnabled":false,"tokenGateEnabled":false,"tokenGateChain":null,"tokenGateMint":null,"tokenGateMinAmount":null,"coPilotEnabled":false,"coPilotContext":null,"goLive":true}`
);
same(
  "everything filled in",
  {
    title: " $WSOL Live Space ",
    description: "  We go over the day.  ",
    backgroundUrl: "https://pictures.test/room.png",
    recordOption: "LIVE_AND_RECORD",
    walletChoice: "CHARITY",
    charityWallet: ` ${MINT} `,
    privacy: "TOKEN_GATE",
    tokenGateChain: "SOLANA_SPL",
    tokenGateMint: ` ${MINT} `,
    tokenGateMinAmount: "250.5",
    coPilotEnabled: true,
    coPilotContext: "  Keep it short.  ",
    taggedToken: { mint: MINT, ticker: "WSOL" },
    showTradingViewDefault: true,
  },
  `{"title":"$WSOL Live Space","description":"  We go over the day.  ","mode":"VIDEO","backgroundUrl":"https://pictures.test/room.png","recordingEnabled":true,"charityWalletAddress":"${MINT}","shareToTimeline":false,"requestAccessRequired":false,"superChatsEnabled":true,"superChatReceiverWallet":"${MINT}","subscriberGateEnabled":false,"tokenGateEnabled":true,"tokenGateChain":"SOLANA_SPL","tokenGateMint":"${MINT}","tokenGateMinAmount":250.5,"coPilotEnabled":true,"coPilotContext":"Keep it short.","goLive":true,"spaceType":"COMMUNITY","tagMint":"${MINT}","tagTicker":"WSOL","showTradingViewDefault":true}`
);
same(
  "planned, and on request",
  { title: "Friday call", privacy: "REQUEST_ACCESS", scheduledFor: "2027-01-02T14:00:00.000Z" },
  `{"title":"Friday call","description":"","mode":"VIDEO","recordingEnabled":false,"charityWalletAddress":null,"shareToTimeline":false,"requestAccessRequired":true,"superChatsEnabled":true,"superChatReceiverWallet":null,"subscriberGateEnabled":false,"tokenGateEnabled":false,"tokenGateChain":null,"tokenGateMint":null,"tokenGateMinAmount":null,"coPilotEnabled":false,"coPilotContext":null,"goLive":false,"scheduledFor":"2027-01-02T14:00:00.000Z"}`
);

// ── What is written but switched off again is not sent ──
const off = goLiveBody({ ...plain, title: "a", superChatsEnabled: false, walletChoice: "CHARITY", charityWallet: MINT, tokenGateMint: MINT, tokenGateMinAmount: "5", coPilotContext: "words" });
check("no charity without Super Chats", off.charityWalletAddress === null && off.superChatReceiverWallet === null, off);
check("no mint without the gate", off.tokenGateMint === null && off.tokenGateMinAmount === null && off.tokenGateChain === null, off);
check("no words without the co-pilot", off.coPilotContext === null, off);
check("an NFT gate has no least amount", goLiveBody({ ...plain, privacy: "TOKEN_GATE", tokenGateMint: MINT, tokenGateMinAmount: "5" }).tokenGateMinAmount === null);
check("subscribers only", goLiveBody({ ...plain, privacy: "SUBSCRIBERS" }).subscriberGateEnabled === true);
check("a coin that can't be tagged is left out", !("tagMint" in goLiveBody({ ...plain, taggedToken: { mint: "0x0000000000000000000000000000000000000001", ticker: "X" } })));

check("a Solana mint can be tagged", isTaggableMint(` ${MINT} `));
check("an address of another chain can't", !isTaggableMint("0x0000000000000000000000000000000000000001") && !isTaggableMint("") && !isTaggableMint(null));
check("a day keeps its day", formatSlot("2027-01-02", "09:00").includes("2"), formatSlot("2027-01-02", "09:00"));
check("no day, no words", formatSlot("", "09:00") === "");

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
