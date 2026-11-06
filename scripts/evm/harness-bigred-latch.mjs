#!/usr/bin/env node
// EXECUTE the Big Red minimum-fill guard in a local EVM.
//
// ── THE DEFECT THIS EXISTS TO PROVE FIXED ──
// `fire(auto_=true, ...)` armed the one-shot latch and only afterwards worked
// out what it had to spend. `canAutoFire()` asked only that the vault hold a
// NON-ZERO balance, so a firing funded with 1 wei satisfied it: the buyback
// split rounded the buy leg to zero, the liquidity leg found no tokens to pair,
// and the call deployed nothing — while permanently consuming the single
// auto-firing the creator paid for. Anyone could burn the feature for gas.
//
// A grep gate cannot tell you that is fixed. It can only tell you a guard was
// TYPED. So this drives the real bytecode: it fires on dust first, requires the
// revert, requires the latch to be UNSPENT, and then requires a properly funded
// auto-firing to still work. The old contract passes the first half of that and
// fails the second — which is exactly the point.
//
// Usage: node scripts/evm/harness-bigred-latch.mjs

import fs from "node:fs";
import { stripComments } from "../lib/strip-comments.mjs";
import path from "node:path";

import { VM } from "@ethereumjs/vm";
import { Chain, Common, Hardfork } from "@ethereumjs/common";
import { Account, Address, bytesToHex, hexToBytes } from "@ethereumjs/util";
import { keccak256 } from "ethereum-cryptography/keccak.js";
import { utf8ToBytes } from "ethereum-cryptography/utils.js";

// Compiles from source and refuses on drift AT IMPORT TIME — nothing below can
// run against bytecode this run did not build. See scripts/evm/attest.mjs.
import { ROOT, SOLC_VERSION, artifact } from "./attest.mjs";
import { readBigRed } from "../lib/bigred-source.mjs";

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const pad32 = (h) => h.replace(/^0x/, "").padStart(64, "0");
const encUint = (v) => pad32(BigInt(v).toString(16));
const encAddr = (a) => pad32(a.replace(/^0x/, "").toLowerCase());
/// Stage 4: SigmaPool and SigmaBigRed take a trailing quote; address(0) = native ETH.
const NATIVE_QUOTE = "0x" + "00".repeat(20);
const sel = (sig) => bytesToHex(keccak256(utf8ToBytes(sig))).slice(0, 10);

// Every trade below passes a zero referrer word, and the word is RETIRED AND
// IGNORED on both venues: since the fee-split pivot the partner is the team
// wallet in the market's split, written in the create, and nothing a trader
// passes reaches _routeFee. The market below is created with the ALL-DEV split
// (0 / 70 / 0), so the whole 70 bps creator leg goes to its dev recipient —
// here Big Red's vault, via creatorLegRecipient — and the treasury collects its
// own whole 40 under that split as under any other.
//
// ⚠️ THIS PREAMBLE HAS DESCRIBED TWO RETIRED MODELS IN TURN — a slice "carved
// out of the house cut" that address(0) folded back to Sigma, then a 10 bps
// REFERRAL_FEE_BPS folded into the creator's 60 when nobody was named. Neither
// exists now; the leg is one gross 70 divided by a per-launch record.
//
// Nothing below actually depends on the split: this file is about Big Red's
// latch, and the claimable assertions here are either snapshot-relative or run
// before the first swap. The note is here so the zero word reads as deliberate
// rather than as a referrer somebody forgot to pass. Big Red's own _swap passes
// address(0) for the same reason.
const NO_REFERRER = encAddr("0x0000000000000000000000000000000000000000");
// Review 2026-11-01 (EVM-5): every trade and liquidity call takes a deadline.
const NO_DEADLINE = encUint((1n << 256n) - 1n);

const SEL = {
  // ⚠️ TEN PARAMETERS SINCE THE FEE-SPLIT PIVOT, AND ONE CREATE. A selector
  // hashes the WHOLE signature, so a stale spelling does not call the create
  // with an argument missing — it names a function that does not exist, hits
  // the fallback, and reverts with no data (E3's delaySeconds break taught this
  // file that). `createLaunch` is retired, undeployed.
  createLaunchSplit: sel(
    "createLaunchSplit(string,string,uint32,uint8,address,uint16,uint16,uint16,uint16,uint256)"
  ),
  markets: sel("markets(address)"),
  // The per-token venue: the factory registers each launch's SigmaMarket, and
  // every trade, graduation, migration and markets() read goes to THAT market.
  marketOf: sel("marketOf(address)"),
  vaultCurve: sel("curve()"),
  buy: sel("buy(address,uint256,address,uint256)"),
  graduate: sel("graduate(address)"),
  migrate: sel("migrate(address)"),
  graduationQuote: sel("graduationQuote()"),
  setPool: sel("setPool(address)"),
  fire: sel("fire(bool,uint256)"),
  autoFired: sel("autoFired()"),
  canAutoFire: sel("canAutoFire()"),
  marketCapQuote: sel("marketCapQuote()"),
  totalFired: sel("totalFired()"),
  reserveQuote: sel("reserveQuote()"),
  minAutoBps: sel("MIN_AUTO_FIRE_BPS_OF_DEPTH()"),
  maxFireBps: sel("MAX_FIRE_BPS_OF_DEPTH()"),
  balanceOf: sel("balanceOf(address)"),
  totalTokensBought: sel("totalTokensBought()"),
  seeded: sel("seeded()"),
  skim: sel("skim()"),
  claimable: sel("claimable(address)"),
  claimableToken: sel("claimableToken(address)"),
  totalClaimable: sel("totalClaimable()"),
  totalClaimableToken: sel("totalClaimableToken()"),
  reserveToken: sel("reserveToken()"),
  transfer: sel("transfer(address,uint256)"),
  removeLiqToCreator: sel("removeLiquidityToCreator(uint256,uint256,uint256,uint256)"),
  shares: sel("shares(address)"),
  approve: sel("approve(address,uint256)"),
  swapTokenForQuote: sel("swapTokenForQuote(uint256,uint256,address,uint256)"),
  swapQuoteForToken: sel("swapQuoteForToken(uint256,address,uint256)"),
  removeLiquidity: sel("removeLiquidity(uint256,uint256,uint256,uint256)"),
  minAutoBpsC: sel("MIN_AUTO_FIRE_BPS_OF_DEPTH()"),
  addLiquidity: sel("addLiquidity(uint256,uint256,uint256)"),
  claim: sel("claim()"),
  claimTokens: sel("claimTokens()"),
  reserveQuoteForSizeBound: sel("reserveQuoteForSizeBound()"),
  reserveQuotePrev: sel("reserveQuotePrevBlock()"),
};

// Custom errors revert with the 4-byte selector of their signature. Comparing
// against a computed selector — never a hand-copied one — is what makes "it
// reverted for the RIGHT reason" a real assertion instead of "it reverted".
const ERR = {
  [sel("FireTooSmall()")]: "FireTooSmall",
  [sel("AutoAlreadyFired()")]: "AutoAlreadyFired",
  [sel("TargetNotReached()")]: "TargetNotReached",
  [sel("NothingToFire()")]: "NothingToFire",
  [sel("NoPool()")]: "NoPool",
  [sel("NotCreator()")]: "NotCreator",
  [sel("WrongPool()")]: "WrongPool",
  [sel("WrongPoolToken()")]: "WrongPoolToken",
  [sel("WrongPoolLaunchpad()")]: "WrongPoolLaunchpad",
  [sel("PoolNotSeeded()")]: "PoolNotSeeded",
  [sel("SlippageExceeded()")]: "SlippageExceeded",
  [sel("NothingToClaim()")]: "NothingToClaim",
};

/** The ALL-DEV split launch (0 / 70 / 0, no hour, no team wallet) with a Big
 *  Red vault: createLaunchSplit(string,string,uint32,uint8,address,uint16,
 *  uint16,uint16,uint16,uint256). Two dynamic head slots then EIGHT static
 *  ones, so the dynamic offsets start at 10*32 — an offset computed from the
 *  old 5*32 points into the head and decodes garbage. */
function encodeCreateLaunch(name, symbol, buybackBps, autoTriggerMcap, delaySeconds = 0) {
  const nb = Buffer.from(name, "utf8");
  const sb = Buffer.from(symbol, "utf8");
  const HEAD = 10 * 32;
  const enc = (b) =>
    encUint(b.length) + Buffer.concat([b, Buffer.alloc((32 - (b.length % 32)) % 32)]).toString("hex");
  return (
    SEL.createLaunchSplit +
    encUint(HEAD) +
    encUint(HEAD + 32 + Math.ceil(nb.length / 32) * 32) +
    encUint(delaySeconds) +
    encUint(255) + // NO_GOLD_HOUR: no holders share, no hour
    encAddr("0x0000000000000000000000000000000000000000") + // no team wallet
    encUint(0) + // teamBps
    encUint(70) + // devBps — the whole leg, to the vault
    encUint(0) + // holdersBps
    encUint(buybackBps) +
    encUint(autoTriggerMcap) +
    enc(nb) +
    enc(sb)
  );
}

async function main() {
  const common = new Common({ chain: Chain.Mainnet, hardfork: Hardfork.Shanghai });
  const vm = await VM.create({ common });

  const CREATOR = Address.fromString("0x1000000000000000000000000000000000000001");
  const TREASURY = Address.fromString("0x2000000000000000000000000000000000000002");
  const BUYER = Address.fromString("0x3000000000000000000000000000000000000003");
  // Deliberately NOT the creator. The auto path is permissionless, so the
  // attacker in the original defect is any address at all.
  const STRANGER = Address.fromString("0x4000000000000000000000000000000000000004");

  for (const a of [CREATOR, BUYER, STRANGER]) {
    await vm.stateManager.putAccount(a, new Account(0n, 10n ** 24n));
  }
  await vm.stateManager.putAccount(TREASURY, new Account(0n, 0n));

  const blockAt = (timestamp) => ({
    header: {
      // ⚠️ A REAL BLOCK NUMBER, DERIVED FROM THE TIMESTAMP.
      // This was the literal 1n, so every call in the run was 'the same
      // block' — which would have made SigmaPool's pre-block depth
      // snapshot untestable, and any same-block reasoning meaningless.
      number: BigInt(timestamp) + 1n,
      cliqueSigner: () => Address.zero(),
      coinbase: Address.zero(),
      timestamp: BigInt(timestamp),
      difficulty: 0n,
      prevRandao: new Uint8Array(32),
      gasLimit: 30_000_000n,
      baseFeePerGas: 0n,
      getBlobGasPrice: () => 0n,
    },
  });

  // A clock the run advances, so operations sit in DIFFERENT blocks the way
  // they do on chain. Everything used to run at t=100 — one block — which made
  // SigmaPool's pre-block depth snapshot read as zero and, more importantly,
  // meant no same-block reasoning could be tested at all.
  let NOW = 100;
  const call = (from, to, dataHex, value = 0n, timestamp = NOW) =>
    vm.evm.runCall({
      caller: from,
      to,
      data: hexToBytes(dataHex),
      gasLimit: 30_000_000n,
      value,
      block: blockAt(timestamp),
    });

  const deploy = async (art, ctorArgs = "") => {
    const r = await vm.evm.runCall({
      caller: CREATOR,
      to: undefined,
      data: hexToBytes(art.bytecode + ctorArgs),
      gasLimit: 30_000_000n,
      value: 0n,
      block: blockAt(100),
    });
    if (r.execResult.exceptionError) {
      console.error(`deploy of ${art.contractName} failed:`, r.execResult.exceptionError);
      process.exit(1);
    }
    return r.createdAddress;
  };

  /** Revert reason as a NAME, so a check can require the right one. */
  const revertName = (r) => {
    if (!r.execResult.exceptionError) return null;
    const rv = bytesToHex(r.execResult.returnValue ?? new Uint8Array());
    return ERR[rv.slice(0, 10)] ?? `unknown(${rv.slice(0, 10) || "no data"})`;
  };

  const readUint = async (to, data) => {
    const r = await call(CREATOR, to, data);
    const hex = bytesToHex(r.execResult.returnValue ?? new Uint8Array());
    // Empty returndata means the selector does not exist on that contract.
    // Returning 0n rather than throwing keeps a MISSING guard reportable as a
    // failed check instead of a stack trace — the point of this harness is to
    // say WHAT is wrong, and a crash says only "something".
    return hex && hex !== "0x" ? BigInt(hex) : 0n;
  };
  const readBool = async (to, data) => (await readUint(to, data)) !== 0n;

  /** Set an ACCOUNT'S balance without clobbering its code or storage. */
  const setBalance = async (addr, wei) => {
    const acct = await vm.stateManager.getAccount(addr);
    acct.balance = wei;
    await vm.stateManager.putAccount(addr, acct);
  };

  console.log("\n── Standing up a launch with a Big Red vault ──");
  const factory = await deploy(artifact("SigmaBigRedFactory"));
  const poolFactory = await deploy(artifact("SigmaPoolFactory"));
  // Same scale the deploy script derives: 4.2 ETH graduation (Pons), not 85.
  const GRADUATION_TARGET_WEI = 4_200_000_000_000_000_000n;
  const initVirtualQuote = (GRADUATION_TARGET_WEI * 30n) / 85n;
  // Sized to the 4.2 ETH curve. 10 ETH a buy was for the old 85 ETH scale;
  // against this one a single buy overshoots graduation and the run stops
  // exercising the path it is meant to measure.
  const GRAD_BUY = 10n ** 18n / 2n; // 0.5 ETH
  // ⚠️ THE PER-TOKEN VENUE. SigmaLaunchFactory takes SigmaBondingCurve's eight
  // constructor arguments in the same order and owns the creates and the admin;
  // each launch gets its OWN SigmaMarket (resolved with marketOf(token) below),
  // which is what buys, graduates, migrates, seeds the pool and — the part this
  // file cares about — is the `curve` Big Red's vault and the `launchpad` the
  // pool are bound to. `market` below is where every `curve` used to be.
  const launchFactory = await deploy(
    artifact("SigmaLaunchFactory"),
    encAddr(CREATOR.toString()) +
      encAddr(TREASURY.toString()) +
      encUint(initVirtualQuote) +
      encUint(10n ** 15n) +
      encUint(0) +
      encUint(0) +
      encAddr(factory.toString()) +
      encAddr(poolFactory.toString())
  );
  check(!!launchFactory, `launch factory at ${launchFactory}`);

  // buyback 50/50, auto trigger 1 wei of market cap — met the moment a pool has
  // any reserves, so the TRIGGER is never what this harness is measuring.
  // AT t=0, deliberately. `createdAt` is stamped from the block timestamp and
  // the snipe tax decays over the first 3 seconds; creating and buying in the
  // same second leaves the tax at 99%, so 400 ETH of buys puts 4 ETH on the
  // curve and graduation never arrives. The buys below run at t=100.
  const created = await call(CREATOR, launchFactory, encodeCreateLaunch("BigRed", "BRED", 5000, 1), 0n, 0);
  if (created.execResult.exceptionError) {
    console.error("createLaunchSplit reverted:", revertName(created));
    process.exit(1);
  }
  const token = "0x" + bytesToHex(created.execResult.returnValue).slice(-40);
  const marketAddr = "0x" + pad32(
    bytesToHex((await call(CREATOR, launchFactory, SEL.marketOf + encAddr(token))).execResult.returnValue ?? new Uint8Array())
  ).slice(-40);
  check(BigInt(marketAddr) !== 0n, `the factory registered the token's market at ${marketAddr}`);
  const market = Address.fromString(marketAddr);
  const mkt = await call(CREATOR, market, SEL.markets + encAddr(token));
  const words = bytesToHex(mkt.execResult.returnValue).slice(2).match(/.{64}/g);
  const vaultAddr = "0x" + words[11].slice(-40); // Market.bigRed
  check(/^0x[0-9a-f]{40}$/.test(vaultAddr) && BigInt(vaultAddr) !== 0n, `Big Red vault at ${vaultAddr}`);
  const vault = Address.fromString(vaultAddr);
  // The vault's venue is the MARKET, not the factory: its sweep, its buyback
  // swaps and setPool's launchpad() guard all key on this address.
  check(
    ("0x" + bytesToHex((await call(CREATOR, vault, SEL.vaultCurve)).execResult.returnValue).slice(-40)).toLowerCase() ===
      marketAddr.toLowerCase(),
    "and the vault's curve() is that market"
  );

  console.log("\n── Driving it to graduation and seeding the pool ──");
  const gradTarget = await readUint(launchFactory, SEL.graduationQuote);
  let graduated = false;
  for (let i = 0; i < 40 && !graduated; i += 1) {
    const b = await call(BUYER, market, SEL.buy + encAddr(token) + encUint(1) + NO_REFERRER + NO_DEADLINE, GRAD_BUY);
    if (b.execResult.exceptionError) { console.log("   buy", i, "reverted:", revertName(b)); break; }
    const g = await call(CREATOR, market, SEL.graduate + encAddr(token));
    // NotGraduatable on the early rounds is expected — the loop is what gets
    // the curve to the threshold. Only a failed BUY is a setup problem.
    if (!g.execResult.exceptionError) graduated = true;
  }
  check(graduated, `market graduated (target ${gradTarget} wei)`);

  // ⚠️ EVERY WAY VALUE CAN REACH THE POOL BEFORE seed() RUNS.
  // Since the 2026-11-01 review (EVM-1/6) migrate(token) DEPLOYS the pool
  // through the poolFactory (now from the per-token market) and seeds it in the same call, so the old
  // deployed-but-unseeded window — where skim() could credit a donation that
  // seed() then credited again — no longer exists. What remains is value sent
  // to the pool's address BEFORE it has code: the factory deploys with plain
  // CREATE, so the address is predictable, and nothing can stop a send to it.
  // No pool code runs for any of these; seed() must still count each exactly
  // once.
  //   D1  a plain send to the empty address
  //   D2  FORCED balance (selfdestruct / pre-deployment funding)
  //   T1  ERC-20 transfer to the empty address
  //   D3, T2 more of the same, later
  // then migrate/seed, then skim.
  const factoryNonce = (await vm.stateManager.getAccount(poolFactory)).nonce;
  const pool = Address.generate(poolFactory, factoryNonce);
  const E = 10n ** 18n;
  const D1 = E * 3n;
  const D2 = E / 2n;
  const D3 = E / 4n;
  const poolBalance = async () => (await vm.stateManager.getAccount(pool))?.balance ?? 0n;
  const tokenBal = async (who) =>
    readUint(Address.fromString(token), SEL.balanceOf + encAddr(who.toString()));

  await call(STRANGER, pool, "0x", D1);
  await setBalance(pool, (await poolBalance()) + D2);
  const buyerTok = await tokenBal(BUYER);
  const T1 = buyerTok / 200n;
  await call(BUYER, Address.fromString(token), SEL.transfer + encAddr(pool.toString()) + encUint(T1));
  await setBalance(pool, (await poolBalance()) + D3);
  const T2 = buyerTok / 200n;
  await call(BUYER, Address.fromString(token), SEL.transfer + encAddr(pool.toString()) + encUint(T2));
  check((await poolBalance()) === D1 + D2 + D3, "the pool's future address holds every pre-deployment ETH donation");
  check(
    (await tokenBal(pool)) === T1 + T2 && ((await vm.stateManager.getContractCode(pool))?.length ?? 0) === 0,
    "and every pre-deployment token transfer — while the address still has NO code"
  );

  // On the market; CREATOR is the factory's authority, which migrate reads live.
  const migrated = await call(CREATOR, market, SEL.migrate + encAddr(token));
  check(!migrated.execResult.exceptionError, `pool seeded at ${pool}`, revertName(migrated));
  check(
    !migrated.execResult.exceptionError &&
      ("0x" + bytesToHex(migrated.execResult.returnValue).slice(-40)).toLowerCase() === pool.toString().toLowerCase(),
    "and migrate(token) returns the factory's fresh deployment — the address predicted from its nonce"
  );

  // A DECOY the launchpad never seeded. token()/launchpad() match — anyone can
  // deploy such a pool — so those two checks alone let a one-shot setter be
  // pointed at a pool that will never receive the creator's fee leg, stranding
  // it forever with no override.
  const decoy = await deploy(
    artifact("SigmaPool"),
    encAddr(market.toString()) +
      encAddr(token) +
      encAddr(CREATOR.toString()) +
      encAddr(TREASURY.toString()) +
      encAddr(NATIVE_QUOTE) // Stage 4: the pool's quote; address(0) = ETH
  );
  check(
    !(await readBool(decoy, SEL.seeded)),
    "the decoy pool is well-formed for this token but UNSEEDED"
  );
  const setDecoy = await call(CREATOR, vault, SEL.setPool + encAddr(decoy.toString()));
  check(
    revertName(setDecoy) === "PoolNotSeeded",
    "setPool REFUSES it — on the SEEDED check, BY NAME",
    `got ${revertName(setDecoy) ?? "ACCEPTED IT"}`
  );

  // ⚠️ AND THE TWO IDENTITY GUARDS, WHICH THE DECOY ABOVE CANNOT REACH.
  // That decoy is built with the SAME launchpad and the SAME token as the real
  // pool — deliberately, since it tests the `seeded()` rail — so
  // `token() != token` and `launchpad() != curve` (the market) are both FALSE for it and
  // neither can ever fire. Deleting both lines from SigmaBigRed left every
  // check in this section green. Two more decoys, to drive those two guards.
  //
  // ⚠️ NOT "EACH WRONG IN EXACTLY ONE WAY", as this said. Both are also UNSEEDED
  // — only the launchpad can seed, and its migrate is one-shot per market — so
  // each is wrong in two ways, and each check names its error only because
  // setPool tests token() and launchpad() BEFORE seeded(). A truly one-way decoy
  // cannot be built here. Reordering those guards would change no behaviour and
  // fail both checks with PoolNotSeeded: if that happens, the ORDER moved, not a
  // guard.
  {
    const OTHER = Address.fromString("0x" + "cd".repeat(20));
    const wrongToken = await deploy(
      artifact("SigmaPool"),
      encAddr(market.toString()) +
        encAddr(OTHER.toString()) +
        encAddr(CREATOR.toString()) +
        encAddr(TREASURY.toString()) +
        encAddr(NATIVE_QUOTE)
    );
    const setWrongToken = await call(CREATOR, vault, SEL.setPool + encAddr(wrongToken.toString()));
    check(
      revertName(setWrongToken) === "WrongPoolToken",
      "a pool for ANOTHER TOKEN is refused BY THE token() GUARD, named",
      `got ${revertName(setWrongToken) ?? "ACCEPTED IT"}`
    );

    const wrongPad = await deploy(
      artifact("SigmaPool"),
      encAddr(OTHER.toString()) +
        encAddr(token) +
        encAddr(CREATOR.toString()) +
        encAddr(TREASURY.toString()) +
        encAddr(NATIVE_QUOTE)
    );
    const setWrongPad = await call(CREATOR, vault, SEL.setPool + encAddr(wrongPad.toString()));
    check(
      revertName(setWrongPad) === "WrongPoolLaunchpad",
      "and a pool from ANOTHER LAUNCHPAD is refused — the launchpad() guard fires on its own",
      `got ${revertName(setWrongPad) ?? "ACCEPTED IT"}`
    );
  }

  // ── THE ACCOUNTING, read from chain after the seed ──
  check(
    (await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()))) === D1 + D2 + D3,
    "every ETH donation is credited EXACTLY ONCE by seed()",
    `expected ${D1 + D2 + D3}`
  );
  check(
    (await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()))) === 0n,
    "seed() credits no token excess of its own — it defers to skim, so T1 and T2 are still surplus"
  );
  {
    const bal = await poolBalance();
    const rq = await readUint(pool, SEL.reserveQuote);
    const tc = await readUint(pool, SEL.totalClaimable);
    check(
      bal >= rq + tc,
      `the pool is SOLVENT in ETH: balance ${bal} >= reserve ${rq} + claims ${tc}`,
      `short by ${rq + tc - bal} wei`
    );
    const tb = await tokenBal(pool);
    const rt = await readUint(pool, SEL.reserveToken);
    const tct = await readUint(pool, SEL.totalClaimableToken);
    check(tb >= rt + tct, `and SOLVENT in tokens: ${tb} >= ${rt} + ${tct}`);
  }
  // The token donations are still reachable, and nothing else is.
  const s3 = await call(STRANGER, pool, SEL.skim);
  check(!s3.execResult.exceptionError, "the post-seed skim finds the uncredited tokens", revertName(s3));
  check(
    (await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()))) === T1 + T2,
    "and credits exactly T1 + T2 — no ETH double-count sneaks in with it"
  );
  check(
    (await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()))) === D1 + D2 + D3,
    "and the ETH credit is unchanged by the skim"
  );
  const s4 = await call(STRANGER, pool, SEL.skim);
  check(revertName(s4) === "NothingToClaim", "a further skim finds nothing at all", `got ${revertName(s4)}`);

  // The pool was seeded in the block above. Advance: a vault firing in the same
  // block as the seed has no pre-block depth to measure against, and correctly
  // refuses.
  NOW += 12;

  const setP = await call(CREATOR, vault, SEL.setPool + encAddr(pool.toString()));
  check(!setP.execResult.exceptionError, "and accepts the pool migrate actually seeded", revertName(setP));

  const depth = await readUint(pool, SEL.reserveQuote);
  if (depth === 0n) {
    // Bail rather than "pass" the rest against an unseeded pool. Every check
    // below would go green for the wrong reason: with no depth the budget
    // clamps to zero and dust firings revert as NothingToFire, which looks
    // exactly like the guard working.
    console.error("\n✗ the pool has no depth — setup failed, so nothing below would mean anything.\n");
    process.exit(1);
  }
  const maxBps = await readUint(vault, SEL.maxFireBps);
  const minBps = await readUint(vault, SEL.minAutoBps);
  const minFire = (depth * minBps) / 10_000n;
  // READ the Rust, do not copy it. `50n` here was a hand-copied literal, so the
  // two chains' clamps could diverge with this check still green — the exact
  // drift this harness exists to prevent.
  const rustClamp = BigInt(
    (readBigRed("constants.rs")
      .match(/pub const MAX_BIGRED_POOL_FRACTION_BPS: u16 = (\d+);/) ?? [])[1] ?? "0"
  );
  check(rustClamp > 0n, "the Rust's MAX_BIGRED_POOL_FRACTION_BPS was found and parsed");
  check(
    maxBps === rustClamp,
    `the EVM depth clamp equals the Rust's (${maxBps} bps == ${rustClamp} bps)`
  );
  check(
    minBps > 0n,
    "the vault exposes an AUTO minimum-fill floor at all",
    "MIN_AUTO_FIRE_BPS_OF_DEPTH() returned nothing — the guard is absent"
  );
  check(
    minBps === maxBps / 10n && minBps > 0n,
    `the AUTO floor equals clamp/10 at these values (${minBps} bps)`
  );
  // ⚠️ TWO RUNTIME READS AGREEING IS NOT A DERIVATION. `MIN_AUTO_FIRE_BPS_OF_DEPTH
  // = 5;` — a hand-picked literal that happens to equal 50/10 — satisfies the
  // check above exactly as the derived form does, so "derived from the clamp,
  // not picked" was asserted about nothing. The claim is about the SOURCE, so
  // read the source.
  {
    const bigRedSrc = stripComments(
      fs.readFileSync(path.join(ROOT, "contracts/evm/SigmaBigRed.sol"), "utf8"),
      ".sol"
    );
    check(
      /uint16 public constant MIN_AUTO_FIRE_BPS_OF_DEPTH = MAX_FIRE_BPS_OF_DEPTH \/ 10;/.test(
        bigRedSrc
      ),
      "and it is DERIVED in the source — MAX_FIRE_BPS_OF_DEPTH / 10, not a literal that matches today"
    );
  }
  check(
    (await readUint(vault, SEL.marketCapQuote)) >= 1n,
    "the auto trigger's market-cap condition is met, so it is not what blocks below"
  );

  console.log("\n── 1. A DUST auto-firing must not burn the latch ──");
  for (const [amount, label] of [
    [1n, "1 wei — the original report"],
    [minFire > 0n ? minFire - 1n : 1n, "one wei under the depth-relative floor"],
  ]) {
    await setBalance(vault, amount);
    check(
      !(await readBool(vault, SEL.canAutoFire)),
      `canAutoFire() is false at ${label}, so no keeper is invited to waste the tx`
    );
    const r = await call(STRANGER, vault, SEL.fire + encUint(1) + encUint(0));
    check(
      revertName(r) === "FireTooSmall",
      `a stranger's auto-fire REVERTS at ${label}`,
      `got ${revertName(r) ?? "SUCCESS"}`
    );
    check(
      !(await readBool(vault, SEL.autoFired)),
      "and the one-shot latch is STILL UNSPENT"
    );
  }

  console.log("\n── 2. A real auto-firing still works, and still latches ──");
  await setBalance(vault, 10n ** 18n); // 1 ETH — above the floor, clamped by depth
  check(await readBool(vault, SEL.canAutoFire), "canAutoFire() is true once the vault is funded");
  const fired = await call(STRANGER, vault, SEL.fire + encUint(1) + encUint(0));
  check(
    !fired.execResult.exceptionError,
    "the permissionless auto-firing SUCCEEDS",
    revertName(fired)
  );
  check((await readUint(vault, SEL.totalFired)) > 0n, "and it actually deployed funds");
  check(await readBool(vault, SEL.autoFired), "NOW the latch is spent");

  // ⚠️ THE SPLIT MUST SURVIVE THE FIRING.
  // buybackBps is 5000 here. The liquidity leg used to pair against exactly the
  // tokens the buyback leg had just bought, and SigmaPool takes the smaller
  // side — which is the token side for every split at or under ~50/50 — so the
  // vault ended a firing holding NOTHING and the creator's immutable choice
  // described where none of the money went.
  const vaultTokens = await readUint(
    Address.fromString(token),
    SEL.balanceOf + encAddr(vault.toString())
  );
  const boughtTotal = await readUint(vault, SEL.totalTokensBought);
  check(vaultTokens > 0n, "the vault still HOLDS its buyback tokens after firing");
  // >=, not ==. The liquidity leg buys its OWN token side and offers it to the
  // pool, which takes only the matching amount and leaves the remainder here —
  // so the vault holds the buyback leg's tokens PLUS whatever LEG B could not
  // pair. What must never happen is the buyback leg's tokens going in, and
  // `>=` still catches that: before the fix this side was 0.
  check(
    boughtTotal > 0n && vaultTokens >= boughtTotal,
    `the liquidity leg took NONE of them (holds ${vaultTokens}, buyback bought ${boughtTotal})`,
    `held ${vaultTokens} < bought ${boughtTotal}`
  );

  console.log("\n── 3. And it is one-shot, as advertised ──");
  await setBalance(vault, 10n ** 18n);
  const again = await call(STRANGER, vault, SEL.fire + encUint(1) + encUint(0));
  check(revertName(again) === "AutoAlreadyFired", "a second auto-firing is refused", `got ${revertName(again) ?? "SUCCESS"}`);
  check(!(await readBool(vault, SEL.canAutoFire)), "and canAutoFire() reports the spent latch");

  console.log("\n── 3a. Same-block JIT liquidity cannot inflate the MEV bound ──");
  {
    NOW += 12; // a fresh block, so nothing has touched the pool in it yet
    const honestDepth = await readUint(pool, SEL.reserveQuote);
    check(
      (await readUint(pool, SEL.reserveQuotePrev)) === honestDepth,
      "in an untouched block, pre-block depth IS the live reserve — a quiet pool is not frozen"
    );

    // The attack, compressed into one block: inflate depth so that 0.5% of it
    // exceeds the vault's entire balance, then fire. On chain this is one
    // transaction with a flash loan; the defence keys on the BLOCK, so a
    // same-block sequence tests exactly what it protects.
    const VAULT_FUNDS = 10n ** 18n * 2n; // 2 ETH, far above 0.5% of honest depth
    await setBalance(vault, VAULT_FUNDS);
    const cap = (honestDepth * 50n) / 10_000n;
    check(VAULT_FUNDS > cap * 4n, `the vault holds far more than the honest cap (${VAULT_FUNDS} vs ${cap})`);

    const buyerTokens = await readUint(
      Address.fromString(token),
      SEL.balanceOf + encAddr(BUYER.toString())
    );
    await call(BUYER, Address.fromString(token), SEL.approve + encAddr(pool.toString()) + encUint(buyerTokens));
    const jit = await call(
      BUYER,
      pool,
      SEL.addLiquidity + encUint(buyerTokens) + encUint(1) + NO_DEADLINE,
      // addLiquidity mints min(byQuote, byToken) and takes only the matching
      // side, so the achievable inflation here is bounded by the tokens this
      // buyer happens to hold. On chain a flash loan removes that bound
      // entirely — the ratio below is a floor on the attack, not a ceiling.
      10n ** 18n * 4000n
    );
    check(!jit.execResult.exceptionError, "a large JIT liquidity add lands in this block", revertName(jit));
    const inflated = await readUint(pool, SEL.reserveQuote);
    check(
      inflated > honestDepth * 2n,
      `spot depth is inflated ${inflated / honestDepth}x (${honestDepth} -> ${inflated})`
    );
    check(
      (await readUint(pool, SEL.reserveQuotePrev)) === honestDepth,
      "but PRE-BLOCK depth is unmoved — nothing in this block can raise it"
    );

    const firedBefore = await readUint(vault, SEL.totalFired);
    const atk = await call(CREATOR, vault, SEL.fire + encUint(0) + encUint(0));
    check(!atk.execResult.exceptionError, "the firing still goes through", revertName(atk));
    const spent = (await readUint(vault, SEL.totalFired)) - firedBefore;
    const inflatedCap = (inflated * 50n) / 10_000n;
    check(
      spent <= cap,
      `and spends at most 0.5% of HONEST depth (${spent} <= ${cap})`,
      `spent ${spent}, honest cap ${cap}, inflated cap ${inflatedCap}`
    );
    check(
      inflatedCap > cap * 2n && inflatedCap > spent * 2n,
      `the inflated cap would have allowed ${inflatedCap} — ${inflatedCap / cap}x the honest one`
    );
  }

  console.log("\n── 3a2. JIT liquidity added ONE BLOCK EARLIER cannot inflate it either ──");
  {
    // ⚠️ THE ATTACK §3a DOES NOT COVER, AND THE ONE THAT WAS LIVE.
    // min(spot, prevBlock) resists liquidity added inside the FIRING block.
    // But the pre-block snapshot is refreshed to the END of the previous block,
    // so depth added in block N is the "honest" pre-block figure in block N+1 —
    // and if nobody touches the pool, reserveQuotePrevBlock() just returns the
    // live inflated reserve. Measured before the fix: the vault spent its
    // entire 1.994 ETH balance against a 0.021 ETH honest cap, 94.76x.
    //
    // The liquidity from §3a is still in the pool and was added in an EARLIER
    // block, so this is the exact cross-block state — no new setup needed.
    NOW += 12; // block N+1: nothing has touched the pool in it
    const spot = await readUint(pool, SEL.reserveQuote);
    const prev = await readUint(pool, SEL.reserveQuotePrev);
    check(
      prev === spot,
      "one block later, pre-block depth has become the INFLATED live reserve — the old bound is gone",
      `spot ${spot}, prevBlock ${prev}`
    );

    // The maturity floor is what still holds. It excludes depth that has not
    // survived LIQUIDITY_MATURITY_BLOCKS, so the bound is taken against the
    // reserve as it stood BEFORE the JIT add.
    const bound = await readUint(pool, SEL.reserveQuoteForSizeBound);
    check(
      bound < spot / 2n,
      `the size bound EXCLUDES the immature depth (${bound} vs spot ${spot})`,
      `bound ${bound}`
    );

    const VAULT_FUNDS2 = 10n ** 18n * 2n;
    await setBalance(vault, VAULT_FUNDS2);
    const honestCap = (bound * 50n) / 10_000n;
    const inflatedCap = (spot * 50n) / 10_000n;
    check(
      VAULT_FUNDS2 > honestCap * 4n,
      `the vault again holds far more than the honest cap (${VAULT_FUNDS2} vs ${honestCap})`
    );

    const firedBefore2 = await readUint(vault, SEL.totalFired);
    const atk2 = await call(CREATOR, vault, SEL.fire + encUint(0) + encUint(0));
    check(!atk2.execResult.exceptionError, "the cross-block firing goes through", revertName(atk2));
    const spent2 = (await readUint(vault, SEL.totalFired)) - firedBefore2;
    check(
      spent2 <= honestCap,
      `and STILL spends at most 0.5% of MATURE depth (${spent2} <= ${honestCap})`,
      `spent ${spent2}, honest cap ${honestCap}, inflated cap ${inflatedCap}`
    );
    check(
      inflatedCap > honestCap * 2n && inflatedCap > spent2 * 2n,
      `the one-block-later cap would have allowed ${inflatedCap} — ${inflatedCap / (honestCap === 0n ? 1n : honestCap)}x the mature one`
    );
    check(
      spent2 < VAULT_FUNDS2 / 2n,
      `and nothing like the vault's whole balance (${spent2} of ${VAULT_FUNDS2})`
    );
  }

  console.log("\n── 3a3. Chained dust adds cannot pin the bound forever ──");
  {
    // ⚠️ THE ANTI-LAUNDERING CARRY USED TO RENEW ITSELF, WITHOUT LIMIT.
    // Keeping the OLDER pre-add figure whenever the previous add was still
    // maturing is right. Resetting the window to the CURRENT block at the same
    // time is not: each add re-armed a fresh 600 blocks around the SAME old
    // number. With no minimum add size, one dust add every 599 blocks pinned
    // the bound at the graduation seed permanently — a gas-only throttle on
    // every firing, and because minAutoFire scales off the same depth the
    // one-shot AUTO latch still passes _autoFillIsReal and burns at an
    // attacker-chosen size.
    //
    // The carry is now measured from the FIRST snapshot in a chain and never
    // renewed, so it expires after LIQUIDITY_MATURITY_BLOCKS however many adds
    // land inside it. This drives exactly that: dust adds spaced INSIDE the
    // window, spanning more than one full window, then read the bound.
    const tokenAddr = Address.fromString(token);
    // BUYER put everything it held into the pool in §3a, so it buys a working
    // balance back off the pool first. The property under test is the CHAIN,
    // not the size of each add — on chain the adds are dust; here they only
    // have to be VALID, because addLiquidity mints min(byQuote, byToken) and a
    // 2-base-unit add rounds that to zero and reverts.
    await setBalance(BUYER, 10n ** 18n * 50n);
    const buyBack = await call(BUYER, pool, SEL.swapQuoteForToken + encUint(1) + NO_REFERRER + NO_DEADLINE, 10n ** 18n * 5n);
    check(!buyBack.execResult.exceptionError, "the attacker acquires a token balance", revertName(buyBack));
    const boundBefore = await readUint(pool, SEL.reserveQuoteForSizeBound);
    const spotBefore = await readUint(pool, SEL.reserveQuote);
    check(
      boundBefore < spotBefore,
      `the bound starts suppressed by the maturing add (${boundBefore} < ${spotBefore})`
    );

    // Three adds, each ~590 blocks after the last: every one lands INSIDE the
    // 600-block window of its predecessor, which is what used to chain.
    let landed = 0;
    const reserveBeforeAdd = [];
    for (let i = 0; i < 3; i += 1) {
      NOW += 590;
      reserveBeforeAdd.push(await readUint(pool, SEL.reserveQuote));
      const bal = await readUint(tokenAddr, SEL.balanceOf + encAddr(BUYER.toString()));
      const dustTokens = bal / 10n > 0n ? bal / 10n : 1n;
      await call(
        BUYER,
        tokenAddr,
        SEL.approve + encAddr(pool.toString()) + encUint(dustTokens)
      );
      const dust = await call(
        BUYER,
        pool,
        SEL.addLiquidity + encUint(dustTokens) + encUint(1) + NO_DEADLINE,
        10n ** 12n
      );
      if (!dust.execResult.exceptionError) landed += 1;
      else console.log(`     dust add ${i + 1} reverted: ${revertName(dust)} (tokens ${dustTokens}, bal ${bal})`);
    }
    check(landed === 3, `all three chained adds land (${landed}/3)`);

    NOW += 12;
    const boundAfter = await readUint(pool, SEL.reserveQuoteForSizeBound);
    // The decisive assertion. Under the old rule the carry was still the
    // pre-JIT figure from §3a — unchanged across all three adds and every block
    // between them. Under the age-bounded rule the first snapshot has aged out,
    // so the bound has risen to include liquidity that HAS now served its
    // maturity.
    check(
      boundAfter > boundBefore,
      `the bound RECOVERED once the first snapshot aged out (${boundBefore} -> ${boundAfter})`,
      `chained dust adds did not pin it`
    );
    // ⚠️ RECOVERED IS NOT CORRECT. A one-wei rise meets `boundAfter >
    // boundBefore`; nothing asked whether the recovered bound still EXCLUDES the
    // tranches younger than LIQUIDITY_MATURITY_BLOCKS, which is the mechanism's
    // whole claim. The adds here are 590 blocks apart, so the third add — a
    // restart — lands while the second is 590 blocks old. The bound taken from
    // that restart must sit at or under the reserve as it stood before the
    // second went in.
    check(
      landed === 3 && boundAfter <= reserveBeforeAdd[1],
      `and it still EXCLUDES a tranche younger than the window (${boundAfter} <= ${reserveBeforeAdd[1]})`,
      `the bound admits ${boundAfter - (reserveBeforeAdd[1] ?? 0n)} wei of immature depth`
    );
    // And it is still a bound, not the spot reserve: the newest dust is itself
    // immature, so the figure must not simply become the live number.
    const spotAfter = await readUint(pool, SEL.reserveQuote);
    // ⚠️ `<=` COULD NOT FAIL. The bound starts at the spot reserve and every
    // term only lowers it, read in the same block with nothing in between — and
    // `<=` permits exactly what the sentence above forbids, the figure becoming
    // the live number. Deleting the whole immature-depth clause made the two
    // equal and left this green. Strictly under.
    check(
      boundAfter < spotAfter,
      `and is still STRICTLY under spot — immature depth excluded, not merely capped (${boundAfter} < ${spotAfter})`
    );
  }

  console.log("\n── 3b. A donation to the pool has an exit, and no influence ──");
  {
    const tokenAddr = Address.fromString(token);
    const reserveQ0 = await readUint(pool, SEL.reserveQuote);
    const reserveT0 = await readUint(pool, SEL.reserveToken);
    const treasuryOwed0 = await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()));
    const treasuryTok0 = await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()));

    // Nothing to skim on an untouched pool — the guard must not mistake the
    // reserves, or somebody's unclaimed fees, for a surplus.
    const nothing = await call(STRANGER, pool, SEL.skim);
    check(
      revertName(nothing) === "NothingToClaim",
      "skim() on an untouched pool finds NOTHING — reserves and open claims are not surplus",
      `got ${revertName(nothing) ?? "it skimmed something"}`
    );

    // Donate both legs. The pool address is derivable before it exists, so this
    // is the real pre-seed vector as well as the post-seed one.
    const DONATED_ETH = 10n ** 17n; // 0.1 ETH straight into receive()
    await call(STRANGER, pool, "0x", DONATED_ETH);
    const buyerTokens = await readUint(tokenAddr, SEL.balanceOf + encAddr(BUYER.toString()));
    const DONATED_TOKENS = buyerTokens / 100n;
    await call(BUYER, tokenAddr, SEL.transfer + encAddr(pool.toString()) + encUint(DONATED_TOKENS));

    check(
      (await readUint(pool, SEL.reserveQuote)) === reserveQ0 &&
        (await readUint(pool, SEL.reserveToken)) === reserveT0,
      "a donation does NOT move the reserves — so it cannot move the price"
    );

    const skimmed = await call(STRANGER, pool, SEL.skim);
    check(!skimmed.execResult.exceptionError, "and ANYONE can skim it out", revertName(skimmed));
    check(
      (await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()))) ===
        treasuryOwed0 + DONATED_ETH,
      "the ETH leg lands in the treasury's PULL balance, exactly the amount donated"
    );
    check(
      (await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()))) ===
        treasuryTok0 + DONATED_TOKENS,
      "and the TOKEN leg does too — the side that had no exit at all"
    );
    check(
      (await readUint(pool, SEL.reserveQuote)) === reserveQ0 &&
        (await readUint(pool, SEL.reserveToken)) === reserveT0,
      "with the reserves still untouched after the skim"
    );
    const twice = await call(STRANGER, pool, SEL.skim);
    check(
      revertName(twice) === "NothingToClaim",
      "and a second skim finds nothing — the totals stop it re-crediting itself",
      `got ${revertName(twice) ?? "it double-credited"}`
    );

    // ⚠️ CREDITED IS NOT WITHDRAWN. Every check above reads the LEDGER —
    // claimable[treasury] and claimableToken[treasury] — and stops there. So
    // deleting claim() and claimTokens() outright left this whole section
    // green while the donated assets became permanently unreachable, which is
    // the exact strand skim() exists to fix. Take the money OUT.
    const ethOwed = await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()));
    const tokOwed = await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()));
    check(ethOwed > 0n && tokOwed > 0n, `the treasury is owed ${ethOwed} wei and ${tokOwed} tokens`);

    const ethBefore = (await vm.stateManager.getAccount(TREASURY))?.balance ?? 0n;
    const claimed = await call(TREASURY, pool, SEL.claim);
    check(!claimed.execResult.exceptionError, "claim() succeeds for the treasury", revertName(claimed));
    const ethAfter = (await vm.stateManager.getAccount(TREASURY))?.balance ?? 0n;
    check(
      ethAfter - ethBefore === ethOwed,
      `and the ETH ACTUALLY MOVES — balance +${ethAfter - ethBefore} wei, exactly what was owed`
    );

    const tokBefore = await readUint(
      Address.fromString(token),
      SEL.balanceOf + encAddr(TREASURY.toString())
    );
    const claimedTok = await call(TREASURY, pool, SEL.claimTokens);
    check(!claimedTok.execResult.exceptionError, "claimTokens() succeeds too", revertName(claimedTok));
    const tokAfter = await readUint(
      Address.fromString(token),
      SEL.balanceOf + encAddr(TREASURY.toString())
    );
    check(
      tokAfter - tokBefore === tokOwed,
      `and the TOKENS actually move — +${tokAfter - tokBefore}, the side that had no exit at all`
    );
    // And the ledger is cleared, so a second claim cannot pay twice.
    check(
      (await readUint(pool, SEL.claimable + encAddr(TREASURY.toString()))) === 0n &&
        (await readUint(pool, SEL.claimableToken + encAddr(TREASURY.toString()))) === 0n,
      "with both ledgers cleared, so a second claim pays nothing"
    );
    const twiceClaim = await call(TREASURY, pool, SEL.claim);
    check(
      revertName(twiceClaim) === "NothingToClaim",
      "and it refuses rather than sending zero",
      `got ${revertName(twiceClaim) ?? "it sent again"}`
    );
  }

  console.log("\n── 3c. Redeeming LP carries the floors the Rust has ──");
  {
    const vaultShares = await readUint(pool, SEL.shares + encAddr(vault.toString()));
    check(vaultShares > 0n, `the vault holds LP shares to redeem (${vaultShares})`);
    if (vaultShares > 0n) {
      const impossible = await call(
        CREATOR,
        vault,
        SEL.removeLiqToCreator + encUint(vaultShares) + encUint(2n ** 200n) + encUint(0) + NO_DEADLINE
      );
      check(
        revertName(impossible) === "SlippageExceeded",
        "an unreachable minQuoteOut REVERTS — remove_liquidity's min_sol_out, ported",
        `got ${revertName(impossible) ?? "it redeemed anyway"}`
      );
      // ⚠️ THE SECTION SAYS "floors", PLURAL, AND ONLY ONE WAS EVER DRIVEN.
      // Deleting `|| tokensOut < minTokensOut` from the pool left every check
      // here green — the Rust's min_token_out has no counterpart under test.
      const impossibleTokens = await call(
        CREATOR,
        vault,
        SEL.removeLiqToCreator + encUint(vaultShares) + encUint(0) + encUint(2n ** 200n) + NO_DEADLINE
      );
      check(
        revertName(impossibleTokens) === "SlippageExceeded",
        "an unreachable minTokensOut REVERTS TOO — remove_liquidity's min_token_out, ported",
        `got ${revertName(impossibleTokens) ?? "it redeemed anyway"}`
      );
      const ok_ = await call(
        CREATOR,
        vault,
        SEL.removeLiqToCreator + encUint(vaultShares) + encUint(1) + encUint(1) + NO_DEADLINE
      );
      check(!ok_.execResult.exceptionError, "and a reachable floor still redeems", revertName(ok_));
    }
  }

  console.log("\n── 3d. The floor tracks the clamp at ANY depth ──");
  {
    // The Solana program had an ABSOLUTE 0.1 SOL manual floor checked against a
    // pot already clamped to 0.5% of depth — jointly unsatisfiable below 20 SOL
    // of pool depth, so the feature died on a pool that traded down. There is no
    // in-process SVM here, so that fix is asserted BY SOURCE in verify-bigred.
    //
    // The EVM side expresses both as fractions of the SAME depth
    // (floor = clamp / 10), which makes the contradiction unrepresentable — and
    // that is worth EXECUTING rather than reasoning about, at a depth low enough
    // that an absolute floor would have bitten.
    NOW += 12;
    const before = await readUint(pool, SEL.reserveQuote);
    // Drain by withdrawing the JIT liquidity added in 3a — the natural way pool
    // depth falls, and it takes the quote reserve down with it.
    const lp = await readUint(pool, SEL.shares + encAddr(BUYER.toString()));
    const pulled = await call(
      BUYER,
      pool,
      SEL.removeLiquidity + encUint(lp) + encUint(1) + encUint(1) + NO_DEADLINE
    );
    check(
      lp > 0n && !pulled.execResult.exceptionError,
      `the LP withdrawal goes through (buyer held ${lp} shares)`,
      `${revertName(pulled)}`
    );
    NOW += 12;
    const drained = await readUint(pool, SEL.reserveQuote);
    check(drained < before, `pool depth drained ${before} -> ${drained}`);

    const maxBpsNow = await readUint(vault, SEL.maxFireBps);
    const minBpsNow = await readUint(vault, SEL.minAutoBpsC);
    const capNow = (drained * maxBpsNow) / 10_000n;
    // ⚠️ `floorNow <= capNow` WAS `drained*5/10000 <= drained*50/10000` — TRUE
    // FOR EVERY VALUE OF drained. It restated §2's `minBps === maxBps / 10` and
    // measured nothing about depth. The floor is exercised below instead, BY
    // EXECUTION, on the AUTO path — the only path that reads it.
    check(capNow > 0n, `the clamp at the drained depth is non-zero (${capNow})`);

    // Fund the vault to EXACTLY the clamp. If the floor could ever exceed it,
    // this is the state where a firing satisfies one guard and violates the
    // other — and canAutoFire() would report false with the vault full.
    await setBalance(vault, capNow);
    check(
      await readBool(vault, SEL.canAutoFire) === false,
      "the latch is spent, so canAutoFire() is false (one bool cannot say which guard answered — the AUTO firings below say it for the floor)"
    );
    // ⚠️ THIS USED TO RE-ASSERT `floorNow <= capNow` — BYTE FOR BYTE THE SAME
    // JavaScript comparison made thirteen lines above, with nothing executed in
    // between. The section is titled "The floor tracks the clamp at ANY depth"
    // and its comment says the property is "worth EXECUTING rather than
    // reasoning about"; what it did was compute two numbers in this script and
    // compare them twice. No firing ran at the drained depth at all.
    //
    // Fire for real. The AUTO latch is spent, so this is the creator's manual
    // path — which is sized through the SAME _sizeFiring clamp (fire() calls it
    // once, above the auto/manual split), so it measures the property the
    // section names.
    await setBalance(vault, capNow * 4n);
    const firedBefore = await readUint(vault, SEL.totalFired);
    const atDepth = await call(CREATOR, vault, SEL.fire + encUint(0) + encUint(0));
    check(
      !atDepth.execResult.exceptionError,
      "a firing at the DRAINED depth goes through",
      revertName(atDepth)
    );
    const spentAtDepth = (await readUint(vault, SEL.totalFired)) - firedBefore;
    check(
      spentAtDepth > 0n,
      `and actually spends something (${spentAtDepth} wei) — a clamp to nothing would prove nothing`
    );
    check(
      spentAtDepth <= capNow,
      `and is clamped by the DRAINED depth, not the old one (${spentAtDepth} <= ${capNow})`,
      `vault held ${capNow * 4n}, cap at this depth ${capNow}`
    );

    // ⚠️ AND THE FLOOR, BY EXECUTION. The firing above is the MANUAL path, and
    // `_autoFillIsReal` — the floor — is consulted only inside `if (auto_)`.
    // This vault's AUTO latch was spent in §2, so nothing in this section ever
    // evaluated the floor: replacing it with the Solana defect the section is
    // named for — an ABSOLUTE 0.01 ETH floor against a depth-clamped pot — left
    // every check green. Two FRESH vaults on the same pool, AUTO path, sized
    // from the depth the pool reports to the vault itself.
    const freshVault = async () => {
      const v = await deploy(
        artifact("SigmaBigRed"),
        encAddr(CREATOR.toString()) + encAddr(token) + encAddr(market.toString()) + encUint(5000) + encUint(1) + encAddr(NATIVE_QUOTE)
      );
      const set = await call(CREATOR, v, SEL.setPool + encAddr(pool.toString()));
      check(!set.execResult.exceptionError, "  a fresh vault is pointed at the live pool", revertName(set));
      return v;
    };
    const depthNow = await readUint(pool, SEL.reserveQuoteForSizeBound);
    const floorAtDepth = (depthNow * minBpsNow) / 10_000n;
    const capAtDepth = (depthNow * maxBpsNow) / 10_000n;
    const ABSOLUTE_FLOOR = 10n ** 16n; // 0.01 ETH — the shape of the Solana defect
    check(
      floorAtDepth > 0n && floorAtDepth * 2n < ABSOLUTE_FLOOR && floorAtDepth * 2n <= capAtDepth,
      `at this depth 2x the depth-scaled floor (${floorAtDepth * 2n}) is under an absolute 0.01 ETH floor and inside the clamp (${capAtDepth}) — so the next two firings can tell the two apart`
    );
    const vAbove = await freshVault();
    await setBalance(vAbove, floorAtDepth * 2n);
    const autoAbove = await call(STRANGER, vAbove, SEL.fire + encUint(1) + encUint(0));
    check(
      !autoAbove.execResult.exceptionError,
      "an AUTO firing at 2x the depth-scaled floor goes through — the floor scales with depth, it is not absolute",
      revertName(autoAbove)
    );
    const vBelow = await freshVault();
    await setBalance(vBelow, floorAtDepth / 2n);
    const autoBelow = await call(STRANGER, vBelow, SEL.fire + encUint(1) + encUint(0));
    check(
      revertName(autoBelow) === "FireTooSmall",
      "and one at half the floor reverts FireTooSmall — the floor was actually evaluated",
      `got ${revertName(autoBelow) ?? "SUCCESS"}`
    );
  }

  console.log("\n── 4. The creator's manual path is untouched by any of it ──");
  const manual = await call(CREATOR, vault, SEL.fire + encUint(0) + encUint(0));
  check(!manual.execResult.exceptionError, "the creator can still fire manually", revertName(manual));
  const strangerManual = await call(STRANGER, vault, SEL.fire + encUint(0) + encUint(0));
  check(revertName(strangerManual) === "NotCreator", "and a stranger still cannot", `got ${revertName(strangerManual) ?? "SUCCESS"}`);

  // Provide liquidity as STRANGER, reporting how much quote actually went in.
  const provideAs = async (tokens, quoteCap) => {
    const tok = Address.fromString(token);
    await call(STRANGER, tok, SEL.approve + encAddr(pool.toString()) + encUint(tokens));
    const before = await readUint(pool, SEL.reserveQuote);
    const r = await call(STRANGER, pool, SEL.addLiquidity + encUint(tokens) + encUint(1) + NO_DEADLINE, quoteCap);
    const after = await readUint(pool, SEL.reserveQuote);
    return { ok: !r.execResult.exceptionError, why: revertName(r), quote: after - before };
  };
  const strangerTokens = () =>
    readUint(Address.fromString(token), SEL.balanceOf + encAddr(STRANGER.toString()));

  console.log("\n── 5. A chain RESTART cannot promote the expiring chain's own tranches ──");
  {
    // ⚠️ NOTHING HERE ASKED WHAT A RESTART COUNTS. §3a3 proves a chain of adds
    // cannot pin the bound forever. The restart itself snapshotted the LIVE
    // reserve — the expiring chain's tranches included — so depth added at the
    // chain's last block counted as mature one block later. The sweep's case:
    // 400 ETH at chain-age 599, a dust add at 600, the bound reads 404.2 ETH,
    // for ONE block of capital exposure.
    await setBalance(STRANGER, 10n ** 18n * 10_000n);
    NOW += 1_300; // past every earlier chain, so the next add STARTS one
    const bought = await call(STRANGER, pool, SEL.swapQuoteForToken + encUint(1) + NO_REFERRER + NO_DEADLINE, 10n ** 18n * 20n);
    check(!bought.execResult.exceptionError, "the attacker buys tokens to provide with", revertName(bought));
    const all = await strangerTokens();
    const dust = all / 1000n > 0n ? all / 1000n : 1n;

    NOW += 12; // block M
    const d1 = await provideAs(dust, 10n ** 18n * 100n);
    check(d1.ok, "a dust add at block M starts a fresh chain", d1.why);

    NOW += 599; // block M+599 — inside the window
    const preTranche = await readUint(pool, SEL.reserveQuote);
    const tranche = await provideAs(all - dust * 3n, 10n ** 18n * 9_000n);
    check(
      tranche.ok && tranche.quote > preTranche,
      `a tranche deeper than the whole pool lands at chain-age 599 (+${tranche.quote} on ${preTranche})`,
      tranche.why
    );
    check(
      (await readUint(pool, SEL.reserveQuoteForSizeBound)) <= preTranche,
      "inside the window the bound excludes it — the carry, as §3a3 requires"
    );

    NOW += 1; // block M+600 — one dust add RESTARTS the chain
    const d2 = await provideAs(dust, 10n ** 18n * 100n);
    check(d2.ok, "a dust add at chain-age 600 restarts the chain", d2.why);
    const boundAtRestart = await readUint(pool, SEL.reserveQuoteForSizeBound);
    const spotAtRestart = await readUint(pool, SEL.reserveQuote);
    // The decisive assertion: the tranche is ONE block old.
    check(
      boundAtRestart <= preTranche,
      `and the RESTART still excludes a one-block-old tranche (${boundAtRestart} <= ${preTranche}; spot ${spotAtRestart})`,
      `the restart counted ${boundAtRestart - preTranche} wei of one-block-old depth as mature`
    );
    // The money, by execution: a firing in the restart block.
    await setBalance(vault, 10n ** 18n * 2n);
    const honestCap = (preTranche * 50n) / 10_000n;
    const firedBefore = await readUint(vault, SEL.totalFired);
    const fireAtRestart = await call(CREATOR, vault, SEL.fire + encUint(0) + encUint(0));
    check(!fireAtRestart.execResult.exceptionError, "a firing in the restart block goes through", revertName(fireAtRestart));
    const spentAtRestart = (await readUint(vault, SEL.totalFired)) - firedBefore;
    check(
      spentAtRestart <= honestCap,
      `and spends at most 0.5% of MATURE depth (${spentAtRestart} <= ${honestCap})`,
      `the tranche-inflated cap would have been ${(spotAtRestart * 50n) / 10_000n}`
    );

    // Excluded while immature, not forever.
    NOW += 601;
    const boundMatured = await readUint(pool, SEL.reserveQuoteForSizeBound);
    const spotMatured = await readUint(pool, SEL.reserveQuote);
    check(
      boundMatured === spotMatured && boundMatured > preTranche,
      `and once 600 quiet blocks pass it is mature and counts (${boundMatured} = spot ${spotMatured})`
    );
  }

  console.log("\n── 6. A provider's own add-and-remove leaves no throttle behind ──");
  {
    // The restart now subtracts what a chain added. A withdrawal must take a
    // provider's OWN tranche back out of that total, or add X and remove X in
    // one transaction would leave X charged against the next restart — a
    // flash-loan throttle on every firing, the unbounded-carry defect by
    // another route.
    NOW += 1_300;
    const bought2 = await call(STRANGER, pool, SEL.swapQuoteForToken + encUint(1) + NO_REFERRER + NO_DEADLINE, 10n ** 18n * 20n);
    check(!bought2.execResult.exceptionError, "the provider buys tokens again", revertName(bought2));
    const all2 = await strangerTokens();
    const dust2 = all2 / 1000n > 0n ? all2 / 1000n : 1n;

    NOW += 12;
    const e1 = await provideAs(dust2, 10n ** 18n * 100n);
    const sharesBefore = await readUint(pool, SEL.shares + encAddr(STRANGER.toString()));
    const flash = await provideAs(all2 - dust2 * 3n, 10n ** 18n * 9_000n);
    const minted = (await readUint(pool, SEL.shares + encAddr(STRANGER.toString()))) - sharesBefore;
    const pulled = await call(STRANGER, pool, SEL.removeLiquidity + encUint(minted) + encUint(1) + encUint(1) + NO_DEADLINE);
    check(
      e1.ok && flash.ok && flash.quote > 0n && !pulled.execResult.exceptionError,
      `a dust add, then an add of ${flash.quote} and its removal, all in one block`,
      `${e1.why ?? ""} ${flash.why ?? ""} ${revertName(pulled) ?? ""}`
    );

    NOW += 599;
    const e2 = await provideAs(dust2, 10n ** 18n * 100n);
    NOW += 1; // restart
    const e3 = await provideAs(dust2, 10n ** 18n * 100n);
    check(e2.ok && e3.ok, "two more dust adds carry, then restart, the chain", `${e2.why ?? ""} ${e3.why ?? ""}`);
    const bound = await readUint(pool, SEL.reserveQuoteForSizeBound);
    const spot = await readUint(pool, SEL.reserveQuote);
    const dustTotal = e1.quote + e2.quote + e3.quote;
    check(
      spot - bound <= dustTotal * 2n,
      `the restart is not throttled by the withdrawn tranche (spot ${spot}, bound ${bound}, dust ${dustTotal})`,
      `the bound sits ${spot - bound} under spot; the removed tranche was ${flash.quote}`
    );
  }

  console.log(
    failures === 0
      ? `\nAttested against bytecode compiled by THIS run (solc ${SOLC_VERSION}).\n` +
          "  • The dust firing reverts and leaves the latch armed — BY EXECUTION\n" +
          "    in @ethereumjs/vm, not by reading the guard and believing it.\n" +
          "  • Solana's equivalent rails (MIN_BIGRED_POT_LAMPORTS and the\n" +
          "    `require!(deployed)` in execute_big_red) are asserted BY SOURCE\n" +
          "    only. There is no in-process SVM here.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
