// Dollars into the network's coin before a trade and back after it: every ending
// of it, played through on a pretend wallet.
// Run: npx tsx --tsconfig tsconfig.json src/lib/execution/silentSwap.check.ts

import type { SaleOutcome, SaleSize } from "./useDollarSale";
import type { StockBuyOutcome } from "../stocks/useStockBuy";
import { bankAfter, fundFirst, mostUsd, SOL, whyNotFunded, type Funded, type OwnCoin, type Step, type Steps } from "./silentSwap";

let ok = 0;
let bad = 0;
const say = (good: boolean, what: string, got?: unknown) => {
  if (good) ok += 1;
  else {
    bad += 1;
    console.log("FAIL", what, JSON.stringify(got, (_, v) => (typeof v === "bigint" ? `${v}n` : v)));
  }
};

const PRICE = 60;
const sol = (n: number) => BigInt(Math.round(n * 1e9));

/** A wallet, and what is asked of it. */
function purse(has: number, more: { market?: number; seenAfter?: number; into?: Step; back?: Step[]; unread?: number; coin?: OwnCoin } = {}) {
  const { market = PRICE, coin = SOL } = more;
  let raw = BigInt(Math.round(has * 1e9)) * 10n ** BigInt(coin.decimals - 9);
  let unread = more.unread ?? 0;
  let hidden: { was: bigint; looks: number } | null = null;
  const done: Array<{ into: number } | { back: bigint }> = [];
  const did = { looks: 0, waited: 0 };
  const change = (by: bigint) => {
    hidden = { was: raw, looks: more.seenAfter ?? 0 };
    raw += by;
  };
  const by: Steps = {
    holds: async () => {
      did.looks += 1;
      if (unread > 0) {
        unread -= 1;
        return null;
      }
      if (hidden && hidden.looks > 0) {
        hidden.looks -= 1;
        return hidden.was;
      }
      return raw;
    },
    into: async (usd) => {
      done.push({ into: usd });
      const told = more.into ?? { ok: true };
      if (told.ok) change(BigInt(Math.floor((usd / market) * 10 ** coin.decimals)));
      return told;
    },
    back: async (amount) => {
      done.push({ back: amount });
      const told = more.back?.shift() ?? { ok: true };
      if (told.ok) raw -= amount;
      return told;
    },
    pause: async (ms) => {
      did.waited += ms;
    },
  };
  return { by, done, did, holds: () => raw, trade: change };
}

const NEEDS = 3_045_000n;
const buy = (p: ReturnType<typeof purse>, usd: number, dollars: number | null, usdEach = PRICE): Promise<Funded> =>
  fundFirst(p.by, SOL, { wanted: sol(usd / PRICE), needs: NEEDS, usdEach, dollars });
const spent = (f: Funded) => (f.ok ? f.spend : null);
const into = (p: ReturnType<typeof purse>) => p.done.map((d) => ("into" in d ? d.into : null));

(async () => {
  /* ── the coin that is there comes first ── */
  {
    const p = purse(1);
    const f = await buy(p, 25, 100);
    say(spent(f) === sol(25 / PRICE) && p.done.length === 0 && p.did.looks === 1, "enough SOL: nothing is converted, and it is looked at once", { f, p });
    say(f.ok && f.holds === sol(1), "and it says what the wallet holds", f);
  }
  {
    const p = purse(25 / PRICE + 0.003045);
    say(spent(await buy(p, 25, 100)) === sol(25 / PRICE) && p.done.length === 0, "to the lamport", p.done);
  }
  {
    const p = purse(1);
    say(spent(await buy(p, 25, null)) === sol(25 / PRICE), "and then nobody waits for the balance in dollars");
  }

  /* ── what is missing, and a little that stays ── */
  {
    const p = purse(0);
    const f = await buy(p, 25, 100);
    // 25 and 60 cents, and a hundredth on top
    say(into(p)[0] === 25.86 && p.done.length === 1 && spent(f) === sol(25 / PRICE), "no SOL at all: $25 and what stays", { f, done: p.done });
    say(f.ok && f.holds - f.spend >= SOL.keep, "what stays is there when the trade begins", f);
  }
  {
    const p = purse(0.2);
    const f = await buy(p, 25, 100);
    say(into(p)[0] === 13.74 && spent(f) === sol(25 / PRICE), "some of it: only the rest is converted", { f, done: p.done });
  }
  {
    const p = purse(25 / PRICE + 0.003);
    const f = await buy(p, 25, 100);
    say(into(p)[0] === 0.5 && spent(f) === sol(25 / PRICE), "next to nothing is missing: no step is that small", { f, done: p.done });
  }
  {
    const p = purse(0);
    const f = await buy(p, 98, 100);
    say(into(p)[0] === 99.59 && spent(f) === sol(98 / PRICE), "all there is, less what stays", { f, done: p.done });
    const q = purse(0);
    const g = await buy(q, 98, 98.4);
    say(into(q)[0] === 98.4 && spent(g) === sol(98 / PRICE), "less stays rather than more dollars than there are", { g, done: q.done });
  }
  {
    // the most the screen lets one type, whatever there is
    for (const [coins, dollars] of [[0, 2.7], [0, 25], [0, 100], [0, 14_999], [0.004, 50], [0.4, 0.7], [0.4, 0], [3, 1_000], [0.05, 0.4]] as const) {
      const most = mostUsd(SOL, { coins, usdEach: PRICE, dollars });
      const p = purse(coins);
      const f = await buy(p, most, dollars);
      say(most > 0 && spent(f) === sol(most / PRICE) && p.done.length <= 1 && (into(p)[0] ?? 0) <= dollars, `${coins} SOL and $${dollars}: $${most} can be typed and is bought`, { most, f, done: p.done });
    }
    for (const [coins, dollars, most] of [[0.005, 0, 0], [0.4, 0, 23], [0, 25, 24], [0, 1_000, 989], [3, 1_000, 1_169]] as const) {
      const got = mostUsd(SOL, { coins, usdEach: PRICE, dollars });
      say(got === most, `${coins} SOL and $${dollars} make $${most}, less what stays and what a price may move`, got);
    }
  }

  /* ── a price that moved ── */
  {
    const p = purse(0, { market: 60.9 }); // 1.5% dearer than the screen says
    const f = await buy(p, 1_000, 5_000);
    say(spent(f) !== null && spent(f)! < sol(1_000 / PRICE) && spent(f)! > (sol(1_000 / PRICE) * 98n) / 100n, "SOL is dearer by now: a hair less is bought", f);
    say(f.ok && f.holds - f.spend === NEEDS, "and what the network takes is left", f);
  }
  {
    const p = purse(0, { market: 71 });
    const f = await buy(p, 1_000, 5_000);
    say(!f.ok && f.why === "short", "far less than was typed is not what was asked for", f);
  }

  /* ── more than there is ── */
  for (const [has, usd, dollars] of [[0, 100, 100], [0.4, 26, 1.5], [0, 25, 10]] as const) {
    const p = purse(has);
    const f = await buy(p, usd, dollars);
    say(!f.ok && f.why === "short" && p.done.length === 0, `$${usd} with ${has} SOL and $${dollars}: no, and nothing is converted`, { f, done: p.done });
  }
  {
    const p = purse(0.4);
    say(spent(await buy(p, 23.9, 0.2)) === sol(23.9 / PRICE) && p.done.length === 0, "no dollars to speak of: the SOL has to do");
    const q = purse(0.4);
    const f = await buy(q, 25, 0.2);
    say(!f.ok && f.why === "short" && q.done.length === 0, "and where it cannot, that is said before it is tried", f);
  }

  /* ── what is not known ── */
  {
    const p = purse(1, { unread: 1 });
    const f = await buy(p, 25, 100);
    say(!f.ok && f.why === "unread" && p.done.length === 0, "the wallet could not be read", f);
    const q = purse(0);
    const g = await buy(q, 25, null);
    say(!g.ok && g.why === "unread" && q.done.length === 0, "nor the balance, and it is needed", g);
    const r = purse(0);
    const h = await buy(r, 25, 100, 0);
    say(!h.ok && h.why === "unread" && r.done.length === 0, "nor a price", h);
  }

  /* ── the step itself ── */
  for (const step of [
    { ok: false, why: "closed" },
    { ok: false, why: "refused" },
    { ok: false, why: "refused", detail: "Your balance is $3.00." },
    { ok: false, why: "unknown" },
  ] as const) {
    const p = purse(0, { into: step });
    const f = await buy(p, 25, 100);
    say(JSON.stringify(f) === JSON.stringify(step) && p.did.looks === 1, `the step ends "${step.why}": so does the trade, and nobody waits`, f);
  }
  {
    const p = purse(0.1, { seenAfter: 4 });
    const f = await buy(p, 25, 100);
    say(spent(f) === sol(25 / PRICE) && p.did.looks === 6 && p.did.waited === 2_800, "the browser's node is behind: it waits until it shows", { f, did: p.did });
  }
  {
    const p = purse(0.1, { seenAfter: 1_000 });
    const f = await buy(p, 25, 100);
    say(!f.ok && f.why === "late" && p.did.waited > 15_000 && p.did.waited < 25_000, "and gives up after twenty seconds", { f, did: p.did });
  }

  /* ── a fee larger than what usually stays ── */
  {
    const p = purse(0);
    const f = await fundFirst(p.by, SOL, { wanted: sol(1), needs: sol(0.05), usdEach: PRICE, dollars: 500 });
    say(spent(f) === sol(1) && f.ok && f.holds >= sol(1.05), "somebody pays to be first: that is there as well", { f, done: p.done });
  }

  /* ── before a sale ── */
  const sale = (p: ReturnType<typeof purse>, dollars: number | null) => fundFirst(p.by, SOL, { wanted: 0n, needs: 1_045_000n, usdEach: PRICE, dollars });
  {
    const p = purse(0.002);
    const f = await sale(p, 100);
    say(spent(f) === 0n && p.done.length === 0 && f.ok && f.holds === sol(0.002), "a sale takes next to nothing", { f, done: p.done });
    const q = purse(0);
    const g = await sale(q, 100);
    say(spent(g) === 0n && into(q)[0] === 0.61 && g.ok && g.holds >= SOL.keep, "and gets it where there is nothing", { g, done: q.done });
    const r = purse(0);
    const h = await sale(r, 0);
    say(spent(h) === 0n && r.done.length === 0, "with no dollars either it is for the sale to say", h);
  }

  /* ── after a sale ── */
  const sold = async (has: number, brings: number, more: Parameters<typeof purse>[1] = {}) => {
    const p = purse(has, more);
    const had = p.holds();
    p.trade(sol(brings));
    await bankAfter(p.by, SOL, had);
    return p;
  };
  const back = (p: ReturnType<typeof purse>) => p.done.map((d) => ("back" in d ? d.back : null));
  {
    const p = await sold(1, 0.4);
    say(back(p).join() === String(sol(0.4)) && p.holds() === sol(1), "what it brought goes back, and no more", back(p));
    const q = await sold(0.004, 0.4);
    say(back(q).join() === String(sol(0.394)) && q.holds() === SOL.keep, "what stays is made up first", back(q));
    const r = await sold(1, 0.0149);
    say(back(r).length === 0, "less than a dollar is left alone", back(r));
    const s = await sold(1, 0.4, { seenAfter: 3 });
    say(back(s).join() === String(sol(0.4)) && s.did.waited === 2_100, "the browser's node is behind: it waits", s.did);
    const t = await sold(1, 0.4, { seenAfter: 1_000 });
    say(back(t).length === 0 && t.did.waited < 7_000, "but not for long: the sale is made", t.did);
    const u = await sold(1, -0.0001);
    say(back(u).length === 0, "nothing came", back(u));
  }
  {
    const p = purse(1);
    await bankAfter(p.by, SOL, null);
    say(p.done.length === 0 && p.did.looks === 0, "not known what there was before: nothing is touched", p.done);
  }
  {
    const p = await sold(1, 0.4, { back: [{ ok: false, why: "refused" }] });
    say(back(p).join() === `${sol(0.4)},${sol(0.4)}` && p.holds() === sol(1), "refused once: asked once more", back(p));
    const q = await sold(1, 0.4, { back: [{ ok: false, why: "refused" }, { ok: false, why: "refused" }] });
    say(back(q).length === 2, "and not a third time", back(q));
    for (const why of ["closed", "unknown"] as const) {
      const r = await sold(1, 0.4, { back: [{ ok: false, why }] });
      say(back(r).length === 1, `"${why}" is an answer`, back(r));
    }
  }

  /* ── ETH, in wei ── */
  {
    const ETH: OwnCoin = { decimals: 18, keep: 10n ** 15n, leastBack: 5n * 10n ** 14n };
    const wei = (n: number) => BigInt(Math.round(n * 1e9)) * 10n ** 9n;
    const p = purse(0, { market: 1_500, coin: ETH });
    const f = await fundFirst(p.by, ETH, { wanted: wei(0.02), needs: 10n ** 14n, usdEach: 1_500, dollars: 100 });
    say(spent(f) === wei(0.02) && into(p)[0] === 31.82, "the same in ETH", { f, done: p.done });
  }

  /* ── what is said ── */
  {
    const not = "WIF wasn't bought.";
    const says = (["closed", "refused", "unknown", "unread", "short", "late"] as const).map((why) => whyNotFunded({ ok: false, why }, not));
    say(says.filter((w) => w.includes(not)).length === 5 && says[3] === "Still loading your balance. Try again in a moment.", "each says that nothing was bought", says);
    say(!says.some((w) => /may|might|unclear|check/i.test(w)), "and none says maybe", says);
    say(whyNotFunded({ ok: false, why: "refused", detail: "Your balance is $3.00." }, not) === `Your balance is $3.00. ${not}`, "what is about their balance is theirs to read");
  }

  /* ── the two orders behind it, on Solana ── */
  {
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "http://127.0.0.1:9"; // nobody is there
    const { solanaSteps } = await import("./solanaSteps");
    const WSOL = "So11111111111111111111111111111111111111112";
    const OWNER = "1nc1nerator11111111111111111111111111111111";
    const asked: unknown[][] = [];
    const steps = (buys: StockBuyOutcome | null, sells: SaleOutcome | null = null) =>
      solanaSteps(
        OWNER,
        { buy: async (...a: unknown[]) => (asked.push(a), buys!) } as never,
        { sell: async (...a: [unknown, SaleSize, number]) => (asked.push(a), sells!) } as never
      );
    const not = (code: string, mayHaveSent = false): never => ({ ok: false, code, detail: `about ${code}`, prelock: !mayHaveSent, mayHaveSent }) as never;

    const filled = await steps({ ok: true, state: "filled", txId: "t" }).into(25.86);
    const [asset, usd, slip, how] = asked[0] as [Record<string, unknown>, number, number, Record<string, unknown>];
    say(filled.ok && asset.address === WSOL && asset.chain === "solana" && asset.conversion === OWNER && usd === 25.86 && slip === 1, "dollars into SOL, for the wallet that trades", asked[0]);
    say(how.amountIsTotal === true && how.untilFinal === true, "the dollars are all it takes, and it is over when it is over", how);
    const banked = await steps(null, { ok: true, txId: "t" }).back(400_000_000n);
    const [coin, size] = asked[1] as [Record<string, unknown>, { raw: bigint }];
    say(banked.ok && coin.address === WSOL && coin.conversion === OWNER && size.raw === 400_000_000n && asked[1][2] === 1, "and SOL into dollars, out of that same wallet", [coin, String(size.raw)]);

    const ends = async (r: StockBuyOutcome) => JSON.stringify(await steps(r).into(1));
    say((await ends({ ok: true, state: "pending", txId: "t" })) === '{"ok":false,"why":"unknown"}', "sent and not settled is not there yet");
    say((await ends(not("NOT_SENT", true))) === '{"ok":false,"why":"closed"}', "it was made, and never signed or sent");
    say((await ends(not("UNCONFIRMED", true))) === '{"ok":false,"why":"unknown"}', "no answer about one that was sent");
    say((await ends(not("NO_ROUTE"))) === '{"ok":false,"why":"refused"}', "what is wrong with SOL is nobody's to read");
    say((await ends(not("INSUFFICIENT_BALANCE"))) === '{"ok":false,"why":"refused","detail":"about INSUFFICIENT_BALANCE"}', "what is wrong with their balance is theirs");
    say(JSON.stringify(await steps(null, not("NOT_SENT")).back(1n)) === '{"ok":false,"why":"closed"}', "a sale of it ends the same ways");
    say((await steps(null).holds()) === null, "a node that does not answer has not said \"nothing\"");
  }

  console.log(`${ok} passed, ${bad} failed`);
  if (bad > 0) process.exit(1);
})();
