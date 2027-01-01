// Self-check for the one door to Privy (signer.ts).
//   npx tsx src/lib/orders/server/signer.check.ts
//
// Sigma's side is what runs in the app: the door itself, through Privy's OWN kit,
// over HTTP. At the other end is an imitation of their service on this machine
// (scripts/lib/orders/privy.ts), which checks every signature over the request as
// it arrived and reads the lists the way their pages say. Every key is made here
// and is gone when this ends. NOTHING LEAVES THE MACHINE.
//
// What this shows: a list is written by its owner's signature and by nothing else;
// a transaction that is on it comes back signed, and one that is not does not;
// Sigma's key can ask for nothing else at all; and whatever goes wrong with a call
// is told apart rightly, and asked again only where that is safe.

import { answerWith, nobody, onlyThisMachine } from "../../../../scripts/lib/orders/offline";
import "../../../../scripts/lib/orders/serverOnly";
import { APIConnectionError, APIError, PrivyClient, generateP256KeyPair } from "@privy-io/node";
import { TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import nacl from "tweetnacl";
import { getAddress, parseTransaction, recoverTransactionAddress } from "viem";

import { canonical, imitatePrivy, type Call, type Fate } from "../../../../scripts/lib/orders/privy";
import type { Grant, PermitWallet } from "../permit/types";

const LAUNCHPAD = "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
const DEX = "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma";
const CURVE = "0x00000000000000000000000000000000000c0A7E";
const someone = () => Keypair.generate().publicKey;
const TREASURY = someone();
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = LAUNCHPAD;
process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = DEX;
process.env.NEXT_PUBLIC_PLATFORM_TREASURY = TREASURY.toBase58();
process.env.NEXT_PUBLIC_SOLANA_NETWORK = "devnet";
process.env.NEXT_PUBLIC_ROBINHOOD_NETWORK = "testnet";
process.env.NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM = CURVE;
// (Made up, for the one scene that reads the app's own settings. Nothing is asked
// of anybody with them.)
process.env.NEXT_PUBLIC_PRIVY_APP_ID = "an-app-of-nobodys";
process.env.PRIVY_APP_SECRET = "and-its-secret";

let pass = 0;
let fail = 0;
let last = "nothing yet";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
const show = (v: unknown) => String(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x))).slice(0, 700);
function check(name: string, ok: boolean, got: unknown = "") {
  last = name;
  if (ok) {
    pass += 1;
    return;
  }
  fail += 1;
  console.error(`FAIL ${name}${got === "" ? "" : `: ${show(got)}`}`);
}

async function main() {
  const warn = console.warn;
  console.warn = () => {};
  const { createPrivyDoor, privyDoor, troubleOf } = await import("./signer");
  const { NOTHING, ownTokenAccount, rulesOf, sameList } = await import("../permit/rules");
  const { networkOf, placesOn } = await import("../permit/places");
  const { listRequest } = await import("../permit/request");
  const { buildBuyInstruction, buildSellInstruction } = await import("@/lib/solana/programs");
  const { buildBuy, buildSell } = await import("@/lib/evm/evmTradeCore");
  console.warn = warn;

  answerWith(onlyThisMachine);
  const privy = await imitatePrivy();
  const client = new PrivyClient({ appId: privy.appId, appSecret: privy.appSecret, apiUrl: privy.url, maxRetries: 0, timeout: 6_000 });
  const own = privy.newTradingKey();
  const door = createPrivyDoor(client, own)!;
  const asked = (what: string) => privy.calls.filter((c) => c.what === what).length;
  /** `work`, with this befalling the calls that come of it. */
  async function when<T>(fate: (call: Call, n: number) => Fate | null, work: () => Promise<T>): Promise<T> {
    let n = 0;
    privy.fate = (call) => fate(call, (n += 1));
    try {
      return await work();
    } finally {
      privy.fate = null;
    }
  }

  // ─────────────────────────── the key ───────────────────────────
  check("the key opens a door as the dashboard shows it, and without what stands in front of it", door !== null && createPrivyDoor(client, { ...own, key: own.key.replace("wallet-auth:", "") }) !== null);
  check("and one made by their own kit does", createPrivyDoor(client, { signerId: "x", key: (await generateP256KeyPair()).privateKey }) !== null);
  check("what is no key opens none", ["", "a key", "wallet-auth:", Buffer.from("not a key").toString("base64")].every((key) => createPrivyDoor(client, { signerId: "x", key }) === null));
  const theirs = privy.newTradingKey();
  const itsOwn = async (id: string, key: string) => createPrivyDoor(client, { signerId: id, key })!.itsOwn();
  const [yes, plain, no2, none2] = [await door.itsOwn(), await itsOwn(own.signerId, own.key.replace("wallet-auth:", "")), await itsOwn(own.signerId, theirs.key), await itsOwn("no-key-of-anybodys", own.key)];
  check("whose it is can be asked: the one that its id names", yes.ok && yes.value === true && plain.ok && plain.value === true, [yes, plain]);
  check("... another one's, and one they know nothing of", no2.ok && no2.value === false && none2.ok && none2.value === null, [no2, none2]);
  // (An independent reading of the same page: what the kit signs is what the
  // imitation writes out again, or none of the scenes below could pass.)
  check("a request is written out one way, whatever order its words came in", canonical({ b: [1, { d: "é\n", c: null }], a: true, z: undefined }) === '{"a":true,"b":[1,{"c":null,"d":"é\\n"}]}');

  // ─────────────────────────── a wallet ───────────────────────────
  const anna = privy.signUp();
  const ben = privy.signUp();
  const old = privy.signUp({ onDevice: true });
  const walletOf = (chain: "solana" | "robinhood", who = anna): PermitWallet => ({ chain, network: networkOf(chain), address: who.address[chain] });
  const sol = await door.walletAt(anna.address.solana);
  const eth = await door.walletAt(anna.address.robinhood);
  check("a wallet is found by its address on Solana", sol.ok && sol.value?.ownerId === anna.ownerId && sol.value.signers.length === 0, sol);
  check("and on Robinhood, where Sigma keeps it in small letters", eth.ok && eth.value?.ownerId === anna.ownerId && anna.address.robinhood === anna.address.robinhood.toLowerCase(), eth);
  const none = await door.walletAt(someone().toBase58());
  check("one that is not there is no error", none.ok && none.value === null, none);
  const device = await door.walletAt(old.address.solana);
  check("one that is kept the old way has nobody who could allow anything", device.ok && device.value?.ownerId === null, device);
  if (!sol.ok || !sol.value || !eth.ok || !eth.value) throw new Error("there is no wallet to go on with");
  const [solId, ethId] = [sol.value.id, eth.value.id];

  // ─────────────────────────── a list ───────────────────────────
  const made = await door.newList("solana", anna.ownerId, "one-and-the-same");
  const again = await door.newList("solana", anna.ownerId, "one-and-the-same");
  const another = await door.newList("solana", anna.ownerId, "another");
  const forEth = await door.newList("robinhood", anna.ownerId, "robinhood");
  if (!made.ok || !again.ok || !another.ok || !forEth.ok) throw new Error(`no list was made: ${show([made, again, another, forEth])}`);
  check("a list asked for twice with one name is one list", made.value === again.value && another.value !== made.value);
  const fresh = await door.list(made.value);
  check("it is its owner's, and allows nothing", fresh.ok && fresh.value?.ownerId === anna.ownerId && sameList(fresh.value.rules, [NOTHING]), fresh);
  const gone = await door.list("abcdefghijklmnopqrstuvwx");
  check("one that is not there is no error either", gone.ok && gone.value === null, gone);

  const mint = someone();
  const other = someone();
  const program = TOKEN_2022_PROGRAM_ID;
  const soon = Math.floor(Date.now() / 1000) + 3_600;
  const its = { order: "o1", token: mint.toBase58(), curve: true, pool: "dex", program: program.toBase58(), until: soon };
  const grants: Grant[] = [
    { ...its, side: "buy", most: "1000000000", least: "5000000" },
    { ...its, side: "sell", most: null, least: null },
  ];
  const wallet = walletOf("solana");
  const places = placesOn("solana")!;
  const rules = rulesOf(wallet, places, grants);
  /** The list, signed by `who` until `expiry`, and what is sent on. */
  const signedBy = (who: typeof anna, listId: string, expiry: number, on = wallet, of = grants) => who.hands.signList(on, listId, of, expiry);
  const inAMinute = () => Date.now() + 60_000;

  let expiry = inAMinute();
  const wrote = await door.writeList(made.value, rules, await signedBy(anna, made.value, expiry), expiry);
  check("what its owner's browser signed is written, and comes back as it was sent", wrote.ok && sameList(wrote.value, rules), wrote);
  const read = await door.list(made.value);
  check("and is there", read.ok && sameList(read.value?.rules, rules));

  // Whatever else the server might send with that signature is not taken.
  const wider = rulesOf(wallet, places, [{ ...grants[0], most: "1000000001" }, grants[1]]);
  const signature = await signedBy(anna, made.value, expiry);
  const tries: [string, () => Promise<Awaited<ReturnType<typeof door.writeList>>>][] = [
    ["one figure of it changed", () => door.writeList(made.value, wider, signature, expiry)],
    ["one rule left out", () => door.writeList(made.value, rules.slice(1), signature, expiry)],
    ["a longer time", () => door.writeList(made.value, rules, signature, expiry + 1)],
    ["another list", () => door.writeList(another.value, rules, signature, expiry)],
    ["somebody else's signature", async () => door.writeList(made.value, rules, await ben.hands.signList(walletOf("solana", ben), made.value, grants, expiry), expiry)],
    ["no signature at all", () => door.writeList(made.value, rules, "", expiry)],
    ["a signature that is none", () => door.writeList(made.value, rules, "AAAA", expiry)],
  ];
  for (const [what, send] of tries) {
    const said = await send();
    check(`a list is not written with ${what}`, !said.ok && said.trouble === "no-right", said);
  }
  // Not even by Sigma's key, through the kit itself.
  const itself = { authorization_context: { authorization_private_keys: [own.key] } };
  const byUs = await client
    .policies()
    .update(made.value, { rules: wider as never, ...itself })
    .then(() => "written", (e) => troubleOf(e).trouble);
  check("nor with Sigma's own key", byUs === "no-right", byUs);
  const still = await door.list(made.value);
  check("and it holds what its owner signed", still.ok && sameList(still.value?.rules, rules));
  expiry = inAMinute();
  const late = await signedBy(anna, made.value, expiry);
  privy.aheadMs = 61_000;
  const tooLate = await door.writeList(made.value, wider, late, expiry);
  privy.aheadMs = 0;
  check("one whose time is over is not taken", !tooLate.ok && tooLate.trouble === "later" && tooLate.said === "request_expired", tooLate);
  // (The imitation reads the owner's request off the same file as the browser. This
  // is what that file says, letter by letter, against the kit's own request.)
  const request = listRequest({ appId: privy.appId, wallet, places, listId: made.value, grants, expiresAt: 5, at: privy.url });
  check("what the browser signs is the request that the kit sends", request.url === `${privy.url}${privy.calls.find((c) => c.what === "write list")!.path}` && canonical(request.body) === canonical(privy.calls.find((c) => c.what === "write list")!.body));

  // ─────────────────────────── a signature: Solana ───────────────────────────
  const me = new PublicKey(anna.address.solana);
  const account = new PublicKey(ownTokenAccount(anna.address.solana, mint.toBase58(), program.toBase58()));
  const work = [ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 })];
  const buy = (solIn = 1_000_000_000n, minTokensOut = 5_000_000n, coin = mint) =>
    buildBuyInstruction({ mint: coin, user: me, userToken: account, treasury: TREASURY, creator: other, solIn, minTokensOut, tokenProgram: program });
  const sell = (tokensIn = 5n) => buildSellInstruction({ mint, user: me, userToken: account, treasury: TREASURY, creator: other, tokensIn, minSolOut: 1n, tokenProgram: program });
  const inBase64 = (instructions: TransactionInstruction[], payer = me) =>
    Buffer.from(new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: other.toBase58(), instructions }).compileToLegacyMessage()).serialize()).toString("base64");
  const askSol = (instructions: TransactionInstruction[]) => door.signSolana(solId, inBase64(instructions));

  const before = await askSol([...work, buy()]);
  check("a key that is not on the wallet signs nothing with it", !before.ok && before.trouble === "no-right", before);
  await anna.hands.putKeyOn(wallet, own.signerId, made.value);
  const seen = await door.walletAt(anna.address.solana);
  check("once its owner has put it there it is seen on the wallet, with its list", seen.ok && JSON.stringify(seen.value?.signers) === JSON.stringify([{ id: own.signerId, lists: [made.value] }]), seen);
  const good = await askSol([...work, buy()]);
  check("a trade that is on the list comes back signed", good.ok, good);
  if (good.ok) {
    const tx = VersionedTransaction.deserialize(Buffer.from(good.value, "base64"));
    check("by the wallet itself, over what was sent", nacl.sign.detached.verify(tx.message.serialize(), tx.signatures[0], me.toBytes()) && Buffer.from(tx.message.serialize()).equals(Buffer.from(inBase64([...work, buy()]), "base64").subarray(65)));
  }
  const sold = await askSol([...work, sell(10n ** 15n)]);
  check("and so does a sale, of however many where its list names no number", sold.ok, sold);
  const refused: [string, TransactionInstruction[]][] = [
    ["more than it may spend", [...work, buy(1_000_000_001n)]],
    ["a worse price", [...work, buy(1_000_000_000n, 4_999_999n)]],
    ["another coin", [...work, buy(1n, 5_000_000n, other)]],
    ["a transfer", [SystemProgram.transfer({ fromPubkey: me, toPubkey: other, lamports: 1 })]],
    ["a trade with a transfer behind it", [...work, buy(), SystemProgram.transfer({ fromPubkey: me, toPubkey: other, lamports: 1 })]],
    ["a trade with another coin's behind it", [...work, buy(), buy(1n, 5_000_000n, other)]],
    ["nothing but a fee that is too high", [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 5_000_001 })]],
  ];
  for (const [what, instructions] of refused) {
    const said = await askSol(instructions);
    check(`Sigma's key is refused ${what}`, !said.ok && said.trouble === "refused" && said.said === "policy_violation", said);
  }
  privy.aheadMs = (soon + 1) * 1000 - Date.now();
  // (Signed anew for that clock, or it would be the request that is too old.)
  const over = await client
    .wallets()
    .rpc(solId, { method: "signTransaction", params: { transaction: inBase64([...work, buy()]), encoding: "base64" }, ...itself, request_expiry: Date.now() + privy.aheadMs + 60_000 })
    .then(() => "signed", (e) => troubleOf(e).said);
  privy.aheadMs = 0;
  check("and the very trade that it signed before, once its time is over", over === "policy_violation", over);
  const bens = await door.walletAt(ben.address.solana);
  const onBens = bens.ok && bens.value ? await door.signSolana(bens.value.id, inBase64([...work, buy()], new PublicKey(ben.address.solana))) : null;
  check("and everything on a wallet whose owner put no key there", onBens !== null && !onBens.ok && onBens.trouble === "no-right", onBens);

  // ─────────────────────────── a signature: Robinhood ───────────────────────────
  const token = "0x1111111111111111111111111111111111111111";
  const onEth = walletOf("robinhood");
  const ethGrants: Grant[] = [
    { order: "o2", token, side: "buy", curve: true, pool: null, program: null, until: soon, most: "1000", least: "50" },
    { order: "o2", token, side: "sell", curve: true, pool: null, program: null, until: soon, most: null, least: null },
  ];
  expiry = inAMinute();
  const ethRules = rulesOf(onEth, placesOn("robinhood")!, ethGrants);
  const ethWrote = await door.writeList(forEth.value, ethRules, await signedBy(anna, forEth.value, expiry, onEth, ethGrants), expiry);
  await anna.hands.putKeyOn(onEth, own.signerId, forEth.value);
  check("a list for Robinhood is written the same way", ethWrote.ok && sameList(ethWrote.value, ethRules), ethWrote);
  const chainId = Number(networkOf("robinhood"));
  const evmBuy = (value = 1_000n, least = 50n, coin: `0x${string}` = token) => buildBuy(CURVE, coin, value, least, BigInt(soon));
  const askEth = (tx: { to: string; value: bigint; data: string }, id = chainId) =>
    door.signRobinhood(ethId, { chainId: id, ...tx, to: getAddress(tx.to), nonce: 7, gas: 200_000n, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 0n });
  const ethGood = await askEth(evmBuy());
  check("a trade that is on it comes back signed", ethGood.ok, ethGood);
  if (ethGood.ok) {
    const raw = ethGood.value as `0x02${string}`;
    const t = parseTransaction(raw);
    const by = await recoverTransactionAddress({ serializedTransaction: raw });
    check(
      "by the wallet itself, with every figure as it was asked for",
      by.toLowerCase() === anna.address.robinhood && t.nonce === 7 && t.gas === 200_000n && t.value === 1_000n && t.maxFeePerGas === 2_000_000_000n && !t.maxPriorityFeePerGas && t.chainId === chainId && t.data === evmBuy().data,
      { by, nonce: t.nonce }
    );
  }
  const ethSold = await askEth(buildSell(CURVE, token, 10n ** 30n, 0n, BigInt(soon)));
  check("and so does a sale", ethSold.ok, ethSold);
  const ethRefused: [string, () => ReturnType<typeof askEth>][] = [
    ["more than it may spend", () => askEth(evmBuy(1_001n))],
    ["a worse price", () => askEth(evmBuy(1_000n, 49n))],
    ["another coin", () => askEth(evmBuy(1_000n, 50n, "0x2222222222222222222222222222222222222222"))],
    ["another network", () => askEth(evmBuy(), 1)],
    ["a payment to somebody", () => askEth({ to: "0x3333333333333333333333333333333333333333", value: 1n, data: "0x" })],
    ["money with a sale", () => askEth({ ...buildSell(CURVE, token, 1n, 0n, BigInt(soon)), value: 1n })],
    ["a deadline past its end", () => askEth(buildBuy(CURVE, token, 1_000n, 50n, BigInt(soon + 1)))],
  ];
  for (const [what, ask] of ethRefused) {
    const said = await ask();
    check(`Sigma's key is refused ${what} there`, !said.ok && said.trouble === "refused", said);
  }

  // ─────────────────────────── whatever else that key could ask ───────────────────────────
  // Through the kit, with Sigma's key, past the door: these are the calls that
  // signer.ts does not have. (Answered here as their pages say. That the real
  // service answers the same is for the test network.)
  const hello = Buffer.from("hello").toString("base64");
  const wild: [string, () => Promise<unknown>][] = [
    ["a message signed on Solana", () => client.wallets().rpc(solId, { method: "signMessage", params: { message: hello, encoding: "base64" }, ...itself } as never)],
    ["a transaction sent on Solana", () => client.wallets().rpc(solId, { method: "signAndSendTransaction", caip2: "solana:x", params: { transaction: inBase64([...work, buy()]), encoding: "base64" }, ...itself } as never)],
    ["a transaction sent on Robinhood", () => client.wallets().rpc(ethId, { method: "eth_sendTransaction", caip2: `eip155:${chainId}`, params: { transaction: { to: CURVE, value: 1 } }, ...itself } as never)],
    ["a message signed on Robinhood", () => client.wallets().rpc(ethId, { method: "personal_sign", params: { message: "hello", encoding: "utf-8" }, ...itself } as never)],
    ["typed data signed", () => client.wallets().rpc(ethId, { method: "eth_signTypedData_v4", params: { typed_data: {} }, ...itself } as never)],
    ["a bare hash signed", () => client.wallets().rawSign(ethId, { params: { hash: "0x00" }, ...itself } as never)],
    ["another key put on the wallet", () => client.wallets().update(solId, { additional_signers: [{ signer_id: own.signerId }], ...itself } as never)],
    ["the wallet's own key", () => client.wallets().exportPrivateKey(solId, itself as never)],
  ];
  for (const [what, ask] of wild) {
    const said = await ask().then(() => ({ trouble: "none", said: "done" }), troubleOf);
    check(`it gets no such thing as ${what}`, said.trouble === "refused" || said.trouble === "no-right", said);
  }
  const calls = privy.calls.filter((c) => c.status === 200 && c.what === "sign").map((c) => String(c.body.method));
  check("and nothing in all of this was signed but those trades", calls.join() === "signTransaction,signTransaction,eth_signTransaction,eth_signTransaction", calls);

  // ─────────────────────────── when its owner turns it off ───────────────────────────
  await anna.hands.takeKeysOff(wallet);
  const off = await askSol([...work, buy()]);
  check("a key that was taken off signs nothing more", !off.ok && off.trouble === "no-right", off);
  await anna.hands.putKeyOn(wallet, own.signerId, made.value);

  // ─────────────────────────── when a call goes wrong ───────────────────────────
  const trade = () => askSol([...work, buy()]);
  let n = asked("sign");
  const once500 = await when((c, i) => (i === 1 ? { do: "fail", status: 500 } : null), trade);
  check("a server of theirs that stumbled is asked once more", once500.ok && asked("sign") === n + 2, once500);
  n = asked("sign");
  const twice500 = await when(() => ({ do: "fail", status: 503 }), trade);
  check("... and once only", !twice500.ok && twice500.trouble === "later" && twice500.said === "status 503" && asked("sign") === n + 2, twice500);
  n = asked("sign");
  const dropped = await when((c, i) => (i === 1 ? { do: "drop" } : null), trade);
  check("a line that broke is tried again", dropped.ok && asked("sign") === n + 2, dropped);
  n = asked("sign");
  const enough = await when(() => ({ do: "fail", status: 429, code: "too_many_requests" }), trade);
  check("one that asks us to wait is not asked again", !enough.ok && enough.trouble === "later" && asked("sign") === n + 1, enough);
  n = asked("sign");
  const no = await when(() => ({ do: "fail", status: 400, code: "invalid_data" }), trade);
  check("a call that they turn down is wrong, and is not repeated", !no.ok && no.trouble === "wrong" && no.said === "invalid_data" && asked("sign") === n + 1, no);
  const quick = createPrivyDoor(client, own, 150)!;
  const at = Date.now();
  const slow = await when(() => ({ do: "wait", ms: 700 }), () => quick.signSolana(solId, inBase64([...work, buy()])));
  check("a slow one is not waited for past its time", !slow.ok && slow.trouble === "later" && Date.now() - at < 700, { slow, took: Date.now() - at });
  n = asked("sign");
  const patient = createPrivyDoor(client, own, 1_600)!;
  const slower = await when(() => ({ do: "wait", ms: 2_500 }), () => patient.signSolana(solId, inBase64([...work, buy()])));
  check("... and is not asked twice, where the first took that long", !slower.ok && slower.trouble === "later" && asked("sign") === n + 1, slower);
  privy.aheadMs = 61_000;
  const stale = await trade();
  privy.aheadMs = 0;
  check("what Sigma asks for can be used for a minute and no longer", !stale.ok && stale.said === "request_expired", stale);

  // A list that is sent twice could land on top of a newer one: it is sent once.
  n = asked("write list");
  expiry = inAMinute();
  const lost = await when(() => ({ do: "lose" }), async () => door.writeList(made.value, rules, await signedBy(anna, made.value, expiry), expiry));
  check("a list whose answer was lost is not sent again", !lost.ok && lost.trouble === "later" && asked("write list") === n + 1, lost);
  n = asked("write list");
  const failed = await when(() => ({ do: "fail", status: 500 }), async () => door.writeList(made.value, rules, await signedBy(anna, made.value, expiry), expiry));
  check("nor one that they stumbled over", !failed.ok && failed.trouble === "later" && asked("write list") === n + 1, failed);
  // A new one may be asked for twice, for its name makes it one.
  const twin = await when((c, i) => (i === 1 ? { do: "lose" } : null), () => door.newList("solana", ben.ownerId, "lost once"));
  const twinAgain = await door.newList("solana", ben.ownerId, "lost once");
  check("a new list whose answer was lost is asked for again, and is the same one", twin.ok && twinAgain.ok && twin.value === twinAgain.value, { twin, twinAgain });
  const slowly = await when((c, i) => (i === 1 ? { do: "drop" } : null), () => door.walletAt(anna.address.solana));
  check("and a wallet is looked for once more", slowly.ok && slowly.value?.id === solId, slowly);

  // ─────────────────────────── what an error says ───────────────────────────
  const error = (status: number, body?: unknown) => APIError.generate(status, body as never, "a long message with things in it", new Headers());
  const says: [unknown, string, string][] = [
    [error(400, { code: "policy_violation" }), "refused", "policy_violation"],
    [error(401, { code: "zero_correct_authorization_signatures" }), "no-right", "zero_correct_authorization_signatures"],
    [error(400, { code: "user_session_keys_expired" }), "no-right", "user_session_keys_expired"],
    [error(401), "no-right", "status 401"],
    [error(403, { error: "no" }), "no-right", "status 403"],
    [error(400, { code: "request_expired" }), "later", "request_expired"],
    [error(429), "later", "status 429"],
    [error(408), "later", "status 408"],
    [error(500, { code: "something" }), "later", "something"],
    [error(502), "later", "status 502"],
    [error(400, { code: "invalid_data" }), "wrong", "invalid_data"],
    [error(404), "wrong", "status 404"],
    [error(422, { code: 7 }), "wrong", "status 422"],
    [error(400, { code: "a sentence, with a key in it" }), "wrong", "status 400"],
    [new APIConnectionError({ message: "a long message with things in it" }), "later", "Error"],
    [new TypeError("fetch failed"), "later", "TypeError"],
    [null, "later", "no answer"],
    ["words", "later", "no answer"],
  ];
  const wrong = says.map(([e, trouble, said]) => ({ is: troubleOf(e), trouble, said })).filter(({ is, trouble, said }) => is.trouble !== trouble || is.said !== said);
  check("what is said of a call that went wrong is their code, or a status, and never their words", wrong.length === 0, wrong);

  // ─────────────────────────── the settings ───────────────────────────
  const said: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => void said.push(a.map(String).join(" "));
  const set = (key?: string, id?: string) => {
    for (const [name, v] of [["SPOT_ORDERS_SIGNER_KEY", key], ["SPOT_ORDERS_SIGNER_ID", id]] as const) {
      if (v === undefined) delete process.env[name];
      else process.env[name] = v;
    }
    return privyDoor();
  };
  const [noKey, noId, neither] = [set(undefined, own.signerId), set(own.key), set()];
  const first = set(own.key, own.signerId);
  const same = set(` ${own.key}\n`, own.signerId);
  const quoted = set(`"${own.key}"`, ` "${own.signerId}" `);
  const next = privy.newTradingKey();
  const second = set(next.key, next.signerId);
  const bad = set("this is no key of anybody's", own.signerId);
  const badAgain = set("this is no key of anybody's", own.signerId);
  const back = set(own.key, own.signerId);
  set();
  console.error = was;
  check("no key, no id, no door", noKey === null && noId === null && neither === null);
  check("with both there is one, and it is kept", first !== null && first === same && first.signerId === own.signerId);
  check("(it is the same one where they were pasted in quotes)", quoted === first, quoted?.signerId);
  check("and another where they were changed", second !== null && second !== first && second.signerId === next.signerId && back?.signerId === own.signerId);
  check("a key that is none opens nothing, and the log says so once, without it", bad === null && badAgain === null && said.length === 1 && !said[0].includes("nobody") && !said[0].includes("anybody's"), said);

  // ── Whose key it is, asked as the app asks it: Privy at their own address ──
  {
    const app = await imitatePrivy({ as: "https://api.privy.io" });
    answerWith((to, init) => (String(to).startsWith("https://api.privy.io/") ? onlyThisMachine(String(to).replace("https://api.privy.io", app.url), init) : nobody(to)));
    Object.assign(process.env, { NEXT_PUBLIC_PRIVY_APP_ID: app.appId, PRIVY_APP_SECRET: app.appSecret });
    /** The app's own files, as a new process has them. */
    const anew = () => {
      for (const file of ["@/lib/privy/server", "./signer"]) delete require.cache[require.resolve(file)];
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require("./signer") as typeof import("./signer");
    };
    const heard: string[] = [];
    const before = [console.error, Date.now] as const;
    let ahead = 0;
    console.error = (...a: unknown[]) => void heard.push(a.map(String).join(" "));
    Date.now = () => before[1]() + ahead;
    const [mine, others] = [app.newTradingKey(), app.newTradingKey()];
    const asks = () => app.calls.filter((c) => c.what === "key").length;
    const settle = (id: string, key: string) => {
      Object.assign(process.env, { SPOT_ORDERS_SIGNER_ID: id, SPOT_ORDERS_SIGNER_KEY: key });
      heard.length = app.calls.length = 0;
      return anew();
    };

    let its = settle(mine.signerId, mine.key);
    await Promise.all([its.keyChecked(), its.keyChecked()]);
    await its.keyChecked();
    check("the right key: asked once in a process, and nothing is said", its.privyDoor() !== null && asks() === 1 && heard.length === 0, [asks(), heard]);
    its = settle(mine.signerId, others.key);
    const until = its.privyDoor() !== null;
    await its.keyChecked();
    check("another one's: there is no door from then on", until && its.privyDoor() === null);
    await its.keyChecked();
    check("... which the log says once, with the settings' names and nothing that is in them", asks() === 1 && heard.length === 1 && /SPOT_ORDERS_SIGNER_KEY is not the key that SPOT_ORDERS_SIGNER_ID names/.test(heard[0]) && ![mine.signerId, others.signerId, others.key.slice(12, 40)].some((s) => heard[0].includes(s)), heard);
    Object.assign(process.env, { SPOT_ORDERS_SIGNER_KEY: mine.key });
    await its.keyChecked();
    check("... until the settings are other ones", its.privyDoor() !== null && asks() === 2);
    its = settle(mine.signerId, mine.key.replace("wallet-auth:", "wallet-api:"));
    await its.keyChecked();
    check("the right key as they wrote them once: it is known as well", its.privyDoor() !== null && asks() === 1 && heard.length === 0, [asks(), heard]);
    its = settle(mine.signerId, mine.key);
    app.fate = (call) => (call.what === "key" ? { do: "alter", to: (is) => ({ ...(is as object), authorization_threshold: 2 }) } : null);
    await its.keyChecked();
    app.fate = null;
    check("the right key, where it takes a second one to sign: there is no door", its.privyDoor() === null && heard.length === 1 && /not enough by itself/.test(heard[0]), heard);
    its = settle("a-name-of-nothing", mine.key);
    await its.keyChecked();
    check("a name they do not know: said, and the door stays", its.privyDoor() !== null && heard.length === 1 && /know no key/.test(heard[0]), heard);
    its = settle(mine.signerId, others.key);
    app.fate = () => ({ do: "wait", ms: 2_500 });
    const began = before[1]();
    await its.keyChecked();
    const took = before[1]() - began;
    await its.keyChecked();
    check("no answer: not waited for, the door is as it was, and nobody is asked again at once", its.privyDoor() !== null && asks() === 1 && took < 2_300 && heard.length === 0, [asks(), took, heard]);
    app.fate = null;
    ahead = 61_000;
    await its.keyChecked();
    check("... and a minute later they are", asks() === 2 && its.privyDoor() === null, asks());
    [console.error, Date.now] = before;
    await app.close();
  }

  await privy.close();
  finished = true;
  console.log(`signer: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

void main().catch((e) => {
  console.error("FAIL the check threw:", e);
  process.exit(1);
});
