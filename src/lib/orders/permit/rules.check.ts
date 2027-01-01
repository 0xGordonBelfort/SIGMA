// Self-check for the rules Sigma's trading key is held to (rules.ts), and for
// what is asked for (grants.ts).
//   npx tsx src/lib/orders/permit/rules.check.ts
//
// The trades are made by the app's OWN builders, and the rules are read by a
// strict imitation of Privy (scripts/lib/orders/privyRules.ts): what the trade
// of an order needs is allowed, and everything else is refused, one change at a
// time. NOTHING LEAVES THE MACHINE, and nothing is signed: a transaction here is
// only written.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createApproveInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createSetAuthorityInstruction,
  createTransferCheckedInstruction,
  AuthorityType,
} from "@solana/spl-token";
import { encodeFunctionData, getAddress, parseAbi } from "viem";

import { ethereumSubject, listProblem, refusedBy, solanaSubjects, type ImitationRule } from "../../../../scripts/lib/orders/privyRules";
import type { OrderRecord } from "../types";

const LAUNCHPAD = "NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma";
const DEX = "dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma";
/** An address of nobody's: its key is thrown away as it is made. */
const someone = () => Keypair.generate().publicKey;
const TREASURY = someone();
process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID = LAUNCHPAD;
process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID = DEX;
process.env.NEXT_PUBLIC_PLATFORM_TREASURY = TREASURY.toBase58();
process.env.NEXT_PUBLIC_SOLANA_NETWORK = "devnet";

let pass = 0;
let fail = 0;
let last = "nothing yet";
let finished = false;
process.on("exit", () => {
  if (finished) return;
  console.error(`FAIL the check stopped in the middle, after: ${last}`);
  process.exitCode = 1;
});
function check(name: string, ok: boolean, detail: unknown = "") {
  last = name;
  if (ok) pass += 1;
  else {
    fail += 1;
    console.error(`FAIL ${name}${detail === "" ? "" : `: ${JSON.stringify(detail, (_k, v) => (typeof v === "bigint" ? `${v}n` : v))}`}`);
  }
}

async function main() {
  const warn = console.warn;
  console.warn = () => {};
  const { buildBuyInstruction, buildSellInstruction } = await import("../../solana/programs");
  const { buildSwapInstruction } = await import("../../solana/dexPrograms");
  const evm = await import("../../evm/evmTradeCore");
  const { MOST_COMPUTE, MOST_COMPUTE_PRICE, NOTHING, listBytes, ownTokenAccount, rulesOf, sameList, spelled } = await import("./rules");
  const { doesNow, grantOf, grantsFor, listFor, longestEnd, readGrants, stillRight } = await import("./grants");
  const { RULES_VERSION } = await import("./types");
  const { baseUnits } = await import("../units");
  const idls = await import("./idl");
  const constants = await import("../constants");
  console.warn = warn;

  // ─────────────────────────── the programs' own descriptions ───────────────────────────
  type Described = { name: string; discriminator: number[]; accounts: { name: string }[]; args: { name: string; type: unknown }[] };
  const own = (file: string, name: string) =>
    (JSON.parse(readFileSync(join(__dirname, "../../../../target/idl", file), "utf8")) as { instructions: Described[] }).instructions.find((i) => i.name === name) as Described;
  for (const [idl, file, name] of [
    [idls.CURVE_BUY_IDL, "sigma_launchpad.json", "buy"],
    [idls.CURVE_SELL_IDL, "sigma_launchpad.json", "sell"],
    [idls.POOL_SWAP_IDL, "sigma_dex.json", "swap"],
  ] as const) {
    const [mine, its] = [idl.instructions[0], own(file, name)];
    check(`${name} is described as the program describes it`, mine.name === its.name && JSON.stringify(mine.discriminator) === JSON.stringify(its.discriminator));
    check(`... every account in its place, and none left out`, JSON.stringify(mine.accounts) === JSON.stringify(its.accounts.map(({ name: n }) => ({ name: n }))));
    check(`... and every argument`, JSON.stringify(mine.args) === JSON.stringify(its.args.map(({ name: n, type }) => ({ name: n, type }))));
  }
  check(
    "how much work may be asked for, and what it may offer, are read as Solana writes them",
    ComputeBudgetProgram.setComputeUnitLimit({ units: 7 }).data[0] === idls.COMPUTE_LIMIT_IDL.instructions[0].discriminator[0] &&
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 7 }).data[0] === idls.COMPUTE_PRICE_IDL.instructions[0].discriminator[0]
  );

  // ─────────────────────────── Solana ───────────────────────────
  const wallet = someone();
  const mint = someone();
  const other = someone();
  const thief = someone();
  const token2022 = TOKEN_2022_PROGRAM_ID;
  const ata = new PublicKey(ownTokenAccount(wallet.toBase58(), mint.toBase58(), token2022.toBase58()));
  const NOW = 1_800_000_000;
  const until = NOW + 1_000;
  const its = { order: "o1", token: mint.toBase58(), curve: true, pool: "dex", program: token2022.toBase58(), until };
  const on = { chain: "solana" as const, network: "devnet", address: wallet.toBase58() };
  const places = { curve: LAUNCHPAD, dex: DEX };
  const buying = { ...its, side: "buy" as const, most: "1000000000", least: "5000000" };
  const selling = { ...its, side: "sell" as const, most: "700000", least: null };

  const tx = (instructions: TransactionInstruction[], tables: AddressLookupTableAccount[] = []) => {
    const message = new TransactionMessage({ payerKey: wallet, recentBlockhash: other.toBase58(), instructions });
    return new VersionedTransaction(tables.length > 0 ? message.compileToV0Message(tables) : message.compileToLegacyMessage());
  };
  const asks = (rules: readonly ImitationRule[], instructions: TransactionInstruction[], at = NOW, tables: AddressLookupTableAccount[] = []) =>
    refusedBy(rules, "signTransaction", solanaSubjects(tx(instructions, tables)), at);
  const asRules = (r: unknown) => r as ImitationRule[];

  const work = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
  const fee = (price: number) => ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price });
  const open = (of = wallet, coin = mint) =>
    createAssociatedTokenAccountIdempotentInstruction(wallet, new PublicKey(ownTokenAccount(of.toBase58(), coin.toBase58(), token2022.toBase58())), of, coin, token2022);
  const curveBuy = (over: Partial<Parameters<typeof buildBuyInstruction>[0]> = {}) =>
    buildBuyInstruction({ mint, user: wallet, userToken: ata, treasury: TREASURY, creator: other, solIn: 1_000_000_000n, minTokensOut: 5_000_000n, tokenProgram: token2022, ...over });
  const curveSell = (over: Partial<Parameters<typeof buildSellInstruction>[0]> = {}) =>
    buildSellInstruction({ mint, user: wallet, userToken: ata, treasury: TREASURY, creator: other, tokensIn: 700_000n, minSolOut: 1n, tokenProgram: token2022, ...over });
  const swap = (solToToken: boolean, over: Partial<Parameters<typeof buildSwapInstruction>[0]> = {}) =>
    buildSwapInstruction({ mint, user: wallet, userToken: ata, treasury: TREASURY, creator: other, amountIn: solToToken ? 1_000_000_000n : 700_000n, minOut: solToToken ? 5_000_000n : 1n, solToToken, tokenProgram: token2022, ...over });

  const buyRules = asRules(rulesOf(on, places, [buying]));
  const sellRules = asRules(rulesOf(on, places, [selling]));
  const both = asRules(rulesOf(on, places, [buying, { ...selling, most: null }]));
  check("Privy would keep the list of a buy", listProblem(buyRules) === null, listProblem(buyRules));
  check("... and of a sell", listProblem(sellRules) === null, listProblem(sellRules));
  check("a rule's name fits, however it is made", [...buyRules, ...sellRules].every((r) => r.name.length <= 50));
  {
    const named = new Map<unknown, Set<string>>();
    for (const c of [...buyRules, ...sellRules].flatMap((r) => r.conditions) as { idl?: unknown; field: string }[]) {
      if (!c.idl) continue;
      const says = JSON.stringify(c.idl);
      named.set(says, (named.get(says) ?? new Set()).add(c.field));
    }
    for (const idl of [idls.CURVE_BUY_IDL, idls.CURVE_SELL_IDL, idls.POOL_SWAP_IDL, idls.OPEN_ACCOUNT_IDL]) {
      const [{ name, accounts, args }] = idl.instructions;
      const its = [...(named.get(JSON.stringify(idl)) ?? [])];
      const known = [...accounts.map((a) => `${name}.accounts.${a.name}`), ...args.map((a) => `${name}.args.${a.name}`)];
      check(`${name}: a rule names nothing that is not described`, its.length > 0 && its.every((f) => known.includes(f)), its);
    }
  }

  // A description of more accounts than an instruction has would name some that are not there.
  for (const [what, ix, idl] of [
    ["the launch market's buy", curveBuy(), idls.CURVE_BUY_IDL],
    ["its sell", curveSell(), idls.CURVE_SELL_IDL],
    ["the pool's swap", swap(true), idls.POOL_SWAP_IDL],
    ["the opening of an account", open(), idls.OPEN_ACCOUNT_IDL],
  ] as const) {
    const described = idl.instructions[0].accounts.length;
    check(`${what} carries every account that is described`, ix.keys.length >= described && (idl !== idls.OPEN_ACCOUNT_IDL || ix.keys.length === described), [ix.keys.length, described]);
  }

  const trades = {
    "a buy on the launch market": { rules: buyRules, ix: [work, fee(50_000), curveBuy()] },
    "a buy in the pool, with its account opened": { rules: buyRules, ix: [work, fee(50_000), open(), swap(true)] },
    "a sell on the launch market": { rules: sellRules, ix: [work, fee(50_000), curveSell()] },
    "a sell in the pool": { rules: sellRules, ix: [work, fee(50_000), swap(false)] },
  };
  for (const [name, { rules, ix }] of Object.entries(trades)) {
    check(`${name} is allowed`, asks(rules, ix) === null, asks(rules, ix));
    check(`... and nothing after its end`, asks(rules, ix, until) !== null && asks(rules, ix, until - 1) === null);
    check(`... not even what every trade carries`, asks(rules, [work], until) !== null && asks(rules, [fee(1)], until) !== null);
    // A second step hidden in it, wherever it stands.
    const steps: [string, TransactionInstruction][] = [
      ["a transfer of the coin", SystemProgram.transfer({ fromPubkey: wallet, toPubkey: thief, lamports: 1 })],
      ["a transfer of the token", createTransferCheckedInstruction(ata, mint, thief, wallet, 1n, 6, [], token2022)],
      ["an approval of a stranger", createApproveInstruction(ata, thief, wallet, 1n, [], token2022)],
      ["a new owner of the account", createSetAuthorityInstruction(ata, wallet, AuthorityType.AccountOwner, thief, [], token2022)],
      ["the account closed to a stranger", createCloseAccountInstruction(ata, thief, wallet, [], token2022)],
      ["another program", new TransactionInstruction({ programId: thief, keys: [], data: Buffer.from([1]) })],
      ["a promise that lasts (a nonce)", SystemProgram.nonceAdvance({ noncePubkey: thief, authorizedPubkey: wallet })],
      ["an account opened for a stranger", open(thief)],
      ["an account opened for another coin", open(wallet, other)],
      ["a heap asked for", ComputeBudgetProgram.requestHeapFrame({ bytes: 32 * 1024 })],
    ];
    for (const [what, step] of steps) {
      for (const at of [0, ix.length]) {
        const hidden = [...ix.slice(0, at), step, ...ix.slice(at)];
        check(`${name} is refused with ${what} ${at === 0 ? "before" : "after"} it`, asks(rules, hidden) !== null);
      }
    }
    check(`${name} is refused with too much offered for it`, asks(rules, [...ix, fee(MOST_COMPUTE_PRICE + 1)]) !== null && asks(rules, [fee(MOST_COMPUTE_PRICE)]) === null);
    check(`... and the most work is what the network allows`, asks(rules, [ComputeBudgetProgram.setComputeUnitLimit({ units: MOST_COMPUTE })]) === null && asks(rules, [ComputeBudgetProgram.setComputeUnitLimit({ units: MOST_COMPUTE + 1 })]) !== null);
    check(`${name} is refused by a list that allows nothing`, asks(asRules([NOTHING]), ix) !== null && asks([], ix) !== null);
    check(`... and as any other kind of signature`, refusedBy(rules, "signMessage", solanaSubjects(tx(ix)), NOW) !== null && refusedBy(rules, "signAndSendTransaction", solanaSubjects(tx(ix)), NOW) !== null);
  }

  const strangers: [string, ImitationRule[], TransactionInstruction][] = [
    ["a buy of another token", buyRules, curveBuy({ mint: other })],
    ["... in a pool", buyRules, swap(true, { mint: other })],
    ["a buy for more than it may spend", buyRules, curveBuy({ solIn: 1_000_000_001n })],
    ["... in the pool", buyRules, swap(true, { amountIn: 1_000_000_001n })],
    ["a buy at a worse price than its own", buyRules, curveBuy({ minTokensOut: 4_999_999n })],
    ["... in the pool", buyRules, swap(true, { minOut: 4_999_999n })],
    ["a buy in the pool that pays a stranger", buyRules, swap(true, { userToken: thief })],
    ["a sell where only a buy was asked for", buyRules, curveSell()],
    ["... in the pool", buyRules, swap(false)],
    ["a sell of more than it may", sellRules, curveSell({ tokensIn: 700_001n })],
    ["... in the pool", sellRules, swap(false, { amountIn: 700_001n })],
    ["a sell of another token", sellRules, curveSell({ mint: other })],
    ["... in a pool", sellRules, swap(false, { mint: other })],
    ["a buy where only a sell was asked for", sellRules, curveBuy()],
    ["... in the pool", sellRules, swap(true)],
    // (All that it could cost this wallet is the network's fee. It is refused too.)
    ["somebody else's buy", buyRules, curveBuy({ user: thief })],
    ["... in the pool", buyRules, swap(true, { user: thief })],
    ["somebody else's sell", sellRules, curveSell({ user: thief })],
    ["... in the pool", sellRules, swap(false, { user: thief })],
  ];
  for (const [what, rules, ix] of strangers) check(`refused: ${what}`, asks(rules, [ix]) !== null);
  {
    // The same instruction, sent to a program that is not Sigma's.
    const fake = curveBuy();
    fake.programId = thief;
    check("refused: the same words said to another program", asks(buyRules, [fake]) !== null);
    // And one that names the coin where the program does not look for it.
    const moved = curveBuy({ mint: other });
    moved.keys.push({ pubkey: mint, isSigner: false, isWritable: false });
    check("refused: the right coin named in the wrong place", asks(buyRules, [moved]) !== null);
    const table = new AddressLookupTableAccount({ key: thief, state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [mint, ata] } });
    check("refused: an address out of a table", asks(buyRules, [swap(true)], NOW, [table]) !== null);
  }
  check("a sell of any number is allowed where nobody can say how many", asks(both, [curveSell({ tokensIn: 2n ** 63n })]) === null && asks(both, [swap(false, { amountIn: 2n ** 63n })]) === null);
  check("... and still of no other token", asks(both, [curveSell({ mint: other })]) !== null);
  {
    const gone = asRules(rulesOf(on, places, [{ ...buying, curve: false }]));
    check("a coin that has left the launch market is traded only in its pool", asks(gone, [curveBuy()]) !== null && asks(gone, [open(), swap(true)]) === null);
  }

  // ─────────────────────────── Robinhood ───────────────────────────
  const hex = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
  const [curve, pool, token, second, stranger, me] = [0xabcdef01, 0xabcdef02, 0xabcdef03, 0xabcdef04, 0xabcdef05, 0xabcdef06].map(hex);
  const eOn = { chain: "robinhood" as const, network: "46630", address: me };
  const ePlaces = { curve, dex: null };
  const eIts = { order: "o2", token, curve: true, pool, program: null, until };
  const eBuying = { ...eIts, side: "buy" as const, most: "1000", least: "50" };
  const eSelling = { ...eIts, side: "sell" as const, most: "70", least: null };
  const eBuyRules = asRules(rulesOf(eOn, ePlaces, [eBuying]));
  const eSellRules = asRules(rulesOf(eOn, ePlaces, [eSelling]));
  check("Privy would keep Robinhood's list too", listProblem(eBuyRules) === null && listProblem(eSellRules) === null, [listProblem(eBuyRules), listProblem(eSellRules)]);
  const asksE = (rules: readonly ImitationRule[], t: { to: string; data?: `0x${string}`; value: bigint }, { at = NOW, chain = "46630", method = "eth_signTransaction" } = {}) =>
    refusedBy(rules, method, [ethereumSubject({ to: getAddress(t.to as `0x${string}`), data: t.data, value: `0x${t.value.toString(16)}`, chain_id: chain })], at);
  const end = BigInt(NOW + 60);
  const eTrades = {
    "a buy on the launch market": { rules: eBuyRules, t: evm.buildBuy(curve, token, 1000n, 50n, end) },
    "a buy in the pool": { rules: eBuyRules, t: evm.buildPoolBuy(pool, 1000n, 50n, end) },
    "a sell on the launch market": { rules: eSellRules, t: evm.buildSell(curve, token, 70n, 1n, end) },
    "a sell in the pool": { rules: eSellRules, t: evm.buildPoolSell(pool, 70n, 1n, end) },
    "the launch market let at the tokens": { rules: eSellRules, t: evm.buildApprove(token, spelled(curve) as `0x${string}`, 70n) },
    "the pool let at the tokens": { rules: eSellRules, t: evm.buildApprove(token, spelled(pool) as `0x${string}`, 70n) },
  };
  for (const [name, { rules, t }] of Object.entries(eTrades)) {
    check(`Robinhood: ${name} is allowed`, asksE(rules, t) === null, asksE(rules, t));
    check(`... not after its end, not on another network, not as another kind of signature`, asksE(rules, t, { at: until }) !== null && asksE(rules, t, { chain: "1" }) !== null && asksE(rules, t, { method: "eth_sendTransaction" }) !== null && asksE(rules, t, { method: "personal_sign" }) !== null);
    check(`... and not with more sent along`, asksE(rules, { ...t, value: rules === eBuyRules ? 1001n : 1n }) !== null);
    check(`... nor to another address`, asksE(rules, { ...t, to: stranger }) !== null);
  }
  const erc20 = parseAbi(["function transfer(address to, uint256 value)", "function transferFrom(address from, address to, uint256 value)", "function permit(address o, address s, uint256 v, uint256 d, uint8 b, bytes32 r, bytes32 q)"]);
  const eStrangers: [string, ImitationRule[], { to: string; data?: `0x${string}`; value: bigint }][] = [
    ["a buy of another token", eBuyRules, evm.buildBuy(curve, second, 1000n, 50n, end)],
    ["a buy at a worse price", eBuyRules, evm.buildBuy(curve, token, 1000n, 49n, end)],
    ["... in the pool", eBuyRules, evm.buildPoolBuy(pool, 1000n, 49n, end)],
    ["a buy that would keep past the end", eBuyRules, evm.buildBuy(curve, token, 1000n, 50n, BigInt(until + 1))],
    ["... in the pool", eBuyRules, evm.buildPoolBuy(pool, 1000n, 50n, BigInt(until + 1))],
    ["a sell where only a buy was asked for", eBuyRules, evm.buildSell(curve, token, 70n, 1n, end)],
    ["a sell of more than it may", eSellRules, evm.buildSell(curve, token, 71n, 1n, end)],
    ["... in the pool", eSellRules, evm.buildPoolSell(pool, 71n, 1n, end)],
    ["a sell of another token", eSellRules, evm.buildSell(curve, second, 70n, 1n, end)],
    ["a sell that would keep past the end", eSellRules, evm.buildSell(curve, token, 70n, 1n, BigInt(until + 1))],
    ["a stranger let at the tokens", eSellRules, evm.buildApprove(token, stranger, 1n)],
    ["another token's market let at it", eSellRules, evm.buildApprove(second, curve, 1n)],
    ["a transfer of the token", eSellRules, { to: token, data: encodeFunctionData({ abi: erc20, functionName: "transfer", args: [stranger, 1n] }), value: 0n }],
    ["a transfer from the wallet by another call", eSellRules, { to: token, data: encodeFunctionData({ abi: erc20, functionName: "transferFrom", args: [me, stranger, 1n] }), value: 0n }],
    ["a plain payment", eBuyRules, { to: stranger, value: 1n }],
    ["a plain payment to the market", eBuyRules, { to: curve, value: 1n }],
  ];
  for (const [what, rules, t] of eStrangers) check(`Robinhood refuses: ${what}`, asksE(rules, t) !== null);
  check("Robinhood: a coin with no pool yet names none", rulesOf(eOn, ePlaces, [{ ...eBuying, pool: null }]).every((r) => !JSON.stringify(r).includes(getAddress(pool))));

  // ─────────────────────────── the list as a whole ───────────────────────────
  const tpAndSl = rulesOf(on, places, [selling, { ...selling }]);
  check("a take profit and a stop on the same tokens are one rule", tpAndSl.length === sellRules.length, tpAndSl.length);
  check("with nothing to allow, everything is refused", JSON.stringify(rulesOf(on, places, [])) === JSON.stringify([NOTHING]) && JSON.stringify(rulesOf(eOn, ePlaces, [])) === JSON.stringify([NOTHING]));
  {
    // Two orders that do not end together: what every trade carries lasts as long as
    // the later one, whichever comes first.
    const lasting = { ...selling, order: "o2", token: other.toBase58(), until: until + 5_000 };
    for (const grants of [[buying, lasting], [lasting, buying]]) {
      const rules = asRules(rulesOf(on, places, grants));
      check("an order that ends later is not held up by one that ends sooner", asks(rules, [work, fee(50_000), curveSell({ mint: other })], until + 100) === null && asks(rules, [work, fee(50_000), curveBuy()], until + 100) !== null && asks(rules, [work, curveSell({ mint: other })], until + 5_000) !== null);
    }
    // Is what Privy hold these very rules?
    const mine = rulesOf(on, places, [buying, selling]);
    const theirs = () => mine.map((r, i) => ({ ...structuredClone(r), id: `r${i}` }));
    const alter = (go: (r: ReturnType<typeof theirs>) => unknown) => {
      const r = theirs();
      const other = go(r);
      return sameList(Array.isArray(other) ? other : r, mine);
    };
    check("a list is the same with the names that Privy give its rules", sameList(theirs(), mine));
    const older = mine.map((r) => ({ ...r, name: r.name.replace(`(rules ${RULES_VERSION})`, `(rules ${RULES_VERSION - 1})`) }));
    check("one that was made by other rules is another list, though it says the same", mine.every((r) => r.name.endsWith(` (rules ${RULES_VERSION})`)) && !sameList(older, mine) && !sameList(mine, older));
    const last = mine.length - 1;
    const amount = mine.findIndex((r) => r.conditions.some((c) => String(c.value) === buying.most));
    check(
      "... and not with a rule less, a rule more, two of them the other way round, or one thing in one of them that is another",
      amount >= 0 &&
        !alter((r) => r.slice(1)) &&
        !alter((r) => [...r, r[0]]) &&
        !alter((r) => [r[last], ...r.slice(1, last), r[0]]) &&
        !alter((r) => void (r[amount].conditions.find((c) => String(c.value) === buying.most)!.value = String(BigInt(buying.most) + 1n))) &&
        !alter((r) => void (r[0].conditions[0].operator = "gte" as never)) &&
        !alter((r) => void (r[0].conditions[0].field = "another" as never)) &&
        !alter((r) => void (r[0].conditions[0].field_source = "system" as never)) &&
        !alter((r) => void r[0].conditions.pop()) &&
        !alter((r) => void (r[last].name = "another")) &&
        !alter((r) => void (r[last].action = "DENY" as never)) &&
        !alter((r) => void (r[last].method = "*" as never)) &&
        !sameList(null, mine) && !sameList([null], [mine[0]]) && !sameList({}, mine)
    );
  }
  check("the same orders make the same list, to the letter", JSON.stringify(rulesOf(on, places, [buying, selling])) === JSON.stringify(rulesOf(on, places, [{ ...buying }, { ...selling }])));
  {
    // Whoever changes how a rule is written gives the rules another number
    // (types.ts `RULES_VERSION`), and writes down here what they come to: a page of
    // yesterday and a server of today must not take the one for the other.
    const WRITTEN: Record<number, string> = { 1: "c61bfebf114fe174d4fc897bd41649fdeee1bf7074da6f032883c8c2742517c9" };
    const at = (n: number) => Keypair.fromSeed(Buffer.alloc(32, n)).publicKey.toBase58();
    const [sol, rh] = [
      rulesOf({ chain: "solana", network: "devnet", address: at(1) }, { curve: at(2), dex: at(3) }, [
        { order: "a", token: at(4), side: "buy", curve: true, pool: "dex", program: TOKEN_2022_PROGRAM_ID.toBase58(), most: "1000", least: "50", until: NOW },
        { order: "a", token: at(4), side: "sell", curve: true, pool: "dex", program: TOKEN_2022_PROGRAM_ID.toBase58(), most: null, least: null, until: NOW + 9 },
        { order: "b", token: at(5), side: "sell", curve: false, pool: "dex", program: TOKEN_2022_PROGRAM_ID.toBase58(), most: "70", least: null, until: NOW + 5 },
      ]),
      rulesOf({ chain: "robinhood", network: "46630", address: hex(1) }, { curve: hex(2), dex: null }, [
        { order: "a", token: hex(3), side: "buy", curve: true, pool: hex(4), program: null, most: "1000", least: "50", until: NOW },
        { order: "a", token: hex(3), side: "sell", curve: true, pool: hex(4), program: null, most: null, least: null, until: NOW + 9 },
        { order: "b", token: hex(5), side: "sell", curve: false, pool: hex(6), program: null, most: "70", least: null, until: NOW + 5 },
      ]),
    ];
    const comesTo = createHash("sha256").update(JSON.stringify([sol, rh, NOTHING])).digest("hex");
    check(`these are the rules of number ${RULES_VERSION}, and of no other`, WRITTEN[RULES_VERSION] === comesTo, comesTo);
  }

  // ─────────────────────────── what an order needs ───────────────────────────
  check("base units are exact", baseUnits(1.1, 18) === 1_100_000_000_000_000_000n && baseUnits(0.1, 9) === 100_000_000n && baseUnits(1e21, 18) === 10n ** 39n && baseUnits(1.5, 0) === 1n && baseUnits(1.5, 0, true) === 2n && baseUnits(-1, 6) === 0n && baseUnits(Number.NaN, 6) === 0n, [baseUnits(1.1, 18), baseUnits(1e21, 18)]);
  const nowMs = NOW * 1000;
  const DAY = 86_400_000;
  type Of = Parameters<typeof grantsFor>[0];
  // ($50 of a coin that was at $200 as it was placed.)
  const order = (over: Partial<Of>): Of => {
    const its = { id: "o", parentId: null, kind: "limit-buy" as const, address: mint.toBase58(), levelUsd: 0.01, sizeUsd: 50, sizeTokens: null, tpPct: null, slPct: null, expiresAt: nowMs + 30 * DAY, createdAt: nowMs, ...over };
    return { payMostRaw: its.kind === "limit-buy" ? 250_000_000n : null, ...its };
  };
  const facts = { decimals: 6, payDecimals: 9, payUsd: 200, curve: true, buys: true, pool: "dex", program: token2022.toBase58() };
  const [plain] = grantsFor(order({}), facts, nowMs);
  const { PERMIT_COIN_FALL: fall } = constants;
  check("a buy may spend what was set aside for it in the chain's coin, and not a unit more", plain.most === "250000000", plain.most);
  check("... whatever the coin is worth by now", ["100", "200", "5000"].every((usd) => grantsFor(order({}), { ...facts, payUsd: Number(usd) }, nowMs)[0].most === "250000000"));
  check("... for no fewer tokens than that buys at a hair over its own price, once the coin has fallen as far as it may", BigInt(plain.least ?? 0) === BigInt(Math.floor((50 / fall / (0.01 * 1.05)) * 1e6)) && fall === 1.5, plain.least);
  check("... and until its own end date", plain.until === NOW + 30 * 86_400);
  check("one that nothing was set aside for is asked for on no list", grantsFor(order({ payMostRaw: null }), facts, nowMs).length === 0);
  check("what the hand asks of a buy is inside what the list allows", 50 / (0.01 * (1 + constants.OWN_PRICE_WITHIN_BPS / 10_000)) > Number(plain.least) / 1e6);
  const carrying = grantsFor(order({ tpPct: 50, slPct: null }), facts, nowMs);
  check("a buy that carries a take profit or a stop may sell what it brings in", carrying.length === 2 && carrying[1].side === "sell" && carrying[1].most === null && carrying[1].order === "o" && carrying[1].until === longestEnd(nowMs));
  check("... one with a stop alone as well", grantsFor(order({ tpPct: null, slPct: -20 }), facts, nowMs).length === 2 && plain !== undefined && grantsFor(order({}), facts, nowMs).length === 1);
  const stop = grantsFor(order({ id: "sl", parentId: "o", kind: "stop-loss", sizeUsd: null, sizeTokens: 100, expiresAt: null }), facts, nowMs);
  check("its stop, once it stands, sells so many and is kept under the buy", stop.length === 1 && stop[0].order === "o" && stop[0].most === "101000000" && stop[0].least === null, stop);
  check("a share of what is held may be any number", grantsFor(order({ kind: "take-profit", sizeUsd: null, expiresAt: null }), facts, nowMs)[0].most === null);
  check("a limit sell in dollars is so many at its price", grantsFor(order({ kind: "limit-sell", sizeUsd: 90 }), facts, nowMs)[0].most === "10000000000", grantsFor(order({ kind: "limit-sell", sizeUsd: 90 }), facts, nowMs)[0].most);
  check("... and a stop in dollars any number, for its price may fall", grantsFor(order({ kind: "stop-loss", sizeUsd: 90 }), facts, nowMs)[0].most === null);
  check("a launch that asks its buyers for proof: no buy is asked for, and what is already held may be sold", grantsFor(order({ tpPct: 50 }), { ...facts, buys: false }, nowMs).length === 0 && grantsFor(order({ id: "sl", parentId: "o", kind: "stop-loss", sizeUsd: null, sizeTokens: 100, expiresAt: null }), { ...facts, buys: false }, nowMs).length === 1);
  check("a permission lasts ninety days and to the end of a day", longestEnd(nowMs) * 1000 > nowMs + 90 * DAY && longestEnd(nowMs) * 1000 <= nowMs + 91 * DAY && longestEnd(nowMs) % 86_400 === 0);

  // ── Is the list that is there still the right one? ──
  const needs = (o: Of[], f = facts, at = nowMs) => o.flatMap((x) => grantsFor(x, f, at));
  const has = needs([order({ tpPct: 50 })]);
  const right = (o: Of[], f = facts, at = nowMs) => stillRight(has, needs(o, f, at), at);
  check("the list stands while nothing has changed", right([order({ tpPct: 50 })]));
  check("... wherever the coin goes: what was set aside is so much of it, and stays that", [1, 150, 230, 420, 9_000].every((payUsd) => right([order({ tpPct: 50 })], { ...facts, payUsd })));
  check("... and not for another amount, more or less", !right([order({ tpPct: 50, payMostRaw: 250_000_001n })]) && !right([order({ tpPct: 50, payMostRaw: 249_999_999n })]) && !right([order({ tpPct: 50, sizeUsd: 51 })]));
  {
    const [buy1] = needs([order({})]);
    const at = (payUsd: number) => ({ ...facts, payUsd });
    const does = (payUsd: number) => doesNow(buy1, order({}), at(payUsd), nowMs);
    check("a buy fits as long as what was set aside for it still buys as many tokens as its list asks for", does(200) && does(4_000) && does((200 / fall) * 1.001) && !does((200 / fall) * 0.999));
    // (What the hand takes at the least, OWN_PRICE_WITHIN_BPS, of a coin that has
    // fallen just so far.)
    const leastOfHand = (50 / fall / (0.01 * (1 + constants.OWN_PRICE_WITHIN_BPS / 10_000))) * 1e6;
    check("... so what the hand takes there is inside the list", leastOfHand > Number(buy1.least));
    const [sell1] = needs([order({ kind: "limit-sell", sizeUsd: 90 })]);
    const sells = (f: typeof facts) => doesNow(sell1, order({ kind: "limit-sell", sizeUsd: 90 }), f, nowMs);
    check("a sell fits whatever the coin is worth", sells(at(1)) && sells(at(100_000)));
    const buys = (f: typeof facts, g = buy1) => doesNow(g, order({}), f, nowMs);
    check("neither does where the coin has gone to a market that it does not name", !buys(facts, { ...buy1, curve: false }) && !buys({ ...facts, curve: false }, { ...buy1, pool: null }) && buys({ ...facts, curve: false }));
    check("nor where its token is another program's, or its buyers are asked for proof now", !buys(facts, { ...buy1, program: "another" }) && !buys({ ...facts, buys: false }));
  }
  check("a new order, one that is gone, and one at another price each need a new list", !right([order({ tpPct: 50 }), order({ id: "n" })]) && !right([]) && !right([order({ tpPct: 50, levelUsd: 0.02 })]));
  check("a coin that has got a pool on Robinhood needs a new one", !stillRight([{ ...eBuying, pool: null }], [eBuying], nowMs) && stillRight([eBuying], [{ ...eBuying, curve: false }], nowMs));
  check("... and so does one that is back on the launch market, that is another coin's, or whose token has another program", !stillRight([{ ...eBuying, curve: false }], [eBuying], nowMs) && !stillRight([{ ...eBuying, token: "0x00000000000000000000000000000000000000Ab" }], [eBuying], nowMs) && !stillRight([{ ...buying, program: "another" }], [buying], nowMs) && stillRight([buying], [buying], nowMs));
  const lasting = needs([order({ kind: "stop-loss", sizeUsd: null, expiresAt: null })]);
  const later = (days: number) => stillRight(lasting, needs([order({ kind: "stop-loss", sizeUsd: null, expiresAt: null })], facts, nowMs + days * DAY), nowMs + days * DAY);
  check("a permission is renewed after two weeks and not every day", later(1) && later(14) && !later(17));
  const near = needs([order({ expiresAt: nowMs + 95 * DAY })]);
  check("... and one whose order ends sooner is given all of its time", !stillRight(near, needs([order({ expiresAt: nowMs + 95 * DAY })], facts, nowMs + 20 * DAY), nowMs + 20 * DAY));

  // ── Which orders go on it ──
  const many = Array.from({ length: 40 }, (_, i) => ({ order: order({ id: `b${i}`, address: someone().toBase58(), tpPct: 50, slPct: -20, createdAt: i }), facts }));
  const oneStop = { order: order({ id: "late-stop", kind: "stop-loss", sizeUsd: null, expiresAt: null, createdAt: 999, address: other.toBase58() }), facts };
  const full = listFor(on, places, [...many, oneStop], nowMs);
  const size = listBytes(rulesOf(on, places, full.grants));
  const idlBytes = rulesOf(on, places, full.grants).reduce((n, r) => n + r.conditions.reduce((m, c) => m + ("idl" in c ? JSON.stringify(c.idl).length : 0), 0), 0);
  check("a list is never longer than Privy take", size <= constants.PERMIT_MOST_BYTES && idlBytes <= 128 * 1024 && listProblem(rulesOf(on, places, full.grants)) === null, { size, idlBytes });
  check("... a stop goes on it before any buy, however late it was placed", full.grants[0].order === "late-stop");
  check("... and the older buys before the newer", full.left.every((id) => Number(id.slice(1)) >= 40 - full.left.length), full.left);
  check("a coin that trades nowhere yet is on no list", listFor(on, places, [{ order: order({}), facts: { ...facts, curve: false, pool: null } }], nowMs).left.length === 1);
  check("... at least eight orders with a take profit and a stop fit", full.grants.filter((g) => g.side === "buy").length >= 8, full.grants.length);
  check("... and what did not fit is named, so that its owner is told", full.left.length + full.grants.filter((g) => g.side === "buy").length === 40 && !full.left.includes("late-stop"), full.left.length);
  check("an order that ends in a moment is not asked for", listFor(on, places, [{ order: order({ expiresAt: nowMs + 60_000 }), facts }], nowMs).left.length === 1);

  // ── The one a trade is made on ──
  const kept = needs([order({ tpPct: 50 })]);
  const ask = (o: Partial<OrderRecord>, at = nowMs) => grantOf(kept, { id: "o", parentId: null, kind: "limit-buy", address: mint.toBase58(), ...o } as OrderRecord, at);
  check("a buy finds its own", ask({})?.side === "buy");
  check("its take profit finds the sale it carried", ask({ id: "tp", parentId: "o", kind: "take-profit" })?.side === "sell");
  check("another order, another coin and another side find none", ask({ id: "x" }) === null && ask({ address: other.toBase58() }) === null && ask({ id: "x", kind: "stop-loss" }) === null);
  check("and one that is about to end is none", ask({}, nowMs + 30 * DAY - 60_000) === null);
  check("what was kept is read back as it was", isDeepStrictEqual(readGrants(JSON.parse(JSON.stringify(kept))), kept));
  const broken = [null, {}, [null], [{ ...kept[0], most: "1.5" }], [{ ...kept[0], until: "soon" }], [{ ...kept[0], side: "both" }], [{ ...kept[0], least: null }], [{ ...kept[0], curve: 1 }]];
  check("... and anything else is not read at all", broken.every((b) => readGrants(b) === null));

  finished = true;
  console.log(`permission rules: ${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
}
main().catch((e) => {
  console.error("FAIL", e);
  process.exitCode = 1;
});
