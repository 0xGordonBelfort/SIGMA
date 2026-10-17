/**
 * Deploy SigmaGoldFactory to Robinhood Chain — one of the three factories that
 * scripts/evm/deploy-launchpad.ts binds, and a prerequisite of it. (The curve
 * calls into a FOURTH, bagworkFactory, bound later by the authority through the
 * re-pointable setBagworkConfig; it has no deploy script yet — see the bring-up.)
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED TO SPEND ANYTHING. ──
 * Same shape as deploy-launchpad.ts: a deploy is irreversible and costs real
 * gas on a mainnet L2, so the default has to be the safe one.
 *
 *   npx tsx scripts/evm/deploy-gold-factory.ts                      # dry run: plan, probe, print (mainnet)
 *   npx tsx scripts/evm/deploy-gold-factory.ts --testnet            # the same against the Robinhood testnet (46630)
 *   npx tsx scripts/evm/deploy-gold-factory.ts --testnet --execute  # deploys there with faucet ETH
 *   npx tsx scripts/evm/deploy-gold-factory.ts --execute            # deploys to MAINNET — real ETH, irreversible
 *
 * Required env (execute only):
 *   EVM_DEPLOYER_PRIVATE_KEY   0x-prefixed 32-byte key, funded with ETH on the chain
 *
 * WHY IT SHOULD EXIST BEFORE THE CURVE: the curve binds its Gold factory through
 * the one-shot `setGoldFactory`, which deploy-launchpad.ts sends in the same run
 * when NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM is set. A curve deployed without it
 * can still be bound later from the authority, but until then every
 * createLaunchSplit with a holders share reverts ZeroAddress.
 *
 * The factory has NO constructor arguments and no owner: anyone may call
 * `create`, and the thing it creates binds itself to `msg.sender` (the curve)
 * or to the arguments the curve passes. There is nothing to configure here —
 * which is exactly why a second deploy of the same factory is a mistake worth
 * refusing: the curve records the address it was given forever (setGoldFactory is one-shot).
 * If `NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM` already names a contract with code on this chain, this script
 * stops; pass `--replace` to deploy another one anyway.
 *
 * Order (docs/evm-bringup-2026-10-16.md): pool factory → Big Red factory →
 * Gold factory → the curve (deploy-launchpad.ts, which binds all three).
 */
import { createPublicClient, createWalletClient, http, formatEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { attestedArtifact } from "./attestedArtifact";
import { targetChain } from "./robinhoodTarget";

const EXECUTE = process.argv.includes("--execute");
const REPLACE = process.argv.includes("--replace");
const robinhoodChain = targetChain();
const ENV_NAME = "NEXT_PUBLIC_SIGMA_GOLD_FACTORY_EVM";

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

async function main() {
  // ATTESTED, not merely present on disk — the same guarantee the curve's
  // deploy has (scripts/evm/attestedArtifact.ts): compiled from source, and
  // refused on any drift between the artifact and this tree.
  const factoryArtifact = await attestedArtifact("SigmaGoldFactory");

  console.log("\n── SigmaGoldFactory · EVM deploy ─────────────────────────");
  console.log(`  chain              ${robinhoodChain.name} (${robinhoodChain.id})`);
  console.log(`  rpc                ${robinhoodChain.rpcUrls.default.http[0]}`);
  console.log(`  contract           SigmaGoldFactory (no constructor arguments)`);
  console.log(`  creates            one SigmaGoldToken per launch with a holders share (name, symbol, supply, creator, hour; launchpad = msg.sender)`);
  console.log(`  bound by           'setGoldFactory' on the curve — ONE-SHOT (AlreadySet on a second call); deploy-launchpad.ts binds it in the same run`);

  // ── The node must BE the chain the registry names ──
  // The RPC comes from evmRpcUrl("robinhood"): ROBINHOOD_RPC_URL when set in
  // the shell, the mainnet default otherwise. Every probe and refusal below
  // describes whatever that URL serves, so ask it its chain id first and stop
  // on a mismatch — a factory deployed to the wrong network is a wasted deploy
  // at best and a mis-bound curve at worst.
  const publicClient = createPublicClient({ chain: robinhoodChain, transport: http() });
  const nodeChainId = await publicClient.getChainId();
  if (nodeChainId !== robinhoodChain.id) {
    die(`The RPC serves chain ${nodeChainId}, not ${robinhoodChain.id} (${robinhoodChain.name}). Check ROBINHOOD_RPC_URL.`);
  }
  console.log(`  node chain id      ${nodeChainId} (matches the registry)`);

  // ── Refuse a duplicate factory ──
  // The env is how the curve's deploy finds this factory. If it already names
  // a contract WITH CODE on this chain, a second deploy is almost certainly an
  // accident (two factories, one of them bound to a curve forever).
  const existing = process.env[ENV_NAME];
  if (existing) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(existing)) die(`${ENV_NAME} must be a 0x address, got "${existing}"`);
    let code: string | undefined;
    try {
      code = await publicClient.getCode({ address: existing as `0x${string}` });
    } catch (e) {
      die(
        `Could not READ ${ENV_NAME}'s code on chain ${robinhoodChain.id}.\n` +
          `  ${e instanceof Error ? e.message : String(e)}\n` +
          "  The address may be fine and the RPC unreachable; a factory deploy is not something to repeat on a guess. Fix the RPC and re-run."
      );
    }
    if (code && code !== "0x") {
      if (!REPLACE) {
        die(
          `${ENV_NAME} (${existing}) already has code on chain ${robinhoodChain.id} — a SigmaGoldFactory is deployed.\n` +
            "  Nothing was sent. Pass --replace to deploy another one anyway (and then update the env and redeploy any curve that must use it)."
        );
      }
      console.log(`  replacing          ${existing} (has code; --replace given)`);
    } else {
      console.log(`  env names          ${existing} — NO CODE on this chain; deploying a real one`);
    }
  } else {
    console.log(`  env                ${ENV_NAME} unset — first deploy on this chain`);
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
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`\n  deployer           ${account.address}`);
  console.log(`  balance            ${formatEther(balance)} ETH`);
  if (balance === 0n) die("Deployer has no ETH on this chain. Fund it and retry.");

  const walletClient = createWalletClient({ account, chain: robinhoodChain, transport: http() });
  console.log("\n  deploying…");
  const hash = await walletClient.deployContract({
    abi: factoryArtifact.abi,
    bytecode: factoryArtifact.bytecode as `0x${string}`,
    args: [],
  });
  console.log(`  tx                 ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success" || !receipt.contractAddress) {
    die(`Deploy reverted. ${robinhoodChain.blockExplorers?.default.url}/tx/${hash}`);
  }
  // Read the code back from the chain before claiming success: a receipt with
  // an address and no code at it is the failure mode every bind below would
  // inherit as "configured in the env, revert on chain".
  const deployedCode = await publicClient.getCode({ address: receipt.contractAddress });
  if (!deployedCode || deployedCode === "0x") die(`No code at ${receipt.contractAddress} after the deploy — do not record it.`);

  console.log(`\n✓ SigmaGoldFactory deployed at ${receipt.contractAddress}`);
  console.log(`  ${robinhoodChain.blockExplorers?.default.url}/address/${receipt.contractAddress}`);
  console.log(`\n  Export this in the shell that will run deploy-launchpad.ts — a deploy-time input;`);
  console.log(`  the app never reads it (on chain it becomes the curve's goldFactory() getter):`);
  console.log(`    ${ENV_NAME}=${receipt.contractAddress}\n`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
