#!/usr/bin/env tsx
/**
 * The community token gate must branch on chain.
 *
 * ── WHY A TEST AND NOT A GREP ──
 * The defect was `new PublicKey(gateMint)` — one line that looks correct and is
 * correct on one chain. A Robinhood community's gateMint is the token's 0x
 * contract address, base58 has no "0", so the call THREW and was swallowed by
 * the function's own fail-closed handler. Every Robinhood community was
 * permanently unjoinable and unreadable by everyone including its creator: the
 * page showed the token-gate wall, POST /join returned GATE_NOT_MET so no
 * membership row could ever be written, and membership is the only bypass for
 * room reads.
 *
 * The failure looked exactly like a legitimate denial, which is why it survived
 * every source-reading sweep. So this asserts the OLD behaviour first — that
 * PublicKey really does reject the address — before asserting the new path
 * handles it.
 *
 * OFFLINE. The EVM balance read itself is a live RPC call and is out of scope
 * here; what is testable without a network is that the right BRANCH is taken
 * and that a wallet from the wrong chain is refused rather than coerced.
 *
 * Usage: npx tsx scripts/verify-community-gate.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PublicKey } from "@solana/web3.js";
import { stripComments } from "./lib/strip-comments.mjs";

const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

import { checkCommunityGate } from "../src/lib/communities/gate";
import { isEvmMintParam, isValidMintParam } from "../src/lib/launchpad/mintParam";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

// A real Robinhood launch shape: the mint IS the 0x contract address written by
// /api/launchpad/evm/record.
const EVM_MINT = "0xab5801a7d398351b8be11c439e05c5b3259aec9b";
const EVM_WALLET = "0x1111111111111111111111111111111111111111";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const SOL_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

async function main() {
  console.log("\n── 1. The old path really does reject an EVM mint ──");
  {
    let threw = false;
    try {
      new PublicKey(EVM_MINT);
    } catch {
      threw = true;
    }
    check(threw, "new PublicKey(0x…) THROWS — the fixture is the bug, not a strawman");
    check(isEvmMintParam(EVM_MINT), "and the shared validator classifies it as EVM");
    check(!isEvmMintParam(SOL_MINT), "while a base58 mint is not EVM");
    check(
      isValidMintParam(EVM_MINT) && isValidMintParam(SOL_MINT),
      "both are valid mints — the routes accept them, so the gate must too"
    );
  }

  console.log("\n── 2. An EVM gate refuses a Solana wallet instead of coercing it ──");
  {
    const r = await checkCommunityGate({
      wallet: SOL_WALLET,
      gateMint: EVM_MINT,
      minHoldRaw: 1n,
    });
    check(!r.allowed, "not allowed");
    check(
      r.errored === true,
      "and flagged as ERRORED, so the answer is never cached as a real denial",
      JSON.stringify(r)
    );
    // ⚠️ THE CHECK THAT ACTUALLY TESTS THE BRANCH. Without it this section
    // passes with the branch deleted: the Solana path throws on the 0x MINT and
    // the EVM path refuses the Solana WALLET, and both return
    // allowed:false + errored:true. Only the tag distinguishes them.
    check(
      r.chain === "robinhood",
      "and the EVM branch is the one that ran",
      `chain=${r.chain} — the Solana path handled an EVM mint`
    );
    check(r.balanceRaw === "0" && r.requiredRaw === "1", "with the shape the caller expects");
  }

  console.log("\n── 3. A Solana gate still refuses an EVM wallet ──");
  {
    const r = await checkCommunityGate({
      wallet: EVM_WALLET,
      gateMint: SOL_MINT,
      minHoldRaw: 5n,
    });
    check(!r.allowed && r.errored === true, "not allowed, and errored");
    check(r.chain === "solana", "and the SOLANA branch is the one that ran", `chain=${r.chain}`);
    check(
      r.requiredRaw === "5",
      "the threshold survives the failure path — a caller rendering it is not lied to"
    );
  }

  console.log("\n── 4. A zero threshold still requires a holding ──");
  {
    // A token-gate with no holding requirement is not a gate. The EVM branch must
    // inherit that, not reinvent it.
    const r = await checkCommunityGate({
      wallet: SOL_WALLET,
      gateMint: EVM_MINT,
      minHoldRaw: 0n,
    });
    check(r.requiredRaw === "1", "minHoldRaw 0 is normalised to 1 on the EVM path too");
  }



  console.log("\n── The wallet SOURCE, on both chains ──");
  {
    // ⚠️ EVERY SECTION ABOVE EXERCISES checkCommunityGate ONLY. The function all
    // three enforcement points actually call is checkCommunityAccessForUser,
    // which is where the WALLET SOURCE is chosen — and it had zero coverage, so
    // its EVM branch could be deleted with the gate fully green.
    //
    // schema.prisma says the `Wallet` table is "THE source of truth for
    // addresses" and that embeddedWalletAddress / walletAddress are "deprecated
    // read-only mirrors". The chain branch taught the EVM half to read the
    // source of truth and left the SOLANA half on the mirrors — so a holder
    // whose mirror was never written (every pre-Privy account with only an
    // external wallet) was denied entry to a Solana community for a wallet
    // Sigma itself provisioned and had already attested.
    const src = stripComments(
      fs.readFileSync(path.join(GATE_ROOT, "src/lib/communities/gate.ts"), "utf8"),
      "gate.ts"
    );
    check(
      /export async function checkCommunityAccessForUser/.test(src),
      "checkCommunityAccessForUser exists — the function the routes actually call"
    );
    check(/chainType: "EVM"/.test(src), "its EVM branch reads the Wallet table");
    check(
      /chainType: "SOLANA"/.test(src),
      "and its SOLANA branch reads it too, not only the deprecated mirrors"
    );
    // The mirrors may still be read — as a UNION, never as the only source, so
    // no existing holder loses access.
    check(
      /embeddedWalletAddress: true/.test(src),
      "the mirrors are still consulted, so no existing holder loses access"
    );
    check(
      /new Set\(/.test(src.slice(src.indexOf('chainType: "SOLANA"'))),
      "and the two sources are deduped rather than double-counted"
    );
  }

}

main()
  .then(() => {
    console.log(
      failures === 0
        ? "\nThe gate branches on chain, and refuses a wallet from the wrong one.\n"
        : `\n${failures} check(s) FAILED.\n`
    );
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
