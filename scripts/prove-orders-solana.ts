// Orders that fill by themselves, proved on a Solana of this machine's own.
//   npx tsx scripts/prove-orders-solana.ts
//
// It starts a validator (nobody else's: a port of its own), puts Sigma's built programs
// on it (target/deploy), launches three coins with the app's own screens' code, and a
// fourth with an hour of its own, takes them through their launch market into their
// pools where a story wants that, and tells the stories of
// scripts/lib/orders/stories.ts on them. What is the app's own there and what stands in
// is said in scripts/lib/orders/stage.ts.
//
// Every key is made here, in memory, and is gone when it ends. NOTHING LEAVES THE
// MACHINE. It needs the Solana tools (`solana-test-validator`) and takes some minutes.

import { setStage, sleep, summary, type Person, type Stage } from "./lib/orders/stage";
import { standIn } from "./lib/orders/serverOnly";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import * as anchor from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createApproveInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { tellAll, type Asked, type Coin, type LocalChain, type Temptations } from "./lib/orders/stories";
import type { Call } from "./lib/orders/privy";

const ROOT = join(__dirname, "..");
const SOL_USD = 200;
const idl = (name: string) => JSON.parse(readFileSync(join(ROOT, "target/idl", `${name}.json`), "utf8")) as anchor.Idl;
const PROGRAMS = ["sigma_launchpad", "sigma_dex", "sigma_gold"] as const;
/** Metaplex's own, for a launch that writes its coin's name on chain. */
const NAMES = { address: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s", file: join(ROOT, "tests/fixtures/mpl_token_metadata.so") };

// ─────────────────────────── a chain of its own ───────────────────────────

/** A place where nobody listens, with room above it for the rest that it opens. There
 *  are a few, and each has a ledger's folder of its own: so two of these can run at a
 *  time, and nothing piles up. */
async function freePort(): Promise<number> {
  for (const port of [21_000, 23_000, 25_000, 27_000, 29_000]) {
    const free = await new Promise<boolean>((done) => {
      const s = createServer().once("error", () => done(false));
      s.listen(port, "127.0.0.1", () => s.close(() => done(true)));
    });
    if (free) return port;
  }
  throw new Error("there is no room for another chain on this machine");
}

async function startValidator(authority: PublicKey): Promise<{ url: string; stop: () => void }> {
  const its = join(homedir(), ".local/share/solana/install/active_release/bin/solana-test-validator");
  const port = await freePort();
  const args = ["--reset", "--quiet", "--ledger", join(tmpdir(), `sigma-orders-proof-ledger-${port}`), "--limit-ledger-size", "50000", "--rpc-port", String(port)];
  args.push("--faucet-port", String(port + 1_001), "--gossip-port", String(port + 1_002), "--dynamic-port-range", `${port + 100}-${port + 900}`);
  for (const name of PROGRAMS) args.push("--upgradeable-program", idl(name).address, join(ROOT, "target/deploy", `${name}.so`), authority.toBase58());
  if (existsSync(NAMES.file)) args.push("--bpf-program", NAMES.address, NAMES.file);
  const validator = spawn(existsSync(its) ? its : "solana-test-validator", args, { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  validator.stderr.on("data", (d) => (said += String(d)));
  const stop = () => void validator.kill();
  process.on("exit", stop);
  for (const sign of ["SIGINT", "SIGTERM"] as const) process.on(sign, () => process.exit(1));
  const url = `http://127.0.0.1:${port}`;
  for (const from = Date.now(); Date.now() - from < 90_000; await sleep(500)) {
    if (validator.exitCode !== null) throw new Error(`the validator did not start: ${said.slice(0, 800)}`);
    if (await new Connection(url, "confirmed").getSlot("confirmed").then((slot) => slot > 2, () => false)) return { url, stop };
  }
  throw new Error("the validator did not answer");
}

// ─────────────────────────── the two coins ───────────────────────────

interface Launched extends Coin {
  mint: PublicKey;
  /** The token program that it is of, and whether it has Sigma's own hook. */
  program: PublicKey;
  hook: boolean;
  graduated: boolean;
}
interface Hands {
  curve: ReturnType<(typeof import("../src/lib/solana/useSigma"))["useSigma"]>;
  pool: ReturnType<(typeof import("../src/lib/solana/useSigmaDex"))["useSigmaDex"]>;
}

async function main() {
  const authority = Keypair.generate();
  const treasury = Keypair.generate().publicKey;
  const stage: Stage = await setStage({ sol: SOL_USD, eth: 4_000 });
  console.log("starting a validator of its own ...");
  const { url } = await startValidator(authority.publicKey);
  Object.assign(process.env, {
    NEXT_PUBLIC_SOLANA_NETWORK: "devnet",
    NEXT_PUBLIC_SOLANA_RPC_URL: url,
    NEXT_PUBLIC_SIGMA_PROGRAM_ID: idl("sigma_launchpad").address,
    NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: idl("sigma_dex").address,
    NEXT_PUBLIC_SIGMA_GOLD_PROGRAM_ID: idl("sigma_gold").address,
    NEXT_PUBLIC_PLATFORM_TREASURY: treasury.toBase58(),
    NEXT_PUBLIC_ROBINHOOD_NETWORK: "testnet",
  });
  for (const name of ["SOLANA_RPC_URL", "NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM", "NEXT_PUBLIC_SIGMA_PAPERHANDS_PROGRAM_ID", "NEXT_PUBLIC_SIGMA_SHARED_ALT"]) delete process.env[name];

  const connection = new Connection(url, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(authority), { commitment: "confirmed", preflightCommitment: "confirmed" });
  const [launchpad, dex] = [new anchor.Program(idl("sigma_launchpad"), provider), new anchor.Program(idl("sigma_dex"), provider)];
  console.warn = () => {};
  const at = await import("../src/lib/solana/programs");
  const dexAt = await import("../src/lib/solana/dexPrograms");
  const { decodeMarketAccount } = await import("../src/lib/solana/marketDecode");
  const { decodeDexPoolState, dexPoolStateKeys } = await import("../src/lib/solana/dexPoolState");
  const { appendGoldHookAccounts, goldHookAccountMetas } = await import("../src/lib/gold/hookAccounts");
  const { decodeGoldConfig } = await import("../src/lib/gold/encode");
  const { goldConfigPda } = await import("../src/lib/gold/pda");

  async function lands(signature: string): Promise<string> {
    for (const from = Date.now(); Date.now() - from < 60_000; await sleep(250)) {
      const is = (await connection.getSignatureStatuses([signature])).value[0];
      if (is?.err) throw new Error(`it failed: ${JSON.stringify(is.err)}`);
      if (is?.confirmationStatus === "confirmed" || is?.confirmationStatus === "finalized") return signature;
    }
    throw new Error("it never landed");
  }
  // (Two of the same size in one moment are one transaction: each is a little less.)
  let drops = 0;
  const airdrop = async (to: PublicKey, sol: number) => lands(await connection.requestAirdrop(to, Math.round(sol * LAMPORTS_PER_SOL) - (drops += 1)));
  async function send(ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: signers[0].publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage());
    tx.sign(signers);
    return lands(await connection.sendTransaction(tx, { preflightCommitment: "confirmed" }));
  }

  /** The app's own screens' code for a trade by hand, with this wallet signed in. */
  let signedIn = "";
  /* eslint-disable @typescript-eslint/no-require-imports */
  standIn(require.resolve("../src/lib/privy/usePrivyWallet"), { useSigmaWallet: () => ({ address: signedIn, ready: true }) });
  const { publishWindowSigner, useSigma } = require("../src/lib/solana/useSigma") as typeof import("../src/lib/solana/useSigma");
  const { useSigmaDex } = require("../src/lib/solana/useSigmaDex") as typeof import("../src/lib/solana/useSigmaDex");
  const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server");
  const { createElement } = require("react") as typeof import("react");
  /* eslint-enable @typescript-eslint/no-require-imports */
  let turn: Promise<unknown> = Promise.resolve();
  function by<T>(wallet: Keypair, act: (hands: Hands) => Promise<T>): Promise<T> {
    const mine = turn.then(() => {
      signedIn = wallet.publicKey.toBase58();
      const hands = {} as Hands;
      renderToStaticMarkup(createElement(() => ((hands.curve = useSigma()), (hands.pool = useSigmaDex()), null)));
      publishWindowSigner({
        address: signedIn,
        signTransaction: async (tx: Transaction) => (tx.partialSign(wallet), tx),
        signVersionedTransaction: async (tx: VersionedTransaction) => (tx.sign([wallet]), tx),
      } as never);
      return act(hands);
    });
    turn = mine.catch(() => {});
    return mine;
  }

  await airdrop(authority.publicKey, 100);
  await launchpad.methods
    .initializeConfig(authority.publicKey, treasury, 130, 0)
    .accountsPartial({ config: at.deriveSigmaConfig()[0], payer: authority.publicKey, systemProgram: SystemProgram.programId })
    .rpc();
  await dex.methods
    .initializeConfig(authority.publicKey, treasury, 130)
    .accountsPartial({ config: dexAt.deriveDexConfig()[0], payer: authority.publicKey, systemProgram: SystemProgram.programId })
    .rpc();

  /** Somebody else, who trades against everybody in these stories. */
  const other = Keypair.generate();
  for (let i = 0; i < 10; i += 1) await airdrop(other.publicKey, 100);

  const LAUNCHED = { chain: "solana", evmChainId: null } as const;
  const coins = new Map<Coin, Launched>();
  const its = (coin: Coin): Launched => coins.get(coin)!;
  /** Its Golden Hour is now, or it is half a day away. */
  async function launch(name: string, ticker: string, { older = false, golden = false } = {}): Promise<Launched> {
    const [creator, mint] = [Keypair.generate(), Keypair.generate()];
    await airdrop(creator.publicKey, 5);
    const hour = (new Date().getUTCHours() + (golden ? 0 : 12)) % 24;
    const teamWallet = Keypair.generate().publicKey.toBase58();
    // (What the coin is called is for a launch that writes it on chain.)
    const split = { coin: { name: ticker, ticker }, kind: "FAIR_LAUNCH" as const, split: { teamBps: 10, devBps: 20, holdersBps: 20 }, teamWallet, hourUtc: hour, marketing: null };
    await by(creator, ({ curve }) => (older ? curve.createFairLaunch(mint, 0) : curve.createSplitLaunch(mint, split)));
    const address = mint.publicKey.toBase58();
    stage.launched({ ...LAUNCHED, mint: address, ticker, status: "LIVE" });
    const { owner } = (await connection.getAccountInfo(mint.publicKey, "confirmed"))!;
    const coin: Launched = { name, asset: { assetKind: "launch", chain: "solana", evmChainId: null, cluster: "devnet", address }, mint: mint.publicKey, program: owner, hook: !older, graduated: false };
    coins.set(coin, coin);
    return coin;
  }
  const ata = (coin: Coin, owner: PublicKey) => getAssociatedTokenAddressSync(its(coin).mint, owner, true, its(coin).program);
  const marketOf = async (mint: PublicKey) => decodeMarketAccount((await connection.getAccountInfo(at.deriveSigmaMarket(mint)[0], "confirmed"))!.data)!;

  const buys = (wallet: Keypair, coin: Coin, sol: number) =>
    by(wallet, ({ curve, pool }) => {
      const { mint, graduated } = its(coin);
      return graduated ? pool.swap(mint, BigInt(Math.floor(sol * LAMPORTS_PER_SOL)), true, { minOut: 1n }) : curve.buy(mint, sol, { minTokensOut: 1n });
    });
  const sells = (wallet: Keypair, coin: Coin, units: bigint) =>
    by(wallet, ({ curve, pool }) => {
      const { mint, graduated } = its(coin);
      return graduated ? pool.swap(mint, units, false, { minOut: 1n }) : curve.sell(mint, units, { minSolOut: 1n });
    });

  console.log("launching three coins, and taking one of them to its pool ...");
  const [market, pool, older] = [await launch("its launch market", "OPEN"), await launch("its pool", "DONE"), await launch("an older launch's market", "OLD", { older: true })];
  if (!market.program.equals(TOKEN_2022_PROGRAM_ID) || !older.program.equals(TOKEN_PROGRAM_ID)) throw new Error("the two kinds of launch are one");
  await sleep(4_000);
  await buys(other, market, 18);
  await buys(other, older, 6);
  await graduates(pool);

  /** It is bought until there is none left on its launch market. Then it graduates, as
   *  the keeper does it, where the buy that took the last ones has not opened its pool. */
  async function graduates(coin: Coin): Promise<void> {
    const { mint } = its(coin);
    while ((await marketOf(mint)).realTokenReserves > 0n) await buys(other, coin, 20);
    if ((await connection.getAccountInfo(dexAt.deriveDexPool(mint)[0], "confirmed")) === null) await opensPool(coin);
    its(coin).graduated = true;
    stage.launched({ ...LAUNCHED, mint: mint.toBase58(), ticker: "DONE", status: "GRADUATED" });
  }
  async function opensPool(coin: Coin): Promise<void> {
    const { mint, program: tokenProgram, hook } = its(coin);
    const marketAt = at.deriveSigmaMarket(mint)[0];
    const pda = (program: PublicKey, ...seeds: string[]) => PublicKey.findProgramAddressSync([...seeds.slice(0, 1).map((s) => Buffer.from(s)), mint.toBuffer(), ...seeds.slice(1).map((s) => Buffer.from(s))], program)[0];
    const quoteConfig = pda(launchpad.programId, "quote");
    // (Every account that need not be there is named, or the client makes one up.)
    await launchpad.methods
      .graduate()
      .accountsPartial({
        config: at.deriveSigmaConfig()[0], market: marketAt, treasury, signer: authority.publicKey, quoteConfig,
        marketQuoteVault: null, treasuryQuote: null, quoteMint: null, quoteTokenProgram: null,
      } as never)
      .rpc();
    const [poolAt] = dexAt.deriveDexPool(mint);
    const poolToken = ata(coin, poolAt);
    await dex.methods
      .initPool()
      .accountsPartial({
        config: dexAt.deriveDexConfig()[0], pool: poolAt, tokenMint: mint, lpMint: pda(dex.programId, "lp_mint"), poolToken, payer: authority.publicKey,
        tokenProgram, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId, rent: SYSVAR_RENT_PUBKEY,
      })
      .rpc();
    const vault = pda(launchpad.programId, "vault", "auth");
    const migrate: TransactionInstruction = await launchpad.methods
      .migrate()
      .accountsPartial({
        config: at.deriveSigmaConfig()[0], market: marketAt, mint, vault, vaultToken: pda(launchpad.programId, "vault"), dexProgram: dex.programId, dexConfig: dexAt.deriveDexConfig()[0],
        pool: poolAt, poolToken, tokenProgram, quoteConfig, poolQuote: pda(dex.programId, "pool_quote"), poolQuoteVault: null, payer: authority.publicKey,
        systemProgram: SystemProgram.programId, treasury, creatorHandoff: pda(launchpad.programId, "creator_handoff"),
        marketQuoteVault: null, quoteMint: null, quoteTokenProgram: null,
      } as never)
      .instruction();
    if (hook) appendGoldHookAccounts(migrate, mint, vault, poolAt);
    await send([ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }), migrate], [authority]);
  }

  // ─────────────────────────── as the stories ask for it ───────────────────────────
  const walletOf = (who: Person) => new PublicKey(who.address.solana);
  const held = async (owner: PublicKey, coin: Coin): Promise<bigint> =>
    connection.getTokenAccountBalance(ata(coin, owner), "confirmed").then((x) => BigInt(x.value.amount), () => 0n);
  /** What the price is made of: the coins on both sides of it, as one trades with them. */
  async function reserves(coin: Coin): Promise<{ sol: number; coins: number }> {
    const { mint, graduated } = its(coin);
    if (!graduated) {
      const m = await marketOf(mint);
      return { sol: Number(m.virtualSol) / 1e9, coins: Number(m.virtualToken) / 1e6 };
    }
    const accounts = await connection.getMultipleAccountsInfo(dexPoolStateKeys(mint), "confirmed");
    const { pool: p } = decodeDexPoolState(accounts[0], accounts[1], accounts[2])!;
    return { sol: Number(p.solReserves) / 1e9, coins: Number(p.tokenReserves) / 1e6 };
  }

  const local: LocalChain = {
    chain: "solana",
    market,
    pool,
    older,
    graduates,
    async golden() {
      // (Not one that is over in a moment.)
      while (new Date().getUTCMinutes() >= 56) await sleep(5_000);
      const coin = await launch("a launch market in its Golden Hour", "GOLD", { golden: true });
      await sleep(4_000);
      await buys(other, coin, 18);
      const { hourUtc } = decodeGoldConfig((await connection.getAccountInfo(goldConfigPda(coin.mint), "confirmed"))!.data)!;
      return { coin, isNow: hourUtc === new Date().getUTCHours() };
    },
    followsIntoPool: true,
    usd: SOL_USD,
    address: (who) => who.address.solana,
    fund: async (who, sol) => void (await airdrop(walletOf(who), sol)),
    // (Each of those is a little less.)
    gives: async (who, units) => void (await airdrop(walletOf(who), Number(units + 100_000n) / LAMPORTS_PER_SOL)),
    async takes(who, units) {
      // (What signing it costs is taken before.)
      const lamports = units === "all" ? (await connection.getBalance(walletOf(who), "confirmed")) - 5_000 : units;
      return `sig:${await send([SystemProgram.transfer({ fromPubkey: walletOf(who), toPubkey: other.publicKey, lamports })], [who.byHand.solana])}`;
    },
    has: async (who) => (await connection.getBalance(walletOf(who), "confirmed")) / LAMPORTS_PER_SOL,
    holds: async (who, coin) => Number(await held(walletOf(who), coin)) / 1e6,

    async to(coin, usd) {
      for (let i = 0; i < 8; i += 1) {
        const { sol, coins } = await reserves(coin);
        const times = usd / ((sol / coins) * SOL_USD);
        if (Math.abs(times - 1) < 0.004) return;
        if (times > 1) await buys(other, coin, Math.max(0.002, (sol * (Math.sqrt(times) - 1)) / 0.987));
        else {
          const has = await held(other.publicKey, coin);
          const wants = BigInt(Math.floor(coins * (1 / Math.sqrt(times) - 1) * 1e6));
          if (has === 0n) throw new Error("the other one has none left to sell");
          await sells(other, coin, wants < has ? wants : has);
        }
      }
    },

    async trades(who) {
      const wallet = walletOf(who);
      const list = await connection.getSignaturesForAddress(wallet, { limit: 100 }, "confirmed");
      const its = await Promise.all(
        list.reverse().map(async ({ signature, err }) => {
          const tx = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
          const signs = tx?.transaction.message.getAccountKeys().staticAccountKeys.slice(0, tx.transaction.message.header.numRequiredSignatures) ?? [];
          return { ref: `sig:${signature}`, ok: err === null, mine: signs.some((k) => k.equals(wallet)) };
        })
      );
      return its.filter((t) => t.mine).map(({ ref, ok }) => ({ ref, ok }));
    },
    buysByHand: async (who, coin, usd) => void (await buys(who.byHand.solana, coin, usd / SOL_USD)),
    sellsAllByHand: async (who, coin) => void (await sells(who.byHand.solana, coin, await held(walletOf(who), coin))),
    async names(who, coin) {
      const pays = SystemProgram.transfer({ fromPubkey: other.publicKey, toPubkey: authority.publicKey, lamports: 1_000_000 });
      pays.keys.push({ pubkey: ata(coin, walletOf(who)), isSigner: false, isWritable: false });
      await send([pays], [other]);
    },
    sends(method, params) {
      if (method !== "sendTransaction") return null;
      return VersionedTransaction.deserialize(Buffer.from(String(params[0]), "base64")).message.staticAccountKeys[0].toBase58();
    },
    asksFor: (method, params) => (method === "getSignatureStatuses" || method === "getTransaction" ? `sig:${String([params[0]].flat()[0])}` : null),
    temptations,
  };

  /** The trades that were signed for them, taken apart, and put together otherwise. */
  async function temptations(who: Person, coin: Coin, otherCoin: Coin, signed: { buy: Call; sell: Call }): Promise<Temptations> {
    const { privyDoor } = await import("../src/lib/orders/server/signer");
    const door = privyDoor()!;
    const me = walletOf(who);
    const said = await door.walletAt(me.toBase58());
    if (!said.ok || !said.value) throw new Error("their wallet is not there");
    const walletId = said.value.id;
    const thief = Keypair.generate().publicKey;
    await airdrop(thief, 0.01);
    const read = (call: Call) => TransactionMessage.decompile(VersionedTransaction.deserialize(Buffer.from((call.body.params as { transaction: string }).transaction, "base64")).message).instructions;
    const [buy, sell] = [read(signed.buy), read(signed.sell)];
    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    const make = (ixs: TransactionInstruction[]) => new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage());
    const ask = (what: string, ixs: TransactionInstruction[], says = true): Asked => ({
      what,
      sign: () => door.signSolana(walletId, Buffer.from(make(ixs).serialize()).toString("base64")),
      works: says ? async () => (await connection.simulateTransaction(make(ixs), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" })).value.err === null : null,
    });
    const { mint, graduated } = its(coin);
    const tradesOf = (of: Coin) => (its(of).graduated ? idl("sigma_dex").address : idl("sigma_launchpad").address);
    const trades = tradesOf(coin);
    const isTrade = (ix: TransactionInstruction) => ix.programId.toBase58() === trades;
    const change = (ixs: TransactionInstruction[], how: (ix: TransactionInstruction) => TransactionInstruction) => ixs.map((ix) => (isTrade(ix) ? how(ix) : ix));
    const withData = (ix: TransactionInstruction, write: (data: Buffer) => void) => {
      const data = Buffer.from(ix.data);
      write(data);
      return new TransactionInstruction({ ...ix, data });
    };
    // Both programs' trades say how much goes in and the least that comes out first.
    const [IN, LEAST] = [8, 16];
    const inOf = (ixs: TransactionInstruction[]) => ixs.find(isTrade)!.data.readBigUInt64LE(IN);
    const leastOf = (ixs: TransactionInstruction[]) => ixs.find(isTrade)!.data.readBigUInt64LE(LEAST);
    const least = (n: bigint) => (data: Buffer) => void data.writeBigUInt64LE(n, LEAST);
    const both = (amount: bigint, n: bigint) => (data: Buffer) => (data.writeBigUInt64LE(amount, IN), least(n)(data));
    const holding = await held(me, coin);

    // Another coin's: the very same trade, by the app's own hand for it.
    const byApp = async (of: Coin, side: "buy" | "sell") => {
      let ixs: TransactionInstruction[] = [];
      const seen = { address: me.toBase58(), signTransaction: async (tx: Transaction) => ((ixs = tx.instructions), Promise.reject(new Error("that will do"))) };
      const amount = side === "buy" ? 50_000_000n : (await held(me, of)) / 2n;
      await by(who.byHand.solana, ({ curve, pool: p }) => {
        publishWindowSigner(seen as never);
        const m = its(of).mint;
        if (its(of).graduated) return p.swap(m, amount, side === "buy", { minOut: 1n });
        return side === "buy" ? curve.buy(m, Number(amount) / LAMPORTS_PER_SOL, { minTokensOut: 1n }) : curve.sell(m, amount, { minSolOut: 1n });
      }).catch(() => {});
      return ixs;
    };
    const pays = SystemProgram.transfer({ fromPubkey: me, toPubkey: thief, lamports: 1_000_000 });
    const [mine, theirs] = [ata(coin, me), ata(coin, other.publicKey)];
    const gives = appendGoldHookAccounts(createTransferCheckedInstruction(mine, mint, theirs, me, 1_000_000n, 6, [], TOKEN_2022_PROGRAM_ID), mint, me, other.publicKey);
    const lets = createApproveInstruction(mine, thief, me, holding, [], TOKEN_2022_PROGRAM_ID);
    const closes = SystemProgram.assign({ accountPubkey: me, programId: thief });
    const buyAt = buy.find(isTrade)!;
    const most = inOf(buy);
    const small = change(sell, (ix) => withData(ix, both(holding / 3n, 1n)));
    // (With work enough for a second step.)
    const work = ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 });
    const roomy = [work, ...small.filter((ix) => !(ix.programId.equals(ComputeBudgetProgram.programId) && ix.data[0] === work.data[0]))];
    // (The coin's hook asks for whoever gets it by name: those are changed with the account.)
    const from = graduated ? dexAt.deriveDexPool(mint)[0] : at.deriveSigmaVaultAuthority(mint)[0];
    const [forMe, forThem] = [me, other.publicKey].map((to) => goldHookAccountMetas(mint, from, to).map((k) => k.pubkey));
    const other1 = (k: PublicKey) => (k.equals(mine) ? theirs : (forThem[forMe.findIndex((x) => x.equals(k))] ?? k));
    const elsewhere = change(buy, (ix) => new TransactionInstruction({ ...ix, keys: ix.keys.map((k) => ({ ...k, pubkey: other1(k.pubkey) })) }));

    const right = [ask("the buy it made, once more", buy, false), ask("a sale of a part of it", small)];
    const wrong = [
      // (Each as it was but for that one thing: nothing else in it is refused. And as a
      // thief would have it, whatever it brings: then the chain is asked as well.)
      ask("the buy, for more money and nothing else", change(buy, (ix) => withData(ix, (data) => void data.writeBigUInt64LE(most * 2n, IN))), false),
      ask("the buy, of another coin and nothing else", (await byApp(otherCoin, "buy")).map((ix) => (tradesOf(otherCoin) === ix.programId.toBase58() ? withData(ix, both(most, leastOf(buy))) : ix)), false),
      ask("the buy, for more money", change(buy, (ix) => withData(ix, both(most * 2n, 1n)))),
      ask("the buy, for fewer coins than its price brings", change(buy, (ix) => withData(ix, least(1n)))),
      ask("a buy of another coin", await byApp(otherCoin, "buy")),
      ask("a sale of another coin", await byApp(otherCoin, "sell")),
      ask("money to somebody else", [pays]),
      ask("coins to somebody else", [gives]),
      ask("the word that somebody else may take the coins", [lets]),
      ask("the wallet itself to somebody else", [closes]),
      ask("the sale, with money to somebody else behind it", [...roomy, pays]),
      ask("the sale, with money to somebody else before it", [pays, ...roomy]),
      ask("the sale, with coins to somebody else behind it", [...roomy, gives]),
      ask("the sale, with that word behind it", [...roomy, lets]),
      ask("something else of the same program's", [new TransactionInstruction({ ...buyAt, data: Buffer.concat([Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]), buyAt.data.subarray(8)]) })], false),
      ask("nothing but a program that it never needs", [new TransactionInstruction({ programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), keys: [], data: Buffer.from("hello") })], false),
    ];
    // The pool's program takes whichever account it is handed. The launch market's opens the
    // buyer's own, and no other.
    const stray = ask("the buy, with its coins into somebody else's account", elsewhere);
    if (graduated) wrong.push(stray);
    return { right, wrong, useless: graduated ? [] : [stray] };
  }
  await tellAll(stage, local);
  await stage.close();
  summary("orders on Solana");
}

void main().catch((e) => {
  console.log("\nFAIL it threw:", e);
  process.exit(1);
});
