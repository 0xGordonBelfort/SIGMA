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
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { VM } from "@ethereumjs/vm";
import { Chain, Common, Hardfork } from "@ethereumjs/common";
import { Account, Address, bytesToHex, hexToBytes } from "@ethereumjs/util";
import { keccak256 } from "ethereum-cryptography/keccak.js";
import { utf8ToBytes } from "ethereum-cryptography/utils.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/* ══════════════════════════════════════════════════════════════════════════
 * THE ATTESTATION ROOT — compile from source, then prove we ran what we built.
 * ══════════════════════════════════════════════════════════════════════════
 * This file calls itself an EXECUTION attestation. That claim was hollow: it
 * loaded whatever JSON happened to be in build/evm, and `verify:all` did not
 * compile, so a contract edit could pass every gate against the previous
 * version's bytecode. Nothing in the output would have looked wrong.
 *
 * Three guards now stand between "ran" and "attested", and each closes a
 * different hole:
 *   1. COMPILE FIRST, from this process. Not an npm-script sibling that can be
 *      reordered or dropped — that is exactly how the hole appeared.
 *   2. VERIFY THE MANIFEST against the sources on disk. Compiling proves the
 *      artifacts are fresh; hashing proves they came from the files this run
 *      actually read, and catches a source edited mid-run.
 *   3. REFUSE, loudly, on missing artifacts or any mismatch. A skipped
 *      attestation must never look like a passing one.
 */
function compileAndVerify() {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/evm/compile.mjs"), "--quiet"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (r.status !== 0) {
    console.error("\n✗ ATTESTATION REFUSED — the contracts do not compile.\n");
    console.error(r.stdout || "", r.stderr || "");
    process.exit(1);
  }
  const manifestPath = path.join(ROOT, "build/evm/manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.error("\n✗ ATTESTATION REFUSED — compile produced no manifest.\n");
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
  const drifted = [];
  for (const [rel, hash] of Object.entries(manifest.builtFrom)) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || sha(fs.readFileSync(abs, "utf8")) !== hash) drifted.push(rel);
  }
  if (drifted.length > 0) {
    console.error(
      `\n✗ ATTESTATION REFUSED — bytecode does not match source:\n   ${drifted.join("\n   ")}\n`
    );
    process.exit(1);
  }
  return manifest;
}

const MANIFEST = compileAndVerify();

const artifact = (n) => {
  const p = path.join(ROOT, `build/evm/${n}.json`);
  if (!fs.existsSync(p)) {
    console.error(`\n✗ ATTESTATION REFUSED — missing artifact ${n}.json\n`);
    process.exit(1);
  }
  const art = JSON.parse(fs.readFileSync(p, "utf8"));
  const want = MANIFEST.artifacts[n]?.bytecodeSha256;
  const got = crypto.createHash("sha256").update(art.deployedBytecode).digest("hex");
  if (!want || want !== got) {
    console.error(`\n✗ ATTESTATION REFUSED — ${n}.json is not the artifact this run built.\n`);
    process.exit(1);
  }
  return art;
};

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
const sel = (sig) => bytesToHex(keccak256(utf8ToBytes(sig))).slice(0, 10);

const SEL = {
  createLaunch: sel("createLaunch(string,string,uint16,uint256)"),
  buy: sel("buy(address,uint256)"),
  graduate: sel("graduate(address)"),
  claimable: sel("claimable(address)"),
  markets: sel("markets(address)"),
  graduationQuote: sel("graduationQuote()"),
};

/** ABI-encode createLaunch(string,string,uint16,uint256) — two dynamic head
 *  slots followed by two static ones, so the dynamic offsets start at 4*32. */
function encodeCreateLaunch(name, symbol, buybackBps, autoTriggerMcap) {
  const nameBytes = Buffer.from(name, "utf8");
  const symBytes = Buffer.from(symbol, "utf8");
  const HEAD = 4 * 32;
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
    enc(nameBytes) +
    enc(symBytes)
  );
}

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

  // Constructor: (authority, treasury, initVirtualQuote, minBuyQuote,
  //               graduationFeeBps, snipeTaxToLp)
  const initVirtualQuote = 30n * 10n ** 18n;
  const ctorArgs =
    encAddr(DEPLOYER.toString()) +
    encAddr(TREASURY.toString()) +
    encUint(initVirtualQuote) +
    encUint(10n ** 15n) + // minBuy 0.001
    encUint(0) +
    encUint(0) + // snipeTaxToLp = false -> tax to treasury, keeps this test's maths readable
    encAddr("0x0000000000000000000000000000000000000000"); // no Big Red factory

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
      number: 1n,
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
  const bought = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0), BUY);
  check(!bought.execResult.exceptionError, `buy of 1 ETH succeeded${bought.execResult.exceptionError ? ` (${bought.execResult.exceptionError})` : ""}`);

  const readClaimable = async (who) => {
    const r = await call(DEPLOYER, curve, SEL.claimable + encAddr(who));
    return BigInt(bytesToHex(r.execResult.returnValue) || "0x0");
  };

  const creatorOwed = await readClaimable(DEPLOYER.toString());
  const treasuryOwed = await readClaimable(TREASURY.toString());

  // With the snipe tax at 99%: afterTax = 0.01 ETH, fee = 1.30% of that.
  const afterTax = BUY - (BUY * 9900n) / 10000n;
  const fee = (afterTax * 130n) / 10000n;
  const expectedCreator = (fee * 70n) / 130n;
  const expectedLp = (fee * 20n) / 130n;
  const expectedTreasuryFromFee = fee - expectedCreator - expectedLp;
  const snipeTax = BUY - afterTax;

  check(
    creatorOwed === expectedCreator,
    `creator credited exactly 70/130 of the fee (${creatorOwed} wei)`,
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
    "the three legs still sum to exactly the fee — nothing stranded or double-paid"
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
  check(
    onChainProtocol === expectedTreasuryFromFee,
    `the protocol leg is HELD on chain at exactly 40/130 (${onChainProtocol} wei)`,
    `expected ${expectedTreasuryFromFee}`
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
    return BigInt(bytesToHex(r.execResult.returnValue) || "0x0");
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
  for (let i = 0; i < 40; i++) {
    const r = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0), 10n ** 19n, 100);
    if (r.execResult.exceptionError) break;
    buys += 1;
    const grad = await call(DEPLOYER, curve, SEL.graduate + encAddr(token), 0n, 100);
    if (!grad.execResult.exceptionError) {
      graduated = true;
      break;
    }
  }
  check(
    graduated || buys > 0,
    `curve traded ${buys} times of 10 ETH each at zero snipe tax`
  );

  // Whether it graduated on this buy or the previous one, the invariant that
  // matters is the same: once graduated, the curve is finalized and refuses
  // further trades.
  const afterGrad = await call(BUYER, curve, SEL.buy + encAddr(token) + encUint(0), 10n ** 18n, 100);
  check(
    !!afterGrad.execResult.exceptionError,
    "a graduated market REFUSES further curve buys (NotActive)"
  );

  const finalCurveBal = (await vm.stateManager.getAccount(curve))?.balance ?? 0n;
  const finalCreator = await readClaimable(DEPLOYER.toString());
  const finalTreasury = await readClaimable(TREASURY.toString());
  check(
    finalCurveBal >= finalCreator + finalTreasury,
    `after graduation the contract still covers every claim (${finalCurveBal} wei held)`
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
  check(rc("REFERRAL_FEE_BPS") === 10, `Solana referral 0.10% (${rc("REFERRAL_FEE_BPS")} bps)`);
  check(rc("LP_FEE_BPS") === 20, `Solana LP 0.20% (${rc("LP_FEE_BPS")} bps)`);
  check(rc("TREASURY_FEE_BPS") === 50, `Solana treasury 0.50% (${rc("TREASURY_FEE_BPS")} bps)`);
  check(
    rc("CREATOR_FEE_BPS") + rc("REFERRAL_FEE_BPS") + rc("LP_FEE_BPS") + rc("TREASURY_FEE_BPS") === 130,
    "Solana legs sum to 1.30%"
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
  const evmPool = fs
    .readFileSync(path.join(ROOT, "contracts/evm/SigmaPool.sol"), "utf8")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  // Read the pool's ACTUAL fee constants. Grepping for three words proved only
  // that nobody used the word "cliff" — a second tier under any other name
  // would have passed.
  const pc = (n) => Number(evmPool.match(new RegExp(`uint16 public constant ${n} = (\\d+)`))?.[1]);
  check(pc("SWAP_FEE_BPS") === 125, `Robinhood pool charges 1.25% (${pc("SWAP_FEE_BPS")} bps)`);
  check(
    pc("CREATOR_FEE_BPS") + pc("LP_FEE_BPS") + pc("HOUSE_FEE_BPS") === pc("SWAP_FEE_BPS"),
    "and its legs sum to that total"
  );
  check(
    (evmPool.match(/uint16 public constant \w*FEE_BPS/g) ?? []).length === 4,
    "there is exactly ONE fee schedule in the pool — no second tier under any name",
    `found: ${JSON.stringify(evmPool.match(/uint16 public constant \w*FEE_BPS/g))}`
  );
  check(
    !/marketCap|largeCap|reserveQuote \* [^;]*supply/i.test(evmPool),
    "and the pool never computes a market cap, so it cannot tier on one"
  );

  console.log(
    failures === 0
      ? `\nAttested against bytecode compiled by THIS run (solc ${MANIFEST.solcVersion}),\n` +
          "verified byte-for-byte against the sources on disk.\n" +
          "  • Robinhood 70/20/40 flat — BY EXECUTION in @ethereumjs/vm.\n" +
          "  • Solana bonding 50/10/20/50 and cliff 5/5/20 — BY SOURCE only.\n" +
          "    There is no in-process SVM here; the Anchor program's own\n" +
          "    compile-time assert is what fails the build if its legs stop summing.\n" +
          "Live-network verification remains blocked on a funded key.\n"
      : `\n${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
