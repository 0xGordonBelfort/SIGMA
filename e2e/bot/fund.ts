// Tops the bot's embedded wallets up from the treasury wallets on TEST networks
// only: Solana devnet (deploy wallet + the e2e devnet keypairs) and Robinhood
// testnet 46630 (EVM deployer). Every RPC is asserted to be the test network
// before a single lamport/wei moves, so a mis-set URL cannot spend real funds.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "fs";

const DEVNET_RPC = process.env.SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com";
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"; // devnet genesis hash
const RH_TESTNET_RPC = "https://rpc.testnet.chain.robinhood.com";
const RH_TESTNET_ID = 46630;

const KEYS = `${process.env.HOME}/.sigma-keys`;
const SOL_SOURCES = ["deploy-wallet-id.json", "e2e/e2e-zc1-devnet.json", "e2e/e2e-plain-devnet.json", "e2e/e2e-gold-devnet.json", "e2e/e2e-bigred-devnet.json"];
/** Never drain a source below this; the deploy wallet pays for upgrades. */
const SOURCE_FLOOR_SOL = 3;

function kp(file: string) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${KEYS}/${file}`, "utf8"))));
}

export async function fundSolana(target: string, wantSol: number): Promise<string> {
  const c = new Connection(DEVNET_RPC, "confirmed");
  const genesis = await c.getGenesisHash();
  if (genesis !== DEVNET_GENESIS) throw new Error(`refusing: RPC genesis ${genesis} is not devnet`);
  const to = new PublicKey(target);
  const have = (await c.getBalance(to)) / LAMPORTS_PER_SOL;
  if (have >= wantSol) return `bot SOL ${have.toFixed(3)} ≥ ${wantSol}, no top-up`;
  let need = wantSol - have;
  const log: string[] = [];
  for (const f of SOL_SOURCES) {
    if (need <= 0.001) break;
    const src = kp(f);
    const bal = (await c.getBalance(src.publicKey)) / LAMPORTS_PER_SOL;
    const give = Math.min(need, bal - SOURCE_FLOOR_SOL);
    if (give <= 0.01) continue;
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: src.publicKey, toPubkey: to, lamports: Math.floor(give * LAMPORTS_PER_SOL) }));
    const sig = await sendAndConfirmTransaction(c, tx, [src]);
    log.push(`${give.toFixed(3)} SOL from ${f} (${sig.slice(0, 10)}…)`);
    need -= give;
  }
  const now = (await c.getBalance(to)) / LAMPORTS_PER_SOL;
  return `bot SOL now ${now.toFixed(3)}; ${log.join("; ") || "no source had headroom"}`;
}

export async function fundRobinhoodTestnet(target: `0x${string}`, wantEth: string): Promise<string> {
  const chain = defineChain({ id: RH_TESTNET_ID, name: "Robinhood Testnet", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RH_TESTNET_RPC] } } });
  const pc = createPublicClient({ chain, transport: http() });
  const id = await pc.getChainId();
  if (id !== RH_TESTNET_ID) throw new Error(`refusing: chain id ${id} is not Robinhood testnet`);
  const have = await pc.getBalance({ address: target });
  const want = parseEther(wantEth);
  if (have >= want) return `bot ETH ${formatEther(have)} ≥ ${wantEth}, no top-up`;
  const pk = process.env.EVM_DEPLOYER_PRIVATE_KEY!;
  const acct = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`);
  const srcBal = await pc.getBalance({ address: acct.address });
  const reserve = parseEther("0.005");
  let give = want - have;
  if (srcBal - give < reserve) give = srcBal - reserve;
  if (give <= 0n) return `deployer has only ${formatEther(srcBal)} ETH; no top-up`;
  const wc = createWalletClient({ chain, transport: http(), account: acct });
  const hash = await wc.sendTransaction({ to: target, value: give });
  await pc.waitForTransactionReceipt({ hash });
  return `bot ETH now ${formatEther(await pc.getBalance({ address: target }))} (sent ${formatEther(give)}, ${hash.slice(0, 12)}…)`;
}
