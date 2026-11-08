/**
 * set-marketing-authority.ts — create or repoint the launchpad's
 * `["marketing_authority"]` singleton, the one wallet allowed to publish
 * pre-launch marketing snapshots (sigma_launchpad::set_marketing_authority).
 *
 * The instruction is gated on `Config.authority` (has_one, signer, pays the
 * 41-byte account's rent) — NOT the BPF upgrade authority. On devnet that is
 * the deploy wallet. The account is `init_if_needed`, so the same instruction
 * creates it the first time and repoints it afterwards.
 *
 * ROTATION IS COUPLED: `publish_marketing_snapshot` carries `has_one =
 * authority` on this singleton, so the moment the on-chain key moves the poll
 * fails `MarketingUnauthorized` until MARKETING_AUTHORITY_SECRET_KEY names the
 * new secret. Land both together. The new key is also the FEE PAYER for every
 * publish and settle, so it must hold SOL.
 *
 * Usage (dry-run prints the current singleton and the planned write):
 *   SOLANA_RPC_URL=<devnet rpc> NEXT_PUBLIC_SIGMA_PROGRAM_ID=<launchpad> \
 *   LAUNCHPAD_CONFIG_AUTHORITY_KEYPAIR=~/.sigma-keys/deploy-wallet-id.json \
 *     tsx scripts/set-marketing-authority.ts <new-authority-pubkey>
 *   … --execute                                     # send it
 *
 * Nothing here reads MARKETING_AUTHORITY_SECRET_KEY: the new authority is a
 * PUBKEY argument, so the operator never has to load the marketing secret on
 * the machine that holds the config authority.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  SIGMA_PROGRAM_ID,
  buildSetMarketingAuthorityInstruction,
  decodeMarketingAuthorityAccount,
  deriveMarketingAuthority,
  deriveSigmaConfig,
} from "../src/lib/solana/programs";

const RPC = process.env.SOLANA_RPC_URL;
if (!RPC) {
  console.error("set-marketing-authority: SOLANA_RPC_URL is required (no localhost default: this is an operator action).");
  process.exit(1);
}
if (!process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID) {
  console.error("set-marketing-authority: NEXT_PUBLIC_SIGMA_PROGRAM_ID (the launchpad) is required.");
  process.exit(1);
}

const argv = process.argv.slice(2);
const EXECUTE = argv.includes("--execute");
const target = argv.find((a) => !a.startsWith("--"));
if (!target) {
  console.error("set-marketing-authority: pass the NEW authority's pubkey as the one positional argument.");
  process.exit(1);
}
const newAuthority = new PublicKey(target);

function loadConfigAuthority(): Keypair {
  const raw = process.env.LAUNCHPAD_CONFIG_AUTHORITY_KEYPAIR?.trim();
  if (!raw) {
    console.error(
      "set-marketing-authority: LAUNCHPAD_CONFIG_AUTHORITY_KEYPAIR must be the PATH of the keypair that is the " +
        "launchpad Config.authority (the deploy wallet on devnet). There is no ~/.config/solana/id.json fallback."
    );
    process.exit(1);
  }
  const file = raw.startsWith("~") ? path.join(os.homedir(), raw.slice(1)) : raw;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

async function main() {
  const connection = new Connection(RPC!, "confirmed");
  const authority = loadConfigAuthority();
  const [config] = deriveSigmaConfig();
  const [singleton] = deriveMarketingAuthority();

  const cfg = await connection.getAccountInfo(config, "confirmed");
  if (!cfg || !cfg.owner.equals(SIGMA_PROGRAM_ID)) {
    console.error(`Config PDA ${config.toBase58()} is missing or not owned by ${SIGMA_PROGRAM_ID.toBase58()}.`);
    process.exit(1);
  }
  // Config layout (programs/sigma-launchpad/src/state.rs): disc(8) · authority(32) · …
  const onChainAuthority = new PublicKey(cfg.data.subarray(8, 40));
  console.log(`launchpad          ${SIGMA_PROGRAM_ID.toBase58()}`);
  console.log(`config             ${config.toBase58()}`);
  console.log(`Config.authority   ${onChainAuthority.toBase58()}`);
  console.log(`signer             ${authority.publicKey.toBase58()}`);
  if (!onChainAuthority.equals(authority.publicKey)) {
    console.error("The keypair given is NOT the on-chain Config.authority; the program would refuse MarketingUnauthorized. Stopping.");
    process.exit(1);
  }

  const before = await connection.getAccountInfo(singleton, "confirmed");
  const decoded = before ? decodeMarketingAuthorityAccount(before.data) : null;
  console.log(`marketing_authority ${singleton.toBase58()}`);
  console.log(`  current          ${before ? decoded?.authority ?? "<undecodable>" : "<absent — this send creates it>"}`);
  console.log(`  new              ${newAuthority.toBase58()}`);
  if (decoded && decoded.authority === newAuthority.toBase58()) {
    console.log("Already set to that key; nothing to send.");
    return;
  }
  const bal = await connection.getBalance(newAuthority, "confirmed");
  console.log(`  new key balance  ${(bal / 1e9).toFixed(4)} SOL${bal === 0 ? "  ⚠ unfunded: it pays every publish/settle" : ""}`);

  if (!EXECUTE) {
    console.log("\nDry run. Re-run with --execute to send.");
    return;
  }

  const tx = new Transaction().add(
    buildSetMarketingAuthorityInstruction({ authority: authority.publicKey, newAuthority })
  );
  tx.feePayer = authority.publicKey;
  const sig = await sendAndConfirmTransaction(connection, tx, [authority], { commitment: "confirmed" });
  const status = await connection.getSignatureStatus(sig, { searchTransactionHistory: true });
  const after = await connection.getAccountInfo(singleton, "confirmed");
  const afterDecoded = after ? decodeMarketingAuthorityAccount(after.data) : null;
  console.log(`\nsignature          ${sig}`);
  console.log(`slot               ${status.value?.slot ?? "?"}`);
  console.log(`account bytes      ${after?.data.length ?? 0}`);
  console.log(`authority now      ${afterDecoded?.authority ?? "<undecodable>"}`);
  if (afterDecoded?.authority !== newAuthority.toBase58()) {
    console.error("Post-send read does not show the new authority. Investigate before relying on it.");
    process.exit(1);
  }
}

main().then(
  () => process.exit(0), // the Connection's websocket would otherwise keep the process alive
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
