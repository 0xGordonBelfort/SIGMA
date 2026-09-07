/**
 * Deploy SigmaBondingCurve to an EVM chain (Robinhood Chain, 4663 by default).
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED TO SPEND ANYTHING. ──
 * This mirrors scripts/graduation-keeper.ts, which is dry-run unless `--execute`
 * is passed. A deploy is irreversible and costs real gas on a mainnet L2, so the
 * default has to be the safe one.
 *
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487            # dry run
 *   npx tsx scripts/evm/deploy-launchpad.ts --eth-usd 2487 --execute  # deploys
 *
 * Required env:
 *   EVM_DEPLOYER_PRIVATE_KEY   0x-prefixed 32-byte key, funded with ETH on 4663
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
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";

import { robinhoodChain } from "../../src/lib/wallets/robinhoodChain";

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
const GRADUATION_TARGET_WEI = 4_200_000_000_000_000_000n; // 4.2 ETH
/** MIN_BUY_LAMPORTS is 0.001 SOL (constants.rs:50) — about $0.09. Expressed in
 *  USD so it means the same thing on a chain whose unit is worth 27x more. */
const DEFAULT_MIN_BUY_USD = 0.1;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const EXECUTE = process.argv.includes("--execute");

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

  const artifactPath = path.join(__dirname, "../../build/evm/SigmaBondingCurve.json");
  if (!fs.existsSync(artifactPath)) die("build/evm/SigmaBondingCurve.json missing — run `npm run compile:evm` first.");
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));

  console.log("\n── Sigma bonding curve · EVM deploy ─────────────────────────");
  console.log(`  chain              ${robinhoodChain.name} (${robinhoodChain.id})`);
  console.log(`  rpc                ${robinhoodChain.rpcUrls.default.http[0]}`);
  console.log(`  treasury           ${treasury}`);
  console.log(`  ETH reference      $${ethUsd.toLocaleString()}`);
  console.log(`  graduates at       ${formatEther(derivedGraduationWei)} ETH   (target ${formatEther(GRADUATION_TARGET_WEI)}, mirrors Pons)`);
  console.log(`  initVirtualQuote   ${formatEther(initVirtualQuote)} ETH   (85/30 curve shape preserved)`);
  console.log(`  minimum buy        $${minBuyUsd}  (${formatEther(minBuyQuote)} ETH)`);
  console.log(`  graduation fee     ${graduationFeeBps} bps`);
  console.log(`  snipe tax goes to  ${snipeTaxToLp ? "LP reserve" : "treasury"}`);
  console.log(`  fee split          creator 70 / lp 20 / treasury 40 bps = 130 (enforced in the contract)`);
  // ⚠️ ECHOED BECAUSE A ZERO HERE IS NOT A DEGRADED FEATURE. Without a pool
  // factory, migrateStalled reverts and the authority-only migrate() is once
  // again the ONLY way the raise can ever leave the contract — the exact fund
  // trap the fallback exists to close. It has to be visible before signing,
  // like every other immutable on this screen.
  const poolFactoryEnv = process.env.NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM;
  console.log(
    `  Pool factory       ${poolFactoryEnv ?? "⚠️  UNSET — migrateStalled disabled, the raise would have ONE authority-gated exit"}`
  );
  console.log(
    `  Big Red factory    ${process.env.NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM ?? "(unset — Big Red unavailable)"}`
  );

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
  console.log(`  balance            ${formatEther(balance)} ETH`);
  if (balance === 0n) die("Deployer has no ETH on this chain. Fund it and retry.");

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
      (process.env.NEXT_PUBLIC_SIGMA_BIGRED_FACTORY_EVM ??
        "0x0000000000000000000000000000000000000000") as `0x${string}`,
      // ⚠️ SET THIS. Deploy SigmaPoolFactory first. Without it `migrateStalled`
      // reverts, and migrate() — which is authority-only by design — is once
      // again the ONLY way the raise can ever leave this contract. A zero here
      // is not a degraded feature; it re-opens the fund trap the fallback
      // exists to close.
      (process.env.NEXT_PUBLIC_SIGMA_POOL_FACTORY_EVM ??
        "0x0000000000000000000000000000000000000000") as `0x${string}`,
    ],
  });
  console.log(`  tx                 ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") die(`Deploy reverted. ${robinhoodChain.blockExplorers?.default.url}/tx/${hash}`);

  console.log(`\n✓ SigmaBondingCurve deployed at ${receipt.contractAddress}`);
  console.log(`  ${robinhoodChain.blockExplorers?.default.url}/address/${receipt.contractAddress}`);
  console.log(`\n  Set this in your env so the app can find it:`);
  console.log(`    NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM=${receipt.contractAddress}\n`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
