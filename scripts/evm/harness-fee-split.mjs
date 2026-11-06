#!/usr/bin/env node
// Phase 8 attestation — EXECUTE the compiled bytecode in a local EVM and assert
// the fee split mechanically.
//
// ── WHAT THIS IS, AND WHY IT IS NOT A CLAIM ──
// Everything else in this branch checks SOURCE: that constants sum, that a
// mirror matches, that a guard exists. This runs the actual deployed bytecode
// in @ethereumjs/vm — a real EVM — creates a launch, trades against it at both
// ends of the snipe-tax window, drives the curve to graduation, and reads the
// resulting balances. If the Solidity splits the fee differently from what
// fees.ts advertises, this fails.
//
// ── THE VENUE IS PER TOKEN (2026-11-06) ──
// This drove the shared SigmaBondingCurve, which held every market. It now
// drives what replaced it: SigmaLaunchFactory (same 8 constructor args, same
// create entry points, setGoldFactory, graduationQuote), ONE SigmaMarket per
// token (buy / graduate / migrateStalled / claimable / markets / splits, same
// selectors, resolved with factory.marketOf(token) after every create), and
// SigmaMarketLens(factory) for quoteBuy. `claimable` and the ETH a market
// holds are PER MARKET, so every balance and claim below is read on the
// market the trade ran against — never summed across a shared contract.
//
// It deliberately does NOT need a network, a funded key, or an RPC. Those are
// the parts that are blocked on an operator, and pretending otherwise is the
// thing this file exists to avoid. What it cannot attest to: that a deploy to
// chain 4663 succeeds, that gas prices there are what anyone expects, or that
// the paymaster covers anything. Those remain blocked-on-you.
//
// Usage: node scripts/evm/harness-fee-split.mjs

import fs from "node:fs";
import path from "node:path";

import { VM } from "@ethereumjs/vm";
import { Chain, Common, Hardfork } from "@ethereumjs/common";
import { Account, Address, bytesToHex, hexToBytes } from "@ethereumjs/util";
import { keccak256 } from "ethereum-cryptography/keccak.js";
import { stripComments } from "../lib/strip-comments.mjs";
import { utf8ToBytes } from "ethereum-cryptography/utils.js";

// The attestation root lives in one place — see scripts/evm/attest.mjs. It
// compiles from source and refuses on any drift AT IMPORT TIME, so nothing
// below this line can run against bytecode this run did not build.
import { ROOT, SOLC_VERSION, artifact } from "./attest.mjs";

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

/* ── minimal ABI encoding (no ethers/viem in the VM path) ─────────────── */
const selector = (sigHash) => sigHash; // precomputed below
const pad32 = (hex) => hex.replace(/^0x/, "").padStart(64, "0");
const encUint = (v) => pad32(BigInt(v).toString(16));
const encAddr = (a) => pad32(a.replace(/^0x/, "").toLowerCase());

// Function selectors, computed rather than hardcoded — a hand-copied selector
// that silently calls the wrong function is exactly the class of error a
// harness is supposed to catch, not introduce.
/** wei -> a readable ETH string, so a message cannot outlive its constant. */
const formatWei = (w) => `${Number(w) / 1e18} ETH`;

const sel = (sig) => bytesToHex(keccak256(utf8ToBytes(sig))).slice(0, 10);

// The referrer word every buy below passes. It is RETIRED AND IGNORED by the
// curve: the partner is the team wallet in the market's split, written in the
// create, and nothing a trader passes reaches _routeFee. address(0) is what
// every current caller passes; any other word would change nothing.
//
// What the first market below measures is the ALL-DEV split (0 / 70 / 0): the
// creator leg whole to the creator, lp 20/130, treasury 40/130 — the figures
// this file has measured since before the referral was a leg at all. The
// "SPLIT" section further down creates a 10 / 20 / 40 market and measures all
// three shares BY EXECUTION.
//
// ⚠️ THIS USED TO SAY THE SLICE FOLDED INTO THE TREASURY LEG, AND THAT THE
// MEASURED SPLIT WAS 60/20/50. That was the implemented behaviour and it was
// the defect. Then it said the 10 bps folded back into the CREATOR's leg
// (60 + 10 = 70) when no team wallet was named. The fee-split pivot
// (docs/fee-split-pivot-2026-10-11.md §6.6) retired the 10 as a constant: the
// leg is the single gross 70 and the team share is whatever the creator fixed
// per launch. Sigma takes exactly its constant 40 whatever the split says.
const NO_REFERRER = encAddr("0x0000000000000000000000000000000000000000");
// Review 2026-11-01 (EVM-5): every trade takes a deadline.
const NO_DEADLINE = encUint((1n << 256n) - 1n);

const SEL = {
  // ⚠️ TEN PARAMETERS SINCE THE FEE-SPLIT PIVOT, AND ONE CREATE. The selector
  // is a hash of the whole signature, so a stale spelling does not "call the
  // create with a missing argument" — it names a function that does not
  // exist, the call hits the fallback and reverts with no data (E3's
  // delaySeconds break taught this file that). `createLaunch` itself is
  // retired, undeployed: every launch is a split launch now.
  createLaunchSplit: sel(
    "createLaunchSplit(string,string,uint32,uint8,address,uint16,uint16,uint16,uint16,uint256)"
  ),
  splits: sel("splits(address)"),
  setGoldFactory: sel("setGoldFactory(address)"),
  buy: sel("buy(address,uint256,address,uint256)"),
  graduate: sel("graduate(address)"),
  claimable: sel("claimable(address)"),
  markets: sel("markets(address)"),
  graduationQuote: sel("graduationQuote()"),
  migrateStalled: sel("migrateStalled(address)"),
  seeded: sel("seeded()"),
  balanceOf: sel("balanceOf(address)"),
  reserveQuote: sel("reserveQuote()"),
  quoteBuy: sel("quoteBuy(address,uint256)"),
  // The factory's registry: token -> its SigmaMarket.
  marketOf: sel("marketOf(address)"),
  isMarket: sel("isMarket(address)"),
};

/** ABI-encode createLaunchSplit(string,string,uint32,uint8,address,uint16,uint16,
 *  uint16,uint16,uint256) — two dynamic head slots followed by EIGHT static ones,
 *  so the dynamic offsets start at 10*32. An offset computed from the old 5*32
 *  would point into the middle of the head and decode garbage lengths. */
/** Selector -> custom-error name, so a check can assert WHICH guard fired.
 *  "it reverted" is not the same claim as "it reverted for the reason this
 *  section is about" — see the NotActive check below. */
const ERR = {
  [sel("NotActive()")]: "NotActive",
  [sel("InsufficientCurveTokens()")]: "InsufficientCurveTokens",
  [sel("UnknownMarket()")]: "UnknownMarket",
  [sel("SlippageExceeded()")]: "SlippageExceeded",
  [sel("TradeTooSmall()")]: "TradeTooSmall",
  [sel("Paused()")]: "Paused",
  [sel("AlreadyGraduated()")]: "AlreadyGraduated",
  [sel("NotAuthorized()")]: "NotAuthorized",
  [sel("TransferFailed()")]: "TransferFailed",
  [sel("ZeroAmount()")]: "ZeroAmount",
  [sel("ZeroAddress()")]: "ZeroAddress",
  [sel("SplitSumMismatch()")]: "SplitSumMismatch",
  [sel("SplitTeamWalletRequired()")]: "SplitTeamWalletRequired",
  [sel("SplitHourInvalid()")]: "SplitHourInvalid",
  [sel("BigRedNothingToRedirect()")]: "BigRedNothingToRedirect",
  [sel("NotAuthority()")]: "NotAuthority",
  [sel("TradingNotOpen()")]: "TradingNotOpen",
  [sel("NotGraduatable()")]: "NotGraduatable",
  [sel("NotStalled()")]: "NotStalled",
};

const revertName = (r) => {
  if (!r.execResult.exceptionError) return null;
  const rv = bytesToHex(r.execResult.returnValue ?? new Uint8Array());
  return ERR[rv.slice(0, 10)] ?? `unknown(${rv.slice(0, 10) || "no data"})`;
};

const NO_GOLD_HOUR = 255;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function encodeCreateLaunchSplit(name, symbol, split) {
  const {
    delaySeconds = 0,
    hourUtc = NO_GOLD_HOUR,
    teamWallet = ZERO_ADDRESS,
    teamBps = 0,
    devBps = 70,
    holdersBps = 0,
    buybackBps = 0,
    autoTriggerMcap = 0,
  } = split;
  const nameBytes = Buffer.from(name, "utf8");
  const symBytes = Buffer.from(symbol, "utf8");
  // two dynamic offsets + delay + hour + wallet + team + dev + holders + buyback + trigger
  const HEAD = 10 * 32;
  const nameOff = HEAD;
  const symOff = HEAD + 32 + Math.ceil(nameBytes.length / 32) * 32;
  const enc = (b) =>
    encUint(b.length) + Buffer.concat([b, Buffer.alloc((32 - (b.length % 32)) % 32)]).toString("hex");
  return (
    SEL.createLaunchSplit +
    encUint(nameOff) +
    encUint(symOff) +
    encUint(delaySeconds) +
    encUint(hourUtc) +
    encAddr(teamWallet) +
    encUint(teamBps) +
    encUint(devBps) +
    encUint(holdersBps) +
    encUint(buybackBps) +
    encUint(autoTriggerMcap) +
    enc(nameBytes) +
    enc(symBytes)
  );
}

/** The all-dev launch (0 / 70 / 0, no hour): what every pre-pivot call site of
 *  this file created, spelled as a split. Kept so those sites read as what
 *  they measure — a market whose creator keeps the whole leg. */
function encodeCreateLaunch(name, symbol, buybackBps, autoTriggerMcap, delaySeconds = 0) {
  return encodeCreateLaunchSplit(name, symbol, { delaySeconds, buybackBps, autoTriggerMcap });
}

// ⚠️ THE "0x0" FALLBACK WAS DEAD CODE IN EVERY DECODER. bytesToHex returns the
// TRUTHY "0x" for empty returndata, so `|| "0x0"` never applied and BigInt("0x")
// threw — a missing selector crashed the run with a SyntaxError instead of
// failing a named check. harness-bigred-latch's readUint already returns 0n for
// empty data for exactly this reason: a harness exists to say WHAT is wrong,
// and a stack trace says only "something".
const toBig = (bytes) => {
  const hex = bytesToHex(bytes ?? new Uint8Array());
  return hex === "0x" ? 0n : BigInt(hex);
};

async function main() {
  // Chain id 31337 (a step-1 chain), not Mainnet's 1. The curve derives its
  // snipe-tax tier length from block.chainid (snipeTaxStep: 12 s on Ethereum,
  // 2 s on Base, 1 s elsewhere), and every timing check below models the
  // 1-second schedule — 9900 >> t at t = 0, 1, 2, … — that Solana also uses.
  // The 12 s and 2 s steps are exercised in test/evm/ParityFixes.t.sol.
  const common = Common.custom(
    { chainId: 31337n, networkId: 31337n },
    { baseChain: Chain.Mainnet, hardfork: Hardfork.Shanghai }
  );
  const vm = await VM.create({ common });

  const DEPLOYER = Address.fromString("0x1000000000000000000000000000000000000001");
  const TREASURY = Address.fromString("0x2000000000000000000000000000000000000002");
  const BUYER = Address.fromString("0x3000000000000000000000000000000000000003");

  const fund = async (addr, wei) =>
    vm.stateManager.putAccount(addr, new Account(0n, wei));
  await fund(DEPLOYER, 10n ** 24n);
  await fund(BUYER, 10n ** 24n); // 1,000,000 ETH — enough to buy out the curve
  await fund(TREASURY, 0n);

  const factoryArt = artifact("SigmaLaunchFactory");
  const lensArt = artifact("SigmaMarketLens");

  // The pool factory has to exist BEFORE the launch factory, because it stores it
  // as an immutable. It is what makes `migrateStalled` — the permissionless
  // exit for lpReservedQuote — possible without accepting a pool address from
  // the caller.
  const factoryDeploy = await vm.evm.runCall({
    caller: DEPLOYER,
    to: undefined,
    data: hexToBytes(artifact("SigmaPoolFactory").bytecode),
    gasLimit: 30_000_000n,
    value: 0n,
  });
  if (factoryDeploy.execResult.exceptionError) {
    console.error("pool factory deploy failed:", factoryDeploy.execResult.exceptionError);
    process.exit(1);
  }
  const poolFactory = factoryDeploy.createdAddress.toString();

  // Constructor: (authority, treasury, initVirtualQuote, minBuyQuote,
  //               graduationFeeBps, snipeTaxToLp)
  // The REAL scale: deploy-launchpad derives it from the 4.2 ETH Pons
  // graduation point as target * 30 / 85. A harness that graduates at 85 ETH
  // is not exercising the curve anyone will deploy.
  const GRADUATION_TARGET_WEI = 4_200_000_000_000_000_000n; // 4.2 ETH, mirrors Pons
  const initVirtualQuote = (GRADUATION_TARGET_WEI * 30n) / 85n;
  // Sized to the 4.2 ETH curve. 10 ETH a buy was for the old 85 ETH scale;
  // against this one a single buy overshoots graduation and the run stops
  // exercising the path it is meant to measure.
  const GRAD_BUY = 10n ** 18n / 2n; // 0.5 ETH
  const ctorArgs =
    encAddr(DEPLOYER.toString()) +
    encAddr(TREASURY.toString()) +
    encUint(initVirtualQuote) +
    encUint(10n ** 15n) + // minBuy 0.001
    encUint(0) +
    encUint(0) + // snipeTaxToLp = false -> tax to treasury, keeps this test's maths readable
    encAddr("0x0000000000000000000000000000000000000000") + // no Big Red factory
    encAddr(poolFactory); // pool factory — see migrateStalled

  // The SAME eight constructor arguments the shared curve took, in its order.
  console.log("\n── Deploying SigmaLaunchFactory + SigmaMarketLens into a local EVM ──");
  const deploy = await vm.evm.runCall({
    caller: DEPLOYER,
    to: undefined,
    data: hexToBytes(factoryArt.bytecode + ctorArgs),
    gasLimit: 30_000_000n,
    value: 0n,
  });
  if (deploy.execResult.exceptionError) {
    console.error("deploy failed:", deploy.execResult.exceptionError);
    process.exit(1);
  }
  const factory = deploy.createdAddress;
  check(!!factory, `factory deployed at ${factory?.toString()}`);
  const lensDeploy = await vm.evm.runCall({
    caller: DEPLOYER,
    to: undefined,
    data: hexToBytes(lensArt.bytecode + encAddr(factory.toString())),
    gasLimit: 30_000_000n,
    value: 0n,
  });
  if (lensDeploy.execResult.exceptionError) {
    console.error("lens deploy failed:", lensDeploy.execResult.exceptionError);
    process.exit(1);
  }
  const lens = lensDeploy.createdAddress;

  // A block whose timestamp we control. Without this every call sits at t=0 and
  // the snipe tax is stuck at 99%, so the graduation path could never be
  // exercised at a realistic price — the tax would eat 99% of every buy.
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

  const call = async (from, to, dataHex, value = 0n, timestamp = 0) => {
    const r = await vm.evm.runCall({
      caller: from,
      to,
      data: hexToBytes(dataHex),
      gasLimit: 30_000_000n,
      value,
      block: blockAt(timestamp),
    });
    return r;
  };

  // A create goes to the FACTORY and returns the token; the market that trades
  // it is resolved from the factory's registry, the one trust root for "is
  // this a Sigma market". A token the registry does not know resolves to
  // address(0), which every caller below refuses rather than trading against.
  const marketOf = async (tk, timestamp = 0) => {
    const r = await call(DEPLOYER, factory, SEL.marketOf + encAddr(tk), 0n, timestamp);
    const a = "0x" + bytesToHex(r.execResult.returnValue ?? new Uint8Array()).slice(-40);
    return /^0x0{40}$/.test(a) || a.length !== 42 ? null : Address.fromString(a);
  };
  const createOn = async (dataHex, timestamp = 0) => {
    const r = await call(DEPLOYER, factory, dataHex, 0n, timestamp);
    if (r.execResult.exceptionError) return { r, token: null, market: null };
    const tk = "0x" + bytesToHex(r.execResult.returnValue).slice(-40);
    return { r, token: tk, market: await marketOf(tk, timestamp) };
  };

  console.log("\n── Creating a launch (all-dev split, no Big Red) ──");
  const created = await call(
    DEPLOYER,
    factory,
    // No Big Red: the factory is address(0) in this harness, and asking for a
    // vault would (correctly) revert. The all-dev split: the creator keeps the
    // whole leg, which is what this first section measures.
    encodeCreateLaunch("Harness", "HARN", 0, 0)
  );
  if (created.execResult.exceptionError) {
    console.error("createLaunchSplit reverted:", revertName(created));
    process.exit(1);
  }
  const token = "0x" + bytesToHex(created.execResult.returnValue).slice(-40);
  check(/^0x[0-9a-f]{40}$/.test(token), `token deployed at ${token}`);
  const market = await marketOf(token);
  if (!market) {
    console.error("factory.marketOf(token) is address(0) right after the create");
    process.exit(1);
  }
  check(
    toBig((await call(DEPLOYER, factory, SEL.isMarket + encAddr(market.toString()))).execResult.returnValue) === 1n,
    `and the factory registers its own market at ${market.toString()}`
  );

  // The snipe tax decays over 3 SECONDS of block time. The VM's block timestamp
  // does not advance between runCall()s, so every buy here lands in the t=0
  // bucket at 99%. That would swamp the split we are measuring, so the tax is
  // routed to the treasury (snipeTaxToLp=false) and accounted for explicitly
  // below rather than pretended away.
  console.log("\n── Buying, and measuring where the fee actually went ──");
  const BUY = 10n ** 18n; // 1 ETH
  const bought = await call(BUYER, market, SEL.buy + encAddr(token) + encUint(1) + NO_REFERRER + NO_DEADLINE, BUY);
  check(!bought.execResult.exceptionError, `buy of 1 ETH succeeded${bought.execResult.exceptionError ? ` (${bought.execResult.exceptionError})` : ""}`);

  // PER MARKET: a claim accrued on one market lives on that market's contract
  // only, so the market is named on every read.
  const readClaimable = async (who, mkt = market) => {
    const r = await call(DEPLOYER, mkt, SEL.claimable + encAddr(who));
    return toBig(r.execResult.returnValue);
  };

  const creatorOwed = await readClaimable(DEPLOYER.toString());
  const treasuryOwed = await readClaimable(TREASURY.toString());

  // With the snipe tax at 99%: afterTax = 0.01 ETH, fee = 1.30% of that.
  // The treasury leg is the REMAINDER — the contract computes creator, lp and
  // referral and hands treasury what is left. Only `expectedCreator` is pinned
  // to constants here; treasury is derived by subtraction below, so it tracks
  // the contract rather than restating it, and a wrong creator figure cannot be
  // masked by a compensating treasury constant — there isn't one.
  //
  // ⚠️ THE CREATOR LEG IS THE GROSS 70, ONE FLOOR, AND THIS MARKET IS ALL-DEV.
  // _routeFee floors the leg from the fee once (`fee × 70 / 130`), then cuts
  // team and holders as shares OF THAT LEG and gives the dev the remainder. On
  // a 0 / 70 / 0 split both shares are zero, so the creator is credited the
  // whole leg. This read `(fee * 60n) / 130n + (fee * 10n) / 130n` — the
  // §1.6 spelling, two floors for a 60 constant plus a 10 bps slice constant
  // — and before that `(fee * 60n) / 130n` alone, the retired fold that sent
  // the unnamed slice to the treasury REMAINDER and made the protocol leg
  // 50/130. The pivot retired the slice constant; the leg is one number.
  const afterTax = BUY - (BUY * 9900n) / 10000n;
  const fee = (afterTax * 130n) / 10000n;
  const expectedCreator = (fee * 70n) / 130n;
  const expectedLp = (fee * 20n) / 130n;
  const expectedTreasuryFromFee = fee - expectedCreator - expectedLp;
  const snipeTax = BUY - afterTax;

  check(
    creatorOwed === expectedCreator,
    `creator credited exactly the gross 70/130 of the fee — the whole leg on an all-dev split (${creatorOwed} wei)`,
    `expected ${expectedCreator}`
  );
  // ⚠️ THE LP-RESERVE RULE, ASSERTED BY EXECUTION.
  // During bonding ONLY the creator is paid. The LP leg and the protocol leg
  // are HELD in the market, so the treasury's claimable must contain the snipe
  // tax and NOTHING from the fee itself. If a future change starts crediting
  // the treasury per-trade again, this is the check that fails.
  check(
    treasuryOwed === snipeTax,
    `treasury holds ONLY the snipe tax during bonding (${treasuryOwed} wei)`,
    `expected ${snipeTax} — a larger value means the protocol leg was paid early`
  );
  check(
    expectedTreasuryFromFee > 0n && treasuryOwed - snipeTax === 0n,
    "the protocol leg is withheld, not credited, while the curve is live"
  );
  check(
    creatorOwed + expectedTreasuryFromFee + expectedLp === fee,
    "the three FUNDED legs still sum to exactly the fee — nothing stranded or double-paid"
  );

  // ⚠️ READ THE RESERVES FROM CHAIN, not from our own arithmetic.
  // expectedLp was computed here and compared only against itself, so deleting
  // the LP accrual from the contract entirely would have passed every check
  // above. The market struct is all static-width fields, so its ABI-encoded
  // return can be sliced by field index: lpFeeReserve is 7, protocolFeeReserve
  // is 8.
  const readMarketField = async (idx) => {
    const r = await call(DEPLOYER, market, SEL.markets + encAddr(token), 0n, 100);
    const hex = bytesToHex(r.execResult.returnValue).slice(2);
    return BigInt("0x" + hex.slice(idx * 64, (idx + 1) * 64));
  };
  const onChainLp = await readMarketField(7);
  const onChainProtocol = await readMarketField(8);
  check(
    onChainLp === expectedLp,
    `the LP leg is HELD on chain at exactly 20/130 of the fee (${onChainLp} wei)`,
    `expected ${expectedLp}`
  );
  // ⚠️ 40/130, NOT 50/130. The message once said "its own 40 plus the 10 the
  // folded referral hands it", which described a retired fold: an unnamed
  // slice used to land in this remainder. Nothing does now — the split divides
  // the CREATOR leg and the treasury is `fee - creatorLeg - lpCut` whatever the
  // split says. This is the on-chain check that holds it: the remainder cannot
  // quietly grow by a share that belongs to someone else.
  check(
    onChainProtocol === expectedTreasuryFromFee,
    `the protocol leg is HELD on chain at exactly 40/130 — Sigma's own 40, which the split never touches (${onChainProtocol} wei)`,
    `expected ${expectedTreasuryFromFee}`
  );
  // An INDEPENDENT 40, not derived from the three constants above, so a drift
  // that moved contract and harness together would still be caught. Bounded
  // rather than equal because the remainder also absorbs the floor dust of the
  // three computed legs — at most one wei each, where the retired 50/130 fold
  // would put it 10 bps of the fee out.
  const protocolFloor = (fee * 40n) / 130n;
  check(
    onChainProtocol >= protocolFloor && onChainProtocol <= protocolFloor + 3n,
    `and that remainder IS 40/130 plus floor dust, not 50/130 (${onChainProtocol} vs ${protocolFloor})`,
    `a remainder near ${(fee * 50n) / 130n} means a leg folded into Sigma's share`
  );
  check(
    onChainLp > 0n && onChainProtocol > 0n,
    "both held reserves are non-zero, so the equality checks above are not vacuous"
  );

  console.log("\n── Solvency: the contract holds everything it owes ──");
  const acct = await vm.stateManager.getAccount(market);
  const held = acct?.balance ?? 0n;
  check(
    held === BUY,
    `the market holds every wei sent to it (${held} of ${BUY})`,
    `a shortfall here means ETH left without a transfer we accounted for`
  );
  // The shared curve held everything in one place; the factory must not have
  // become a second, unaccounted place. Every wei the buy sent is on the
  // market (above) and none of it on the factory or the lens.
  const factoryHeld = (await vm.stateManager.getAccount(factory))?.balance ?? 0n;
  const lensHeld = (await vm.stateManager.getAccount(lens))?.balance ?? 0n;
  check(
    factoryHeld === 0n && lensHeld === 0n,
    `and neither the factory nor the lens holds any of it (${factoryHeld} / ${lensHeld} wei)`
  );
  check(
    held >= creatorOwed + treasuryOwed + expectedLp,
    "balance covers creator + treasury + the accrued LP reserve"
  );

  console.log("\n── Driving the curve to GRADUATION (snipe window left behind) ──");
  const readUint = async (to, dataHex) => {
    const r = await call(DEPLOYER, to, dataHex, 0n, 100);
    return toBig(r.execResult.returnValue);
  };
  // The graduation point is the factory's (every native market it creates
  // shares it); the market sells out at exactly that raise.
  const gradTarget = await readUint(factory, SEL.graduationQuote);
  check(
    gradTarget === (initVirtualQuote * 85n) / 30n,
    `graduationQuote is initVirtualQuote * 85/30 (${gradTarget} wei)`
  );

  // t = 100s: past SNIPE_TAX_WINDOW, so the tax is 0 and these are ordinary
  // buys. This is the path a real market spends its whole life on.
  // ⚠️ TRACK GRADUATION INSIDE THE LOOP. A previous version re-called
  // graduate() AFTER the loop and read its success as "did it graduate" — but
  // the loop breaks on the first SUCCESSFUL graduate(), so the retry always
  // reverted AlreadyGraduated and the flag read false. Every check below it
  // then passed vacuously, which is exactly the failure a gate must not have.
  let buys = 0;
  let graduated = false;
  // ⚠️ SNAPSHOT THE HELD LEGS IMMEDIATELY BEFORE graduate().
  // The LP reserve's RELEASE was never read back from chain: the only assertion
  // on the seeded pool was `reserve > 0n`. Changing graduate() to
  // `m.lpReservedQuote = raised - gradFee` — dropping the accrued LP leg
  // entirely, while the line above still zeroes m.lpFeeReserve — destroys the
  // whole 0.20% leg every trader paid, and every check in this file stayed
  // green. "Greater than zero" is not an accounting assertion.
  let raisedAtGraduation = 0n;
  let lpAtGraduation = 0n;
  let protocolAtGraduation = 0n;
  let treasuryBeforeGraduation = 0n;
  for (let i = 0; i < 40; i++) {
    const r = await call(BUYER, market, SEL.buy + encAddr(token) + encUint(1) + NO_REFERRER + NO_DEADLINE, GRAD_BUY, 100);
    if (r.execResult.exceptionError) break;
    buys += 1;
    const beforeRaised = await readMarketField(4); // realQuoteReserves
    const beforeLp = await readMarketField(7); // lpFeeReserve
    // ⚠️ THE PROTOCOL LEG WAS THE ONE HELD LEG NOBODY SNAPSHOTTED. The LP leg
    // is captured here and asserted EXACTLY below; the protocol leg had only an
    // unbounded `finalTreasury > treasuryOwed` after the fact, so releasing any
    // nonzero fraction of it passed.
    const beforeProtocol = await readMarketField(8); // protocolFeeReserve
    const treasuryBeforeGrad = await readClaimable(TREASURY.toString());
    const grad = await call(DEPLOYER, market, SEL.graduate + encAddr(token), 0n, 100);
    if (!grad.execResult.exceptionError) {
      graduated = true;
      raisedAtGraduation = beforeRaised;
      lpAtGraduation = beforeLp;
      protocolAtGraduation = beforeProtocol;
      treasuryBeforeGraduation = treasuryBeforeGrad;
      break;
    }
  }
  if (graduated) {
    // graduationFeeBps is 0 in this harness, so lpQuote == raised + accruedLp.
    const expectedSeed = raisedAtGraduation + lpAtGraduation;
    const lpReservedQuote = await readMarketField(9);
    check(lpAtGraduation > 0n, `the LP leg had actually accrued (${lpAtGraduation} wei)`);
    check(
      lpReservedQuote === expectedSeed,
      `graduate() folds the accrued LP leg into the seed EXACTLY (${lpReservedQuote} == ${raisedAtGraduation} raised + ${lpAtGraduation} LP)`,
      `expected ${expectedSeed}`
    );
    check(
      (await readMarketField(7)) === 0n,
      "and zeroes lpFeeReserve, so the leg is moved rather than duplicated"
    );
    // ⚠️ AND THE PROTOCOL LEG, TO THE WEI. The release used to be checked only
    // as `finalTreasury > treasuryOwed` — an inequality with no upper bound, so
    // `claimable[treasury] += gradFee + heldProtocol / 2` released HALF the
    // held leg and passed. graduationFeeBps is 0 in this harness, so the whole
    // jump must be the held protocol leg and nothing else.
    check(
      protocolAtGraduation > 0n,
      `the protocol leg had actually accrued (${protocolAtGraduation} wei)`
    );
    const treasuryAfterGrad = await readClaimable(TREASURY.toString());
    const released = treasuryAfterGrad - treasuryBeforeGraduation;
    check(
      released === protocolAtGraduation,
      `graduate() releases the held protocol leg EXACTLY (${released} == ${protocolAtGraduation})`,
      `treasury ${treasuryBeforeGraduation} -> ${treasuryAfterGrad}`
    );
    check(
      (await readMarketField(8)) === 0n,
      "and zeroes protocolFeeReserve, so it is moved rather than duplicated"
    );
  }
  check(
    graduated || buys > 0,
    `curve traded ${buys} times of ${formatWei(GRAD_BUY)} each at zero snipe tax`
  );

  // Whether it graduated on this buy or the previous one, the invariant that
  // matters is the same: once graduated, the curve is finalized and refuses
  // further trades.
  const afterGrad = await call(BUYER, market, SEL.buy + encAddr(token) + encUint(1) + NO_REFERRER + NO_DEADLINE, 10n ** 18n, 100);
  // ⚠️ THE REASON, NOT MERELY "it reverted". The message names NotActive and the
  // check tested only that SOMETHING threw — and by this point the curve is also
  // out of tokens, so deleting the `graduated || finalized` guard from buy()
  // still reverts, with InsufficientCurveTokens. The guard the sentence is about
  // could be removed with this green.
  check(
    revertName(afterGrad) === "NotActive",
    "a graduated market REFUSES further curve buys — NotActive, the graduation guard itself",
    `got ${revertName(afterGrad) ?? "it succeeded"}`
  );

  const finalCurveBal = (await vm.stateManager.getAccount(market))?.balance ?? 0n;
  const finalCreator = await readClaimable(DEPLOYER.toString());
  const finalTreasury = await readClaimable(TREASURY.toString());
  // ⚠️ `>=` AGAINST A BALANCE THAT DWARFS THE CLAIMS IS NOT A SOLVENCY TEST.
  // After graduation the curve still holds the whole LP reserve, so the
  // inequality has enormous slack: crediting the ENTIRE RAISE to the treasury
  // on top of the graduation fee kept it green. Compare the claims against what
  // is actually claimable rather than against everything the contract holds.
  // markets(token) returns the Market tuple; lpReservedQuote is word 9
  // (token, creator, virtualQuote, virtualToken, realQuoteReserves,
  //  realTokenReserves, lpReservedTokens, lpFeeReserve, protocolFeeReserve,
  //  lpReservedQuote, …).
  const marketWord = async (i) => {
    const r = await call(DEPLOYER, market, SEL.markets + encAddr(token), 0n, 100);
    const hex = bytesToHex(r.execResult.returnValue).replace(/^0x/, "");
    return BigInt(`0x${hex.slice(i * 64, (i + 1) * 64) || "0"}`);
  };
  const lpReserved = await marketWord(9);
  check(
    finalCurveBal >= finalCreator + finalTreasury,
    `after graduation the contract still covers every claim (${finalCurveBal} wei held)`
  );
  check(
    finalCreator + finalTreasury + lpReserved <= finalCurveBal,
    `and the claims PLUS the LP reserve fit inside it — no leg is double-counted ` +
      `(${finalCreator} + ${finalTreasury} + ${lpReserved} <= ${finalCurveBal})`
  );
  // The raise itself must be in the LP reserve, not in anyone's claim balance.
  check(
    finalTreasury < lpReserved,
    `and the treasury's claim is far under the reserve — the raise is NOT credited to it ` +
      `(${finalTreasury} vs ${lpReserved})`
  );
  check(
    finalCreator > creatorOwed,
    "the creator's claim GREW across the run — the 0.70% leg is paid on every buy"
  );
  // The other half of the rule: what was withheld is RELEASED at graduation.
  check(
    graduated ? finalTreasury > treasuryOwed : true,
    graduated
      ? `the treasury's claim jumped at graduation — the held protocol leg was released (${finalTreasury} wei)`
      : "market did not graduate in this run; release check skipped"
  );
  check(
    graduated,
    "the market actually graduated (so the release check above was not vacuous)"
  );

  console.log("\n── The Solana split, asserted against the Rust source ──");
  const rust = fs.readFileSync(
    path.join(ROOT, "programs/sigma-launchpad/src/constants.rs"),
    "utf8"
  );
  const rc = (n) => Number(rust.match(new RegExp(`pub const ${n}: u16 = (\\d+)`))?.[1]);
  check(rc("CREATOR_FEE_BPS") === 50, `Solana creator 0.50% (${rc("CREATOR_FEE_BPS")} bps)`);
  // BOTH graduation points, in the one place that reports what was executed and
  // what was not. The EVM one is asserted from the chain above; this one is read
  // out of the Rust, and the footer says which is which.
  {
    const expr = rust.match(/GRADUATION_SOL_THRESHOLD: u64 = ([^;]+);/)?.[1] ?? "";
    const lamports = expr ? Number(Function(`"use strict";return (${expr.replace(/_/g, "")})`)()) : -1;
    check(
      lamports === 85 * 1_000_000_000,
      `Solana graduates at 85 SOL (${lamports} lamports) — Pump.fun's point, BY SOURCE`
    );
  }
  check(rc("REFERRAL_FEE_BPS") === 10, `Solana referral 0.10% (${rc("REFERRAL_FEE_BPS")} bps)`);
  check(rc("LP_FEE_BPS") === 20, `Solana LP 0.20% (${rc("LP_FEE_BPS")} bps)`);
  check(rc("TREASURY_FEE_BPS") === 60, `Solana treasury 0.60% (${rc("TREASURY_FEE_BPS")} bps)`);
  // ⚠️ THREE LEGS, NOT FOUR, AND THE TREASURY IS 60 NOT 50.
  // REFERRAL_FEE_BPS is a SLICE OF CREATOR_FEE_BPS (§1.6), so adding it beside
  // the creator counts the same 10 bps twice and totals 140. constants.rs makes
  // exactly this sum a compile-time assert — CREATOR + LP + TREASURY ==
  // TRADE_FEE_BPS — and this check mirrors it rather than inventing a second
  // shape the program never asserts. The treasury's 60 is the honest figure it
  // has always collected: the old pairing of a 50 treasury with a referral leg
  // beside the creator only balanced because the referral was being taken out
  // of Sigma's share instead of the creator's.
  check(
    rc("CREATOR_FEE_BPS") + rc("LP_FEE_BPS") + rc("TREASURY_FEE_BPS") === 130,
    "Solana's three legs sum to 1.30% — the referral is a slice of the creator, not a fourth leg"
  );
  check(
    rc("REFERRAL_FEE_BPS") < rc("CREATOR_FEE_BPS"),
    `and the referral slice fits inside the creator leg (${rc("REFERRAL_FEE_BPS")} < ${rc("CREATOR_FEE_BPS")} bps)`
  );

  // ── THE CLIFF, which is a DIFFERENT EVENT from graduation ──
  // Graduation hands the curve off to the pool. The cliff is a $15M market cap
  // reached (if ever) long after, and it only changes the SCHEDULE. Asserted
  // against sigma-dex's own constants, because that is the program that charges
  // it — fees.ts mirroring the right numbers proves nothing about the chain.
  console.log("\n── The Solana CLIFF schedule (post-graduation, $15M+) ──");
  const dex = fs.readFileSync(
    path.join(ROOT, "programs/sigma-dex/src/constants.rs"),
    "utf8"
  );
  const dc = (n) => Number(dex.match(new RegExp(`pub const ${n}: u16 = (\\d+)`))?.[1]);
  check(dc("LARGE_FEE_BPS") === 30, `cliff total 0.30% (${dc("LARGE_FEE_BPS")} bps)`);
  check(dc("LARGE_CREATOR_FEE_BPS") === 5, `cliff creator 0.05% (${dc("LARGE_CREATOR_FEE_BPS")} bps)`);
  check(dc("LARGE_HOUSE_FEE_BPS") === 5, `cliff protocol 0.05% (${dc("LARGE_HOUSE_FEE_BPS")} bps)`);
  check(dc("LARGE_LP_FEE_BPS") === 20, `cliff LP 0.20% (${dc("LARGE_LP_FEE_BPS")} bps)`);
  check(
    dc("LARGE_CREATOR_FEE_BPS") + dc("LARGE_REFERRAL_FEE_BPS") + dc("LARGE_HOUSE_FEE_BPS") + dc("LARGE_LP_FEE_BPS") ===
      dc("LARGE_FEE_BPS"),
    "cliff legs sum to the cliff total"
  );

  // Robinhood has NO cliff. Asserting its absence matters as much as asserting
  // the Solana one's presence — a cliff quoted on a chain whose pool charges one
  // flat rate is a number the contract will not honour.
  // ⚠️ THE SHARED STRIPPER. This carried its own one-line comment pass —
  // `.replace(/(^|[^:])\/\/[^\n]*/g, "$1")` — which handles no block comments
  // at all, so a `/* … */` around a second fee schedule hid it from every net
  // below. Same inline copy scripts/lib/strip-comments.mjs exists to replace,
  // and the same one already removed from verify-curve-parity.
  const evmPool = stripComments(
    fs.readFileSync(path.join(ROOT, "contracts/evm/SigmaPool.sol"), "utf8"),
    ".sol"
  );
  // Read the pool's ACTUAL fee constants. Grepping for three words proved only
  // that nobody used the word "cliff" — a second tier under any other name
  // would have passed.
  const pc = (n) => Number(evmPool.match(new RegExp(`uint16 public constant ${n} = (\\d+)`))?.[1]);
  // 1.30%, matching the curve's TRADE_FEE_BPS rather than sitting 5 bps under
  // it. The settled split this venue declares, which the three-term sum below
  // pins: creator 70 bps, LP 20 bps, house 40 bps — 130 bps in total. The
  // creator's 70 is the GROSS leg the launch's split divides (team / dev /
  // holders, locked at creation); nothing is carved out of Sigma's leg:
  // HOUSE_FEE_BPS is 40 on both sides of graduation. So the total is identical
  // before and after graduation, a trader pays the same rate either side — and
  // this pin is what stops the pool's total drifting back apart from the curve's.
  check(pc("SWAP_FEE_BPS") === 130, `Robinhood pool charges 1.30% (${pc("SWAP_FEE_BPS")} bps)`);
  // THREE legs: 70 + 20 + 40. It was four while the partner's 10 bps was its
  // own REFERRAL_FEE_BPS constant beside a 60; the fee-split pivot made the
  // partner's share a per-launch ratio of the 70, so there is no fourth term —
  // and a REFERRAL_FEE_BPS reappearing here is the retired model returning.
  check(
    pc("CREATOR_FEE_BPS") + pc("LP_FEE_BPS") + pc("HOUSE_FEE_BPS") === pc("SWAP_FEE_BPS"),
    "and its legs sum to that total"
  );
  check(pc("CREATOR_FEE_BPS") === 70, `the creator leg is the gross 70 (${pc("CREATOR_FEE_BPS")} bps)`);
  check(
    !/REFERRAL_FEE_BPS/.test(evmPool),
    "and the retired REFERRAL_FEE_BPS does not appear in the pool at all"
  );
  // ⚠️ AND THE CHARGE ITSELF, PINNED. The sum above pins the declared legs to
  // the declared total, and a second schedule declared BESIDE them leaves both
  // untouched — so the backstop the comment below named could not catch the
  // schedule it was named for. Every statement that computes a swap fee must
  // compute it from SWAP_FEE_BPS over BPS_DENOMINATOR, and nothing else.
  // Since the 2026-11-01 review (EVM-10) every charge goes through ONE helper,
  // _feeUp, which rounds UP at the same rate; so the statements must call it,
  // and its body must be SWAP_FEE_BPS over BPS_DENOMINATOR and nothing else.
  const feeStatements = [...evmPool.matchAll(/\bfee = ([^;]*);/g)].map((m) => m[1].trim());
  const feeUpBody = (evmPool.match(/function _feeUp\(uint256 amount\) private pure returns \(uint256\) \{\s*return ([^;]*);\s*\}/) ?? [])[1];
  check(
    feeUpBody === "(amount * SWAP_FEE_BPS + BPS_DENOMINATOR - 1) / BPS_DENOMINATOR",
    "the pool's one fee helper is SWAP_FEE_BPS over BPS_DENOMINATOR, rounded up — nothing else",
    String(feeUpBody)
  );
  check(
    feeStatements.length >= 2 &&
      feeStatements.every((rhs) => /^_feeUp\(\w+(?:\.\w+)?\)$/.test(rhs)),
    `every swap fee is computed from SWAP_FEE_BPS alone (${feeStatements.length} fee statement(s))`,
    JSON.stringify(feeStatements)
  );
  // ⚠️ AND THE SPLIT. The charge is pinned above; how it is ROUTED was not, and
  // the closure report named the leg-sum as the backstop for a second schedule.
  // It cannot be one: it reads four constant names and is arithmetically blind
  // to `_routeFee` returning a different LP cut behind a depth test. The legs are
  // pinned statement by statement. Exact on purpose: a reformat fails loudly
  // here, which is cheaper than a second schedule passing.
  //
  // THE BODY UNDER THE PIVOT (docs/fee-split-pivot-2026-10-11.md §6.6): the
  // leg floored from the fee ONCE, lp floored, house the remainder of the FEE;
  // then team and holders floored as shares OF THE LEG from the split the swap
  // resolved, dev the remainder of the LEG; four credits — the team wallet, the
  // Gold token, the dev recipient, house — and one accumulator site. There are
  // two branches, the `> 0` credit guards, and neither reads a rate: a branch
  // that SELECTED a bps constant would change these exact statements and fail
  // here. The rates are the three constants and the two shares the caller
  // passed in, and the shares come from `_launchSplit` — the curve's record —
  // never from a swapper's word.
  const routeBody = (
    evmPool.match(
      /function _routeFee\(uint256 fee, address teamWallet, uint16 teamBps, uint16 holdersBps\)\s*private\s*returns \(uint256 lpCut\)\s*\{([\s\S]*?)\n    \}/
    )?.[1] ?? ""
  )
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  check(
    JSON.stringify(routeBody) ===
      JSON.stringify([
        "if (fee == 0) return 0;",
        "uint256 creatorLeg = (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS;",
        "lpCut = (fee * LP_FEE_BPS) / SWAP_FEE_BPS;",
        "uint256 houseCut = fee - creatorLeg - lpCut;",
        "uint256 teamCut = (creatorLeg * teamBps) / CREATOR_FEE_BPS;",
        "uint256 holdersCut = (creatorLeg * holdersBps) / CREATOR_FEE_BPS;",
        "uint256 devCut = creatorLeg - teamCut - holdersCut;",
        "if (teamCut > 0) {",
        "claimable[teamWallet] += teamCut;",
        "}",
        "if (holdersCut > 0) {",
        "claimable[goldToken] += holdersCut;",
        "}",
        "claimable[creatorLegRecipient] += devCut;",
        "claimable[treasury] += houseCut;",
        "totalClaimable += creatorLeg + houseCut;",
      ]),
    "and _routeFee divides the fee into the three declared legs, house the remainder, and the leg by the split, dev the remainder — no other rate",
    JSON.stringify(routeBody)
  );
  // ⚠️ ANY VISIBILITY, OR NONE, AND ANY WIDTH. Both declaration nets below
  // required an EXPLICIT keyword and a sized integer, so `uint16 constant
  // DEEP_FEE_RATE = 300;` — Solidity's default, internal — was counted by
  // neither. Declarations are now read at CONTRACT scope (brace depth one, so a
  // function's locals are not mistaken for state), whatever their visibility,
  // mutability or width.
  const scopeDecls = [];
  {
    let depth = 0;
    for (const line of evmPool.split("\n")) {
      const m = depth === 1 && /^\s*u?int\d*\s+((?:(?:public|internal|private|constant|immutable)\s+)*)(\w+)\s*(?:=|;)/.exec(line);
      if (m) scopeDecls.push({ name: m[2], text: line.trim() });
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
    }
  }
  // ⚠️ "UNDER ANY NAME" IS A CLAIM A NAME-BASED NET CANNOT KEEP.
  // This counted `uint16 public constant \w*FEE_BPS` and required 4, then was
  // widened to any type and mutability — but still only to identifiers
  // containing FEE/Fee/fee, while the comment above it claimed it enumerated
  // "every bps-valued constant … whatever it is called". A depth-keyed second
  // schedule spelled `uint16 public constant DEEP_POOL_RATE = 30;` contains no
  // "fee" and passed every net here.
  //
  // Widened to the vocabulary a rate is actually written in, and the claim is
  // narrowed to what a net over NAMES can honestly deliver: any declaration
  // whose name reads like a rate, of any type and mutability. A constant named
  // nothing like a rate is not covered here — the sum check above, which pins
  // the legs to the total, is what catches a schedule that actually charges.
  const feeDecls = scopeDecls
    .filter((d) => /FEE|Fee|fee|BPS|Bps|bps|RATE|Rate|rate|CUT|Cut|cut/.test(d.name))
    .filter((d) => !/DENOMINATOR|Denominator|denominator/.test(d.name))
    .map((d) => d.text);
  // ⚠️ THE DENOMINATOR IS THE SCALE, NOT A RATE. Widening the name vocabulary
  // to catch `…_BPS` immediately caught BPS_DENOMINATOR — 10,000, the divisor
  // every leg is measured against — and reported five schedules where there is
  // one. A net widened without being told what it is looking FOR fails on
  // correct code, which is how a gate teaches the next author to delete it.
  // FOUR since the fee-split pivot: SWAP, CREATOR, LP, HOUSE. It was five with
  // REFERRAL_FEE_BPS; the partner's share is a per-launch ratio of the leg now,
  // read from the curve and never declared here — so a fifth rate-named
  // declaration is either the retired slice returning or the second schedule
  // this check exists to refuse. The split's own shares are not constants.
  check(
    feeDecls.length === 4,
    `there is exactly ONE fee schedule in the pool — ${feeDecls.length} rate-named declaration(s) of any type or mutability`,
    `found: ${JSON.stringify(feeDecls)}`
  );
  check(
    !/LARGE_|\bLARGE\b|\blarge[A-Z]|TIER_|\bTIER\b|\btier[A-Z]|setFee|setTier/.test(evmPool),
    "and no second-tier vocabulary appears in it at all"
  );
  check(
    !/marketCap|largeCap|reserveQuote \* [^;]*supply/i.test(evmPool),
    "and the pool never computes a market cap, so it cannot tier on one"
  );
  // A tier keyed on DEPTH rather than cap would have slipped past the line
  // above while doing exactly the same thing the Robinhood no-cliff rule
  // forbids: the fee constants must never be read behind a size comparison.
  check(
    !/(?:if|\?)[^;{]*reserveQuote[^;{]*[<>][^;{]*\d[\s\S]{0,120}?FEE_BPS/.test(evmPool),
    "and no fee is selected behind a reserve-size comparison either"
  );
  // ⚠️ AND THE COUNT ONLY SEES NAMES CONTAINING "fee". A second schedule keyed
  // on DEPTH — `DEEP_SWAP_BPS` / `DEEP_DEPTH`, read as
  // `(reserveQuote > DEEP_DEPTH ? DEEP_SWAP_BPS : SWAP_FEE_BPS)` — adds no
  // fee-named declaration, so feeDecls stays at 4, and the ternary spans more
  // than the 120 characters the line above allows. Two independent nets:
  //   • every bps-valued constant is enumerated, whatever it is called;
  //   • no bps identifier may be read behind ANY conditional.
  const bpsDecls = scopeDecls.filter((d) => /BPS|Bps|bps/.test(d.name)).map((d) => d.text);
  check(
    bpsDecls.length === 5,
    `every bps-valued constant is accounted for — ${bpsDecls.length} declaration(s)`,
    `found: ${JSON.stringify(bpsDecls)}`
  );
  check(
    !/\?[^;]*_BPS\s*:/.test(evmPool) && !/:\s*[A-Z_]*_BPS\b[^;]*;/.test(evmPool.replace(/uint\d+ (?:public|internal|private)[^;]*;/g, "")),
    "and no *_BPS constant is ever selected by a ternary"
  );
  check(
    !/if\s*\([^)]*\)[^;{]*\{?[^;]{0,200}?=\s*[A-Z_]*_BPS\s*;/.test(evmPool),
    "nor assigned inside a conditional — the schedule cannot fork on anything"
  );

  // ── THE SPLIT: WHERE THE POOL GETS ITS SHARES, AND HOW THE HOUR LEAVES THEM ──
  // The founder's pivot (2026-10-11): the creator leg is divided three ways at
  // creation and the pool reads that record from the curve. So the pins are:
  // the shares come from ONE staticcall of `splits(address)` on the launchpad;
  // the decode cannot revert and fails closed into the dev share; seed() writes
  // the dev recipient AS HANDED (no parameter rewrite — the holders have their
  // own field); the hour reverses ONLY the holders credit; and the waived
  // figure is the splitter's own holders cut, by the same two floors.
  check(
    !/isGoldHour|goldToken\.staticcall|_launchSplit\(\)/.test(routeBody.join("\n")),
    "the pinned splitter never resolves the split or the hour itself — both are handed to it"
  );
  const launchSplitBody =
    evmPool.match(/function _launchSplit\(\)[\s\S]*?\{([\s\S]*?)\n    \}/)?.[1] ?? "";
  check(
    /launchpad\.staticcall\(abi\.encodeWithSignature\("splits\(address\)", token\)\)/.test(launchSplitBody),
    "the split is read from the LAUNCHPAD by staticcall of splits(address) — the market's own record, never a swapper's word"
  );
  check(
    /if \(!ok \|\| ret\.length < 160\) return \(address\(0\), 0, 0\);/.test(launchSplitBody) &&
      /abi\.decode\(ret, \(uint256, uint256, uint256, uint256, uint256\)\)/.test(launchSplitBody),
    "and fails CLOSED to all-dev on a launchpad that does not answer, decoding plain words so no returndata can revert a swap"
  );
  check(
    /if \(teamWallet == address\(0\)\) teamBps = 0;/.test(launchSplitBody) &&
      /if \(goldToken == address\(0\)\) holdersBps = 0;/.test(launchSplitBody),
    "and folds a share with no payee — a team share without a wallet, a holders share with no Gold token — into the dev share rather than credit address(0)"
  );
  check(
    (evmPool.match(/creatorLegRecipient_\s*=(?!=)/g) ?? []).length === 0 &&
      (evmPool.match(/creatorLegRecipient\s*=(?!=)/g) ?? []).length === 1,
    "seed() writes the dev recipient AS HANDED — one write, no rewrite of the parameter to the Gold token or anything else"
  );
  const takeBackBody =
    evmPool.match(/function _takeBackGoldLeg\(uint256 fee, uint16 holdersBps\)[\s\S]*?\{([\s\S]*?)\n    \}/)?.[1] ?? "";
  check(
    takeBackBody.length > 0 &&
      /waived = _goldWaived\(fee, holdersBps\);/.test(takeBackBody) &&
      /claimable\[goldToken\] -= waived;/.test(takeBackBody) &&
      /totalClaimable -= waived;/.test(takeBackBody) &&
      !/teamWallet|creatorLegRecipient|treasury/.test(takeBackBody),
    "the hour reverses ONLY the holders credit — the team wallet, the dev recipient and house are never debited"
  );
  const goldWaivedBody =
    evmPool.match(/function _goldWaived\(uint256 fee, uint16 holdersBps\)[\s\S]*?\{([\s\S]*?)\n    \}/)?.[1] ?? "";
  check(
    /return \(\(\(fee \* CREATOR_FEE_BPS\) \/ SWAP_FEE_BPS\) \* holdersBps\) \/ CREATOR_FEE_BPS;/.test(goldWaivedBody),
    "and the waived figure is the splitter's own holders cut — leg floored from the fee, then the share floored from the leg"
  );
  check(
    (evmPool.match(/uint256 waived = _takeBackGoldLeg\(fee, holdersBps\);/g) ?? []).length === 2 &&
      (evmPool.match(/uint256 lpCut = _routeFee\(fee, teamWallet, teamBps, holdersBps\);/g) ?? []).length === 2 &&
      (evmPool.match(/= _launchSplit\(\);/g) ?? []).length === 5,
    "both swaps resolve the split ONCE and hand the same shares to the splitter and the reversal; both quote views and launchTeamWallet() read it too"
  );
  check(
    !/cashback|Cashback|_rebateCashbackLeg|KindConflict/.test(stripComments(evmPool)),
    "and Cashback is gone from the pool — no staging slot, no rebate, no kind conflict"
  );

  // ── A 10 / 20 / 40 SPLIT, BY EXECUTION ──
  // Everything above is SOURCE. This creates a market whose leg is divided three
  // ways — team 10, dev 20, holders 40 of 70 — on the compiled curve, buys
  // against it past the snipe window, and reads the three shares back from the
  // ledger. A holders share needs the Gold factory, so one is deployed and
  // bound here; the team wallet is a fresh address nobody else in this run uses.
  {
    console.log("\n── A 10 / 20 / 40 split, BY EXECUTION ──");
    const TEAM = Address.fromString("0x5000000000000000000000000000000000000005");
    const goldDeploy = await vm.evm.runCall({
      caller: DEPLOYER,
      to: undefined,
      data: hexToBytes(artifact("SigmaGoldFactory").bytecode),
      gasLimit: 30_000_000n,
      value: 0n,
    });
    check(!goldDeploy.execResult.exceptionError, "a Gold factory deploys");
    const goldFactory = goldDeploy.createdAddress.toString();
    const bound = await call(DEPLOYER, factory, SEL.setGoldFactory + encAddr(goldFactory), 0n, 100);
    check(!bound.execResult.exceptionError, "and the authority binds it to the launch factory (setGoldFactory)", revertName(bound));

    const FAR_HOUR = (Math.floor(100 / 3600) + 12) % 24; // an hour the t=100 buy is NOT in
    const split = await call(
      DEPLOYER,
      factory,
      encodeCreateLaunchSplit("Split", "SPLT", {
        hourUtc: FAR_HOUR,
        teamWallet: TEAM.toString(),
        teamBps: 10,
        devBps: 20,
        holdersBps: 40,
      }),
      0n,
      100
    );
    check(!split.execResult.exceptionError, "a 10 / 20 / 40 launch is created", revertName(split));
    const splitToken = "0x" + bytesToHex(split.execResult.returnValue).slice(-40);
    const splitMarket = await marketOf(splitToken, 100);
    check(
      !!splitMarket && splitMarket.toString() !== market.toString(),
      `and it trades on its OWN market, not the first one's (${splitMarket?.toString()})`
    );
    if (!splitMarket) {
      console.error("factory.marketOf(splitToken) is address(0)");
      process.exit(1);
    }

    // The record, read back through the getter the client and the pool use.
    const rec = await call(DEPLOYER, splitMarket, SEL.splits + encAddr(splitToken), 0n, 100);
    const recWords = bytesToHex(rec.execResult.returnValue).slice(2).match(/.{64}/g) ?? [];
    check(
      recWords.length === 5 &&
        "0x" + recWords[0].slice(-40) === TEAM.toString().toLowerCase() &&
        BigInt("0x" + recWords[1]) === 10n &&
        BigInt("0x" + recWords[2]) === 20n &&
        BigInt("0x" + recWords[3]) === 40n &&
        BigInt("0x" + recWords[4]) === BigInt(FAR_HOUR),
      "splits(token) returns the record as written — five words: wallet, team, dev, holders, hour",
      JSON.stringify(recWords)
    );

    // t = 200: a hundred seconds after THIS market's open, so the snipe tax is
    // 0 — created and traded in the same second, the 99% opening tax would eat
    // every figure below by a factor of a hundred.
    const creatorBefore = await readClaimable(DEPLOYER.toString(), splitMarket);
    const firstMarketCreatorBefore = await readClaimable(DEPLOYER.toString());
    const b = await call(BUYER, splitMarket, SEL.buy + encAddr(splitToken) + encUint(1) + NO_REFERRER + NO_DEADLINE, BUY, 200);
    check(!b.execResult.exceptionError, "a 1 ETH buy past the snipe window succeeds", revertName(b));
    const splitFee = (BUY * 130n) / 10000n; // no tax at t=200
    const leg = (splitFee * 70n) / 130n;
    const expTeam = (leg * 10n) / 70n;
    const expHolders = (leg * 40n) / 70n;
    const expDev = leg - expTeam - expHolders;
    const teamOwed = await readClaimable(TEAM.toString(), splitMarket);
    const holdersOwed = await readClaimable(splitToken, splitMarket);
    const devOwed = (await readClaimable(DEPLOYER.toString(), splitMarket)) - creatorBefore;
    check(teamOwed === expTeam, `the team wallet is credited 10 of the 70 — leg × 10 / 70 (${teamOwed} wei)`, `expected ${expTeam}`);
    check(holdersOwed === expHolders, `the Gold token is credited 40 of the 70 — leg × 40 / 70 (${holdersOwed} wei)`, `expected ${expHolders}`);
    check(devOwed === expDev, `the creator is credited the dev remainder, 20 of the 70 (${devOwed} wei)`, `expected ${expDev}`);
    check(teamOwed + holdersOwed + devOwed === leg, "and the three shares reconstitute the leg to the wei");
    // claimable is PER MARKET: the shares above are on the split market's
    // ledger, and the first market's ledger did not move by a wei. (On the
    // shared curve both ledgers were one mapping, so this was not expressible.)
    check(
      (await readClaimable(TEAM.toString())) === 0n &&
        (await readClaimable(splitToken)) === 0n &&
        (await readClaimable(DEPLOYER.toString())) === firstMarketCreatorBefore,
      "and every share is credited on the split market alone — the first market's ledger is untouched"
    );
    const readMarketFieldOf = async (tk, idx) => {
      const r = await call(DEPLOYER, splitMarket, SEL.markets + encAddr(tk), 0n, 200);
      const hex = bytesToHex(r.execResult.returnValue).slice(2);
      return BigInt("0x" + hex.slice(idx * 64, (idx + 1) * 64));
    };
    const splitLp = await readMarketFieldOf(splitToken, 7);
    const splitProtocol = await readMarketFieldOf(splitToken, 8);
    check(splitLp === (splitFee * 20n) / 130n, `the LP leg is HELD at 20/130, untouched by the split (${splitLp} wei)`);
    check(
      splitProtocol === splitFee - leg - splitLp,
      `and the protocol leg is HELD at exactly fee − leg − lp — Sigma's own 40, whatever the split (${splitProtocol} wei)`,
      `expected ${splitFee - leg - splitLp}`
    );
    check(
      teamOwed > 0n && holdersOwed > 0n && devOwed > 0n,
      "all three shares are non-zero, so the equalities above are not vacuous"
    );
  }
  // ── A CLAMPED BUY MUST NOT BE TAXED ON WHAT IT GETS BACK ──
  // The snipe tax was cut from the full msg.value while the clamp re-cut `fee`
  // from the amount actually charged, and the refund returned only the
  // after-tax remainder — so the tax on the refunded wei was kept. Two markets,
  // the SAME fill, wildly different sends: the net cost must match.
  {
    const clampedNet = async (label, send) => {
      const { token: tk, market: mk } = await createOn(encodeCreateLaunch(label, label, 0, 0), 0);
      if (!mk) return { net: 0n, err: `create/marketOf failed for ${label}`, token: tk ?? ZERO_ADDRESS };
      const before = (await vm.stateManager.getAccount(BUYER)).balance;
      // t=2: snipeTaxBps(2) = 2475. Both sends exhaust the 4.2 ETH curve, so
      // both fills are the entire CURVE_TOKENS allocation.
      const r = await call(BUYER, mk, SEL.buy + encAddr(tk) + encUint(1) + NO_REFERRER + NO_DEADLINE, send, 2);
      const after = (await vm.stateManager.getAccount(BUYER)).balance;
      return { net: before - after, err: r.execResult.exceptionError, token: tk };
    };
    // ── THE QUOTE MUST AGREE WITH THE TRANSACTION ──
    // quoteBuy mirrored buy()'s clamped fee re-cut but NOT its snipe-tax
    // re-derivation, so it quoted the tax as a slice of the FULL send while
    // buy() charges it only on what is actually spent — and its `refund`
    // counted back the fee half only. On the graduating buy of every market,
    // the pre-trade surface overstated the cost by ~11 ETH.
    //
    // BY EXECUTION: the same clamped, snipe-taxed send is quoted and then made,
    // and the four terms are compared against the measured balance delta.
    {
      const { token: tk, market: mk } = await createOn(encodeCreateLaunch("QuoteQ", "QQ", 0, 0), 0);
      check(!!mk, "the quote market is created and registered", tk);
      const SEND = 50n * 10n ** 18n;
      // The quote runs on the LENS — deployed once, resolving the token through
      // the factory's registry — and the trade on the market. Two contracts
      // now, so agreement between them is a real claim, not one contract
      // agreeing with itself.
      const q = await call(
        BUYER,
        lens,
        SEL.quoteBuy + encAddr(tk) + encUint(SEND),
        0n,
        2
      );
      check(!q.execResult.exceptionError, "quoteBuy returns on a clamped fill");
      const words = bytesToHex(q.execResult.returnValue).replace(/^0x/, "");
      const w = (i) => BigInt(`0x${words.slice(i * 64, (i + 1) * 64)}`);
      const [qTokens, qFee, qTax, qRefund] = [w(0), w(1), w(2), w(3)];

      const before = (await vm.stateManager.getAccount(BUYER)).balance;
      const r = await call(BUYER, mk ?? Address.zero(), SEL.buy + encAddr(tk) + encUint(1) + NO_REFERRER + NO_DEADLINE, SEND, 2);
      const after = (await vm.stateManager.getAccount(BUYER)).balance;
      check(!r.execResult.exceptionError, "and the same buy executes");
      const actualNet = before - after;
      const quotedNet = SEND - qRefund;

      check(
        quotedNet === actualNet,
        `the quoted net cost EQUALS what the buy takes (${formatWei(quotedNet)} vs ${formatWei(actualNet)})`,
        `quoted tax ${formatWei(qTax)}, refund ${formatWei(qRefund)}`
      );
      // ⚠️ THE OLD CHECK HERE WAS `SEND === SEND`.
      // It read: `const quoteForCurve = SEND - qFee - qTax - qRefund;` then
      // asserted `quoteForCurve + qFee + qTax + qRefund === SEND` — an
      // identity, true for every possible return value. And it was the ONLY
      // place `qFee` and `qTax` appeared, so quoteBuy's fee and snipe tax were
      // bound by nothing anywhere in the repo; only `qRefund` was pinned, via
      // the net-cost check above. Doubling the clamped fee re-cut in
      // SigmaBondingCurve left the whole harness green.
      //
      // Bind them to what the BUY actually charged. The Trade event carries
      // feePaid and snipeTaxPaid, so the quote is compared against the
      // transaction's own record of the same trade rather than against itself.
      const TRADE_TOPIC = bytesToHex(
        keccak256(
          utf8ToBytes(
            "Trade(address,address,bool,uint256,uint256,uint256,uint256,uint256,uint256,uint256)"
          )
        )
      );
      const tradeLog = (r.execResult.logs ?? []).find(
        (l) => bytesToHex(l[1][0]) === TRADE_TOPIC
      );
      check(!!tradeLog, "the buy emitted a Trade event to compare the quote against");
      if (tradeLog) {
        // token and trader are indexed, so the data words are:
        // 0 isBuy · 1 quoteAmount · 2 tokenAmount · 3 feePaid · 4 snipeTaxPaid · …
        const data = bytesToHex(tradeLog[2]).replace(/^0x/, "");
        const dw = (i) => BigInt(`0x${data.slice(i * 64, (i + 1) * 64)}`);
        const actualFee = dw(3);
        const actualTax = dw(4);
        check(
          qFee === actualFee,
          `the QUOTED fee equals the fee the buy charged (${formatWei(qFee)} vs ${formatWei(actualFee)})`
        );
        check(
          qTax === actualTax,
          `and the QUOTED snipe tax equals the tax it took (${formatWei(qTax)} vs ${formatWei(actualTax)})`
        );
        // Non-vacuity: the quote and the buy both run at t=2, where
        // snipeTaxBps(2) = 2475 (9900 >> 2), a large term. A zero tax would make
        // the comparison above trivially true. (This said t=0, where the rate is
        // 9900 — neither call runs there.)
        check(actualTax > 0n, `and that tax is non-zero (${formatWei(actualTax)})`);
      }
      check(qTokens > 0n, "and the quote reports a real fill");
    }

    const big = await clampedNet("ClampA", 50n * 10n ** 18n);
    const small = await clampedNet("ClampB", 6n * 10n ** 18n);
    check(!big.err && !small.err, "two clamped buys at t=2 both succeed", `${big.err} / ${small.err}`);

    const tokensOf = async (tk, who) =>
      toBig((await call(DEPLOYER, Address.fromString(tk), SEL.balanceOf + encAddr(who.toString()), 0n, 2))
            .execResult.returnValue);
    const fillBig = await tokensOf(big.token, BUYER);
    const fillSmall = await tokensOf(small.token, BUYER);
    check(
      fillBig > 0n && fillBig === fillSmall,
      `both buys take the IDENTICAL fill (${fillBig} tokens), so any cost difference is tax on refunded money`
    );
    // Rounding: grossUp ceils, so the two nets may differ by a wei or two. A
    // tax on the refund would differ by ETH.
    const diff = big.net > small.net ? big.net - small.net : small.net - big.net;
    check(
      diff < 10n ** 12n,
      `and the SAME net cost (${big.net} vs ${small.net} wei, differ by ${diff})`,
      `differ by ${diff} wei — the oversend is being taxed on its refund`
    );
  }

  // ── IT IS AN EXIT, NOT AN ALTERNATIVE ROUTE TO GRADUATION ──
  // A second market, never traded and never graduated. Even long past the stall
  // window, migrateStalled must refuse it: the fallback exists to release a
  // GRADUATED market's raise when the operator's key is gone, and a market that
  // never reached the threshold has no raise to release.
  {
    const { token: token2, market: market2 } = await createOn(encodeCreateLaunch("Never", "NEVR", 0, 0), 0);
    check(
      /^0x[0-9a-f]{40}$/.test(token2 ?? "") && !!market2,
      "a second market exists and never graduated"
    );
    const WAY_LATER = 100 + 400 * 24 * 60 * 60; // long past STALL_PERIOD
    const r = await call(BUYER, market2 ?? Address.zero(), SEL.migrateStalled + encAddr(token2 ?? ZERO_ADDRESS), 0n, WAY_LATER);
    // NotGraduatable, named: on the per-token venue a call to the wrong
    // contract would also revert (UnknownMarket, or no code at all), so "it
    // reverted" no longer says the graduation guard is what refused it.
    check(
      revertName(r) === "NotGraduatable",
      "migrateStalled REFUSES it even 400 days on — it cannot bypass graduation",
      `got ${revertName(r) ?? "it succeeded"}`
    );
  }

  // ── THE RAISE HAS AN EXIT THAT DOES NOT DEPEND ON A KEY ──
  // migrate() is authority-only by design, and was the ONLY way lpReservedQuote
  // could ever leave this contract: lose that key and the whole raise plus the
  // LP allocation is unreachable by every function here. migrateStalled() is
  // the fallback, and it takes NO pool address — it deploys one — because a
  // permissionless migrate that ACCEPTED an address would be worse than none.
  if (graduated) {
    console.log("\n── The permissionless migrate fallback ──");
    const early = await call(BUYER, market, SEL.migrateStalled + encAddr(token), 0n, 200);
    check(
      revertName(early) === "NotStalled",
      "migrateStalled REFUSES a market that just graduated — it cannot race the operator",
      `got ${revertName(early) ?? "it succeeded"}`
    );

    const LATER = 100 + 91 * 24 * 60 * 60; // past STALL_PERIOD (90 days)
    // Read the released figure BEFORE migrate zeroes it — that is the number
    // the pool must end up holding, to the wei.
    const lpReservedQuoteAtMigrate = await readMarketField(9);
    const late = await call(BUYER, market, SEL.migrateStalled + encAddr(token), 0n, LATER);
    check(
      !late.execResult.exceptionError,
      "and after the window ANYONE can run it — BUYER here, not the authority",
      `${late.execResult.exceptionError}`
    );

    const mig = await call(DEPLOYER, market, SEL.markets + encAddr(token), 0n, LATER);
    const words = bytesToHex(mig.execResult.returnValue).slice(2).match(/.{64}/g) ?? [];
    check(BigInt(`0x${words[14] ?? "0"}`) === 1n, "and the market is marked migrated");

    // The pool it deployed must actually HOLD the raise, or the "exit" moved
    // the funds somewhere no better than where they were.
    const MIGRATED_TOPIC = bytesToHex(
      keccak256(utf8ToBytes("Migrated(address,address,uint256,uint256)"))
    );
    const migratedLog = (late.execResult.logs ?? []).find(
      (l) => bytesToHex(l[1][0]) === MIGRATED_TOPIC
    );
    const poolHex = migratedLog ? `0x${bytesToHex(migratedLog[1][2]).slice(-40)}` : null;
    check(!!poolHex, "the Migrated event names the pool it deployed");
    if (poolHex) {
      const pool = Address.fromString(poolHex);
      const isSeeded = await call(DEPLOYER, pool, SEL.seeded, 0n, LATER);
      const rq = await call(DEPLOYER, pool, SEL.reserveQuote, 0n, LATER);
      const reserve = toBig(rq.execResult.returnValue);
      check(
        toBig(isSeeded.execResult.returnValue) === 1n,
        "that pool is SEEDED — not merely funded"
      );
      // EXACTLY the released figure, not "more than nothing". This was
      // `reserve > 0n`, which passes just as happily when the LP leg has been
      // destroyed on the way through.
      // ⚠️ ANCHORED ON THE PRE-GRADUATION SNAPSHOT, not on lpReservedQuote.
      // Comparing the pool against lpReservedQuote is internally consistent and
      // therefore blind: destroy the LP leg inside graduate() and BOTH sides
      // move together, so it passes. That is the check-the-same-number-twice
      // shape. raisedAtGraduation + lpAtGraduation were read from chain BEFORE
      // graduate() ran, so they are independent of anything it wrote.
      check(
        reserve === raisedAtGraduation + lpAtGraduation,
        `and holds EXACTLY what was raised plus the accrued LP leg (${reserve} == ${raisedAtGraduation} + ${lpAtGraduation})`,
        `expected ${raisedAtGraduation + lpAtGraduation}; lpReservedQuote said ${lpReservedQuoteAtMigrate}`
      );
    }
  }

  console.log(
    failures === 0
      ? `\nAttested against bytecode compiled by THIS run (solc ${SOLC_VERSION}),\n` +
          "verified byte-for-byte against the sources on disk.\n" +
          "  • Robinhood 70/20/40 flat — the 70 divided team / dev / holders by\n" +
          "    each launch's own split: an all-dev market measured as the whole\n" +
          "    leg to the creator, and a 10/20/40 market measured share by\n" +
          "    share. Treasury is its own 40 under every split and never the\n" +
          "    50 this banner used to report. Graduation at 4.2 ETH (Pons) —\n" +
          "    BY EXECUTION in @ethereumjs/vm. The curve was driven to\n" +
          "    graduation and the resulting balances read back from it.\n" +
          "  • Solana bonding 50/10/20/60, cliff 5/5/20, and graduation at\n" +
          "    85 SOL (Pump.fun) — BY SOURCE only. There is no in-process SVM\n" +
          "    here; the Anchor program's own compile-time assert is what fails\n" +
          "    the build if its legs stop summing.\n" +
          "  The two graduation points DIFFER BY DESIGN — each matches its own\n" +
          "  reference venue. Neither is derived from the other or from a USD\n" +
          "  target; verify-curve-parity §6b refuses any such derivation.\n" +
          "Live-network verification remains blocked on a funded key.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
