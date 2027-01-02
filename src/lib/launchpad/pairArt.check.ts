// npx tsx --tsconfig tsconfig.json src/lib/launchpad/pairArt.check.ts
//
// Every coin and stock a token can be paired with has a picture, and every exception the
// list of pictures makes is a row of the pair list. Fetches nothing.

import { artShapeQuery } from "@/lib/marketTokens/artShape";
import { GECKO_ART, pairArtUrl, VENUE_ART } from "./pairArt";
import { pairRowsFor } from "./pairTabs";

let bad = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ` (${JSON.stringify(got)})`}`);
};

const rows = [...pairRowsFor("solana"), ...pairRowsFor("robinhood")];
const listed = rows.filter((row) => row.address !== null);
const bare = listed.filter((row) => pairArtUrl(row) === null).map((row) => row.symbol);
check(`each of the ${listed.length} has a picture`, listed.length > 150 && bare.length === 0, bare);
check("the chain's own coin has the app's own mark", rows.filter((row) => row.address === null).every((row) => pairArtUrl(row) === null));

const symbols = new Map<string, number>();
for (const row of listed) symbols.set(row.symbol, (symbols.get(row.symbol) ?? 0) + 1);
const strays = [...VENUE_ART, ...Object.keys(GECKO_ART)].filter((symbol) => symbols.get(symbol) !== 1);
check("each exception is one row of the list", strays.length === 0, strays);
check("and has one picture", [...VENUE_ART].every((symbol) => !(symbol in GECKO_ART)));

const read = listed.filter((row) => row.class !== "equity" && !VENUE_ART.has(row.symbol));
const unread = read.filter((row) => artShapeQuery(pairArtUrl(row)!) === null).map((row) => row.symbol);
check("a picture from outside can be made to fill its tile", read.length > 60 && unread.length === 0, unread);

console.log(bad ? `${bad} FAILED` : "all ok");
process.exit(bad ? 1 : 0);
