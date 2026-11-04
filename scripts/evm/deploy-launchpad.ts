/**
 * Deploy SigmaBondingCurve to an EVM chain (Robinhood Chain, 4663 by default).
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED TO SPEND ANYTHING. ──
 * This mirrors scripts/graduation-keeper.ts, which is dry-run unless `--execute`
 * is passed. A deploy is irreversible and costs real gas on a mainnet L2, so the
 * default has to be the safe one.
 *
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487                      # dry run (mainnet)
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487 --testnet            # dry run against the testnet (46630)
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487 --testnet --execute  # deploys there with faucet ETH
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487 --execute            # deploys to MAINNET — real ETH
 *   npx tsx scripts/evm/deploy-launchpad.ts --chain base --eth-usd 2487         # dry run, Base (8453), 4.2 ETH
 *   npx tsx scripts/evm/deploy-launchpad.ts --chain bsc --eth-usd 610           # dry run, BSC (56), 12.6 BNB; --eth-usd is BNB/USD here
 *
 * `--chain` keys and per-chain facts (graduation target, RPC env, explorer,
 * block time, snipe-tax timing) live in scripts/evm/chainTargets.ts. Without
 * `--chain` this is the Robinhood deploy it always was.
 *
 * Required env:
 *   EVM_DEPLOYER_PRIVATE_KEY   0x-prefixed 32-byte key, funded with the native asset on the target chain
 *   NEXT_PUBLIC_PLATFORM_TREASURY_EVM   the treasury address fees route to
 *
 * ── WHY --eth-usd IS MANDATORY AND NOT FETCHED ──
 * The quote scale decides where the curve graduates, in dollars, forever — it is
 * immutable on the deployed contract. Pulling a price from an oracle inside a
 * deploy script would make that number depend on whatever the API happened to
 * return in the second the command ran, with no record of it. Passing it
 * explicitly means the operator states the assumption, it is echoed back before
 * anything is signed, and it appears in the deploy log.
 *
 * ⚠️ THAT APPLIES TO THE MINIMUM BUY, NOT TO GRADUATION.
 * The graduation point is NATIVE — 4.2 ETH, mirroring Pons — and does not go
 * through a price at all. It used to: the operator typed a dollar target and
 * the wei was derived, which made an immutable on-chain constant depend on a
 * number typed at a command line, and encoded "match Solana's dollar raise" as
 * the goal when the goal is "match each chain's reference venue". The USD-first
 * rule is about what a USER sees, not about deriving a protocol constant.
 */

import { createPublicClient, createWalletClient, http, formatEther, parseEther } from "viem";
import { attestedArtifact } from "./attestedArtifact";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";

import { selectDeployTarget } from "./chainTargets";
import { FEE_TIERS } from "../../src/lib/launchpad/fees";

/* ── THE SPLIT THIS DEPLOY PRINTS IS READ, NEVER TYPED ──
 * bonding_evm, not dex_evm: this script deploys the BONDING stage, and the two
 * tiers are conceptually distinct even while their numbers agree. The figures
 * below are printed in BPS — bare integers, no % sign — which is exactly why
 * every percentage-shaped gate was blind to them; §8c of
 * scripts/verify-usd-surfaces.mjs is the axis that now covers this shape.
 */
const CURVE_TIER = FEE_TIERS.bonding_evm;
const SPLIT = CURVE_TIER.split;

/* ── The curve's shape, shared by both chains ── */
// programs/sigma-launchpad/src/constants.rs:17 and :26. The 85/30 RATIO is the
// curve's shape and is identical everywhere; the absolute graduation point is
// per-chain, below.
const CURVE_VIRTUAL_NUM = 30n;
const CURVE_GRADUATION_NUM = 85n;

/**
 * ⚠️ THE ROBINHOOD GRADUATION POINT. 4.2 ETH, NATIVE. FOUNDER-LOCKED.
 *
 * This mirrors PONS, the EVM reference venue, exactly as Solana's 85 SOL
 * mirrors PUMP.FUN. The two numbers differ because the reference venues differ
 * — not because either was converted into the other.
 *
 * ⚠️ IT IS NOT A USD TARGET, AND MUST NOT BECOME ONE AGAIN.
 * This was derived as `graduationUsd / ethUsd` with a $7,800 default, chosen to
 * equal 85 SOL in dollars. That is the wrong basis twice over: it makes an
 * immutable on-chain constant depend on a price typed at the command line, and
 * it treats "equal dollar raises across chains" as the goal when the goal is
 * "each chain's own reference implementation". If a later session asks why the
 * numbers differ, the answer is that those are the reference venues'
 * graduation points, not that one of them is an error.
 *
 * The invariants are identical on both chains and none of them is a number:
 * no external seed, no creator deposit, no protocol top-up, LP burned,
 * liquidity locked permanently. Only the graduation point differs.
 */
// Per chain since the 2026-11-01 review: 4.2 ETH on Robinhood (unchanged),
// Ethereum and Base; 12.6 BNB on BSC. See scripts/evm/chainTargets.ts.
const { target: DEPLOY_TARGET, chain: SELECTED_CHAIN } = selectDeployTarget();
const GRADUATION_TARGET_WEI = DEPLOY_TARGET.graduationTargetWei;
const NATIVE = DEPLOY_TARGET.nativeSymbol;
/** Mirrors of SigmaBondingCurve constants (review 2026-11-01): the
 *  graduation-fee cap (EVM-2) and the admin timelock window (EVM-1). */
const MAX_GRADUATION_FEE_BPS = 100; // SigmaBondingCurve.MAX_GRADUATION_FEE_BPS
const TIMELOCK_DELAY_HOURS = 48; // SigmaBondingCurve.TIMELOCK_DELAY
const TIMELOCK_GRACE_DAYS = 14; // SigmaBondingCurve.TIMELOCK_GRACE_PERIOD
/** MIN_BUY_LAMPORTS is 0.001 SOL (programs/sigma-launchpad/src/constants.rs:80). Expressed in USD so a
 *  minimum buy means the same thing to a person on either chain.
 *
 *  ⚠️ THE ONLY PRICE-SENSITIVE NUMBER IN THIS FILE, AND IT STOPS HERE.
 *  A dollar figure is used because a minimum buy is a claim about what a human
 *  can afford, which is denominated in dollars — hence `--eth-usd`, required
 *  for THIS and nothing else. Any ratio between SOL and ETH quoted nearby is
 *  spot at time of writing and irrelevant to the curve: GRADUATION_TARGET_WEI
 *  above is fixed at 4.2 ETH forever, exactly as Solana's is fixed at 85 SOL,
 *  and neither moves when its chain's unit reprices. Do not read a price
 *  comparison here as saying anything about either graduation point. */
const DEFAULT_MIN_BUY_USD = 0.1;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const EXECUTE = process.argv.includes("--execute");
// Mainnet 4663 by default; `--testnet` targets 46630 (scripts/evm/robinhoodTarget.ts);
// `--chain <key>` any entry of scripts/evm/chainTargets.ts. The name is kept
// from the Robinhood-only days: it is the SELECTED chain. The chain-id probe
// below refuses a node that is not the one selected.
const robinhoodChain = SELECTED_CHAIN;

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

async function main() {
  const ethUsdRaw = arg("eth-usd");
  if (!ethUsdRaw) {
    die(
      "--eth-usd is required — for the MINIMUM BUY only. The graduation point " +
        "is native (4.2 ETH, mirroring Pons) and does not depend on it.\n" +
        "  npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487"
    );
  }
  const ethUsd = Number(ethUsdRaw);
  if (!Number.isFinite(ethUsd) || ethUsd <= 0) die(`--eth-usd must be a positive number, got "${ethUsdRaw}"`);

  const minBuyUsd = Number(arg("min-buy-usd") ?? DEFAULT_MIN_BUY_USD);
  const graduationFeeBps = Number(arg("graduation-fee-bps") ?? 0);
  // MAX_GRADUATION_FEE_BPS on the contract (review 2026-11-01, EVM-2): the
  // constructor reverts above it, so refuse here before anything is signed.
  if (!Number.isInteger(graduationFeeBps) || graduationFeeBps < 0 || graduationFeeBps > MAX_GRADUATION_FEE_BPS) {
    die(`--graduation-fee-bps must be an integer 0..${MAX_GRADUATION_FEE_BPS} (the contract's cap), got "${arg("graduation-fee-bps")}"`);
  }
  // Default true: the snipe tax deepens the pool everyone eventually trades
  // against rather than being extracted to the treasury.
  const snipeTaxToLp = arg("snipe-tax-to") !== "treasury";

  // ── Derive the quote scale from the NATIVE graduation target ──
  // The contract computes graduationQuote = initVirtualQuote * 85 / 30, so to
  // land on 4.2 ETH the scale is the inverse. Done in bigint: a float round-trip
  // through parseEther is how a 4.2 becomes a 4.1999999999999996.
  const initVirtualQuote =
    (GRADUATION_TARGET_WEI * CURVE_VIRTUAL_NUM) / CURVE_GRADUATION_NUM;
  // 126e18 is not divisible by 85, so the derived scale lands the contract's own
  // graduation one wei UNDER the target. Stated rather than rounded away.
  const derivedGraduationWei =
    (initVirtualQuote * CURVE_GRADUATION_NUM) / CURVE_VIRTUAL_NUM;
  const minBuyQuote = parseEther((minBuyUsd / ethUsd).toFixed(18));

  const treasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM;
  if (!treasury || !/^0x[0-9a-fA-F]{40}$/.test(treasury)) {
    die("NEXT_PUBLIC_PLATFORM_TREASURY_EVM must be a 0x address — fees route there and it cannot be defaulted.");
  }

  // ATTESTED, not merely present on disk. See scripts/evm/attestedArtifact.ts:
  // a deploy is irreversible and had the weakest artifact guarantee in the
  // repo — a bare existsSync, while every harness refuses a stale or swapped
  // one. This compiles from source and refuses on any drift.
  const artifact = await attestedArtifact("SigmaBondingCurve");

  console.log("\n── Sigma bonding curve · EVM deploy ─────────────────────────");
  console.log(`  chain              ${robinhoodChain.name} (${robinhoodChain.id})`);
  console.log(`  rpc                ${robinhoodChain.rpcUrls.default.http[0]}`);
  console.log(`  treasury           ${treasury}`);
  console.log(`  ${NATIVE} reference      $${ethUsd.toLocaleString()}`);
  console.log(`  graduates at       ${formatEther(derivedGraduationWei)} ${NATIVE}   (target ${formatEther(GRADUATION_TARGET_WEI)}, at SELLOUT)`);
  console.log(`  block time         ${DEPLOY_TARGET.blockTimeNote}`);
  console.log(`  snipe-tax timing   ${DEPLOY_TARGET.snipeTaxNote}`);
  // The ratio is DERIVED rather than allowlisted. Both constants are declared
  // at the top of this file and are precisely what this line describes, so an
  // interpolation is shorter than an allowlist entry and maintains itself; an
  // allowlist entry would have to be re-proven in another file every time
  // either constant moved, which is the drift this whole pass exists to stop.
  console.log(
    `  initVirtualQuote   ${formatEther(initVirtualQuote)} ${NATIVE}   (${CURVE_GRADUATION_NUM}/${CURVE_VIRTUAL_NUM} curve shape preserved)`
  );
  console.log(`  minimum buy        $${minBuyUsd}  (${formatEther(minBuyQuote)} ${NATIVE})`);
  console.log(`  graduation fee     ${graduationFeeBps} bps   (contract cap: ${MAX_GRADUATION_FEE_BPS}; snapshotted per market)`);
  console.log(`  snipe tax goes to  ${snipeTaxToLp ? "LP reserve" : "treasury"}`);
  // Review 2026-11-04 (parity E1): the tier length is derived ON CHAIN from
  // block.chainid (SigmaBondingCurve `_snipeStepFor`); this is the figure the
  // selected target expects, and the read-back after the deploy must match it.
  console.log(
    `  snipe tax tier     ${DEPLOY_TARGET.snipeTaxStepSeconds} s per tier (rate halves each tier; none from ${3 * DEPLOY_TARGET.snipeTaxStepSeconds} s)`
  );
  // ⚠️ THREE LEGS, NOT FOUR, AND THE SLICE IS INSIDE THE CREATOR'S.
  // THIS IS THE REPAIR deploy-pool.ts ALREADY CARRIES, APPLIED TO ITS TWIN.
  // Both lines were right while bonding_evm stated the creator leg NET of the
  // slice (60). The tier now states the GROSS 70 (`referralInsideCreator`,
  // matching what SigmaBondingCurve actually pays an unreferred buy), which
  // made both of them arithmetically false against their own headline:
  //   · the four-addend line printed 70 + 20 + 10 + 40 and asserted "= 130",
  //     a sum that is 140 — the slice counted twice, once inside the creator's
  //     leg and once beside it;
  //   · `creator + referral` printed 80, a leg no contract pays in any
  //     referrer state, as the figure a creator "keeps".
  // An operator reads this banner holding the private key, at the one step
  // that cannot be undone, which is why this script derives from the tier at
  // all. §8c proves the figures are INTERPOLATED rather than typed; it cannot
  // check that the sentence built from them is true, so the shape is fixed
  // here and §8d (verify-usd-surfaces) now pins the arithmetic.
  console.log(
    `  fee split          creator ${SPLIT.creator} / lp ${SPLIT.lp} / treasury ${SPLIT.house} bps = ${CURVE_TIER.totalBps} (enforced in the contract)`
  );
  console.log(
    `                     the ${SPLIT.referral} bps team-wallet slice is carved from the CREATOR's ${SPLIT.creator}, not the treasury's ${SPLIT.house}`
  );
  console.log(
    `                     no team wallet → the creator keeps their full ${SPLIT.creator} · delegated → ${SPLIT.creator - SPLIT.referral} + ${SPLIT.referral}`
  );
  console.log(
    `                     treasury is its own ${SPLIT.house} in EVERY referrer state — Sigma never takes the slice`
  );
  // ⚠️ A ZERO HERE IS NOT A DEGRADED FEATURE — IT RE-OPENS A FUND TRAP.
  // `poolFactory` is immutable with no setter. Without it migrateStalled
  // reverts and the authority-only migrate() is once again the ONLY way the
  // raise can ever leave the contract: lose that key and lpReservedQuote — the
  // whole raise plus the LP leg — is unreachable by every function in the
  // contract, permanently.
  //
  // Echoing it was not enough. A warning printed above a wall of other lines is
  // not a decision, and the WORSE case printed no warning at all: a non-zero but
  // wrong address (an EOA, or the factory's address on another chain) rendered
  // as configured and still bricked the fallback. So this refuses by default,
  // like the treasury does, and VERIFIES the address has code rather than
  // trusting its shape.
  const poolFactoryEnv = process.env.NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM;
  // Review 2026-11-01 (EVM-1/6): migrate() now deploys the pool THROUGH this
  // factory and the constructor reverts on a zero or code-less address, so
  // there is no longer a --no-pool-factory escape hatch.
  if (process.argv.includes("--no-pool-factory")) {
    die("--no-pool-factory is retired: the curve's constructor now REQUIRES a pool factory (migrate deploys through it).");
  }
  if (!poolFactoryEnv) {
    die(
      "NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM is not set.\n" +
        "  poolFactory is IMMUTABLE and REQUIRED: migrate() and migrateStalled() both\n" +
        "  deploy the pool through it. Deploy SigmaPoolFactory to this chain first."
    );
  }
  if (poolFactoryEnv && !/^0x[0-9a-fA-F]{40}$/.test(poolFactoryEnv)) {
    die(`NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM must be a 0x address, got "${poolFactoryEnv}"`);
  }
  // ⚠️ VERIFY IT IS A CONTRACT, not merely a well-formed address, and do it
  // BEFORE the dry-run return — a dry run exists to catch exactly this. An EOA,
  // or the factory's address on a different chain, passes every shape check and
  // renders as configured; migrateStalled then reverts on its first call, long
  // afterwards, with the raise already locked behind it. poolFactory is
  // immutable, so this is the only moment the mistake is fixable.
  if (poolFactoryEnv) {
    const { createPublicClient: mkClient, http: httpT } = await import("viem");
    const probe = mkClient({ chain: robinhoodChain, transport: httpT() });
    // ⚠️ A FAILED READ IS NOT AN OBSERVATION. This was
    // `.catch(() => undefined)` feeding straight into `if (!code || code ===
    // "0x")`, so ANY RPC failure — wrong URL, node down, a timeout — was
    // reported as the definite on-chain fact "has NO CODE on chain 4663". The
    // operator is then told their configuration is wrong, in the one message
    // that says this is their last chance to fix an immutable field, about
    // something the script never looked at. Both outcomes still stop the
    // deploy — fail closed — but they are different facts and say so.
    let code: string | undefined;
    let readFailed: unknown = null;
    try {
      code = await probe.getCode({ address: poolFactoryEnv as `0x${string}` });
    } catch (e) {
      readFailed = e;
    }
    if (readFailed) {
      die(
        `Could not READ the pool factory's code on chain ${robinhoodChain.id}.\n` +
          `  ${readFailed instanceof Error ? readFailed.message : String(readFailed)}\n` +
          "  This says nothing about NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM — the address may be\n" +
          "  perfectly good and the RPC simply unreachable. poolFactory is immutable, so the\n" +
          "  deploy stops rather than proceed on an unverified address. Fix the RPC and re-run."
      );
    }
    if (!code || code === "0x") {
      die(
        `NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM (${poolFactoryEnv}) has NO CODE on chain ${robinhoodChain.id}.\n` +
          "  An EOA or a wrong-chain address passes every shape check and still bricks\n" +
          "  migrateStalled. poolFactory is immutable — this is the only chance to fix it."
      );
    }
  }
  // ⚠️ THE OTHER IMMUTABLE FACTORY, CHECKED THE SAME WAY. bigRedFactory is as
  // immutable as poolFactory and the treasury and got none of their validation:
  // no shape test, no code probe, echoed below as configured. The factory's
  // address on another chain — the exact case the poolFactory block names —
  // made every Big Red launch revert, permanently. Unset stays allowed (Big Red
  // is optional, not a fund trap); set-but-wrong does not.
  const bigRedFactoryEnv = process.env.NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM;
  if (bigRedFactoryEnv && !/^0x[0-9a-fA-F]{40}$/.test(bigRedFactoryEnv)) {
    die(`NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM must be a 0x address, got "${bigRedFactoryEnv}"`);
  }
  if (bigRedFactoryEnv) {
    const { createPublicClient: mkBigRedClient, http: bigRedHttp } = await import("viem");
    const bigRedProbe = mkBigRedClient({ chain: robinhoodChain, transport: bigRedHttp() });
    let bigRedCode: string | undefined;
    let bigRedReadFailed: unknown = null;
    try {
      bigRedCode = await bigRedProbe.getCode({ address: bigRedFactoryEnv as `0x${string}` });
    } catch (e) {
      bigRedReadFailed = e;
    }
    if (bigRedReadFailed) {
      die(
        `Could not READ the Big Red factory's code on chain ${robinhoodChain.id}.\n` +
          `  ${bigRedReadFailed instanceof Error ? bigRedReadFailed.message : String(bigRedReadFailed)}\n` +
          "  bigRedFactory is immutable, so the deploy stops rather than proceed on an unverified address."
      );
    }
    if (!bigRedCode || bigRedCode === "0x") {
      die(
        `NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM (${bigRedFactoryEnv}) has NO CODE on chain ${robinhoodChain.id}.\n` +
          "  A wrong-chain or EOA address makes every Big Red launch revert, and bigRedFactory is immutable."
      );
    }
  }
  // ⚠️ THE THIRD FACTORY, SAME DISCIPLINE, DIFFERENT BINDING. goldFactory is
  // not a constructor argument — the constructor's eight are encoded
  // positionally by every suite and harness, so the curve takes it through a
  // ONE-SHOT authority setter (setGoldFactory) after deploy. One-shot means a
  // wrong address here is as permanent as a wrong bigRedFactory, so it gets
  // the same shape test and code probe before anything is signed. Unset stays
  // allowed (Gold is optional, not a fund trap); set-but-wrong does not.
  const goldFactoryEnv = process.env.NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM;
  if (goldFactoryEnv && !/^0x[0-9a-fA-F]{40}$/.test(goldFactoryEnv)) {
    die(`NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM must be a 0x address, got "${goldFactoryEnv}"`);
  }
  if (goldFactoryEnv) {
    const { createPublicClient: mkGoldClient, http: goldHttp } = await import("viem");
    const goldProbe = mkGoldClient({ chain: robinhoodChain, transport: goldHttp() });
    let goldCode: string | undefined;
    let goldReadFailed: unknown = null;
    try {
      goldCode = await goldProbe.getCode({ address: goldFactoryEnv as `0x${string}` });
    } catch (e) {
      goldReadFailed = e;
    }
    if (goldReadFailed) {
      die(
        `Could not READ the Gold factory's code on chain ${robinhoodChain.id}.\n` +
          `  ${goldReadFailed instanceof Error ? goldReadFailed.message : String(goldReadFailed)}\n` +
          "  setGoldFactory is one-shot, so the deploy stops rather than proceed on an unverified address."
      );
    }
    if (!goldCode || goldCode === "0x") {
      die(
        `NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM (${goldFactoryEnv}) has NO CODE on chain ${robinhoodChain.id}.\n` +
          "  A wrong-chain or EOA address makes every Gold launch revert, and setGoldFactory cannot be redone."
      );
    }
  }
  console.log(
    `  Pool factory       ${poolFactoryEnv ?? "⚠️  UNSET (--no-pool-factory) — migrateStalled disabled, the raise would have ONE authority-gated exit"}`
  );
  console.log(
    `  Big Red factory    ${bigRedFactoryEnv ?? "(unset — Big Red unavailable)"}`
  );
  console.log(
    `  Gold factory       ${goldFactoryEnv ?? "(unset — Gold unavailable)"}${goldFactoryEnv ? "   (set after deploy via setGoldFactory, one-shot)" : ""}`
  );

  // ── The node must BE chain 4663 ── The RPC is evmRpcUrl("robinhood"):
  // ROBINHOOD_RPC_URL when set, the mainnet default otherwise. The code probes
  // above describe whatever that URL serves; a curve deployed to the wrong
  // network with these immutables is unrecoverable. Read-only, so it runs on
  // the dry path too and the operator sees it before deciding to execute.
  {
    const { createPublicClient: mkProbe, http: httpProbe } = await import("viem");
    const nodeChainId = await mkProbe({ chain: robinhoodChain, transport: httpProbe() }).getChainId();
    if (nodeChainId !== robinhoodChain.id) {
      die(`The RPC serves chain ${nodeChainId}, not ${robinhoodChain.id} (${robinhoodChain.name}). Check ${DEPLOY_TARGET.rpcEnv}.`);
    }
    console.log(`  node chain id      ${nodeChainId} (matches the registry)`);
  }

  if (!EXECUTE) {
    console.log("\n  DRY RUN — nothing was sent. Re-run with --execute to deploy.\n");
    return;
  }

  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    die("EVM_DEPLOYER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
  }
  const account = privateKeyToAccount(pk as `0x${string}`);

  const publicClient = createPublicClient({ chain: robinhoodChain, transport: http() });
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`\n  deployer           ${account.address}`);
  console.log(`  balance            ${formatEther(balance)} ${NATIVE}`);
  if (balance === 0n) die(`Deployer has no ${NATIVE} on this chain. Fund it and retry.`);

  const walletClient = createWalletClient({ account, chain: robinhoodChain, transport: http() });
  console.log("\n  deploying…");
  const hash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode as `0x${string}`,
    args: [
      account.address, // authority
      treasury as `0x${string}`,
      initVirtualQuote,
      minBuyQuote,
      graduationFeeBps,
      snipeTaxToLp,
      // Deploy SigmaBigRedFactory first and set this, or Big Red is
      // unavailable and a creator asking for it gets a clean revert rather than
      // a market that silently has no vault.
      (bigRedFactoryEnv ?? "0x0000000000000000000000000000000000000000") as `0x${string}`,
      // ⚠️ SET THIS. Deploy SigmaPoolFactory first. Without it `migrateStalled`
      // reverts, and migrate() — which is authority-only by design — is once
      // again the ONLY way the raise can ever leave this contract. A zero here
      // is not a degraded feature; it re-opens the fund trap the fallback
      // exists to close.
      // The binding verified above — shape and code probe — as bigRedFactory's
      // is, not a second read of the env.
      poolFactoryEnv as `0x${string}`,
    ],
  });
  console.log(`  tx                 ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") die(`Deploy reverted. ${robinhoodChain.blockExplorers?.default.url}/tx/${hash}`);

  console.log(`\n✓ SigmaBondingCurve deployed at ${receipt.contractAddress}`);
  // ⚠️ READ THE SNIPE STEP BACK. The contract picks it from block.chainid, so a
  // deploy to a chain whose id is not the selected target's (wrong RPC, a fork)
  // would ship a curve whose anti-snipe runs on the wrong clock. Refuse loudly.
  if (receipt.contractAddress) {
    const step = (await publicClient.readContract({
      address: receipt.contractAddress,
      abi: artifact.abi,
      functionName: "snipeTaxStep",
    })) as number | bigint;
    if (Number(step) !== DEPLOY_TARGET.snipeTaxStepSeconds) {
      die(
        `snipeTaxStep() read back ${step}, but ${DEPLOY_TARGET.key} expects ${DEPLOY_TARGET.snipeTaxStepSeconds}. ` +
          `The RPC is not chain ${DEPLOY_TARGET.chainId}, or _snipeStepFor and chainTargets.ts disagree.`
      );
    }
    console.log(`  snipeTaxStep()     ${step} s — matches ${DEPLOY_TARGET.key}`);
  }
  console.log(`  ${robinhoodChain.blockExplorers?.default.url}/address/${receipt.contractAddress}`);

  // The one-shot Gold binding, sent by the deployer — which IS the authority,
  // since the constructor above pinned `account.address` there. Done in the
  // same run so a deploy never leaves a curve whose Gold factory is "set in
  // the env but not on chain": the env var would read as configured while
  // every Gold launch reverted ZeroAddress.
  if (goldFactoryEnv && receipt.contractAddress) {
    console.log("\n  binding the Gold factory (setGoldFactory, one-shot)…");
    const bindHash = await walletClient.writeContract({
      address: receipt.contractAddress,
      abi: artifact.abi,
      functionName: "setGoldFactory",
      args: [goldFactoryEnv as `0x${string}`],
    });
    console.log(`  tx                 ${bindHash}`);
    const bindReceipt = await publicClient.waitForTransactionReceipt({ hash: bindHash });
    if (bindReceipt.status !== "success") {
      die(
        `setGoldFactory reverted. The curve is deployed WITHOUT Gold; call setGoldFactory(${goldFactoryEnv}) ` +
          `from the authority to finish. ${robinhoodChain.blockExplorers?.default.url}/tx/${bindHash}`
      );
    }
    console.log(`✓ Gold factory bound: ${goldFactoryEnv}`);
  } else {
    console.log("\n  Gold factory not bound (NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM unset) — a createLaunchSplit with a holders share reverts until setGoldFactory is called.");
  }

  // Review 2026-11-01 (EVM-1): the deployer EOA is only the BOOTSTRAP
  // authority (it has to send setGoldFactory / setBagworkConfig above). Hand
  // it to a multisig through the timelock, two-step:
  console.log(`\n  NEXT: move authority to a Safe (${TIMELOCK_DELAY_HOURS} h timelock, then the Safe accepts):`);
  console.log(`    1. authority: scheduleAdmin(abi.encodeCall(transferAuthority, (SAFE)))`);
  console.log(`    2. ≥${TIMELOCK_DELAY_HOURS} h later, within ${TIMELOCK_GRACE_DAYS} days: executeAdmin(<same calldata>)`);
  console.log(`    3. from the Safe: acceptAuthority()`);

  console.log(`\n  Set this in your env so the app can find it:`);
  console.log(`    NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM=${receipt.contractAddress}\n`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
