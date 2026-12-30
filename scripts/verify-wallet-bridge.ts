/**
 * verify-wallet-bridge.ts — the Solana window signer that <SigmaWalletBridge />
 * publishes (src/lib/solana/solanaWindowSigner.ts), exercised on real web3.js
 * transactions with a stand-in for Privy's signSolanaTransaction: raw bytes in,
 * the named wallet's signature added, raw bytes out — what the real one does.
 *
 * Why it exists: the bridge searched Privy's root useWallets() list, which is
 * EVM-only in v3, so no Solana signer was ever published and every launch on
 * sigma-beta failed with "Sigma wallet not ready to sign". The fix signs through
 * signSolanaTransaction for BOTH formats; this pins that it does so correctly:
 *
 *   1. legacy: the result carries the wallet's AND the co-signer's (mint)
 *      signatures, both valid, and serializes with every signature required
 *   2. v0 with a lookup table: same
 *   3. the wallet that signs is the transaction's fee payer, also when a
 *      second linked wallet is the payer
 *   4. a fee payer that is not a linked Solana wallet is refused, and the
 *      wallet is never asked
 *   5. a wallet that rewrites the message is refused, both formats
 *   6. a legacy transaction with no feePayer gets the published address
 *   7. `.address` is the wallet the caller chose
 *   8. (source) the bridge signs on the app's own Solana cluster, and Privy's
 *      config has an RPC for every chain it can pass: what Privy reads or sends
 *      goes through that RPC, and a devnet v0 launch named as the default
 *      solana:mainnet has a lookup table that isn't there. The fake Privy above
 *      can't see that, so it is pinned here.
 *
 * Offline: no RPC, no Privy, no keys beyond throwaway ones generated here.
 *   npx tsx scripts/verify-wallet-bridge.ts
 * `npm run verify:wallet-bridge` runs the two checks of the EVM side after it:
 * src/lib/privy/quietSend.check.ts (no wallet screen in the app, and what is sent
 * without one) and src/lib/privy/evmSendWatch.check.ts.
 */
import {
  AddressLookupTableAccount,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import nacl from "tweetnacl";
import fs from "node:fs";
import path from "node:path";
import { buildSolanaWindowSigner, type SignSolanaBytes } from "../src/lib/solana/solanaWindowSigner";

let failures = 0;
let passes = 0;
function check(ok: boolean, msg: string) {
  if (ok) {
    passes++;
    console.log(`  ✓ ${msg}`);
  } else {
    failures++;
    console.log(`  ✗ ${msg}`);
  }
}
async function rejects(p: Promise<unknown>, re: RegExp): Promise<boolean> {
  try {
    await p;
    return false;
  } catch (e) {
    return re.test((e as Error).message);
  }
}

const sigma = Keypair.generate(); // the Sigma Wallet (published address)
const second = Keypair.generate(); // a second linked Solana wallet
const stranger = Keypair.generate(); // not linked
const mint = Keypair.generate(); // co-signer, like the launch's mint keypair
const byAddress = new Map([sigma, second].map((k) => [k.publicKey.toBase58(), k]));
const allowed = new Set(byAddress.keys());
const BLOCKHASH = "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi";

/** Privy stand-in: deserialize whatever format arrives, add the named wallet's
 *  signature, hand the bytes back. Records who it was asked to sign as. */
const asked: string[] = [];
const fakePrivy: SignSolanaBytes = async ({ transaction, address }) => {
  asked.push(address);
  const kp = byAddress.get(address);
  if (!kp) throw new Error(`SOLANA_WALLET_NOT_FOUND:${address}`);
  const vtx = VersionedTransaction.deserialize(transaction); // legacy or v0
  vtx.sign([kp]);
  return vtx.serialize();
};
/** A wallet that rewrites the message (swaps the blockhash) before signing. */
const tamperingPrivy: SignSolanaBytes = async ({ transaction, address }) => {
  const kp = byAddress.get(address)!;
  const vtx = VersionedTransaction.deserialize(transaction);
  vtx.message.recentBlockhash = Keypair.generate().publicKey.toBase58();
  vtx.sign([kp]);
  return vtx.serialize();
};

function sigValid(message: Uint8Array, sig: Uint8Array | null | undefined, key: PublicKey): boolean {
  return !!sig && sig.some((b) => b !== 0) && nacl.sign.detached.verify(message, sig, key.toBytes());
}

/** create-account for the mint (the mint must sign) paid by `payer`. */
function launchLikeIx(payer: PublicKey) {
  return SystemProgram.createAccount({
    fromPubkey: payer,
    newAccountPubkey: mint.publicKey,
    lamports: 1_000_000,
    space: 82,
    programId: SystemProgram.programId,
  });
}

function legacyTx(payer: PublicKey | null): Transaction {
  const tx = new Transaction({ recentBlockhash: BLOCKHASH, ...(payer ? { feePayer: payer } : {}) });
  tx.add(launchLikeIx(payer ?? sigma.publicKey));
  return tx;
}

function v0Tx(payer: PublicKey): VersionedTransaction {
  // A non-signer, non-program account in the table, so the message really
  // loads one key through it (signers and invoked programs stay static).
  const tableAccount = Keypair.generate().publicKey;
  const table = new AddressLookupTableAccount({
    key: Keypair.generate().publicKey,
    state: {
      deactivationSlot: BigInt("18446744073709551615"),
      lastExtendedSlot: 0,
      lastExtendedSlotStartIndex: 0,
      authority: undefined,
      addresses: [SystemProgram.programId, tableAccount],
    },
  });
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: BLOCKHASH,
    instructions: [
      launchLikeIx(payer),
      SystemProgram.transfer({ fromPubkey: payer, toPubkey: tableAccount, lamports: 1 }),
    ],
  }).compileToV0Message([table]);
  return new VersionedTransaction(message);
}

async function main() {
  const signer = buildSolanaWindowSigner(sigma.publicKey.toBase58(), allowed, fakePrivy);

  console.log("\n§1 legacy, co-signed by the mint");
  {
    const tx = legacyTx(sigma.publicKey);
    tx.partialSign(mint); // what sendInstructions does before the wallet signs
    asked.length = 0;
    const signed = await signer.signTransaction(tx);
    const msg = signed.serializeMessage();
    check(asked.join() === sigma.publicKey.toBase58(), "the wallet asked to sign is the fee payer (the Sigma Wallet)");
    check(sigValid(msg, signed.signatures.find((s) => s.publicKey.equals(sigma.publicKey))?.signature, sigma.publicKey), "the wallet's signature is present and valid");
    check(sigValid(msg, signed.signatures.find((s) => s.publicKey.equals(mint.publicKey))?.signature, mint.publicKey), "the mint co-signature survived the round trip and is valid");
    let full = false;
    try {
      signed.serialize(); // requireAllSignatures + verifySignatures by default
      full = true;
    } catch {}
    check(full, "serializes with every signature required and verified (what sendInstructions sends)");
  }

  console.log("\n§2 v0 with a lookup table, co-signed by the mint");
  {
    const vtx = v0Tx(sigma.publicKey);
    vtx.sign([mint]);
    asked.length = 0;
    const signed = await signer.signVersionedTransaction(vtx);
    const msg = signed.message.serialize();
    const keys = signed.message.staticAccountKeys;
    const at = (k: PublicKey) => keys.findIndex((x) => x.equals(k));
    check(signed.version === 0, "still a version-0 transaction");
    check(signed.message.addressTableLookups.length === 1, "the lookup table survives");
    check(asked.join() === sigma.publicKey.toBase58(), "the wallet asked to sign is static key 0 (the fee payer)");
    check(sigValid(msg, signed.signatures[at(sigma.publicKey)], sigma.publicKey), "the wallet's signature is present and valid");
    check(sigValid(msg, signed.signatures[at(mint.publicKey)], mint.publicKey), "the mint co-signature survived and is valid");
  }

  console.log("\n§3 a second linked wallet as fee payer signs as itself");
  {
    asked.length = 0;
    const tx = legacyTx(second.publicKey);
    tx.partialSign(mint);
    const signed = await signer.signTransaction(tx);
    check(asked.join() === second.publicKey.toBase58(), "legacy: Privy asked to sign as the payer, not the published address");
    check(sigValid(signed.serializeMessage(), signed.signatures.find((s) => s.publicKey.equals(second.publicKey))?.signature, second.publicKey), "legacy: the payer's signature is valid");
    asked.length = 0;
    const vtx = v0Tx(second.publicKey);
    vtx.sign([mint]);
    await signer.signVersionedTransaction(vtx);
    check(asked.join() === second.publicKey.toBase58(), "v0: Privy asked to sign as the payer");
  }

  console.log("\n§4 a fee payer that is not a linked Solana wallet is refused");
  {
    asked.length = 0;
    const tx = legacyTx(stranger.publicKey);
    check(await rejects(signer.signTransaction(tx), /not one of your linked Solana wallets/), "legacy refused");
    check(await rejects(signer.signVersionedTransaction(v0Tx(stranger.publicKey)), /not one of your linked Solana wallets/), "v0 refused");
    check(asked.length === 0, "the wallet was never asked to sign");
  }

  console.log("\n§5 a wallet that rewrites the message is refused");
  {
    const bad = buildSolanaWindowSigner(sigma.publicKey.toBase58(), allowed, tamperingPrivy);
    const tx = legacyTx(sigma.publicKey);
    tx.partialSign(mint);
    check(await rejects(bad.signTransaction(tx), /changed the transaction/), "legacy refused");
    const vtx = v0Tx(sigma.publicKey);
    vtx.sign([mint]);
    check(await rejects(bad.signVersionedTransaction(vtx), /changed the transaction/), "v0 refused");
  }

  console.log("\n§6 legacy with no feePayer gets the published address");
  {
    // No co-signer here: web3.js cannot partial-sign without a fee payer.
    asked.length = 0;
    const tx = new Transaction({ recentBlockhash: BLOCKHASH });
    tx.add(SystemProgram.transfer({ fromPubkey: sigma.publicKey, toPubkey: stranger.publicKey, lamports: 1 }));
    const signed = await signer.signTransaction(tx);
    check(!!signed.feePayer && signed.feePayer.equals(sigma.publicKey), "feePayer set to the Sigma Wallet");
    check(asked.join() === sigma.publicKey.toBase58(), "signed as the Sigma Wallet");
  }

  console.log("\n§7 the published address");
  check(signer.address === sigma.publicKey.toBase58(), ".address is the wallet the caller chose");

  console.log("\n§8 (source) the cluster Privy signs on");
  {
    const root = path.join(__dirname, "..");
    const bridge = fs.readFileSync(path.join(root, "src/lib/solana/SigmaWalletBridge.tsx"), "utf8");
    const host = fs.readFileSync(path.join(root, "src/lib/privy/PrivySdkHost.tsx"), "utf8");
    check(
      /signSolanaTransaction\(\{\s*\.\.\.args,\s*chain:\s*PRIVY_SOLANA_CHAIN\s*\}\)/.test(bridge),
      "the bridge's Solana signer passes chain: PRIVY_SOLANA_CHAIN to signSolanaTransaction"
    );
    check(
      /PRIVY_SOLANA_CHAIN\s*=\s*\n?\s*SOLANA_NETWORK === "mainnet-beta"/.test(bridge),
      "PRIVY_SOLANA_CHAIN is derived from solanaConfig's SOLANA_NETWORK"
    );
    for (const chain of ["solana:mainnet", "solana:devnet", "solana:testnet"]) {
      check(host.includes(`"${chain}": {`), `PRIVY_CONFIG.solana.rpcs has an entry for ${chain}`);
    }
    const forwards = host.match(/\.\.\.\(chain \? \{ chain \} : \{\}\)/g) ?? [];
    check(
      /stableSignSolanaTransaction = useCallback\([\s\S]{0,400}?\.\.\.\(chain \? \{ chain \} : \{\}\)/.test(host),
      "stableSignSolanaTransaction forwards `chain` to Privy's signTransaction"
    );
    check(
      /stableSignAndSendSolanaTransaction = useCallback\([\s\S]{0,500}?\.\.\.\(chain \? \{ chain \} : \{\}\)/.test(host) && forwards.length === 2,
      "stableSignAndSendSolanaTransaction (sponsored) forwards `chain` too"
    );
  }

  console.log(`\nverify-wallet-bridge: ${passes} passed, ${failures} failed`);
  if (failures > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
