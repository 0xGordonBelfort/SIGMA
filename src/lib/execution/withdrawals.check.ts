// A cash-out goes out once, or not at all, and the books say which.
//
// The real routes and the page's own flow on pretend networks, with a clock of their own
// (withdrawals.stage.ts). Requests and answers get lost, pages are closed, processes die
// between any two steps, two devices slide the same, nodes refuse, lag and forget, and rows
// from before are in the table. Every story ends with the same sum: what arrived is what the
// books say has left, and nothing is held any more.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/execution/withdrawals.check.ts

import type { Hex } from "viem";
import type { CashOutResult } from "@/lib/execution/cashOutAttempt";
import { anotherWallet, asServer, db, Device, evmKey, fresh, givenBackByHand, keeper, leftOrder, type Line, ME, net, noServer, type On, own, Page, play, secondAccount, type Sending, serve, stranger, server, settlement, sign, sleep, solKey, THEM, THEM_EVM, truth, watcher } from "./withdrawals.stage";
import { checksumAddress, toHex } from "viem";
import { mintAccount, tokenAccount, walletAccount } from "@/lib/execution/solana/imitation";
import { assetFor } from "@/lib/ledger/assets";
import { signatureOf } from "@/lib/solana/landSigned";
import { allSpotEquities, EVM_STOCK_TOKENS } from "@/lib/stocks/spotEquities";
import { EVM_NATIVE_TOKENS } from "@/lib/wallets/chains";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";

let passed = 0;
const failed: string[] = [];
const text = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed.push(what);
  process.stdout.write(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${text(got)?.slice(0, 1_500)}`}\n`);
};
const section = (title: string) => process.stdout.write(`\n${title}\n`);
/** How often the die is thrown. */
const THROWS = Number(process.env.THROWS ?? 60);

type Told = [ok: boolean, got?: unknown];
async function tell(on: On, story: () => Promise<Told>, more?: Parameters<typeof fresh>[1]): Promise<Told> {
  let told: Told = [false, "no end"];
  try {
    await play(async () => {
      await fresh(on, more);
      told = await story();
    });
  } catch (e) {
    return [false, e instanceof Error ? e.stack : e];
  }
  return told;
}
const story = async (on: On, what: string, play: () => Promise<Told>, more?: Parameters<typeof fresh>[1]) => say(...withName(what, await tell(on, play, more)));
const withName = (what: string, [ok, got]: Told): [boolean, string, unknown] => [ok, what, got];
/** The same story once for each of them. */
async function each<T>(on: On, what: string, all: readonly T[], play: (one: T) => Promise<Told>, more?: Parameters<typeof fresh>[1]) {
  const bad: unknown[] = [];
  for (const one of all) {
    const [ok, got] = await tell(on, () => play(one), more);
    if (!ok) bad.push([one, got]);
  }
  say(all.length > 0 && bad.length === 0, `${what} (${all.length} times over)`, [bad.length, ...bad.slice(0, 3)]);
}
/** The same throws each time. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/* ───────────── what has to be so ───────────── */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** So much arrived, the books say so, and nothing is held or wrong. */
const isOver = (on: On, sent: number, had = 100) => {
  const t = truth(on);
  return t.arrived === sent && t.left === sent && t.held === 0 && t.free === had - sent && t.wrong.length === 0;
};
/** The same where it may have gone either way. */
const agrees = (on: On) => isOver(on, truth(on).arrived) && [0, 5].includes(truth(on).arrived);
const until = async (so: () => boolean, ms = 5 * MIN) => {
  for (const end = Date.now() + ms; !so(); await sleep(5)) if (Date.now() > end) throw new Error("it never came to that");
};
/** They buy or send something, on any device. What is still open is looked at on the way, as far as a dozen questions go. */
const visit = async () => void (await asServer(() => own.catchUpOwn(ME)));
/** One look with so many questions, to its end. */
const visitFor = async (questions: number) => void (await asServer(() => own.catchUpOwn(ME, undefined, questions)));
/** They open the app, which shows their balance. While something of it is held, that looks as well (useLedgerBalance.ts). */
const opens = async () => void (await serve("/api/withdrawals/open"));
/** Handed in, and then the page is closed and no process of the server does anything more for three minutes. */
const leftAlone = async (on: On, amountMicroUsd?: string) => {
  const page = new Page();
  net[on].lastSent = 0;
  void page.slide({ on, amountMicroUsd });
  await until(() => net[on].lastSent > 0);
  page.open = false;
  await noServer(3 * MIN);
};
/** They open the app again and again, until nothing is held any more. How often that was. */
const untilOver = async (on: On, most: number) => {
  let times = 0;
  for (; truth(on).held > 0 && times < most; times++) {
    await opens();
    await sleep(5 * MIN);
  }
  return times;
};
/** What the server's log says meanwhile. */
const logged = async (kind: "warn" | "error", work: () => Promise<unknown>) => {
  const was = console[kind];
  const words: string[] = [];
  console[kind] = (...said) => void words.push(said.join(" "));
  await work().finally(() => (console[kind] = was));
  return words;
};
/** What is written down for an operator meanwhile. */
const forOperators = async (work: () => Promise<unknown>) => (await logged("error", work)).filter((one) => one.includes("Needs an operator"));
const row = (i = 0) => db.rows("withdrawal")[i] as { id: string; state: string; txId: string | null; failureCode: string | null; lockTransferId: string | null; payload: string };
/** Somebody else's address, on an EVM network. */
const ELSEWHERE = `0x${"ab".repeat(20)}`;
const SENT = /^You sent \$5\.00 to /;
/** The same has just arrived, and this page knows nothing of it. */
const ASKED = /^You sent \$5\.00 to .{4}….{4} at \d{1,2}:\d\d [AP]M\. Slide again to send it once more\.$/;
const isAsked = (end: CashOutResult) => !end.ok && end.error === "SENT_ALREADY" && ASKED.test(end.detail ?? "");
const NOT_SENT = /^Your \$5\.00 to .{4}….{4} didn't go through\. It's in your balance\.$/;
/** They slid for a second one, and the first is still out. */
const WAITS = /^Your \$5\.00 to .{4}….{4} is still on its way\. Nothing more was sent\.$/;
const isWaiting = (end: CashOutResult) => !end.ok && end.error === "STILL_ON_ITS_WAY" && WAITS.test(end.detail ?? "") && end.balanceReleased === undefined;
/** What the routes say to somebody who asks them without our page. */
type Said = { withdrawalId?: string; payload?: string; kind?: string; state?: string; txId?: string; sent?: boolean | null; error?: string; balanceReleased?: boolean; replayed?: boolean };
const build = async (on: On, more: object = {}): Promise<Said> => {
  const body = { chain: on, amountMicroUsd: "5000000", destination: on === "solana" ? THEM : THEM_EVM, idempotencyKey: "by-hand-1", ...more };
  // Asked again where the process died over it.
  return ((await serve("/api/withdrawals", body)) ?? (await serve("/api/withdrawals", body)))!.body as Said;
};
/** Signed, and in the form in which it is handed in. */
const handIn = async (on: On, built: string, turn = 0) => (on === "solana" ? { signedTx: sign.solana(built) } : { signedEvmTx: await sign.evm(built, turn) });
const submit = (id: string | undefined, body: object) => serve(`/api/withdrawals/${id}/submit`, body);
/** In the asset's own smallest unit. */
const rawOf = (on: On, amountMicroUsd: string) => BigInt(amountMicroUsd) * 10n ** BigInt(assetFor(on).decimals - 6);
/** The id of what was signed for Solana. */
const signature = (signed: string) => signatureOf(Buffer.from(signed.slice(2), "hex"));
const handed = (on: On) => (on === "solana" ? [...net.solana.sent.values()].reduce((n, s) => n + s.times, 0) : net[on].sent.length);

/** What one undisturbed slide takes: of the page, of the server, and of the line. */
const plain = { solana: { did: 0, steps: 0, posts: 0 }, robinhood: { did: 0, steps: 0, posts: 0 } };
const BOTH = ["solana", "robinhood"] as const;
const EVM = ["robinhood", "bsc", "base", "ethereum", "hyperevm"] as const;
const ALL = ["solana", ...EVM] as const;
const name = { solana: "Solana", robinhood: "Robinhood", bsc: "BNB", base: "Base", ethereum: "Ethereum", hyperevm: "HyperEVM" } as const;

void (async () => {
  section("one slide");
  for (const on of ALL) {
    await story(on, `${name[on]}: signed once, sent once, and it has arrived when the slide ends`, async () => {
      const page = new Page();
      const end = await page.slide({ on });
      if (on in plain) plain[on as "solana"] = { did: page.did, steps: 0, posts: page.posts };
      // Where a block takes twelve seconds, its bytes go out once more meanwhile.
      const ok = end.ok && end.txId === row().txId && isOver(on, 5) && page.signed === 1 && (handed(on) === 1 || on === "ethereum");
      const quiet = page.news.length === 0 && page.device.kept.size === 0 && page.moved === 1 && page.phases.join() === "building,signing,submitting";
      await sleep(3 * MIN);
      if (on in plain) plain[on as "solana"].steps = server.steps;
      return [ok && quiet && isOver(on, 5), [end, truth(on), page.news, page.phases]];
    });
  }
  for (const on of BOTH) {
    await story(on, `${name[on]}: the same through the hook that the screens use, while another wallet is connected`, async () => {
      const page = new Page();
      const end = await page.slideByHook(on);
      return [end.ok && end.txId === row().txId && isOver(on, 5) && page.signed === 1 && handed(on) === 1 && page.moved === 1 && page.device.kept.size === 0, [end, truth(on)]];
    });
    await story(on, `${name[on]}: and without a connection that says so, and goes on from there when it is slid again`, async () => {
      const page = new Page();
      page.device.offline = true;
      const end = await page.slideByHook(on);
      page.device.offline = false;
      const next = await page.slideByHook(on);
      return [!end.ok && end.error === "OFFLINE" && next.ok && isOver(on, 5) && page.signed === 1, [end, next, truth(on)]];
    });
    await story(on, `${name[on]}: nothing is held until it is signed, and it is held before it goes out`, async () => {
      const page = new Page();
      let signing: unknown;
      page.wallet = async () => void (signing = { ...truth(on), lock: row().lockTransferId });
      const slide = page.slide({ on });
      await until(() => truth(on).rows[0] === "SUBMITTED");
      const going = { ...truth(on), sent: handed(on) };
      await slide;
      return [text(signing) === text({ arrived: 0, left: 0, held: 0, free: 100, wrong: [], rows: ["SIGNING"], lock: null }) && going.held === 5 && going.free === 95 && going.sent === 0 && isOver(on, 5), [signing, going]];
    });
  }

  section("how much");
  // BNB's dollars have 18 decimals, so from $9.23 on they are more than 64 bits take.
  const AMOUNTS = ["1000000", "9223372", "9223373", "10000000", "123456789", "20000000000"];
  const MUCH = { usd: 25_000 };
  /** It arrived to the last millionth of a dollar, and so the books say. */
  const isWhole = (on: On, amountMicroUsd: string) => {
    const t = truth(on);
    return [t.arrived, t.left, MUCH.usd - t.free].every((usd) => Math.round(usd * 1e6) === Number(amountMicroUsd)) && t.held === 0 && t.wrong.length === 0;
  };
  for (const on of ALL) {
    await each(on, `${name[on]}: it arrives to the last millionth, and the same from another device meanwhile is that one`, AMOUNTS, async (amountMicroUsd) => {
      net.solana.lands = 20_000;
      if (on !== "solana") net[on].mines = 20_000;
      const [a, b] = [new Page(), new Page()];
      const ends = await Promise.all([a.slide({ on, amountMicroUsd }), sleep(6_000).then(() => b.slide({ on, amountMicroUsd }))]);
      // The asset's own smallest unit, wherever the column takes it.
      const { amountRaw } = row() as unknown as { amountRaw: bigint };
      const stands = amountRaw === (rawOf(on, amountMicroUsd) < 2n ** 63n ? rawOf(on, amountMicroUsd) : BigInt(amountMicroUsd));
      return [stands && ends.every((e) => e.ok) && b.signed === 0 && truth(on).rows.join() === "CONFIRMED" && isWhole(on, amountMicroUsd), [amountRaw, ends, truth(on)]];
    }, MUCH);
    if (on === "solana") continue;
    await each(on, `${name[on]}: built by a page from before that sends it itself: it is found by what it moved`, AMOUNTS, async (amountMicroUsd) => {
      await build(on, { amountMicroUsd });
      const held = truth(on).held;
      await sleep(1_000);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, amountMicroUsd));
      await sleep(3 * MIN);
      await opens();
      return [Math.round(held * 1e6) === Number(amountMicroUsd) && isWhole(on, amountMicroUsd), [held, truth(on)]];
    }, MUCH);
    await each(on, `${name[on]}: a row whose call is no transfer, or one with something behind it: nothing is sent for it`, ["0x095ea7b3", "00"], async (odd) => {
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const call = JSON.parse(payload!) as { data: string };
      const data = odd.startsWith("0x") ? odd + call.data.slice(10) : call.data + odd;
      row().payload = JSON.stringify({ ...call, data });
      const said = (await serve(`/api/withdrawals/${withdrawalId}/submit`, await handIn(on, row().payload)))?.body as Said;
      return [said.error === "TX_DOES_NOT_MATCH_WITHDRAWAL" && handed(on) === 0 && truth(on).held === 0, [said, truth(on)]];
    });
    await story(on, `${name[on]}: a row whose call moves other dollars than it stands for: nothing is sent for it, and no transfer is booked on it`, async () => {
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      Object.assign(row(), { amountMicroUsd: 6_000_000n });
      const said = (await serve(`/api/withdrawals/${withdrawalId}/submit`, await handIn(on, payload!)))?.body as Said;
      const again = await build(on, { signFirst: true });
      await build(on, { idempotencyKey: "by-hand-2", amountMicroUsd: "7000000" });
      Object.assign(row(1), { amountMicroUsd: 6_000_000n });
      await sleep(1_000);
      for (const moved of ["6000000", "7000000"]) net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, moved));
      for (let n = 0; n < 3; n++) {
        await sleep(16 * MIN);
        await opens();
      }
      const t = truth(on);
      return [said.error === "TX_DOES_NOT_MATCH_WITHDRAWAL" && !again.payload && handed(on) === 0 && t.left === 0 && t.held === 7 && t.rows[1] === "SIGNING", [said, again, t]];
    });
  }

  section("where it goes");
  const COIN = "DESTINATION_IS_A_COIN";
  const NOT_A_WALLET = "DESTINATION_NOT_A_WALLET";
  /** One of its letters the other way round. */
  const mistyped = THEM_EVM.slice(0, 2) + THEM_EVM.slice(2).replace(/[a-f]/i, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  const NOBODYS: [On, destination: string, why: string][] = [
    ...ALL.map((on): [On, string, string] => [on, assetFor(on).address, COIN]),
    ...EVM.flatMap((on) => ["0", "e"].map((digit): [On, string, string] => [on, `0x${digit.repeat(40)}`, COIN])),
    // However it is written, and a coin's on any network is nobody's wallet on the others.
    ...EVM.map((on): [On, string, string] => [on, assetFor("bsc").address.toLowerCase(), COIN]),
    ...EVM.map((on): [On, string, string] => [on, `0x${assetFor("base").address.slice(2).toUpperCase()}`, COIN]),
    ...EVM_STOCK_TOKENS.map((t): [On, string, string] => [t.chain, t.address, COIN]),
    ["solana", allSpotEquities()[0].mint, COIN],
    ["solana", "So11111111111111111111111111111111111111112", COIN],
    ...EVM.map((on): [On, string, string] => [on, mistyped, "DESTINATION_MISTYPED"]),
  ];
  for (const on of ALL) {
    await each(on, `${name[on]}: an address that is a coin's or nobody's, or that says itself that it is mistyped: refused, and nothing is built`, NOBODYS.filter((one) => one[0] === on), async ([, destination, why]) => {
      const page = new Page();
      const end = await page.slide({ on, destination });
      return [!end.ok && end.error === why && page.signed === 0 && truth(on).rows.length === 0 && page.device.kept.size === 0, [end, truth(on)]];
    });
    const theirs = on === "solana" ? THEM : THEM_EVM;
    await each(on, `${name[on]}: one from our board, or one that was launched here: the same`, ["listed", "launched"] as const, async (of) => {
      server.coins[of] = [on !== "solana" && of === "listed" ? theirs.toLowerCase() : theirs];
      const end = await new Page().slide({ on });
      return [!end.ok && end.error === COIN && truth(on).rows.length === 0, [end, truth(on)]];
    });
  }
  for (const on of EVM) {
    await each(on, `${name[on]}: written in small letters, or in capitals: it goes`, [THEM_EVM.toLowerCase(), `0x${THEM_EVM.slice(2).toUpperCase()}`], async (destination) => {
      const end = await new Page().slide({ on, destination });
      return [end.ok && isOver(on, 5), [end, truth(on)]];
    });
  }
  const PROGRAMS = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
  const [AN_OWNER, A_COIN] = [Keypair.generate().publicKey, Keypair.generate().publicKey];
  await each("solana", "what the network says of the address: only a wallet is paid", [
    { is: "a coin that we have never heard of", account: mintAccount(TOKEN_PROGRAM_ID, 6), why: COIN },
    { is: "one of the newer kind, with more in it", account: { ...walletAccount(1n, TOKEN_PROGRAM_ID), data: Buffer.alloc(300, 1) }, why: COIN },
    { is: "an account that holds a coin", account: tokenAccount(A_COIN, AN_OWNER, 1n), why: NOT_A_WALLET },
    { is: "a program", account: walletAccount(1n, PROGRAMS), why: NOT_A_WALLET },
    { is: "a wallet", account: walletAccount(1_000_000n), why: null },
  ], async ({ account, why }) => {
    net.solana.chain.world.set(THEM, account);
    const end = await new Page().slide();
    return [why === null ? end.ok && isOver("solana", 5) : !end.ok && end.error === why && truth("solana").rows.length === 0, [end, truth("solana")]];
  });

  section("a request or an answer gets lost");
  for (const on of BOTH) {
    const ways = (["lost", "deaf", "gateway"] as Line[]).flatMap((how) => upTo(plain[on].posts + 1).map((n) => ({ how, n })));
    await each(on, `${name[on]}: any one of them, and it is one transfer`, ways, async ({ how, n }) => {
      const page = new Page();
      page.line = (k) => (k === n ? how : "ok");
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1 && page.device.kept.size === 0, [end, truth(on)]];
    });
    await each(on, `${name[on]}: all of them, from any one on, for twenty seconds`, ways, async ({ how, n }) => {
      const page = new Page();
      let since = 0;
      page.line = (k) => (k >= n && Date.now() < (since ||= Date.now()) + 20_000 ? how : "ok");
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await story(on, `${name[on]}: nobody answers the hand-in for two minutes, and it had got through`, async () => {
      const page = new Page();
      const began = Date.now();
      page.line = (_, path) => (path.endsWith("/submit") && Date.now() < began + 2 * MIN ? "deaf" : "ok");
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
  }

  section("no connection");
  for (const on of BOTH) {
    await story(on, `${name[on]}: none at all: it ends, holds nothing, and the same slide goes later`, async () => {
      const device = new Device();
      const page = new Page(device);
      device.offline = true;
      const began = Date.now();
      const end = await page.slide({ on });
      const took = Date.now() - began;
      const empty = db.rows("withdrawal").length === 0 && page.device.kept.size === 1;
      device.offline = false;
      const again = await page.slide({ on });
      return [!end.ok && end.error === "OFFLINE" && took < MIN && empty && again.ok && isOver(on, 5) && page.news.length === 0, [end, took, again, truth(on), page.news]];
    });
    await story(on, `${name[on]}: it breaks off once it is signed: neither "sent" nor "not sent", and they are told when that is known`, async () => {
      const device = new Device();
      const page = new Page(device);
      page.wallet = async () => void (device.offline = true);
      const end = await page.slide({ on });
      const kept = [...device.kept.values()][0];
      const words = !end.ok && end.error === "OFFLINE" && end.balanceReleased === undefined;
      device.offline = false;
      await sleep(3 * MIN);
      return [words && /"handIn"/.test(kept) && isOver(on, 0) && page.news.length === 1 && NOT_SENT.test(page.news[0]) && device.kept.size === 0, [end, kept, truth(on), page.news]];
    });
    await story(on, `${name[on]}: for twenty seconds only: it goes on`, async () => {
      const device = new Device();
      const page = new Page(device);
      page.wallet = async () => {
        device.offline = true;
        void sleep(20_000).then(() => (device.offline = false));
      };
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5), [end, truth(on)]];
    });
    await story(on, `${name[on]}: it breaks off after the hand-in: on its way is what is known, and the server books it alone`, async () => {
      const device = new Device();
      const page = new Page(device);
      page.line = (_, path) => {
        if (path.endsWith("/submit")) void sleep(500).then(() => (device.offline = true));
        return "ok";
      };
      const end = await page.slide({ on });
      const booked = isOver(on, 5);
      device.offline = false;
      await sleep(3 * MIN);
      return [end.ok && booked && device.kept.size === 0 && page.news.length === 0, [end, truth(on), page.news]];
    });
  }

  section("the wallet");
  for (const on of BOTH) {
    await story(on, `${name[on]}: it doesn't sign: nothing was held, and nothing stays behind`, async () => {
      const page = new Page();
      page.wallet = async () => Promise.reject(new Error("The user rejected the request."));
      const end = await page.slide({ on });
      const at = isOver(on, 0) && page.device.kept.size === 0;
      await sleep(2 * MIN);
      await visit();
      return [!end.ok && end.error === "NOT_SIGNED" && at && isOver(on, 0) && row().state === "EXPIRED" && page.news.length === 0, [end, truth(on)]];
    });
    await story(on, `${name[on]}: it isn't there yet, and that is said as that`, async () => {
      const page = new Page();
      page.noWallet = true;
      const end = await page.slide({ on });
      return [!end.ok && end.error === (on === "solana" ? "NO_SOLANA_WALLET" : "NO_EVM_WALLET") && isOver(on, 0), end];
    });
  }
  for (const on of BOTH) {
    await story(on, `${name[on]}: it is loaded while the transfer is built: it goes`, async () => {
      const page = new Page();
      page.noWallet = true;
      void sleep(50).then(() => (page.noWallet = false));
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5), [end, truth(on)]];
    });
  }
  await story("solana", "it takes longer than the offer is good for: a new one in the same slide, and one transfer", async () => {
    const page = new Page();
    page.wallet = () => sleep(page.signed === 0 ? 95_000 : 0);
    const end = await page.slide();
    return [end.ok && page.signed === 2 && isOver("solana", 5) && truth("solana").rows.join() === "EXPIRED QUOTE_EXPIRED,CONFIRMED" && handed("solana") === 1, [end, truth("solana")]];
  });
  await story("solana", "it takes that long every time: then it was not sent, and it doesn't go on for ever", async () => {
    const page = new Page();
    page.wallet = () => sleep(95_000);
    const end = await page.slide();
    return [!end.ok && page.signed === 2 && isOver("solana", 0) && handed("solana") === 0 && page.device.kept.size === 0, [end, truth("solana")]];
  });
  await story("robinhood", "it can't pay the network: known before it is signed", async () => {
    net.robinhood.native.clear();
    const page = new Page();
    const end = await page.slide({ on: "robinhood" });
    return [!end.ok && end.error === "CANT_PAY_NETWORK" && page.signed === 0 && isOver("robinhood", 0), [end, truth("robinhood")]];
  });

  section("the page is closed");
  for (const on of BOTH) {
    const moments = upTo(plain[on].did);
    await each(on, `${name[on]}: at any moment, and opened again: it is seen to its end, and they are told which`, moments, async (n) => {
      const first = new Page();
      first.closes = n;
      void first.slide({ on });
      await sleep(20_000);
      const kept = first.device.kept.size;
      const page = new Page(first.device);
      page.takeUp();
      await sleep(20 * MIN);
      const { arrived } = truth(on);
      const told = kept === 0 ? page.news.length === 0 : page.news.length === 1 && (arrived === 5 ? SENT : NOT_SENT).test(page.news[0]);
      return [agrees(on) && told && page.device.kept.size === 0 && page.signed === 0, [truth(on), page.news, kept]];
    });
    await each(on, `${name[on]}: at any moment, and the same is slid again: one transfer`, moments, async (n) => {
      const first = new Page();
      first.closes = n;
      void first.slide({ on });
      await sleep(4_000);
      if (first.device.kept.size === 0) return [true]; // it had ended, and the same again is another wish
      const page = new Page(first.device);
      page.takeUp();
      const end = await page.slide({ on });
      await sleep(20 * MIN);
      return [end.ok && isOver(on, 5) && page.news.length === 0, [end, truth(on), page.news]];
    });
    await each(on, `${name[on]}: at any moment, and nobody comes back: the server sees to it alone`, moments, async (n) => {
      const page = new Page();
      page.closes = n;
      void page.slide({ on });
      await sleep(20 * MIN);
      return [agrees(on), truth(on)];
    });
  }

  section("the process on the server dies");
  for (const on of BOTH) {
    const moments = upTo(plain[on].steps + 4);
    const pairs = moments.flatMap((n) => [[n], [n, n + 1], [n, n + 6]]);
    await each(on, `${name[on]}: before any step, and another one goes on: one transfer`, pairs, async (dies) => {
      server.dies = new Set(dies);
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(3 * MIN);
      await visit();
      const died = server.deaths > 0 || dies[0] > plain[on].steps;
      return [died && end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on), server.deaths]];
    });
    await each(on, `${name[on]}: before any step, with the page closed at that moment: the next visit brings it to its end`, moments, async (n) => {
      server.dies = new Set([n]);
      const page = new Page();
      server.died = () => (page.open = false);
      void page.slide({ on });
      await sleep(20 * MIN);
      await visit();
      await sleep(MIN);
      await visit();
      return [(server.deaths > 0 || n > plain[on].steps) && agrees(on), [truth(on), server.deaths]];
    });
  }

  section("two at once");
  for (const on of BOTH) {
    await each(on, `${name[on]}: the same on two devices within a second and a half: one transfer, and both are told of it`, upTo(60), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      if (seed % 3 === 0) net.solana.sameHashFor = 5_000;
      const pages = [new Page(), new Page()];
      const ends = await Promise.all(pages.map((page, i) => sleep(i * roll() * 1_500).then(() => page.slide({ on }))));
      return [ends.every((e) => e.ok) && new Set(ends.map((e) => e.ok && e.txId)).size === 1 && isOver(on, 5), [ends, truth(on)]];
    });
    await each(on, `${name[on]}: the same on two devices, however far apart: one transfer, and whoever finds it there already sends another by sliding again`, upTo(40), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      const pages = [new Page(), new Page()];
      const ends = await Promise.all(pages.map((page, i) => sleep(i * roll() * 12_000).then(() => page.slide({ on }))));
      const one = isOver(on, 5);
      if (ends.every((e) => e.ok)) return [one && new Set(ends.map((e) => e.ok && e.txId)).size === 1, [ends, truth(on)]];
      const again = await pages[1].slide({ on });
      return [one && ends[0].ok && isAsked(ends[1]) && pages[1].signed === 1 && again.ok && isOver(on, 10), [ends, again, truth(on)]];
    });
    await story(on, `${name[on]}: the same goes and arrives from the laptop while the phone's is being built, after the look for another: one transfer, and both are told of it`, async () => {
      const [phone, laptop] = [new Page(), new Page()];
      const node = net[on] as { answer: (method: string, params: unknown[]) => unknown };
      const { answer } = node;
      let there: CashOutResult | null = null;
      node.answer = async (method, params) => {
        if (method === (on === "solana" ? "getMultipleAccounts" : "eth_call")) {
          node.answer = answer;
          there = await laptop.slide({ on });
        }
        return answer.call(node, method, params);
      };
      const here = await phone.slide({ on });
      await sleep(MIN);
      return [there!.ok && here.ok && phone.signed === 1 && isOver(on, 5), [there, here, phone.signed, truth(on)]];
    });
    await each(on, `${name[on]}: two that differ: both go`, upTo(20), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      const ends = await Promise.all(["5000000", "7000000"].map((amountMicroUsd, i) => sleep(i * roll() * 800).then(() => new Page().slide({ on, amountMicroUsd }))));
      return [ends.every((e) => e.ok) && isOver(on, 12), [ends, truth(on)]];
    });
    await each(on, `${name[on]}: two that are more than there is: one goes, and nothing of the other`, upTo(20), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      const ends = await Promise.all(["60000000", "70000000"].map((amountMicroUsd, i) => sleep(i * roll() * 800).then(() => new Page().slide({ on, amountMicroUsd }))));
      const other = ends.find((e) => !e.ok) as Extract<CashOutResult, { ok: false }> | undefined;
      return [ends.filter((e) => e.ok).length === 1 && ["INSUFFICIENT_BALANCE", "INSUFFICIENT_CUSTODY_ON_CHAIN"].includes(other!.error) && isOver(on, ends[0].ok ? 60 : 70), [ends, truth(on)]];
    });
    await story(on, `${name[on]}: twice one after the other: two transfers`, async () => {
      const page = new Page();
      const ends = [await page.slide({ on }), await page.slide({ on })];
      return [ends.every((e) => e.ok) && isOver(on, 10) && page.signed === 2, [ends, truth(on)]];
    });
    await each(on, `${name[on]}: a slide while the first is on, at any moment of it: one transfer, signed once`, upTo(plain[on].did - 1), async (n) => {
      const page = new Page();
      let second: Promise<CashOutResult> | undefined;
      page.does = (k) => void (k === n && sleep(0).then(() => (second = page.slide({ on }))));
      const a = await page.slide({ on });
      const b = await second;
      return [a.ok && b?.ok === true && a.txId === b.txId && page.signed === 1 && isOver(on, 5), [a, b, truth(on)]];
    });
    await story(on, `${name[on]}: two tabs, and one is asleep over the first while the other begins a second: that one is not forgotten`, async () => {
      const asleep = new Page();
      const first = asleep.slide({ on });
      await until(() => truth(on).rows[0] === "SUBMITTED");
      asleep.wakes = Date.now() + 40_000;
      const tab = new Page(asleep.device);
      await tab.slide({ on });
      tab.line = (_, path) => (path.endsWith("/submit") ? "lost" : "ok");
      void tab.slide({ on });
      await sleep(10_000);
      tab.open = false;
      const end = await first;
      const next = new Page(asleep.device);
      next.takeUp();
      await sleep(2 * MIN);
      return [end.ok && tab.signed === 1 && isOver(on, 10) && next.news.length === 1 && SENT.test(next.news[0]) && next.device.kept.size === 0, [end, truth(on), next.news]];
    });
    await story(on, `${name[on]}: the first takes half a minute, and the other device signs nothing`, async () => {
      net.solana.lands = net.robinhood.mines = 30_000;
      const [a, b] = [new Page(), new Page()];
      const ends = await Promise.all([a.slide({ on }), sleep(8_000).then(() => b.slide({ on }))]);
      return [ends.every((e) => e.ok) && b.signed === 0 && isOver(on, 5), [ends, truth(on)]];
    });
    await each(on, `${name[on]}: one request or one hand-in, arriving twice at the same moment: one row, one transfer`, upTo(40), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      const built = await Promise.all([0, 1].map(() => build(on, { signFirst: true })));
      const signed = await handIn(on, built[0].payload!);
      const ends = await Promise.all([0, 1].map(async () => sleep(roll() * 200).then(() => serve(`/api/withdrawals/${built[0].withdrawalId}/submit`, signed))));
      await sleep(MIN);
      const one = built[0].withdrawalId === built[1].withdrawalId && built[0].payload === built[1].payload && db.rows("withdrawal").length === 1;
      return [one && ends.every((e) => e?.status === 200) && isOver(on, 5), [built, ends, truth(on)]];
    });
  }
  await each("solana", "a node that gives one blockhash out for so long: the second payment is not taken for the first", [3_000, 3_500, 4_000, 60_000], async (ms) => {
    net.solana.sameHashFor = ms;
    const page = new Page();
    const ends = [await page.slide(), await page.slide()];
    // For as long as the two would be one transaction, the second can't be made.
    return [ends[0].ok && (ends[1].ok || ms === 60_000) && isOver("solana", ends[1].ok ? 10 : 5) && page.device.kept.size === 0, [ends, truth("solana")]];
  });

  for (const on of BOTH) {
    await each(on, `${name[on]}: closed by one process just as another reserves its dollars: one of the two`, upTo(60), async (seed) => {
      const roll = dice(seed);
      await build(on, { signFirst: true });
      const w = row() as unknown as Parameters<typeof settlement.lockForWithdrawal>[0];
      server.jitter = () => roll() * 40;
      const [closed, taken] = await Promise.all([asServer(() => settlement.closeUnreserved(w.id, "EXPIRED", "TEST")), asServer(() => settlement.lockForWithdrawal(w))]);
      const t = truth(on);
      return [closed !== taken?.ok && t.held === (closed ? 0 : 5) && t.wrong.length === 0, [closed, taken, t]];
    });
    await each(on, `${name[on]}: handed in, twice, as its offer runs out, while others look at it: it goes, or nothing of it does`, upTo(60), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      const began = Date.now();
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const signed = await handIn(on, payload!);
      await sleep(began + 89_800 + roll() * 500 - Date.now());
      const path = `/api/withdrawals/${withdrawalId}`;
      const [a, , b] = await Promise.all([serve(`${path}/submit`, signed), watcher(), serve(`${path}/submit`, signed), visit(), serve(path)]);
      await sleep(3 * MIN);
      await visit();
      const no = [a, b].some((r) => (r?.body as Said).balanceReleased === true);
      return [agrees(on) && (!no || isOver(on, 0)), [a, b, truth(on)]];
    });
  }
  await story("robinhood", "a day later the same again is another one, though the first still waits", async () => {
    net.robinhood.mines = null;
    const first = new Page();
    await first.slide({ on: "robinhood" });
    first.open = false;
    await sleep(25 * 60 * MIN);
    const page = new Page();
    await page.slide({ on: "robinhood" });
    net.robinhood.mines = 2_000;
    await sleep(MIN);
    await visit();
    await sleep(MIN);
    return [page.signed === 1 && isOver("robinhood", 10), truth("robinhood")];
  });

  await story("robinhood", "a node counts one of theirs too many as it is signed, so its turn never comes: given back within half an hour, and it stays so", async () => {
    const evm = net.robinhood;
    const { answer } = evm;
    evm.answer = async (method, params) => {
      const said = await answer.call(evm, method, params);
      if (method !== "eth_getTransactionCount" || params[1] !== "pending") return said;
      evm.answer = answer;
      return { result: toHex(Number((said as { result: Hex }).result) + 1) };
    };
    const page = new Page();
    await page.slide({ on: "robinhood" });
    const times = await untilOver("robinhood", 8);
    const back = isOver("robinhood", 0);
    // And then something does have the turn before it.
    evm.byHand(evmKey.address, ELSEWHERE, 0n);
    await sleep(HOUR);
    await opens();
    await sleep(MIN);
    return [times <= 5 && back && isOver("robinhood", 0) && page.news.every((one) => NOT_SENT.test(one)) && page.device.heard.at(-1) === "not sent", [times, back, truth("robinhood"), page.news, page.device.heard]];
  });
  for (const on of EVM) {
    await each(on, `${name[on]}: the same on two devices at the same moment, and once more on each of them while it still waits: one transfer, and they are told that it is on its way`, [0, 1], async (which) => {
      net[on].mines = 6 * MIN;
      const pages = [new Page(), new Page()];
      const ends = await Promise.all(pages.map((page, i) => sleep(i * 5).then(() => page.slide({ on }))));
      await sleep(10_000);
      const again = await pages[which].slide({ on });
      const told = pages[which].news.length;
      await sleep(10 * MIN);
      await opens();
      await sleep(MIN);
      const one = isOver(on, 5);
      const third = await pages[which].slide({ on });
      await sleep(10 * MIN);
      await opens();
      await sleep(MIN);
      return [ends.every((end) => end.ok) && isWaiting(again) && told === 0 && one && third.ok && isOver(on, 10), [ends, again, told, one, third, truth(on)]];
    });
  }

  section("the same again, once it has arrived");
  for (const on of ALL) {
    await story(on, `${name[on]}: the app was closed since: they are told of it and nothing is signed, and the next slide sends another`, async () => {
      const device = new Device();
      const ends = [await new Page(device).slide({ on })];
      await sleep(10 * MIN);
      const page = new Page(device);
      ends.push(await page.slide({ on }));
      const asked = isAsked(ends[1]) && isOver(on, 5) && page.signed === 0 && device.kept.size === 0 && page.news.length === 0;
      const at = (db.rows("withdrawal")[0].createdAt as Date).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
      const says = text(ends[1])!.includes(` at ${at}. `);
      ends.push(await page.slide({ on }), await page.slide({ on }));
      return [asked && says && ends[2].ok && ends[3].ok && isOver(on, 15), [ends, at, truth(on), page.news]];
    });
  }
  for (const on of BOTH) {
    await each(on, `${name[on]}: for half an hour, and after that it is another one without a word`, [29 * MIN, 31 * MIN], async (ms) => {
      await new Page().slide({ on });
      await sleep((db.rows("withdrawal")[0].createdAt as Date).getTime() + ms - Date.now());
      const end = await new Page().slide({ on });
      return [ms < 30 * MIN ? isAsked(end) && isOver(on, 5) : end.ok && isOver(on, 10), [end, truth(on)]];
    });
    await story(on, `${name[on]}: two have arrived: told of both at once, and not once for each`, async () => {
      const first = new Page();
      const ends = [await first.slide({ on }), await first.slide({ on })];
      const page = new Page();
      ends.push(await page.slide({ on }), await page.slide({ on }));
      return [ends[0].ok && ends[1].ok && isAsked(ends[2]) && ends[3].ok && isOver(on, 15), [ends, truth(on)]];
    });
    await story(on, `${name[on]}: the screens get the same words from their hook`, async () => {
      await new Page().slide({ on });
      const page = new Page();
      const ends = [await page.slideByHook(on), await page.slideByHook(on)];
      return [isAsked(ends[0]) && ends[1].ok && isOver(on, 10), [ends, truth(on)]];
    });
    await story(on, `${name[on]}: and the hook says when the first one was made, by the server's clock, for a screen that has words of its own`, async () => {
      await new Page().slide({ on });
      await sleep(7 * MIN);
      const end = await new Page().slideByHook(on);
      return [!end.ok && end.error === "SENT_ALREADY" && end.at === (db.rows("withdrawal")[0].createdAt as Date).toISOString(), end];
    });
    await story(on, `${name[on]}: they have left that screen: the words come at the foot of the next one`, async () => {
      await new Page().slide({ on });
      const page = new Page();
      page.here = false;
      await page.slide({ on });
      const told = page.news.length === 1 && ASKED.test(page.news[0]) && isOver(on, 5) && page.signed === 0;
      // They may not have read it there.
      page.here = true;
      const ends = [await page.slide({ on }), await page.slide({ on })];
      return [told && isAsked(ends[0]) && ends[1].ok && page.signed === 1 && isOver(on, 10), [page.news, ends, truth(on)]];
    });
    await story(on, `${name[on]}: another amount, or another address: that is not the same`, async () => {
      await new Page().slide({ on });
      const page = new Page();
      const ends = [await page.slide({ on, amountMicroUsd: "5000001" }), await page.slide({ on, destination: on === "solana" ? Keypair.generate().publicKey.toBase58() : checksumAddress(ELSEWHERE as Hex) })];
      return [ends.every((e) => e.ok) && page.signed === 2, [ends, truth(on)]];
    });
  }
  await story("bsc", "the same is slid again, and no node can say what became of the first: nothing is sent, and that in words of its own, while another amount goes", async () => {
    await build("bsc");
    await sleep(MIN);
    net.bsc.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(3 * HOUR);
    const page = new Page();
    const end = await page.slide({ on: "bsc" });
    const signed = page.signed;
    const other = await page.slide({ on: "bsc", amountMicroUsd: "7000000" });
    const t = truth("bsc");
    return [!end.ok && end.error === "EARLIER_ONE_UNCLEAR" && signed === 0 && page.device.kept.size === 0 && other.ok && t.held === 5 && t.arrived === 7 && t.left === 7, [end, signed, other, t]];
  });

  section("the phone is locked over it");
  for (const on of BOTH) {
    const moments = upTo(plain[on].did);
    const locked = (n: number, ms: number) => {
      const page = new Page();
      page.does = (k) => void (k === n && (page.wakes = Date.now() + ms));
      return page;
    };
    await story(on, `${name[on]}: its requests get lost for ten seconds, and they do it on the laptop: the phone signs nothing`, async () => {
      const phone = new Page();
      const began = Date.now();
      phone.line = () => (Date.now() < began + 10_000 ? "lost" : "ok");
      const first = phone.slide({ on });
      await sleep(1_000);
      const ends = [await new Page().slide({ on }), await first];
      return [ends[0].ok && isAsked(ends[1]) && phone.signed === 0 && isOver(on, 5), [ends, truth(on)]];
    });
    const times = moments.flatMap((n) => [20_000, 80_000, 10 * MIN, 8 * 60 * MIN].map((ms) => ({ n, ms })));
    await each(on, `${name[on]}: and they do it on the laptop: one transfer, and the phone says that it is there when it wakes`, times, async ({ n, ms }) => {
      const phone = locked(n, ms);
      const first = phone.slide({ on });
      await sleep(1_000);
      const other = await new Page().slide({ on });
      const end = await first;
      await sleep(10 * MIN);
      // Hours later a phone that had nothing in the server's hands says that it sent nothing.
      const late = !end.ok && ms > 2 * MIN && !end.balanceReleased;
      return [other.ok && (end.ok || isAsked(end) || late) && isOver(on, 5) && phone.news.length === 0, [end, other, truth(on), phone.news]];
    });
    await each(on, `${name[on]}: and nobody does anything: nothing leaves hours after the slide that was not handed in`, times, async ({ n, ms }) => {
      const phone = locked(n, ms);
      const began = Date.now();
      const end = await phone.slide({ on });
      const sentAt = net[on].lastSent - began;
      await sleep(10 * MIN);
      return [end.ok === (truth(on).arrived === 5) && agrees(on) && sentAt < 5 * MIN && phone.news.length === 0, [end, truth(on), sentAt]];
    });
  }

  section("what Solana says");
  const turnedAway = { no: "Transaction simulation failed: Error processing Instruction 1: custom program error: 0x1" };
  const SOL = [
    ["the answer to the send gets lost", ["lost"]],
    ["it never gets there, twice", ["gone", "gone", "ok"]],
    ["the node is too busy, twice", ["busy", "busy", "ok"]],
    ["it is turned away once", [turnedAway, "ok"]],
    ["it has it already, and says so", ["lost", "ok"]],
  ] as [string, Sending[]][];
  for (const [what, sends] of SOL) {
    await story("solana", `${what}: one transfer`, async () => {
      net.solana.sends = sends;
      const page = new Page();
      const end = await page.slide();
      return [end.ok && isOver("solana", 5) && page.signed === 1, [end, truth("solana")]];
    });
  }
  for (const on of BOTH) {
    await each(on, `${name[on]}: no node answers for a moment, from any question on: it goes, or nothing of it does`, [0, ...upTo(8)], async (n) => {
      const page = new Page();
      void until(() => net[on].asked.length >= n).then(async () => {
        net[on].down = true;
        await sleep(12_000);
        net[on].down = false;
      });
      const end = await page.slide({ on });
      // As it is built, it is asked again. Filled in for the wallet on EVM, it is not.
      return [isOver(on, end.ok ? 5 : 0) && (end.ok || (on !== "solana" && n > 0)), [end, truth(on)]];
    });
    await story(on, `${name[on]}: no node answers while it is built, for minutes: it ends, and nothing is held`, async () => {
      net[on].down = true;
      const page = new Page();
      const end = await page.slide({ on });
      return [!end.ok && end.error === "CUSTODY_UNREADABLE" && page.signed === 0 && isOver(on, 0) && page.device.kept.size === 0, [end, truth(on)]];
    });
  }
  await story("solana", "an earlier one came to nothing, nobody has looked, and its dollars are needed: they are free", async () => {
    net.solana.sends = ["gone"];
    const first = new Page();
    void first.slide({ amountMicroUsd: "60000000" });
    await until(() => truth("solana").rows[0] === "SUBMITTED");
    first.open = false;
    await sleep(60 * MIN);
    const held = truth("solana").held;
    net.solana.sends = ["ok"];
    const end = await new Page().slide({ amountMicroUsd: "70000000" });
    return [held === 60 && end.ok && isOver("solana", 70), [held, end, truth("solana")]];
  });
  for (const on of BOTH) {
    await story(on, `${name[on]}: it came to nothing, nobody has looked, and the same is slid on another device: a new one goes`, async () => {
      net[on].sends = ["gone"];
      const first = new Page();
      void first.slide({ on });
      await until(() => truth(on).rows[0] === "SUBMITTED");
      first.open = false;
      await sleep(3 * MIN);
      // The wallet has sent something else since, and so that one can't go any more.
      if (on !== "solana") net[on].byHand(evmKey.address, ELSEWHERE, 0n);
      await sleep(on === "solana" ? MIN : 13 * MIN);
      net[on].sends = ["ok"];
      const end = await new Page().slide({ on });
      return [end.ok && isOver(on, 5) && row(1).state === "CONFIRMED" && row().state === "FAILED", [end, truth(on)]];
    });
  }
  for (const on of BOTH) {
    await story(on, `${name[on]}: an earlier one is open, and no node answers for ten seconds: asked until that one is known, and then it goes`, async () => {
      await build(on);
      await sleep(16 * MIN);
      await visit();
      await sleep(4 * MIN);
      net[on].down = true;
      void sleep(10_000).then(() => (net[on].down = false));
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && page.signed === 1 && isOver(on, 5), [end, truth(on)]];
    });
  }
  await story("solana", "a node that takes a minute for each answer: whoever asks is answered in seconds all the same", async () => {
    net.solana.lands = null;
    const page = new Page();
    void page.slide();
    await until(() => truth("solana").rows[0] === "SUBMITTED");
    page.open = false;
    await sleep(1_000);
    server.slow = 30_000;
    const took: number[] = [];
    for (const ask of [() => serve(`/api/withdrawals/${row().id}`), () => build("solana", { signFirst: true })]) {
      const began = Date.now();
      await ask();
      took.push(Date.now() - began);
    }
    return [took.every((ms) => ms < 8_000), took];
  });
  await story("solana", "it is seen in a block that the chain then leaves: not sent", async () => {
    net.solana.lands = null;
    net.solana.ghost = 20_000;
    const page = new Page();
    const end = await page.slide();
    return [!end.ok && end.balanceReleased === true && isOver("solana", 0), [end, truth("solana")]];
  });
  await story("solana", "turned away: not sent, held for the minute in which it could still land, and then free", async () => {
    net.solana.sends = [turnedAway];
    const page = new Page();
    const end = await page.slide();
    const { held, rows } = truth("solana");
    await sleep(2 * MIN);
    const said = !end.ok && end.error === "BROADCAST_REJECTED" && end.balanceReleased === false;
    return [said && held === 5 && rows[0] === "SUBMITTED" && isOver("solana", 0) && row().failureCode === "TX_DROPPED" && page.news.length === 0 && page.device.kept.size === 0, [end, held, truth("solana"), page.news]];
  });
  await story("solana", "turned away, and passed on all the same: they are told that it went", async () => {
    net.solana.sends = [{ passedOn: turnedAway.no }];
    const page = new Page();
    const end = await page.slide();
    await sleep(2 * MIN);
    return [!end.ok && isOver("solana", 5) && page.news.length === 1 && SENT.test(page.news[0]), [end, truth("solana"), page.news]];
  });
  await story("solana", "turned away, and slid again at once: the same bytes, and one transfer", async () => {
    net.solana.sends = [turnedAway, turnedAway, "ok"];
    const page = new Page();
    const ends = [await page.slide(), await page.slide()];
    await sleep(2 * MIN);
    return [!ends[0].ok && ends[1].ok && page.signed === 1 && isOver("solana", 5) && page.news.length === 0, [ends, truth("solana"), page.news]];
  });
  await story("solana", "turned away, and slid again when that one was dead: a new one goes", async () => {
    net.solana.sends = [turnedAway, turnedAway, "ok"];
    const first = new Page();
    const ends = [await first.slide()];
    first.open = false;
    await sleep(3 * MIN);
    const page = new Page(first.device);
    ends.push(await page.slide());
    return [!ends[0].ok && ends[1].ok && page.signed === 1 && isOver("solana", 5) && page.device.kept.size === 0, [ends, truth("solana")]];
  });
  await story("solana", "no block takes it in: known, and said, within the slide", async () => {
    net.solana.lands = null;
    const page = new Page();
    const end = await page.slide();
    return [!end.ok && end.balanceReleased === true && isOver("solana", 0) && page.device.kept.size === 0, [end, truth("solana")]];
  });
  await story("solana", "it is in a block and failed there: not sent, and free at once", async () => {
    net.solana.fails = { InstructionError: [1, { Custom: 1 }] };
    const page = new Page();
    const end = await page.slide();
    return [!end.ok && end.balanceReleased === true && isOver("solana", 0) && row().failureCode === "TX_REVERTED", [end, truth("solana")]];
  });
  await story("solana", "sent, and then no node answers for five minutes: on its way, and booked afterwards without a word", async () => {
    const page = new Page();
    const slide = page.slide();
    await until(() => net.solana.sent.size > 0);
    await sleep(50);
    net.solana.down = true;
    const end = await slide;
    const meanwhile = truth("solana");
    await sleep(3 * MIN);
    net.solana.down = false;
    await sleep(10 * MIN);
    return [end.ok && meanwhile.held === 5 && isOver("solana", 5) && page.news.length === 0 && page.device.kept.size === 0, [end, meanwhile, truth("solana"), page.news]];
  });
  await story("solana", "it never got there, and no node answers for five minutes: nothing is given back unseen, and they are told", async () => {
    net.solana.sends = ["gone"];
    const page = new Page();
    page.wallet = async () => void sleep(400).then(() => (net.solana.down = true));
    const end = await page.slide();
    const meanwhile = truth("solana");
    await sleep(3 * MIN);
    net.solana.down = false;
    await sleep(10 * MIN);
    return [end.ok && meanwhile.held === 5 && isOver("solana", 0) && page.news.length === 1 && NOT_SENT.test(page.news[0]), [end, meanwhile, truth("solana"), page.news]];
  });
  await story("solana", "a node whose records are gone finds nothing of it, and nothing is given back on that", async () => {
    net.solana.silent = true;
    const page = new Page();
    await page.slide();
    await sleep(5 * MIN);
    await visit();
    const meanwhile = truth("solana");
    net.solana.silent = false;
    await visit();
    return [meanwhile.held === 5 && meanwhile.arrived === 5 && meanwhile.rows[0] === "SUBMITTED" && isOver("solana", 5), [meanwhile, truth("solana")]];
  });

  section("what the EVM networks say");
  const poor = { no: "insufficient funds for gas * price + value: balance 0, tx cost 1" };
  const dear = { no: "max fee per gas less than block base fee: maxFeePerGas: 1, baseFee: 2" };
  for (const on of EVM) {
    const evm = () => net[on];
    const ways: [string, Sending[]][] = [
      ["the answer to the send gets lost", ["lost"]],
      ["it never gets there, twice", ["gone", "gone", "ok"]],
      ["the node is too busy to read it, for a while", ["busy", "busy", "busy", "busy", "ok"]],
      ["the node passes it on and says it has it already", [{ passedOn: "already known" }]],
    ];
    for (const [what, sends] of ways) {
      await story(on, `${name[on]}: ${what}: one transfer`, async () => {
        evm().sends = sends;
        const page = new Page();
        const end = await page.slide({ on });
        return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
      });
    }
    await story(on, `${name[on]}: a no from a node that has passed it on: it goes`, async () => {
      evm().sends = [{ passedOn: poor.no }];
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5), [end, truth(on)]];
    });
    await story(on, `${name[on]}: a no though it has passed it on, and by the second try it is in a block that nobody shows yet: it goes`, async () => {
      evm().sends = [{ passedOn: poor.no }, poor];
      evm().mines = Math.max(1_000, evm().is.blockMs);
      evm().shows = 6_000;
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await story(on, `${name[on]}: a no though it has passed it on, and nobody says whether it is known there: it goes`, async () => {
      evm().sends = [{ passedOn: poor.no }, poor];
      evm().mines = Math.max(6_000, evm().is.blockMs);
      const { answer } = evm();
      evm().answer = async (method, params) => (method === "eth_getTransactionByHash" ? "drop" : answer.call(evm(), method, params));
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await each(on, `${name[on]}: whoever answers is a hundred seconds behind the one that takes it, or only for what is in blocks: that its turn is over there is not a no`, ["", "pending"], async (upToDate) => {
      evm().behind = (_, tag) => (tag === upToDate ? 0 : 100_000);
      const page = new Page();
      await page.slide({ on });
      await sleep(5 * MIN);
      return [isOver(on, 5) && page.signed === 1 && page.device.heard.at(-1) === "sent", [truth(on), page.device.heard]];
    });
    await story(on, `${name[on]}: turned away again and again while the first try waits in the network: it goes`, async () => {
      evm().sends = ["lost", poor];
      evm().mines = 3 * MIN;
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(5 * MIN);
      return [end.ok && isOver(on, 5) && page.news.length === 0, [end, truth(on), page.news]];
    });
    await story(on, `${name[on]}: its receipt comes fifty seconds after the transaction: it is not taken for lost`, async () => {
      evm().receipts = 50_000;
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(2 * MIN);
      return [end.ok && isOver(on, 5), [end, truth(on)]];
    });
    await story(on, `${name[on]}: a clear no, and the network shows nothing of what it has until that is in a block: it knows it when it is sent again, and it goes`, async () => {
      evm().hides = true;
      evm().mines = Math.max(6_000, evm().is.blockMs);
      evm().sends = [{ passedOn: poor.no }, { passedOn: "already known" }];
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await story(on, `${name[on]}: a clear no from a machine that is a little behind, and the next one takes it: it goes`, async () => {
      evm().sends = [poor, "ok"];
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await story(on, `${name[on]}: a clear no: not sent, free at once, and why`, async () => {
      evm().sends = [poor];
      const page = new Page();
      const end = await page.slide({ on });
      return [!end.ok && end.error === "CANT_PAY_NETWORK" && end.balanceReleased === true && isOver(on, 0) && page.device.kept.size === 0 && page.signed === 1, [end, truth(on)]];
    });
    // So say geth, Erigon and Nethermind.
    const has = ["already known", "existing tx with same hash", "existing txn with same hash", "AlreadyKnown"];
    const full = ["txpool is full", "pending sub-pool is full", "fee too low", "out of capacity", "FeeTooLow, EffectivePriorityFeePerGas too low 0 < 1", "transaction gas price below minimum: gas tip cap 0, minimum needed 1"];
    const words = [...has.flatMap((no) => [["lost", no], ["ok", no]] as const), ...full.map((no) => ["ok", no] as const)];
    await each(on, `${name[on]}: one node has it and doesn't show it, the others have no room for it or say that they know it, each kind in its own words, and a block takes it after three quarters of an hour: on its way until then, and once`, words, async ([first, no]) => {
      Object.assign(evm(), { sends: [first, { no }], hides: true, mines: 45 * MIN });
      const end = await new Page().slide({ on });
      let held = true;
      for (let i = 0; i < 13; i++) {
        await sleep(3 * MIN);
        await opens();
        held &&= truth(on).held === 5;
      }
      await sleep(6 * MIN);
      await opens();
      await sleep(MIN);
      return [end.ok && held && isOver(on, 5), [end, held, truth(on)]];
    });
    await story(on, `${name[on]}: what the network asks goes up by a quarter as it is signed, and stays there: it goes all the same`, async () => {
      evm().baseFee = 1_000_000_000n;
      const page = new Page();
      page.wallet = async () => void (evm().baseFee = 1_250_000_000n);
      const end = await page.slide({ on });
      return [end.ok && page.signed === 1 && isOver(on, 5), [end, page.signed, truth(on)]];
    });
    await story(on, `${name[on]}: another of theirs takes its turn while it is signed: a new one in the same slide`, async () => {
      const page = new Page();
      page.wallet = async () => {
        if (page.signed > 0) return;
        evm().byHand(evmKey.address, ELSEWHERE, 1n);
        await sleep(3_000);
      };
      const end = await page.slide({ on });
      // The first is not handed over a second time: nothing would come of it.
      const once = handed(on) === 2 || on === "ethereum";
      return [end.ok && page.signed === 2 && once && isOver(on, 5) && truth(on).rows.join() === "FAILED BROADCAST_REJECTED,CONFIRMED", [end, handed(on), truth(on)]];
    });
    await story(on, `${name[on]}: the network gets dearer while it is signed: a new one in the same slide`, async () => {
      const page = new Page();
      page.wallet = async () => void (evm().baseFee = 5_000_000_000n);
      const end = await page.slide({ on });
      return [end.ok && page.signed === 2 && isOver(on, 5), [end, truth(on)]];
    });
    await story(on, `${name[on]}: turned away for a minute after a first try that nobody answered: they are told within the slide, it isn't sent any more, and its dollars are free after a quarter of an hour`, async () => {
      evm().sends = ["gone", poor];
      const page = new Page();
      const began = Date.now();
      const end = await page.slide({ on });
      const [took, sent] = [Date.now() - began, handed(on)];
      const other = await new Page().slide({ on });
      await sleep(13 * MIN);
      const meanwhile = truth(on);
      await sleep(3 * MIN);
      const free = isOver(on, 0) && row().failureCode === "BROADCAST_REJECTED" && handed(on) === sent && page.news.length === 0;
      evm().sends = ["ok"];
      const next = await page.slide({ on });
      const told = [end, other].every((e) => !e.ok && e.error === "NOT_SENT" && e.balanceReleased === false);
      return [told && took < 90_000 && meanwhile.held === 5 && meanwhile.rows.length === 1 && free && next.ok && isOver(on, 5), [end, took, other, sent, meanwhile, truth(on), page.news, next]];
    });
    const FIRSTS = [
      { first: "a node takes it", sends: ["ok"], has: true },
      { first: "a node takes it, and the answer gets lost", sends: ["lost"] },
      { first: "it gets there at the second try", sends: ["gone", "ok"], has: true },
      { first: "it is passed on behind an error that says nothing", sends: [{ passedOn: "internal error" }, { no: "internal error" }] },
    ] as { first: string; sends: Sending[]; has?: true }[];
    await each(on, `${name[on]}: a node has it, or may have it, and from then on everybody turns it away, until a block takes it after four minutes: it goes, and nothing is given back before`, FIRSTS.flatMap((one) => [dear, poor].map((no) => ({ ...one, no }))), async ({ sends, has, no }) => {
      Object.assign(evm(), { hides: true, mines: 4 * MIN, sends: [...sends, no] });
      const page = new Page();
      const end = await page.slide({ on });
      const sent = end.ok && page.news.length === 0;
      await sleep(10 * MIN);
      // Where a node has had it, a no for its fee is no reason to say that it didn't go.
      return [isOver(on, 5) && page.signed === 1 && page.device.heard.at(-1) === "sent" && (!has || no !== dear || sent), [end, truth(on), page.device.heard]];
    });
    await each(on, `${name[on]}: a node has taken it, and then the fee is too high for so long: it is sent again at every look, nothing is given back, and it goes`, [25 * MIN, 5 * HOUR], async (ms) => {
      Object.assign(evm(), { hides: true, mines: ms, sends: ["ok", dear] });
      const page = new Page();
      const end = await page.slide({ on });
      let least = Infinity;
      for (const until = Date.now() + ms - 10 * MIN; Date.now() < until; await sleep(5 * MIN)) {
        const before = handed(on);
        await opens();
        await sleep(20_000);
        least = Math.min(least, handed(on) - before);
      }
      const meanwhile = truth(on);
      await sleep(15 * MIN);
      await opens();
      return [end.ok && least > 0 && meanwhile.held === 5 && isOver(on, 5) && page.news.length === 0, [end, least, meanwhile, truth(on), page.news]];
    });
    await story(on, `${name[on]}: the same, and the word that a node has it comes after the page was answered: it counts all the same`, async () => {
      Object.assign(evm(), { hides: true, mines: 2 * HOUR, sends: ["ok", dear] });
      const { answer } = evm();
      let tries = 0;
      evm().answer = async (method, params) => {
        if (method !== "eth_sendRawTransaction" || ++tries > 2) return answer.call(evm(), method, params);
        // The first gets lost after nine seconds, and the second takes four.
        await sleep(tries === 1 ? 9_000 : 4_000);
        return tries === 1 ? "drop" : answer.call(evm(), method, params);
      };
      const page = new Page();
      await page.slide({ on });
      for (let n = 0; n < 12; n++) {
        await sleep(10 * MIN);
        await opens();
      }
      const t = truth(on);
      await sleep(5 * MIN);
      await opens();
      return [t.free === 95 && isOver(on, 5), [t, truth(on), page.device.heard]];
    });
    await story(on, `${name[on]}: a node shows it only while nobody sends it any more: it can arrive after all, and it does`, async () => {
      Object.assign(evm(), { hides: true, mines: 20 * MIN, sends: ["lost", dear] });
      const page = new Page();
      const end = await page.slide({ on });
      const sent = handed(on);
      await sleep(3 * MIN);
      const quiet = handed(on) === sent;
      evm().hides = false;
      await opens();
      await sleep(20_000);
      evm().hides = true;
      await sleep(25 * MIN);
      return [!end.ok && end.balanceReleased === false && quiet && handed(on) > sent && isOver(on, 5) && page.device.heard.at(-1) === "sent", [end, quiet, sent, handed(on), truth(on), page.device.heard]];
    });
    await each(on, `${name[on]}: errors that say nothing for so long, one clear no, and errors again: the one is no reason to give anything back, and a block takes it after six minutes`, [75_000, 95_000, 130_000], async (ms) => {
      Object.assign(evm(), { hides: true, mines: 6 * MIN, sends: [{ passedOn: "internal error" }, { no: "internal error" }] });
      const { answer } = evm();
      const began = Date.now();
      let said = false;
      evm().answer = async (method, params) => {
        if (method !== "eth_sendRawTransaction" || said || Date.now() < began + ms) return answer.call(evm(), method, params);
        said = true;
        return { error: { code: -32_000, message: poor.no } };
      };
      const page = new Page();
      await page.slide({ on });
      await sleep(15 * MIN);
      return [said && isOver(on, 5) && page.signed === 1 && page.news.length === 0, [said, truth(on), page.news]];
    });
    await story(on, `${name[on]}: a node turns it away and shows it all the same, only then. After that its fee is too low for twenty-five minutes: nothing is given back, and it goes`, async () => {
      Object.assign(evm(), { mines: 25 * MIN, sends: [{ passedOn: poor.no }, dear] });
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      await submit(withdrawalId, await handIn(on, payload!));
      evm().hides = true;
      for (let n = 0; n < 23; n++) {
        await sleep(MIN);
        await opens();
      }
      const { held } = truth(on);
      await sleep(4 * MIN);
      await opens();
      return [held === 5 && isOver(on, 5), [held, truth(on)]];
    });
    await story(on, `${name[on]}: nobody takes it any more, and a minute before its dollars would come back a node shows it: that counts from anew, and it goes`, async () => {
      Object.assign(evm(), { hides: true, mines: 28 * MIN, sends: ["lost", poor] });
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(13 * MIN - 20_000);
      evm().hides = false;
      await opens();
      evm().hides = true;
      for (let n = 0; n < 13; n++) {
        await sleep(MIN);
        await opens();
      }
      const { held } = truth(on);
      await sleep(4 * MIN);
      await opens();
      return [!end.ok && end.balanceReleased === false && held === 5 && isOver(on, 5), [end, held, truth(on)]];
    });
    await story(on, `${name[on]}: nobody takes it any more, its quarter of an hour is over, and two look at once: one machine is slow to say that it doesn't know it, and the next one shows it. Nothing is given back, and it goes`, async () => {
      Object.assign(evm(), { hides: true, mines: null, sends: ["lost", poor] });
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      await submit(withdrawalId, await handIn(on, payload!));
      for (let n = 0; n < 10; n++) {
        await sleep(12_000);
        await visit();
      }
      await sleep(14 * MIN);
      const before = truth(on).held;
      const { answer } = evm();
      let asked = 0;
      evm().answer = async (method, params) => {
        if (method !== "eth_getTransactionByHash" || ++asked > 2) return answer.call(evm(), method, params);
        if (asked === 1) return sleep(3_000).then(() => ({ result: null }));
        evm().hides = false;
        const shown = await answer.call(evm(), method, params);
        evm().hides = true;
        return shown;
      };
      await Promise.all([opens(), opens()]);
      const after = truth(on).held;
      Object.assign(evm(), { answer, mines: 2_000 });
      await sleep(MIN);
      await opens();
      return [before === 5 && asked >= 2 && after === 5 && isOver(on, 5), [before, asked, after, truth(on)]];
    });
    await story(on, `${name[on]}: nobody takes it any more, and then no node answers for an hour: the same slid again hears that it can't be said now, and not once more that it is back in a quarter of an hour`, async () => {
      Object.assign(evm(), { hides: true, mines: null, sends: ["lost", poor] });
      const page = new Page();
      const end = await page.slide({ on });
      page.open = false;
      const { answer } = evm();
      evm().answer = async (method, params) => (["eth_getTransactionCount", "eth_getTransactionReceipt", "eth_getTransactionByHash"].includes(method) ? "drop" : answer.call(evm(), method, params));
      await sleep(5 * MIN);
      const soon = await new Page().slide({ on });
      await sleep(HOUR);
      const late = await new Page().slide({ on });
      evm().answer = answer;
      await sleep(MIN);
      await opens();
      return [!end.ok && !soon.ok && soon.error === "NOT_SENT" && soon.balanceReleased === false && !late.ok && late.error === "EARLIER_ONE_UNCLEAR" && isOver(on, 0), [end, soon, late, truth(on)]];
    });
    await story(on, `${name[on]}: errors that say nothing, one clear no early on, and errors again, until a block takes it after two minutes: nobody is told that it didn't go`, async () => {
      Object.assign(evm(), { hides: true, mines: 2 * MIN, sends: [{ passedOn: "internal error" }, { no: "internal error" }] });
      const { answer } = evm();
      const began = Date.now();
      let said = false;
      evm().answer = async (method, params) => {
        if (method !== "eth_sendRawTransaction" || said || Date.now() < began + 10_000) return answer.call(evm(), method, params);
        said = true;
        return { error: { code: -32_000, message: poor.no } };
      };
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(5 * MIN);
      return [said && end.ok && isOver(on, 5) && page.device.heard.join() === "sent", [said, end, truth(on), page.device.heard]];
    });
    await story(on, `${name[on]}: errors that say nothing, and among them one try that nobody answers: it is sent again for three minutes after that one, and then no more`, async () => {
      Object.assign(evm(), { hides: true, mines: null, sends: [{ no: "internal error" }] });
      const { answer } = evm();
      const began = Date.now();
      let [lost, last] = [0, 0];
      evm().answer = async (method, params) => {
        if (method !== "eth_sendRawTransaction") return answer.call(evm(), method, params);
        last = Date.now() - began;
        if (lost > 0 || last < 100_000) return answer.call(evm(), method, params);
        lost = last;
        return "drop";
      };
      const page = new Page();
      await page.slide({ on });
      for (let n = 0; n < 30; n++) {
        await sleep(15_000);
        await opens();
      }
      return [lost > 0 && last - lost > 3 * MIN && last - lost < 4 * MIN, [lost, last, truth(on)]];
    });
    await story(on, `${name[on]}: a node has taken it. Then they can't pay for a moment, for twenty minutes its fee is too low, and they can't pay for a moment again: it is still sent, and it goes`, async () => {
      Object.assign(evm(), { hides: true, mines: 50 * MIN, sends: ["ok", dear] });
      const { answer } = evm();
      const began = Date.now();
      const moments = [20_000, 20 * MIN];
      evm().answer = async (method, params) => {
        if (method !== "eth_sendRawTransaction" || Date.now() - began < (moments[0] ?? Infinity)) return answer.call(evm(), method, params);
        moments.shift();
        return { error: { code: -32_000, message: poor.no } };
      };
      const page = new Page();
      const end = await page.slide({ on });
      for (let n = 0; n < 50; n++) {
        await sleep(MIN);
        await opens();
      }
      return [end.ok && moments.length === 0 && isOver(on, 5) && page.news.length === 0, [end, moments, truth(on), page.news]];
    });
    await story(on, `${name[on]}: a node takes it, and twice somebody else writes on the row just before that is written down: it is, all the same`, async () => {
      Object.assign(evm(), { hides: true, mines: null });
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const signed = await handIn(on, payload!);
      const stands = () => JSON.parse(String(row().payload)) as { taken?: true };
      let times = 0;
      // Before each statement: so between its reading and its writing as well.
      server.jitter = () => {
        if (evm().txs.length > 0 && !stands().taken && times < 4) row().payload = JSON.stringify({ ...stands(), looked: { early: [String(++times)] } });
        return 0;
      };
      await submit(withdrawalId, signed);
      server.jitter = () => 0;
      return [times === 4 && stands().taken === true, [times, row().payload]];
    });
    await story(on, `${name[on]}: nobody has ever taken it, and the last of many errors that say nothing has passed it on: a quarter of an hour is counted from then`, async () => {
      Object.assign(evm(), { hides: true, mines: 12 * MIN, sends: [{ passedOn: "internal error" }] });
      const { answer } = evm();
      evm().answer = (method, params) => {
        // Only the last one stays with anybody.
        if (method === "eth_sendRawTransaction") evm().txs = [];
        return answer.call(evm(), method, params);
      };
      const page = new Page();
      await page.slide({ on });
      let n = 0;
      for (let before = 0; before < handed(on) && n < 40; n++) {
        before = handed(on);
        await sleep(30_000);
        await opens();
      }
      const least = [];
      for (let m = 0; m < 20; m++) {
        await sleep(MIN);
        await opens();
        least.push(truth(on).free);
      }
      return [n < 40 && Math.max(...least) === 95 && isOver(on, 5), [n, least, truth(on), page.device.heard]];
    });
    await each(on, `${name[on]}: every node is too busy to read it, also when it is sent once more, and after that they turn it away for a minute: nobody has ever had it, so it is free after that minute`, [3, 6], async (times) => {
      evm().sends = [...Array.from({ length: times }, () => "busy" as const), poor];
      const page = new Page();
      const end = await page.slide({ on });
      // With the longer of them the page has stopped waiting before the minute is over.
      const soon = !end.ok && end.balanceReleased === true && page.device.heard.join() === "not sent";
      for (let n = 0; n < 4; n++) {
        await sleep(12_000);
        await opens();
      }
      return [(soon || times > 3) && isOver(on, 0), [end, truth(on), page.device.heard]];
    });
    const turnedAwayFrom = async () => {
      for (let n = 0; n < 10; n++) {
        await sleep(12_000);
        await visit();
      }
      await sleep(20 * MIN);
      await opens();
    };
    await each(on, `${name[on]}: a node takes it, the process ends before any step around that, and from then on everybody turns it away, until a block takes it after four minutes: nothing is given back`, upTo(40), async (n) => {
      Object.assign(evm(), { hides: true, mines: 4 * MIN, sends: ["ok", poor] });
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const signed = await handIn(on, payload!);
      server.dies = new Set([server.steps + n]);
      await serve(`/api/withdrawals/${withdrawalId}/submit`, signed);
      server.dies = new Set();
      // A page that heard nothing hands the same in again.
      await sleep(3_000);
      await serve(`/api/withdrawals/${withdrawalId}/submit`, signed);
      await turnedAwayFrom();
      return [isOver(on, 5), [n, server.deaths, truth(on)]];
    });
    await each(on, `${name[on]}: the same in a later look, when nobody had read it before`, upTo(20), async (n) => {
      Object.assign(evm(), { hides: true, mines: 4 * MIN, sends: ["busy"] });
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      await serve(`/api/withdrawals/${withdrawalId}/submit`, await handIn(on, payload!));
      await sleep(MIN);
      evm().sends = ["ok", poor];
      server.dies = new Set([server.steps + n]);
      await visit();
      server.dies = new Set();
      await turnedAwayFrom();
      return [isOver(on, 5), [n, server.deaths, truth(on)]];
    });
    await each(on, `${name[on]}: many machines, each with a list of its own of what waits. The fee goes up for some minutes, and so many of ten keep it then while the others throw it off and turn it away: nothing is given back, and it goes`, [8, 5, 2].flatMap((keepers) => upTo(20).map((seed) => [keepers, seed])), async ([keepers, seed]) => {
      const roll = dice(seed * 100 + keepers);
      const machines = Array.from({ length: 8 }, () => roll() * 10 < keepers);
      const from = Date.now() + 3_000 + roll() * 8_000;
      const until = from + (3 + roll() * 7) * MIN;
      const { answer } = evm();
      evm().mines = null;
      evm().answer = (method, params) => {
        const off = Date.now() >= from && Date.now() < until && !machines[Math.floor(roll() * machines.length)];
        if (off && method === "eth_sendRawTransaction") return Promise.resolve({ error: { code: -32_000, message: "transaction underpriced" } });
        if (off && method === "eth_getTransactionByHash") return Promise.resolve({ result: null });
        return answer.call(evm(), method, params);
      };
      void sleep(until - Date.now()).then(() => (evm().mines = evm().is.blockMs));
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(15 * MIN);
      return [end.ok && isOver(on, 5) && page.signed === 1 && page.news.length === 0, [end, truth(on), page.news]];
    });
    await each(on, `${name[on]}: a slow no, while another look sends it again and it is taken: followed, and not given back`, upTo(24), async (n) => {
      server.slow = 1_500;
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      evm().sends = [poor, { ...poor, after: 7_500 }, "ok"];
      const handing = serve(`/api/withdrawals/${withdrawalId}/submit`, await handIn(on, payload!));
      await sleep(9_000 + n * 250);
      await visit();
      await handing;
      await sleep(3 * MIN);
      await visit();
      return [agrees(on), truth(on)];
    });
    await each(on, `${name[on]}: the same after a minute of them`, upTo(24), async (n) => {
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      evm().sends = ["gone", poor];
      await serve(`/api/withdrawals/${withdrawalId}/submit`, await handIn(on, payload!));
      await sleep(80_000);
      server.slow = 1_500;
      evm().sends = [{ ...poor, after: 7_500 }, "ok"];
      const looking = visit();
      await sleep(6_000 + n * 250);
      await visit();
      await looking;
      await sleep(20 * MIN);
      await visit();
      return [agrees(on), truth(on)];
    });
    await story(on, `${name[on]}: turned away for a while, and then taken: one transfer`, async () => {
      evm().sends = ["gone", poor, poor, poor, poor, "ok"];
      const page = new Page();
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await story(on, `${name[on]}: it failed in its block: not sent, and free at once`, async () => {
      evm().fails = true;
      const page = new Page();
      const end = await page.slide({ on });
      return [!end.ok && end.balanceReleased === true && isOver(on, 0) && row().failureCode === "TX_REVERTED", [end, truth(on)]];
    });
    await each(on, `${name[on]}: a node that counts it so long before it shows it: it is not taken for lost, and they are told in the end`, [20_000, 40_000, 5 * MIN, 20 * MIN], async (ms) => {
      evm().shows = ms;
      const page = new Page();
      const end = await page.slide({ on });
      const gaveBack = truth(on).free > 95;
      for (let n = 0; n < 9; n++) {
        await sleep(3 * MIN);
        await opens();
      }
      return [!gaveBack && isOver(on, 5) && truth(on).rows.length === 1 && page.device.heard.at(-1) === "sent" && (ms > MIN || end.ok), [end, truth(on), page.device.heard]];
    });
    await story(on, `${name[on]}: four minutes until a block takes it: on its way, and booked without a word`, async () => {
      evm().mines = 4 * MIN;
      const page = new Page();
      const end = await page.slide({ on });
      const meanwhile = truth(on);
      await sleep(10 * MIN);
      return [end.ok && meanwhile.held === 5 && isOver(on, 5) && page.news.length === 0 && page.device.kept.size === 0, [end, meanwhile, truth(on), page.news]];
    });
    await story(on, `${name[on]}: told that it is on its way, and slid again: the first arrives, and then a second`, async () => {
      evm().mines = 100_000;
      const page = new Page();
      const ends = [await page.slide({ on }), await page.slide({ on })];
      await sleep(10 * MIN);
      return [ends.every((e) => e.ok) && isOver(on, 10) && page.signed === 2 && page.news.length === 0, [ends, truth(on), page.news]];
    });
    await story(on, `${name[on]}: told that it is on its way, and slid again once it is there: they knew of that one, so a second goes without a word`, async () => {
      evm().mines = 100_000;
      const page = new Page();
      const ends = [await page.slide({ on })];
      await sleep(5 * MIN);
      const one = isOver(on, 5);
      ends.push(await page.slide({ on }));
      await sleep(10 * MIN);
      return [one && ends.every((e) => e.ok) && isOver(on, 10) && page.signed === 2 && page.news.length === 0, [ends, truth(on), page.news]];
    });
    await story(on, `${name[on]}: the same, and the app was closed in between: that they were told is kept on the device`, async () => {
      evm().mines = 100_000;
      const first = new Page();
      const ends = [await first.slide({ on })];
      first.open = false;
      await sleep(5 * MIN);
      const page = new Page(first.device);
      ends.push(await page.slide({ on }));
      await sleep(10 * MIN);
      return [ends.every((e) => e.ok) && isOver(on, 10) && first.signed === 1 && page.signed === 1 && page.news.length === 0, [ends, truth(on), page.news]];
    });
    const replace = async () => {
      // The network drops it, and the wallet sends something else in its turn.
      evm().mines = null;
      const page = new Page();
      const end = await page.slide({ on });
      evm().txs = [];
      evm().sends = [{ no: "nonce too low: next nonce 1, tx nonce 0" }];
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      evm().mines = 2_000;
      return { page, end };
    };
    await each(on, `${name[on]}: told that it is on its way, and slid again for a second one while it still waits for its block: they hear just that, as often as they slide, and nothing more goes. Once it is there, the next one goes without a word`, [6 * MIN, 8 * MIN, 20 * MIN], async (ms) => {
      evm().mines = ms;
      const page = new Page();
      const ends = [await page.slide({ on })];
      for (let n = 0; n < 2; n++) {
        await sleep(10_000);
        ends.push(await page.slide({ on }));
      }
      const meanwhile = truth(on);
      const one = page.signed === 1 && meanwhile.held === 5 && meanwhile.rows.length === 1;
      // The first of them is still looked after as it was.
      let handedIn = 0;
      page.line = (_, path) => ((handedIn += Number(path.endsWith("/submit"))), "ok");
      await sleep(30 * MIN);
      const there = handedIn > 0 && isOver(on, 5) && page.device.kept.size === 0 && page.news.length === 0;
      evm().mines = 2_000;
      ends.push(await page.slide({ on }));
      return [ends[0].ok && isWaiting(ends[1]) && isWaiting(ends[2]) && one && there && ends[3].ok && isOver(on, 10), [ends, meanwhile, handedIn, there, truth(on), page.news]];
    });
    await story(on, `${name[on]}: the same on a page that was opened since, which knows of the first only from the device. As soon as that one is there the next one goes, and nobody asks them whether they know of the first`, async () => {
      evm().mines = 6 * MIN;
      const first = new Page();
      const ends: CashOutResult[] = [await first.slide({ on })];
      first.open = false;
      await sleep(MIN);
      const page = new Page(first.device);
      ends.push(await page.slide({ on }));
      await until(() => page.device.kept.size === 0);
      const there = isOver(on, 5) && page.signed === 0 && page.news.length === 0;
      evm().mines = 2_000;
      ends.push(await page.slide({ on }));
      return [ends[0].ok && isWaiting(ends[1]) && there && ends[2].ok && isOver(on, 10), [ends, there, truth(on), page.news]];
    });
    await story(on, `${name[on]}: and the hook has a code of its own for it, beside the sentence`, async () => {
      evm().mines = 15 * MIN;
      const page = new Page();
      await page.slideByHook(on);
      const end = await page.slideByHook(on);
      return [!end.ok && end.error === "STILL_ON_ITS_WAY" && WAITS.test(end.detail ?? "") && end.at === undefined && end.balanceReleased === undefined, end];
    });
    await story(on, `${name[on]}: the same, and they have left that screen meanwhile: the words come at the foot of the next one`, async () => {
      evm().mines = 15 * MIN;
      const page = new Page();
      const first = await page.slide({ on });
      await sleep(10_000);
      const second = page.slide({ on });
      page.here = false;
      await second;
      await sleep(30 * MIN);
      return [first.ok && page.news.length === 1 && WAITS.test(page.news[0]) && page.signed === 1 && isOver(on, 5) && page.device.kept.size === 0, [first, page.news, truth(on)]];
    });
    await story(on, `${name[on]}: told that it is on its way, and by the next slide it has come to nothing: they hear that too, and the one that they slid now goes`, async () => {
      Object.assign(evm(), { mines: 2 * MIN, fails: true });
      const page = new Page();
      const first = await page.slide({ on });
      page.wakes = Date.now() + 5 * MIN;
      await sleep(4 * MIN);
      const nothing = truth(on).arrived === 0;
      Object.assign(evm(), { mines: 2_000, fails: false });
      const second = await page.slide({ on });
      await sleep(5 * MIN);
      return [first.ok && nothing && second.ok && isOver(on, 5) && truth(on).rows.length === 2 && page.news.length === 1 && NOT_SENT.test(page.news[0]), [first, second, truth(on), page.news]];
    });
    await story(on, `${name[on]}: told that it is on its way, slid again, and it comes to nothing before that one is answered: they hear that too, and the one that they slid now goes`, async () => {
      Object.assign(evm(), { mines: 2 * MIN, fails: true });
      const page = new Page();
      const first = await page.slide({ on });
      const slide = page.slide({ on });
      await until(() => evm().txs.some((t) => t.mined !== null));
      const waited = page.news.length === 0;
      Object.assign(evm(), { mines: 2_000, fails: false });
      const second = await slide;
      await sleep(5 * MIN);
      return [first.ok && waited && second.ok && isOver(on, 5) && truth(on).rows.length === 2 && page.news.length === 1 && NOT_SENT.test(page.news[0]), [first, waited, second, truth(on), page.news]];
    });
    await story(on, `${name[on]}: told that it is on its way, and at the next slide it can't arrive any more: that one is turned away, and later they hear of the first as well`, async () => {
      const { page, end } = await replace();
      const second = await page.slide({ on });
      const early = page.news.length;
      await sleep(40 * MIN);
      return [end.ok && !second.ok && second.balanceReleased === false && early === 0 && isOver(on, 0) && page.news.length === 1 && NOT_SENT.test(page.news[0]), [end, second, early, truth(on), page.news]];
    });
    await story(on, `${name[on]}: it waits on the network for twenty minutes, and the same is slid on another device meanwhile: it is that one`, async () => {
      evm().mines = 20 * MIN;
      const first = new Page();
      const ends = [await first.slide({ on })];
      first.open = false;
      await sleep(6 * MIN);
      const other = new Page();
      ends.push(await other.slide({ on }));
      const meanwhile = truth(on);
      await sleep(40 * MIN);
      return [ends.every((e) => e.ok) && other.signed === 0 && meanwhile.held === 5 && meanwhile.rows.length === 1 && isOver(on, 5) && other.news.length === 0, [ends, meanwhile, truth(on), other.news]];
    });
    await story(on, `${name[on]}: something else takes its turn on the network: it can't arrive any more, and they are told`, async () => {
      const { page, end } = await replace();
      await sleep(6 * MIN);
      // They slide it again on another device.
      const other = await new Page().slide({ on });
      await sleep(5 * MIN);
      const meanwhile = truth(on);
      await sleep(20 * MIN);
      const told = !other.ok && other.error === "NOT_SENT" && other.balanceReleased === false;
      return [end.ok && told && meanwhile.held === 5 && meanwhile.rows.length === 1 && isOver(on, 0) && row().failureCode === "TX_DROPPED" && page.news.length === 1 && NOT_SENT.test(page.news[0]), [end, other, meanwhile, truth(on), page.news]];
    });
    await story(on, `${name[on]}: the same right after the slide: they are told within it, its dollars are free after a quarter of an hour, and then it goes`, async () => {
      evm().mines = null;
      const page = new Page();
      const began = Date.now();
      const slide = page.slide({ on });
      await until(() => evm().txs.length > 0);
      evm().txs = [];
      evm().sends = [{ no: "nonce too low: next nonce 1, tx nonce 0" }, "ok"];
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      evm().mines = 1_000;
      const end = await slide;
      const took = Date.now() - began;
      const other = await new Page().slide({ on });
      const meanwhile = truth(on);
      await sleep(30 * MIN);
      const free = isOver(on, 0) && page.news.length === 0;
      const next = await page.slide({ on });
      const told = [end, other].every((e) => !e.ok && e.error === "NOT_SENT" && e.balanceReleased === false);
      return [told && took < 85_000 && meanwhile.held === 5 && meanwhile.rows.length === 1 && free && next.ok && isOver(on, 5), [end, took, other, meanwhile, truth(on), page.news, next]];
    });
    await story(on, `${name[on]}: no node answers for five minutes: held, and booked afterwards`, async () => {
      const page = new Page();
      const slide = page.slide({ on });
      await until(() => evm().sent.length > 0);
      await sleep(50);
      evm().down = true;
      const end = await slide;
      const meanwhile = truth(on);
      await sleep(4 * MIN);
      evm().down = false;
      await sleep(10 * MIN);
      return [end.ok && meanwhile.held === 5 && isOver(on, 5) && page.news.length === 0, [end, meanwhile, truth(on), page.news]];
    });
  }
  for (const on of EVM) {
    const evm = () => net[on];
    await each(on, `${name[on]}: passed on by a node that then says nothing but "internal error", and a block takes it after so long: it goes, once`, [6_000, 40_000, 5 * MIN], async (ms) => {
      evm().hides = true;
      evm().mines = Math.max(ms, evm().is.blockMs);
      evm().sends = [{ passedOn: "internal error" }, { no: "internal error" }];
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(10 * MIN);
      return [end.ok && isOver(on, 5) && page.signed === 1 && page.news.length === 0, [end, truth(on), page.news]];
    });
    await story(on, `${name[on]}: it says that for good, and has passed nothing on: held for a quarter of an hour after the last try, and then free`, async () => {
      evm().sends = [{ no: "internal error" }];
      const page = new Page();
      await page.slide({ on });
      await sleep(12 * MIN);
      const meanwhile = truth(on);
      await sleep(12 * MIN);
      return [meanwhile.held === 5 && isOver(on, 0) && page.device.heard.at(-1) === "not sent", [meanwhile, truth(on), page.device.heard]];
    });
    await each(on, `${name[on]}: a node has taken it, and from then on everybody has nothing but a no for it: they aren't told that it didn't go while that can still be wrong, and its dollars come back in the end`, ["internal error", poor.no], async (words) => {
      Object.assign(evm(), { hides: true, mines: null, sends: ["ok", { no: words }] });
      const page = new Page();
      const end = await page.slide({ on });
      await sleep(10 * MIN);
      // The same again on another device is that one, also where that is asked for just once.
      const asked = await build(on, { signFirst: true, idempotencyKey: "by-hand-2" });
      const other = new Page();
      const same = await other.slide({ on });
      const meanwhile = truth(on);
      evm().txs = [];
      for (let n = 0; n < 4; n++) {
        await sleep(10 * MIN);
        await opens();
      }
      return [end.ok && !asked.error && asked.withdrawalId === row().id && same.ok && other.signed === 0 && meanwhile.held === 5 && isOver(on, 0), [end, asked, same, meanwhile, truth(on)]];
    });
    await each(on, `${name[on]}: every question is answered by another machine, and some of them are 45 s behind: one transfer, and they are told of it`, upTo(30), async (seed) => {
      const roll = dice(seed);
      evm().hides = seed % 2 === 0;
      evm().behind = () => (roll() < 0.3 ? 45_000 : 0);
      const page = new Page();
      const ends = [await page.slide({ on })];
      await sleep(3 * MIN);
      return [ends[0].ok && isOver(on, 5) && truth(on).rows.length === 1 && page.news.length === 0, [ends, truth(on), page.news]];
    });

    // Only HyperEVM's node can't say what a wallet had sent by an old block, and shows few blocks at once.
    const most = on === "hyperevm" ? 80 : 4;
    const AFTER = [20 * MIN, 12 * HOUR, 5 * DAY, 30 * DAY];
    const WAYS = ["it arrived", "its turn went to another", "it failed in its block", "no node had taken it"] as const;
    await each(on, `${name[on]}: left alone once it was handed in, and the node finds no transaction by its id any more: it ends when they come back, the way it went`, AFTER.flatMap((ms) => WAYS.map((how) => ({ ms, how }))), async ({ ms, how }) => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      evm().is.ids = Math.ceil(HOUR / evm().is.blockMs);
      evm().fails = how === "it failed in its block";
      if (how === "its turn went to another" || how === "no node had taken it") evm().sends = ["gone"];
      await leftAlone(on);
      if (how === "its turn went to another") evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(ms);
      const held = truth(on).held;
      evm().fails = false;
      evm().sends = ["ok"];
      const arrived = how === "it arrived" || how === "no node had taken it";
      if (how === "it failed in its block" && ["base", "ethereum"].includes(on) && ms > HOUR) {
        // Its own block is found by the wallet's count, and there it stands. That it moved nothing only its receipt can say.
        const words = await forOperators(() => untilOver(on, 3));
        const meanwhile = truth(on).held;
        evm().is.ids = Infinity;
        await opens();
        return [held === 5 && meanwhile === 5 && words.length === 1 && words[0].includes(row().id) && isOver(on, 0) && row().failureCode === "TX_REVERTED", [held, meanwhile, words, truth(on)]];
      }
      const times = await untilOver(on, most);
      return [held === 5 && times > 0 && isOver(on, arrived ? 5 : 0) && truth(on).rows.length === 1, [held, times, truth(on)]];
    });
    if (on === "base" || on === "ethereum") {
      await story(on, `${name[on]}: it arrived, and a day later its node shows the block that it is in, and neither its receipt nor what it moved: held, until somebody shows that`, async () => {
        await leftAlone(on);
        await sleep(DAY);
        evm().is.ids = Math.ceil(HOUR / evm().is.blockMs);
        const { answer } = evm();
        evm().answer = async (method, params) => (method === "eth_getLogs" ? { result: [] } : answer.call(evm(), method, params));
        const words = await forOperators(() => untilOver(on, 3));
        const meanwhile = truth(on);
        evm().answer = answer;
        await opens();
        return [meanwhile.held === 5 && words.length === 1 && isOver(on, 5), [words, meanwhile, truth(on)]];
      });
    }
    await story(on, `${name[on]}: its turn is used up by something that they only signed, in somebody else's transaction: it can't arrive any more, and its dollars come back`, async () => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      evm().sends = ["gone"];
      await leftAlone(on);
      evm().byHand(evmKey.address, ELSEWHERE, 1n, { carried: true });
      await sleep(12 * HOUR);
      const times = await untilOver(on, most);
      return [times > 0 && isOver(on, 0), [times, truth(on)]];
    });
    const KINDS = AFTER.flatMap((ms) => [false, true].flatMap((arrived) => [false, true].map((busy) => ({ ms, arrived, busy }))));
    await each(on, `${name[on]}: built by a page from before, and nobody was told what became of it: it ends when they come back, the way it went`, KINDS, async ({ ms, arrived, busy }) => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
      await build(on);
      await sleep(MIN);
      if (arrived) evm().byHand(evmKey.address, THEM_EVM, on === "bsc" ? 5n * 10n ** 18n : 5_000_000n);
      for (let n = 0; n < 4; n++) {
        await sleep(ms / 4);
        if (busy && n < 3) evm().byHand(evmKey.address, ELSEWHERE, 1n);
      }
      const times = await untilOver(on, most);
      return [times > 0 && isOver(on, arrived ? 5 : 0), [times, truth(on)]];
    });
    await story(on, `${name[on]}: the same by purchases alone: none of them waits for more than a dozen questions, and each goes on where the last one stopped`, async () => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      await build(on);
      await sleep(MIN);
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(5 * HOUR);
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(7 * HOUR);
      const asked: number[] = [];
      const count = async (look: () => Promise<unknown>) => {
        const before = evm().asked.length;
        const said = await look();
        asked.push(evm().asked.length - before);
        await sleep(5 * MIN);
        return said;
      };
      // The same is slid again: that one waits for a look as well.
      const again = (await count(() => build(on, { signFirst: true, idempotencyKey: "by-hand-2" }))) as Said;
      while (truth(on).held > 0 && asked.length < 60) await count(visit);
      return [again.error === "EARLIER_ONE_UNCLEAR" && isOver(on, 0) && asked.length > 1 && Math.max(...asked) <= 12, [again, asked, truth(on)]];
    });
    // Each time it is found out with another number of questions, so that a look breaks off at every step of it.
    await each(on, `${name[on]}: the same, and they have sent three other things at any other time: it always ends`, upTo(on === "hyperevm" ? 4 : 24), async (n) => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      await build(on);
      for (const part of [1, 2, 3]) {
        await sleep(part * n * 11 * MIN + 7_000);
        evm().byHand(evmKey.address, ELSEWHERE, 1n);
      }
      await sleep(HOUR);
      let looks = 0;
      for (; truth(on).held > 0 && looks < 60; looks++) {
        await visit();
        await sleep(5 * MIN);
      }
      return [isOver(on, 0), [n, looks, truth(on), row().payload]];
    });
  }
  // They come by once a day, and the blocks of a day take more questions than one look has.
  for (const [on, most] of [["robinhood", 1], ["bsc", 1], ["ethereum", 1], ["base", 3]] as const) {
    await story(on, `${name[on]}: handed in, its turn went to another, and twenty minutes later they buy something: its dollars are free by ${most === 1 ? "the first look" : "the third look"}`, async () => {
      net[on].sends = ["gone"];
      await leftAlone(on);
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(20 * MIN);
      let times = 0;
      for (; truth(on).held > 0 && times < 9; times++) {
        await visit();
        await sleep(MIN);
      }
      return [times <= most && isOver(on, 0), [times, truth(on)]];
    });
  }
  for (const [on, comesBy, after] of [["robinhood", visit, 20], ["hyperevm", opens, 5]] as const) {
    await story(on, `${name[on]}: handed in, its turn went to another, and it is looked at once a day from day ${after} on: it ends`, async () => {
      net[on].sends = ["gone"];
      await leftAlone(on);
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      net[on].is.ids = 1_000;
      await sleep(after * DAY);
      const counted = () => net[on].asked.filter((method) => method === "eth_getTransactionCount").length;
      await comesBy();
      const first = counted();
      let days = 1;
      for (; truth(on).held > 0 && days < 25; days++) {
        await sleep(DAY);
        await comesBy();
      }
      // What had its turn is looked for once. From then on it is only asked whether that turn is over.
      return [days > 9 && isOver(on, 0) && counted() - first <= days, [days, first, counted() - first, truth(on)]];
    });
  }
  for (const [on, comesBy, every, once, wakes] of [["robinhood", visit, DAY, "once a day, and only from the sixth day on", true], ["robinhood", visit, DAY, "once a day, and only from the sixth day on", false], ["hyperevm", opens, HOUR, "once an hour, and only from the sixth hour on", true], ["hyperevm", opens, DAY, "once a day, and only from the sixth day on", false]] as const) {
    await story(on, `${name[on]}: looked at ${once}: ${wakes ? "the page that it was built for sends it soon after the first look, and it is found" : "it ends all the same"}`, async () => {
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
      await build(on);
      await sleep(5 * every);
      let looks = 0;
      for (; truth(on).held > 0 && looks < 12; looks++) {
        await comesBy();
        await sleep(every / 2);
        if (wakes && looks === 0) net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
        await sleep(every / 2);
      }
      return [looks > 1 && isOver(on, wakes ? 5 : 0), [looks, truth(on)]];
    });
  }
  await each("bsc", "first looked at when its node has thrown it away: held, asked for again about once an hour, and over once another node knows", [true, false], async (arrived) => {
    await build("bsc");
    await sleep(MIN);
    net.bsc.byHand(evmKey.address, arrived ? THEM_EVM : ELSEWHERE, 5n * 10n ** 18n);
    await sleep(3 * HOUR);
    const logs = () => net.bsc.asked.filter((method) => method === "eth_getLogs").length;
    for (let n = 0; n < 8; n++) {
      await opens();
      await sleep(5 * MIN);
    }
    const [meanwhile, asked] = [truth("bsc"), logs()];
    net.bsc.is.counts = net.bsc.is.logs = net.bsc.is.ids = Infinity;
    await sleep(30 * MIN);
    await opens();
    return [meanwhile.held === 5 && asked === 1 && isOver("bsc", arrived ? 5 : 0), [meanwhile, asked, truth("bsc")]];
  });
  await story("bsc", "built by a page from before, for a wallet that has never sent anything: free, whatever its node has forgotten", async () => {
    await build("bsc");
    await sleep(5 * DAY);
    await opens();
    await sleep(3 * MIN);
    await opens();
    return [isOver("bsc", 0), truth("bsc")];
  });
  const LATE = [80 * MIN, 3 * HOUR, DAY, 30 * DAY];
  await each("bsc", "our own bytes, and nobody has looked until its node has thrown them away: the first look books it, or gives its dollars back where it failed in its block", LATE.flatMap((ms) => [true, false].map((ok) => ({ ms, ok }))), async ({ ms, ok }) => {
    net.bsc.fails = !ok;
    await leftAlone("bsc");
    await sleep(ms);
    const { held } = truth("bsc");
    await visit();
    return [held === 5 && isOver("bsc", ok ? 5 : 0) && row().failureCode === (ok ? null : "TX_REVERTED"), [held, truth("bsc")]];
  });
  await each("bsc", "the same, and something else of theirs had its turn: no node shows that, and its dollars come back once two looks, some minutes apart, have found it nowhere", LATE.flatMap((ms) => [opens, visit].map((look) => ({ ms, look }))), async ({ ms, look }) => {
    net.bsc.sends = ["gone"];
    await leftAlone("bsc");
    net.bsc.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(ms);
    const held: number[] = [];
    for (let n = 0; n < 5 && truth("bsc").held > 0; n++) {
      await look();
      await sleep(MIN);
      held.push(truth("bsc").held);
    }
    return [held.slice(0, 2).join() === "5,5" && isOver("bsc", 0) && row().failureCode === "TX_DROPPED", [held, truth("bsc")]];
  });
  await each("bsc", "the same, and the node that keeps the receipts is down, has thrown away what is so old, or stands at an older block: held, whether it arrived or not, until it can say", (["down", "since", "stands"] as const).flatMap((how) => [true, false].map((arrived) => ({ how, arrived }))), async ({ how, arrived }) => {
    if (!arrived) net.bsc.sends = ["gone"];
    const began = Date.now();
    await leftAlone("bsc");
    if (!arrived) net.bsc.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(DAY);
    if (how === "down") keeper.down = true;
    if (how === "since") keeper.since = began + HOUR;
    if (how === "stands") keeper.stands = began - MIN;
    const early = await untilOver("bsc", 30);
    const { held } = truth("bsc");
    Object.assign(keeper, { down: false, since: -Infinity, stands: Infinity });
    await sleep(HOUR);
    const times = await untilOver("bsc", 4);
    return [early === 30 && held === 5 && times < 4 && isOver("bsc", arrived ? 5 : 0), [early, held, times, truth("bsc")]];
  });
  await each("bsc", "the node that keeps the receipts is down, and nothing is needed of it: something else has just had the turn of our own bytes, or an id that was told is in no block. Their dollars come back", ["ours", "told"] as const, async (whose) => {
    keeper.down = true;
    if (whose === "told") {
      const { withdrawalId } = await build("bsc");
      await submit(withdrawalId, { evmTxHash: `0x${"12".repeat(32)}` });
    } else {
      net.bsc.sends = ["gone"];
      await leftAlone("bsc");
      net.bsc.byHand(evmKey.address, ELSEWHERE, 1n);
    }
    const times = await untilOver("bsc", 10);
    return [times < 10 && isOver("bsc", 0), [times, truth("bsc")]];
  });
  await story("bsc", "it waits for its block, and its node doesn't say so: the one that keeps the receipts isn't asked for it", async () => {
    Object.assign(net.bsc, { hides: true, mines: null });
    await leftAlone("bsc");
    const times = await untilOver("bsc", 5);
    return [times === 5 && keeper.asked.length === 0 && truth("bsc").held === 5, [times, keeper.asked, truth("bsc")]];
  });
  await story("bsc", "a day later the node that keeps the receipts can't be reached for the first question of each look, and with the next ones it shows it: nothing is given back, and it is booked as soon as it answers the first", async () => {
    await leftAlone("bsc");
    await sleep(DAY);
    const { answer } = keeper;
    let busy = true;
    let shown = 0;
    keeper.answer = (method, params) => {
      if (method === "eth_getTransactionCount") busy = false;
      if (busy) return "drop";
      if (params[0] === row().txId) shown++;
      return answer.call(keeper, method, params);
    };
    const held: number[] = [];
    for (let n = 0; n < 3; n++) {
      busy = true;
      await opens();
      // What a node has thrown away it is asked for again an hour later.
      await sleep(61 * MIN);
      held.push(truth("bsc").held);
    }
    keeper.answer = answer;
    await opens();
    return [shown > 1 && held.join() === "5,5,5" && isOver("bsc", 5), [shown, held, truth("bsc")]];
  });
  await each("bsc", "a page from before has told its id, and nobody has looked until its node has thrown it away: the first look books it", LATE, async (ms) => {
    const { withdrawalId } = await build("bsc");
    const evmTxHash = net.bsc.byHand(evmKey.address, THEM_EVM, 5n * 10n ** 18n);
    void submit(withdrawalId, { evmTxHash });
    await until(() => row().txId === evmTxHash);
    await noServer(3 * MIN);
    await sleep(ms);
    const { held } = truth("bsc");
    await visit();
    return [held === 5 && isOver("bsc", 5), [held, truth("bsc")]];
  });
  await story("bsc", "the same is slid again a day later, and by then the first has arrived: they hear when they sent that, and nothing more goes", async () => {
    await leftAlone("bsc");
    await sleep(DAY);
    const page = new Page();
    const end = await page.slide({ on: "bsc" });
    return [!end.ok && end.error === "SENT_ALREADY" && page.signed === 0 && isOver("bsc", 5), [end, truth("bsc")]];
  });
  await story("bsc", "left alone, and every node has thrown it away: the same slid again is not sent, and nobody says that the first didn't go", async () => {
    await leftAlone("bsc");
    keeper.down = true;
    await sleep(3 * HOUR);
    const page = new Page();
    const ends = [await page.slide({ on: "bsc" })];
    await sleep(2 * MIN);
    ends.push(await page.slide({ on: "bsc" }));
    const t = truth("bsc");
    return [ends.every((e) => !e.ok && e.error === "EARLIER_ONE_UNCLEAR") && page.signed === 0 && t.held === 5 && t.arrived === 5, [ends, t]];
  });
  await story("base", "two are open, and the first takes many looks: the second is seen to all the same", async () => {
    net.base.code.add(evmKey.address.toLowerCase());
    await build("base");
    await sleep(5 * DAY);
    await leftAlone("base", "7000000");
    for (let n = 0; n < 2; n++) {
      await visit();
      await sleep(MIN);
    }
    return [truth("base").rows.join() === "SIGNING,CONFIRMED" && truth("base").held === 5, truth("base")];
  });
  await story("ethereum", "another of theirs had the turn before it, and somebody else one with the same number, in the same block: they are told apart", async () => {
    net.ethereum.is.ids = 300;
    // A block has just begun.
    await sleep(12_100 - (Date.now() % 12_000));
    net.ethereum.byHand(evmKey.address, ELSEWHERE, 1n);
    for (const nonce of [0, 1]) net.ethereum.byHand(`0x${"cd".repeat(20)}`, ELSEWHERE, 0n, { nonce });
    await leftAlone("ethereum");
    await sleep(12 * HOUR);
    const times = await untilOver("ethereum", 4);
    const blocks = new Set(net.ethereum.txs.map((t) => net.ethereum.blockAt(t.mined!)));
    return [blocks.size === 1 && isOver("ethereum", 5), [times, [...blocks], truth("ethereum")]];
  });
  for (const on of ["robinhood", "base"] as const) {
    await each(on, `${name[on]}: its blocks come twice as fast as they used to: its turn is found all the same`, [true, false], async (went) => {
      const blockMs = { robinhood: 50, base: 100 }[on];
      Object.assign(net[on].is, { blockMs, ids: HOUR / blockMs });
      if (!went) net[on].sends = ["gone"];
      await leftAlone(on);
      if (!went) net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(12 * HOUR);
      const times = await untilOver(on, 6);
      return [isOver(on, went ? 5 : 0), [times, truth(on)]];
    });
  }
  await each("base", "its node counts what a block has only from the next one on: it is found beside that one, and another's turn is another's", [true, false], async (went) => {
    net.base.is.ids = 1_000;
    const { answer } = net.base;
    net.base.answer = (method, params) => {
      const at = method === "eth_getTransactionCount" && String(params[1]).startsWith("0x") ? Math.max(0, Number(params[1]) - 1) : null;
      return answer.call(net.base, method, at === null ? params : [params[0], `0x${at.toString(16)}`]);
    };
    if (!went) net.base.sends = ["gone"];
    await leftAlone("base");
    if (!went) net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(12 * HOUR);
    const times = await untilOver("base", 4);
    return [isOver("base", went ? 5 : 0), [times, truth("base")]];
  });
  await each("ethereum", "a wallet that others can move, and it left many hours after it was built, before the first look or between two of them: found", ["before", "between"], async (when) => {
    net.ethereum.code.add(evmKey.address.toLowerCase());
    await build("ethereum");
    await sleep(16 * HOUR);
    const goes = () => net.ethereum.byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
    if (when === "before") goes();
    await sleep(4 * HOUR);
    if (when === "between") {
      await opens();
      await sleep(5 * MIN);
      goes();
      await sleep(5 * MIN);
    }
    const times = await untilOver("ethereum", 20);
    return [isOver("ethereum", 5), [times, truth("ethereum")]];
  });
  /** So many minutes a day they have the app open, and it looks once in each of them. */
  const everyDay = async (on: (typeof EVM)[number], minutes: number, most: number, more = () => {}) => {
    let days = 0;
    for (; truth(on).held > 0 && days < most; days++) {
      for (let n = 0; n < minutes; n++) {
        await opens();
        await sleep(MIN);
      }
      more();
      await sleep(DAY - minutes * MIN);
    }
    return days;
  };
  for (const on of ["robinhood", "base", "ethereum", "hyperevm"] as const) {
    const kinds = [false, true].flatMap((others) => [false, true].map((left) => ({ others, left }))).filter((k) => on !== "base" || !k.others);
    await each(on, `${name[on]}: nobody is told whether it left. They use that wallet every day, and have the app open for a moment once a day: it ends within days, the way it went`, kinds, async ({ others, left }) => {
      const as = others ? { nonce: null } : {};
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      await build(on);
      await sleep(2 * MIN);
      if (left) net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"), as);
      await sleep(20 * HOUR);
      const days = await everyDay(on, 1, 6, () => void net[on].byHand(evmKey.address, ELSEWHERE, 1n, as));
      return [days < 6 && isOver(on, left ? 5 : 0), [days, truth(on)]];
    });
  }
  await each("ethereum", "the same with a node that counts as of now, whatever the block", [false, true], async (left) => {
    net.ethereum.is.counts = "now";
    await build("ethereum");
    await sleep(2 * MIN);
    if (left) net.ethereum.byHand(evmKey.address, THEM_EVM, rawOf("ethereum", "5000000"));
    await sleep(20 * HOUR);
    const days = await everyDay("ethereum", 1, 6, () => void net.ethereum.byHand(evmKey.address, ELSEWHERE, 1n));
    return [days < 6 && isOver("ethereum", left ? 5 : 0), [days, truth("ethereum")]];
  });
  await each("base", "a wallet that others can move, on the network that makes more blocks than looks can read, and they have the app open for ten minutes a day: it ends all the same, the way it went", [null, 2 * MIN, 23 * HOUR], async (leaves) => {
    net.base.code.add(evmKey.address.toLowerCase());
    net.base.byHand(evmKey.address, ELSEWHERE, 1n, { nonce: null });
    await sleep(MIN);
    await build("base");
    await sleep(leaves ?? MIN);
    if (leaves) net.base.byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
    await sleep(DAY - (leaves ?? MIN) + HOUR);
    const days = await everyDay("base", 10, 20);
    return [days < 20 && isOver("base", leaves ? 5 : 0), [days, truth("base")]];
  });
  await story("base", "a day old, a purchase looks, and the machine that it asks how many they had sent by the newest block hasn't got there yet: no later look has to read that whole day for it", async () => {
    net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(HOUR);
    await build("base");
    await sleep(HOUR);
    net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(25 * HOUR);
    net.base.behind = (method, tag) => (method === "eth_getTransactionCount" && String(tag).startsWith("0x") ? MIN : 0);
    await visit();
    net.base.behind = () => 0;
    let looks = 0;
    for (; truth("base").held > 0 && looks < 12; looks++) {
      await sleep(3 * MIN);
      await visit();
    }
    return [looks < 12 && isOver("base", 0), [looks, truth("base")]];
  });
  await story("ethereum", "an ordinary wallet while the first looks go through its blocks, and then one that others can move, who send it: what was counted before says nothing about that, and it is booked", async () => {
    for (let n = 0; n < 3; n++) {
      net.ethereum.byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
    }
    await build("ethereum");
    await sleep(8 * HOUR);
    net.ethereum.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(HOUR);
    await visitFor(14);
    await sleep(3 * MIN);
    await visitFor(14);
    const noted = JSON.parse(String(row().payload)).looked as { end?: number; sent?: string };
    net.ethereum.code.add(evmKey.address.toLowerCase());
    await sleep(14 * HOUR);
    net.ethereum.byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
    await sleep(3 * HOUR);
    const days = await everyDay("ethereum", 1, 8);
    return [noted.end !== undefined && noted.sent !== undefined && days < 8 && isOver("ethereum", 5), [noted, days, truth("ethereum")]];
  });
  await story("ethereum", "a wallet that others can move, and a page that slept for three days sends it only then. It tells its id, and no node finds that: the day is counted from when it was told", async () => {
    net.ethereum.code.add(evmKey.address.toLowerCase());
    const { withdrawalId } = await build("ethereum");
    await sleep(3 * DAY);
    await opens();
    await sleep(MIN);
    const { held } = truth("ethereum");
    const evmTxHash = net.ethereum.byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
    net.ethereum.is.ids = -1;
    await submit(withdrawalId, { evmTxHash });
    await sleep(2 * DAY);
    const times = await untilOver("ethereum", 30);
    return [held === 5 && times < 30 && isOver("ethereum", 5), [held, times, truth("ethereum")]];
  });
  for (const [on, others] of [["ethereum", true], ["hyperevm", true], ["hyperevm", false]] as const) {
    await each(on, `${name[on]}: ${others ? "a wallet that others can move. " : ""}One look has seen it wait, and two days later it arrives, just before the next: that day doesn't end the reading, and it is found`, [30_000, 5 * HOUR], async (ms) => {
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      net[on].tick();
      await build(on);
      net[on].mines = null;
      net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(20 * HOUR);
      await opens();
      await sleep(28 * HOUR - ms);
      net[on].tick();
      net[on].mines = 2_000;
      await sleep(ms);
      const days = await everyDay(on, 1, 12);
      return [days > 1 && days < 12 && isOver(on, 5), [days, truth(on)]];
    });
  }
  for (const [on, others] of [["ethereum", true], ["hyperevm", false]] as const) {
    await each(on, `${name[on]}: ${others ? "a wallet that others can move. " : ""}The day is over and its blocks have been gone through, and only then a look sees it wait. It arrives fifteen hours later, and is found, however soon they look twice`, [MIN, 3 * MIN], async (apart) => {
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      net[on].tick();
      await build(on);
      net[on].mines = null;
      net[on].behind = (method, tag) => (method === "eth_getTransactionCount" && tag === "pending" ? 2 * DAY : 0);
      net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(25 * HOUR);
      await opens();
      net[on].behind = () => 0;
      let looks = 0;
      for (; looks < 6; looks++) {
        await opens();
        await sleep(10_000);
      }
      const { held } = truth(on);
      await sleep(15 * HOUR);
      net[on].tick();
      net[on].mines = 2_000;
      await sleep(HOUR);
      await opens();
      await sleep(apart);
      const days = await everyDay(on, 2, 12);
      return [held === 5 && days < 12 && isOver(on, 5), [held, days, truth(on)]];
    });
  }
  for (const [on, others] of [["ethereum", true], ["hyperevm", false]] as const) {
    await story(on, `${name[on]}: ${others ? "a wallet that others can move. " : ""}Its id is told, and every look sees it wait, for thirty hours. Then a block takes it, and no node finds it by its id any more: found by what it moved`, async () => {
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      net[on].tick();
      const { withdrawalId } = await build(on);
      net[on].mines = null;
      await submit(withdrawalId, { evmTxHash: net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n) });
      for (let n = 0; n < 6; n++) {
        await sleep(5 * HOUR);
        await opens();
      }
      const { held } = truth(on);
      net[on].mines = 2_000;
      net[on].is.ids = -1;
      await sleep(HOUR);
      const days = await everyDay(on, 2, 12);
      return [held === 5 && days < 12 && isOver(on, 5), [held, days, truth(on)]];
    });
  }
  await each("hyperevm", "its blocks came ten times slower until three days ago, nobody has looked for so many days, and then only purchases do, which ask no more than a dozen questions each: it ends all the same", [9, 17], async (days) => {
    net.hyperevm.is.slower = { until: Date.now() + (days - 3) * DAY, blockMs: 9_840 };
    net.hyperevm.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(MIN);
    await build("hyperevm");
    await sleep(days * DAY);
    let looks = 0;
    for (; looks < 40 && truth("hyperevm").held > 0; looks++) {
      await sleep(10 * MIN);
      await visit();
    }
    return [looks < 40 && isOver("hyperevm", 0), [looks, truth("hyperevm")]];
  });
  for (const [on, others] of [["ethereum", true], ["hyperevm", false]] as const) {
    await story(on, `${name[on]}: ${others ? "a wallet that others can move. " : ""}A look has seen it wait before its id is told, and then nobody shows it any more. A block takes it a day and a half later: found by what it moved`, async () => {
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      net[on].tick();
      const { withdrawalId } = await build(on);
      net[on].mines = null;
      const evmTxHash = net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(16 * MIN);
      await opens();
      net[on].behind = (method, tag) => (tag === "pending" || method === "eth_getTransactionByHash" ? 10 * DAY : 0);
      net[on].is.ids = -1;
      await submit(withdrawalId, { evmTxHash });
      await sleep(36 * HOUR);
      net[on].tick();
      net[on].mines = 2_000;
      await sleep(HOUR);
      const days = await everyDay(on, 2, 12);
      return [days < 12 && isOver(on, 5), [days, truth(on)]];
    });
  }
  for (const [on, others] of [["ethereum", true], ["hyperevm", false]] as const) {
    await story(on, `${name[on]}: ${others ? "a wallet that others can move. " : ""}Two look at once, and the one that sees it wait is the last to write that down. A block takes it a day and a half later: found`, async () => {
      if (others) net[on].code.add(evmKey.address.toLowerCase());
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      net[on].tick();
      await build(on);
      net[on].mines = null;
      net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(16 * MIN);
      const waits = (_: string, tag?: unknown) => (tag === "pending" ? 10 * DAY : 0);
      const { answer } = net[on];
      let knew = false;
      net[on].behind = waits;
      net[on].answer = async (method, params) => {
        if (knew || params[1] !== "pending") return answer.call(net[on], method, params);
        knew = true;
        // The other one is done with everything before this answer comes.
        await sleep(5_000);
        net[on].behind = () => 0;
        const said = await answer.call(net[on], method, params);
        net[on].behind = waits;
        return said;
      };
      const slow = opens();
      await sleep(1_000);
      await Promise.all([slow, opens()]);
      net[on].behind = () => 0;
      await sleep(36 * HOUR);
      net[on].tick();
      net[on].mines = 2_000;
      await sleep(HOUR);
      const days = await everyDay(on, 2, 12);
      return [knew && days < 12 && isOver(on, 5), [knew, days, truth(on)]];
    });
  }
  await story("hyperevm", "One look has seen it wait, and then it is gone and something else has its turn. They use that wallet every day, and have the app open for a moment once a day: its dollars come back", async () => {
    const { hyperevm } = net;
    hyperevm.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(MIN);
    await build("hyperevm");
    hyperevm.mines = null;
    hyperevm.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(16 * MIN);
    await opens();
    hyperevm.txs.pop();
    hyperevm.mines = 2_000;
    const days = await everyDay("hyperevm", 1, 12, () => void hyperevm.byHand(evmKey.address, ELSEWHERE, 1n));
    return [days < 12 && isOver("hyperevm", 0), [days, truth("hyperevm")]];
  });
  await each("hyperevm", "its blocks came ten times slower until three days ago, and nobody has looked for so many days: it ends, the way it went", [4, 9, 17, 25, 33].flatMap((days) => [{ days, left: true }, { days, left: false }]), async ({ days, left }) => {
    net.hyperevm.is.slower = { until: Date.now() + (days - 3) * DAY, blockMs: 9_840 };
    net.hyperevm.code.add(evmKey.address.toLowerCase());
    await build("hyperevm");
    await sleep(23 * HOUR);
    if (left) net.hyperevm.byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
    await sleep((days - 1) * DAY + HOUR);
    const times = await untilOver("hyperevm", 8);
    return [times < 8 && isOver("hyperevm", left ? 5 : 0), [times, truth("hyperevm")]];
  });
  for (const on of ["base", "ethereum", "hyperevm"] as const) {
    await story(on, `${name[on]}: a page from before tells its id, the server stops over it, and hours later they buy something: that id is asked for first, and it is booked`, async () => {
      const { withdrawalId } = await build(on);
      const evmTxHash = net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      void submit(withdrawalId, { evmTxHash });
      await until(() => row().txId === evmTxHash);
      await noServer(3 * MIN);
      await sleep(5 * HOUR);
      const { held } = truth(on);
      await visit();
      await sleep(MIN);
      return [held === 5 && isOver(on, 5), [held, truth(on)]];
    });
  }
  await story("hyperevm", "HyperEVM: its blocks come twice as fast as they used to, and it arrived at once: found", async () => {
    net.hyperevm.is.blockMs = 492;
    net.hyperevm.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(HOUR);
    await build("hyperevm");
    await sleep(MIN);
    net.hyperevm.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(12 * HOUR);
    const times = await untilOver("hyperevm", 6);
    return [isOver("hyperevm", 5), [times, truth("hyperevm")]];
  });
  await story("base", "its blocks come twice as fast, and what was before the first that was asked for, the node has just forgotten: not taken for lost", async () => {
    Object.assign(net.base.is, { blockMs: 100, ids: 1_000 });
    await leftAlone("base");
    await sleep(4 * HOUR);
    const { answer } = net.base;
    let shown = false;
    let refused = 0;
    net.base.answer = async (method, params) => {
      shown ||= method === "eth_getBlockByNumber" && params[1] === true;
      if (shown && method === "eth_getTransactionCount" && String(params[1]).startsWith("0x") && ++refused) return { error: { code: -32_000, message: "historical state is not available" } };
      return answer.call(net.base, method, params);
    };
    const times = await untilOver("base", 6);
    return [refused > 0 && isOver("base", 5), [refused, times, truth("base")]];
  });
  for (const on of ["robinhood", "base", "ethereum"] as const) {
    await story(on, `${name[on]}: they have two wallets there, and it left from the second one: found`, async () => {
      const second = await anotherWallet(on);
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
      await build(on);
      await sleep(MIN);
      net[on].byHand(second, THEM_EVM, 5_000_000n);
      await sleep(12 * HOUR);
      const times = await untilOver(on, 6);
      return [isOver(on, 5), [times, truth(on)]];
    });
  }
  await story("robinhood", "more are open than one look takes: the one that has waited longest is seen to first", async () => {
    await build("robinhood");
    for (let n = 1; n <= 20; n++) await build("robinhood", { amountMicroUsd: String(6_000_000 + n), idempotencyKey: `by-hand-${n + 1}` });
    net.robinhood.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(3 * MIN);
    await opens();
    const { rows } = truth("robinhood");
    return [rows.length === 21 && rows.indexOf("SIGNING") === 1 && rows.filter((one) => one === "SIGNING").length === 20, rows];
  }, { usd: 200 });
  for (const on of EVM) {
    await story(on, `${name[on]}: two are open, one of them has arrived, and something else of theirs waits for its block. They only buy things, and each purchase looks for a dozen questions: both get on, so the one is booked, and the other ends once nothing waits`, async () => {
      for (let n = 1; n <= 2; n++) await build(on, { amountMicroUsd: String(5_000_000 + n), idempotencyKey: `by-hand-${n}` });
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000001"));
      await sleep(MIN);
      net[on].tick();
      net[on].mines = null;
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(20 * MIN);
      const looks = async (most: number, so: () => boolean) => {
        let times = 0;
        for (; !so() && times < most; times++) {
          await visit();
          await sleep(3 * MIN);
        }
        return times;
      };
      const first = await looks(12, () => truth(on).rows[0] === "CONFIRMED");
      const meanwhile = truth(on).held;
      net[on].mines = 2_000;
      const second = await looks(12, () => truth(on).held === 0);
      return [meanwhile.toFixed(6) === "5.000002" && truth(on).rows.join() === "CONFIRMED,EXPIRED ABANDONED_BEFORE_SIGNING", [first, meanwhile, second, truth(on)]];
    });
  }
  for (const on of EVM) {
    await story(on, `${name[on]}: one on another network has waited all morning, and there is no more to read for it. This one is built since and arrives, and they only buy things: what the other one leaves of a look is too little for it, so it is the first of the next`, async () => {
      const other = on === "robinhood" ? "ethereum" : "robinhood";
      net[other].coins.set(evmKey.address.toLowerCase(), rawOf(other, "100000000"));
      await build(other);
      net[other].mines = null;
      net[other].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(20 * MIN);
      for (let n = 0; n < 8; n++) {
        await visit();
        await sleep(3 * MIN);
      }
      await build(on, { idempotencyKey: "by-hand-2" });
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(HOUR);
      let times = 0;
      for (; truth(on).rows[1] !== "CONFIRMED" && times < 16; times++) {
        await visit();
        await sleep(3 * MIN);
      }
      return [times < 16 && truth(on).rows.join() === "SIGNING,CONFIRMED" && truth(on).held === 5 && truth(on).arrived === 5, [times, truth(on)]];
    });
  }
  await story("base", "two wallets of theirs on each of two networks, seven are open, and something waits on both: the first one of each network takes the most questions, and gets on all the same, so what has arrived is booked", async () => {
    net.robinhood.coins.set(evmKey.address.toLowerCase(), rawOf("robinhood", "100000000"));
    const seconds = { base: await anotherWallet("base"), robinhood: await anotherWallet("robinhood") };
    for (let n = 1; n <= 7; n++) await build(n <= 4 ? "base" : "robinhood", { amountMicroUsd: String(1_000_000 + n), idempotencyKey: `by-hand-${n}` });
    for (const [on, n] of [["base", 1], ["robinhood", 5]] as const) {
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, String(1_000_000 + n)));
      net[on].byHand(seconds[on], ELSEWHERE, 1n);
    }
    await sleep(MIN);
    for (const on of ["base", "robinhood"] as const) {
      net[on].tick();
      net[on].mines = null;
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
    }
    await sleep(20 * MIN);
    let times = 0;
    const booked = () => truth("base").rows.filter((one) => one === "CONFIRMED").length;
    for (; booked() < 2 && times < 12; times++) {
      await opens();
      await sleep(3 * MIN);
    }
    const t = truth("base");
    return [times < 12 && t.rows[0] === "CONFIRMED" && t.rows[4] === "CONFIRMED" && t.rows.filter((one) => one === "SIGNING").length === 5 && t.left.toFixed(6) === "2.000006", [times, t]];
  });
  await each("base", "two dozen are open, and the first ones can't end while something else of theirs waits: none of them hides the one that has arrived, nor the one behind it", [opens, visit], async (look) => {
    const some = (n: number) => build("base", { amountMicroUsd: String(1_000_000 + n), idempotencyKey: `by-hand-${n}` });
    for (let n = 1; n <= 24; n++) await some(n);
    net.base.byHand(evmKey.address, THEM_EVM, 1_000_023n);
    await sleep(MIN);
    net.base.tick();
    net.base.mines = null;
    net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(20 * MIN);
    let times = 0;
    const most = look === opens ? 12 : 150;
    for (; truth("base").rows[22] !== "CONFIRMED" && times < most; times++) {
      await look();
      await sleep(3 * MIN);
    }
    const meanwhile = truth("base").rows.filter((one) => one === "SIGNING").length;
    net.base.mines = 2_000;
    await sleep(MIN);
    for (let n = 0; truth("base").held > 0 && n < 200; n++) {
      await look();
      await sleep(3 * MIN);
    }
    const t = truth("base");
    return [times < most && meanwhile === 23 && t.held === 0 && t.left.toFixed(6) === "1.000023", [times, meanwhile, t]];
  });
  await each("base", "some wait for their block on one network, and behind them is one on Solana that never got there: the next purchase has its dollars, which costs it no question", [1, 3], async (many) => {
    net.base.mines = 5 * HOUR;
    net.solana.fund(solKey.publicKey, 50);
    net.solana.lands = null;
    for (const on of [...Array<On>(many).fill("base"), "solana" as const]) {
      const page = new Page();
      void page.slide({ on, amountMicroUsd: String(5_000_000 + db.rows("withdrawal").length) });
      await sleep(20_000);
      page.open = false;
      await sleep(4 * MIN);
    }
    await visit();
    return [row(many).state === "FAILED" && truth("base").rows.filter((one) => one === "SUBMITTED").length === many, [row(many).state, truth("base")]];
  });
  await story("solana", "twenty are open on a network that can't be reached, and after them comes one on another that has arrived: it has its turn", async () => {
    net.robinhood.coins.set(evmKey.address.toLowerCase(), rawOf("robinhood", "100000000"));
    for (let n = 1; n <= 20; n++) await build("solana", { amountMicroUsd: String(1_000_000 + n), idempotencyKey: `by-hand-${n}` });
    await build("robinhood", { idempotencyKey: "by-hand-21" });
    net.robinhood.byHand(evmKey.address, THEM_EVM, rawOf("robinhood", "5000000"));
    await sleep(20 * MIN);
    net.solana.down = true;
    let times = 0;
    for (; truth("robinhood").rows[20] !== "CONFIRMED" && times < 5; times++) {
      await opens();
      await sleep(3 * MIN);
    }
    return [times < 5 && truth("robinhood").arrived === 5, [times, truth("robinhood")]];
  });
  for (const [on, age] of [["robinhood", 30 * DAY], ["bsc", HOUR], ["base", DAY], ["ethereum", 30 * DAY], ["hyperevm", DAY]] as const) {
    await each(on, `${name[on]}: its node takes so long for an answer that a look can't get to the end in the time that a process has: it writes down in time how far it has come, and the next one goes on from there`, [1_500, 3_000].flatMap((ms) => [false, true].map((arrived) => ({ ms, arrived }))), async ({ ms, arrived }) => {
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
      await build(on);
      await sleep(age / 2);
      net[on].byHand(evmKey.address, arrived ? THEM_EVM : ELSEWHERE, arrived ? rawOf(on, "5000000") : 1n);
      await sleep(age / 2);
      server.slow = ms / 2;
      let cut = 0;
      let times = 0;
      for (; truth(on).held > 0 && times < 20; times++) {
        const began = Date.now();
        // One look, and what runs on behind its answer.
        await visitFor(80);
        if (Date.now() - began >= MIN) cut++;
        await sleep(2 * MIN);
      }
      return [cut === 0 && isOver(on, arrived ? 5 : 0), [cut, times, truth(on)]];
    });
  }
  await story("base", "a slow node, and five that nobody has looked at for a day: each gets its turn, and all of them end", async () => {
    const all = [0, 1, 2, 3, 4];
    for (const n of all) await build("base", { amountMicroUsd: String(5_000_000 + n), idempotencyKey: `by-hand-${n + 1}` });
    await sleep(HOUR);
    for (const n of [1, 4]) {
      net.base.byHand(evmKey.address, THEM_EVM, BigInt(5_000_000 + n));
      await sleep(MIN);
      net.base.tick();
    }
    await sleep(DAY);
    server.slow = 750;
    const times = await untilOver("base", 40);
    return [truth("base").held === 0 && truth("base").rows.join() === ["EXPIRED ABANDONED_BEFORE_SIGNING", "CONFIRMED", "EXPIRED ABANDONED_BEFORE_SIGNING", "EXPIRED ABANDONED_BEFORE_SIGNING", "CONFIRMED"].join(), [times, truth("base")]];
  });
  await story("base", "a hundred blocks are read at once, and it is in the very next one: it isn't passed over", async () => {
    await build("base");
    await sleep(MIN);
    net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(100 * net.base.is.blockMs);
    net.base.tick();
    net.base.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(12 * HOUR);
    const times = await untilOver("base", 4);
    const [first, second] = net.base.txs.map((t) => net.base.blockAt(t.mined!));
    return [second - first === 100 && isOver("base", 5), [times, first, second, truth("base")]];
  });
  await story("robinhood", "handed in, and the process dies before it sends: the next look sends it", async () => {
    const page = new Page();
    page.line = (_, path) => (path.endsWith("/submit") ? "deaf" : "ok");
    net.robinhood.sends = ["gone"];
    void page.slide({ on: "robinhood" });
    await until(() => truth("robinhood").rows[0] === "SUBMITTED");
    page.open = false;
    await sleep(2 * MIN);
    net.robinhood.sends = ["ok"];
    await visit();
    await sleep(10_000);
    await visit();
    return [isOver("robinhood", 5), truth("robinhood")];
  });
  section("a page that is newer than the server");
  /** As the server answered until 2027: it takes the dollars as it builds, knows two of the three bodies, says only the
   *  state of a row, and has nobody at /[id]. */
  const olderServer = (page: Page) => {
    const now = page.post.bind(page);
    page.post = async (path, body = {}) => {
      const [, , , id, hands] = path.split("/");
      const { chain, amountMicroUsd, destination, idempotencyKey } = body as Record<string, string>;
      if (!id) return now(path, { chain, amountMicroUsd, destination, idempotencyKey });
      if (!hands) return null;
      const { state } = db.rows("withdrawal", { id })[0] as { state: "SIGNING" };
      if (state !== "SIGNING") return { error: "WRONG_STATE", state };
      const said = await now(path, "signedEvmTx" in body ? {} : body);
      return said?.sent === null ? { txId: said.txId, state: said.state } : said;
    };
  };
  await each("solana", "Solana: told that it went, whichever of its answers get lost, and it goes once", [0, 1, 2, 3], async (lost) => {
    const page = new Page();
    let n = 0;
    page.line = (_, path) => (path.endsWith("/submit") && ++n <= lost ? "deaf" : "ok");
    olderServer(page);
    const end = await page.slide();
    const once = isOver("solana", 5);
    const next = await page.slide();
    return [end.ok && once && next.ok && isOver("solana", 10) && page.news.length === 0, [end, next, truth("solana"), page.news]];
  });
  await story("solana", "Solana: it had come to nothing by the time of the answer: not sent", async () => {
    net.solana.fails = { InstructionError: [1, { Custom: 1 }] };
    const page = new Page();
    page.line = (_, path) => (path.endsWith("/submit") && Date.now() < began + MIN ? "deaf" : "ok");
    const began = Date.now();
    olderServer(page);
    const end = await page.slide();
    return [!end.ok && end.balanceReleased === true && isOver("solana", 0) && page.device.kept.size === 0, [end, truth("solana")]];
  });
  await story("solana", "Solana: it says that it has sent it, and minutes later that it came to nothing: they hear that too", async () => {
    net.solana.lands = null;
    const page = new Page();
    olderServer(page);
    const end = await page.slide();
    await sleep(5 * MIN);
    await watcher();
    await sleep(10 * MIN);
    return [end.ok && end.txId === row().txId && isOver("solana", 0) && page.news.length === 1 && NOT_SENT.test(page.news[0]) && page.device.kept.size === 0, [end, truth("solana"), page.news]];
  });
  await story("solana", "Solana: it sent it just as somebody closed its row, and all that it says of it is its id: it is out, and not made again", async () => {
    const page = new Page();
    olderServer(page);
    const older = page.post.bind(page);
    page.post = async (path, body) => {
      const said = await older(path, body);
      return path.endsWith("/submit") && said?.txId ? { error: "RESOLVED_CONCURRENTLY", txId: said.txId } : said;
    };
    const end = await page.slide();
    await sleep(MIN);
    return [end.ok && end.txId === row().txId && page.signed === 1 && isOver("solana", 5) && page.news.length === 0, [end, truth("solana"), page.news]];
  });
  /** Built here, where nothing is reserved by then, and handed in to an older server, which takes it for granted that something is.
   *  That one sends it, and writes down only that it is out. */
  const sentByAnOlderOne = async (...all: object[]) => {
    const built: Said[] = [];
    for (const more of all.length > 0 ? all : [{}]) built.push(await build("solana", { signFirst: true, ...more }));
    for (const { withdrawalId, payload } of built) {
      const signed = sign.solana(payload!);
      net.solana.byHand(signed);
      Object.assign(db.rows("withdrawal", { id: withdrawalId })[0], { state: "SUBMITTED", txId: signature(signed) });
    }
  };
  const entries = () => db.rows("ledgerTransfer").filter((t) => String(t.kind).startsWith("WITHDRAWAL_")).length;
  await story("solana", "Solana: one that nothing is reserved for isn't booked as gone, whoever asks for that", async () => {
    await sentByAnOlderOne();
    const w = row() as unknown as Parameters<typeof settlement.settleWithdrawal>[0];
    const said = await asServer(() => settlement.settleWithdrawal(w, ["SUBMITTED"], String(row().txId)));
    return [said?.ok === false && said.reason === "NOTHING_RESERVED" && row().state === "SUBMITTED" && entries() === 0, [said, truth("solana")]];
  });
  await each("solana", "Solana: built by this one, sent by the older one, and several look at it at once: booked with its dollars, once", upTo(30), async (seed) => {
    const roll = dice(seed);
    await sentByAnOlderOne();
    await sleep(MIN);
    server.jitter = () => roll() * 40;
    await Promise.all([visit(), watcher(), serve(`/api/withdrawals/${row().id}`), visit()]);
    await visit();
    return [isOver("solana", 5) && row().state === "CONFIRMED" && entries() === 2, [truth("solana"), entries()]];
  });
  await each("solana", "Solana: the same, and the process ends before any step of that look: the next one books it", upTo(24), async (n) => {
    await sentByAnOlderOne();
    await sleep(MIN);
    server.dies = new Set([server.steps + n]);
    await visit();
    const died = server.deaths;
    await visit();
    return [isOver("solana", 5) && entries() === 2 && (died > 0 || n > 12), [died, truth("solana"), entries()]];
  });
  await each("solana", "Solana: the same, and nothing of it arrives: closed, and nobody's balance moves", ["it fails in its block", "no block takes it"], async (how) => {
    if (how === "no block takes it") net.solana.lands = null;
    else net.solana.fails = { InstructionError: [1, { Custom: 1 }] };
    await sentByAnOlderOne();
    await sleep(4 * MIN);
    await visit();
    return [isOver("solana", 0) && row().state === "FAILED" && entries() === 0, [truth("solana"), entries()]];
  });
  await story("solana", "Solana: the same, and by then most of their dollars are reserved for something else: it stays open, an operator hears of it, and it is booked once they have enough", async () => {
    await sentByAnOlderOne({ amountMicroUsd: "60000000" });
    await build("solana", { amountMicroUsd: "50000000", idempotencyKey: "by-hand-2" });
    await sleep(30_000);
    const words = await forOperators(visit);
    const meanwhile = truth("solana");
    for (let n = 0; n < 2; n++) {
      await sleep(4 * MIN);
      await visit();
    }
    const told = words.length === 1 && words[0].includes(row().id);
    return [told && meanwhile.rows[0] === "SUBMITTED" && meanwhile.held === 50 && meanwhile.wrong.length === 0 && isOver("solana", 60), [words, meanwhile, truth("solana")]];
  });
  await each("solana", "Solana: two that an older one has sent on one blockhash are one transfer: booked on one of them, and the other is closed, whoever looks at which first", upTo(20), async (seed) => {
    const roll = dice(seed);
    net.solana.sameHashFor = 5_000;
    await sentByAnOlderOne({}, { idempotencyKey: "by-hand-2" });
    await sleep(MIN);
    server.jitter = () => roll() * 40;
    if (seed % 2) await Promise.all([0, 1, 0, 1].map((i) => serve(`/api/withdrawals/${row(i).id}`)));
    else for (const i of [0, 1]) await serve(`/api/withdrawals/${row(i).id}`);
    await visit();
    return [row(0).txId === row(1).txId && isOver("solana", 5) && truth("solana").rows.sort().join() === "CONFIRMED,FAILED SENT_AS_ANOTHER", truth("solana")];
  });
  for (const on of EVM) {
    await story(on, `${name[on]}: it can't read what is handed in: nothing goes, nobody hears that it went, and the next server says what became of it`, async () => {
      const page = new Page();
      olderServer(page);
      const began = Date.now();
      const end = await page.slide({ on });
      const soon = Date.now() - began < 15_000;
      const meanwhile = truth(on);
      await sleep(30 * MIN);
      page.open = false;
      const next = new Page(page.device);
      next.takeUp();
      await sleep(30 * MIN);
      const quiet = soon && !end.ok && end.error === "NO_ANSWER" && end.balanceReleased === undefined && page.news.length === 0;
      return [quiet && meanwhile.held === 5 && handed(on) === 0 && isOver(on, 0) && next.news.length === 1 && NOT_SENT.test(next.news[0]), [end, meanwhile, truth(on), page.news, next.news]];
    });
  }

  section("pages from before, which hold the dollars from the build on");
  /** So long, and then they come by. */
  const later = async (ms: number) => {
    await sleep(ms);
    await opens();
    await sleep(MIN);
    await visit();
  };
  for (const on of BOTH) {
    await story(on, `${name[on]}: built, and it is asked for again: the same bytes, held once`, async () => {
      const [a, b] = [await build(on), await build(on)];
      const t = truth(on);
      return [a.payload === b.payload && a.withdrawalId === b.withdrawalId && t.held === 5 && t.rows.join() === "SIGNING" && t.wrong.length === 0, [a, b, t]];
    });
    await each(on, `${name[on]}: built twice at the same moment: held once`, upTo(20), async (seed) => {
      const roll = dice(seed);
      server.jitter = () => roll() * 40;
      await Promise.all([0, 1].map(() => build(on)));
      const t = truth(on);
      return [t.held === 5 && t.rows.length === 1 && t.wrong.length === 0, t];
    });
    await story(on, `${name[on]}: the process dies between the row and its dollars: nothing to sign is handed out, and it closes`, async () => {
      // The row is written, and nothing after it.
      await build(on, { signFirst: true });
      const again = await build(on);
      await later(3 * MIN);
      return [again.error === "WITHDRAWAL_STALE_RETRY" && !again.payload && isOver(on, 0) && row().state === "EXPIRED", [again, truth(on)]];
    });
    await story(on, `${name[on]}: the dollars are in the books, and the row doesn't say so: they are not forgotten`, async () => {
      await build(on);
      Object.assign(row(), { lockTransferId: null });
      await later(20 * MIN);
      await later(3 * MIN);
      return [isOver(on, 0) && row().state === "EXPIRED", truth(on)];
    });
    await each(on, `${name[on]}: the process dies before any step of it: the books say what has left`, upTo(70), async (n) => {
      server.dies = new Set([n]);
      const { withdrawalId, payload } = await build(on);
      if (payload) {
        const reported = on === "solana" ? { signedTx: sign.solana(payload) } : { evmTxHash: net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n) };
        await sleep(3_000);
        await submit(withdrawalId, reported);
      }
      await later(20 * MIN);
      await later(3 * MIN);
      // A page from before hands it in once. Nobody else has the bytes on Solana.
      return [agrees(on) && (on === "solana" || isOver(on, payload ? 5 : 0)), truth(on)];
    });
    await each(on, `${name[on]}: five look at the same moment: booked once, or given back once`, upTo(40), async (seed) => {
      const roll = dice(seed);
      const { payload } = await build(on);
      const goes = seed % 2 === 0;
      if (goes && on === "solana") net.solana.byHand(sign.solana(payload!));
      if (goes && on !== "solana") net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(16 * MIN);
      if (!goes) await visit();
      await sleep(4 * MIN);
      server.jitter = () => roll() * 40;
      await Promise.all([visit(), watcher(), visit(), watcher(), visit()]);
      await visit();
      const posted = db.rows("ledgerTransfer").filter((t) => String(t.kind).startsWith("WITHDRAWAL_")).length;
      return [isOver(on, goes ? 5 : 0) && posted === 2, [truth(on), posted]];
    });
    await story(on, `${name[on]}: somebody gave the dollars back by hand: the row follows, and nothing is given twice`, async () => {
      const { withdrawalId } = await build(on);
      await givenBackByHand(withdrawalId!);
      await later(20 * MIN);
      await later(3 * MIN);
      return [isOver(on, 0) && row().state === "EXPIRED", truth(on)];
    });
    await story(on, `${name[on]}: more than there is: refused, and nothing held`, async () => {
      const said = await build(on, { amountMicroUsd: "100000001" });
      return [said.error === "INSUFFICIENT_BALANCE" && isOver(on, 0), [said, truth(on)]];
    });
  }
  await story("solana", "signed and handed in: it goes", async () => {
    const { withdrawalId, payload } = await build("solana");
    const held = truth("solana").held;
    const said = await submit(withdrawalId, { signedTx: sign.solana(payload!) });
    await later(10_000);
    return [held === 5 && said?.status === 200 && isOver("solana", 5), [held, said, truth("solana")]];
  });
  await story("solana", "never handed in: held while it can land, and then free", async () => {
    await build("solana");
    await sleep(95_000 - 60_000);
    await visit();
    const early = truth("solana").held;
    await later(2 * MIN);
    return [early === 5 && isOver("solana", 0) && row().failureCode === "ABANDONED_BEFORE_SIGNING", [early, truth("solana")]];
  });
  await story("solana", "sent by themselves, and never told: found by what was built", async () => {
    const { payload } = await build("solana");
    net.solana.byHand(sign.solana(payload!));
    await later(3 * MIN);
    return [isOver("solana", 5) && row().state === "CONFIRMED", truth("solana")];
  });
  await story("solana", "the same, and it failed there: free again", async () => {
    const { payload } = await build("solana");
    net.solana.fails = { InstructionError: [1, { Custom: 1 }] };
    net.solana.byHand(sign.solana(payload!));
    await later(3 * MIN);
    return [isOver("solana", 0) && row().state === "EXPIRED", truth("solana")];
  });
  await story("solana", "sent by themselves, and what the wallet has sent can't be read: held until it can", async () => {
    const { payload } = await build("solana");
    net.solana.byHand(sign.solana(payload!));
    net.solana.noHistory = true;
    await later(3 * MIN);
    const { held } = truth("solana");
    net.solana.noHistory = false;
    await later(1_000);
    return [held === 5 && isOver("solana", 5), [held, truth("solana")]];
  });
  for (const went of [true, false]) {
    const what = went ? "sent by themselves, and never told" : "never handed in";
    await story("solana", `${what}, looked at two weeks later, and the node keeps four days: held, and over once one is asked that knows`, async () => {
      const { payload } = await build("solana");
      if (went) net.solana.byHand(sign.solana(payload!));
      net.solana.keeps = 4 * DAY;
      await sleep(14 * DAY);
      for (let n = 0; n < 3; n++) await later(2 * MIN);
      const meanwhile = truth("solana");
      net.solana.keeps = Infinity;
      await later(2 * MIN);
      return [meanwhile.held === 5 && meanwhile.left === 0 && isOver("solana", went ? 5 : 0), [meanwhile, truth("solana")]];
    });
    await story("solana", `${what}, looked at two days later, which that node still has: over at once`, async () => {
      const { payload } = await build("solana");
      if (went) net.solana.byHand(sign.solana(payload!));
      net.solana.keeps = 4 * DAY;
      await sleep(2 * DAY);
      await opens();
      return [isOver("solana", went ? 5 : 0), truth("solana")];
    });
  }
  const REFUSED = { error: { code: -32_601, message: "Method not found" } };
  await each("solana", "sent by themselves, and never told, and the node keeps four days and can't say so: held, and over once one is asked that knows", [{ getFirstAvailableBlock: REFUSED }, { getBlockTime: REFUSED }, { getBlockTime: { result: null } }], async (says) => {
    const { payload } = await build("solana");
    net.solana.byHand(sign.solana(payload!));
    Object.assign(net.solana, { keeps: 4 * DAY, says });
    await sleep(14 * DAY);
    for (let n = 0; n < 3; n++) await later(2 * MIN);
    const meanwhile = truth("solana");
    Object.assign(net.solana, { keeps: Infinity, says: {} });
    await later(2 * MIN);
    return [meanwhile.held === 5 && isOver("solana", 5), [meanwhile, truth("solana")]];
  });
  await story("solana", "never handed in, and what the wallet has sent is read back to before it was built: how far back the node goes isn't asked", async () => {
    net.solana.says = { getFirstAvailableBlock: REFUSED };
    await build("solana", { signFirst: true, amountMicroUsd: "1000000", idempotencyKey: "by-hand-2" });
    net.solana.byHand(sign.solana(row().payload));
    await sleep(10 * MIN);
    await build("solana");
    await later(3 * MIN);
    return [truth("solana").held === 0 && row(1).state === "EXPIRED" && !net.solana.asked.includes("getFirstAvailableBlock"), truth("solana")];
  });
  await story("solana", "handed in, the server stops over it, and two weeks later the node has forgotten it: not taken for lost", async () => {
    await leftAlone("solana");
    net.solana.keeps = 4 * DAY;
    await sleep(14 * DAY);
    for (let n = 0; n < 3; n++) await later(2 * MIN);
    const meanwhile = truth("solana");
    net.solana.keeps = Infinity;
    await later(2 * MIN);
    return [meanwhile.held === 5 && isOver("solana", 5), [meanwhile, truth("solana")]];
  });
  await story("solana", "slow blocks: it can land after its offer is over, and is held for as long", async () => {
    net.solana.blockMs = 1_000;
    const { payload } = await build("solana");
    await sleep(95_000);
    await visit();
    const held = [truth("solana").held];
    net.solana.byHand(sign.solana(payload!));
    await sleep(3_000);
    await visit();
    held.push(truth("solana").held);
    await later(3 * MIN);
    return [held.join() === "5,5" && isOver("solana", 5), [held, truth("solana")]];
  });
  await story("solana", "handed in, lost, and in a block under another signature: found by what it says", async () => {
    net.solana.sends = ["gone"];
    const { withdrawalId, payload } = await build("solana");
    const signedTx = sign.solana(payload!);
    await submit(withdrawalId, { signedTx });
    net.solana.byHand(signedTx, 7);
    await later(3 * MIN);
    return [isOver("solana", 5) && row().state === "CONFIRMED", truth("solana")];
  });
  await story("solana", "no dollars come back without proof, whoever asks for it", async () => {
    await build("solana");
    const ask = (more: object) => settlement.releaseWithdrawal({ ...(row() as unknown as Parameters<typeof settlement.releaseWithdrawal>[0]), ...more }, ["SIGNING"], "EXPIRED", "TEST");
    const said = [await ask({}), await ask({ caip2: "eip155:4663", lastValidBlockHeight: null })].map((r) => !r.ok && r.reason);
    const { held } = truth("solana");
    const never = await ask({ lastValidBlockHeight: null });
    return [said.join() === "STILL_LANDABLE,STILL_LANDABLE" && held === 5 && never.ok && isOver("solana", 0), [said, held, never, truth("solana")]];
  });
  await story("solana", "two on one blockhash, both on their way: one transfer, booked on one of them", async () => {
    net.solana.sameHashFor = 5_000;
    const a = await build("solana");
    const b = await build("solana", { idempotencyKey: "by-hand-2" });
    await submit(a.withdrawalId, { signedTx: sign.solana(a.payload!) });
    // As they stand where nobody looked for a twin.
    Object.assign(row(1), { state: "SUBMITTED", txId: row(0).txId });
    await later(3 * MIN);
    return [a.payload === b.payload && isOver("solana", 5) && truth("solana").rows.sort().join() === "CONFIRMED,FAILED SENT_AS_ANOTHER", truth("solana")];
  });

  for (const on of EVM) {
    const evm = () => net[on];
    const five = 5n * 10n ** (on === "bsc" ? 18n : 6n);
    /** Built, and sent by the page itself: what it reports is for the story. */
    const sent = async (more: Parameters<(typeof net)["robinhood"]["byHand"]>[3] = {}) => {
      const { withdrawalId } = await build(on);
      await sleep(1_000);
      return { withdrawalId, hash: evm().byHand(evmKey.address, THEM_EVM, five, more) };
    };
    const NOWHERE = `0x${"12".repeat(32)}`;
    await story(on, `${name[on]}: its id is reported: it goes`, async () => {
      const { withdrawalId, hash } = await sent();
      const said = await submit(withdrawalId, { evmTxHash: hash });
      await later(MIN);
      return [said?.status === 200 && isOver(on, 5) && row().txId === hash, [said, truth(on)]];
    });
    await story(on, `${name[on]}: its id is reported five minutes later: that is not too late`, async () => {
      const { withdrawalId, hash } = await sent();
      await sleep(5 * MIN);
      const said = await submit(withdrawalId, { evmTxHash: hash });
      await later(MIN);
      return [said?.status === 200 && isOver(on, 5), [said, truth(on)]];
    });
    await story(on, `${name[on]}: never told of: found by the transfer itself, as soon as anybody looks`, async () => {
      const { hash } = await sent();
      await sleep(2 * MIN);
      await opens();
      return [isOver(on, 5) && row().txId === hash, truth(on)];
    });
    await story(on, `${name[on]}: never sent: held for a quarter of an hour, and then free`, async () => {
      await build(on);
      await later(13 * MIN);
      const early = truth(on);
      await later(3 * MIN);
      await later(3 * MIN);
      return [early.held === 5 && isOver(on, 0) && row().state === "EXPIRED", [early, truth(on)]];
    });
    await story(on, `${name[on]}: never sent, and the wallet has sent other things since: free, once every transfer was read`, async () => {
      // One before it, to the same address and of the same amount, and then two that differ.
      evm().byHand(evmKey.address, THEM_EVM, five);
      await sleep(3 * MIN);
      await build(on);
      await sleep(1_000);
      evm().byHand(evmKey.address, THEM_EVM, five + 1n);
      await sleep(3_000);
      evm().byHand(evmKey.address, ELSEWHERE, five);
      await later(16 * MIN);
      await later(5 * MIN);
      return [truth(on).held === 0 && truth(on).left === 0 && row().state === "EXPIRED", truth(on)];
    });
    await each(on, `${name[on]}: a transfer just like it, so long before it was built: nobody can tell two clocks apart by less than two minutes, and its dollars are held`, [2_000, 30_000, 100_000, 4 * MIN], async (ms) => {
      evm().mines = 300;
      const hash = evm().byHand(evmKey.address, THEM_EVM, five);
      evm().tick();
      await sleep(ms);
      await build(on);
      const words = await forOperators(async () => {
        await later(16 * MIN);
        await later(5 * MIN);
      });
      const held = ms < 2 * MIN;
      const first = truth(on);
      // Once that one is booked as another's, it isn't this one's.
      await build(on, { idempotencyKey: "by-hand-2" });
      if (held) Object.assign(row(1), { state: "CONFIRMED", txId: hash });
      await later(5 * MIN);
      return [first.held === (held ? 5 : 0) && first.wrong.length === 0 && words.length === (held ? 1 : 0) && row().state === "EXPIRED", [first, words, truth(on)]];
    });
    await story(on, `${name[on]}: sent for the wallet by somebody else, which its own count doesn't show: found all the same`, async () => {
      evm().code.add(evmKey.address.toLowerCase());
      await sent({ nonce: null });
      await later(16 * MIN);
      await later(3 * MIN);
      return [isOver(on, 5), truth(on)];
    });
    await story(on, `${name[on]}: something of theirs is still waiting: nothing is given back`, async () => {
      evm().mines = null;
      await sent();
      await later(16 * MIN);
      await later(5 * MIN);
      const waiting = truth(on);
      evm().mines = 2_000;
      await later(3 * MIN);
      return [waiting.held === 5 && isOver(on, 5), [waiting, truth(on)]];
    });
    /** It asks a machine that knows nothing of what waits for its block. */
    const blind = (method: string, tag?: unknown) => (tag === "pending" || method === "eth_getTransactionByHash" ? 10 * DAY : 0);
    const before = async () => {
      evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
    };
    const ONLY = [0, 1, 2].flatMap((seen) => [true, false].map((told) => ({ seen, told }))).filter(({ seen, told }) => told || seen > 0);
    await each(on, `${name[on]}: sent by a page from before, and it waits fifty minutes for its block. Of all the looks only one reaches a machine that knows of it, right when its id is told, or after sixteen or twenty-two minutes: nothing is given back`, ONLY, async ({ seen, told }) => {
      await before();
      evm().mines = 50 * MIN;
      const { withdrawalId, hash } = await sent();
      if (seen > 0) evm().behind = blind;
      if (told) await submit(withdrawalId, { evmTxHash: hash });
      await sleep(11 * MIN);
      for (let n = 1; n <= 6; n++) {
        evm().behind = blind;
        await sleep(5 * MIN);
        if (n === seen) evm().behind = () => 0;
        await opens();
        await sleep(MIN);
      }
      const meanwhile = truth(on);
      evm().behind = () => 0;
      await sleep(10 * MIN);
      await later(5 * MIN);
      return [meanwhile.held === 5 && isOver(on, 5) && row().txId === hash, [meanwhile, truth(on)]];
    });
    await each(on, `${name[on]}: two looks at the same moment, and only some of what they ask reaches a machine that knows of it: once any of them has seen it wait, no later one gives its dollars back`, [true, false].flatMap((told) => upTo(20).map((seed) => ({ told, seed }))), async ({ told, seed }) => {
      const roll = dice(seed);
      await before();
      evm().mines = null;
      evm().behind = blind;
      const { withdrawalId, hash } = await sent();
      if (told) await submit(withdrawalId, { evmTxHash: hash });
      await sleep(18 * MIN);
      let knew = false;
      evm().behind = (method, tag) => {
        if (!blind(method, tag) || roll() < 0.7) return blind(method, tag);
        // What is asked of one that is known by its id: the one, or the other.
        knew = true;
        return 0;
      };
      server.jitter = () => roll() * 40;
      await Promise.all([opens(), opens()]);
      server.jitter = () => 0;
      evm().behind = blind;
      for (let n = 0; n < 3; n++) {
        await sleep(6 * MIN);
        await opens();
      }
      return [truth(on).held === (knew ? 5 : 0), [knew, truth(on)]];
    });
    await each(on, `${name[on]}: a slow look would give its dollars back, and meanwhile another one has seen it wait, its id told or not: held, and then booked`, [false, true], async (told) => {
      await before();
      evm().mines = HOUR;
      evm().behind = blind;
      const { withdrawalId, hash } = await sent();
      if (told) await submit(withdrawalId, { evmTxHash: hash });
      await sleep(16 * MIN);
      await opens();
      await sleep(5 * MIN);
      const { answer } = evm();
      let asked = false;
      let waited = false;
      evm().answer = async (method, params) => {
        // It has heard that nothing waits, and its next answer takes five seconds.
        if (asked && !waited) await sleep(((waited = true), 5_000));
        asked ||= params[1] === "pending";
        return answer.call(evm(), method, params);
      };
      const slow = opens();
      await sleep(2_000);
      evm().behind = () => 0;
      const other = visit();
      await sleep(1_000);
      evm().behind = blind;
      await Promise.all([slow, other]);
      await sleep(MIN);
      const { held } = truth(on);
      evm().behind = () => 0;
      await sleep(40 * MIN);
      await later(5 * MIN);
      return [held === 5 && isOver(on, 5), [held, truth(on)]];
    });
    await each(on, `${name[on]}: a look has just seen it wait, and its next answer takes five seconds. By then another one is done that sees nothing of it, its id told or not: held, and then booked`, [false, true], async (told) => {
      await before();
      evm().mines = HOUR;
      evm().behind = blind;
      const { withdrawalId, hash } = await sent();
      if (told) await submit(withdrawalId, { evmTxHash: hash });
      await sleep(16 * MIN);
      await opens();
      await sleep(5 * MIN);
      const { answer } = evm();
      let [knew, slept] = [false, false];
      evm().answer = async (method, params) => {
        if (knew && !slept) await sleep(((slept = true), 5_000));
        if (knew || params[1] !== "pending") return answer.call(evm(), method, params);
        knew = true;
        evm().behind = () => 0;
        const said = await answer.call(evm(), method, params);
        evm().behind = blind;
        return said;
      };
      const slow = opens();
      await sleep(2_000);
      const other = opens();
      await Promise.all([slow, other]);
      await sleep(MIN);
      const { held } = truth(on);
      evm().behind = () => 0;
      await sleep(40 * MIN);
      await later(5 * MIN);
      return [knew && slept && held === 5 && isOver(on, 5), [knew, slept, held, truth(on)]];
    });
    await story(on, `${name[on]}: a look has seen it wait before its id is told, and then no machine shows it any more: held, until a block takes it an hour later`, async () => {
      await before();
      await sleep(MIN);
      evm().tick();
      evm().mines = null;
      const { withdrawalId, hash } = await sent();
      await sleep(16 * MIN);
      await opens();
      await submit(withdrawalId, { evmTxHash: hash });
      evm().behind = blind;
      await later(16 * MIN);
      for (let n = 0; n < 4; n++) {
        await opens();
        await sleep(5 * MIN);
      }
      const { held } = truth(on);
      evm().behind = () => 0;
      evm().mines = 2_000;
      const times = await untilOver(on, 20);
      return [held === 5 && isOver(on, 5) && row().txId === hash, [held, times, truth(on)]];
    });
    await each(on, `${name[on]}: a page that slept for so long sends it only then, and tells its id. A block takes it after ten minutes, and nobody shows it before: nothing is given back, however often it is looked at`, [16 * MIN, 12 * HOUR], async (ms) => {
      if (on === "bsc") evm().is.counts = evm().is.logs = Infinity;
      await before();
      evm().behind = blind;
      const { withdrawalId } = await build(on);
      await sleep(ms);
      evm().mines = 10 * MIN;
      await submit(withdrawalId, { evmTxHash: evm().byHand(evmKey.address, THEM_EVM, five) });
      for (let n = 0; n < 9; n++) {
        await opens();
        await sleep(MIN);
      }
      const { held } = truth(on);
      await sleep(3 * MIN);
      await later(3 * MIN);
      return [held === 5 && isOver(on, 5), [held, truth(on)]];
    });
    await story(on, `${name[on]}: nothing of theirs waited before it was sent and its id was told. That look doesn't count as the first of two`, async () => {
      evm().code.add(evmKey.address.toLowerCase());
      await before();
      const { withdrawalId } = await build(on);
      await sleep(16 * MIN);
      evm().behind = blind;
      await opens();
      await sleep(MIN);
      evm().mines = 17 * MIN;
      await submit(withdrawalId, { evmTxHash: evm().byHand(evmKey.address, THEM_EVM, five, { nonce: null }) });
      await sleep(15 * MIN);
      await opens();
      await sleep(MIN);
      const { held } = truth(on);
      await sleep(5 * MIN);
      const times = await untilOver(on, 20);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
    await story(on, `${name[on]}: never sent, and looked at again and again: free once two looks that are some minutes apart have said so, and not before`, async () => {
      await before();
      await build(on);
      await sleep(16 * MIN);
      const held: number[] = [];
      for (const ms of [0, 30_000, 60_000, 4 * MIN]) {
        await sleep(ms);
        await opens();
        held.push(truth(on).held);
      }
      return [held.join() === "5,5,5,0" && isOver(on, 0), [held, truth(on)]];
    });
    for (const whose of ["their own", "that of whoever pays the network for them"]) {
      await story(on, `${name[on]}: it was seen waiting, everybody has dropped it, and its turn, ${whose}, goes to something else an hour later: held until then, and then its dollars come back`, async () => {
        await before();
        if (whose !== "their own") evm().code.add(evmKey.address.toLowerCase());
        evm().mines = null;
        const { withdrawalId, hash } = await sent(whose === "their own" ? {} : { nonce: null });
        await submit(withdrawalId, { evmTxHash: hash });
        await sleep(5 * MIN);
        await opens();
        evm().txs = evm().txs.filter((t) => t.hash !== hash);
        for (let n = 0; n < 6; n++) {
          await sleep(10 * MIN);
          await opens();
        }
        const { held } = truth(on);
        evm().mines = 2_000;
        if (whose === "their own") evm().byHand(evmKey.address, ELSEWHERE, 1n);
        else evm().elsewhere = 1;
        const times = await untilOver(on, 20);
        return [held === 5 && times > 1 && isOver(on, 0) && row().failureCode === "TX_DROPPED", [held, times, truth(on)]];
      });
    }
    await story(on, `${name[on]}: its node shows it in its block and never a receipt for it: found by the transfer itself`, async () => {
      evm().receipts = 10 * DAY;
      const { withdrawalId, hash } = await sent();
      await submit(withdrawalId, { evmTxHash: hash });
      await later(16 * MIN);
      return [isOver(on, 5), truth(on)];
    });
    await story(on, `${name[on]}: its node shows the block that it is in, and neither its receipt nor what it moved: held, an operator hears of it once, and it is booked as soon as somebody shows that`, async () => {
      evm().receipts = 10 * DAY;
      const { withdrawalId, hash } = await sent();
      await submit(withdrawalId, { evmTxHash: hash });
      const { answer } = evm();
      evm().answer = async (method, params) => (method === "eth_getLogs" ? { result: [] } : answer.call(evm(), method, params));
      const words = await forOperators(async () => {
        for (let n = 0; n < 4; n++) await later(16 * MIN);
      });
      const meanwhile = truth(on);
      Object.assign(evm(), { answer, receipts: 0 });
      await later(MIN);
      return [meanwhile.held === 5 && words.length === 1 && isOver(on, 5), [words, meanwhile, truth(on)]];
    });
    await story(on, `${name[on]}: a wrong id is reported: the transfer counts, and not the id`, async () => {
      const { withdrawalId, hash } = await sent();
      await submit(withdrawalId, { evmTxHash: NOWHERE });
      await later(2 * MIN);
      const early = truth(on);
      await later(15 * MIN);
      await later(3 * MIN);
      return [early.held === 5 && isOver(on, 5) && row().txId === hash, [early, truth(on), row().txId]];
    });
    await story(on, `${name[on]}: a wrong id, and nothing was sent: free after a quarter of an hour`, async () => {
      const { withdrawalId } = await build(on);
      await submit(withdrawalId, { evmTxHash: NOWHERE });
      await later(16 * MIN);
      await later(5 * MIN);
      return [isOver(on, 0) && row().failureCode === "TX_DROPPED", truth(on)];
    });
    await story(on, `${name[on]}: the id of somebody else's transfer to the same address: not theirs, and nothing is booked on it`, async () => {
      const { withdrawalId } = await build(on);
      evm().coins.set(ELSEWHERE, five);
      const hash = evm().byHand(ELSEWHERE, THEM_EVM, five);
      await submit(withdrawalId, { evmTxHash: hash });
      await later(16 * MIN);
      await later(5 * MIN);
      return [truth(on).left === 0 && truth(on).held === 0 && row().state === "FAILED", truth(on)];
    });
    await story(on, `${name[on]}: the id of another transfer of their own: not this one`, async () => {
      const { withdrawalId } = await build(on);
      const hash = evm().byHand(evmKey.address, ELSEWHERE, five);
      await submit(withdrawalId, { evmTxHash: hash });
      await later(16 * MIN);
      await later(5 * MIN);
      return [truth(on).left === 0 && truth(on).held === 0 && row().state === "FAILED", truth(on)];
    });
    await story(on, `${name[on]}: one transfer, and a second cash-out that claims it: booked once`, async () => {
      const first = await sent();
      await submit(first.withdrawalId, { evmTxHash: first.hash });
      await later(10_000);
      const second = await build(on, { idempotencyKey: "by-hand-2" });
      const said = await submit(second.withdrawalId, { evmTxHash: first.hash });
      await later(16 * MIN);
      await later(5 * MIN);
      return [isOver(on, 5) && truth(on).rows[0] === "CONFIRMED", [said, truth(on)]];
    });
    await story(on, `${name[on]}: the first try fails on the network and a second goes, told of the first: found`, async () => {
      const { withdrawalId } = await build(on);
      evm().fails = true;
      const hash = evm().byHand(evmKey.address, THEM_EVM, five);
      await sleep(evm().mines! + 1_000);
      evm().tick();
      evm().fails = false;
      evm().byHand(evmKey.address, THEM_EVM, five);
      await submit(withdrawalId, { evmTxHash: hash });
      await later(3 * MIN);
      return [isOver(on, 5) && row().txId !== hash, truth(on)];
    });
    await story(on, `${name[on]}: two that were built for the same before anybody looked for twins, and one transfer: booked on one, and the other free`, async () => {
      await build(on);
      const { destination } = row() as unknown as { destination: string };
      Object.assign(row(), { destination: ELSEWHERE });
      await build(on, { idempotencyKey: "by-hand-2" });
      Object.assign(row(), { destination });
      await sleep(1_000);
      evm().byHand(evmKey.address, THEM_EVM, five);
      await later(16 * MIN);
      await later(5 * MIN);
      return [isOver(on, 5) && truth(on).rows.sort().join() === "CONFIRMED,EXPIRED ABANDONED_BEFORE_SIGNING", truth(on)];
    });
    await story(on, `${name[on]}: whoever answers for the transfers is six minutes behind: nothing is given back on that`, async () => {
      evm().code.add(evmKey.address.toLowerCase());
      await build(on);
      await sleep(12 * MIN);
      evm().byHand(evmKey.address, THEM_EVM, five, { nonce: null });
      evm().lag = 6 * MIN;
      await later(3 * MIN + 5_000);
      await later(MIN);
      const { held } = truth(on);
      // One that says so is not asked the same about fewer blocks.
      const asked = evm().asked.filter((method) => method === "eth_getLogs").length;
      evm().lag = 0;
      await later(MIN);
      await later(5 * MIN);
      return [held === 5 && (!evm().is.ahead || asked <= 4) && isOver(on, 5), [held, asked, truth(on)]];
    });
    await each(on, `${name[on]}: this node stands still, from so long after it was built on: nothing is given back on what it doesn't show`, [-20 * MIN, 500, 5 * MIN], async (ms) => {
      evm().stands = Date.now() + ms;
      const { hash } = await sent();
      await later(16 * MIN);
      const { held } = truth(on);
      evm().stands = Infinity;
      await later(1_000);
      return [held === 5 && isOver(on, 5) && row().txId === hash, [held, truth(on)]];
    });
    await each(on, `${name[on]}: its id is reported just as its dollars are given back: one or the other`, upTo(60), async (n) => {
      const { withdrawalId } = await build(on);
      await sleep(16 * MIN);
      await visit();
      await sleep(5 * MIN);
      let steps = 0;
      let said: Said | undefined;
      const report = async () => {
        evm().mines = null;
        const hash = evm().byHand(evmKey.address, THEM_EVM, five);
        said = (await submit(withdrawalId, { evmTxHash: hash }))?.body as Said;
        // Where it comes too late, the network has dropped it as well.
        if (said.sent === false) evm().txs = evm().txs.filter((t) => t.hash !== hash);
        evm().mines = 2_000;
      };
      server.jitter = () => (++steps === n ? (void report(), 400) : 0);
      await visit();
      if (steps < n) return [isOver(on, 0), truth(on)];
      await until(() => said !== undefined);
      await later(20 * MIN);
      return [isOver(on, said!.sent === false ? 0 : 5), [said, truth(on)]];
    });
    const REFUSED = "An earlier one isn't settled yet. Try again in 15 minutes.";
    await each(on, `${name[on]}: the same again while nobody knows what became of that one: refused with words that hold whether it went or not, and nothing more is held`, [true, false], async (goes) => {
      if (goes) await sent();
      else await build(on);
      const said = (await build(on, { idempotencyKey: "by-hand-2" })) as Said & { detail?: string };
      const t = truth(on);
      return [said.error === "ALREADY_ON_ITS_WAY" && said.detail === REFUSED && !said.payload && t.held === 5 && t.wrong.length === 0, [said, t]];
    });
  }
  await story("robinhood", "in a block in the very second in which it was built, and blocks know whole seconds only: its own", async () => {
    await sleep(1_100 - (Date.now() % 1_000));
    net.robinhood.mines = 50;
    await build("robinhood");
    net.robinhood.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(3 * MIN);
    await opens();
    const second = (ms: number) => Math.floor(ms / 1_000);
    return [second((db.rows("withdrawal")[0].createdAt as Date).getTime()) === second(net.robinhood.txs[0].mined!) && isOver("robinhood", 5), truth("robinhood")];
  });
  for (const on of EVM) {
    await story(on, `${name[on]}: sent only just now, by a page that slept, and looked at before every machine has that block: held, and then found`, async () => {
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      await build(on);
      await sleep(16 * MIN);
      net[on].byHand(evmKey.address, THEM_EVM, on === "bsc" ? 5n * 10n ** 18n : 5_000_000n);
      await sleep(25_000);
      await opens();
      const { held } = truth(on);
      const times = await untilOver(on, 3);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
  }
  /** Built, and looked at after a quarter of an hour, when nothing of theirs waited and nobody answered for the transfers.
   *  That is ten minutes ago. */
  const lookedAtOnce = async (on: (typeof EVM)[number]) => {
    await build(on);
    await sleep(5 * MIN);
    net[on].byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(11 * MIN);
    const { answer } = net[on];
    net[on].answer = async (method, params) => (method === "eth_getLogs" ? "busy" : answer.call(net[on], method, params));
    await opens();
    net[on].answer = answer;
    await sleep(10 * MIN);
  };
  for (const on of EVM) {
    await story(on, `${name[on]}: this node stands still since twenty minutes ago, and a page that slept has sent it ten minutes ago: held, and then found`, async () => {
      await build(on);
      await sleep(16 * MIN);
      net[on].stands = Date.now();
      await sleep(10 * MIN);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(10 * MIN);
      await opens();
      const { held } = truth(on);
      net[on].stands = Infinity;
      const times = await untilOver(on, 3);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
    await story(on, `${name[on]}: a page that slept sends it between two looks, and at the second one it still waits for its block: held, and then found`, async () => {
      await lookedAtOnce(on);
      net[on].mines = 10 * MIN;
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(MIN);
      await opens();
      const { held } = truth(on);
      await sleep(10 * MIN);
      const times = await untilOver(on, 3);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
    await story(on, `${name[on]}: a page that slept sends it between two looks, a minute before the second one: held, and then found`, async () => {
      await lookedAtOnce(on);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(MIN);
      await opens();
      const { held } = truth(on);
      const times = await untilOver(on, 3);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
    await story(on, `${name[on]}: the same, and a machine that is ninety seconds behind is asked how many they have sent: found all the same`, async () => {
      await lookedAtOnce(on);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(MIN);
      net[on].behind = (method) => (method === "eth_getTransactionCount" ? 90_000 : 0);
      await opens();
      const { free } = truth(on);
      const times = await untilOver(on, 3);
      return [free === 95 && isOver(on, 5), [free, times, truth(on)]];
    });
    await story(on, `${name[on]}: a wallet that others can move, and it leaves a minute before the look that would give its dollars back: found`, async () => {
      net[on].code.add(evmKey.address.toLowerCase());
      await build(on);
      await sleep(16 * MIN);
      await opens();
      const { held } = truth(on);
      await sleep(10 * MIN);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"), { nonce: null });
      await sleep(MIN);
      await opens();
      const { free } = truth(on);
      const times = await untilOver(on, 3);
      return [held === 5 && free === 95 && isOver(on, 5), [held, free, times, truth(on)]];
    });
    await story(on, `${name[on]}: what waits is asked of a machine that is five minutes behind, and it is in a block since a minute ago: held, and then found`, async () => {
      await build(on);
      await sleep(16 * MIN);
      net[on].behind = (_, tag) => (tag === "pending" ? 5 * MIN : 0);
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(MIN);
      await opens();
      const { held } = truth(on);
      const times = await untilOver(on, 3);
      return [held === 5 && isOver(on, 5), [held, times, truth(on)]];
    });
  }
  for (const on of EVM) {
    await story(on, `${name[on]}: the first thing that ever leaves them is sent by a page that slept, and a minute later a machine that is ninety seconds behind says that they have sent nothing: held, and then found`, async () => {
      await build(on);
      await sleep(16 * MIN);
      if (on === "hyperevm") {
        // It can't say that of a block, so nobody believes it there at the first look.
        await opens();
        await sleep(10 * MIN);
      }
      net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"));
      await sleep(MIN);
      net[on].behind = (method) => (method === "eth_getTransactionCount" ? 90_000 : 0);
      await opens();
      const { free } = truth(on);
      const times = await untilOver(on, 3);
      return [free === 95 && isOver(on, 5), [free, times, truth(on)]];
    });
  }
  await each("hyperevm", "they have never sent anything, and it was never sent either: back at the second look, and nothing has to be read for it", [20 * MIN, 10 * HOUR, 30 * DAY], async (ms) => {
    await build("hyperevm");
    await sleep(ms);
    await opens();
    const { held } = truth("hyperevm");
    await sleep(5 * MIN);
    await opens();
    const read = net.hyperevm.asked.filter((method) => method === "eth_getLogs").length;
    return [held === 5 && isOver("hyperevm", 0) && read <= 1, [held, read, truth("hyperevm")]];
  });
  const WAYS = ["arrived", "never sent", "another had its turn"] as const;
  /** So long ago, on HyperEVM, and it is looked at every five minutes. `takes`: what its node answers in one look. */
  const atABusyNode = async (how: (typeof WAYS)[number], ago: number, most: number, takes: () => (method: string, params: unknown[]) => boolean) => {
    const node = net.hyperevm;
    const { answer } = node;
    node.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(MIN);
    if (how === "another had its turn") {
      node.sends = ["gone"];
      await leftAlone("hyperevm");
      node.byHand(evmKey.address, ELSEWHERE, 1n);
    } else {
      await build("hyperevm");
      await sleep(5_000);
      if (how === "arrived") node.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    }
    await sleep(ago);
    let looks = 0;
    for (; truth("hyperevm").held > 0 && looks < most; looks++) {
      const answers = takes();
      node.answer = async (method, params) => (answers(method, params) ? answer.call(node, method, params) : "busy");
      await opens();
      await sleep(5 * MIN);
    }
    return [isOver("hyperevm", how === "arrived" ? 5 : 0), [looks, truth("hyperevm")]] as [boolean, unknown];
  };
  await each("hyperevm", "its node answers seven questions a look and no more: an hour later it still ends the way it went", WAYS, async (how) =>
    atABusyNode(how, HOUR, 30, () => {
      let left = 7;
      return () => left-- > 0;
    })
  );
  await each("hyperevm", "its node counts the blocks that it is asked about, and never answers for a thousand: it is asked for fewer, and three hours later it still ends the way it went", WAYS, async (how) => {
    let tooMany = 0;
    const [over, what] = await atABusyNode(how, 3 * HOUR, 20, () => {
      let left = 900;
      return (method, params) => {
        if (method !== "eth_getLogs") return true;
        const [{ fromBlock, toBlock }] = params as [{ fromBlock: string; toBlock: string }];
        const blocks = Number(toBlock) - Number(fromBlock) + 1;
        if (blocks > 900) tooMany++;
        if (blocks > left) return false;
        left -= blocks;
        return true;
      };
    });
    // viem asks everything twice that is turned away like this.
    return [over && tooMany === 2, [tooMany, what]];
  });
  await story("base", "another node of Base's, that says what a wallet has sent by now whatever the block: found ten hours later", async () => {
    net.base.is.counts = "now";
    await build("base");
    await sleep(5_000);
    net.base.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(10 * HOUR);
    const times = await untilOver("base", 20);
    return [isOver("base", 5), [times, truth("base")]];
  });
  await story("base", "the same node, and a page that slept sends it between two looks, a minute before the second one: held, and then found", async () => {
    net.base.is.counts = "now";
    await lookedAtOnce("base");
    net.base.byHand(evmKey.address, THEM_EVM, 5_000_000n);
    await sleep(MIN);
    await opens();
    const { held } = truth("base");
    const times = await untilOver("base", 3);
    return [held === 5 && isOver("base", 5), [held, times, truth("base")]];
  });
  for (const on of ["base", "ethereum"] as const) {
    await story(on, `${name[on]}: sent only just now, and the machine that answers for the transfers hasn't got that far and doesn't say so: held, and then found`, async () => {
      net[on].code.add(evmKey.address.toLowerCase());
      await build(on);
      await sleep(16 * MIN);
      net[on].behind = (method) => (method === "eth_getLogs" ? 45_000 : 0);
      net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n, { nonce: null });
      await sleep(20_000);
      await opens();
      const { held } = truth(on);
      for (let n = 0; n < 3; n++) {
        await sleep(5 * MIN);
        await opens();
      }
      return [held === 5 && isOver(on, 5), [held, truth(on)]];
    });
  }
  for (const [on, how, words] of [
    ["bsc", "busy", "429"],
    ["base", "busy", "429"],
    ["base", { error: { code: -32_011, message: "request limit reached" } }, "request limit reached"],
    ["hyperevm", "busy", "rate limited"],
  ] as const) {
    await story(on, `${name[on]}: its node is too busy for the transfers, and says "${words}": that look asks no more, the log says why, and later ones end it`, async () => {
      await build(on);
      await sleep(MIN);
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(15 * MIN);
      const { answer } = net[on];
      let asked = 0;
      net[on].answer = async (method, params) => (method === "eth_getLogs" ? (asked++, how) : answer.call(net[on], method, params));
      const warned = await logged("warn", opens);
      const held = truth(on).held;
      net[on].answer = answer;
      await untilOver(on, 2);
      // viem asks once more by itself, for most of them. And HyperEVM's may still answer for fewer blocks.
      return [held === 5 && asked > 0 && asked <= (on === "hyperevm" ? 4 : 2) && warned.some((one) => one.includes(words)) && isOver(on, 0), [held, asked, warned, truth(on)]];
    });
  }
  await story("base", "something in between turns away whatever is more than fifty blocks, with a bare 413: read bit by bit, and its dollars come back", async () => {
    const { answer } = net.base;
    net.base.answer = async (method, params) => {
      const [q] = params as [{ fromBlock: string; toBlock: string }];
      return method === "eth_getLogs" && Number(q.toBlock) - Number(q.fromBlock) >= 50 ? { bare: 413 } : answer.call(net.base, method, params);
    };
    await build("base");
    await sleep(MIN);
    net.base.byHand(evmKey.address, ELSEWHERE, 1n);
    await sleep(15 * MIN);
    const times = await untilOver("base", 3);
    return [isOver("base", 0) && net.base.asked.includes("eth_getLogs"), [times, truth("base")]];
  });
  await story("base", "half as many blocks in one question as it used to take, and a wallet whose own count doesn't show what leaves it: read bit by bit, and nothing is given back before all of it is", async () => {
    net.base.code.add(evmKey.address.toLowerCase());
    net.base.is.range = 50;
    await build("base");
    await sleep(20 * MIN);
    let times = 0;
    for (; truth("base").held === 5 && times < 60; times++) {
      await opens();
      await sleep(MIN);
    }
    // 20 minutes are 6,000 blocks.
    return [times > 4 && isOver("base", 0) && net.base.asked.filter((method) => method === "eth_getLogs").length >= 120, [times, truth("base")]];
  });
  for (const on of ["robinhood", "base"] as const) {
    await story(on, `${name[on]}: a page that slept sends twenty minutes later, when it was closed: its id is written down, and everybody hears that it isn't booked`, async () => {
      const { withdrawalId } = await build(on);
      await later(16 * MIN);
      await later(3 * MIN);
      const free = isOver(on, 0);
      await sleep(MIN);
      const evmTxHash = net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(3_000);
      const said: Awaited<ReturnType<typeof submit>>[] = [];
      const words = await forOperators(async () => void said.push(await submit(withdrawalId, { evmTxHash }), await submit(withdrawalId, { evmTxHash })));
      const told = words.length === 1 && words[0].includes(evmTxHash) && said.every((r) => r?.status === 409 && (r.body as Said).sent === false);
      return [free && told && row().txId === evmTxHash && row().failureCode === "BROADCAST_AFTER_RESOLVE" && row().state === "EXPIRED", [said, words, row().txId, truth(on)]];
    });
    await story(on, `${name[on]}: it is booked, and then a page that slept tells of another one: an operator hears of it, and the one that is booked stays`, async () => {
      const { withdrawalId } = await build(on);
      await sleep(1_000);
      const booked = net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await later(3 * MIN);
      const evmTxHash = net[on].byHand(evmKey.address, THEM_EVM, 5_000_000n);
      await sleep(3_000);
      const words = await forOperators(() => submit(withdrawalId, { evmTxHash }));
      const t = truth(on);
      return [words.length === 1 && words[0].includes(evmTxHash) && row().txId === booked && t.rows.join() === "CONFIRMED" && t.left === 5 && t.held === 0, [words, row().txId, t]];
    });
  }

  section("a page that shows their balance");
  for (const on of ALL) {
    await each(on, `${name[on]}: something is held for one that nobody sees to: it is looked at, and the figure is right from then on`, [true, false], async (went) => {
      if (!went) net[on].sends = ["gone"];
      await leftAlone(on);
      if (!went && on !== "solana") net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(20 * MIN);
      const page = new Page();
      let times = 0;
      for (; truth(on).held === 5 && times < 3; times++) {
        await page.showsBalance();
        await sleep(5 * MIN);
      }
      const moved = page.moved;
      await page.showsBalance();
      await sleep(MIN);
      // HyperEVM's node is asked twice. Each time the balance and what has become of it, and at last the balance alone.
      const all = times === (on === "hyperevm" && !went ? 2 : 1) && page.posts === 2 * times + 1;
      return [all && isOver(on, went ? 5 : 0) && moved === 1 && page.moved === 1, [times, truth(on), moved, page.posts]];
    });
  }
  for (const on of BOTH) {
    /** So often this page has asked what became of it, while it read the balance every five seconds for five minutes. */
    const asks = async () => {
      const page = new Page();
      let n = 0;
      page.line = (_, path) => {
        if (path === "/api/withdrawals/open") n++;
        return "ok";
      };
      for (let k = 0; k < 60; k++) {
        await page.showsBalance();
        await sleep(5_000);
      }
      return n;
    };
    await story(on, `${name[on]}: while it is held, that is asked once a minute, and never by a developer's page`, async () => {
      await build(on);
      net[on].down = true;
      const n = await asks();
      Object.assign(process.env, { NODE_ENV: "development" });
      try {
        const developers = await asks();
        return [n === 5 && developers === 0 && truth(on).held === 5, [n, developers, truth(on)]];
      } finally {
        Object.assign(process.env, { NODE_ENV: "test" });
      }
    });
    await story(on, `${name[on]}: nothing is held: it isn't asked at all`, async () => {
      await new Page().slide({ on });
      const n = await asks();
      return [n === 0 && isOver(on, 5), [n, truth(on)]];
    });
  }

  section("where Sigma pays the network, and somebody else signs and sends");
  for (const on of EVM) {
    const evm = () => net[on];
    /** It goes from the wallet, and another account has sent it. */
    const goes = async () => {
      evm().code.add(evmKey.address.toLowerCase());
      return evm().byHand(evmKey.address, THEM_EVM, on === "bsc" ? 5n * 10n ** 18n : 5_000_000n, { nonce: null });
    };
    const sponsored = (send: () => Promise<Hex>, device?: Device) => {
      const page = new Page(device);
      const asked = { times: 0 };
      page.sponsor = async () => {
        asked.times++;
        await sleep(1_500);
        return send();
      };
      return { page, asked };
    };
    await story(on, `${name[on]}: held from the build on, sent once, and it arrives`, async () => {
      const { page, asked } = sponsored(goes);
      const slide = page.slide({ on });
      await until(() => asked.times > 0);
      const held = truth(on).held;
      const end = await slide;
      return [held === 5 && end.ok && isOver(on, 5) && asked.times === 1 && page.signed === 0, [held, end, truth(on)]];
    });
    await story(on, `${name[on]}: it is sent, and its id never comes back: found by its transfer within the slide`, async () => {
      const { page, asked } = sponsored(async () => {
        await goes();
        throw new Error("timeout");
      });
      const end = await page.slide({ on });
      return [end.ok && asked.times === 1 && isOver(on, 5) && page.news.length === 0 && page.device.kept.size === 0, [end, asked, truth(on), page.news]];
    });
    await story(on, `${name[on]}: the same, and it takes ten minutes to get there: looked for, and never sent a second time`, async () => {
      evm().mines = 10 * MIN;
      const { page, asked } = sponsored(async () => {
        await goes();
        throw new Error("timeout");
      });
      const end = await page.slide({ on });
      const again = await page.slide({ on });
      await sleep(25 * MIN);
      return [!end.ok && end.balanceReleased === false && !again.ok && asked.times === 1 && isOver(on, 5) && page.news.length === 1 && SENT.test(page.news[0]), [end, again, asked, truth(on), page.news]];
    });
    await story(on, `${name[on]}: told that it is on its way, and slid again for a second one while it still waits: they hear just that, and it is given to nobody`, async () => {
      evm().mines = 12 * MIN;
      const { page, asked } = sponsored(goes);
      const ends = [await page.slide({ on }), await page.slide({ on })];
      await sleep(30 * MIN);
      return [ends[0].ok && isWaiting(ends[1]) && asked.times === 1 && isOver(on, 5) && page.news.length === 0 && page.device.kept.size === 0, [ends, asked, truth(on), page.news]];
    });
    await each(on, `${name[on]}: it is not sent at all: the page alone finds that out after a quarter of an hour, whether the wallet has ever sent anything or not`, [false, true], async (before) => {
      if (before) evm().byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(MIN);
      const { page } = sponsored(async () => Promise.reject(new Error("policy")));
      const end = await page.slide({ on });
      const early = truth(on).held;
      await sleep(30 * MIN);
      return [!end.ok && early === 5 && isOver(on, 0) && page.news.length === 0 && page.device.kept.size === 0, [end, early, truth(on), page.news]];
    });
    await each(on, `${name[on]}: the page is closed at any moment, opened again, and slid again: it is given to them once`, upTo(12), async (n) => {
      const device = new Device();
      const first = sponsored(goes, device);
      first.page.closes = n;
      void first.page.slide({ on });
      await sleep(6_000);
      const over = device.kept.size === 0;
      const second = sponsored(goes, device);
      second.page.takeUp();
      if (!over) void second.page.slide({ on });
      await sleep(30 * MIN);
      const times = first.asked.times + second.asked.times;
      // Closed just as it was being handed to them, it may have got there. So it isn't again.
      return [times <= 1 && isOver(on, 5 * times) && (times === 1 || n === 3), [first.asked, second.asked, truth(on), second.page.news]];
    });
    await story(on, `${name[on]}: the other device meanwhile: it sends nothing of its own`, async () => {
      const [a, b] = [sponsored(goes), sponsored(goes)];
      const slide = a.page.slide({ on });
      await until(() => a.asked.times > 0);
      const ends = [await b.page.slide({ on }), await slide];
      return [ends.every((e) => e.ok) && b.asked.times === 0 && isOver(on, 5), [ends, truth(on)]];
    });
  }

  for (const on of EVM) {
    await each(on, `${name[on]}: a block takes it after so long: nothing is given back before, and it is booked`, [10 * MIN, 25 * MIN, 50 * MIN], async (ms) => {
      net[on].byHand(evmKey.address, ELSEWHERE, 1n);
      await sleep(HOUR);
      net[on].code.add(evmKey.address.toLowerCase());
      net[on].mines = ms;
      const page = new Page();
      page.sponsor = async () => net[on].byHand(evmKey.address, THEM_EVM, rawOf(on, "5000000"), { nonce: null });
      const end = await page.slide({ on });
      let least = 5;
      for (let n = 0; n * 5 * MIN < ms - 5 * MIN; n++) {
        least = Math.min(least, truth(on).held);
        await sleep(5 * MIN);
        await opens();
      }
      await sleep(5 * MIN);
      await later(5 * MIN);
      return [end.ok && least === 5 && isOver(on, 5) && page.news.length === 0, [end, least, truth(on), page.news]];
    });
  }

  section("who asks, and with what");
  for (const on of BOTH) {
    const other = on === "solana" ? "robinhood" : "solana";
    await story(on, `${name[on]}: only bytes that were built here, signed by a wallet of theirs`, async () => {
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const small = (await build(on, { signFirst: true, idempotencyKey: "by-hand-2", amountMicroUsd: "1000000" })).payload!;
      const theirs = on === "solana" ? { signedTx: sign.solana(payload!, stranger.sol) } : { signedEvmTx: await sign.evm(payload!, 0, stranger.evm) };
      const tries: [object, string][] = [
        [await handIn(on, small), "TX_DOES_NOT_MATCH_WITHDRAWAL"],
        on === "solana" ? [theirs, "TX_NOT_SIGNED"] : [theirs, "SIGNER_NOT_A_LINKED_WALLET"],
        on === "solana" ? [{ signedTx: payload! }, "TX_NOT_SIGNED"] : [{ signedEvmTx: "0x02c0" }, "UNPARSEABLE_TX"],
        on === "solana" ? [{ signedTx: "0x0102" }, "UNPARSEABLE_TX"] : [{ signedEvmTx: "0x" }, "INVALID_BODY"],
        [on === "solana" ? { signedEvmTx: "0x02" } : { signedTx: "0x0102" }, "SUBMIT_KIND_MISMATCH"],
        [{}, "INVALID_BODY"],
      ];
      if (on !== "solana") {
        const right = await sign.evm(payload!);
        // Something behind the end of it, and its length written longer than it has to be.
        for (const odd of [`${right}00`, right.replace(/^0x02f8/, "0x02f900")]) tries.push([{ signedEvmTx: odd }, "UNPARSEABLE_TX"]);
      }
      const said: unknown[] = [];
      for (const [body, want] of tries) {
        const res = await submit(withdrawalId, body);
        said.push([want, (res?.body as Said).error, res?.status]);
      }
      // Right in every way, and the wallet is not theirs any more.
      for (const wallet of db.rows("wallet")) wallet.userId = "somebody-else";
      const gone = (await submit(withdrawalId, await handIn(on, payload!)))?.body as Said;
      said.push(["SIGNER_NOT_A_LINKED_WALLET", gone.error, 0]);
      return [said.every((s) => (s as string[])[0] === (s as string[])[1]) && handed(on) === 0 && isOver(on, 0) && truth(on).rows.join() === "SIGNING,SIGNING", [said, truth(on)]];
    });
    await story(on, `${name[on]}: nobody else's, and nobody's who is not signed in`, async () => {
      const { withdrawalId, payload } = await build(on, { signFirst: true });
      const signed = await handIn(on, payload!);
      const all = async () => [await serve("/api/withdrawals", {}), await serve(`/api/withdrawals/${withdrawalId}`), await submit(withdrawalId, signed), await serve("/api/withdrawals/open")].map((r) => r?.status);
      server.signedIn = null;
      const nobody = await all();
      server.signedIn = { id: "somebody-else" };
      const someone = await all();
      return [nobody.join() === "401,401,401,401" && someone.join() === "400,404,404,200" && handed(on) === 0 && truth(on).rows.join() === "SIGNING" && isOver(on, 0), [nobody, someone, truth(on)]];
    });
    await each(on, `${name[on]}: a page whose clock was set right just now: what they know of, from a few minutes ago, is not this one`, [HOUR, 30 * 365 * DAY, 1e300], async (sinceMs) => {
      const first = await new Page().slide({ on });
      await sleep(5 * MIN);
      const { withdrawalId, payload } = await build(on, { signFirst: true, known: [first.ok && first.withdrawalId] });
      const said = (await submit(withdrawalId, { ...(await handIn(on, payload!, 1)), sinceMs }))?.body as Said;
      await sleep(MIN);
      await visit();
      return [said.withdrawalId === withdrawalId && isOver(on, 10), [said, truth(on)]];
    });
    await story(on, `${name[on]}: a request that makes no sense, and a destination of their own`, async () => {
      const mine = on === "solana" ? solKey.publicKey.toBase58() : evmKey.address;
      const said = [
        await build(on, { amountMicroUsd: "5.5" }),
        await build(on, { amountMicroUsd: "999999" }),
        await build(on, { destination: on === "solana" ? THEM_EVM : THEM }),
        await build(on, { destination: mine }),
        await build(other, {}),
      ].map((s) => s.error);
      return [said.join() === "INVALID_BODY,AMOUNT_TOO_SMALL,INVALID_DESTINATION,DESTINATION_IS_YOUR_OWN_WALLET,INSUFFICIENT_CUSTODY_ON_CHAIN" && db.rows("withdrawal").length === 0 && isOver(on, 0), [said, truth(on)]];
    });
    await each(on, `${name[on]}: who is asking can't be read for a second, at any request of it: it goes`, upTo(plain[on].posts), async (n) => {
      const page = new Page();
      page.line = (k) => {
        if (k === n) {
          server.signedIn = null;
          void sleep(1_000).then(() => (server.signedIn = { id: ME }));
        }
        return "ok";
      };
      const end = await page.slide({ on });
      return [end.ok && isOver(on, 5) && page.signed === 1, [end, truth(on)]];
    });
    await each(on, `${name[on]}: nobody is signed in any more as it is built, or as it is handed in: they hear it in seconds`, [1, 2], async (n) => {
      const page = new Page();
      let since = 0;
      page.line = (k) => {
        if (k === n) [server.signedIn, since] = [null, Date.now()];
        return "ok";
      };
      const end = await page.slide({ on });
      return [!end.ok && end.error === "UNAUTHENTICATED" && Date.now() - since < 10_000 && isOver(on, 0), [end, Date.now() - since, truth(on)]];
    });
    await story(on, `${name[on]}: they are signed out between the signature and the hand-in's answer: told once they are back`, async () => {
      const page = new Page();
      page.line = (_, path) => {
        if (!path.endsWith("/submit") || net[on].lastSent > 0) return "ok";
        void until(() => net[on].lastSent > 0).then(() => (server.signedIn = null));
        return "deaf";
      };
      const end = await page.slide({ on });
      page.open = false;
      await sleep(MIN);
      server.signedIn = { id: ME };
      const back = new Page(page.device);
      back.takeUp();
      await sleep(5 * MIN);
      return [!end.ok && end.error === "UNAUTHENTICATED" && end.balanceReleased === undefined && isOver(on, 5) && back.news.length === 1 && SENT.test(back.news[0]), [end, truth(on), back.news]];
    });
    await story(on, `${name[on]}: another account on the same device: theirs are left alone`, async () => {
      const first = new Page();
      first.closes = 4;
      void first.slide({ on });
      await sleep(MIN);
      const other = new Page(first.device, "somebody else");
      other.takeUp();
      await sleep(10 * MIN);
      return [first.device.kept.size === 1 && other.posts === 0 && other.news.length === 0, [other.posts, other.news]];
    });
    const moments = upTo(plain[on].did + 4).flatMap((n) => [0, 1_000].flatMap((ms) => [0, 1].map((deaf) => ({ n, ms, deaf }))));
    await each(on, `${name[on]}: another tab changes the account, at any moment of it: the other one pays nothing, and the first is told how it ended`, moments, async ({ n, ms, deaf }) => {
      const second = await secondAccount(on);
      const page = new Page();
      // The answer to the first hand-in gets lost, or none does.
      let handIns = 0;
      page.line = (_, path) => (path.endsWith("/submit") && ++handIns <= deaf ? "deaf" : "ok");
      page.does = (k) => {
        if (k !== n) return;
        server.signedIn = second;
        void sleep(ms).then(() => (page.keys = second.keys));
      };
      await page.slide({ on });
      await sleep(MIN);
      page.open = false;
      const theirs = db.rows("withdrawal", { userId: second.id }).filter((w) => w.state !== "SIGNING");
      server.signedIn = { id: ME };
      new Page(page.device).takeUp();
      await sleep(20 * MIN);
      await visit();
      const { arrived } = truth(on);
      const last = page.device.heard.at(-1);
      return [theirs.length === 0 && isOver(on, arrived, 200) && [0, 5].includes(arrived) && last === (arrived === 5 ? "sent" : "not sent") && page.device.kept.size === 0, [truth(on), theirs, page.device.heard]];
    });
    await story(on, `${name[on]}: a browser that stores nothing: the page remembers it, and the same is not sent twice`, async () => {
      const page = new Page();
      page.device.stores = false;
      let n = 0;
      page.line = (_, path) => (path.endsWith("/submit") && ++n < 60 ? "deaf" : "ok");
      const ends = [await page.slide({ on }), await page.slide({ on })];
      return [ends[1].ok && isOver(on, 5) && page.signed === 1 && page.device.kept.size === 0, [ends, truth(on)]];
    });
  }
  await story("robinhood", "signed bytes whose letters are written in capitals: the same ones, and they go once", async () => {
    const { withdrawalId, payload } = await build("robinhood", { signFirst: true });
    const right = await sign.evm(payload!);
    const said = [await submit(withdrawalId, { signedEvmTx: `0x${right.slice(2).toUpperCase()}` }), await submit(withdrawalId, { signedEvmTx: right })];
    await sleep(MIN);
    return [said.every((r) => r?.status === 200) && isOver("robinhood", 5), [said, truth("robinhood")]];
  });
  await story("solana", "a page opens where nothing is left over: it asks nothing", async () => {
    const page = new Page();
    page.takeUp();
    await sleep(20 * MIN);
    return [page.posts === 0, page.posts];
  });
  for (const on of BOTH) {
    await story(on, `${name[on]}: a developer who looks at somebody else's pages: nothing of theirs is closed or booked`, async () => {
      await build(on);
      await sleep(20 * MIN);
      Object.assign(process.env, { NODE_ENV: "development", SIGMA_DEV_PREVIEW_SESSION: "1" });
      try {
        const asked = net[on].asked.length;
        await visit();
        const said = (await serve(`/api/withdrawals/${row().id}`))?.body as Said;
        await build(on, { idempotencyKey: "by-hand-2", amountMicroUsd: "99000000" });
        await sleep(MIN);
        const t = truth(on);
        return [said.state === "SIGNING" && said.sent === null && t.held === 5 && t.rows.join() === "SIGNING" && net[on].asked.length === asked, [said, t]];
      } finally {
        Object.assign(process.env, { NODE_ENV: "test", SIGMA_DEV_PREVIEW_SESSION: "" });
      }
    });
  }

  await each("solana", "the same developer buys something: an order of theirs that nobody signed stays as it is, and only then. Anybody else's own purchase closes it", ["5000000", "5000000000"].flatMap((amountMicroUsd) => [true, false].map((developer) => ({ amountMicroUsd, developer }))), async ({ amountMicroUsd, developer }) => {
    await leftOrder();
    if (developer) Object.assign(process.env, { NODE_ENV: "development", SIGMA_DEV_PREVIEW_SESSION: "1" });
    try {
      const said = await serve("/api/intents/quote", { targetChain: "robinhood", targetToken: EVM_NATIVE_TOKENS[0], amountMicroUsd, slippagePct: 5, idempotencyKey: "a-purchase" });
      await sleep(MIN);
      const { state } = db.rows("crossChainIntent", { id: "an-order" })[0];
      return [state === (developer ? "SIGNING" : "EXPIRED"), [said, state, net.solana.asked]];
    } finally {
      Object.assign(process.env, { NODE_ENV: "test", SIGMA_DEV_PREVIEW_SESSION: "" });
    }
  });

  section("all of it at once, by the throw of a die");
  const PASSED_ON = { passedOn: turnedAway.no };
  for (const on of ALL) {
    await each(on, `${name[on]}: two devices, lost answers, dead processes, closed pages, locked phones, bad nodes`, upTo(THROWS), async (seed) => {
      const roll = dice(seed * 1_000 + on.length);
      const pick = <T,>(...of: T[]) => of[Math.floor(roll() * of.length)];
      const some = (most: number) => Math.floor(roll() * (most + 1));
      const node = net[on];
      server.slow = pick(15, 15, 200, 900);
      server.jitter = () => (roll() < 0.2 ? roll() * 400 : 0);
      server.dies = new Set(Array.from({ length: some(4) }, () => 1 + some(160)));
      const odd: Sending[] = on === "solana" ? [turnedAway, PASSED_ON] : [poor, { passedOn: poor.no }, { passedOn: "already known" }, { no: "internal error" }, { passedOn: "internal error" }];
      node.sends = [...Array.from({ length: some(4) }, () => pick<Sending>("ok", "lost", "gone", "busy", ...odd)), "ok"];
      if (on === "solana") net.solana.lands = pick(3_000, 8_000, 40_000, null);
      else {
        const mines = pick(3_000, 8_000, 40_000, 3 * MIN, null);
        net[on].mines = mines && Math.max(mines, net[on].is.blockMs);
        net[on].shows = pick(0, 0, 5_000, 40_000);
        net[on].hides = roll() < 0.3;
        // One address, and some of the machines behind it are late.
        const late = pick(0, 0, 0.3, 0.6);
        net[on].behind = () => (roll() < late ? 45_000 : 0);
        if (net[on].hides || late > 0) {
          // Nobody can see then what waits in the network. So whoever says a clear no hasn't passed it on.
          node.sends = node.sends.map((how) => (typeof how === "object" && "passedOn" in how && how.passedOn === poor.no ? poor : how));
        }
        if (roll() < 0.2) void sleep(roll() * 8_000).then(() => void net[on].byHand(evmKey.address, ELSEWHERE, 1n, roll() < 0.3 ? { carried: true } : {}));
        if (roll() < 0.2) void sleep(roll() * 2_000).then(() => void (net[on].baseFee *= 5n));
      }
      if (roll() < 0.3) {
        void sleep(roll() * 60_000).then(async () => {
          node.down = true;
          await sleep(roll() * 2 * MIN);
          node.down = false;
        });
      }
      const pages: Page[] = [];
      const open = (device: Device) => {
        const page = new Page(device);
        const bad = pick(0, 0.1, 0.4);
        page.line = () => (Date.now() < began + 3 * MIN && roll() < bad ? pick<Line>("lost", "deaf", "gateway") : "ok");
        pages.push(page);
        return page;
      };
      const began = Date.now();
      const devices = [new Device(), new Device()];
      // Most slide both at once. Or the second one much later, when the first may have arrived.
      const apart = pick(0, 0, 30_000, 4 * MIN);
      for (const [i, device] of devices.entries()) {
        const page = open(device);
        if (roll() < 0.4) page.closes = 1 + some(14);
        const [at, ms] = [1 + some(14), pick(5_000, 60_000, 6 * MIN)];
        if (roll() < 0.3) page.does = (k) => void (k === at && (page.wakes = Date.now() + ms));
        void sleep(i * apart + roll() * 1_500).then(() => page.slide({ on }));
        void sleep(10_000 + roll() * 2 * MIN).then(() => open(device).takeUp());
      }
      for (let n = some(12); n > 0; n--) void sleep(roll() * 5 * MIN).then(pick(watcher, visit));
      await sleep(12 * MIN);
      // Whatever still waits in the network gets its block, or has died there.
      if (on !== "solana") net[on].mines = Math.max(2_000, net[on].is.blockMs);
      node.sends = ["ok"];
      for (let n = 0; n < 5; n++) {
        await sleep(MIN);
        await visit();
      }
      for (const device of devices) open(device).takeUp();
      for (let n = 0; n < 5; n++) {
        await sleep(5 * MIN);
        await opens();
      }
      const { arrived } = truth(on);
      const last = devices.map((device) => device.heard.at(-1));
      const true_ = arrived === 5 ? last.some((word) => word !== "not sent") : last.every((word) => word !== "sent");
      return [agrees(on) && true_ && devices.every((d) => d.kept.size === 0), [truth(on), devices.map((d) => [d.heard, [...d.kept.values()]])]];
    });
  }

  process.stdout.write(`\n${passed} ok, ${failed.length} failed\n`);
  if (failed.length) process.exit(1);
})();
