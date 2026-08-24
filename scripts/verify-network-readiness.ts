// Is this app actually able to run on the cluster it is configured for?
//
// The devnet/mainnet split on this branch is not a flag that can be flipped.
// The ledger, the cross-chain rail, deposits and withdrawals are all MAINNET,
// while the Solana DEX, launchpad and escrows are DEVNET — and the four Sigma
// programs exist ONLY on devnet. Pointing NEXT_PUBLIC_SOLANA_NETWORK at
// mainnet-beta without deploying them first leaves the app addressing accounts
// that are not there.
//
// This script answers "what is missing", against the live chain, so the answer
// cannot go stale the way a written checklist does.
//
//   npx tsx scripts/verify-network-readiness.ts
//   NEXT_PUBLIC_SOLANA_NETWORK=mainnet-beta npx tsx scripts/verify-network-readiness.ts
//
// Exit code is 1 when anything required for the configured network is missing.

import { Connection, PublicKey } from "@solana/web3.js";

const NETWORK = process.env.NEXT_PUBLIC_SOLANA_NETWORK ?? "devnet";
const IS_MAINNET = NETWORK === "mainnet-beta";
const RPC =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ??
  (IS_MAINNET
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com");

/** Genesis hash prefixes, as CAIP-2 truncates them. */
const GENESIS: Record<string, string> = {
  "mainnet-beta": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
};

const PROGRAMS: Array<{ label: string; base: string }> = [
  { label: "Sigma launchpad", base: "NEXT_PUBLIC_SIGMA_PROGRAM_ID" },
  { label: "Sigma DEX", base: "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID" },
  { label: "Bag Work escrow", base: "NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID" },
  { label: "Prediction escrow", base: "NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID" },
];

/** Static reads so a bundler could inline them; see lib/solana/programIds.ts. */
const ENV: Record<string, string | undefined> = {
  NEXT_PUBLIC_SIGMA_PROGRAM_ID: process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID,
  NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET: process.env.NEXT_PUBLIC_SIGMA_PROGRAM_ID_MAINNET,
  NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID: process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID,
  NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET: process.env.NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID_MAINNET,
  NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID: process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID,
  NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID_MAINNET: process.env.NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID_MAINNET,
  NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID: process.env.NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID,
  NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID_MAINNET: process.env.NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID_MAINNET,
};

let failures = 0;
const say = (ok: boolean | null, msg: string) => {
  if (ok === false) failures++;
  console.log(`  ${ok === null ? "…" : ok ? "OK  " : "MISS"}  ${msg}`);
};

async function main() {
  console.log(`\nNetwork: ${NETWORK}\nRPC:     ${RPC.replace(/(api-key=)[^&]*/, "$1…")}\n`);

  const conn = new Connection(RPC, "confirmed");

  // 1. Does the RPC actually serve the cluster we think it does?
  try {
    const genesis = await conn.getGenesisHash();
    const want = GENESIS[NETWORK];
    const match = want ? genesis.startsWith(want) : true;
    say(
      match,
      match
        ? `RPC is on ${NETWORK}`
        : `RPC is NOT ${NETWORK} — genesis ${genesis.slice(0, 12)}…. Everything below is measured against the wrong chain.`
    );
    if (!match) {
      console.log("\nStopping: fix the RPC before trusting anything else.\n");
      process.exit(1);
    }
  } catch (e) {
    say(false, `could not reach the RPC: ${String(e).slice(0, 70)}`);
    process.exit(1);
  }

  // 2. Is each program configured for THIS network, and actually deployed?
  for (const { label, base } of PROGRAMS) {
    const key = IS_MAINNET ? `${base}_MAINNET` : base;
    const id = ENV[key]?.trim();
    if (!id) {
      const other = ENV[base]?.trim();
      say(
        false,
        `${label}: ${key} is not set` +
          (IS_MAINNET && other
            ? ` (${base} holds a DEVNET id — it is deliberately NOT reused here)`
            : "")
      );
      continue;
    }
    try {
      const info = await conn.getAccountInfo(new PublicKey(id));
      if (!info) say(false, `${label}: ${id.slice(0, 12)}… is NOT deployed on ${NETWORK}`);
      else if (!info.executable) say(false, `${label}: ${id.slice(0, 12)}… exists but is not a program`);
      else say(true, `${label}: deployed`);
    } catch {
      say(false, `${label}: ${key} is not a valid pubkey`);
    }
  }

  // 3. The parts that are ALREADY mainnet regardless of this switch, so nobody
  //    reads a green report as "the whole app is on one cluster".
  console.log("\n  Note: the USD ledger, deposits, withdrawals and the cross-chain");
  console.log("  rail are MAINNET independently of this setting. A devnet run is");
  console.log("  therefore always a MIXED system — see lib/ledger/assets.ts.\n");

  if (failures) {
    console.log(`${failures} thing(s) missing for ${NETWORK}.\n`);
    process.exit(1);
  }
  console.log(`Ready for ${NETWORK}.\n`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
