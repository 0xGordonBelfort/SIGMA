// `nice npx tsx --tsconfig tsconfig.json src/lib/solanaTransaction.check.ts`
// One transaction, written in each of the three forms that there are: legacy, version 0 (half of its accounts out of a
// table) and version 1. Whoever reads it has to be told the same.
//
// The node is made up here. It gives out what a node does, in the encoding that it is asked for, and refuses a version
// newer than the one asked for. The library, the shared reader and the app's own readers on top of it are the real ones.
// Nothing leaves the machine.

import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import bs58 from "bs58";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, got?: unknown) => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` … ${JSON.stringify(got, (_, v) => (typeof v === "bigint" ? `${v}n` : v))}`}`);
};

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};

// ─────────────────────────── the node ───────────────────────────

type Form = "legacy" | 0 | 1;
const FORMS: [name: string, form: Form][] = [["legacy", "legacy"], ["version 0", 0], ["version 1", 1]];
const node = {
  landed: new Map<string, (encoding: string) => { version: Form }>(),
  /** What it was asked: the encoding and the newest version that the asker reads. */
  asked: [] as string[],
  /** What goes wrong the next time that it is asked for any version. */
  stumbles: [] as ("busy" | "down" | "says no")[],
};
const ANY = 255;
// (Before the library is loaded: it keeps the fetch that it finds.)
globalThis.fetch = (async (_: string, init: { body: string }) => {
  const { id, params } = JSON.parse(init.body) as { id: unknown; params: [string, { encoding?: string; commitment: string; maxSupportedTransactionVersion: number }] };
  const [signature, { encoding = "json", commitment, maxSupportedTransactionVersion: newest }] = params;
  node.asked.push(`${encoding} ${newest} ${commitment}`);
  const answer = (said: object) => Response.json({ jsonrpc: "2.0", id, ...said });
  const stumble = newest === ANY ? node.stumbles.shift() : undefined;
  if (stumble === "busy") return new Response("Too many requests", { status: 429 });
  if (stumble === "down") return new Response("Bad gateway", { status: 502 });
  if (stumble === "says no") return answer({ error: { code: -32603, message: "Internal error" } });
  const tx = node.landed.get(signature)?.(encoding) ?? null;
  if (typeof tx?.version === "number" && tx.version > newest) {
    return answer({ error: { code: -32015, message: `Transaction version (${tx.version}) is not supported by the requesting client.` } });
  }
  return answer({ result: tx });
}) as unknown as typeof fetch;

const web3 = load("@solana/web3.js") as typeof import("@solana/web3.js");
const { AddressLookupTableAccount, Connection, Keypair, SystemProgram, TransactionInstruction, TransactionMessage } = web3;
const made = () => Keypair.generate().publicKey;
type Key = ReturnType<typeof made>;

// ─────────────────────────── the transaction ───────────────────────────

const [PAYER, TREASURY, PAYERS_COINS, TREASURYS_COINS, MINT, LAUNCH, ESCROW, CALLER] = Array.from({ length: 8 }, made);
const [CONFIG, MARKET, POSITION, DOLLARS] = Array.from({ length: 4 }, made);
const TREASURYS = { id: "", before: 7_000_000_000, after: 7_020_000_000 };
const PAID = { lamports: 20_000_000, dollars: 18_000_000, fee: 5_432, bet: 1_250_000n };
const LOGS = [`Program ${ESCROW} invoke [1]`, "Program log: Instruction: PlaceBet", `Program ${ESCROW} success`];

Object.assign(process.env, {
  NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
  NEXT_PUBLIC_SOLANA_RPC_URL: "https://node.invalid/",
  NEXT_PUBLIC_USDC_MINT: DOLLARS.toBase58(),
  NEXT_PUBLIC_SIGMA_PROGRAM_ID: LAUNCH.toBase58(),
  // (The launchpad counts as set up with all four.)
  NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID: made().toBase58(),
  NEXT_PUBLIC_PLATFORM_TREASURY: TREASURY.toBase58(),
  NEXT_PUBLIC_PREDICTION_ADMIN: made().toBase58(),
  NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID: ESCROW.toBase58(),
  SOLANA_TREASURY_ADDRESS: TREASURY.toBase58(),
});
const recorded: { nativeGasUsed: bigint }[] = [];
stand("server-only", {});
stand("@/lib/prisma", { prisma: { gasLedger: { upsert: async (q: { create: { nativeGasUsed: bigint } }) => void recorded.push(q.create) } } });
stand("@/lib/gas/usdQuote", { nativeToMicroUsd: async () => ({ ok: true, microUsd: 1n }) });

const account = (pubkey: Key, isSigner = false, isWritable = true) => ({ pubkey, isSigner, isWritable });
const bet = Buffer.alloc(17);
Buffer.from((load("@/lib/escrow/programs") as typeof import("./escrow/programs")).IX.place_bet).copy(bet);
bet.writeBigUInt64LE(PAID.bet, 9);
/** What the third one calls in its turn: a launch, which the new coin has signed for. */
const INSIDE = { programId: LAUNCH, accounts: [PAYER, MINT], data: Buffer.from("launch") };
const INSTRUCTIONS = [
  SystemProgram.transfer({ fromPubkey: PAYER, toPubkey: TREASURY, lamports: PAID.lamports }),
  new TransactionInstruction({ programId: ESCROW, keys: [account(CONFIG), account(MARKET), account(POSITION), account(PAYER, true)], data: bet }),
  new TransactionInstruction({ programId: CALLER, keys: [account(PAYERS_COINS), account(TREASURYS_COINS), account(MINT, true), account(LAUNCH, false, false)], data: Buffer.from([1]) }),
];
const TABLE = new AddressLookupTableAccount({
  key: made(),
  state: { deactivationSlot: 2n ** 64n - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [TREASURY, CONFIG, MARKET, POSITION, PAYERS_COINS, TREASURYS_COINS] },
});
/** What each account held: lamports, and dollars where it holds any. */
const HELD = new Map<string, [before: number, after: number]>([
  [PAYER.toBase58(), [500_000_000, 500_000_000 - PAID.lamports - PAID.fee]],
  [TREASURY.toBase58(), [TREASURYS.before, TREASURYS.after]],
]);
const HELD_DOLLARS: [Key, owner: Key, before: number, after: number][] = [
  [PAYERS_COINS, PAYER, 50_000_000, 50_000_000 - PAID.dollars],
  [TREASURYS_COINS, TREASURY, 3_000_000, 3_000_000 + PAID.dollars],
];

/** The transaction as a node writes it. Version 1 by the JSON of a real one (1 January 2027): that of the legacy form,
 *  with the limits that it asks for named in the message, and every account as well (it has no tables). */
function written(form: Form, err: object | null = null) {
  const asked = new TransactionMessage({ payerKey: PAYER, recentBlockhash: made().toBase58(), instructions: INSTRUCTIONS });
  const message = form === 0 ? asked.compileToV0Message([TABLE]) : asked.compileToLegacyMessage();
  const keys = message.getAccountKeys(form === 0 ? { addressLookupTableAccounts: [TABLE] } : undefined);
  const fromTable = keys.accountKeysFromLookups ?? { writable: [], readonly: [] };
  const all = keys.keySegments().flat().map(String);
  const at = (key: Key) => all.indexOf(key.toBase58());
  const dollars = (amount: number) => ({ amount: String(amount), decimals: 6, uiAmount: amount / 1e6, uiAmountString: String(amount / 1e6) });
  const balances = (side: 2 | 3) =>
    HELD_DOLLARS.map((h) => ({ accountIndex: at(h[0]), mint: DOLLARS.toBase58(), owner: h[1].toBase58(), programId: made().toBase58(), uiTokenAmount: dollars(h[side]) }));
  const signature = bs58.encode(Keypair.generate().secretKey);
  const meta = {
    err,
    status: err ? { Err: err } : { Ok: null },
    fee: PAID.fee,
    preBalances: all.map((k) => HELD.get(k)?.[0] ?? 1_000_000),
    postBalances: all.map((k) => HELD.get(k)?.[1] ?? 1_000_000),
    preTokenBalances: balances(2),
    postTokenBalances: balances(3),
    logMessages: LOGS,
    rewards: null,
    computeUnitsConsumed: 41_000,
    costUnits: 43_000,
  };
  const limits = form === 1 ? { transactionConfig: { computeUnitLimit: 300_000, heapSize: null, loadedAccountsDataSizeLimit: 67_108_864, priorityFee: 60_000 } } : {};
  const tables =
    form === 0 ? { addressTableLookups: message.addressTableLookups.map((t) => ({ accountKey: t.accountKey.toBase58(), writableIndexes: t.writableIndexes, readonlyIndexes: t.readonlyIndexes })) } : {};
  const landed = { slot: 488_538_099, blockTime: 1_798_790_400, version: form };

  const plain = {
    ...landed,
    transaction: {
      signatures: [signature],
      message: {
        header: message.header,
        accountKeys: message.staticAccountKeys.map(String),
        recentBlockhash: message.recentBlockhash,
        instructions: message.compiledInstructions.map((ix) => ({ programIdIndex: ix.programIdIndex, accounts: [...ix.accountKeyIndexes], data: bs58.encode(ix.data), stackHeight: 1 })),
        ...tables,
        ...limits,
      },
    },
    meta: {
      ...meta,
      innerInstructions: [{ index: 2, instructions: [{ programIdIndex: at(INSIDE.programId), accounts: INSIDE.accounts.map(at), data: bs58.encode(INSIDE.data), stackHeight: 2 }] }],
      loadedAddresses: { writable: fromTable.writable.map(String), readonly: fromTable.readonly.map(String) },
    },
  };
  const parsed = {
    ...landed,
    transaction: {
      signatures: [signature],
      message: {
        recentBlockhash: message.recentBlockhash,
        accountKeys: all.map((pubkey, i) => ({
          pubkey,
          signer: i < message.header.numRequiredSignatures,
          writable: message.isAccountWritable(i),
          source: i < message.staticAccountKeys.length ? "transaction" : "lookupTable",
        })),
        // A program that the node knows is spelled out, any other is left as it is.
        instructions: INSTRUCTIONS.map((ix, i) =>
          i === 0
            ? { program: "system", programId: ix.programId.toBase58(), parsed: { type: "transfer", info: { source: PAYER.toBase58(), destination: TREASURY.toBase58(), lamports: PAID.lamports } }, stackHeight: 1 }
            : { programId: ix.programId.toBase58(), accounts: ix.keys.map((k) => k.pubkey.toBase58()), data: bs58.encode(ix.data), stackHeight: 1 }
        ),
        ...tables,
        ...limits,
      },
    },
    meta: { ...meta, innerInstructions: [{ index: 2, instructions: [{ programId: LAUNCH.toBase58(), accounts: INSIDE.accounts.map(String), data: bs58.encode(INSIDE.data), stackHeight: 2 }] }] },
  };
  node.landed.set(signature, (encoding) => (encoding === "jsonParsed" ? parsed : plain));
  return signature;
}

// ─────────────────────────── the checks ───────────────────────────

/** A shared check: what every form has to say, by key and not by place (a table moves the places). */
function inWords(tx: import("@solana/web3.js").VersionedTransactionResponse) {
  const { message } = tx.transaction;
  const keys = message.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses });
  const name = (i: number) => keys.get(i)!.toBase58();
  return {
    instructions: message.compiledInstructions.map((ix) => [name(ix.programIdIndex), ix.accountKeyIndexes.map(name), Buffer.from(ix.data).toString("hex")]),
    inside: tx.meta!.innerInstructions!.map((g) => [g.index, g.instructions.map((ix) => [name(ix.programIdIndex), ix.accounts.map(name), ix.data])]),
    lamports: keys.keySegments().flat().map((k, i) => [k.toBase58(), tx.meta!.preBalances[i], tx.meta!.postBalances[i]]).sort(),
    dollars: tx.meta!.postTokenBalances!.map((b) => [name(b.accountIndex), b.owner, b.uiTokenAmount.amount]),
    rest: [tx.slot, tx.blockTime, tx.meta!.err, tx.meta!.fee, tx.meta!.logMessages],
  };
}
function inWordsParsed(tx: import("@solana/web3.js").ParsedTransactionWithMeta) {
  const { message } = tx.transaction;
  const say = (ix: (typeof message.instructions)[number]) =>
    "accounts" in ix ? [ix.programId.toBase58(), ix.accounts.map((a) => a.toBase58()), ix.data] : [ix.programId.toBase58(), ix.program, ix.parsed];
  return {
    signers: message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey.toBase58()),
    instructions: message.instructions.map(say),
    inside: tx.meta!.innerInstructions!.map((g) => [g.index, g.instructions.map(say)]),
    lamports: message.accountKeys.map((k, i) => [k.pubkey.toBase58(), tx.meta!.preBalances[i], tx.meta!.postBalances[i]]).sort(),
    dollars: tx.meta!.postTokenBalances!.map((b) => [message.accountKeys[b.accountIndex].pubkey.toBase58(), b.owner, b.uiTokenAmount.amount]),
    rest: [tx.slot, tx.blockTime, tx.meta!.err, tx.meta!.fee, tx.meta!.logMessages],
  };
}
const why = async (run: Promise<unknown>) => run.then((v) => `said ${JSON.stringify(v)}`, (e: Error) => `threw ${e.message}`);

async function main() {
  const { readTransaction, readParsedTransaction } = load("./solanaTransaction") as typeof import("./solanaTransaction");
  const connection = new Connection("https://node.invalid/", "confirmed");
  const signatures = new Map(FORMS.map(([name, form]) => [name, written(form)]));

  // ── what is read, and how it is asked for ──
  const [plain, parsed] = [new Map<string, ReturnType<typeof inWords>>(), new Map<string, ReturnType<typeof inWordsParsed>>()];
  for (const [name] of FORMS) {
    node.asked = [];
    plain.set(name, inWords((await readTransaction(connection, signatures.get(name)!))!));
    parsed.set(name, inWordsParsed((await readParsedTransaction(connection, signatures.get(name)!))!));
    const twice = name === "version 1";
    const want = ["json 0 confirmed", ...(twice ? ["json 255 confirmed"] : []), "jsonParsed 0 confirmed", ...(twice ? ["jsonParsed 255 confirmed"] : [])];
    check(`${name}: the library is asked first, and the node ${twice ? "once more, for any version" : "no second time"}`, isDeepStrictEqual(node.asked, want), node.asked);
  }
  for (const name of ["version 0", "version 1"]) {
    check(`${name} says what the legacy form says`, isDeepStrictEqual(plain.get(name), plain.get("legacy")), plain.get(name));
    check(`… and with its parts spelled out`, isDeepStrictEqual(parsed.get(name), parsed.get("legacy")), parsed.get(name));
  }
  check(
    "and it is the transaction that was made",
    parsed.get("legacy")!.signers.sort().join() === [PAYER, MINT].map(String).sort().join() &&
      plain.get("legacy")!.instructions.length === 3 &&
      plain.get("legacy")!.instructions[1][0] === ESCROW.toBase58() &&
      isDeepStrictEqual(plain.get("legacy")!.inside, [[2, [[LAUNCH.toBase58(), [PAYER, MINT].map(String), bs58.encode(INSIDE.data)]]]]),
    plain.get("legacy")
  );

  // ── a node that does not have it, or cannot say ──
  const v1 = signatures.get("version 1")!;
  const unknown = bs58.encode(Keypair.generate().secretKey);
  node.asked = [];
  check("one that the node does not have is null", (await readTransaction(connection, unknown)) === null && (await readParsedTransaction(connection, unknown)) === null);
  check("and is not asked for again", node.asked.length === 2, node.asked);
  for (const [read, name] of [[readTransaction, "plain"], [readParsedTransaction, "spelled out"]] as const) {
    node.stumbles = ["busy"];
    check(`${name}: a node with too much to do is asked again`, !!(await read(connection, v1)) && node.stumbles.length === 0);
    node.stumbles = ["down"];
    check(`${name}: one that is down is an error, not "there is none"`, (await why(read(connection, v1))) === `threw cannot read transaction ${v1}: 502`);
    node.stumbles = ["says no"];
    check(`${name}: and so is one that gives an error`, (await why(read(connection, v1))) === `threw cannot read transaction ${v1}: Internal error`);
  }
  const broken = { rpcEndpoint: "https://node.invalid/", getTransaction: () => Promise.reject(new Error("socket hang up")) } as unknown as typeof connection;
  node.asked = [];
  check("an error of any other kind is passed on as it is", (await why(readTransaction(broken, v1))) === "threw socket hang up" && node.asked.length === 0);

  // ── the app's own readers, on each form ──
  const pay = load("./solana") as typeof import("./solana");
  const { verifyPlaceBetTx } = load("./escrow/verifyTx") as typeof import("./escrow/verifyTx");
  const { verifyCreateLaunch } = load("./launchpad/verifyCreateLaunch") as typeof import("./launchpad/verifyCreateLaunch");
  const { readDistributionOutcome } = load("./feeSharing/read") as typeof import("./feeSharing/read");
  const { recordSolanaGasFromSignature } = load("./gas/ledger") as typeof import("./gas/ledger");
  const [payer, treasury, stranger] = [PAYER, TREASURY, made()].map(String);
  for (const [name, form] of FORMS) {
    const signature = signatures.get(name)!;
    const usd = (expectedUsdc: number, fromWallet = payer, of = signature) => pay.verifyUsdcPayment({ signature: of, expectedUsdc, fromWallet });
    check(`${name}: dollars paid to the treasury count, and no more than were paid`, (await usd(18)) && !(await usd(18.01)));
    check(`${name}: … for the wallet that signed, and nobody else`, !(await usd(18, stranger)));
    check(`${name}: … and not where the transaction failed`, !(await usd(18, payer, written(form, { InstructionError: [0, { Custom: 1 }] }))));
    const split = (min: number, from?: string) => pay.verifyUsdcTransfers(signature, [{ ownerAddress: treasury, minUsdc: min }], from);
    check(`${name}: and so for a payment in parts`, (await split(18, payer)) && !(await split(18.01, payer)) && !(await split(18, stranger)));
    const sol = (min: number, fromWallet = payer) => pay.verifySolTransfer({ signature, toAddress: treasury, minLamports: BigInt(min), fromWallet });
    check(`${name}: and for one in SOL`, (await sol(PAID.lamports)) && !(await sol(PAID.lamports + 1)) && !(await sol(1, stranger)));

    const placed = await verifyPlaceBetTx(connection, signature);
    check(`${name}: a bet's own terms are read`, placed.ok && placed.amountRaw === PAID.bet && placed.bettor.equals(PAYER) && placed.market.equals(MARKET) && placed.position.equals(POSITION), placed);
    const launched = await verifyCreateLaunch({ signature, mint: MINT.toBase58(), creatorWallet: payer });
    check(`${name}: a launch called from inside is found, with who made it`, launched.ok && launched.creatorAddress === payer, launched);

    recorded.length = 0;
    const kept = await recordSolanaGasFromSignature({ connection, signature, surface: "check" });
    check(`${name}: the fee that it paid is written down`, kept && recorded[0]?.nativeGasUsed === BigInt(PAID.fee), recorded);

    // (The names in the message itself are all that this one looks at. In version 0 these stand in the table: no answer.)
    const view = { addresses: { config: PAYER, launchpadFeeVault: MARKET, dexFeeVault: CONFIG }, config: { shareholders: [{ address: TREASURY }] } };
    const moved = await readDistributionOutcome(connection, signature, view as unknown as Parameters<typeof readDistributionOutcome>[2], made());
    check(`${name}: what a round paid out is read off it`, form === 0 ? moved === null : moved?.paidWallets === 1 && moved.paid === BigInt(PAID.lamports + PAID.fee), moved);
  }

  // ── nobody else stops at version 0 ──
  const byThemselves: Record<string, string> = {
    "src/lib/solanaTransaction.ts": "the reader itself",
    "src/lib/ledger/solanaArrivals.ts": "reads every version, balances only",
    "src/lib/orders/server/evidenceSolana.ts": "looks for a version 0 transaction of our own",
    "src/lib/execution/advanceIntent.ts": "the same, and names another version as not ours",
    "src/lib/execution/landedScan.ts": "the same, and steps over another version",
    "src/lib/payments/claims.ts": "when a payment that the app built was made",
    "src/lib/solana/useSigma.ts": "why a transaction that the app built failed",
    "src/components/pools/phone/solanaPool.ts": "what a transaction that the app built moved",
  };
  const root = join(__dirname, "../..");
  const files = ["scripts/sigma-indexer.ts", ...(readdirSync(join(root, "src"), { recursive: true }) as string[]).map((f) => `src/${f}`)].filter((f) => /\.tsx?$/.test(f) && !/\.check\.ts$/.test(f));
  // (An EVM read is of a hash, in braces.)
  const asks = files.filter((f) => /\.get(?:Parsed)?Transactions?\(\s*[^{\s)]/.test(readFileSync(join(root, f), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, "")));
  const unread = asks.filter((f) => !(f in byThemselves));
  check("every other read of a Solana transaction goes through this reader", files.length > 1_000 && asks.length > 0 && unread.length === 0, unread);

  console.log(`\n${passed} ok, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
