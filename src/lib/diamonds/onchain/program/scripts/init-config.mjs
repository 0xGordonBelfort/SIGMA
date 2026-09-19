// One-shot initialize_config runner for the diamonds-settlement program.
// Run AFTER `solana program deploy ...`, from the program dir:
//   node scripts/init-config.mjs
//
// Signs with the deploy wallet (~/.config/solana/id.json) as the authority, sets
// the treasury + 10% fee, then reads the Config PDA back to verify. Devnet only.
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RPC = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J");
const TREASURY = new PublicKey("3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa");
const FEE_BPS = 1000; // 10%
const INIT_CONFIG_DISC = Uint8Array.from([208, 127, 21, 1, 194, 190, 196, 70]);
// The program's ProgramData PDA — init now requires it; the program checks that this
// authority IS the upgrade authority (F1). So this MUST be run by the deploy wallet.
const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const [PROGRAM_DATA] = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER_UPGRADEABLE);

function loadKeypair(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function u16le(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff, true);
  return b;
}

async function main() {
  const authority = loadKeypair(join(homedir(), ".config/solana/id.json"));
  const conn = new Connection(RPC, "confirmed");
  const [config] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    PROGRAM_ID
  );

  console.log("program  :", PROGRAM_ID.toBase58());
  console.log("authority:", authority.publicKey.toBase58());
  console.log("treasury :", TREASURY.toBase58(), `(fee ${FEE_BPS} bps)`);
  console.log("config   :", config.toBase58());

  const existing = await conn.getAccountInfo(config);
  if (existing) {
    console.log("\nConfig PDA already initialized — skipping init, reading back.");
  } else {
    const data = Buffer.concat([
      Buffer.from(INIT_CONFIG_DISC),
      TREASURY.toBuffer(),
      Buffer.from(u16le(FEE_BPS)),
    ]);
    const ix = new TransactionInstruction({
      programId: PROGRAM_ID,
      keys: [
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: PROGRAM_DATA, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    const sig = await sendAndConfirmTransaction(
      conn,
      new Transaction().add(ix),
      [authority],
      { commitment: "confirmed" }
    );
    console.log("\ninitialize_config tx:", sig);
  }

  // Read back + decode Config (after the 8-byte discriminator).
  const acc = await conn.getAccountInfo(config);
  if (!acc) throw new Error("Config account missing after init");
  const d = acc.data;
  let o = 8;
  const readPk = () => {
    const pk = new PublicKey(d.subarray(o, o + 32));
    o += 32;
    return pk;
  };
  const onAuthority = readPk();
  const onTreasury = readPk();
  const feeBps = d.readUInt16LE(o);
  o += 2;
  const paused = d[o] === 1;
  o += 1;
  const lifetimeListings = d.readBigUInt64LE(o);
  o += 8;
  const bump = d[o];

  console.log("\n=== on-chain Config ===");
  console.log("authority        :", onAuthority.toBase58());
  console.log("treasury         :", onTreasury.toBase58());
  console.log("fee_bps          :", feeBps);
  console.log("paused           :", paused);
  console.log("lifetime_listings:", lifetimeListings.toString());
  console.log("bump             :", bump);

  const ok =
    onTreasury.equals(TREASURY) && feeBps === FEE_BPS && !paused;
  console.log(ok ? "\n✅ Config matches intent." : "\n❌ Config mismatch!");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
