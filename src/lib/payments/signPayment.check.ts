// `nice npx tsx --tsconfig tsconfig.json src/lib/payments/signPayment.check.ts`
// What is settled before a wallet signs anything: the price on the screen, the wallet it is
// paid from, and that there is enough in it. The node and the wallet are pretend.

import { Keypair, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, decodeTransferInstruction } from "@solana/spl-token";
import { signPayment, signUsdc, type Order } from "./signPayment";
import { NOT_ON_FILE, NOT_PAID, NotPaid, WALLET_LOADING } from "./walletPayment";

let passed = 0;
let failed = 0;
const say = (ok: boolean, what: string, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` … ${JSON.stringify(got)}`}`);
};

const me = Keypair.generate();
const mint = Keypair.generate().publicKey.toBase58();
const legs = (...usd: number[]) => usd.map((amount) => ({ destination: Keypair.generate().publicKey.toBase58(), amountAtomic: amount * 1_000_000 }));

/** An account that is open, one that was only ever sent SOL, none, and a node that can't say. */
const OPEN = { data: Buffer.alloc(165) };
const ONLY_SOL = { data: Buffer.alloc(0) };

type Tried = { signed: Transaction | null; screen: number[]; said: string | null; notPaid: boolean };
/** One try, at what the screen says. What was signed, what the screen says after, and what was said. */
async function attempt(over: Partial<Order<string>>, pay: (order: Order<string>) => Promise<{ raw: Uint8Array }>, account: unknown = OPEN): Promise<Tried> {
  const screen: number[] = [];
  let signed: Transaction | null = null;
  const order: Order<string> = {
    connection: {
      getAccountInfo: async () => {
        if (account instanceof Error) throw account;
        return account as never;
      },
      getLatestBlockhashAndContext: async () => ({ context: { slot: 7 }, value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 150 } }),
    },
    wallet: { address: me.publicKey.toBase58(), usdcBalance: 1_000, solBalance: 1 },
    signer: {
      signTransaction: async (tx) => {
        tx.partialSign(me);
        return (signed = tx);
      },
    },
    payFrom: [me.publicKey.toBase58()],
    shown: 5,
    show: (usd) => void screen.push(usd),
    bought: "a month",
    ...over,
  };
  const e = await pay(order).then(
    () => null,
    (x: Error) => x
  );
  return { signed, screen, said: e?.message ?? null, notPaid: e instanceof NotPaid };
}
const usdc = (...usd: number[]) => (order: Order<string>) => signUsdc(order, mint, legs(...usd));
const sent = (tx: Transaction | null) =>
  (tx?.instructions ?? []).filter((i) => !i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).reduce((sum, i) => sum + Number(decodeTransferInstruction(i).data.amount), 0) / 1_000_000;
const opens = (tx: Transaction | null) => (tx?.instructions ?? []).filter((i) => i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).length;

async function main() {
  // ── the price ─────────────────────────────────────────────────────────────
  const plain = await attempt({}, usdc(4.65, 0.35));
  say(plain.said === null && sent(plain.signed) === 5, "the price on the screen: signed, and that is what is sent, whoever it is split between", plain.said);

  const raised = await attempt({}, usdc(46.5, 3.5));
  say(raised.signed === null && raised.notPaid && raised.said === "The price is now $50. Nothing was charged.", "raised since it was shown: nothing is signed, and the new one is said", raised.said);
  say(raised.screen.at(-1) === 50, "and put on the screen", raised.screen);
  const again = await attempt({ shown: raised.screen.at(-1) }, usdc(46.5, 3.5));
  say(sent(again.signed) === 50, "a fresh slide at the new price: signed", again.said);

  const lowered = await attempt({}, usdc(3));
  say(sent(lowered.signed) === 3 && lowered.screen.at(-1) === 3, "lowered since: the lower one is paid, and shown", lowered);

  const unknown = await attempt({ shown: null }, usdc(5));
  say(unknown.signed === null && unknown.notPaid && unknown.screen.at(-1) === 5, "no price on the screen: nothing is signed, whatever it is; it is shown first", unknown);

  const odd = await attempt({}, usdc(Number.NaN));
  say(odd.signed === null && odd.said === NOT_PAID, "a price that is no number: nothing is signed", odd.said);

  const free = await attempt({ shown: 0 }, usdc(0));
  say(free.signed !== null, "a code that takes all of it off leaves a payment of nothing, not a refusal", free.said);

  const lamports = 60_000_000;
  const sol = (usd: number) => (order: Order<string>) =>
    signPayment(order, usd, (from) => [SystemProgram.transfer({ fromPubkey: from, toPubkey: Keypair.generate().publicKey, lamports })]);
  const boosts = await attempt({ shown: 0.3 }, sol(0.1 * 3));
  const dearer = await attempt({ shown: 0.3 }, sol(0.31));
  say(boosts.signed !== null && Number(SystemInstruction.decodeTransfer(boosts.signed.instructions[0]).lamports) === lamports && dearer.signed === null, "the same price worked out two ways is the same price, and a cent more is not", { boosts: boosts.said, dearer: dearer.said });

  // ── the wallet ────────────────────────────────────────────────────────────
  say(plain.signed?.feePayer?.equals(me.publicKey) === true, "the wallet on the screen pays");
  for (const [what, over] of [
    ["no wallet yet", { wallet: { address: null, usdcBalance: null, solBalance: null } }],
    ["one that can't sign yet", { signer: null }],
  ] as const) {
    const e = await attempt(over, usdc(5));
    say(e.signed === null && e.said === WALLET_LOADING, `${what}: said so`, e.said);
  }
  const stranger = await attempt({ payFrom: [Keypair.generate().publicKey.toBase58()] }, usdc(5));
  say(stranger.signed === null && stranger.said === NOT_ON_FILE && stranger.screen.length === 0, "one the account is not known by: found out before it pays", stranger.said);
  say((await attempt({ payFrom: undefined }, usdc(5))).signed !== null, "a server that doesn't say which: as before");

  // ── what is in it ─────────────────────────────────────────────────────────
  const has = (usdcBalance: number | null, solBalance: number | null) => ({ wallet: { address: me.publicKey.toBase58(), usdcBalance, solBalance } });
  const short = await attempt(has(4.99, 1), usdc(5));
  say(short.signed === null && short.notPaid && /^Not enough USDC/.test(short.said ?? ""), "too little for it: said so, nothing is signed", short.said);
  say((await attempt(has(null, null), usdc(5))).signed !== null, "a balance that can't be read is not an empty one");

  const opened = await attempt({}, usdc(4.65, 0.35), null);
  say(opens(opened.signed) === 2 && sent(opened.signed) === 5, "an account that isn't there is opened in the same payment", opened.said);
  say(opens((await attempt({}, usdc(5), ONLY_SOL)).signed) === 1, "one that was only sent SOL isn't there either");
  say(opens(plain.signed) === 0, "one that is there is left alone");
  const poor = await attempt(has(100, 0.003), usdc(4.65, 0.35), null);
  say(poor.signed === null && poor.notPaid && !/\bSOL\b|gas|network/i.test(poor.said ?? ""), "too little to open them: said without a word of what that takes", poor.said);
  say((await attempt(has(100, 0.003), usdc(4.65, 0.35), new Error("no answer"))).signed !== null, "a node that can't say whether they are there refuses nothing");

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
void main();
