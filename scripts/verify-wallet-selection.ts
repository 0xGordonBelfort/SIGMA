#!/usr/bin/env tsx
/**
 * The embedded wallet must win, whatever order Privy hands the list in.
 *
 * ── WHY THIS IS A UNIT TEST AND NOT A GREP ──
 * The defect was a one-line `linkedWallets.find(w => w.chainType === "ethereum")`
 * that LOOKED correct and was wrong only because of an ordering guarantee three
 * layers away: Privy builds the list as
 *   [...embedded, ...external].sort((a, b) => b.connectedAt - a.connectedAt)
 * so the newest connection is entry [0]. No pattern-match on the source would
 * have caught that. Running the selector against a list shaped like the attack
 * does.
 *
 * The stakes are permanent: SigmaBondingCurve pins `m.creator = msg.sender` at
 * createLaunch and never again, so the wrong pick sends the creator's 0.70% fee
 * stream to an external wallet for the life of the token.
 *
 * Usage: npx tsx scripts/verify-wallet-selection.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripComments } from "./lib/strip-comments.mjs";
import { findDisplayWallet, findEmbeddedWallet } from "../src/lib/privy/selectWallet";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
import type { PrivyLinkedWallet } from "../src/lib/privy/PrivyAppProvider";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const EMBEDDED = "0x1111111111111111111111111111111111111111";
const METAMASK = "0x2222222222222222222222222222222222222222";
const RAINBOW = "0x3333333333333333333333333333333333333333";
const SOL_EMBEDDED = "So11111111111111111111111111111111111111112";

const w = (
  address: string,
  walletClientType: string,
  chainType: "ethereum" | "solana" = "ethereum"
): PrivyLinkedWallet => ({ address, chainType, walletClientType, privyWalletId: null });

console.log("\n── 1. The hijack shape: an external wallet connected most recently ──");
{
  // Privy sorts most-recently-connected FIRST, so a MetaMask connected from
  // Settings → Wallet after signup sits at [0] with the embedded wallet behind
  // it. This is the exact list the old `find(chainType === "ethereum")` saw.
  const hijack = [w(METAMASK, "metamask"), w(EMBEDDED, "privy")];
  check(
    hijack.find((x) => x.chainType === "ethereum")?.address === METAMASK,
    "the OLD selector would have picked MetaMask — the test list really is the attack"
  );
  check(
    findEmbeddedWallet(hijack, "ethereum")?.address === EMBEDDED,
    "findEmbeddedWallet picks the embedded wallet regardless of position",
    `got ${findEmbeddedWallet(hijack, "ethereum")?.address}`
  );
}

console.log("\n── 2. It holds with several external wallets, and either client type ──");
for (const [label, list, want] of [
  ["two externals ahead of it", [w(METAMASK, "metamask"), w(RAINBOW, "rainbow"), w(EMBEDDED, "privy")], EMBEDDED],
  ["the newer privy-v2 client type", [w(RAINBOW, "rainbow"), w(EMBEDDED, "privy-v2")], EMBEDDED],
  ["embedded already first", [w(EMBEDDED, "privy"), w(METAMASK, "metamask")], EMBEDDED],
] as const) {
  check(findEmbeddedWallet(list, "ethereum")?.address === want, `${label}`);
}

console.log("\n── 3. With NO embedded wallet it refuses rather than substituting ──");
{
  const externalsOnly = [w(METAMASK, "metamask"), w(RAINBOW, "rainbow")];
  check(
    findEmbeddedWallet(externalsOnly, "ethereum") === null,
    "findEmbeddedWallet returns null — the launch path then refuses to sign"
  );
  check(
    findDisplayWallet(externalsOnly, "ethereum")?.address === METAMASK,
    "while findDisplayWallet still shows the user their connected wallet"
  );
}

console.log("\n── 4. Chains do not leak into one another ──");
{
  const mixed = [w(SOL_EMBEDDED, "privy", "solana"), w(METAMASK, "metamask"), w(EMBEDDED, "privy")];
  check(findEmbeddedWallet(mixed, "ethereum")?.address === EMBEDDED, "the EVM query returns the EVM embedded wallet");
  check(findEmbeddedWallet(mixed, "solana")?.address === SOL_EMBEDDED, "and the Solana query returns the Solana one");
  check(findEmbeddedWallet([w(SOL_EMBEDDED, "privy", "solana")], "ethereum") === null,
    "with no EVM wallet at all, the EVM query is null — never the Solana address");
}

console.log("\n── 5. An empty or malformed list cannot produce a signer ──");
check(findEmbeddedWallet([], "ethereum") === null, "an empty list yields null");
check(
  findEmbeddedWallet([{ address: METAMASK, chainType: "ethereum", privyWalletId: null }], "ethereum") === null,
  "a wallet with NO walletClientType is not treated as embedded"
);

console.log("\n── 6. And EVERY signer path actually asks it ──");
{
  // ⚠️ SECTIONS 1-5 ARE A UNIT TEST OF THE SELECTOR. They prove the helper is
  // right; they say nothing about whether anyone CALLS it. A signer path still
  // using the raw `linkedWallets.find(w => w.chainType === "ethereum")` keeps
  // all of them green — and one did: src/lib/execution/useWithdraw.ts picked
  // whichever wallet was connected most recently and sent the withdrawal from
  // it, so connecting MetaMask once redirected every EVM withdrawal away from
  // the Sigma-custodied wallet the balance lives in.
  //
  // So the tree is swept. A file that SIGNS or SENDS on EVM must go through the
  // selector, never the raw find.
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === "node_modules") continue;
        walk(rel, out);
      } else if (/\.tsx?$/.test(e.name)) out.push(rel);
    }
    return out;
  };
  // A SELECTION picks whichever wallet matches the chain. A MATCH additionally
  // pins the address — `w.chainType === "ethereum" && w.address.toLowerCase()
  // === builtFor` (usePositions) is checking that a SPECIFIC address is linked,
  // which is correct and is not what this rule is about. The negative lookahead
  // lets the pinned form through.
  const RAW_FIND =
    /linkedWallets[\s\S]{0,80}?\.find\(\s*\(?\w+\)?\s*=>\s*\w+\.chainType === ["']ethereum["'](?!\s*&&\s*\w+\.address)/;
  const files = walk("src");
  const offenders: string[] = [];
  for (const f of files) {
    const src = stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"), f);
    if (!RAW_FIND.test(src)) continue;
    // A page under /xchain-test is a scratch harness, not a signer path; and a
    // COMPARISON against a known address (usePositions) is a match, not a
    // selection. What matters is choosing an address to sign or send WITH.
    const signs = /sendEvmEoaTransaction|signTransaction|sendTransaction|writeContract/.test(src);
    if (signs) offenders.push(f);
  }
  check(files.length > 100, `swept ${files.length} source files for the raw find`);
  check(
    offenders.length === 0,
    "no signer path selects an EVM wallet with the raw chainType find",
    offenders.join(", ")
  );
  // Non-vacuity: the selector must actually be used somewhere, or the rule
  // above is satisfied by nobody doing EVM at all.
  const users = files.filter((f) =>
    /findEmbeddedWallet\(|findDisplayWallet\(/.test(
      stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"), f)
    )
  );
  check(
    users.length >= 3,
    `and ${users.length} file(s) DO use the selector, so the sweep is not vacuous`,
    users.join(", ")
  );
}

console.log(
  failures === 0
    ? "\nThe embedded wallet wins in every ordering, and nothing substitutes for it.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
