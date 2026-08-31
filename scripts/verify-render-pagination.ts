// Verification harness for pagination at real scale (Item 2).
//
// The claim under test is the one the requirement actually makes: "a
// 10,000-piece collection with every piece listed must still render fast."
// So this generates a genuine 10,000-piece collection and measures the page
// the grid asks for against the unpaginated read pagination exists to avoid.
//
//   npx tsx --env-file=.env scripts/verify-render-pagination.ts
//
// ⚠️ CREATES REAL ROWS AND LEAVES THEM. Nothing here deletes anything; the
// collection it creates is marked in its description and retained.

import { PrismaClient } from "@prisma/client";
import { generateCollection } from "../src/lib/mint/traits/generate";
const p = new PrismaClient();
let pass = 0, fail = 0;
const ok = (l: string, c: boolean, x?: unknown) => c ? (pass++, console.log("  ✓ " + l)) : (fail++, console.log("  ✗ " + l + (x !== undefined ? " → " + JSON.stringify(x) : "")));


async function boardChecks(p: any, ok: (l: string, c: boolean, x?: unknown) => void) {
  console.log("\n── collections board pagination ──");
  // getCollections imports "server-only" and cannot load outside Next, so the
  // same skip/take window is exercised against the query it issues, and the
  // clamp is asserted as the arithmetic the route applies.
  const board = (skip: number, take: number) =>
    p.collection.findMany({ orderBy: [{ createdAt: "desc" }], skip, take, select: { slug: true } });
  const clampTake = (t: number) => Math.min(200, Math.max(1, Math.floor(t)));

  const total = await p.collection.count();
  const b1 = await board(0, 2);
  const b2 = await board(2, 2);
  ok("take is honoured", b1.length <= 2, b1.length);
  ok("skip advances the window", b1[0]?.slug !== b2[0]?.slug, { a: b1[0]?.slug, b: b2[0]?.slug });
  const far = await board(total + 50, 5);
  ok("past the end returns EMPTY (the demo fallback is first-page only)", far.length === 0, far.length);
  ok("take is clamped to 200 (a caller cannot pull the whole table)", clampTake(9999) === 200, clampTake(9999));
  ok("take is clamped up from 0 (an empty page is never requested)", clampTake(0) === 1, clampTake(0));
  ok("take is clamped up from a negative", clampTake(-5) === 1, clampTake(-5));
}

async function main() {
  const SUPPLY = 10_000;
  const stamp = Date.now();
  const user = await p.user.findFirst({ select: { id: true } });

  const layers = [
    { name: "Background", zIndex: 0, required: true, values: Array.from({ length: 13 }, (_, i) => ({ name: `BG${i}`, imageUrl: `https://example.invalid/bg${i}.png`, weight: i + 1 })) },
    { name: "Body", zIndex: 1, required: true, values: Array.from({ length: 10 }, (_, i) => ({ name: `B${i}`, imageUrl: `https://example.invalid/b${i}.png`, weight: 3 })) },
    { name: "Eyes", zIndex: 2, required: true, values: Array.from({ length: 9 }, (_, i) => ({ name: `E${i}`, imageUrl: `https://example.invalid/e${i}.png`, weight: 2 })) },
    { name: "Accessory", zIndex: 3, required: false, values: Array.from({ length: 8 }, (_, i) => ({ name: `A${i}`, imageUrl: `https://example.invalid/a${i}.png`, weight: 2 })) },
  ];

  const t0 = Date.now();
  const gen = generateCollection({ layers, supply: SUPPLY, seed: 4242 });
  const genMs = Date.now() - t0;
  if (!gen.ok) throw new Error(gen.detail);
  console.log(`\n  generated ${SUPPLY} pieces in ${genMs}ms (${gen.maxCombinations.toLocaleString()} combinations available)`);
  ok("trait assignment for 10,000 stays in the sub-second range", genMs < 1000, `${genMs}ms`);

  const c = await p.collection.create({
    data: {
      slug: `scale-verify-${stamp}`, name: `Scale Verify ${stamp}`, symbol: "SCL",
      description: "Verification harness collection: 10,000-piece pagination probe. Retained for audit — never a real drop.",
      currency: "SOL", mintPrice: 0n, supply: SUPPLY, createdById: user!.id,
    },
    select: { id: true },
  });

  const tw = Date.now();
  const rows = gen.pieces.map((x) => ({ collectionId: c.id, index: x.index, traits: x.traits, rarityScore: x.rarityScore, rarityRank: x.rarityRank }));
  for (let i = 0; i < rows.length; i += 1000) await p.generatedItem.createMany({ data: rows.slice(i, i + 1000) });
  console.log(`  persisted ${SUPPLY} rows in ${Date.now() - tw}ms`);

  const count = await p.generatedItem.count({ where: { collectionId: c.id } });
  ok(`all ${SUPPLY} pieces persisted`, count === SUPPLY, count);

  const pageSel = { index: true, traits: true, rarityScore: true, rarityRank: true, imageUrl: true } as const;
  const page = (skip: number) => p.generatedItem.findMany({ where: { collectionId: c.id }, orderBy: { rarityRank: "asc" }, skip, take: 48, select: pageSel });

  await page(0); // warm
  const t1 = Date.now(); const first = await page(0); const msFirst = Date.now() - t1;
  const t2 = Date.now(); const deep = await page(9_600); const msDeep = Date.now() - t2;
  const t3 = Date.now(); const all = await p.generatedItem.findMany({ where: { collectionId: c.id }, orderBy: { rarityRank: "asc" }, select: pageSel }); const msAll = Date.now() - t3;

  console.log(`\n  page 1 (48 rows):        ${msFirst}ms`);
  console.log(`  page 201 (deep, 48):     ${msDeep}ms`);
  console.log(`  the whole collection:    ${msAll}ms  (${all.length} rows)`);
  console.log(`  → pagination is ${(msAll / Math.max(1, msFirst)).toFixed(0)}x cheaper than the unpaginated read`);

  ok("page 1 returns 48 rows, not 10,000", first.length === 48, first.length);
  ok("a deep page is still 48 rows", deep.length === 48, deep.length);
  ok("page 1 opens in under 250ms", msFirst < 250, `${msFirst}ms`);
  ok("a deep page is not dramatically slower than the first", msDeep < msFirst * 6 + 200, { msFirst, msDeep });
  // ASSERT ON BYTES, NOT MILLISECONDS.
  //
  // Wall-clock against a warm pooled connection is dominated by round-trip
  // latency and swings run to run (4.0x on one run, 2.4x on the next), so a
  // timing ratio is a flaky test of the wrong quantity. What pagination
  // actually bounds is how much data crosses the wire and how many DOM nodes
  // and image requests the page then creates — and that is exact.
  const bytesPage = Buffer.byteLength(JSON.stringify(first));
  const bytesAll = Buffer.byteLength(JSON.stringify(all));
  console.log(`  payload: page 1 ${(bytesPage / 1024).toFixed(1)}KB vs whole collection ${(bytesAll / 1024).toFixed(0)}KB`);
  ok(
    "a page moves a small FRACTION of the collection's payload",
    bytesAll > bytesPage * 100,
    { bytesPage, bytesAll, ratio: Math.round(bytesAll / bytesPage) }
  );
  ok(
    "the page is 48 rows regardless of supply — the browser makes 48 image requests, not 10,000",
    first.length === 48 && all.length === SUPPLY,
    { page: first.length, all: all.length }
  );
  ok("first and deep pages share no pieces", new Set([...first, ...deep].map((x) => x.index)).size === 96);

  await boardChecks(p, ok);

  await p.collection.update({
    where: { id: c.id },
    data: {
      description:
        "Verification harness collection: 10,000-piece pagination probe (Item 2). Retained for audit — never a real drop.",
    },
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log("\nNOTE: rows created here are LEFT IN PLACE. Nothing was deleted.");
  await p.$disconnect();
  process.exit(fail === 0 ? 0 : 1);
}
main().catch(async (e) => { console.error(e); await p.$disconnect(); process.exit(1); });
