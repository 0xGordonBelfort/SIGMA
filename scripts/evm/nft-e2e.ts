/**
 * nft-e2e.ts — the EVM NFT mint, proven end to end on a real chain with the
 * SAME artifact and the SAME verification functions the app uses.
 *
 *   npx tsx scripts/evm/nft-e2e.ts --target robinhood-testnet
 *   npx tsx scripts/evm/nft-e2e.ts --target sepolia
 *   npx tsx scripts/evm/nft-e2e.ts --target mainnet-fork [--rpc http://127.0.0.1:8545]
 *   npx tsx scripts/evm/nft-e2e.ts --target <any> --dry      (plan only — no RPC, no tx)
 *
 *   Real-value targets (NEVER run by an agent; the founder's call, real ETH):
 *   npx tsx scripts/evm/nft-e2e.ts --target ethereum  --real-funds
 *   npx tsx scripts/evm/nft-e2e.ts --target robinhood --real-funds
 *
 * Options: --rpc <url> overrides the target's RPC; --env-file <path> (default
 * <repo>/.env) is loaded IN-PROCESS (process.loadEnvFile) and nothing from it
 * is printed.
 *
 * ── WHAT IT DOES ──
 *  1. Derives the deployer (EVM_DEPLOYER_PRIVATE_KEY on testnets/mainnet;
 *     anvil's dev account 0 on a fork) — it is the TREASURY of the proof
 *     collection, as prior rehearsals used it.
 *  2. Generates two throwaway keys, CREATOR and BUYER (never printed), and
 *     funds each with the minimum the steps below need, from the deployer.
 *  3. CREATOR deploys SigmaBasicNFT exactly the way the app's hook does
 *     (encodeDeployData over src/lib/evm/nft/sigmaBasicNftArtifact.ts, a
 *     contract-creation tx with no `to`), royaltyBps 250, a tiny price.
 *  4. verifyEvmCollectionDeploy (src/lib/evm/nft/evmNftVerify.ts — the
 *     function /evm/confirm runs) must accept it.
 *  5. BUYER: a wrong payment must revert; mint(1) with the exact value.
 *     readEvmMintsFromTx (the function /evm/mints runs) must return token 1
 *     to the buyer at the price.
 *  6. claimable[treasury] == price·100/10000, claimable[creator] == the rest.
 *  7. A secondary-sale royalty: BUYER sends R wei to the contract
 *     (receive()), royaltyInfo declares 100+250 bps to the contract,
 *     splitRoyalty() books R·100/350 to the treasury and the rest to the
 *     creator.
 *  8. claim() from CREATOR and from the treasury; each balance delta must
 *     equal the claimable amount net of that tx's gas; the contract ends at 0.
 *  9. On testnets, sweeps what is left on the two throwaways back to the
 *     deployer.
 * Prints ONE JSON summary with every tx hash and every asserted number.
 * Exits non-zero on any failed assertion.
 */
import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeDeployData,
  encodeFunctionData,
  http,
  type Account,
  type Chain,
  type Hash,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { mainnet, sepolia } from "viem/chains";

import {
  SIGMA_BASIC_NFT_ABI,
  SIGMA_BASIC_NFT_BYTECODE,
  SIGMA_BASIC_NFT_BYTECODE_SHA256,
} from "../../src/lib/evm/nft/sigmaBasicNftArtifact";
import {
  checkDeployedCollection,
  constructorArgs,
  readEvmMintsFromTx,
  runtimeMatchesSigmaBasicNft,
  splitMintProceeds,
  splitRoyaltyAmount,
  verifyEvmCollectionDeploy,
  type EvmDeployArgs,
} from "../../src/lib/evm/nft/evmNftVerify";

const ROOT = path.resolve(__dirname, "../..");
const argv = process.argv.slice(2);
const flag = (n: string) => argv.includes(`--${n}`);
const opt = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

function die(msg: string): never {
  console.error(`\n✗ nft-e2e: ${msg}\n`);
  process.exit(2);
}

// ── Environment, in-process, never echoed ─────────────────────────────────
const envFile = opt("env-file") ?? path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  try {
    (process as unknown as { loadEnvFile: (p: string) => void }).loadEnvFile(envFile);
  } catch (e) {
    die(`could not load ${envFile}: ${(e as Error).message}`);
  }
}

// ── Targets ────────────────────────────────────────────────────────────────
type TargetKey = "robinhood-testnet" | "sepolia" | "mainnet-fork" | "ethereum" | "robinhood";
type Target = { key: TargetKey; chainId: number; rpc: string; real: boolean; fork: boolean; name: string };

function target(): Target {
  const key = opt("target") as TargetKey | undefined;
  const rpcOverride = opt("rpc");
  switch (key) {
    case "robinhood-testnet":
      return { key, chainId: 46630, name: "Robinhood Chain Testnet", rpc: rpcOverride ?? process.env.ROBINHOOD_TESTNET_RPC_URL ?? "https://rpc.testnet.chain.robinhood.com", real: false, fork: false };
    case "sepolia":
      return { key, chainId: 11155111, name: "Ethereum Sepolia", rpc: rpcOverride ?? process.env.ETHEREUM_SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com", real: false, fork: false };
    case "mainnet-fork":
      return { key, chainId: 1, name: "Ethereum mainnet (LOCAL anvil fork)", rpc: rpcOverride ?? "http://127.0.0.1:8545", real: false, fork: true };
    case "ethereum":
      return { key, chainId: 1, name: "Ethereum mainnet (REAL ETH)", rpc: rpcOverride ?? process.env.ETHEREUM_RPC_URL ?? "https://eth.drpc.org", real: true, fork: false };
    case "robinhood":
      return { key, chainId: 4663, name: "Robinhood Chain (REAL ETH)", rpc: rpcOverride ?? process.env.ROBINHOOD_RPC_URL ?? "https://rpc.mainnet.chain.robinhood.com", real: true, fork: false };
    default:
      return die("--target robinhood-testnet | sepolia | mainnet-fork (or ethereum / robinhood with --real-funds)");
  }
}

const T = target();
const DRY = flag("dry");
if (T.real && !flag("real-funds")) {
  die(`${T.name} spends REAL ETH. Re-run with --real-funds only if you intend that.`);
}
if (T.fork && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/.test(T.rpc)) {
  die(`mainnet-fork must point at a LOCAL anvil fork (http://127.0.0.1:8545), not ${T.rpc.replace(/\/\/.*@/, "//***@")}.`);
}

const chain: Chain =
  T.chainId === 1
    ? defineChain({ ...mainnet, rpcUrls: { default: { http: [T.rpc] } } })
    : T.chainId === 11155111
      ? defineChain({ ...sepolia, rpcUrls: { default: { http: [T.rpc] } } })
      : defineChain({
          id: T.chainId,
          name: T.name,
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: { default: { http: [T.rpc] } },
        });

// ── The proof's parameters ─────────────────────────────────────────────────
const ROYALTY_BPS = 250;
const MAX_SUPPLY = 3n;
const MINT_PRICE_WEI = 10_000_000_000_000n; // 0.00001 ETH
const ROYALTY_SENT_WEI = 7_000_000_000_000n; // R — a simulated secondary-sale royalty
const RUN_ID = `e2e-${Date.now().toString(36)}`;
const BASE_URI = `https://sigma.invalid/api/collections/${RUN_ID}/token/`;

// Gas allowances per step, generous; funding = allowance × fee cap × 2.
const GAS = { mint: 220_000n, send: 60_000n, split: 90_000n, claim: 90_000n, transfer: 21_000n };

const summary: Record<string, unknown> = {
  target: T.key,
  chainId: T.chainId,
  network: T.name,
  artifact: { bytecodeSha256: SIGMA_BASIC_NFT_BYTECODE_SHA256, bytes: (SIGMA_BASIC_NFT_BYTECODE.length - 2) / 2 },
  params: { royaltyBps: ROYALTY_BPS, maxSupply: MAX_SUPPLY.toString(), mintPriceWei: MINT_PRICE_WEI.toString(), royaltySentWei: ROYALTY_SENT_WEI.toString(), baseURI: BASE_URI },
  txs: {} as Record<string, string>,
  assertions: [] as { name: string; ok: boolean; expected: string; actual: string }[],
};
const txs = summary.txs as Record<string, string>;
const assertions = summary.assertions as { name: string; ok: boolean; expected: string; actual: string }[];
let failed = 0;
function assertEq(name: string, actual: unknown, expected: unknown) {
  const ok = String(actual) === String(expected);
  if (!ok) failed++;
  assertions.push({ name, ok, expected: String(expected), actual: String(actual) });
  console.error(`  ${ok ? "OK  " : "FAIL"}  ${name}${ok ? "" : `  (expected ${String(expected)}, got ${String(actual)})`}`);
}

function finish(code?: number): never {
  summary.failedAssertions = failed;
  summary.ok = failed === 0 && code === undefined;
  console.log(JSON.stringify(summary, null, 2));
  process.exit(code ?? (failed === 0 ? 0 : 1));
}

if (DRY) {
  console.error(`DRY RUN — ${T.name} (chain ${T.chainId}); no RPC call, no transaction.`);
  console.error(`  artifact ${summary.artifact ? (SIGMA_BASIC_NFT_BYTECODE.length - 2) / 2 : 0} B, ABI entries ${SIGMA_BASIC_NFT_ABI.length}`);
  console.error(`  plan: fund creator+buyer → deploy (royalty ${ROYALTY_BPS} bps, price ${MINT_PRICE_WEI} wei, supply ${MAX_SUPPLY}) → verifyEvmCollectionDeploy → mint(1) → readEvmMintsFromTx → claimable split → royalty ${ROYALTY_SENT_WEI} wei + splitRoyalty → claim ×2 → sweep`);
  summary.dry = true;
  finish(0);
}

// ── Accounts ───────────────────────────────────────────────────────────────
function deployerAccount(): Account {
  if (T.fork) {
    // anvil's well-known dev mnemonic — account 0 is prefunded on every fork.
    return mnemonicToAccount("test test test test test test test test test test test junk");
  }
  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) die("EVM_DEPLOYER_PRIVATE_KEY must be set (0x + 64 hex) in the env file.");
  return privateKeyToAccount(pk as `0x${string}`);
}

const pub = createPublicClient({ chain, transport: http(T.rpc) }) as PublicClient;
const deployer = deployerAccount();
const creator = privateKeyToAccount(generatePrivateKey());
const buyer = privateKeyToAccount(generatePrivateKey());
const wallet = (account: Account) => createWalletClient({ account, chain, transport: http(T.rpc) });

/** Total fee the sender paid for a receipt (L2 receipts on Arbitrum Orbit
 *  fold the L1 component into gasUsed; an OP-style l1Fee is added if present). */
function feeOf(r: TransactionReceipt): bigint {
  const l1 = (r as unknown as { l1Fee?: bigint }).l1Fee ?? 0n;
  return r.gasUsed * r.effectiveGasPrice + l1;
}

async function waitOk(hash: Hash, label: string): Promise<TransactionReceipt> {
  txs[label] = hash;
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") {
    assertEq(`${label} succeeded`, r.status, "success");
    finish(1);
  }
  return r;
}

const read = <T>(functionName: string, args: unknown[] = [], blockNumber?: bigint) =>
  pub.readContract({ address: contract, abi: SIGMA_BASIC_NFT_ABI, functionName, args, ...(blockNumber ? { blockNumber } : {}) } as never) as Promise<T>;
let contract: `0x${string}` = "0x0000000000000000000000000000000000000000";

async function main() {
  const id = await pub.getChainId();
  if (id !== T.chainId) die(`the RPC answers chain ${id}, expected ${T.chainId}. Refusing before any transaction.`);
  if (T.fork) {
    // anvil dev account 0 is a public key, and on REAL mainnet it carries an
    // EIP-7702 delegation (code 0xef0100…) to a sweeper that forwards any ETH it
    // receives — so the treasury's claim() lands and is swept out in the same
    // call, and the balance-delta assertion fails for a reason that has nothing
    // to do with SigmaBasicNFT. On the LOCAL fork only, clear that code so the
    // treasury is a plain EOA again. Never runs against a non-fork target.
    const code = await pub.getCode({ address: deployer.address });
    if (code && code !== "0x") {
      await pub.request({ method: "anvil_setCode" as never, params: [deployer.address, "0x"] as never });
      summary.forkTreasuryCodeCleared = code;
    }
  }
  summary.accounts = { treasury_deployer: deployer.address, creator: creator.address, buyer: buyer.address };
  console.error(`nft-e2e on ${T.name} (chain ${id}) — treasury/deployer ${deployer.address}`);

  // ── Funding: minimum, from the deployer ──
  const fees = await pub.estimateFeesPerGas().catch(async () => ({ maxFeePerGas: await pub.getGasPrice() }));
  const feeCap = ((fees.maxFeePerGas ?? (await pub.getGasPrice())) * 3n) / 2n;
  const deployArgs: EvmDeployArgs = {
    name: "Sigma E2E",
    symbol: "SGE2E",
    baseURI: BASE_URI,
    creator: creator.address,
    treasury: deployer.address,
    maxSupply: MAX_SUPPLY,
    mintPriceWei: MINT_PRICE_WEI,
    maxPerWallet: 0n,
    royaltyBps: ROYALTY_BPS,
  };
  const deployData = encodeDeployData({ abi: SIGMA_BASIC_NFT_ABI, bytecode: SIGMA_BASIC_NFT_BYTECODE, args: constructorArgs(deployArgs) });
  const deployGas = await pub.estimateGas({ account: deployer.address, data: deployData });
  const creatorFund = (deployGas * 13n) / 10n * feeCap + (GAS.claim + GAS.transfer) * feeCap * 2n;
  const buyerFund = MINT_PRICE_WEI + ROYALTY_SENT_WEI + (GAS.mint + GAS.send + GAS.split + GAS.transfer) * feeCap * 2n;
  summary.funding = { feeCapWei: feeCap.toString(), deployGasEstimate: deployGas.toString(), creatorWei: creatorFund.toString(), buyerWei: buyerFund.toString() };
  const depBal = await pub.getBalance({ address: deployer.address });
  if (depBal < creatorFund + buyerFund + GAS.transfer * feeCap * 4n) {
    die(`deployer ${deployer.address} holds ${depBal} wei; needs ≈ ${creatorFund + buyerFund} wei plus gas.`);
  }
  const dw = wallet(deployer);
  await waitOk(await dw.sendTransaction({ to: creator.address, value: creatorFund, chain }), "fundCreator");
  await waitOk(await dw.sendTransaction({ to: buyer.address, value: buyerFund, chain }), "fundBuyer");

  // ── 3. Creator deploys — a CREATE, no `to`, the hook's encoding ──
  const cw = wallet(creator);
  const deployHash = await cw.sendTransaction({ data: deployData, gas: (deployGas * 13n) / 10n, chain });
  const deployRcpt = await waitOk(deployHash, "deploy");
  contract = deployRcpt.contractAddress!;
  summary.contract = contract;

  // ── 4. The app's verifier ──
  const v = await verifyEvmCollectionDeploy(pub, deployHash, {
    creator: creator.address,
    treasury: deployer.address,
    royaltyBps: ROYALTY_BPS,
    maxSupply: MAX_SUPPLY,
    baseURI: BASE_URI,
    name: deployArgs.name,
    symbol: deployArgs.symbol,
    maxPerWallet: 0n,
    mintPriceWei: MINT_PRICE_WEI,
  });
  assertEq("verifyEvmCollectionDeploy accepts the deploy", v.ok ? "ok" : `${v.code}: ${v.reasons.join(" ")}`, "ok");
  if (v.ok) {
    assertEq("verified contractAddress == receipt.contractAddress", v.contractAddress.toLowerCase(), contract.toLowerCase());
    assertEq("on-chain totalRoyaltyBps == 100 + 250", v.onChain.totalRoyaltyBps, 350);
    assertEq("on-chain PLATFORM_MINT_FEE_BPS == 100", v.onChain.platformMintFeeBps, 100);
  }
  // And it refuses the same deploy against a different treasury (non-vacuity).
  const vBad = await verifyEvmCollectionDeploy(pub, deployHash, {
    creator: creator.address,
    treasury: buyer.address,
    royaltyBps: ROYALTY_BPS,
    maxSupply: MAX_SUPPLY,
    baseURI: BASE_URI,
  });
  assertEq("verifyEvmCollectionDeploy REFUSES a wrong treasury", vBad.ok ? "accepted" : vBad.code, "MISMATCH");

  // ── 4b. The code AT the address is SigmaBasicNFT (the mint button's and
  //        /evm/mints' check — the shared-DB network masquerade guard) ──
  const live = await checkDeployedCollection(pub, contract, {
    treasury: deployer.address,
    creator: creator.address,
    royaltyBps: ROYALTY_BPS,
    maxSupply: MAX_SUPPLY,
  });
  assertEq("checkDeployedCollection accepts the deployed runtime + immutables", live.ok ? "ok" : `${live.code}: ${live.reasons.join(" ")}`, "ok");
  const liveBadTreasury = await checkDeployedCollection(pub, contract, { treasury: buyer.address });
  assertEq("checkDeployedCollection REFUSES a wrong treasury", liveBadTreasury.ok ? "accepted" : liveBadTreasury.code, "MISMATCH");
  const liveNoCode = await checkDeployedCollection(pub, buyer.address, { treasury: deployer.address });
  assertEq("checkDeployedCollection REFUSES an address with no code", liveNoCode.ok ? "accepted" : liveNoCode.code, "NO_CODE");
  {
    const code = (await pub.getCode({ address: contract })) ?? "0x";
    // Flip one byte of logic (the first byte after the 0x60 0x80 prologue's
    // PUSH1 immediate) — a look-alike must fail even with every getter equal.
    const tampered = `${code.slice(0, 6)}${code.slice(6, 8) === "ff" ? "fe" : "ff"}${code.slice(8)}`;
    assertEq("runtimeMatchesSigmaBasicNft REFUSES a one-byte-different runtime", runtimeMatchesSigmaBasicNft(tampered), false);
  }

  // ── 5. Buyer mints ──
  const bw = wallet(buyer);
  let wrongPaymentReverted = false;
  try {
    await pub.simulateContract({ account: buyer, address: contract, abi: SIGMA_BASIC_NFT_ABI, functionName: "mint", args: [1n], value: MINT_PRICE_WEI - 1n });
  } catch (e) {
    wrongPaymentReverted = /WrongPayment|revert/i.test((e as Error).message);
  }
  assertEq("mint(1) with price-1 wei reverts (exact payment)", wrongPaymentReverted, true);
  const mintHash = await bw.sendTransaction({
    to: contract,
    data: encodeFunctionData({ abi: SIGMA_BASIC_NFT_ABI, functionName: "mint", args: [1n] }),
    value: MINT_PRICE_WEI,
    gas: GAS.mint,
    chain,
  });
  await waitOk(mintHash, "mint");
  const mints = await readEvmMintsFromTx(pub, mintHash, contract);
  assertEq("readEvmMintsFromTx ok", mints.ok ? "ok" : `${mints.code}`, "ok");
  if (mints.ok) {
    assertEq("exactly one Minted event", mints.mints.length, 1);
    assertEq("Minted.tokenId == 1", mints.mints[0]?.tokenId, 1n);
    assertEq("Minted.to == buyer", mints.mints[0]?.to.toLowerCase(), buyer.address.toLowerCase());
    assertEq("Minted.pricePaid == price", mints.mints[0]?.pricePaid, MINT_PRICE_WEI);
    assertEq("tx.value == price", mints.value, MINT_PRICE_WEI);
  }
  // A Minted event is only read from THIS contract.
  const foreign = await readEvmMintsFromTx(pub, mintHash, deployer.address);
  assertEq("readEvmMintsFromTx ignores events from any other address", foreign.ok ? "accepted" : foreign.code, "NO_MINTS");
  assertEq("ownerOf(1) == buyer", (await read<string>("ownerOf", [1n])).toLowerCase(), buyer.address.toLowerCase());
  assertEq("tokenURI(1) == baseURI + 1", await read<string>("tokenURI", [1n]), `${BASE_URI}1`);
  assertEq("supportsInterface(ERC-2981)", await read<boolean>("supportsInterface", ["0x2a55205a"]), true);

  // ── 6. The 1% platform fee, out of the price ──
  const mintSplit = splitMintProceeds(MINT_PRICE_WEI);
  assertEq("splitMintProceeds platform == price*100/10000", mintSplit.platform, (MINT_PRICE_WEI * 100n) / 10_000n);
  const claimTreasuryAfterMint = await read<bigint>("claimable", [deployer.address]);
  const claimCreatorAfterMint = await read<bigint>("claimable", [creator.address]);
  assertEq("claimable[treasury] == price*100/10000", claimTreasuryAfterMint, mintSplit.platform);
  assertEq("claimable[creator] == price - platform", claimCreatorAfterMint, mintSplit.creator);
  summary.mintSplit = { priceWei: MINT_PRICE_WEI.toString(), treasuryWei: mintSplit.platform.toString(), creatorWei: mintSplit.creator.toString() };

  // ── 7. A secondary-sale royalty ──
  const SALE = 1_000_000_000_000_000n;
  const [rcv, amt] = await read<readonly [`0x${string}`, bigint]>("royaltyInfo", [1n, SALE]);
  assertEq("royaltyInfo receiver == the contract", rcv.toLowerCase(), contract.toLowerCase());
  assertEq("royaltyInfo amount == sale*350/10000", amt, (SALE * 350n) / 10_000n);
  await waitOk(await bw.sendTransaction({ to: contract, value: ROYALTY_SENT_WEI, gas: GAS.send, chain }), "royaltySend");
  assertEq("unsplitRoyalty == R", await read<bigint>("unsplitRoyalty"), ROYALTY_SENT_WEI);
  await waitOk(
    await bw.sendTransaction({ to: contract, data: encodeFunctionData({ abi: SIGMA_BASIC_NFT_ABI, functionName: "splitRoyalty" }), gas: GAS.split, chain }),
    "splitRoyalty"
  );
  const roy = splitRoyaltyAmount(ROYALTY_SENT_WEI, ROYALTY_BPS);
  assertEq("splitRoyaltyAmount sigma == R*100/(100+250)", roy.sigma, (ROYALTY_SENT_WEI * 100n) / 350n);
  assertEq("unsplitRoyalty == 0 after split", await read<bigint>("unsplitRoyalty"), 0n);
  const claimTreasury = await read<bigint>("claimable", [deployer.address]);
  const claimCreator = await read<bigint>("claimable", [creator.address]);
  assertEq("claimable[treasury] == platform + R*100/350", claimTreasury, mintSplit.platform + roy.sigma);
  assertEq("claimable[creator] == (price - platform) + (R - R*100/350)", claimCreator, mintSplit.creator + roy.creator);
  summary.royaltySplit = { royaltyWei: ROYALTY_SENT_WEI.toString(), toSigmaWei: roy.sigma.toString(), toCreatorWei: roy.creator.toString() };

  // ── 8. Claims, balance deltas net of gas ──
  async function claimFrom(account: Account, label: string, expected: bigint) {
    const before = await pub.getBalance({ address: account.address });
    const h = await wallet(account).sendTransaction({
      to: contract,
      data: encodeFunctionData({ abi: SIGMA_BASIC_NFT_ABI, functionName: "claim" }),
      gas: GAS.claim,
      chain,
    });
    const r = await waitOk(h, label);
    const after = await pub.getBalance({ address: account.address, blockNumber: r.blockNumber });
    const fee = feeOf(r);
    assertEq(`${label}: balance delta == claimable - gas`, after - before, expected - fee);
    return { claimedWei: expected.toString(), gasFeeWei: fee.toString(), deltaWei: (after - before).toString() };
  }
  const creatorClaim = await claimFrom(creator, "claimCreator", claimCreator);
  const treasuryClaim = await claimFrom(deployer, "claimTreasury", claimTreasury);
  summary.claims = { creator: creatorClaim, treasury: treasuryClaim };
  assertEq("contract balance == 0 after both claims", await pub.getBalance({ address: contract }), 0n);
  assertEq("creator + treasury received exactly price + R", claimCreator + claimTreasury, MINT_PRICE_WEI + ROYALTY_SENT_WEI);

  // ── 9. Sweep throwaways back (testnets; the fork's ETH is fake anyway) ──
  if (!T.fork) {
    const sweeps: Record<string, string> = {};
    for (const [label, acct] of [["sweepCreator", creator], ["sweepBuyer", buyer]] as const) {
      try {
        const bal = await pub.getBalance({ address: acct.address });
        const gp = ((await pub.getGasPrice()) * 3n) / 2n;
        const cost = GAS.transfer * gp * 2n; // headroom for an L1 component
        if (bal > cost) {
          const h = await wallet(acct).sendTransaction({ to: deployer.address, value: bal - cost, gas: GAS.transfer * 2n, gasPrice: gp, chain });
          await pub.waitForTransactionReceipt({ hash: h });
          sweeps[label] = h;
        }
      } catch (e) {
        sweeps[label] = `skipped: ${(e as Error).message.split("\n")[0]}`;
      }
    }
    summary.sweeps = sweeps;
  }
  finish();
}

main().catch((e) => {
  summary.error = (e as Error).message.split("\n").slice(0, 3).join(" ");
  failed++;
  finish(1);
});
