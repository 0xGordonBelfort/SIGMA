// Pyth price-feed IDs, per quote asset. THE OTHER HALF OF THE PYTH INTEGRATION.
//
// ── WHY THIS FILE EXISTS AND IS EMPTY ──
// scripts/pull-pyth-calibrations.ts can fetch a price the moment an API key
// exists. It cannot know WHICH FEED to fetch for APPLX, and no key answers
// that. resolvers.ts records what happens when you guess by ticker instead:
//
//   "A price source must be addressed by something that IDENTIFIES the asset —
//    a feed id, a contract address — never by ticker symbol. Tickers are not
//    unique: the token sync carries two rows symbolled 'SOL', priced
//    $0.0000002886 and $101.73, and neither is Solana."
//
// So the puller refuses any asset that is not in this map. An absent entry
// means "no verified feed", which is an honest exclusion; a guessed entry
// would be a fabricated price wearing a feed id's clothes.
//
// ── HOW TO POPULATE ──
// Feed ids come from https://pyth.network/developers/price-feed-ids (or the
// Hermes /v2/price_feeds endpoint). Match on the ASSET, not the symbol, and
// record where each id came from. A 64-hex id with no 0x prefix is the
// canonical form; the puller normalises either.
//
// ── HOW THIS MAP WAS BUILT (2026-09-23) ──
// Hermes /v2/price_feeds is PUBLIC — 1,874 feeds, no key needed to read the
// catalogue. Each of the 152 unregistered catalogue pairs was matched against
// it by ASSET IDENTITY: our `name` field ("Apple", "Dogecoin") against Pyth's
// `description` ("APPLE INC / US DOLLAR"), with the asset class required to
// agree. Never by our ticker, which is the rule resolvers.ts paid for.
//
// A match was accepted only at similarity >= 0.85 AND a margin of >= 0.15 over
// the runner-up. The margin is what does the real work — these were REFUSED:
//
//   BRKX   "Berkshire Hathaway B"  -> "BERKSHIRE HATHAWAY INC CLASS A"
//          Scored 1.00. Wrong share class: A and B differ by ~1,500x.
//   GLDX   "Gold (SPDR Gold Shares)" -> "GOLD / US DOLLAR"
//          The GLD ETF is not spot gold; roughly a 13x difference per unit.
//   hSOL   "Helius Staked SOL"     -> "BLAZESTAKE STAKED SOL"
//          A different liquid-staking token entirely.
//   SPYX   "SPDR S&P 500"          -> "VANGUARD S&P 500 ETF"
//          Same index, different issuer and different unit price.
//   XRP    "Ripple (wrapped)"      -> "COINBASE WRAPPED RIPPLE"
//   GOOGLX "Alphabet"              -> "ALPHABET INC CLASS A"
//          Our name does not say which class; same shape as BRKX, so refused
//          on the same principle rather than because the gap is large.
//
// Every one of those is a plausible-looking row that would have priced a
// market wrong forever. They stay unmapped and their pairs stay unpriced.
//
// ⚠️ ONE ASSUMPTION IS BAKED IN AND IS WORTH KNOWING. The xStock and Backpack
// rows (APPLX, TSLAX, INTC…) are TOKENIZED WRAPPERS, not the shares. Mapping
// APPLX to APPLE INC asserts the wrapper tracks its underlying at parity. For
// a 1:1 backed instrument that is reasonable, and it matters less than it
// looks: initVirtualQuoteRaw is a POLICY SCALE, not a trading price. It is
// still an assertion, so it is written down rather than assumed.
//
// INTCX and INTC map to the SAME feed on purpose — two different tokens
// wrapping the same company. Identical decimals plus an identical basis means
// an identical calibration, which verify-quote-registry accepts as JUSTIFIED
// sharing rather than a copy-paste.
//
// Coverage: 66 of 152 mapped. The other 86 have no verified feed and are
// skipped by the puller with a reason.
//
// Expect partial coverage and DO NOT paper over it. Pyth carries the major
// equities and metals; most of the 51 memecoins in PUMP_PAIRS have no feed at
// all, and those rows stay unpriced rather than being filled from a thinner
// source that happens to return a number.

export type PythFeedEntry = {
  /** 64-hex Pyth price-feed id. */
  readonly feedId: string;
  /** Where this id was read from, and when — the same provenance rule the
   *  quote registry's `verification` field carries. */
  readonly source: string;
  readonly checkedOn: string;
};

/** quote-asset key (as in PUMP_PAIRS) -> Pyth feed. Empty until populated. */
export const PYTH_FEEDS: Readonly<Record<string, PythFeedEntry>> = {
  "solana:aave": {
    feedId: "2b9ab1e972a281585084148ba1389800799bd4be63b957507db1349314e47445",
    source: "Hermes /v2/price_feeds — Crypto.AAVE/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:act": {
    feedId: "4d716b908b470fabc1f9eeaf62ad32424b2388bf981401385df19ead98499c7c",
    source: "Hermes /v2/price_feeds — Crypto.ACT/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:amc": {
    feedId: "5b1703d7eb9dc8662a61556a2ca2f9861747c3fc803e01ba5a8ce35cb50a13a1",
    source: "Hermes /v2/price_feeds — Equity.US.AMC/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:ansem": {
    feedId: "482055bcbcfceaa804138fa25b3718726f0ee44e63f4985d70351bc307ad489d",
    source: "Hermes /v2/price_feeds — Crypto.ANSEM/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:applx": {
    feedId: "49f6b65cb1de6b10eaf75e7c03ca029c306d0357e91b5311b175084a5ad55688",
    source: "Hermes /v2/price_feeds — Equity.US.AAPL/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:arb": {
    feedId: "3fa4252848f9f0a1480be62745a4629d9eb1322aebab8a791e344b3b9c1adcf5",
    source: "Hermes /v2/price_feeds — Crypto.ARB/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:avgox": {
    feedId: "d0c9aef79b28308b256db7742a0a9b08aaa5009db67a52ea7fa30ed6853f243b",
    source: "Hermes /v2/price_feeds — Equity.US.AVGO/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:ba": {
    feedId: "8419416ba640c8bbbcf2d464561ed7dd860db1e38e51cec9baf1e34c4be839ae",
    source: "Hermes /v2/price_feeds — Equity.US.BA/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:bonk": {
    feedId: "72b021217ca3fe68922a19aaf990109cb9d84e9ad004b4d2025ad6f529314419",
    source: "Hermes /v2/price_feeds — Crypto.BONK/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:bot": {
    feedId: "0aa20f6c96a0f30e7c78e4c4f45a0db36ee9126b1ae34851a2c37720e075a500",
    source: "Hermes /v2/price_feeds — Equity.US.BOT/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:bp": {
    feedId: "fa2f65f519577a81b02c323db6a744d216debd19d1a78b91cd1461d872243041",
    source: "Hermes /v2/price_feeds — Crypto.BP/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:bull": {
    feedId: "9a709d2252404752a2da6669f077b183ff3fe498e00fd2566f0cbc25f6020bc5",
    source: "Hermes /v2/price_feeds — Equity.US.BULL/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:chz": {
    feedId: "e799f456b358a2534aa1b45141d454ac04b444ed23b1440b778549bb758f2b5c",
    source: "Hermes /v2/price_feeds — Crypto.CHZ/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:dell": {
    feedId: "a2950270a22ce39a22cb3488ba91e60474cd93c6d01da2ecc5a97c1dd40f4995",
    source: "Hermes /v2/price_feeds — Equity.US.DELL/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:dkng": {
    feedId: "c0713033a43355d99ca9bb3d77aaba2341efaded3a9518f201331a3f0c1c374c",
    source: "Hermes /v2/price_feeds — Equity.US.DKNG/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:doge": {
    feedId: "dcef50dd0a4cd2dcc17e45df1676dcb336a11a61c69df7a0299b0150c672d25c",
    source: "Hermes /v2/price_feeds — Crypto.DOGE/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:dram": {
    feedId: "71a19a2d91626d9d184ba85c4a9d21289640013a7dacc113d007847ea1a09ec8",
    source: "Hermes /v2/price_feeds — Equity.US.DRAM/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:ena": {
    feedId: "b7910ba7322db020416fcac28b48c01212fd9cc8fbcbaf7d30477ed8605f6bd4",
    source: "Hermes /v2/price_feeds — Crypto.ENA/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:fartcoin": {
    feedId: "58cd29ef0e714c5affc44f269b2c1899a52da4169d7acc147b9da692e6953608",
    source: "Hermes /v2/price_feeds — Crypto.FARTCOIN/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:gmex": {
    feedId: "6f9cd89ef1b7fd39f667101a91ad578b6c6ace4579d5f7f285a4b06aa4504be6",
    source: "Hermes /v2/price_feeds — Equity.US.GME/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:goat": {
    feedId: "f7731dc812590214d3eb4343bfb13d1b4cfa9b1d4e020644b5d5d8e07d60c66c",
    source: "Hermes /v2/price_feeds — Crypto.GOAT/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:gpro": {
    feedId: "b1c775cfcb8140daacc57f79a63fb1b30b69a1dac14d29d03b713bb88711a928",
    source: "Hermes /v2/price_feeds — Equity.US.GPRO/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:grnd": {
    feedId: "ca320d73da49ed89083480db02fbe5cd352d8bd98c9c7310336c82c32f9dbbd6",
    source: "Hermes /v2/price_feeds — Equity.US.GRND/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:hims": {
    feedId: "2132cbc333161e94b91da745ed73b1450410fdc870f2235bf628c28da358b652",
    source: "Hermes /v2/price_feeds — Equity.US.HIMS/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:hood": {
    feedId: "306736a4035846ba15a3496eed57225b64cc19230a50d14f3ed20fd7219b7849",
    source: "Hermes /v2/price_feeds — Equity.US.HOOD/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:hype": {
    feedId: "4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b",
    source: "Hermes /v2/price_feeds — Crypto.HYPE/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:intc": {
    feedId: "c1751e085ee292b8b3b9dd122a135614485a201c35dfc653553f0e28c1baf3ff",
    source: "Hermes /v2/price_feeds — Equity.US.INTC/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:intcx": {
    feedId: "c1751e085ee292b8b3b9dd122a135614485a201c35dfc653553f0e28c1baf3ff",
    source: "Hermes /v2/price_feeds — Equity.US.INTC/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:jnj": {
    feedId: "12848738d5db3aef52f51d78d98fc8b8b8450ffb19fb3aeeb67d38f8c147ff63",
    source: "Hermes /v2/price_feeds — Equity.US.JNJ/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:kox": {
    feedId: "9aa471dccea36b90703325225ac76189baf7e0cc286b8843de1de4f31f9caa7d",
    source: "Hermes /v2/price_feeds — Equity.US.KO/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:lit": {
    feedId: "c0c83f00c39165892d55dcd17ade2191e289697e2ac132d9ab721e20834e2a9e",
    source: "Hermes /v2/price_feeds — Crypto.LIT/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:lmt": {
    feedId: "880d96a272d5ccbb3cd6f6aacb881a996cb4976b3f252b58c595cd2a418b6ea9",
    source: "Hermes /v2/price_feeds — Equity.US.LMT/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:mcdx": {
    feedId: "d3178156b7c0f6ce10d6da7d347952a672467b51708baaf1a57ffe1fb005824a",
    source: "Hermes /v2/price_feeds — Equity.US.MCD/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:met": {
    feedId: "0292e0f405bcd4a496d34e48307f6787349ad2bcd8505c3d3a9f77d81a67a682",
    source: "Hermes /v2/price_feeds — Crypto.MET/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:mgm": {
    feedId: "3600d9719b640ae821b323d2aecb55534136f5b4a8711245ac9a8e088ae3ae56",
    source: "Hermes /v2/price_feeds — Equity.US.MGM/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:mon": {
    feedId: "31491744e2dbf6df7fcf4ac0820d18a609b49076d45066d3568424e62f686cd1",
    source: "Hermes /v2/price_feeds — Crypto.MON/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:morpho": {
    feedId: "5b2a4c542d4a74dd11784079ef337c0403685e3114ba0d9909b5c7a7e06fdc42",
    source: "Hermes /v2/price_feeds — Crypto.MORPHO/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:mrna": {
    feedId: "4083b0b1471123cf4d3e8edee7890940cafad866f06cadae638c23e555a1f4fc",
    source: "Hermes /v2/price_feeds — Equity.US.MRNA/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:msftx": {
    feedId: "d0ca23c1cc005e004ccf1db5bf76aeb6a49218f43dac3d4b275e92de12ded4d1",
    source: "Hermes /v2/price_feeds — Equity.US.MSFT/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:near": {
    feedId: "c415de8d2eba7db216527dff4b60e8f3a5311c740dadb233e13e12547e226750",
    source: "Hermes /v2/price_feeds — Crypto.NEAR/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:nke": {
    feedId: "67649450b4ca4bfff97cbaf96d2fd9e40f6db148cb65999140154415e4378e14",
    source: "Hermes /v2/price_feeds — Equity.US.NKE/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:nvdax": {
    feedId: "b1073854ed24cbc755dc527418f52b7d271f6cc967bbf8d8129112b18860a593",
    source: "Hermes /v2/price_feeds — Equity.US.NVDA/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:pfe": {
    feedId: "0704ad7547b3dfee329266ee53276349d48e4587cb08264a2818288f356efd1d",
    source: "Hermes /v2/price_feeds — Equity.US.PFE/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:pippin": {
    feedId: "6d02664c5b389f6f4a68fd0c8eb6fc0f3bd4182498631a94db00182a424158fe",
    source: "Hermes /v2/price_feeds — Crypto.PIPPIN/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:pnut": {
    feedId: "116da895807f81f6b5c5f01b109376e7f6834dc8b51365ab7cdfa66634340e54",
    source: "Hermes /v2/price_feeds — Crypto.PNUT/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:pons": {
    feedId: "497c0f949e79f41add837ff64096680f48fe031977686531c3d5c1f603399492",
    source: "Hermes /v2/price_feeds — Crypto.PONS/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:qubt": {
    feedId: "35df6acc91ade17065f757233443edee7b5046a4cd65748641f48d1c78e031b3",
    source: "Hermes /v2/price_feeds — Equity.US.QUBT/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:ray": {
    feedId: "91568baa8beb53db23eb3fb7f22c6e8bd303d103919e19733f2bb642d3e7987a",
    source: "Hermes /v2/price_feeds — Crypto.RAY/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:rblx": {
    feedId: "d62134a195739141d0649991f11fe0f9cd9eb83fd890bc3ba41dfdd18c1a49f4",
    source: "Hermes /v2/price_feeds — Equity.US.RBLX/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:rddt": {
    feedId: "c0ece6b9254797f4384bda1ba3f2c33259f552c7849a86b3029e811be5ea9227",
    source: "Hermes /v2/price_feeds — Equity.US.RDDT/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:rivn": {
    feedId: "1e59e3164331ce560683eae0c69efe9650ff1bc834225772ddb330aa808f72f0",
    source: "Hermes /v2/price_feeds — Equity.US.RIVN/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:shop": {
    feedId: "c9034e8c405ba92888887bc76962b619d0f8e8bf3e12aba972af0cf64e814d5d",
    source: "Hermes /v2/price_feeds — Equity.US.SHOP/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:skhy": {
    feedId: "e5725db9661fa7df89131c9d7fd85c30122523a1e864d03986911342a43cd47c",
    source: "Hermes /v2/price_feeds — Equity.US.SKHY/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:skr": {
    feedId: "38846ec4d0dbe808091817f5c0d6ab8058e25422348ddf97db52b6c378a93bf9",
    source: "Hermes /v2/price_feeds — Crypto.SKR/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:snap": {
    feedId: "a23dd397c4f7a2187d00c1973e58ff6e8a681658b1105d1bd42a8fccbbd068f7",
    source: "Hermes /v2/price_feeds — Equity.US.SNAP/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:sndk": {
    feedId: "c86a1f20cd7d5d07932baea30bcd8e479b775c4f51f82526bf1de6dc79fa3f76",
    source: "Hermes /v2/price_feeds — Equity.US.SNDK/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:spx": {
    feedId: "8414cfadf82f6bed644d2e399c11df21ec0131aa574c56030b132113dbbf3a0a",
    source: "Hermes /v2/price_feeds — Crypto.SPX6900/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:stonk": {
    feedId: "f68272be1240150c36b54dce26a9b75f62f507a94f49f43533a5050c77e07049",
    source: "Hermes /v2/price_feeds — Crypto.STONK/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:tao": {
    feedId: "410f41de235f2db824e562ea7ab2d3d3d4ff048316c61d629c0b93f58584e1af",
    source: "Hermes /v2/price_feeds — Crypto.TAO/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:trump": {
    feedId: "879551021853eec7a7dc827578e8e69da7e4fa8148339aa0d3d5296405be4b1a",
    source: "Hermes /v2/price_feeds — Crypto.TRUMP/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:tslax": {
    feedId: "16dad506d7db8da01c87581c87ca897a012a153557d4d578c3b9c9e1bc0632f1",
    source: "Hermes /v2/price_feeds — Equity.US.TSLA/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:uni": {
    feedId: "78d185a741d07edb3412b09008b7c5cfb9bbbd7d568bf00ba737b456ba171501",
    source: "Hermes /v2/price_feeds — Crypto.UNI/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:wen": {
    feedId: "c6101ee4f14af5581a3995438bf0e80a574dd28fd497685988b526ae9ba34749",
    source: "Hermes /v2/price_feeds — Equity.US.WEN/USD (Equity)",
    checkedOn: "2026-09-23",
  },
  "solana:xmr": {
    feedId: "46b8cc9347f04391764a0361e0b17c3ba394b001e7c304f7650f6376e37c321d",
    source: "Hermes /v2/price_feeds — Crypto.XMR/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:zec": {
    feedId: "be9b59d178f0d6a97ab4c343bff2aa69caa1eaae3e9048a65788c529b125bb24",
    source: "Hermes /v2/price_feeds — Crypto.ZEC/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
  "solana:zerebro": {
    feedId: "3dd13bf483f196da0429b354db1fa4802ff6a5c19c559a6abdd9a92707f426dc",
    source: "Hermes /v2/price_feeds — Crypto.ZEREBRO/USD (Crypto)",
    checkedOn: "2026-09-23",
  },
};

/** Normalise `0x…` / bare hex to the bare lowercase form Hermes expects. */
export function normaliseFeedId(id: string): string {
  return (id.startsWith("0x") ? id.slice(2) : id).toLowerCase();
}
