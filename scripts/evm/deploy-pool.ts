/**
 * Deploy a SigmaPool for one graduated Robinhood token, then migrate into it.
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED. ──
 *
 *   npx tsx scripts/evm/deploy-pool.ts --token 0x… --creator 0x…
 *   npx tsx scripts/evm/deploy-pool.ts --token 0x… --creator 0x… --execute
 *
 * ── ORDER MATTERS AND IS NOT INTERCHANGEABLE ──
 * The pool must EXIST before `migrate` runs, because migrate transfers the LP
 * tokens and the raise to it and then calls `seed()`, which reads the balances
 * that just arrived. Deploying the pool after migrating would strand the whole
 * raise at an address with no code — which is why the launchpad also rejects a
 * destination with no codesize. This script does the two steps in the only
 * order that works, and stops if the first fails.
 *
 * The pool is per-token, so this runs once per graduation. It is an operator
 * action rather than a keeper today: making it automatic means giving a hot key
 * standing authority to migrate any market, and that trade-off is the founder's
 * to make, not a default to slip in.
 */

import { createPublicClient, createWalletClient, http, formatEther } from "viem";
import { attestedArtifact } from "./attestedArtifact";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";

import { robinhoodChain } from "../../src/lib/wallets/robinhoodChain";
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
function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

const MIGRATE_ABI = [
  {
    type: "function",
    name: "migrate",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "pool", type: "address" },
    ],
    outputs: [],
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

  // ATTESTED, not merely present on disk. See scripts/evm/attestedArtifact.ts:
  // a deploy is irreversible and had the weakest artifact guarantee in the
  // repo — a bare existsSync, while every harness refuses a stale or swapped
  // one. This compiles from source and refuses on any drift.
  const artifact = await attestedArtifact("SigmaPool");

  console.log("\n── Sigma pool · EVM deploy + migrate ────────────────────────");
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
    console.log("\n  DRY RUN — nothing was sent. Re-run with --execute to deploy and migrate.\n");
    return;
  }

  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) die("EVM_DEPLOYER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
  const account = privateKeyToAccount(pk as `0x${string}`);
  const publicClient = createPublicClient({ chain: robinhoodChain, transport: http() });
  const walletClient = createWalletClient({ account, chain: robinhoodChain, transport: http() });

  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`\n  deployer           ${account.address}`);
  console.log(`  balance            ${formatEther(balance)} ETH`);
  if (balance === 0n) die("Deployer has no ETH on this chain.");

  console.log("\n  [1/2] deploying pool…");
  const deployHash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode as `0x${string}`,
    args: [launchpad as `0x${string}`, token as `0x${string}`, creator as `0x${string}`, treasury as `0x${string}`],
  });
  const deployRcpt = await publicClient.waitForTransactionReceipt({ hash: deployHash });
  if (deployRcpt.status !== "success" || !deployRcpt.contractAddress) {
    die(`Pool deploy reverted. ${robinhoodChain.blockExplorers?.default.url}/tx/${deployHash}`);
  }
  const pool = deployRcpt.contractAddress;
  console.log(`  pool               ${pool}`);

  console.log("\n  [2/2] migrating the raise into it…");
  const migrateHash = await walletClient.writeContract({
    address: launchpad as `0x${string}`,
    abi: MIGRATE_ABI,
    functionName: "migrate",
    args: [token as `0x${string}`, pool],
  });
  const migRcpt = await publicClient.waitForTransactionReceipt({ hash: migrateHash });
  if (migRcpt.status !== "success") {
    // The pool exists but holds nothing. Say so plainly — re-running this
    // script would deploy a SECOND pool, which is not what anyone wants.
    die(
      `Migrate reverted. The pool at ${pool} is deployed but UNSEEDED. ` +
        `Do not re-run this script — call migrate(${token}, ${pool}) directly once the cause is fixed. ` +
        `${robinhoodChain.blockExplorers?.default.url}/tx/${migrateHash}`
    );
  }

  // Record it, or the indexer cannot price this market after graduation: the
  // curve's virtual reserves freeze at graduation and the pool is the only live
  // price source. Without the row the indexer reports GRADUATED_POOL_UNKNOWN
  // and skips, which is correct but leaves the token unpriced.
  try {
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
