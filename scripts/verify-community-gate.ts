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

  console.log("\n── 3b. THE ALLOW DECISION ITSELF ──");
  {
    // ⚠️ NOTHING IN THIS FILE EVER OBSERVED A SUCCESSFUL READ.
    // Every checkCommunityGate call above reaches an ERROR path by
    // construction — a Solana wallet against an EVM mint, and the reverse — so
    // the gate's actual decision, `total >= requiredRaw`, was never evaluated
    // by any check. §4's heading ("A zero threshold still requires a holding")
    // asserts enforcement this file could not test.
    //
    // PROVED BY EXECUTION before this section existed: replacing BOTH
    // comparisons in gate.ts with `allowed: true` — a token gate that admits
    // everyone, on both chains — left this gate at exit 0 with 0 failures.
    //
    // The comparison needs no network, so it is now a named export and is
    // driven directly, at and either side of the boundary.
    const { clearsThreshold } = await import("../src/lib/communities/gate");
    for (const [total, required, want, why] of [
      [0n, 1n, false, "no holding, minimum 1"],
      [1n, 1n, true, "exactly the threshold clears it"],
      [2n, 1n, true, "above"],
      [999n, 1000n, false, "one short of a large threshold"],
      [1000n, 1000n, true, "exactly a large threshold"],
      [0n, 0n, true, "zero required is cleared by zero — normalisation to 1 is the CALLER's job, above"],
    ] as const) {
      check(
        clearsThreshold(total, required) === want,
        `${total} vs ${required} -> ${want}  (${why})`,
        `got ${clearsThreshold(total, required)}`
      );
    }
    // And both branches must route through it, or the decision has two
    // definitions and only one of them is tested.
    const gateSrc = stripComments(
      fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/communities/gate.ts"), "utf8")
    );
    // ⚠️ THE WHOLE PROPERTY, TERMINATED. This matched a SUBSTRING of the
    // value, so `allowed: clearsThreshold(total, requiredRaw) || true,` — the
    // exact always-allow this section exists to close — still counted as routed.
    const routed = (gateSrc.match(/allowed: clearsThreshold\(total, requiredRaw\),/g) ?? []).length;
    check(routed === 2, `both chain branches decide through it (${routed}/2)`);
    check(
      !/allowed: total >= requiredRaw/.test(gateSrc),
      "and neither inlines the comparison any more"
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



  console.log("\n── checkCommunityAccessForUser is EXERCISED, not just read ──");
  {
    // ⚠️ THIS BLOCK OVERSTATED ITS OWN CASE, TWICE — corrected rather than
    // deleted, because the section it introduces is still worth having.
    //   • "EVERY SECTION ABOVE CALLS checkCommunityGate" is no longer true:
    //     §3b drives `clearsThreshold` directly, because the gate's actual
    //     ALLOW decision was reachable no other way (every checkCommunityGate
    //     call above lands on an error path by construction).
    //   • "Its wallet-source branch could be deleted with the gate fully
    //     green" is false of this file as written — the FIRST assertion in this
    //     section fails when src/lib/communities/gate.ts's EVM wallet lookup is
    //     removed. The sentence described the state before the section existed
    //     and was never updated when it landed.
    // What remains true, and is the reason for the section: the three
    // enforcement points — /c/[mint]/page.tsx, /api/communities/[mint]/join,
    // /api/rooms/[roomKey]/messages — all call checkCommunityAccessForUser,
    // not checkCommunityGate, so the function they use needs its own coverage.
    //
    // The module imports the prisma singleton, so replacing its methods on that
    // object is enough to observe every query the function issues. No database
    // and no network are touched.
    //
    // SCOPE, STATED: this exercises the WALLET SOURCE — which rows the function
    // asks for, on each chain. It does NOT exercise the balance loop, because
    // checkEvmCommunityGate builds a viem client against the real Robinhood RPC
    // and a gate in verify:all must not depend on a live endpoint. The balance
    // behaviour is covered by the checkCommunityGate sections above.
    const { prisma } = await import("../src/lib/prisma");
    const { checkCommunityAccessForUser } = await import("../src/lib/communities/gate");

    const walletQueries: unknown[] = [];
    const userQueries: unknown[] = [];
    let walletRows: { address: string }[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).wallet = {
      findMany: async (q: unknown) => {
        walletQueries.push(q);
        return walletRows;
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).user = {
      findUnique: async (q: unknown) => {
        userQueries.push(q);
        return { embeddedWalletAddress: null, walletAddress: null };
      },
    };

    // ⚠️ WALLETS THAT FAIL THE SHAPE GUARD, ON PURPOSE. The prisma query under
    // test happens BEFORE the balance loop, so a wallet that
    // checkCommunityGate rejects on shape exercises exactly the code this
    // section is about while guaranteeing no RPC is touched. My first version
    // used a well-formed 0x address and the run reached the real Robinhood
    // endpoint — a gate in verify:all must not depend on a live node.
    const UNRESOLVABLE = "wallet-that-fails-every-shape-guard";

    // ── EVM gate ──
    walletRows = [{ address: UNRESOLVABLE }];
    walletQueries.length = 0;
    userQueries.length = 0;
    const evmAnswer = await checkCommunityAccessForUser({
      userId: "u1",
      gateMint: EVM_MINT,
      minHoldRaw: 1n,
      fresh: true,
    });
    check(walletQueries.length === 1, "an EVM gate queries the Wallet table", `${walletQueries.length} query(s)`);
    check(
      JSON.stringify(walletQueries[0]).includes('"chainType":"EVM"'),
      "  and asks for EVM rows specifically",
      JSON.stringify(walletQueries[0])
    );
    check(
      userQueries.length === 0,
      "  and does NOT fall back to the deprecated User mirrors on the EVM path"
    );
    // ⚠️ AND WHAT IT ANSWERED. All three calls in this section were bare
    // `await`s: only prisma query COUNTS were asserted, so `allowed` — from the
    // one function every enforcement point actually calls — was bound by
    // nothing. `let allowed = false` -> `true` in gate.ts admitted everyone and
    // this gate stayed green. The wallet here fails every shape guard, so the
    // read errors and the answer is known without touching a node.
    check(evmAnswer.allowed === false, "  and an errored read does NOT grant access", JSON.stringify(evmAnswer));
    check(evmAnswer.hasWallet === true, "  while still reporting that a wallet was found", JSON.stringify(evmAnswer));
    check(evmAnswer.balanceRaw === "0", "  with no balance invented for it", JSON.stringify(evmAnswer));

    // ── Solana gate: BOTH sources ──
    walletRows = [{ address: UNRESOLVABLE }];
    walletQueries.length = 0;
    userQueries.length = 0;
    const solAnswer = await checkCommunityAccessForUser({
      userId: "u1",
      gateMint: SOL_MINT,
      minHoldRaw: 1n,
      fresh: true,
    });
    check(
      walletQueries.length === 1 && JSON.stringify(walletQueries[0]).includes('"chainType":"SOLANA"'),
      "a Solana gate ALSO queries the Wallet table — the source of truth, not only the mirrors",
      JSON.stringify(walletQueries[0])
    );
    check(
      userQueries.length === 1,
      "  and still reads the mirrors too, so no existing holder loses access",
      `${userQueries.length} user query(s)`
    );
    check(solAnswer.allowed === false, "  and an errored Solana read does NOT grant access either", JSON.stringify(solAnswer));

    // ── The cache must not be poisoned by an errored read ──
    // Both calls above error (no RPC), so nothing may have been cached: a
    // second call must re-issue the queries rather than serve a denial.
    walletQueries.length = 0;
    const repeatAnswer = await checkCommunityAccessForUser({
      userId: "u1",
      gateMint: SOL_MINT,
      minHoldRaw: 1n,
    });
    check(
      walletQueries.length === 1,
      "an ERRORED answer is not cached — a node blip cannot pin a denial for the TTL",
      `${walletQueries.length} query(s) on the repeat call`
    );
    check(repeatAnswer.allowed === false, "  and the repeat still does not grant access", JSON.stringify(repeatAnswer));

    // ── The JOIN path's `fresh` guarantee ──
    // ⚠️ UNCOVERED UNTIL NOW, because every answer above is ERRORED and errored
    // answers are never cached — so a cached answer never existed here for
    // `fresh` to bypass. /api/communities/[mint]/join writes a membership row
    // off this answer and passes `fresh: true` so it never acts on a stale one;
    // deleting the `if (!opts.fresh)` guard left the gate green.
    // A user with NO wallet produces an un-errored, CACHEABLE answer with no
    // node involved: exactly the state `fresh` has to see through.
    walletRows = [];
    walletQueries.length = 0;
    userQueries.length = 0;
    const first = await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n });
    check(first.allowed === false && first.hasWallet === false, "a user with no wallet is denied, and told they have none", JSON.stringify(first));
    check(walletQueries.length === 1, "  and that answer came from a real query", `${walletQueries.length}`);
    walletQueries.length = 0;
    await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n });
    check(walletQueries.length === 0, "a second, non-fresh call is served from the cache", `${walletQueries.length} query(s)`);
    walletQueries.length = 0;
    await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n, fresh: true });
    check(walletQueries.length === 1, "and `fresh: true` BYPASSES that cache — the JOIN path never acts on a stale answer", `${walletQueries.length} query(s)`);
  }

  console.log("\n── The wallet SOURCE, on both chains ──");
  {
    // The function all three enforcement points actually call is
    // checkCommunityAccessForUser, which is where the WALLET SOURCE is chosen.
    // ⚠️ THIS COMMENT USED TO REPEAT, VERBATIM, THE TWO SENTENCES THE BLOCK ABOVE
    // DECLARES FALSE: that every earlier section exercises checkCommunityGate
    // only (§3b drives clearsThreshold, and the section above calls this very
    // function), and that its EVM branch "could be deleted with the gate fully
    // green" (the first check above fails if it is). Corrected in one place and
    // left standing in the next is still a false comment.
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
