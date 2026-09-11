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
 * OFFLINE. §2-§4 test that the right BRANCH is taken and that a wallet from
 * the wrong chain is refused rather than coerced. §3c drives both branches'
 * SUCCESSFUL reads against stubbed transports: the Solana read through the
 * `connection` singleton's getParsedTokenAccountsByOwner, the EVM read through
 * the global `fetch` that viem's http transport calls. The fetch stub answers
 * eth_call and refuses every other method, so the EVM read cannot leave the
 * machine through it.
 *
 * Usage: npx tsx scripts/verify-community-gate.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { PublicKey } from "@solana/web3.js";
import { stripComments } from "./lib/strip-comments.mjs";

const GATE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The compiler's own parser and checker, loaded the way scripts/verify-indexer.mjs loads it. */
const ts = createRequire(import.meta.url)("typescript");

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
    // ⚠️ NO CALL ABOVE THIS SECTION OBSERVES A SUCCESSFUL READ.
    // Every checkCommunityGate call above reaches an ERROR path by
    // construction — a Solana wallet against an EVM mint, and the reverse — so
    // until this section existed the gate's actual decision,
    // `total >= requiredRaw`, was evaluated by no check. §4's heading ("A zero
    // threshold still requires a holding") asserts enforcement §4 itself cannot
    // observe; §3c's zero-threshold rows are what test it.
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
    // ⚠️ AND THE NAME MUST BIND TO THE EXPORT. The count above reads TEXT, so
    // a local `const clearsThreshold = (_t: bigint, _r: bigint) => true;` in
    // either branch left `allowed: clearsThreshold(total, requiredRaw),`
    // byte-identical — 2/2 routed while that branch admitted everyone. The
    // TypeScript checker resolves every call of that name in gate.ts; each must
    // land on the module-level `export function`. This proves the BINDING, not
    // the behaviour — §3c is what runs the branches.
    {
      const gatePath = path.join(GATE_ROOT, "src/lib/communities/gate.ts");
      const program = ts.createProgram({
        rootNames: [gatePath],
        options: { noResolve: true, noLib: true, types: [] },
      });
      const checker = program.getTypeChecker();
      const gateAst = program.getSourceFile(gatePath);
      const strays: string[] = [];
      let calls = 0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const visit = (n: any): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "clearsThreshold") {
          calls += 1;
          const decl = checker.getSymbolAtLocation(n.expression)?.declarations?.[0];
          const toExport =
            !!decl &&
            ts.isFunctionDeclaration(decl) &&
            decl.parent === gateAst &&
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (decl.modifiers ?? []).some((m: any) => m.kind === ts.SyntaxKind.ExportKeyword);
          if (!toExport) {
            const at = (node: { getStart(): number }) => gateAst.getLineAndCharacterOfPosition(node.getStart()).line + 1;
            strays.push(`call at gate.ts:${at(n)} binds to ${decl ? `${ts.SyntaxKind[decl.kind]} at gate.ts:${at(decl)}` : "nothing"}`);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(gateAst);
      check(
        calls >= 2 && strays.length === 0,
        `every clearsThreshold call in gate.ts binds to the module export (${calls - strays.length}/${calls})`,
        strays.join("; ")
      );
    }
    check(
      !/allowed: total >= requiredRaw/.test(gateSrc),
      "and neither inlines the comparison any more"
    );
  }

  // ── Stubbed chain reads, shared by every section from §3c on ──
  // Installed after §3b so the sections above run exactly as they did.
  const { connection } = await import("../src/lib/solana");
  /** owner base58 -> raw amounts, one per token account. Unknown owner: none. */
  const solHoldings = new Map<string, string[]>();
  const solReads: { owner: string; mint: string }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (connection as any).getParsedTokenAccountsByOwner = async (owner: PublicKey, filter: { mint: PublicKey }) => {
    solReads.push({ owner: owner.toBase58(), mint: filter.mint.toBase58() });
    return {
      context: { slot: 0 },
      value: (solHoldings.get(owner.toBase58()) ?? []).map((amount) => ({
        pubkey: owner,
        account: { data: { parsed: { info: { tokenAmount: { amount, decimals: 0, uiAmount: Number(amount) } } } } },
      })),
    };
  };
  /** lowercase 0x holder -> raw ERC-20 balance. Unknown holder: 0. */
  const evmHoldings = new Map<string, bigint>();
  const evmReads: { to: string; data: string }[] = [];
  type RpcRequest = { id: number; method: string; params: [{ to: string; data: string }] };
  const rpcReply = (req: RpcRequest) => {
    if (req.method !== "eth_call") {
      return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: `stub refuses ${req.method}` } };
    }
    const { to, data } = req.params[0];
    evmReads.push({ to, data });
    const held = evmHoldings.get(`0x${data.slice(-40)}`.toLowerCase()) ?? 0n;
    return { jsonrpc: "2.0", id: req.id, result: `0x${held.toString(16).padStart(64, "0")}` };
  };
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as RpcRequest | RpcRequest[];
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(rpcReply) : rpcReply(body)), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;

  console.log("\n── 3c. BOTH BRANCHES DECIDE, ON A SUCCESSFUL READ ──");
  {
    // §3b proves the comparison, and that each branch's text and binding route
    // through it. Neither RUNS a branch, so a change to what a branch feeds the
    // comparison — `let total = 0n` -> `let total = requiredRaw`, say — admitted
    // a non-holder with every check above green. This drives the real
    // checkCommunityGate on both chains with only the chain read stubbed, at
    // and either side of the threshold, including a zero threshold, which must
    // still demand a holding. One token account per read in the table; summing
    // several is not asserted by this section.
    for (const [held, minHoldRaw, want, why] of [
      [0n, 1n, false, "no holding, minimum 1"],
      [1n, 1n, true, "exactly the threshold"],
      [4n, 5n, false, "one short"],
      [5n, 5n, true, "exactly a larger threshold"],
      [6n, 5n, true, "above it"],
      [0n, 0n, false, "zero threshold and no holding: still not a holder"],
      [1n, 0n, true, "zero threshold, one base unit"],
    ] as const) {
      evmHoldings.set(EVM_WALLET, held);
      const evmBefore = evmReads.length;
      const evm = await checkCommunityGate({ wallet: EVM_WALLET, gateMint: EVM_MINT, minHoldRaw });
      check(
        evm.chain === "robinhood" &&
          evm.errored !== true &&
          evm.allowed === want &&
          evm.balanceRaw === held.toString() &&
          evmReads.length === evmBefore + 1,
        `EVM    holds ${held}, minHoldRaw ${minHoldRaw} -> ${want}  (${why})`,
        JSON.stringify({ ...evm, reads: evmReads.length - evmBefore })
      );
      solHoldings.set(SOL_WALLET, [held.toString()]);
      const solBefore = solReads.length;
      const sol = await checkCommunityGate({ wallet: SOL_WALLET, gateMint: SOL_MINT, minHoldRaw });
      check(
        sol.chain === "solana" &&
          sol.errored !== true &&
          sol.allowed === want &&
          sol.balanceRaw === held.toString() &&
          solReads.length === solBefore + 1,
        `Solana holds ${held}, minHoldRaw ${minHoldRaw} -> ${want}  (${why})`,
        JSON.stringify({ ...sol, reads: solReads.length - solBefore })
      );
    }
    // ⚠️ ON SOLANA, "HOLDS NOTHING" HAS TWO SHAPES, and the table models only
    // one: a token account whose amount is 0. A wallet that never held the mint
    // usually has NO token account for it, and the read returns an empty list.
    // Against the table alone, `let total = value.length === 0 ? requiredRaw :
    // 0n` — every such wallet admitted — passed every row. An ERC-20 balanceOf
    // answers 0 for an address that never held the token, which is what the
    // table's EVM zero rows already read.
    for (const minHoldRaw of [1n, 0n]) {
      solHoldings.set(SOL_WALLET, []);
      const solBefore = solReads.length;
      const none = await checkCommunityGate({ wallet: SOL_WALLET, gateMint: SOL_MINT, minHoldRaw });
      check(
        none.chain === "solana" &&
          none.errored !== true &&
          none.allowed === false &&
          none.balanceRaw === "0" &&
          solReads.length === solBefore + 1,
        `Solana has NO token account for the mint, minHoldRaw ${minHoldRaw} -> false`,
        JSON.stringify({ ...none, reads: solReads.length - solBefore })
      );
    }
    // The stubs answered the gate's own reads, not a path around them.
    check(
      evmReads.length > 0 &&
        evmReads.every(
          (r) => r.to.toLowerCase() === EVM_MINT && r.data.toLowerCase() === `0x70a08231${EVM_WALLET.slice(2).padStart(64, "0")}`
        ),
      "  every EVM read was balanceOf(wallet) on the gate token's own contract",
      JSON.stringify(evmReads[0])
    );
    check(
      solReads.length > 0 && solReads.every((r) => r.owner === SOL_WALLET && r.mint === SOL_MINT),
      "  every Solana read asked for the wallet's accounts of the gate mint",
      JSON.stringify(solReads[0])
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
    //     call in §2-§4 lands on an error path by construction; the calls in
    //     §3c, added later, succeed against stubbed reads).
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
