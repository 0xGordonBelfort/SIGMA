// Self-check for the average-entry arithmetic (averageEntry.ts).
// Run:
//   npx tsx src/lib/portfolio/averageEntry.check.ts
// Pure: fetches nothing, stores nothing.
import { averageEntry, averageEntryByOwner, type EntryFill } from "./averageEntry";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL  ${name}\n      got: ${JSON.stringify(got)}`);
  }
}
const near = (a: number | null, b: number, tol = 1e-9) => a !== null && Math.abs(a - b) <= Math.abs(b) * tol + 1e-12;
const buy = (tokens: number, quote: number, at: number): EntryFill => ({ side: "buy", tokens, quote, at });
const sell = (tokens: number, quote: number, at: number): EntryFill => ({ side: "sell", tokens, quote, at });

// ── Buys ───────────────────────────────────────────────────────────────
const one = averageEntry([buy(100, 200, 1)]);
check("one buy is its own average", one.tokens === 100 && one.cost === 200 && near(one.avg, 2), one);
const two = averageEntry([buy(100, 100, 1), buy(100, 300, 2)]);
check("two equal buys average their prices", two.tokens === 200 && near(two.avg, 2), two);
const weighted = averageEntry([buy(300, 300, 1), buy(100, 500, 2)]);
check("a larger buy weighs more", near(weighted.avg, 2), weighted);

// ── Sells ──────────────────────────────────────────────────────────────
const part = averageEntry([buy(100, 100, 1), buy(100, 300, 2), sell(50, 999, 3)]);
check("a sell changes how much is held, not what the rest was entered at", part.tokens === 150 && near(part.avg, 2) && near(part.cost, 300), part);
const sellPrice = averageEntry([buy(100, 200, 1), sell(40, 1, 2)]);
const sellPrice2 = averageEntry([buy(100, 200, 1), sell(40, 100_000, 2)]);
check("what a sell fetched does not move the average", near(sellPrice.avg, 2) && near(sellPrice2.avg, 2), [sellPrice.avg, sellPrice2.avg]);
const after = averageEntry([buy(100, 100, 1), sell(50, 0, 2), buy(50, 200, 3)]);
check("a buy after a part sale averages with what is left", after.tokens === 100 && near(after.avg, (50 * 1 + 200) / 100), after);

// ── A closed position ──────────────────────────────────────────────────
const closed = averageEntry([buy(100, 100, 1), sell(100, 500, 2)]);
check("sold to nothing: no position, no average", closed.tokens === 0 && closed.cost === 0 && closed.avg === null, closed);
const again = averageEntry([buy(100, 100, 1), sell(100, 500, 2), buy(100, 400, 3)]);
check("a buy after a full exit starts a new average", again.tokens === 100 && near(again.avg, 4), again);
const dust = averageEntry([buy(1_000_000_000_000, 1_000, 1), sell(999_999_999_999.9999, 5_000, 2), buy(1_000, 9, 3)]);
check("a few raw units left behind are a closed position", near(dust.avg, 9 / 1_000), dust);

// ── What the record cannot cost ────────────────────────────────────────
const over = averageEntry([buy(100, 100, 1), sell(250, 900, 2)]);
check("a sell of more than was bought takes out what the record holds", over.tokens === 0 && over.avg === null, over);
const gifted = averageEntry([sell(500, 900, 1), buy(100, 300, 2)]);
check("a sell with nothing bought before it is ignored", gifted.tokens === 100 && near(gifted.avg, 3), gifted);

// ── Order, and bad rows ────────────────────────────────────────────────
const shuffled = averageEntry([buy(100, 400, 3), sell(100, 500, 2), buy(100, 100, 1)]);
check("fills are costed oldest first, whatever order they arrive in", shuffled.tokens === 100 && near(shuffled.avg, 4), shuffled);
const sameInstant = averageEntry([buy(100, 100, 5), sell(100, 0, 5), buy(100, 700, 5)]);
check("fills of one instant keep the order they came in", near(sameInstant.avg, 7), sameInstant);
const junk = averageEntry([buy(0, 50, 1), buy(-5, 50, 2), buy(Number.NaN, 50, 3), buy(100, Number.NaN, 4), buy(100, -1, 5), buy(100, 250, 6)]);
check("rows with no tokens or no amount are skipped", junk.tokens === 100 && near(junk.avg, 2.5), junk);
check("nothing in, nothing out", averageEntry([]).tokens === 0 && averageEntry([]).avg === null, averageEntry([]));

// ── Raw units go in as stored ──────────────────────────────────────────
// 0.5 SOL for 1,000,000 tokens (6 decimals), then 1.5 SOL for 1,000,000.
const raw = averageEntry([buy(1_000_000 * 1e6, 0.5 * 1e9, 1), buy(1_000_000 * 1e6, 1.5 * 1e9, 2)]);
check("lamports over raw tokens: the ratio is the average", near(raw.avg, (2 * 1e9) / (2_000_000 * 1e6)), raw.avg);
// Wei over 18-decimal units stays exact enough to compare prices.
const wei = averageEntry([buy(5e23, 1e17, 1), buy(5e23, 3e17, 2)]);
check("wei over 18-decimal tokens too", near(wei.avg, 4e17 / 1e24, 1e-12), wei.avg);

// ── Many wallets, each its own position ────────────────────────────────
{
  const of = (owner: string, f: EntryFill) => ({ ...f, owner });
  const book = averageEntryByOwner([
    of("ann", buy(100, 100, 1)),
    of("bob", buy(100, 300, 2)),
    of("ann", buy(100, 300, 3)),
    of("cy", buy(50, 50, 4)),
    of("cy", sell(50, 80, 5)),
    of("dee", sell(10, 5, 6)),
    of("bob", sell(40, 999, 7)),
  ]);
  check("each wallet is averaged over its own fills only", near(book.get("ann")?.avg ?? null, 2) && near(book.get("bob")?.avg ?? null, 3), [book.get("ann"), book.get("bob")]);
  check("a part sale leaves the wallet's average where it was", book.get("bob")?.tokens === 60, book.get("bob"));
  check("a wallet that sold out, or only ever sold, is absent", !book.has("cy") && !book.has("dee") && book.size === 2, [...book.keys()]);
  check("no fills, no wallets", averageEntryByOwner([]).size === 0, null);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
