// What goes wrong while Max carries something out: answers that never arrive, a server that
// dies between two lines, a chain that can't be asked, bytes that are not ours, a yes said
// twice.
//
// After every one of them the same has to hold. What was asked for happened once or not at
// all, and what Max says is which of the two it was.
//
// Run: npx tsx --tsconfig tsconfig.json src/lib/max/agent/faults.check.ts

import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { amountOf, type World } from "@/lib/execution/solana/imitation";
import { accountOf, chain, COIN, desk, jupiter, market, OWNER, USDC } from "@/lib/execution/solana/stage";
import { JUPITER_API } from "@/lib/execution/solana/jupiterChecks";
import {
  $, actions, app, ask, atEach, balance, buys, call, confirm, db, fuelled, given, hand, handed, heldUp, holds, lamports, load, MAIN, make, maker, ME, pause, revive, RULES, restart, run, say, sells, sign, SITE, spoken, start, sure, talk, text, through, untouched, withCoins,
  type Got,
} from "./stage";
import type { ActionAnswer, Job, TurnAnswer } from "./types";

/* ───────────── what has to hold ───────────── */

/** On chain for good, and more than a little for the network: it moved the coin, or dollars
 *  into their own wallet. */
const mains = () => {
  const at = (w: World) => [accountOf(COIN), accountOf(USDC, MAIN)].map((k) => amountOf(w.get(k.toBase58()))).join();
  return chain.landed!.filter((l) => !l.err && at(l.before) !== at(l.after)).length;
};

/** The newest action and the chain say the same, or why they don't. */
function wrong(kind: "buy" | "sell" | "withdraw"): string | null {
  const open = actions().filter((a) => a.state === "working" || a.state === "waiting");
  if (open.length) return `still ${open.map((a) => a.state)}`;
  const done = actions().filter((a) => a.kind === kind && a.state === "done");
  if (mains() !== done.length) return `${mains()} on chain, ${done.length} told of`;
  if (done.length > 1) return "twice";
  const [a] = done;
  if (a && !chain.landed!.some((l) => l.signature === a.txId && !l.err)) return "its record names no transaction that did it";
  if (a?.step > 1) return `${a.step + 1} steps`;
  if (kind === "buy" && BigInt(a?.units ?? 0) !== holds(COIN)) return `it says ${a?.units}, and has ${holds(COIN)}`;
  if (kind === "withdraw") {
    const b = balance();
    if (b.available + b.pending !== holds(USDC, MAIN)) return `${b.available} in the books, ${holds(USDC, MAIN)} in the wallet`;
    if (b.faults.length) return b.faults.join();
  }
  return untouched() ? null : "their own wallet was touched";
}

const NOT_NOW = "I can't do that right now. Nothing was done. Try again in a moment.";
const doneSaid = () => spoken.filter((t) => /^Done\./.test(t)).length;

const KINDS = {
  buy: { world: () => given(100), asks: () => buys(20) },
  sell: { world: () => fuelled(10, withCoins(8_000_000_000n)), asks: () => sells(100) },
  withdraw: { world: () => given(60), asks: () => ask("propose_withdraw", { usd: 25, everything: false }) },
} as const;
type Kind = keyof typeof KINDS;
const EACH = Object.keys(KINDS) as Kind[];
/** One of them is read back, and waits. */
async function ready(kind: Kind, same = true) {
  await start(KINDS[kind].world(), { same });
  const got = await KINDS[kind].asks();
  if (got.body.action?.state !== "waiting") throw new Error(`${kind}: ${text(got)}`);
  chain.asks = [];
  db.statements = 0;
  spoken.length = 0;
}

run({
  ...Object.fromEntries(
    EACH.flatMap((kind) => [
      [
        `the server dies before any one line to the database: a ${kind}`,
        async () => {
          const bad: string[] = [];
          let n = 1;
          for (let more = true; more; n++) {
            await ready(kind);
            db.stopBefore = n;
            await sure();
            more = db.stopBefore === Infinity; // it was reached, and the server had to come back
            const is = wrong(kind);
            if (is || (actions().filter((a) => a.state === "done").length !== 1 && more)) bad.push(`${n}: ${is ?? text(actions().map((a) => [a.state, a.outcome]))}`);
          }
          say(bad.length === 0 && n > 8, `at each of ${n - 2} lines, and it came through once`, bad);
        },
      ],
      [
        `the database misses one line, and the server lives: a ${kind}`,
        async () => {
          const bad: string[] = [];
          let n = 1;
          for (let more = true; more; n++) {
            await ready(kind);
            let lines = 0;
            db.turn = async () => {
              if (++lines === n) throw new Error("Connection terminated unexpectedly");
            };
            await sure();
            more = lines >= n;
            const is = wrong(kind);
            if (is) bad.push(`${n}: ${is}`);
          }
          say(bad.length === 0 && n > 8, `any one of ${n - 2} lines`, bad);
        },
      ],
    ])
  ),

  "answers that never arrive": async () => {
    for (const kind of EACH) {
      await ready(kind);
      await talk("confirm"); // nobody heard the answer
      let now = (await talk("confirm")).body as ActionAnswer;
      say(now.action.state === "working" && now.job?.do === "sign", `a ${kind}: said again, it is the same one`, now);
      for (let turn = 0; turn < 20 && now.job; turn++) {
        const signed = sign(now.job);
        await hand(now.action.id, { signed });
        now = await handed(now.action.id, { signed });
        if (!now.job && now.action.state === "working") now = await handed(now.action.id, { look: true });
      }
      say(now.action.state === "done" && wrong(kind) === null, `a ${kind}: everything handed in twice happened once`, { now, wrong: wrong(kind) });
      const after = await handed(now.action.id, { look: true });
      say(after.reply === null && after.action.outcome === now.action.outcome && mains() === 1, "and asked after later, it says the same", after);
    }
  },

  "all at once": async () => {
    for (const kind of EACH) {
      const bad: string[] = [];
      for (let time = 0; time < 12; time++) {
        await ready(kind);
        db.turn = () => pause(Math.random() * 3);
        const yes = await Promise.all([talk("confirm"), talk("yes"), talk("go ahead")]);
        const acts = yes.flatMap((y) => (y.body.action?.state === "working" ? [y.body as ActionAnswer] : []));
        if (acts.length === 0) {
          bad.push(`nobody has it: ${text(yes.map((y) => y.body.reply))}`);
          continue;
        }
        // Each of them goes on with what it was told, as if it were alone.
        await Promise.all(acts.map((a) => through(a.action.id, a.job)));
        const is = wrong(kind);
        if (is || mains() !== 1) bad.push(is ?? `${mains()} on chain`);
      }
      say(bad.length === 0, `a ${kind}: three yeses and three phones, twelve times over`, bad);
    }
    {
      const bad: string[] = [];
      for (let time = 0; time < 12; time++) {
        await start(fuelled(100));
        db.turn = () => pause(Math.random() * 3);
        maker.says = [20, 21, 22].map((usd) => [["propose_buy", { address: COIN.toBase58(), usd }]]);
        await Promise.all(["one", "two", "three"].map((w) => talk(`buy it, ${w}`)));
        const waiting = actions().filter((a) => a.state === "waiting");
        if (waiting.length !== 1 || actions().length !== 3) bad.push(text(actions().map((a) => a.state)));
      }
      say(bad.length === 0, "three things asked for at once: one waits", bad);
    }
    {
      await start(fuelled(100));
      await buys(20);
      const first = (await talk("confirm")).body as ActionAnswer;
      await buys(21);
      const second = (await talk("confirm")).body;
      say(second.reply === "I'm still on the last one. Give me a moment." && second.action?.state === "waiting" && mains() === 0, "one trade at a time in a wallet", second);
      await through(first.action.id, first.job);
      const end = await sure();
      say(end?.action.title === "Buy $21 of IT" && mains() === 2 && holds(USDC) === $(59), "and the next one when that is done", end);
    }
  },

  ...Object.fromEntries(
    EACH.map((kind) => [
      `one is held up, and another goes all the way: a ${kind}`,
      async () => {
        const yeses = await atEach(async (n) => {
          await ready(kind);
          const both = await heldUp(n, () => talk("confirm"), () => sure());
          const a = both?.[0].body.action;
          if (!both) await sure();
          else if (a?.state === "working") await through(a.id, both[0].body.job);
          // Who is told that it goes on must not hear it of one that is over.
          const late = a && a.state !== "working" && a.state !== "waiting" && /now\.$/.test(both[0].body.reply ?? "");
          return { more: both !== null, wrong: wrong(kind) ?? (mains() === 1 ? null : `${mains()} on chain`) ?? (late ? both[0].body.reply : null) };
        });
        say(yeses.bad.length === 0 && yeses.lines > 3, `two yeses, one of them stuck at any of ${yeses.lines} lines`, yeses);

        const signed = await atEach(async (n) => {
          await ready(kind);
          const { action, job } = (await talk("confirm")).body as ActionAnswer;
          const both = await heldUp(n, () => hand(action.id, { signed: sign(job) }), () => through(action.id, job));
          const first = both?.[0].body;
          if (first?.reply) spoken.push(first.reply);
          if (!both) await through(action.id);
          else if (first?.action.state === "working") await through(action.id, first.job);
          return { more: both !== null, wrong: wrong(kind) ?? (mains() === 1 ? null : `${mains()} on chain`) ?? (!both || doneSaid() === 1 ? null : `told ${doneSaid()} times`) };
        });
        say(signed.bad.length === 0 && signed.lines > 4, `two phones that signed it, one of them stuck at any of ${signed.lines} lines: one of them hears "Done."`, signed);

        // The other one gets as far as the next thing to sign, and the first one goes on from there.
        const next = await atEach(async (n) => {
          await ready(kind);
          const { action, job } = (await talk("confirm")).body as ActionAnswer;
          const both = await heldUp(n, () => hand(action.id, { signed: sign(job) }), () => hand(action.id, { signed: sign(job) }));
          const [one, other] = both?.map((g) => g.body) ?? [];
          // Each phone signs what it was given. Whoever comes second is told how things stand.
          for (const given of [other, one]) if (given?.job) await hand(action.id, { signed: sign(given.job) });
          if (actions()[0].state === "working") await through(action.id);
          return { more: both !== null, wrong: wrong(kind) ?? (mains() === 1 ? null : `${mains()} on chain`) };
        });
        say(next.bad.length === 0 && next.lines > 4, `and where the other one only got to the next step: any of ${next.lines} lines`, next);

        const looks = await atEach(async (n) => {
          await ready(kind);
          const { action, job } = (await talk("confirm")).body as ActionAnswer;
          chain.down = "getSignatureStatuses";
          await hand(action.id, { signed: sign(job) });
          chain.down = null;
          const both = await heldUp(n, () => hand(action.id, { look: true }), () => through(action.id));
          const first = both?.[0].body;
          if (first?.reply) spoken.push(first.reply);
          if (!both) await through(action.id);
          else if (first?.action.state === "working") await through(action.id, first.job);
          return { more: both !== null, wrong: wrong(kind) ?? (mains() === 1 ? null : `${mains()} on chain`) ?? (!both || doneSaid() === 1 ? null : `told ${doneSaid()} times`) };
        });
        say(looks.bad.length === 0 && looks.lines > 3, `two that ask what became of it: the same`, looks);

        // One can't sign it, or has signed something else, and the other one can.
        for (const [what, o] of [["one that can't sign it", { failed: true }], ["one that hands in rubbish", { signed: "rubbish" }]] as const) {
          for (const order of ["first", "last"]) {
            const got = await atEach(async (n) => {
              await ready(kind);
              const { action, job } = (await talk("confirm")).body as ActionAnswer;
              const [bad, good] = [() => hand(action.id, o), () => hand(action.id, { signed: sign(job) })];
              const both = await heldUp<Got<ActionAnswer>, Got<ActionAnswer>>(n, order === "first" ? bad : good, order === "first" ? good : bad);
              if (actions()[0].state === "working") await through(action.id);
              const { state } = actions()[0];
              // Either it never went out, or it is told as what it was.
              return { more: both !== null, wrong: wrong(kind) ?? (mains() === (state === "done" ? 1 : 0) ? null : `${state}, and ${mains()} on chain`) };
            });
            say(got.bad.length === 0 && got.lines > 2, `${what}, ${order === "first" ? "stuck at" : "while the other is stuck at"} any of ${got.lines} lines`, got);
          }
        }
      },
    ])
  ),

  "given up by one while another has it out": async () => {
    for (const [what, o] of [["can't sign it", { failed: true }], ["hands in rubbish", { signed: "rubbish" }], ["asks after it when the time to sign is up", { look: true }]] as const) {
      const got = await atEach(async (n) => {
        await ready("sell");
        const { action, job } = (await talk("confirm")).body as ActionAnswer;
        const [a] = actions();
        if ("look" in o) await make.agentAction.updateMany({ where: { id: a.id }, data: { built: { ...a.built, at: a.built.at - 80_000 } } });
        const both = await heldUp(n, () => hand(action.id, o), async () => {
          // It is sent and on chain, and nobody has heard so yet.
          chain.down = "getSignatureStatuses";
          await hand(action.id, { signed: sign(job) });
          chain.down = null;
        });
        if (actions()[0].state === "working") await through(action.id);
        // Given up first, it never went out. Out first, it is told as what it was.
        const { state } = actions()[0];
        return { more: both !== null, wrong: !both ? null : mains() !== (state === "failed" ? 0 : 1) ? `${state}, and ${mains()} on chain` : wrong("sell") };
      });
      say(got.bad.length === 0 && got.lines > 2, `one ${what}, stuck at any of ${got.lines} lines: he says what is so`, got);
    }
  },

  "a pause, in the middle of a purchase": async () => {
    const paused = (is: boolean) => call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { paused: is } });
    const got = await atEach(async (n) => {
      await ready("buy");
      let open = false;
      const both = await heldUp(n, () => sure(), async () => {
        // Nothing of the coin has been built so far, and so nothing of it may go out.
        const [a] = actions();
        open = a.state !== "done" && a.built?.what !== "main";
        await paused(true);
      });
      const end = actions()[0];
      if (end.state === "working") await through(end.id);
      return { more: both !== null, wrong: both && open && mains() > 0 ? "bought all the same" : actions().some((a) => a.state === "working") ? "still working" : null };
    });
    // At one line he has just looked, and writes down what is to be signed: that was first.
    say(got.bad.length <= 1 && got.lines > 8, `holds at any of ${got.lines} lines`, got);

    // And while a price is asked for it, or while it is made: whatever he looked at before is old.
    const bad: string[] = [];
    let open = 0;
    for (let n = 1; n < 30; n++) {
      await ready("buy");
      let asked = 0;
      let early = false;
      const now = () => {
        if (++asked !== n) return;
        const [a] = actions();
        early = a.state !== "done" && a.built?.what !== "main";
        void make.agentWallet.updateMany({ where: { userId: ME }, data: { pausedAt: new Date() } });
      };
      jupiter.tamper = desk.tamper = now;
      await sure();
      const end = actions()[0];
      if (end.state === "working") await through(end.id);
      if (asked < n) break;
      open += Number(early);
      if (early && (mains() > 0 || holds(COIN) > 0n)) bad.push(`at question ${n}`);
    }
    say(bad.length === 0 && open > 2, `and while it is being made, at any of ${open} questions`, bad);
  },

  "his limits, lowered in the middle of a purchase": async () => {
    const got = await atEach(async (n) => {
      await ready("buy");
      let open = false;
      const both = await heldUp(n, () => sure(), async () => {
        const [a] = actions();
        open = a.state !== "done" && a.built?.what !== "main";
        await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { rules: { ...RULES, positionUsd: 10 } } });
      });
      const end = actions()[0];
      if (end.state === "working") await through(end.id);
      const [is] = actions();
      const said = is.state === "done" || is.state === "waiting" || is.state === "cancelled" || is.outcome === "That's over your $10 a position. Nothing was bought.";
      return { more: both !== null, wrong: both && open && mains() > 0 ? "bought all the same" : said && !actions().some((a) => a.state === "working") ? null : text([is.state, is.outcome]) };
    });
    say(got.bad.length <= 1 && got.lines > 8, `hold at any of ${got.lines} lines`, got);
  },

  "one ends while the next begins": async () => {
    const got = await atEach(async (n) => {
      await start(fuelled(100));
      await buys(30);
      const one = (await talk("confirm")).body as ActionAnswer;
      const next = await buys(30);
      if (next.body.action?.state !== "waiting") throw new Error(text(next));
      const both = await heldUp(n, () => talk("confirm"), () => hand(one.action.id, { signed: sign(one.job) }));
      const second = actions().at(-1)!;
      if (second.state === "working") await through(second.id);
      // $30 and $30 are more than the $50 a position may be.
      return { more: both !== null, wrong: holds(COIN) > 20_000_000_000n ? `has ${holds(COIN)}, over the limit: ${second.state}` : null };
    });
    say(got.bad.length === 0 && got.lines > 3, `counts for it, at any of ${got.lines} lines`, got);
  },

  "his limits: a yes and a no at once": async () => {
    for (const [one, other] of [["confirm", "cancel"], ["cancel", "confirm"], ["confirm", "confirm"]]) {
      const got = await atEach(async (n) => {
        await start(fuelled(100));
        await ask("propose_limits", { position_usd: 500, day_loss_usd: null, allow: [], forbid: [] });
        const both = await heldUp(n, () => talk(one), () => talk(other));
        const set = (db.rows("agentWallet")[0] as { positionUsd: number }).positionUsd === 500;
        const { state } = actions().at(-1)!;
        const said = both?.map((g) => g.body.reply) ?? [];
        const ok = state !== "waiting" && set === (state === "done") && (!both || said.includes("Done. I'll keep to it.") === set);
        return { more: both !== null, wrong: ok ? null : text({ set, state, said }) };
      });
      say(got.bad.length === 0 && got.lines > 1, `"${one}" stuck at any of ${got.lines} lines, and "${other}" goes through`, got);
    }
  },

  "a chain that does not answer": async () => {
    for (const kind of EACH) {
      await ready(kind);
      await sure();
      const questions = [...new Set(chain.asks)];
      const bad: string[] = [];
      for (const down of questions) {
        for (const from of ["the yes", "the signing"]) {
          await ready(kind);
          if (from === "the yes") chain.down = down;
          let now = (await talk("confirm")).body as ActionAnswer;
          if (now.job) {
            chain.down = down;
            now = await handed(now.action.id, { signed: sign(now.job) });
          }
          if (now.job && down !== "getSignatureStatuses") now = await handed(now.action.id, { signed: sign(now.job) });
          chain.down = null;
          if (now.action.state === "working") await through(now.action.id, now.job);
          const is = wrong(kind);
          if (is) bad.push(`${down} from ${from}: ${is}`);
        }
      }
      say(bad.length === 0 && questions.length > 5, `a ${kind}: any of its ${questions.length} questions`, bad);

      // What was in it before is all that could tell later what became of it.
      // Whichever look into the wallet stays without an answer until there is something to sign.
      const all = [OWNER, accountOf(USDC)].map(String);
      let looks = 0;
      const time = async (last: number) => {
        await ready(kind);
        looks = 0;
        chain.deaf = (method, [keys]) => method === "getMultipleAccounts" && all.every((k, n) => (keys as string[])[n] === k) && ++looks === last;
        const got = await talk("confirm");
        chain.deaf = null;
        return got;
      };
      await time(0);
      const known = [];
      for (let n = looks; n > 0; n--) {
        const { body } = await time(n);
        const { built } = actions().at(-1) as { built: { had?: object } | null };
        known.push(body.job ? (built?.had ? "known" : "made without it") : chain.landed!.length > 0 ? "sent" : body.reply === NOT_NOW ? "not made" : "said");
      }
      say(known.includes("not made") && !known.some((x) => x === "sent" || x === "made without it"), `a ${kind}: not made where nobody knows what was in the wallet before`, known);
    }
  },

  "the one who pays the network for the first step": async () => {
    {
      await ready("buy");
      desk.lands = "unheard";
      const end = await sure();
      say(end?.action.state === "done" && wrong("buy") === null, "it landed and nobody said so: it is found, and goes on", end);

      await ready("buy");
      const yes = (await talk("confirm")).body as ActionAnswer;
      desk.lands = "lost";
      const end2 = await through(yes.action.id, yes.job, () => (chain.height += 30));
      say(end2.action.state === "failed" && end2.action.outcome === "That didn't go through. Nothing was spent." && holds(USDC) === $(100) && mains() === 0, "it never arrived: that is known when it can't any more", end2);

      await ready("buy");
      desk.lands = { status: 200, body: { status: "Failed", code: -1, error: "Order not found, it might have expired" } };
      const end3 = await sure();
      say(end3?.action.state === "failed" && holds(USDC) === $(100), "it was turned away: at once", end3);

      // The server dies with the answer in its hand, and the second time the desk has forgotten it.
      let died = false;
      for (let n = 2; !died && n < 12; n++) {
        await ready("buy");
        const a = (await talk("confirm")).body as ActionAnswer;
        db.statements = 0;
        db.stopBefore = n;
        await hand(a.action.id, { signed: sign(a.job) });
        revive();
        // It is signed and out, and its number is not written down yet.
        died = chain.landed!.length === 1 && actions()[0].step === 0 && actions()[0].txId === null;
        if (!died) continue;
        desk.lands = { status: 200, body: { status: "Failed", code: -1, error: "Order not found, it might have expired" } };
        const end4 = await through(a.action.id);
        say(end4.action.state === "done" && wrong("buy") === null, "it landed, the server died, and the desk has forgotten it: the chain has not", { n, end4 });
      }
      if (!died) say(false, "the server never died between the landing and the writing down");

      // Nobody heard from the desk, and it lands in one of the last blocks it can be in.
      await ready("buy");
      const late = (await talk("confirm")).body as ActionAnswer;
      const { built } = actions()[0];
      desk.lands = "lost";
      const signed = sign(late.job);
      const answer = hand(late.action.id, { signed });
      await pause(60);
      chain.height = built.till - 5;
      await pause(60); // it was looked for there, in vain
      const early = actions()[0].state;
      desk.lands = "yes";
      await fetch(`${JUPITER_API}/execute`, { method: "POST", body: JSON.stringify({ signedTransaction: signed, requestId: built.request }) });
      const next = (await answer).body;
      const end5 = next.action.state === "working" ? await through(late.action.id, next.job) : next;
      say(early === "working" && end5.action.state === "done" && wrong("buy") === null, "it gets there at the last moment: nobody gave it up before", { early, next, end5 });
    }
  },

  "it gets there, and comes to nothing": async () => {
    for (const kind of EACH) {
      await start(kind === "buy" ? fuelled(100) : KINDS[kind].world());
      await KINDS[kind].asks();
      const yes = (await talk("confirm")).body as ActionAnswer;
      const before = [holds(USDC), holds(COIN), holds(USDC, MAIN)].join();
      chain.fails = { err: { InstructionError: [5, { Custom: 6001 }] }, logs: [] };
      const began = Date.now();
      const end = await through(yes.action.id, yes.job);
      chain.fails = null;
      say(
        end.action.state === "failed" && end.action.outcome === "That didn't go through. Nothing was spent." && [holds(USDC), holds(COIN), holds(USDC, MAIN)].join() === before && Date.now() - began < 2_000,
        `a ${kind}: he says so, soon, and the money is where it was`,
        end
      );
      await KINDS[kind].asks();
      const again = await sure();
      say(again?.action.state === "done" && mains() === 1, "and the next try is a new one", again);
    }
  },

  "what is handed in": async () => {
    {
      const stranger = Keypair.generate();
      const other = async (change: (tx: VersionedTransaction) => void) => {
        await start(fuelled(100));
        await buys(20);
        const yes = (await talk("confirm")).body as ActionAnswer;
        const tx = VersionedTransaction.deserialize(Buffer.from((yes.job as Extract<Job, { do: "sign" }>).transaction, "base64"));
        change(tx);
        return { yes, got: await handed(yes.action.id, { signed: Buffer.from(tx.serialize()).toString("base64") }) };
      };
      const unsigned = await other(() => {});
      say(unsigned.got.action.state === "failed" && chain.landed!.length === 0, "nobody signed it: it ends there", unsigned.got);
      const wrongOne = await other((tx) => (tx.signatures[0] = new Uint8Array(64).fill(7)));
      say(wrongOne.got.action.state === "failed" && chain.landed!.length === 0, "somebody else did: the same", wrongOne.got);
      const changed = await other((tx) => {
        tx.message.recentBlockhash = stranger.publicKey.toBase58();
        sign({ do: "sign", action: "", address: "", transaction: Buffer.from(tx.serialize()).toString("base64") });
      });
      say(changed.got.action.state === "working" && changed.got.job?.do === "sign" && chain.landed!.length === 0, "other bytes are not taken, and ours are asked for again", changed.got);
      const end = await through(changed.yes.action.id, changed.got.job);
      say(end.action.state === "done" && mains() === 1, "which then go", end);
      await start(fuelled(100));
      await buys(20);
      const yes = (await talk("confirm")).body as ActionAnswer;
      say((await handed(yes.action.id, { signed: "no transaction at all" })).action.state === "failed" && chain.landed!.length === 0, "and what is none at all ends it");
    }
    {
      await start(fuelled(100));
      await buys(20);
      const yes = (await talk("confirm")).body as ActionAnswer;
      const gave = await handed(yes.action.id, { failed: true });
      say(gave.action.state === "failed" && gave.reply === "That didn't go through. Nothing was spent.", "a phone that can't sign says so, and it is over", gave);
      const late = await handed(yes.action.id, { signed: sign(yes.job) });
      say(late.action.state === "failed" && chain.landed!.length === 0, "and what it signs after that goes nowhere", late);

      await buys(20);
      const open = (await talk("confirm")).body as ActionAnswer;
      say((await handed(open.action.id, { cancel: true })).reply === "That one is already on its way.", "a no comes too late for what is under way");
      const signed = sign(open.job);
      await hand(open.action.id, { signed });
      const failed = await handed(open.action.id, { failed: true });
      say(failed.action.state !== "failed" && wrong("buy") !== "0 on chain, 1 told of", "and nobody can call off what is out", failed);
      await through(open.action.id);
      say(wrong("buy") === null && mains() === 1, "it counts as what it was");
    }
  },

  "time goes by": async () => {
    const older = (ms: number) => {
      const [a] = actions().slice(-1);
      return make.agentAction.updateMany({ where: { id: a.id }, data: { built: { ...a.built, at: a.built.at - ms }, ...(a.sentAt ? { sentAt: new Date(a.sentAt.getTime() - ms) } : {}) } });
    };
    {
      await start(fuelled(100));
      await buys(20);
      const yes = (await talk("confirm")).body as ActionAnswer;
      await older(60_000);
      const look = await handed(yes.action.id, { look: true });
      say(look.job?.do === "sign" && text(look.job) === text(yes.job), "a minute without a signature: it is asked for again", look);
      await older(20_000);
      const over = await handed(yes.action.id, { look: true });
      say(over.action.state === "failed" && over.reply === "That didn't go through. Nothing was spent.", "a little longer, and it is over", over);
      await buys(20);
      say((await sure())?.action.state === "done" && mains() === 1, "and something else can be bought");

      // The server died with the yes, and nobody came back for over a minute.
      for (const [ago, goes] of [[40_000, true], [70_000, false]] as const) {
        await start(fuelled(100));
        await buys(20);
        const then = new Date(Date.now() - ago);
        await make.agentAction.updateMany({ where: { state: "waiting" }, data: { state: "working", yesAt: then, updatedAt: then } });
        const now = await handed(actions()[0].id, { look: true });
        say(goes ? now.job?.do === "sign" : now.action.state === "failed" && now.job === null && now.reply === "That didn't go through. Nothing was spent.", `a yes of ${ago / 1_000} seconds ago that nobody went on with: ${goes ? "it is made now" : "it is over"}`, now);
      }
    }
    /** One step of it is signed and sent, and then the phone is put away. */
    const away = async (ms: number, sends = true) => {
      chain.down = sends ? "getSignatureStatuses" : "sendTransaction";
      if (!sends) desk.lands = "lost";
      let now = (await talk("confirm")).body as ActionAnswer;
      for (let turn = 0; turn < 3 && now.job; turn++) now = await handed(now.action.id, { signed: sign(now.job) });
      chain.down = null;
      await older(ms);
      chain.height += Math.ceil(ms / 400);
      chain.given = new Set(); // what it was made for is past: nobody takes it any more
      await pause(40);
      return now.action.id;
    };
    for (const kind of EACH) {
      await ready(kind);
      const id = await away(300_000);
      // This node knows nothing of five minutes ago, which is not the same as "it isn't there".
      chain.forgets = true;
      const unknown = await handed(id, { look: true });
      chain.forgets = false;
      const end = await through(id);
      say(unknown.action.state === "working" && unknown.reply === null && end.action.state === "done" && wrong(kind) === null, `a ${kind} that nobody looked after for five minutes: it is found, by a node that can know`, { unknown, end, wrong: wrong(kind) });
    }
    // Ten minutes, and there is no such node: what is in the wallet tells it.
    const LATE = "That took too long, so nothing was done.";
    const NOT = "That didn't go through. Nothing was spent.";
    for (const [kind, what, w, out, not] of [
      ["buy", "a purchase", fuelled(100), /^Done\. You got 7,990 It\.$/, NOT],
      ["sell", "a sale", fuelled(10, withCoins(8_000_000_000n)), /^Done\. You got \$19\.97\.$/, NOT],
      ["withdraw", "money back", fuelled(60), /^Done\. \$25 went to your wallet\.$/, NOT],
      ["buy", "what a purchase pays the network with", given(100), new RegExp(`^${LATE}$`), NOT],
      ["withdraw", "what money back pays the network with", given(60), new RegExp(`^${LATE}$`), NOT],
      ["last", "the last of it", fuelled(0), /^Done\. The last of it is back in your wallet\.$/, NOT],
    ] as const) {
      for (const sends of [true, false]) {
        await start(w);
        await (kind === "last" ? ask("propose_withdraw", { usd: null, everything: true }) : KINDS[kind].asks());
        const before = [holds(USDC), holds(COIN), holds(USDC, MAIN)].join();
        const id = await away(600_001, sends);
        chain.forgets = true;
        const end = await handed(id, { look: true });
        const state = sends && !LATE.includes(end.reply ?? "?") ? "done" : "failed";
        const moved = [holds(USDC), holds(COIN), holds(USDC, MAIN)].join() !== before;
        const is = kind === "last" ? (lamports(OWNER) === 0n) === sends : moved === sends && actions()[0].usdMicro === (state === "done" && kind !== "withdraw" ? (kind === "buy" ? $(20) : holds(USDC) - $(10)) : null);
        say(end.action.state === state && (sends ? out.test(end.reply ?? "") : end.reply === not) && is, `${what}, ten minutes ago, and nobody has a record of it: ${end.reply}`, { end, row: actions()[0] });
        const over = await handed(id, { look: true });
        say(over.action.state === state && over.reply === null && over.job === null, "and that stands", over);
      }
    }
    {
      // A node that should have it in its records, and doesn't.
      for (const [kind, w] of [["buy", fuelled(100)], ["sell", fuelled(10, withCoins(8_000_000_000n))], ["withdraw", fuelled(60)]] as const) {
        await start(w);
        await KINDS[kind].asks();
        const id = await away(90_000);
        const there = chain.landed;
        chain.landed = [];
        const gap = await handed(id, { look: true });
        say(gap.action.state === "working" && gap.reply === null, `a ${kind} that a node calls lost, and the wallet shows: nobody says it failed`, gap);
        await older(60_000);
        const end = await handed(id, { look: true });
        chain.landed = there;
        say(end.action.state === "done" && /^Done\./.test(end.reply ?? "") && mains() === 1, "and a little later it is told as what it was", end);
      }
      await start(fuelled(100));
      await buys(20);
      const id = await away(90_000);
      const there = chain.landed;
      chain.landed = [];
      chain.down = "getMultipleAccounts";
      const blind = await handed(id, { look: true });
      say(blind.action.state === "working" && blind.reply === null, "where not even the wallet can be read, nothing is said", blind);
      await older(600_000);
      const dark = await handed(id, { look: true });
      chain.down = null;
      const end = await handed(id, { look: true });
      chain.landed = there;
      say(dark.action.state === "working" && end.action.state === "done" && mains() === 1, "however late, until it can", { dark, end });
    }
    {
      // The first step of a purchase went through long ago.
      await ready("buy");
      const id = await away(1_000);
      await make.agentAction.updateMany({ where: { id }, data: { yesAt: new Date(Date.now() - 301_000) } });
      const end = await through(id);
      say(end.action.state === "failed" && end.action.outcome === "That took too long, so nothing was bought." && mains() === 0, "nothing is bought on a yes of five minutes ago", end);
    }
    {
      // Out of the phone, and then nowhere: nobody ever saw it.
      await start(fuelled(100));
      await buys(20);
      let now = (await talk("confirm")).body as ActionAnswer;
      chain.down = "sendTransaction";
      now = await handed(now.action.id, { signed: sign(now.job) });
      say(now.action.state === "working", "it could not be sent: nobody says it failed", now);
      await older(600_000);
      chain.height += 1_500;
      const end = await through(now.action.id);
      say(end.action.state === "failed" && mains() === 0 && holds(USDC) === $(100), "ten minutes later it can't be out any more, and he says so", end);
    }
  },

  "between the yes and the trade": async () => {
    {
      await ready("buy");
      const yes = (await talk("confirm")).body as ActionAnswer;
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { paused: true } });
      const end = await through(yes.action.id, yes.job);
      say(end.action.state === "failed" && end.action.outcome === "I'm paused, so nothing was bought." && mains() === 0, "a pause stops what was not built yet", end);
      await call("agents/[model]", "PATCH", { params: { model: "claude" }, body: { paused: false } });

      await ready("buy");
      const go = (await talk("confirm")).body as ActionAnswer;
      const next = await hand(go.action.id, { look: true });
      jupiter.impact = "0.2";
      market.coin = 0.0025 * 1.25;
      const moved = await through(go.action.id, next.body.job);
      say(moved.action.state === "failed" && /^The price of It moved too far while I was at it\. Nothing was bought\.$/.test(moved.action.outcome ?? "") && mains() === 0, "so does a price that ran away", moved);
    }
    {
      // A pause said out loud while a trade is on its way.
      await start(fuelled(100));
      await buys(20);
      const yes = (await talk("confirm")).body as ActionAnswer;
      await ask("propose_pause", { paused: true });
      const stop = (await talk("confirm")).body as TurnAnswer;
      say(stop.reply === "Done. I'm paused." && stop.action?.state === "done", "a pause waits for nothing", stop);
      await through(yes.action.id, yes.job);
      say(mains() === 1, "what was built before it still goes");
      say(/^I'm paused\./.test((await buys(20)).body.reply), "and nothing after it");
      await ask("propose_pause", { paused: false });
      say((await confirm()).yes.reply === "Done. I'm trading again." && (await buys(20)).body.action !== null, "until it is taken back");
      await ask("propose_limits", { position_usd: 500, day_loss_usd: null, allow: [], forbid: ["stocks"] });
      const set = await confirm();
      const w = db.rows("agentWallet")[0] as { positionUsd: number; dayLossUsd: number; can: string[] };
      say(set.yes.reply === "Done. I'll keep to it." && w.positionUsd === 500 && w.dayLossUsd === RULES.dayLossUsd && text(w.can) === text(["tokens"]), "limits that were said are kept, and the rest stays", w);
    }
    {
      // And the server dying between the two halves of that.
      const bad: string[] = [];
      for (let n = 1, more = true; more; n++) {
        await start(fuelled(100));
        await ask("propose_pause", { paused: true });
        db.statements = 0;
        db.stopBefore = n;
        const got: Got<TurnAnswer> = await talk("confirm");
        more = db.statements >= n;
        revive();
        const paused = (db.rows("agentWallet")[0] as { pausedAt: Date | null }).pausedAt !== null;
        const said = actions().at(-1)!.state;
        if (paused !== (said === "done") || (got.status === 200 && !paused)) bad.push(`${n}: ${paused}, ${said}`);
      }
      say(bad.length === 0, "a pause is there, or it never was", bad);
    }
  },

  "money back, while something else of theirs is on its way": async () => {
    await start(fuelled(60));
    const { creditDepositPending } = load("@/lib/ledger/deposits") as typeof import("@/lib/ledger/deposits");
    await creditDepositPending({ userId: ME, chain: "solana", rawAmount: 7_000_000n, txId: "1".repeat(88), index: 0, blockNumber: 1n } as Parameters<typeof creditDepositPending>[0]);
    await ask("propose_withdraw", { usd: 25, everything: false });
    const began = Date.now();
    const { end } = await confirm();
    const b = balance();
    say(end?.action.state === "done" && end.said.at(-1) === "Done. $25 is back in your balance." && Date.now() - began < 2_000, "does not wait for that", end);
    say(b.available === $(25) && b.pending === $(7) && b.faults.length === 0, "which is counted when it is there itself", b);
  },

  "a post that is published for him": async () => {
    /** The app's own route for posts, as the phone asks it. */
    const publish = (maxAction: string) =>
      (load("@/app/api/posts/route") as { POST: (r: Request) => Promise<Response> }).POST(
        new Request("https://x.test/api/posts", { method: "POST", headers: { ...SITE, "content-type": "application/json" }, body: JSON.stringify({ body: "Bought the dip", media: [], quotedPostId: null, quotedLaunchMint: null, audience: "EVERYONE", contentAudience: "PUBLIC", maxAction }) })
      );
    const posting = async () => {
      await start(fuelled(10));
      await ask("propose_post", { text: "Bought the dip" });
      return ((await talk("confirm")).body as ActionAnswer).action.id;
    };
    const agedBy = (id: string, ms: number) => make.agentAction.updateMany({ where: { id }, data: { yesAt: new Date(Date.now() - ms), ...(actions()[0].sentAt ? { sentAt: new Date(Date.now() - ms) } : {}) } });
    {
      const id = await posting();
      const [one, two] = [await publish(id), await publish(id)];
      say(one.status === 200 && two.status === 409 && app.posts.length === 1, "goes up once, however often it is asked for", [one.status, two.status, app.posts.length]);
      const end = await handed(id, { posted: (await one.json()).post.id });
      say(end.action.state === "done" && end.reply === "Done. It's on your profile.", "and he says so", end);
      say((await publish(id)).status === 409 && app.posts.length === 1, "one that is over makes none either");
    }
    {
      const id = await posting();
      await publish(id);
      const end = await handed(id, { failed: true });
      say(end.action.state === "done" && end.reply === "Done. It's on your profile." && app.posts.length === 1, "an answer that was lost, and a phone that gave up: it is up, and he says so", end);
    }
    {
      // The server that was to make it stopped in the middle.
      const id = await posting();
      const create = make.post.create;
      make.post.create = async () => Promise.reject(new Error("no connection"));
      const broke = await publish(id).then((r) => r.status, () => 500);
      make.post.create = create;
      const now = await handed(id, { failed: true });
      say(broke >= 500 && now.action.state === "working" && now.job === null && now.reply === null, "while it may still be made, nobody says it failed, and nobody is told to post again", now);
      await agedBy(id, 80_000);
      const end = await handed(id, { look: true });
      say(end.action.state === "failed" && end.reply === "That didn't post. Try again." && (await publish(id)).status === 409 && app.posts.length === 0, "then it is over, for good", end);
    }
    {
      const id = await posting();
      const gave = await handed(id, { failed: true });
      say(gave.action.state === "failed" && gave.reply === "That didn't post. Try again." && (await publish(id)).status === 409 && app.posts.length === 0, "a phone that never asked for it: over, and a late one makes none", gave);
      say((await publish("agentAction999999")).status === 409 && (await publish("x".repeat(65))).status === 400, "nor does one that is nobody's");
    }
    {
      // Somebody else names it.
      const id = await posting();
      const me = app.signedIn;
      app.signedIn = { ...me!, id: "somebody-else" };
      const theirs = await publish(id);
      app.signedIn = me;
      say(theirs.status === 409 && app.posts.length === 0 && actions()[0].sentAt === null, "nor does one of somebody else's, and it isn't marked", [theirs.status, app.posts.length, actions()[0].sentAt]);
      say((await publish(id)).status === 200 && app.posts.length === 1, "so the right person's still goes up");
    }
  },

  "a post": async () => {
    {
      await start(fuelled(10));
      app.posts.push({ id: "of-last-week", authorId: ME, body: "Bought the dip", createdAt: new Date(Date.now() - 7 * 86_400_000) });
      const asks = await ask("propose_post", { text: "Bought the dip" });
      say(asks.body.reply === "I'll post: Bought the dip. Say confirm." && asks.body.action?.title === "Post it", "read back", asks.body);
      const yes = (await talk("confirm")).body as ActionAnswer;
      say(yes.reply === "Posting it." && yes.job?.do === "post" && yes.job.body === "Bought the dip", "the phone publishes it", yes);
      const none = await handed(yes.action.id, { posted: "a-post-of-somebody-else" });
      say(none.action.state === "working" && none.job?.do === "post", "a post that is not there is not believed", none);
      const old = await handed(yes.action.id, { look: true });
      say(old.action.state === "working" && old.job?.do === "post", "nor is the same one of last week", old);
      app.posts.push({ id: "theirs", authorId: ME, body: "Bought the dip", createdAt: new Date() });
      const end = await handed(yes.action.id, { look: true });
      say(end.action.state === "done" && end.reply === "Done. It's on your profile.", "one whose answer was lost is found, and not posted again", end);
    }
  },
}, 4);
