/**
 * Deploy a SigmaNFTCollection (ERC-721) to an EVM chain — Robinhood Chain, 4663.
 *
 * ── DRY RUN BY DEFAULT. `--execute` IS REQUIRED. ── Same rule as
 * deploy-launchpad.ts: a deploy is irreversible and costs real gas.
 *
 *   npx tsx scripts/evm/deploy-nft-collection.ts \
 *     --name "My Drop" --symbol DROP --supply 5000 \
 *     --price-usd 12 --eth-usd 2487 \
 *     --base-uri https://api.sigma.xyz/metadata/abc/
 *
 * ── THE PRICE IS GIVEN IN USD, NEVER IN ETH ──
 * `--price-usd` is mandatory and `--price-eth` does not exist. That is the
 * product rule reaching the tooling: an operator states dollars, the wei is
 * derived and echoed back, and no raw native figure is ever typed by a human.
 * `--eth-usd` must be stated for the same reason it is in the launchpad deploy —
 * the mint price is immutable once deployed, so the rate it came from belongs in
 * the deploy log rather than in whatever an API returned that second.
 *
 * ── WHAT THIS DOES NOT DO ──
 * It does not upload art or metadata. `--base-uri` must already serve METADATA
 * JSON at `<baseURI><tokenId>` — not the PNG directory. Two mappings matter and
 * neither fails loudly:
 *   - token ids are 1-based, generated items are 0-based, so token N is item N-1;
 *   - tokenURI must return the JSON document that REFERENCES the image, because
 *     that is what src/lib/mint/adapter.ts getMetadata parses.
 * The render worker writes the images (`collections/<id>/items/<index>.png`);
 * the metadata endpoint wraps them. With that in place the Robinhood path reuses
 * the whole upload -> weights -> generate -> preview chain unchanged.
 */

import { createPublicClient, createWalletClient, http, formatEther, parseEther } from "viem";
import { attestedArtifact } from "./attestedArtifact";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";
import path from "node:path";

import { robinhoodChain } from "../../src/lib/wallets/robinhoodChain";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const EXECUTE = process.argv.includes("--execute");

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

function required(name: string): string {
  const v = arg(name);
  if (!v) die(`--${name} is required.`);
  return v;
}

async function main() {
  const name = required("name");
  const symbol = required("symbol");
  const baseUri = required("base-uri");
  const supply = BigInt(required("supply"));
  const priceUsd = Number(required("price-usd"));
  const ethUsd = Number(required("eth-usd"));
  const maxPerWallet = BigInt(arg("max-per-wallet") ?? "0");

  if (!Number.isFinite(priceUsd) || priceUsd < 0) die("--price-usd must be a non-negative number.");
  if (!Number.isFinite(ethUsd) || ethUsd <= 0) die("--eth-usd must be a positive number.");
  if (supply === 0n) die("--supply must be greater than zero.");
  if (!baseUri.endsWith("/")) {
    die("--base-uri must end with '/' — tokenURI is baseURI + tokenId, so a missing slash silently produces wrong URIs.");
  }
  if (/\.(png|jpe?g|gif|webp|svg)\/?$/i.test(baseUri) || /\/items\/$/i.test(baseUri)) {
    die(
      "--base-uri looks like an IMAGE directory. tokenURI must return metadata JSON " +
        "that references the image, not the image itself — getMetadata parses it for " +
        "name/image/attributes and would return null for a PNG."
    );
  }

  const mintPriceWei = parseEther((priceUsd / ethUsd).toFixed(18));

  const creator = arg("creator") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(creator)) {
    die("--creator must be the creator's 0x payout address. Mint proceeds accrue to it, so it cannot be defaulted.");
  }
  const treasury = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM;
  if (!treasury || !/^0x[0-9a-fA-F]{40}$/.test(treasury)) {
    die("NEXT_PUBLIC_PLATFORM_TREASURY_EVM must be a 0x address.");
  }

  // ATTESTED, not merely present on disk. See scripts/evm/attestedArtifact.ts:
  // a deploy is irreversible and had the weakest artifact guarantee in the
  // repo — a bare existsSync, while every harness refuses a stale or swapped
  // one. This compiles from source and refuses on any drift.
  const artifact = await attestedArtifact("SigmaNFTCollection");

  console.log("\n── Sigma NFT collection · EVM deploy ────────────────────────");
  console.log(`  chain              ${robinhoodChain.name} (${robinhoodChain.id})`);
  console.log(`  name / symbol      ${name} / ${symbol}`);
  console.log(`  supply             ${supply}`);
  console.log(`  mint price         $${priceUsd}  (${formatEther(mintPriceWei)} ETH at $${ethUsd.toLocaleString()}/ETH)`);
  console.log(`  max per wallet     ${maxPerWallet === 0n ? "unlimited" : maxPerWallet}`);
  console.log(`  creator            ${creator}`);
  console.log(`  treasury           ${treasury}  (1.00% of mint proceeds)`);
  console.log(`  baseURI            ${baseUri}`);
  console.log(`  metadata           mutable until freezeMetadata() — one-way`);

  if (!EXECUTE) {
    console.log("\n  DRY RUN — nothing was sent. Re-run with --execute to deploy.\n");
    return;
  }

  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) die("EVM_DEPLOYER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key.");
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
    args: [name, symbol, baseUri, creator as `0x${string}`, treasury as `0x${string}`, supply, mintPriceWei, maxPerWallet],
  });
  console.log(`  tx                 ${hash}`);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") die(`Deploy reverted. ${robinhoodChain.blockExplorers?.default.url}/tx/${hash}`);

  console.log(`\n✓ SigmaNFTCollection deployed at ${receipt.contractAddress}`);
  console.log(`  ${robinhoodChain.blockExplorers?.default.url}/address/${receipt.contractAddress}`);
  console.log(`\n  Record it on the Collection row as contractAddress, with chain=ROBINHOOD.\n`);
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
