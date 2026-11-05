/**
 * Migrate one graduated token's raise into a fresh SigmaPool.
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED. ──
 *
 *   npx tsx scripts/evm/deploy-pool.ts --token 0x… --creator 0x…
 *   npx tsx scripts/evm/deploy-pool.ts --token 0x… --creator 0x… --execute
 *   npx tsx scripts/evm/deploy-pool.ts --chain base --token 0x… --creator 0x…   (see chainTargets.ts)
 *
 * ── ONE CALL SINCE THE 2026-11-01 REVIEW (EVM-1 / EVM-6) ──
 * This used to deploy a pool from the operator's key and then call
 * `migrate(token, pool)`, which trusted whatever address the authority
 * passed: a compromised or mistaken key could seed the raise into a contract
 * of its own. `migrate(token)` now deploys the pool THROUGH the curve's
 * immutable poolFactory — exactly as the permissionless `migrateStalled` does
 * — seeds it, and returns its address. Nothing to deploy here, nothing to
 * pass, and no half-done state (deployed but unseeded) to recover from.
 *
 * The pool is per-token, so this runs once per graduation. It is an operator
 * action rather than a keeper today: making it automatic means giving a hot key
 * standing authority to migrate any market, and that trade-off is the founder's
 * to make, not a default to slip in.
 */

import { createPublicClient, createWalletClient, http, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";

import { selectDeployTarget } from "./chainTargets";
import { FEE_TIERS, feeLabel } from "../../src/lib/launchpad/fees";

/* ── EVERY RATE THIS SCRIPT PRINTS COMES FROM THE MASTER MODEL ──
 * The creator leg in the --creator refusal below was TYPED, and it went stale
 * at the creator-pays migration: the operator holding the private key was told
 * the superseded figure, at the one step that cannot be undone, with no gate
 * covering it (§8's corpus was src/ only). Read the tier instead — dex_evm is
 * the schedule SigmaPool.sol enforces on a graduated market — and the screen
 * cannot drift from the model again.
 */
const POOL_TIER = FEE_TIERS.dex_evm;
const SPLIT = POOL_TIER.split;
/** One leg as a BARE 2-decimal figure, which is how the split line below has
 *  always rendered them — the total carries the % sign, the legs do not.
 *  Derived from feeLabel so a single function decides how a rate is spelled. */
const leg = (bps: number) => feeLabel(bps).replace("%", "");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const EXECUTE = process.argv.includes("--execute");
// Robinhood by default (`--testnet` for 46630); `--chain <key>` per chainTargets.ts.
// The name is kept from the Robinhood-only days: it is the SELECTED chain.
const { target: DEPLOY_TARGET, chain: robinhoodChain } = selectDeployTarget();
function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

const MIGRATE_ABI = [
  {
    type: "function",
    name: "migrate",
    stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }],
    outputs: [{ name: "pool", type: "address" }],
  },
] as const;

async function main() {
  const token = arg("token") ?? "";
  const creator = arg("creator") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(token)) die("--token must be the launched ERC-20's 0x address.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(creator)) {
    die(
      `--creator must be the creator's 0x address. PROVENANCE ONLY: the ${feeLabel(SPLIT.creator)} ` +
        "swap leg is routed to whoever the MARKET names (Market.bigRed, else the " +
        "creator), passed to the pool by migrate() — so a typo here cannot " +
        "misroute fees, which it could when this flag was the fee recipient."
    );
  }

  const launchpad = process.env.NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM;
  if (!launchpad || !/^0x[0-9a-fA-F]{40}$/.test(launchpad)) {
    die("NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM must be the deployed bonding-curve address.");
  }
  const treasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM;
  if (!treasury || !/^0x[0-9a-fA-F]{40}$/.test(treasury)) {
    die("NEXT_PUBLIC_PLATFORM_TREASURY_EVM must be a 0x address.");
  }

  // No artifact: the pool's bytecode is the poolFactory's, fixed when the
  // factory was deployed (and attested then, by deploy-pool-factory.ts).

  console.log("\n── Sigma pool · EVM migrate (factory-deployed pool) ─────────");
  console.log(`  chain              ${robinhoodChain.name} (${robinhoodChain.id})`);
  console.log(`  token              ${token}`);
  console.log(`  launchpad          ${launchpad}`);
  console.log(`  creator            ${creator}  (provenance; the fee recipient comes from the market)`);
  console.log(`  treasury           ${treasury}`);
  // ⚠️ THREE LEGS, NOT FOUR, AND THE SLICE IS INSIDE THE CREATOR'S.
  // This printed "creator · LP · referral · house" as four addends and
  // "creator keeps their full creator+referral". Both were right while
  // dex_evm stated the creator leg NET of the slice (60). The tier now states
  // the GROSS 70 (`referralInsideCreator`, matching what SigmaPool actually
  // pays an unreferred swap), so the four-addend line summed to 1.40 against
  // its own 1.30% headline and the "full" figure read 0.80. An operator reads
  // this banner holding the private key, at the one step that cannot be
  // undone — which is the reason this script derives from the tier at all.
  console.log(
    `  swap fee           ${feeLabel(POOL_TIER.totalBps)}  (${leg(SPLIT.creator)} creator · ${leg(SPLIT.lp)} LP · ${leg(SPLIT.house)} house)`
  );
  console.log(
    `                     the ${leg(SPLIT.referral)} team-wallet slice is carved from the CREATOR's ${leg(SPLIT.creator)}, not Sigma's`
  );
  console.log(
    `                     no team wallet → creator keeps their full ${leg(SPLIT.creator)} · self-referral → the same ${leg(SPLIT.creator)} · delegated → ${leg(SPLIT.creator - SPLIT.referral)} + ${leg(SPLIT.referral)}`
  );
  console.log(
    `                     house is ${leg(SPLIT.house)} in EVERY referrer state — Sigma never takes the slice`
  );
  console.log(`  seed liquidity     LOCKED forever — no path burns the seed shares`);
  console.log(`  LP rewards         swap fee only; no protocol-margin subsidy exists`);

  if (!EXECUTE) {
    console.log("\n  DRY RUN — nothing was sent. Re-run with --execute to migrate.\n");
    return;
  }

  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) die("EVM_DEPLOYER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
  const account = privateKeyToAccount(pk as `0x${string}`);
  const publicClient = createPublicClient({ chain: robinhoodChain, transport: http() });
  const walletClient = createWalletClient({ account, chain: robinhoodChain, transport: http() });

  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`\n  deployer           ${account.address}`);
  console.log(`  balance            ${formatEther(balance)} ${DEPLOY_TARGET.nativeSymbol}`);
  if (balance === 0n) die(`Deployer has no ${DEPLOY_TARGET.nativeSymbol} on this chain.`);

  // Simulate first: it surfaces a revert (not graduated, already migrated,
  // not the authority) before anything is signed, and returns the address the
  // factory will deploy to. The authority must be this key — if authority has
  // moved to a Safe, propose this same call there instead.
  console.log("\n  migrating the raise into a factory-deployed pool…");
  const sim = await publicClient.simulateContract({
    account,
    address: launchpad as `0x${string}`,
    abi: MIGRATE_ABI,
    functionName: "migrate",
    args: [token as `0x${string}`],
  });
  const migrateHash = await walletClient.writeContract(sim.request);
  const migRcpt = await publicClient.waitForTransactionReceipt({ hash: migrateHash });
  if (migRcpt.status !== "success") {
    // One transaction: a revert leaves nothing behind, so a re-run is safe.
    die(`Migrate reverted. Nothing was deployed. ${robinhoodChain.blockExplorers?.default.url}/tx/${migrateHash}`);
  }
  const pool = sim.result;
  const poolCode = await publicClient.getCode({ address: pool });
  if (!poolCode || poolCode === "0x") {
    die(`Migrate succeeded but ${pool} (the simulated address) has no code — read Market.pool on the curve to find the pool.`);
  }
  console.log(`  pool               ${pool}`);

  // Record it, or the indexer cannot price this market after graduation: the
  // curve's virtual reserves freeze at graduation and the pool is the only live
  // price source. Without the row the indexer reports GRADUATED_POOL_UNKNOWN
  // and skips, which is correct but leaves the token unpriced.
  if (DEPLOY_TARGET.key !== "robinhood" && DEPLOY_TARGET.key !== "robinhood-testnet") {
    console.warn(`  ⚠️  ${DEPLOY_TARGET.name} has no TokenLaunch chain in the app yet — not recording. Pool: ${pool.toLowerCase()}`);
  } else try {
    const { prisma } = await import("../../src/lib/prisma");
    const updated = await prisma.tokenLaunch.updateMany({
      where: { chain: "robinhood", contractAddress: token.toLowerCase() },
      data: { poolAddress: pool.toLowerCase(), status: "GRADUATED" },
    });
    console.log(`  recorded on ${updated.count} TokenLaunch row(s)`);
    if (updated.count === 0) {
      console.warn(
        `  ⚠️  No row matched contractAddress=${token.toLowerCase()}. Set poolAddress manually or the indexer will skip this market.`
      );
    }
  } catch (e) {
    console.warn(
      `  ⚠️  Pool is live but could not be recorded: ${(e as Error).message}\n` +
        `      Set TokenLaunch.poolAddress = ${pool.toLowerCase()} manually.`
    );
  }

  console.log(`\n✓ Pool live and seeded at ${pool}`);
  console.log(`  ${robinhoodChain.blockExplorers?.default.url}/address/${pool}\n`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
