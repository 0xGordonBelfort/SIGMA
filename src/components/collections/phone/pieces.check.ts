// Checks of a collection's pieces and of the tools' words (pieces.ts, words.ts).
// Run: npx tsx --tsconfig tsconfig.json src/components/collections/phone/pieces.check.ts

import { readFileSync } from "node:fs";
import { joined, partText, pieceIn } from "./pieces";
import { plain } from "./words";

let ok = 0;
let failed = 0;
function check(name: string, good: boolean, said: unknown = "") {
  if (good) ok += 1;
  else failed += 1;
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `: ${JSON.stringify(said)}`}`);
}

// What the server sends.
check("a minted piece has its id and its number", JSON.stringify(pieceIn({ id: "a", itemIndex: 4, imageUrl: "u" })) === '{"id":"a","n":5,"imageUrl":"u"}');
check("one with no number has none", pieceIn({ id: "a", itemIndex: null, imageUrl: null }).n === null);
check("the first of the generated is number 1", pieceIn({ index: 0, imageUrl: null }).n === 1);
check("two of the generated are not the same piece", pieceIn({ index: 0, imageUrl: null }).id !== pieceIn({ index: 1, imageUrl: null }).id);

// Pages.
const page = (from: number, many: number) => Array.from({ length: many }, (_, i) => pieceIn({ id: `p${from - i}`, itemIndex: from - i, imageUrl: null }));
const first = joined([], page(50, 24), 51);
check("the first page", first.rows.length === 24 && first.total === 51, first.total);
const second = joined(first.rows, page(26, 24), 51);
check("the next goes under it", second.rows.length === 48 && second.rows[24].id === "p26", second.rows[24]);
const moved = joined(first.rows, page(28, 24), 53);
check("what has moved along comes once", moved.rows.length === 46 && new Set(moved.rows.map((one) => one.id)).size === 46, moved.rows.length);
const last = joined(second.rows, page(2, 3), 51);
check("the last page ends it", last.rows.length === 51 && last.total === 51, last);
check("a page with nothing new ends it whatever the count says", joined(second.rows, page(50, 3), 99).total === 48);
check("more than it was told of", joined(second.rows, page(2, 3), 40).total === 51);

// What part of them somebody has.
check("all of them", partText(100) === "100%");
check("a third", partText(33.3333) === "33.3%");
check("next to nothing is not nothing", partText(0.004) === "<0.1%");
check("nothing", partText(0) === "0%");

// Words.
const BAD = /devnet|testnet|deferred|not live|coming soon|available (here |on this network )?yet|on chain|\bchain\b|deploy|transaction|\bgas\b|bridge|converting/i;
const read = (path: string) => readFileSync(path, "utf8");
/** The sentences these files can show: what they throw and what they fall back to. */
function sentences(path: string): string[] {
  return [...read(path).matchAll(/"([A-Z][^"\n]{12,}[.!?])"/g)].map(([, words]) => words);
}
const all = [
  ...sentences("src/lib/solana/nftCoreClient.ts"),
  ...sentences("src/lib/evm/nft/useEvmNftCollection.ts"),
  ...sentences("src/components/collections/CollectionChainPanel.tsx"),
  ...sentences("src/components/collections/EvmCollectionChainPanel.tsx"),
  ...sentences("src/components/collections/CollectionTraitsPanel.tsx"),
  ...sentences("src/components/collections/CollectionRenderPanel.tsx"),
];
const left = all.map((words) => plain(words) ?? "").filter((words) => BAD.test(words));
check(`none of the tools' ${all.length} sentences says what a phone does not`, all.length > 25 && left.length === 0, left);
check("a promise about money is kept", all.filter((words) => /charged (twice|again)/.test(words)).every((words) => /won't be charged twice/.test(plain(words) ?? "")), all.filter((words) => /charged (twice|again)/.test(words)).map(plain));
check("a plain sentence is left alone", plain("Couldn't save the layers.") === "Couldn't save the layers.");

console.log(`\n${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
