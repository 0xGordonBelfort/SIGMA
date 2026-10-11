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

// The referrer word every buy below passes. address(0) means NO TEAM WALLET,
// so the 0.10% slice folds back into the leg it was carved from — the
// CREATOR's — see _routeFee. What this file measures is therefore the
// NO-REFERRER split: creator 70/130, lp 20/130, treasury 40/130.
//
// ⚠️ THIS USED TO SAY THE SLICE FOLDED INTO THE TREASURY LEG, AND THAT THE
// MEASURED SPLIT WAS 60/20/50. That was the implemented behaviour and it was
// the defect: the 10 bps comes out of the CREATOR's leg (70 -> 60 when a team
// wallet is named), so folding it to Sigma handed the treasury 10 bps it never
// funded and left the creator 10 short of the 70 the model promises. Sigma
// takes exactly its constant 40 in every referrer state and never more.
//
// So the figures are back to 70/20/40 — the same numbers this file measured
// before the referral was a leg at all, for a different reason than it
// measured them then: not because the fold returns Sigma's own 10, but because
// an unreferred creator is never charged for a delegation that did not happen.
//
// address(0) is also the ONLY branch this file exercises. A self-referral folds
// identically — same arm, same destination — and a NAMED team wallet is the
// only state that splits the 70; nothing here executes either path.
// test/evm/FeeSplit.t.sol and test/evm/PoolUnreferredSplit.t.sol cover them.
const NO_REFERRER = encAddr("0x0000000000000000000000000000000000000000");

const SEL = {
  // ⚠️ FIVE PARAMETERS SINCE E3. The selector is a hash of the whole signature, so
  // the four-arg spelling below did not "call createLaunch with a missing argument"
  // — it named a function that does not exist, the call hit the fallback and
  // reverted with no data. verify-attestation caught it as a harness that exits
  // non-zero; nothing about the revert said "wrong arity".
  createLaunch: sel("createLaunch(string,string,uint16,uint256,uint32)"),
  buy: sel("buy(address,uint256,address)"),
  graduate: sel("graduate(address)"),
  claimable: sel("claimable(address)"),
  markets: sel("markets(address)"),
  graduationQuote: sel("graduationQuote()"),
  migrateStalled: sel("migrateStalled(address)"),
  seeded: sel("seeded()"),
  balanceOf: sel("balanceOf(address)"),
  reserveQuote: sel("reserveQuote()"),
  quoteBuy: sel("quoteBuy(address,uint256)"),
};

/** ABI-encode createLaunch(string,string,uint16,uint256,uint32) — two dynamic head
 *  slots followed by THREE static ones, so the dynamic offsets start at 5*32.
 *  E3 added delaySeconds; HEAD moved with it, because an offset computed from the
 *  old 4*32 would point into the middle of the head and decode garbage lengths. */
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
};

const revertName = (r) => {
  if (!r.execResult.exceptionError) return null;
  const rv = bytesToHex(r.execResult.returnValue ?? new Uint8Array());
  return ERR[rv.slice(0, 10)] ?? `unknown(${rv.slice(0, 10) || "no data"})`;
};

function encodeCreateLaunch(name, symbol, buybackBps, autoTriggerMcap, delaySeconds = 0) {
  const nameBytes = Buffer.from(name, "utf8");
  const symBytes = Buffer.from(symbol, "utf8");
  const HEAD = 5 * 32; // two dynamic offsets + buybackBps + autoTriggerMcap + delaySeconds
  const nameOff = HEAD;
  const symOff = HEAD + 32 + Math.ceil(nameBytes.length / 32) * 32;
  const enc = (b) =>
    encUint(b.length) + Buffer.concat([b, Buffer.alloc((32 - (b.length % 32)) % 32)]).toString("hex");
  return (
    SEL.createLaunch +
    encUint(nameOff) +
    encUint(symOff) +
    encUint(buybackBps) +
    encUint(autoTriggerMcap) +
    encUint(delaySeconds) +
    enc(nameBytes) +
    enc(symBytes)
  );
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
  const common = new Common({ chain: Chain.Mainnet, hardfork: Hardfork.Shanghai });
  const vm = await VM.create({ common });

  const DEPLOYER = Address.fromString("0x1000000000000000000000000000000000000001");
  const TREASURY = Address.fromString("0x2000000000000000000000000000000000000002");
  const BUYER = Address.fromString("0x3000000000000000000000000000000000000003");

  const fund = async (addr, wei) =>
    vm.stateManager.putAccount(addr, new Account(0n, wei));
  await fund(DEPLOYER, 10n ** 24n);
  await fund(BUYER, 10n ** 24n); // 1,000,000 ETH — enough to buy out the curve
  await fund(TREASURY, 0n);

  const curveArt = artifact("SigmaBondingCurve");

  // The pool factory has to exist BEFORE the curve, because the curve stores it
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

  console.log("\n── Deploying SigmaBondingCurve into a local EVM ──");
  const deploy = await vm.evm.runCall({
    caller: DEPLOYER,
    to: undefined,
    data: hexToBytes(curveArt.bytecode + ctorArgs),
    gasLimit: 30_000_000n,
    value: 0n,
  });
  if (deploy.execResult.exceptionError) {
    console.error("deploy failed:", deploy.execResult.exceptionError);
    process.exit(1);
  }
  const curve = deploy.createdAddress;
  check(!!curve, `deployed at ${curve?.toString()}`);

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

  console.log("\n── Creating a launch (no Big Red) ──");
  const created = await call(
    DEPLOYER,
    curve,
    // No Big Red: the factory is address(0) in this harness, and asking for a
    // vault would (correctly) revert.
    encodeCreateLaunch("Harness", "HARN", 0, 0)
  );
  if (created.execResult.exceptionError) {
    console.error("createLaunch reverted:", created.execResult.exceptionError);
    process.exit(1);
  }
  const token = "0x" + bytesToHex(created.execResult.returnValue).slice(-40);
  check(/^0x[0-9a-f]{40}$/.test(token), `token deployed at ${token}`);

  // The snipe tax decays over 3 SECONDS of block time. The VM's block timestamp
  // does not advance between runCall()s, so every buy here lands in the t=0
  // bucket at 99%. That would swamp the split we are measuring, so the tax is
  // routed to the treasury (snipeTaxToLp=false) and accounted for explicitly
  // below rather than pretended away.
  console.log("\n── Buying, and measuring where the fee actually went ──");
  const BUY = 10n ** 18n; // 1 ETH
  const bought = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0) + NO_REFERRER, BUY);
  check(!bought.execResult.exceptionError, `buy of 1 ETH succeeded${bought.execResult.exceptionError ? ` (${bought.execResult.exceptionError})` : ""}`);

  const readClaimable = async (who) => {
    const r = await call(DEPLOYER, curve, SEL.claimable + encAddr(who));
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
  // ⚠️ THE CREATOR LEG IS THE GROSS 70, AND IT IS TWO FLOORS.
  // This market has no launch referral partner (`setLaunchReferral` is never
  // called in this harness), so §1.6's fold puts the 10 bps slice back into the
  // leg it was carved from: the creator is credited CREATOR_FEE_BPS +
  // REFERRAL_FEE_BPS. It read `(fee * 60n) / 130n` — the creator NET of a slice
  // that nobody was named to receive — which was the arithmetic of the RETIRED
  // fold, where an unnamed slice went to the treasury REMAINDER and made the
  // protocol leg 50/130 instead of its own 40.
  //
  // Two divisions, not `(fee * 70n) / 130n`: _routeFee cuts creatorCut and
  // referralCut from the fee separately and only then folds them, so the sum of
  // the two floors is the figure to the wei, and the single floor would be a wei
  // high at some fee sizes.
  const afterTax = BUY - (BUY * 9900n) / 10000n;
  const fee = (afterTax * 130n) / 10000n;
  const expectedCreator = (fee * 60n) / 130n + (fee * 10n) / 130n;
  const expectedLp = (fee * 20n) / 130n;
  const expectedTreasuryFromFee = fee - expectedCreator - expectedLp;
  const snipeTax = BUY - afterTax;

  check(
    creatorOwed === expectedCreator,
    `creator credited exactly the gross 70/130 of the fee — its 60 plus the unnamed 10 (${creatorOwed} wei)`,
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
    const r = await call(DEPLOYER, curve, SEL.markets + encAddr(token), 0n, 100);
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
  // ⚠️ 40/130, NOT 50/130. The message said "its own 40 plus the 10 the folded
  // referral hands it", which described the fold §1.6 retired: an unnamed slice
  // used to land in this remainder. It never does now — the slice folds into the
  // creator leg instead — so Sigma's portion is its own 40 whether a partner was
  // named or not. That identity is the whole point of the §1.6 model, and this
  // is the on-chain check that holds it: the remainder cannot quietly grow by a
  // leg that belongs to someone else.
  check(
    onChainProtocol === expectedTreasuryFromFee,
    `the protocol leg is HELD on chain at exactly 40/130 — Sigma's own 40, which the referral never touches (${onChainProtocol} wei)`,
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
  const acct = await vm.stateManager.getAccount(curve);
  const held = acct?.balance ?? 0n;
  check(
    held === BUY,
    `contract holds every wei sent to it (${held} of ${BUY})`,
    `a shortfall here means ETH left without a transfer we accounted for`
  );
  check(
    held >= creatorOwed + treasuryOwed + expectedLp,
    "balance covers creator + treasury + the accrued LP reserve"
  );

  console.log("\n── Driving the curve to GRADUATION (snipe window left behind) ──");
  const readUint = async (dataHex) => {
    const r = await call(DEPLOYER, curve, dataHex, 0n, 100);
    return toBig(r.execResult.returnValue);
  };
  const gradTarget = await readUint(SEL.graduationQuote);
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
    const r = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0) + NO_REFERRER, GRAD_BUY, 100);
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
    const grad = await call(DEPLOYER, curve, SEL.graduate + encAddr(token), 0n, 100);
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
  const afterGrad = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0) + NO_REFERRER, 10n ** 18n, 100);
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

  const finalCurveBal = (await vm.stateManager.getAccount(curve))?.balance ?? 0n;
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
    const r = await call(DEPLOYER, curve, SEL.markets + encAddr(token), 0n, 100);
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
  // it. The settled split this venue declares, which the four-term sum below
  // pins: creator 60 bps, LP 20 bps, referral 10 bps, house 40 bps — 130 bps in
  // total. The referral leg is carved out of the CREATOR's leg and never out of
  // Sigma's: HOUSE_FEE_BPS is 40 on both sides of graduation and has never
  // moved to fund it, while CREATOR_FEE_BPS went from 70 to 60 to do exactly
  // that. So the total is identical before and after graduation, a trader pays
  // the same rate either side — and this pin is what stops the pool's total
  // drifting back apart from the curve's.
  check(pc("SWAP_FEE_BPS") === 130, `Robinhood pool charges 1.30% (${pc("SWAP_FEE_BPS")} bps)`);
  // FOUR legs, not three. The fourth is the 10 bps referral leg, and it was
  // carved OUT of the CREATOR's leg: that leg went from 70 to 60 while Sigma's
  // leg stayed at 40 bps, so the total never moved — which means a three-term
  // sum here would now come up exactly 10 bps short and read as a broken
  // schedule rather than a new leg.
  check(
    pc("CREATOR_FEE_BPS") + pc("LP_FEE_BPS") + pc("REFERRAL_FEE_BPS") + pc("HOUSE_FEE_BPS") ===
      pc("SWAP_FEE_BPS"),
    "and its legs sum to that total"
  );
  // ⚠️ AND THE CHARGE ITSELF, PINNED. The sum above pins the declared legs to
  // the declared total, and a second schedule declared BESIDE them leaves both
  // untouched — so the backstop the comment below named could not catch the
  // schedule it was named for. Every statement that computes a swap fee must
  // compute it from SWAP_FEE_BPS over BPS_DENOMINATOR, and nothing else.
  const feeStatements = [...evmPool.matchAll(/\bfee = ([^;]*);/g)].map((m) => m[1].trim());
  check(
    feeStatements.length >= 2 &&
      feeStatements.every((rhs) => /^\(\w+(?:\.\w+)? \* SWAP_FEE_BPS\) \/ BPS_DENOMINATOR$/.test(rhs)),
    `every swap fee is computed from SWAP_FEE_BPS alone (${feeStatements.length} fee statement(s))`,
    JSON.stringify(feeStatements)
  );
  // ⚠️ AND THE SPLIT. The charge is pinned above; how it is ROUTED was not, and
  // the closure report named the leg-sum as the backstop for a second schedule.
  // It cannot be one: it reads five constant names and is arithmetically blind
  // to `_routeFee` returning a different LP cut behind a depth test. The legs are
  // pinned statement by statement. Exact on purpose: a reformat fails loudly
  // here, which is cheaper than a second schedule passing.
  //
  // There ARE two branches in the body now — the referral FOLD, and the credit
  // that skips a zero leg — and neither reads a rate. That distinction is the
  // whole point of pinning the body line by line rather than counting branches:
  // a branch that SELECTED a bps constant would change these exact statements
  // and fail here, while the fold, which only moves a cut already computed
  // from REFERRAL_FEE_BPS, is spelled out and accounted for.
  const routeBody = (
    evmPool.match(/function _routeFee\(uint256 fee, address referrer\) private returns \(uint256 lpCut\) \{([\s\S]*?)\n    \}/)?.[1] ?? ""
  )
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  check(
    JSON.stringify(routeBody) ===
      JSON.stringify([
        "if (fee == 0) return 0;",
        "uint256 creatorCut = (fee * CREATOR_FEE_BPS) / SWAP_FEE_BPS;",
        "lpCut = (fee * LP_FEE_BPS) / SWAP_FEE_BPS;",
        "uint256 referralCut = (fee * REFERRAL_FEE_BPS) / SWAP_FEE_BPS;",
        // ⚠️ ONE ARM AGAIN, AND THAT MERGE IS THE FIX — NOT A LOOSENING.
        // This pinned a two-arm shape that sent the two unpayable cases to
        // DIFFERENT parties: `if (referrer == msg.sender)` folded the slice
        // back into the creator cut, while `else if (referrer == address(0))`
        // merely zeroed it and let the house remainder below absorb it. The
        // referral is carved out of the CREATOR's 70, so that second arm made
        // Sigma's realised leg 50 bps on the unreferred path — every trade on
        // every pool whose creator has not named a team wallet — and left the
        // creator 10 short of the 70 the model promises.
        //
        // Both cases now fold to the creator, in one arm, and the pin is
        // STRICTER for it: the two statements below are the only thing that
        // may happen to `referralCut`, so the fold's destination is pinned as
        // exactly as its rate. A `referralCut = 0;` with nothing added to
        // `creatorCut` — the old leak, in either arm's spelling — no longer
        // matches this array and fails here. The pin stays exact on purpose:
        // loosening the comparison to tolerate either shape would retire the
        // guarantee this check exists for, that no OTHER rate and no other
        // DESTINATION can appear in _routeFee, which a leg-sum check alone has
        // already been shown not to catch.
        "if (referrer == msg.sender || referrer == address(0)) {",
        "creatorCut += referralCut;",
        "referralCut = 0;",
        "}",
        "uint256 houseCut = fee - creatorCut - lpCut - referralCut;",
        "claimable[creatorLegRecipient] += creatorCut;",
        "claimable[treasury] += houseCut;",
        "if (referralCut > 0) {",
        "claimable[referrer] += referralCut;",
        "}",
        "totalClaimable += creatorCut + houseCut + referralCut;",
      ]),
    "and _routeFee splits the fee into exactly the four declared legs, house taking the remainder — no other rate",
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
  // FIVE since the referral leg landed: SWAP, CREATOR, LP, REFERRAL, HOUSE. It
  // is a fourth LEG of the one schedule, not a second schedule — the sum check
  // above is what tells those two apart, and it still pins them to 130.
  // STILL FIVE AFTER CASHBACK (2026-10-11). Cashback adds NO rate: it is a
  // binary fork at creation that redirects the resolved creator leg to the
  // trader, so a sixth rate-named declaration here would be exactly the second
  // schedule this check exists to refuse. The pins under "CASHBACK" below hold
  // the redirect to a move of that one leg, after the splitter.
  check(
    feeDecls.length === 5,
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
    bpsDecls.length === 6,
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

  // ── CASHBACK: THE CREATOR LEG, REDIRECTED AFTER THE PINNED SPLITTER ──────
  // The founder's design (2026-10-11): Cashback is a binary fork locked at
  // creation — the creator either keeps their leg or redirects it to traders.
  // On a Cashback pool the CREATOR leg (the 70, or the 60 beside a named
  // partner's 10) goes to the trader who paid it; Sigma's 40, the LP's 20 and
  // the 130 total are a plain pool's. So the pins are: no rate constant exists
  // for it (above); _routeFee never sees it; seed() stages the leg under the
  // pool's own address (the one `creatorLegRecipient =` write, counted by
  // verify-bigred C4, is untouched because the PARAMETER is rewritten); the
  // move runs after the splitter in BOTH swaps, moves exactly the staged
  // figure with no division, and never touches totalClaimable; and the
  // treasury can never be pointed at the staging slot.
  check(
    !/CASHBACK|cashback/.test(routeBody),
    "the pinned splitter never sees Cashback — the creator leg is redirected AFTER _routeFee, between two keys of one total"
  );
  check(
    (evmPool.match(/if \(cashback\) creatorLegRecipient_ = address\(this\);/g) ?? []).length === 1 &&
      !/creatorLegRecipient\s*=\s*address\(this\)/.test(evmPool),
    "and seed() stages the leg under the pool itself by rewriting the PARAMETER — the one recipient write is unchanged"
  );
  const rebateBody =
    evmPool.match(/function _rebateCashbackLeg\(\) private returns \(uint256 r\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  check(
    rebateBody.length > 0 &&
      /if \(!cashback\) return 0;/.test(rebateBody) &&
      /r = claimable\[address\(this\)\];/.test(rebateBody) &&
      /claimable\[address\(this\)\] = 0;/.test(rebateBody) &&
      /claimable\[msg\.sender\] \+= r;/.test(rebateBody) &&
      !/totalClaimable/.test(rebateBody) &&
      !/[*\/]/.test(rebateBody.replace(/\/\/.*$/gm, "")),
    "and the move is exactly the staged figure — no division, no multiplication, totalClaimable untouched"
  );
  check(
    (evmPool.match(/uint256 waived = _takeBackGoldLeg\(fee, paidReferrer\);\s*_rebateCashbackLeg\(\);/g) ?? []).length === 2,
    "and both swaps run it right after the Gold take-back, so the two kinds' hooks are adjacent and one is always a no-op"
  );
  check(
    /if \(treasury_ == address\(this\)\) revert ZeroAmount\(\);/.test(evmPool),
    "and setTreasury refuses the staging slot — Sigma's leg can never be routed through it to traders"
  );

  // ── A CLAMPED BUY MUST NOT BE TAXED ON WHAT IT GETS BACK ──
  // The snipe tax was cut from the full msg.value while the clamp re-cut `fee`
  // from the amount actually charged, and the refund returned only the
  // after-tax remainder — so the tax on the refunded wei was kept. Two markets,
  // the SAME fill, wildly different sends: the net cost must match.
  {
    const clampedNet = async (label, send) => {
      const c = await call(DEPLOYER, curve, encodeCreateLaunch(label, label, 0, 0), 0n, 0);
      const tk = `0x${bytesToHex(c.execResult.returnValue).slice(-40)}`;
      const before = (await vm.stateManager.getAccount(BUYER)).balance;
      // t=2: snipeTaxBps(2) = 2475. Both sends exhaust the 4.2 ETH curve, so
      // both fills are the entire CURVE_TOKENS allocation.
      const r = await call(BUYER, curve, SEL.buy + encAddr(tk) + encUint(0) + NO_REFERRER, send, 2);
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
      const c = await call(DEPLOYER, curve, encodeCreateLaunch("QuoteQ", "QQ", 0, 0), 0n, 0);
      const tk = `0x${bytesToHex(c.execResult.returnValue).slice(-40)}`;
      const SEND = 50n * 10n ** 18n;
      const q = await call(
        BUYER,
        curve,
        SEL.quoteBuy + encAddr(tk) + encUint(SEND),
        0n,
        2
      );
      check(!q.execResult.exceptionError, "quoteBuy returns on a clamped fill");
      const words = bytesToHex(q.execResult.returnValue).replace(/^0x/, "");
      const w = (i) => BigInt(`0x${words.slice(i * 64, (i + 1) * 64)}`);
      const [qTokens, qFee, qTax, qRefund] = [w(0), w(1), w(2), w(3)];

      const before = (await vm.stateManager.getAccount(BUYER)).balance;
      const r = await call(BUYER, curve, SEL.buy + encAddr(tk) + encUint(0) + NO_REFERRER, SEND, 2);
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
    const second = await call(DEPLOYER, curve, encodeCreateLaunch("Never", "NEVR", 0, 0), 0n, 0);
    const token2 = "0x" + bytesToHex(second.execResult.returnValue).slice(-40);
    check(/^0x[0-9a-f]{40}$/.test(token2), "a second market exists and never graduated");
    const WAY_LATER = 100 + 400 * 24 * 60 * 60; // long past STALL_PERIOD
    const r = await call(BUYER, curve, SEL.migrateStalled + encAddr(token2), 0n, WAY_LATER);
    check(
      !!r.execResult.exceptionError,
      "migrateStalled REFUSES it even 400 days on — it cannot bypass graduation"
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
    const early = await call(BUYER, curve, SEL.migrateStalled + encAddr(token), 0n, 200);
    check(
      !!early.execResult.exceptionError,
      "migrateStalled REFUSES a market that just graduated — it cannot race the operator"
    );

    const LATER = 100 + 91 * 24 * 60 * 60; // past STALL_PERIOD (90 days)
    // Read the released figure BEFORE migrate zeroes it — that is the number
    // the pool must end up holding, to the wei.
    const lpReservedQuoteAtMigrate = await readMarketField(9);
    const late = await call(BUYER, curve, SEL.migrateStalled + encAddr(token), 0n, LATER);
    check(
      !late.execResult.exceptionError,
      "and after the window ANYONE can run it — BUYER here, not the authority",
      `${late.execResult.exceptionError}`
    );

    const mig = await call(DEPLOYER, curve, SEL.markets + encAddr(token), 0n, LATER);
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
          "  • Robinhood 60/20/10/40 flat — and with no team wallet passed, as\n" +
          "    everywhere in this run, the 10 bps folds back into the leg it\n" +
          "    was carved from, the CREATOR's, so it is measured as 70/20/40.\n" +
          "    Treasury is its own 40 in every referrer state and never the\n" +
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
