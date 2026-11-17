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
      gated: true,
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
      gated: true,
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
      gated: true,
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
    const first = await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n, gated: true });
    check(first.allowed === false && first.hasWallet === false, "a user with no wallet is denied, and told they have none", JSON.stringify(first));
    check(walletQueries.length === 1, "  and that answer came from a real query", `${walletQueries.length}`);
    walletQueries.length = 0;
    await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n, gated: true });
    check(walletQueries.length === 0, "a second, non-fresh call is served from the cache", `${walletQueries.length} query(s)`);
    walletQueries.length = 0;
    await checkCommunityAccessForUser({ userId: "u-fresh", gateMint: EVM_MINT, minHoldRaw: 1n, gated: true, fresh: true });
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

  console.log("\n── 5. NO GATE: Community.gated = false grants access with NO holding read at all ──");
  {
    // Founder 2026-10-17: "Token gating is optional with a true ungated
    // state." Until then there was none — minHoldRaw 0 meant "any holder"
    // (still one base unit), and every enforcement point read a balance. The
    // ungated state is its own column, so this proves the function every
    // enforcement point calls honours it WITHOUT reading anything: the
    // wallets and holdings below would FAIL a gate (a 0 balance against a
    // threshold of 5), so `allowed: true` can only have come from the flag,
    // and the query/read counters prove nothing was even asked.
    const { prisma } = await import("../src/lib/prisma");
    const { checkCommunityAccessForUser } = await import("../src/lib/communities/gate");
    const walletQueries: unknown[] = [];
    const userQueries: unknown[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).wallet = {
      findMany: async (q: { where?: { chainType?: string } }) => {
        walletQueries.push(q);
        // The chain's own wallet, so a gated read here is a clean 0-balance
        // refusal rather than a wrong-chain shape error.
        return [{ address: q.where?.chainType === "EVM" ? EVM_WALLET : SOL_WALLET }];
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).user = {
      findUnique: async (q: unknown) => {
        userQueries.push(q);
        return { embeddedWalletAddress: SOL_WALLET, walletAddress: null };
      },
    };
    solHoldings.set(SOL_WALLET, ["0"]);
    evmHoldings.set(EVM_WALLET, 0n);
    for (const [label, gateMint] of [["Solana", SOL_MINT], ["EVM", EVM_MINT]] as const) {
      for (const fresh of [false, true]) {
        const before = { w: walletQueries.length, u: userQueries.length, s: solReads.length, e: evmReads.length };
        const a = await checkCommunityAccessForUser({ userId: "u-open", gateMint, minHoldRaw: 5n, gated: false, fresh });
        const tag = `${label}${fresh ? ", fresh" : ""}`;
        check(a.allowed === true && a.ungated === true, `${tag}: an ungated community admits a wallet holding none of the token`, JSON.stringify(a));
        check(
          walletQueries.length === before.w && userQueries.length === before.u,
          `  └ ${tag}: no wallet lookup — neither the Wallet table nor the deprecated mirrors`,
          `${walletQueries.length - before.w} wallet + ${userQueries.length - before.u} user query(s)`
        );
        check(
          solReads.length === before.s && evmReads.length === before.e,
          `  └ ${tag}: no chain read on either chain`,
          `${solReads.length - before.s} Solana + ${evmReads.length - before.e} EVM read(s)`
        );
      }
    }
    // The ungated answer is never CACHED: the cache key is (user, mint,
    // threshold), and a gated read of that exact key — a creator's community
    // whose row says gated, read right after an ungated one with the same
    // threshold — must be decided by the chain, not served the open answer.
    {
      const before = walletQueries.length;
      const g = await checkCommunityAccessForUser({ userId: "u-open", gateMint: SOL_MINT, minHoldRaw: 5n, gated: true });
      check(
        walletQueries.length === before + 1 && g.allowed === false && g.ungated !== true,
        "the same user, mint and threshold, GATED: queried afresh and refused — no ungated answer was cached",
        JSON.stringify({ ...g, queries: walletQueries.length - before })
      );
    }
    // Only an explicit `false` opens the door. The parameter is a required
    // boolean, so TypeScript callers cannot omit it — this is the JS-shaped
    // hole (a row read without the column selected comes back undefined).
    {
      const before = walletQueries.length;
      const g = await checkCommunityAccessForUser({
        userId: "u-open-undef",
        gateMint: SOL_MINT,
        minHoldRaw: 5n,
        gated: undefined as unknown as boolean,
        fresh: true,
      });
      check(
        g.allowed === false && g.ungated !== true && walletQueries.length === before + 1,
        "an undefined `gated` is treated as GATED — the holding is read and the non-holder refused",
        JSON.stringify(g)
      );
    }
  }

  console.log("\n── 5b. GATED with minHoldRaw 0 (\"any holder\"): one base unit is still required ──");
  {
    // The other half of the same change: "No gate" is the column, so a
    // GATED row's zero threshold keeps its old meaning exactly. Driven
    // through checkCommunityAccessForUser this time — the function the three
    // enforcement points call — on both chains, against the stubbed reads.
    const { prisma } = await import("../src/lib/prisma");
    const { checkCommunityAccessForUser } = await import("../src/lib/communities/gate");
    let rows: { address: string }[] = [{ address: SOL_WALLET }];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).wallet = { findMany: async () => rows };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (prisma as any).user = { findUnique: async () => ({ embeddedWalletAddress: null, walletAddress: null }) };
    for (const [held, want, why] of [
      [[] as string[], false, "no token account at all"],
      [["0"], false, "a token account holding 0"],
      [["1"], true, "exactly one base unit"],
    ] as const) {
      solHoldings.set(SOL_WALLET, [...held]);
      const before = solReads.length;
      const a = await checkCommunityAccessForUser({ userId: "u-any", gateMint: SOL_MINT, minHoldRaw: 0n, gated: true, fresh: true });
      check(
        a.allowed === want && a.ungated !== true && solReads.length === before + 1,
        `Solana, gated, minHoldRaw 0, ${why} -> ${want}`,
        JSON.stringify({ ...a, reads: solReads.length - before })
      );
    }
    rows = [{ address: EVM_WALLET }];
    for (const [held, want] of [[0n, false], [1n, true]] as const) {
      evmHoldings.set(EVM_WALLET, held);
      const before = evmReads.length;
      const a = await checkCommunityAccessForUser({ userId: "u-any", gateMint: EVM_MINT, minHoldRaw: 0n, gated: true, fresh: true });
      check(
        a.allowed === want && a.ungated !== true && evmReads.length === before + 1,
        `EVM,    gated, minHoldRaw 0, holds ${held} -> ${want}`,
        JSON.stringify({ ...a, reads: evmReads.length - before })
      );
    }
  }

  console.log("\n── 6. THE CHAT IS OPTIONAL — every enforcement point reads both flags ──");
  {
    // Founder 2026-10-17: "The backend chat is a separate toggle, default on,
    // with opt-out." Community.chatEnabled = false means there is no room:
    // the rooms API refuses every method with 409 CHAT_DISABLED (fail closed,
    // before membership or the gate), /c/[mint] never back-fills one, and the
    // client shows "chat is off" instead of falling back to its local layer.
    //
    // The route handlers cannot be executed here (requireUser reads the
    // request's cookies), so these are AST pins on the exact shapes — each
    // one names what it would let through if it went.
    const parse = (rel: string) => {
      const abs = path.join(GATE_ROOT, rel);
      return ts.createSourceFile(abs, fs.readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = (n: any, f: (n: any) => void): void => {
      f(n);
      ts.forEachChild(n, (c: unknown) => walk(c, f));
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prop = (obj: any, name: string): any =>
      obj && ts.isObjectLiteralExpression(obj)
        ? obj.properties.find((p: { name?: { text?: string } }) => p.name?.text === name)
        : undefined;
    /** Every call of `callee` under `root`, a node of source file `sf`. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const callsTo = (root: any, sf: any, callee: string): any[] => {
      const out: unknown[] = [];
      walk(root, (n) => {
        if (ts.isCallExpression(n) && n.expression.getText(sf) === callee) out.push(n);
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return out as any[];
    };

    // ── 6a. the rooms API ──
    const ROOMS = "src/app/api/rooms/[roomKey]/messages/route.ts";
    const rooms = parse(ROOMS);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let resolveAccess: any;
    walk(rooms, (n) => {
      if (ts.isFunctionDeclaration(n) && n.name?.text === "resolveAccess") resolveAccess = n;
    });
    check(!!resolveAccess, `${ROOMS}: resolveAccess exists`);
    if (resolveAccess) {
      const find = callsTo(resolveAccess, rooms, "prisma.community.findFirst")[0];
      const select = prop(find?.arguments[0], "select")?.initializer;
      check(
        prop(select, "chatEnabled")?.initializer?.getText(rooms) === "true" && prop(select, "gated")?.initializer?.getText(rooms) === "true",
        "  the community lookup selects chatEnabled and gated"
      );
      // The refusal: `if (!community.chatEnabled) return { ok: false, status: 409, error: "CHAT_DISABLED" }`,
      // and it must come BEFORE the write/read split — otherwise one of the
      // two paths runs for a chat-off room.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ifs: any[] = [];
      walk(resolveAccess, (n) => {
        if (ts.isIfStatement(n)) ifs.push(n);
      });
      const off = ifs.find((n) => n.expression.getText(rooms) === "!community.chatEnabled");
      const offText = off ? off.thenStatement.getText(rooms) : "";
      check(
        !!off && /status:\s*409/.test(offText) && /error:\s*"CHAT_DISABLED"/.test(offText),
        "  a chat-off community is refused with 409 CHAT_DISABLED",
        offText || "no `if (!community.chatEnabled)` in resolveAccess"
      );
      const writeIf = ifs.find((n) => n.expression.getText(rooms) === "write");
      const memberIf = ifs.find((n) => n.expression.getText(rooms) === "joined || admin");
      check(
        !!off && !!writeIf && !!memberIf && off.getStart() < writeIf.getStart() && off.getStart() < memberIf.getStart(),
        "  └ before the send path AND the read path (membership and admin included) — read and write alike",
        `chatEnabled check at ${off?.getStart()}, write split at ${writeIf?.getStart()}, member skip at ${memberIf?.getStart()}`
      );
      const gateCall = callsTo(resolveAccess, rooms, "checkCommunityAccessForUser")[0];
      check(
        prop(gateCall?.arguments[0], "gated")?.initializer?.getText(rooms) === "community.gated",
        "  the read gate is asked with the row's own `gated: community.gated` — the route never decides \"ungated\" itself"
      );
      const code = stripComments(resolveAccess.getText(rooms), "resolveAccess");
      check(!/minHoldRaw\s*===\s*0n/.test(code), "  and the retired `minHoldRaw === 0n` short-circuit is not back");
    }

    // ── 6b. the join route ──
    const JOIN = "src/app/api/communities/[mint]/join/route.ts";
    const join = parse(JOIN);
    const joinCall = callsTo(join, join, "checkCommunityAccessForUser")[0];
    check(
      prop(joinCall?.arguments[0], "gated")?.initializer?.getText(join) === "community.gated" &&
        prop(joinCall?.arguments[0], "fresh")?.initializer?.getText(join) === "true",
      `${JOIN}: the join asks the gate with the row's \`gated\`, fresh`
    );

    // ── 6c. /c/[mint]: the back-fill can never turn a chat back on ──
    const PAGE = "src/app/(app)/c/[mint]/page.tsx";
    const page = parse(PAGE);
    const upsert = callsTo(page, page, "prisma.community.upsert");
    check(upsert.length === 1, `${PAGE}: exactly one community upsert (the legacy back-fill)`, `${upsert.length}`);
    if (upsert[0]) {
      const arg = upsert[0].arguments[0];
      const update = prop(arg, "update")?.initializer;
      const create = prop(arg, "create")?.initializer;
      // An upsert whose UPDATE names no column writes no column: an existing
      // row — a creator's chat-off row included — keeps every value it has.
      check(
        !!update && ts.isObjectLiteralExpression(update) && update.properties.length === 0,
        "  its UPDATE branch is `{}` — an existing row's chatEnabled and gated are never written",
        update?.getText(page)
      );
      const createNames = create && ts.isObjectLiteralExpression(create)
        ? create.properties.map((p: { name?: { text?: string } }) => p.name?.text)
        : [];
      check(
        createNames.length > 0 && !createNames.includes("chatEnabled") && !createNames.includes("gated"),
        "  its CREATE branch names neither flag — a pre-feature launch gets the schema defaults, as before",
        createNames.join(", ")
      );
      // And it is only reached when the launch has NO row at all: the nearest
      // enclosing binary expression is `launch.community ?? (await …)`.
      let bin = upsert[0].parent;
      while (bin && !ts.isBinaryExpression(bin)) bin = bin.parent;
      check(
        !!bin && bin.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && bin.left.getText(page) === "launch.community",
        "  and it runs only as `launch.community ?? …` — a row that exists (chat off or on) is never upserted",
        bin ? bin.getText(page).slice(0, 80) : "no enclosing binary expression"
      );
    }
    const pageGate = callsTo(page, page, "checkCommunityAccessForUser")[0];
    check(
      prop(pageGate?.arguments[0], "gated")?.initializer?.getText(page) === "community.gated",
      "  the page's gate read passes the row's `gated`"
    );
    const pageSrc = stripComments(fs.readFileSync(path.join(GATE_ROOT, PAGE), "utf8"), "page.tsx");
    check(
      /chatEnabled=\{community\.chatEnabled\}/.test(pageSrc) && /gated=\{community\.gated\}/.test(pageSrc),
      "  and hands both flags to CommunityPage, which mounts no room when the chat is off"
    );
    const cp = stripComments(fs.readFileSync(path.join(GATE_ROOT, "src/components/communities/CommunityPage.tsx"), "utf8"), "CommunityPage.tsx");
    check(
      /\{!chatEnabled \? \(\s*<NoChatPanel/.test(cp) && (cp.match(/<ChatRoom\b/g) ?? []).length === 1,
      "  └ CommunityPage: its one <ChatRoom> sits behind `!chatEnabled ? <NoChatPanel …/> :`"
    );

    // ── 6d. EVERY caller passes `gated` ──
    // Required in the signature, so TypeScript already refuses an omission;
    // this names the callers, so a fourth enforcement point is seen.
    const srcFiles: string[] = [];
    const collect = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) collect(p);
        else if (/\.(ts|tsx)$/.test(e.name)) srcFiles.push(p);
      }
    };
    collect(path.join(GATE_ROOT, "src"));
    const callers: string[] = [];
    const missing: string[] = [];
    for (const f of srcFiles) {
      const text = fs.readFileSync(f, "utf8");
      if (!text.includes("checkCommunityAccessForUser(")) continue;
      const rel = path.relative(GATE_ROOT, f);
      const sf = parse(rel);
      for (const c of callsTo(sf, sf, "checkCommunityAccessForUser")) {
        callers.push(rel);
        if (!prop(c.arguments[0], "gated")) missing.push(rel);
      }
    }
    check(
      callers.length >= 3 && missing.length === 0,
      `every checkCommunityAccessForUser call in src passes \`gated\` (${callers.length - missing.length}/${callers.length})`,
      missing.join(", ")
    );

    // ── 6e. discovery: the card's flags are the row's, not a threshold ──
    const disc = stripComments(fs.readFileSync(path.join(GATE_ROOT, "src/lib/communities/discovery.ts"), "utf8"), "discovery.ts");
    check(
      /gated: r\.gated,/.test(disc) && /chatEnabled: r\.chatEnabled,/.test(disc) && !/minHoldRaw > 0n/.test(disc),
      "discovery's card carries Community.gated and Community.chatEnabled (never `minHoldRaw > 0n`, which labelled any-holder rooms \"Open\")"
    );

    // ── 6f. the client half: CHAT_DISABLED is not "no backend" ──
    // Executed. serverSync is the only reader of the rooms API's answers, and
    // its `null` sends a room to the local demo layer — seeded filler and
    // messages nobody can read. The chat-off answer must come back as its own
    // value, and only for the named code.
    const sync = await import("../src/lib/chat/serverSync");
    const realFetch = globalThis.fetch;
    const answer = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
    try {
      globalThis.fetch = answer(409, { ok: false, error: "CHAT_DISABLED" });
      check((await sync.fetchRoomMessages("c-x")) === sync.ROOM_CHAT_DISABLED, "a 409 CHAT_DISABLED reads as ROOM_CHAT_DISABLED");
      globalThis.fetch = answer(409, { ok: false, error: "SOMETHING_ELSE" });
      check((await sync.fetchRoomMessages("c-x")) === null, "  └ any other 409 keeps the old meaning (null)");
      globalThis.fetch = answer(403, { ok: false, error: "GATE_NOT_MET" });
      check((await sync.fetchRoomMessages("c-x")) === null, "  └ a 403 is still null — the gate's answer is unchanged");
      globalThis.fetch = answer(429, { ok: false });
      check((await sync.fetchRoomMessages("c-x")) === sync.ROOM_FETCH_RETRY, "  └ and a 429 is still a retry");
    } finally {
      globalThis.fetch = realFetch;
    }
    const room = stripComments(fs.readFileSync(path.join(GATE_ROOT, "src/components/chat/ChatRoom.tsx"), "utf8"), "ChatRoom.tsx");
    check(
      (room.match(/=== ROOM_CHAT_DISABLED/g) ?? []).length >= 2 && /if \(chatOff\) \{/.test(room),
      "ChatRoom handles it on the first fetch AND the poll, and renders the chat-off state instead of the room"
    );
  }

  console.log("\n── 7. PRE-LAUNCH ON THE PUBLIC SURFACES — the claim, the Whitelist rule, the chain's own tone ──");
  {
    // Integration, 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md §3.5a
    // and the build review's product findings [1] [11] [18], with the gaps
    // the fix wave closed). The surfaces every visitor sees — the token's
    // community page, the Pre-launch board, the /communities tab, the
    // Terminal row — must (1) offer the claim to a wallet that holds a leaf
    // and say nothing about one to anybody else, (2) never present a
    // Whitelist campaign as open, nor say "Counted" before the CHAIN says the
    // wallet is paid, and (3) read "met" from the threshold the chain latched
    // on a published snapshot — never from the would-be count of the next.
    //
    // Where the rule is a DECISION it is executed: the claim control's
    // leaf-only guard, GrindXConnect's status ladder and the reader's
    // thresholdMet are lifted out of the source by the compiler's parser and
    // run over every combination of their inputs, so rewording a sentence
    // moves nothing here and a changed decision cannot pass. A sentence is
    // pinned verbatim only where the sentence IS the promise.
    const sf7 = (rel: string) => {
      const abs = path.join(GATE_ROOT, rel);
      return ts.createSourceFile(abs, fs.readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    };
    const code7 = (rel: string) => stripComments(fs.readFileSync(path.join(GATE_ROOT, rel), "utf8"), rel);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk7 = (n: any, f: (n: any) => void): void => {
      f(n);
      ts.forEachChild(n, (c: unknown) => walk7(c, f));
    };
    /** Lifted source → a callable, through the compiler (TypeScript syntax and all). */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const compile = (params: string[], bodySrc: string): ((...a: any[]) => any) => {
      const js = ts.transpile(`function __lifted(${params.join(", ")}) {\n${bodySrc}\n}`, { target: ts.ScriptTarget.ES2020 });
      return new Function(`${js}\nreturn __lifted;`)();
    };
    const tsxUnder = (dir: string, out: string[] = []): string[] => {
      for (const e of fs.readdirSync(path.join(GATE_ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) tsxUnder(rel, out);
        else if (/\.tsx$/.test(e.name)) out.push(rel);
      }
      return out;
    };

    // ── 7a. a claim surface for every pre-launch recipient ([1]) ──
    const PANEL = "src/components/marketing/EngagementLeaderboardPanel.tsx";
    const panel = code7(PANEL);
    check(/export function ClaimAffordance\(/.test(panel), `${PANEL}: ClaimAffordance is exported — one claim control on every surface that pays a pre-launch allocation`);
    {
      const footer = panel.slice(panel.indexOf("function PanelFooter("));
      const curated = footer.search(/campaign\?\.mode === "CURATED"[\s\S]{0,200}<ClaimAffordance/);
      const viewerGate = footer.indexOf("if (viewer === undefined) return null;");
      check(
        curated > 0 && viewerGate > 0 && curated < viewerGate,
        "  the panel's footer offers a founder-curated claim BEFORE any sign-in or X-state branch — a slice is paid to a wallet, never to an X account"
      );
    }
    {
      // THE LEAF-ONLY GUARD, EXECUTED. Lifted with the lines that derive its
      // inputs (between `const out` and the guard), so a guard rewritten in
      // other words but deciding the same is still green.
      const psf = sf7(PANEL);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let ca: any;
      walk7(psf, (n) => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === "ClaimAffordance") ca = n;
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const body: any[] = ca?.body ? [...ca.body.statements] : [];
      const outAt = body.findIndex(
        (s) => ts.isVariableStatement(s) && s.declarationList.declarations.some((d: { name: { getText: (x: unknown) => string } }) => d.name.getText(psf) === "out")
      );
      const guardAt = body.findIndex(
        (s, i) =>
          i > outAt &&
          ts.isIfStatement(s) &&
          /^leafOnly\b/.test(s.expression.getText(psf)) &&
          /^\{?\s*return null;?\s*\}?$/.test(s.thenStatement.getText(psf))
      );
      const earlier = guardAt > 0 ? body.slice(0, guardAt).filter((s) => ts.isReturnStatement(s) || ts.isIfStatement(s)) : [];
      check(
        outAt >= 0 && guardAt > outAt && earlier.length === 0,
        "  ClaimAffordance's leaf-only guard is its FIRST decision — nothing renders before it",
        `out at ${outAt}, guard at ${guardAt}, ${earlier.length} earlier return/if statement(s)`
      );
      if (outAt >= 0 && guardAt > outAt) {
        const lifted = body.slice(outAt + 1, guardAt).map((s) => s.getText(psf)).join("\n");
        const silent = compile(
          ["leafOnly", "signature", "wallet", "state", "lookup", "notRecordedFrame", "frame"],
          `${lifted}\nreturn !!(${body[guardAt].expression.getText(psf)});`
        );
        const wrong: string[] = [];
        let cases = 0;
        for (const leafOnly of [true, false])
          for (const signature of [null, "sig"])
            for (const wallet of [null, SOL_WALLET])
              for (const state of [undefined, null, { claimed: 0n }])
                for (const kind of [undefined, "leaf", "not_recorded", "no_snapshot", "not_in_snapshot", "not_found"])
                  for (const nrf of [undefined, (x: unknown) => x]) {
                    cases += 1;
                    const want =
                      leafOnly && !signature && !(wallet && state !== null && (kind === "leaf" || (kind === "not_recorded" && !!nrf)));
                    let got: boolean | string;
                    try {
                      got = silent(leafOnly, signature, wallet, state, kind ? { kind } : undefined, nrf, undefined);
                    } catch (e) {
                      got = `threw ${(e as Error).message}`;
                    }
                    if (got !== want) {
                      wrong.push(
                        `leafOnly=${leafOnly} sig=${!!signature} wallet=${!!wallet} state=${state === undefined ? "undefined" : state === null ? "null" : "read"} lookup=${kind} notRecordedFrame=${!!nrf}: silent=${got}, want ${want}`
                      );
                    }
                  }
        check(
          wrong.length === 0,
          `  the leaf-only guard, EXECUTED over ${cases} cases: a leaf-only surface is silent unless the wallet has a leaf (or has just claimed), or the slices are published but not yet recorded AND the surface framed that notice itself`,
          wrong.slice(0, 3).join("\n        ")
        );
      }
    }
    check(
      /if \(lookup\.kind === "not_recorded"\) \{[\s\S]{0,300}?\{NOT_RECORDED_CLAIM_COPY\}[\s\S]{0,200}?return leafOnly \? \(notRecordedFrame \?\? out\)\(node\) : out\(node\);/.test(panel),
      "  the not-recorded notice is NOT_RECORDED_CLAIM_COPY; on a leaf-only surface it wears the surface's notRecordedFrame, never the recipient's frame"
    );
    check(/if \(isFounder\) \{\s*if \(leafOnly\) return null;/.test(panel), "  and the founder — no slice to wait for — stays silent on a leaf-only surface");
    {
      // Every <ClaimAffordance leafOnly …> in src, by the parser. Its
      // notRecordedFrame is the one frame a visitor who may hold NOTHING sees,
      // so it claims nothing for the viewer — no "you", no "your" (the room's
      // own frame, "You have a slice of …", is exactly what it must not be).
      const sites: { rel: string; frame: boolean; nrf: string | null }[] = [];
      for (const rel of [...tsxUnder("src/components"), ...tsxUnder("src/app")]) {
        if (!fs.readFileSync(path.join(GATE_ROOT, rel), "utf8").includes("<ClaimAffordance")) continue;
        const s = sf7(rel);
        walk7(s, (n) => {
          if (!(ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) || n.tagName.getText(s) !== "ClaimAffordance") return;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const attrs = new Map<string, any>(n.attributes.properties.filter(ts.isJsxAttribute).map((a: any) => [a.name.getText(s), a]));
          if (!attrs.has("leafOnly")) return;
          const nrf = attrs.get("notRecordedFrame");
          sites.push({ rel, frame: attrs.has("frame"), nrf: nrf ? stripComments(nrf.initializer?.getText(s) ?? "", rel) : null });
        });
      }
      const at = (f: string) => sites.filter((x) => x.rel.endsWith(f));
      const board = at("src/components/grind/GrindLeaderboard.tsx");
      const room = at("src/components/communities/CommunityPage.tsx");
      check(
        sites.length >= 2 && sites.every((x) => x.frame),
        `  ${sites.length} leaf-only claim site(s) in src, each with its own frame (${sites.map((x) => path.basename(x.rel)).join(", ")})`
      );
      check(board.length === 1 && board[0].nrf !== null, "  the Pre-launch board's claim frames the not-recorded notice itself (notRecordedFrame)");
      check(room.length === 1, "  the room's claim strip is leaf-only — with no notRecordedFrame it stays silent in that state, with one it says so neutrally");
      const claiming = sites.filter((x) => x.nrf !== null && /\byou(r)?\b/i.test(x.nrf));
      check(
        claiming.length === 0,
        "  └ no notRecordedFrame claims anything for the viewer (no \"you\" / \"your\") — it is shown to a visitor who may hold nothing",
        claiming.map((x) => x.rel).join(", ")
      );
    }
    const board = code7("src/components/grind/GrindLeaderboard.tsx");
    check(/claim\?: GrindClaimVM/.test(board) && /\{connectX && claim \? \(\s*<ClaimAffordance/.test(board), "the Pre-launch board renders its claim from its `claim` prop, beside Connect X (outside every gate)");
    const room = code7("src/components/communities/CommunityPage.tsx");
    check(/allocationClaim && !preLaunch \? \(\s*<ClaimAffordance[\s\S]{0,300}leafOnly/.test(room), "the room shows its leaf-only claim strip only when no board carries the claim");
    check(/claim=\{preLaunch\.claim\}/.test(room), "  └ and hands its dock board the claim");
    const cPage = code7("src/app/(app)/c/[mint]/page.tsx");
    check(
      /getRoomClaim\(launch\.mint\)/.test(cPage) && /allocationClaim=\{!preLaunchProject && roomClaim \? roomClaim : undefined\}/.test(cPage) && /claim: preLaunchProject\.claim,/.test(cPage),
      "/c/[mint] reads the token's campaign claim and passes it to the strip only when there is no board (the board gets the project's own)"
    );
    check(/claim=\{proj\.claim\}/.test(code7("src/components/communities/CommunitiesView.tsx")), "the chat-off docked board on /communities carries the claim too");
    const pl = code7("src/lib/grind/preLaunch.ts");
    check(/claim: \{ ticker: c\.ticker, mint: c\.mint as string, label: `#\$\{tag\}` \}/.test(pl), "preLaunch.ts fills the board's claim from the campaign (the ticker is the proof route's key)");
    {
      const fn = pl.slice(pl.indexOf("export async function getRoomClaim("), pl.indexOf("export async function getRoomClaim(") + 900);
      const where = /where: \{([^}]*\{[^}]*\}[^}]*)\}/.exec(fn)?.[1] ?? "";
      check(
        /chain: "solana"/.test(where) && /\bmint\b/.test(where) && /status: \{ not: "CLOSED" \}/.test(where) && !/\bmode\b/.test(where),
        "getRoomClaim reads the token's unsettled Solana campaign in ANY mode — a founder-curated slice has no board, so this is its only public claim",
        where
      );
    }
    check(
      /can claim from the coin's community page/.test(code7("src/components/dashboard/PreLaunchCampaignSection.tsx")),
      "the dashboard's publish notice names where the slices are claimed — the community page's strip, above"
    );

    // ── 7b. Whitelist is never shown as open; "Counted" is the chain's ([11]) ──
    const types = code7("src/lib/grind/types.ts");
    check(/mode: "OPEN" \| "WHITELIST";/.test(types) && /thresholdMet: boolean;/.test(types) && /claim\?: GrindClaimVM;/.test(types), "GrindProjectVM carries the mode, the chain's thresholdMet and the claim");
    check(/mode: c\.mode === "WHITELIST" \? "WHITELIST" : "OPEN"/.test(pl), "preLaunch.ts maps the campaign's mode onto the VM");
    check(
      /viewerIsCreator:\s*viewer != null && \(viewer\.id === c\.createdById \|\| viewer\.id === launch\.createdById\)/.test(pl),
      "  └ and whether the viewer launched it (the campaign's or the launch's creator)"
    );
    const XC = "src/components/grind/GrindXConnect.tsx";
    const xc = code7(XC);
    // The two rules a visitor reads, verbatim — each IS the promise.
    check(
      /export const CONNECT_X_TO_BE_COUNTED =\s*"Connect X to be counted — tagging alone does not register you\.";/.test(xc),
      "CONNECT_X_TO_BE_COUNTED is §3.5a's sentence, verbatim"
    );
    check(
      /export const WHITELIST_ONLY_APPROVED =\s*"Only wallets the creator approves are paid — connecting X and posting earns points, but you must be on the creator's list\.";/.test(xc),
      "WHITELIST_ONLY_APPROVED is the plain Whitelist rule, verbatim"
    );
    {
      // GrindXConnect's status ladder, EXECUTED: the if / else-if chain that
      // sets `status`, lifted by the parser — each assignment becomes the
      // label of what it renders ("Counted" or anything else) — and run over
      // every viewer, chain standing and campaign mode.
      const xsf = sf7(XC);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let ladder: any;
      walk7(xsf, (n) => {
        if (!ladder && ts.isIfStatement(n) && n.expression.getText(xsf) === "creator" && /\bstatus =/.test(n.thenStatement.getText(xsf))) ladder = n;
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const toJs = (n: any): string => {
        if (!n) return "";
        if (ts.isIfStatement(n)) return `if (${n.expression.getText(xsf)}) {\n${toJs(n.thenStatement)}\n} else {\n${toJs(n.elseStatement)}\n}`;
        if (ts.isBlock(n)) return n.statements.map(toJs).join("\n");
        if (ts.isExpressionStatement(n) && ts.isBinaryExpression(n.expression) && n.expression.left.getText(xsf) === "status") {
          return `return ${JSON.stringify(/Counted\{as\}/.test(n.expression.right.getText(xsf)) ? "COUNTED" : "OTHER")};`;
        }
        return "";
      };
      check(!!ladder && (xc.match(/Counted\{as\}/g) ?? []).length === 1, `${XC}: "Counted" is said in ONE place, inside the status ladder`);
      if (ladder) {
        const decide = compile(["creator", "s", "chain", "campaign"], `${toJs(ladder)}\nreturn "NONE";`);
        const viewers: unknown[] = [undefined, null, { kind: "signed-out" }, { kind: "unknown" }];
        for (const connected of [true, false])
          for (const wallet of [null, SOL_WALLET])
            for (const configured of [true, false]) viewers.push({ kind: "known", connected, handle: "h", wallet, configured });
        const standings: unknown[] = [null, { kind: "unknown" }];
        for (const founder of [SOL_WALLET, SOL_MINT])
          for (const gateMode of ["OPEN", "WHITELIST"])
            for (const memberStatus of ["CLEARED", "APPROVED", "REMOVED"]) standings.push({ kind: "known", founder, gateMode, memberStatus });
        const campaigns: unknown[] = [undefined, { mint: SOL_MINT, mode: "OPEN" }, { mint: SOL_MINT, mode: "WHITELIST" }];
        const wrong: string[] = [];
        let cases = 0;
        for (const creator of [true, false])
          for (const s of viewers)
            for (const chain of standings)
              for (const campaign of campaigns) {
                cases += 1;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const v = s as any, c = chain as any, k = campaign as any;
                const want =
                  !creator &&
                  v?.kind === "known" && v.connected && !!v.wallet &&
                  c?.kind === "known" && c.founder !== v.wallet && c.memberStatus !== "REMOVED" &&
                  !((k?.mode === "WHITELIST" || c.gateMode === "WHITELIST") && c.memberStatus !== "APPROVED");
                let got: string;
                try {
                  got = decide(creator, s, chain, campaign);
                } catch (e) {
                  got = `threw ${(e as Error).message}`;
                }
                if ((got === "COUNTED") !== want) wrong.push(`creator=${creator} viewer=${JSON.stringify(s)} chain=${JSON.stringify(chain)} campaign=${k?.mode}: ${got}, want ${want ? "COUNTED" : "not counted"}`);
              }
        check(
          wrong.length === 0,
          `  the ladder, EXECUTED over ${cases} cases: "Counted" only for a connected non-creator with a payout wallet whose standing the CHAIN answered — not the founder wallet, not REMOVED, and APPROVED wherever the intent or the gate says whitelist`,
          wrong.slice(0, 3).join("\n        ")
        );
      }
    }
    check(
      /const standingKey = campaignMint && wallet && !creator \? `\$\{campaignMint\}:\$\{wallet\}` : null;/.test(xc),
      "  └ and the chain is asked only for a campaign, a connected wallet and a non-creator — without a campaign there is no standing, so never \"Counted\""
    );
    check(/campaign\?\.mode === "WHITELIST" \? WHITELIST_ONLY_APPROVED : CONNECT_X_TO_BE_COUNTED/.test(xc), "the board's rule line is the Whitelist one for a whitelist");
    const tab = code7("src/components/grind/PreLaunchTab.tsx");
    check(/p\.mode === "WHITELIST" \? WHITELIST_ONLY_APPROVED : CONNECT_X_TO_BE_COUNTED/.test(tab), "the /communities peek's fine print is the Whitelist one for a whitelist");
    check(
      /<GrindXConnect[\s\S]{0,120}campaign=\{\{ mint: p\.card\.mint, mode: p\.mode, viewerIsCreator: p\.viewerIsCreator \}\}/.test(tab),
      "  └ and its Connect X knows the campaign (mode and creator), so its status ladder above applies"
    );

    // ── 7c. "met" is what the chain latched ([18]) ──
    check(/const met = p\.thresholdMet;/.test(tab), "the peek's met tone is p.thresholdMet");
    {
      // The would-be count may be SHOWN — labelled as the next snapshot's —
      // but nothing under src/components compares it to the threshold, and
      // only the peek reads it at all.
      const readers = tsxUnder("src/components").filter((rel) => /\bwalletsQualified\b/.test(code7(rel)));
      check(
        readers.length === 1 && readers[0].endsWith("PreLaunchTab.tsx") &&
          !/walletsQualified\s*>=?\s*[\w.]*walletsRequired|walletsRequired\s*<=?\s*[\w.]*walletsQualified/.test(tab),
        "  └ the would-be count (walletsQualified) is read only by the peek, and never compared to the threshold",
        readers.join(", ")
      );
    }
    check(/would qualify at the next snapshot/.test(tab), "  └ and where it is shown it is labelled as the next snapshot's");
    check(
      /marketingSnapshot\.groupBy\(\{[\s\S]{0,200}publishedTx: \{ not: null \}[\s\S]{0,80}_max: \{ participantCount: true \}/.test(pl) &&
        /const maxAsserted = new Map\(latched\.map\(\(l\) => \[l\.campaignId, l\._max\.participantCount \?\? 0\]\)\)/.test(pl),
      "the reader's latch input is the largest participantCount any PUBLISHED snapshot asserted (no RPC)"
    );
    {
      const psf = sf7("src/lib/grind/preLaunch.ts");
      const inits: string[] = [];
      walk7(psf, (n) => {
        if (ts.isPropertyAssignment(n) && n.name.getText(psf) === "thresholdMet") inits.push(n.initializer.getText(psf));
      });
      check(inits.length === 1, "  └ thresholdMet is assigned once in the reader", `${inits.length} assignment(s)`);
      if (inits.length === 1) {
        const met = compile(["c", "maxAsserted"], `return (${inits[0]});`);
        const wrong: string[] = [];
        let cases = 0;
        for (const threshold of [0, 5, 10, 25, 100])
          for (const asserted of [undefined, 0, 4, 5, 9, 10, 24, 25, 99, 100, 5000]) {
            cases += 1;
            const id = "camp";
            const map = new Map(asserted === undefined ? [] : [[id, asserted]]);
            const want = threshold > 0 && (asserted ?? 0) >= threshold;
            let got: unknown;
            try {
              got = met({ id, thresholdWallets: threshold }, map);
            } catch (e) {
              got = `threw ${(e as Error).message}`;
            }
            if (got !== want) wrong.push(`threshold ${threshold}, asserted ${asserted}: ${got}, want ${want}`);
          }
        check(
          wrong.length === 0,
          `  └ EXECUTED over ${cases} cases: met ⇔ a published snapshot asserted ≥ thresholdWallets (the program's latch); no snapshot, or a 0 threshold, never reads met`,
          wrong.slice(0, 3).join("; ")
        );
      }
    }

    // ── 7d. the gaps: cards by mint, chat-off everywhere, the leaf cap ──
    const disc = code7("src/lib/communities/discovery.ts");
    check(/export async function getCommunityCardsByMint\(/.test(disc), "discovery exports getCommunityCardsByMint");
    {
      const fn = disc.slice(disc.indexOf("export async function getCommunityCardsByMint("));
      check(
        /community\.findMany\(\{[\s\S]{0,300}mint: \{ in: wanted \}[\s\S]{0,80}status: \{ not: "FAILED" \}[\s\S]{0,80}ROBINHOOD_NETWORK_FILTER[\s\S]{0,80}select: CARD_SELECT/.test(fn),
        "  └ the directory's own where (not FAILED, the Robinhood network filter) and select, narrowed to the asked mints"
      );
      check(/return toCards\(/.test(fn) && /const cards = await toCards\(rows/.test(disc), "  └ and the directory's one mapping (toCards) — a card by mint is the card the directory would show");
    }
    check(
      /const missingMints = opts\.cards\s*\?\s*campaigns\.map\(\(c\) => c\.mint as string\)\.filter\(\(m\) => !opts\.cards!\.has\(m\)\)/.test(pl) &&
        /getCommunityCardsByMint\(missingMints\)/.test(pl) &&
        /for \(const card of extraCards\) opts\.cards\?\.set\(card\.mint, card\);/.test(pl),
      "preLaunch.ts reads the cards the 200-newest directory did not carry, by mint, and adds them to the list's map"
    );
    for (const f of ["src/app/api/launchpad/live/route.ts", "src/app/api/launchpad/newest/route.ts", "src/app/api/terminal/board/route.ts"]) {
      const src = code7(f);
      check(
        /community:\s*\{\s*select:\s*\{[^}]*chatEnabled:\s*true/.test(src) && /marketingCampaign:\s*\{\s*select:\s*\{\s*id:\s*true\s*\}\s*\}/.test(src),
        `${f} loads community.chatEnabled beside marketingCampaign`
      );
    }
    check(
      /\.\.\.\(row\.community !== undefined \? \{ chatEnabled: row\.community\?\.chatEnabled \?\? true \} : \{\}\)/.test(code7("src/lib/launchpad/serialize.ts")),
      "  └ /live and /newest carry it on the card (serializeForCard), only where the read included the relation"
    );
    check(
      /chatEnabled: row\.community\.chatEnabled,/.test(code7("src/app/api/terminal/board/route.ts")) &&
        /communityChatEnabled: api\.community\?\.chatEnabled !== false,/.test(code7("src/lib/terminal/source.ts")),
      "  └ the Terminal board answers it and the Terminal source maps it to communityChatEnabled (only an explicit false is off)"
    );
    const row = code7("src/components/launchpad/TerminalTokenRow.tsx");
    check(
      !/communityChatEnabled === false \? null/.test(row) && /const chatOff = entry\.communityChatEnabled === false;/.test(row),
      "TerminalTokenRow keeps the community chip for a chat-off token (every token has its communities entry)"
    );
    check(/chatOff \? \([\s\S]{0,900}Community page[\s\S]{0,400}without a community chat\./.test(row), "  └ and its card offers the community page, not a join into a room the rooms API refuses");
    {
      const { MAX_SNAPSHOT_LEAVES } = await import("../src/lib/marketing/constants");
      check(
        MAX_SNAPSHOT_LEAVES === 2048 && !/\b2,048\b|\b2_?048\b/.test(board) && /\{cut > 0 \? \([\s\S]{0,600}\{MAX_SNAPSHOT_LEAVES\.toLocaleString\(\)\}/.test(board),
        "the board's cut notice shows only when wallets were cut, and reads MAX_SNAPSHOT_LEAVES (2,048 — proof depth 11), never a typed number"
      );
    }

    // ── 7e. a ticket opened from the Terminal board reads the creator's chat choice ──
    // Fix pass, 2026-10-17 (the verification's one open gap). The board row
    // read `communityChatEnabled`, but a ticket opened from the board — the
    // rail's openTokenV2, the dock's TradeViewV2 — is built by
    // entryToTv2Token, which reads only `entry.launch.chatEnabled`, and
    // mapApiTokenToEntry built that launch without it: every ticket from the
    // board read chat ON and offered "Join community" into a room the rooms
    // API refuses (409 CHAT_DISABLED). EXECUTED end to end: a board row goes
    // through the real mapper, then the real entryToTv2Token body (lifted, the
    // demo fixture stubbed with a value that must never leak through), then
    // the view's own reading of the flag.
    {
      const { mapApiTokenToEntry } = await import("../src/lib/terminal/source");
      const tvSf = sf7("src/components/launchpad/entryToTv2Token.ts");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let tvFn: any = null;
      walk7(tvSf, (n) => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === "entryToTv2Token") tvFn = n;
      });
      check(tvFn !== null, "entryToTv2Token is found in its own module");
      // The body names one module-local helper, creatorHandleOf (sweep [14]
      // [100], 2026-11-17: the ticket's creator handle is the creator's
      // resolved @username, never the creator WALLET). Lifting the body alone
      // threw "creatorHandleOf is not defined", so the helper is lifted from
      // the SAME module and handed in beside the fixture — the real helper,
      // with the real isValidMintParam it imports, not a stub.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let handleFn: any = null;
      walk7(tvSf, (n) => {
        if (ts.isFunctionDeclaration(n) && n.name?.text === "creatorHandleOf") handleFn = n;
      });
      check(
        handleFn !== null && (tvFn ? /\bcreatorHandleOf\(r\)/.test(tvFn.body.getText(tvSf)) : false),
        "  └ and its creator handle comes from the module's own creatorHandleOf"
      );
      const handleOf = handleFn ? compile(["r", "isValidMintParam"], handleFn.body.getText(tvSf)) : null;
      const creatorHandleOf = (r: unknown) => (handleOf ? handleOf(r, isValidMintParam) : null);
      const FIXTURE = "the demo fixture's own value";
      const toTv2Lifted = tvFn ? compile(["entry", "TV2_DEMO_TOKEN", "creatorHandleOf"], tvFn.body.getText(tvSf)) : null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const toTv2 = toTv2Lifted ? (entry: any, fixture: any) => toTv2Lifted(entry, fixture, creatorHandleOf) : null;
      const view = code7("src/components/launchpad/tradeViewV2/tokenContext.tsx");
      check(/communityChat: l\.chatEnabled !== false,/.test(view), "  └ the trading view reads communityChat as `launch.chatEnabled !== false` (only the explicit opt-out is off)");
      const boardRow = (community: unknown) => ({
        mintAddress: SOL_MINT,
        chain: "solana" as const,
        symbol: "DOGE",
        name: "Doge",
        imageUrl: null,
        priceUsd: 0,
        marketCapUsd: 0,
        volumeUsd24h: 0,
        change24hPct: 0,
        holderCount: 0,
        createdAt: "2026-10-17T00:00:00Z",
        bondingCurvePct: null,
        graduated: false,
        creator: { handle: "kira", followers: 0, following: 0 },
        dev: { wallet: SOL_WALLET, migrated: false, soldAgoMinutes: null },
        holders: { top10Pct: 0, breakdown: [], proTraders: 0 },
        risk: { insiderPct: 0, snipers: 0, bundlePct: 0 },
        engagement: { hearts: 0, diamonds: 0, views: 0, retweets: 0, comments: 0 },
        features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false, pairUsdc: false },
        community,
      });
      const cases: [string, unknown, boolean | undefined, boolean][] = [
        ["chat off", { members: 3, chatEnabled: false }, false, false],
        ["chat on", { members: 3, chatEnabled: true }, true, true],
        ["a payload from before the column", { members: 3 }, undefined, true],
        ["no community", null, undefined, true],
      ];
      const wrong: string[] = [];
      for (const [label, community, wantLaunch, wantChat] of cases) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const entry = mapApiTokenToEntry(boardRow(community) as any);
          const tv2 = toTv2 ? toTv2(entry, { launch: { chatEnabled: FIXTURE }, creator: {} }) : null;
          const got = [entry.launch.chatEnabled, entry.communityChatEnabled, tv2?.launch?.chatEnabled, tv2?.launch?.chatEnabled !== false];
          const want = [wantLaunch, wantChat, wantLaunch, wantChat];
          if (JSON.stringify(got.map(String)) !== JSON.stringify(want.map(String))) wrong.push(`${label}: got ${got.map(String).join("/")}, want ${want.map(String).join("/")}`);
        } catch (e) {
          wrong.push(`${label}: threw ${(e as Error).message}`);
        }
      }
      check(
        wrong.length === 0,
        "  └ EXECUTED: a board row's chatEnabled rides onto entry.launch and through entryToTv2Token to the ticket — chat off reads off, on reads on, absent stays absent (on), and the demo fixture's value never leaks through",
        wrong.join("; ")
      );
      // The same lifted mapper, on the creator: a known @username wins, a
      // fixture/board handle is kept, a wallet-only creator (the creator
      // WALLET is what serializeForCard puts in `creator`) has no handle — the
      // view then shows the short address with no @, no Follow, no badge probe.
      {
        const who: string[] = [];
        const creatorCases: [string, Record<string, unknown>, string | null][] = [
          ["a board handle", {}, "kira"],
          ["a wallet-only creator", { creator: SOL_WALLET }, null],
          ["an anon creator", { creator: "anon" }, null],
          ["a resolved @username over the wallet", { creator: SOL_WALLET, creatorUsername: "e2ebot" }, "e2ebot"],
          ["a joined launch with no account", { creator: SOL_WALLET, creatorUsername: null }, null],
        ];
        for (const [label, over, want] of creatorCases) {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const entry = mapApiTokenToEntry(boardRow(null) as any);
            const e2 = { ...entry, launch: { ...entry.launch, ...over } };
            const tv2 = toTv2 ? toTv2(e2, { launch: {}, creator: { handle: "fixture", displayName: "fixture" } }) : null;
            const got = [tv2?.creator?.handle, tv2?.creator?.displayName, tv2?.creator?.wallet];
            const wantWallet = (over.creator as string | undefined) ?? entry.launch.creatorWallet ?? entry.launch.creator;
            const wanted = [want, want, entry.launch.creatorWallet ?? wantWallet];
            if (JSON.stringify(got.map(String)) !== JSON.stringify(wanted.map(String))) who.push(`${label}: got ${got.map(String).join("/")}, want ${wanted.map(String).join("/")}`);
          } catch (e) {
            who.push(`${label}: threw ${(e as Error).message}`);
          }
        }
        check(
          who.length === 0,
          "  └ EXECUTED: the ticket's creator handle is the resolved @username when known, the board's handle otherwise, and none for a wallet-only or anon creator (the wallet stays on creator.wallet; the fixture's handle never leaks)",
          who.join("; ")
        );
      }
      check(
        /\.\.\.\(row\.createdBy !== undefined[\s\S]{0,120}creatorUsername: row\.createdBy\?\.username \?\? null,[\s\S]{0,80}creatorAvatarUrl: row\.createdBy\?\.avatarUrl \?\? null,/.test(code7("src/lib/launchpad/serialize.ts")) &&
          ["src/app/api/launchpad/live/route.ts", "src/app/api/launchpad/[mint]/route.ts"].every((f) =>
            /createdBy:\s*\{\s*select:\s*\{\s*username:\s*true,\s*avatarUrl:\s*true\s*\}\s*\}/.test(code7(f))
          ),
        "  └ serializeForCard carries creatorUsername / creatorAvatarUrl when the read joined createdBy, and /live and /[mint] join it"
      );
    }
  }

  console.log("\n── 8. THE GATE IS SHOWN AT ITS CHAIN'S DECIMALS — 18 on Robinhood, 6 on Solana ──");
  {
    // Community.minHoldRaw carries no scale. /api/launchpad/evm/record stores a
    // Robinhood minimum at the ERC-20's 18 decimals, and both displays divided
    // it by Solana's 10^6: a 1,000-token minimum read "Hold ≥ 1000000.0B" on
    // the Terminal row's Communities hover card and "Hold ≥
    // 1,000,000,000,000,000" on the room's lock — 10^12 too large. EXECUTED:
    // the real mapper, the row's own formatter and the room's own `gateDecimals`
    // and `requirement` expressions (lifted from their components through the
    // compiler, since none is exported), and the shared formatter. The board
    // route's serialization of the column is pinned by text and replayed. The
    // old divisor is run first, so this section proves it would have caught
    // the defect.
    const { mapApiTokenToEntry } = await import("../src/lib/terminal/source");
    const fmt = await import("../src/lib/communities/format");
    const code8 = (rel: string) => stripComments(fs.readFileSync(path.join(GATE_ROOT, rel), "utf8"), rel);

    // The row's formatter, lifted through the compiler.
    const ROW = "src/components/launchpad/TerminalTokenRow.tsx";
    const rowSf = ts.createSourceFile(ROW, fs.readFileSync(path.join(GATE_ROOT, ROW), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let fmtFn: any = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk8 = (n: any): void => {
      if (ts.isFunctionDeclaration(n) && n.name?.text === "fmtCompact") fmtFn = n;
      ts.forEachChild(n, walk8);
    };
    walk8(rowSf);
    check(fmtFn !== null, `${ROW}: fmtCompact is found`);
    const fmtCompact: (n: number) => string = fmtFn
      ? new Function(`${ts.transpile(`function __lifted(n) {\n${fmtFn.body.getText(rowSf)}\n}`, { target: ts.ScriptTarget.ES2020 })}\nreturn __lifted;`)()
      : () => "";
    const rowCode = code8(ROW);
    check(
      /`Hold ≥ \$\{fmtCompact\(entry\.communityMinHold\)\} \$\$\{launch\.ticker\} to join the chat\.`/.test(rowCode),
      "  └ the hover card renders `Hold ≥ ${fmtCompact(entry.communityMinHold)} $${launch.ticker} to join the chat.` (so the lifted formatter IS the render)"
    );
    check(
      /minHold: Number\(row\.community\.minHoldRaw\),/.test(code8("src/app/api/terminal/board/route.ts")),
      "  └ /api/terminal/board serializes `minHold: Number(row.community.minHoldRaw)` (the input this section feeds the mapper)"
    );

    const RH_RAW = 1000n * 10n ** 18n; // 1,000 tokens, as evm/record stores it
    const SOL_RAW = 1000n * 10n ** 6n; // 1,000 tokens, as the Solana metadata route stores it
    const terminalText = (n: number) => `Hold ≥ ${fmtCompact(n)} $DOGE to join the chat.`;

    // The old divisor really does inflate a Robinhood gate 10^12.
    const old = fmt.rawToTokenAmount(RH_RAW, fmt.COMMUNITY_TOKEN_DECIMALS);
    check(
      old === 1e15 && terminalText(old) === "Hold ≥ 1000000.0B $DOGE to join the chat.",
      `the old path (Solana's 6 decimals on a Robinhood gate) reads "${terminalText(old)}" — the defect this section exists for`
    );

    const boardRow8 = (chain: "solana" | "robinhood", mintAddress: string, minHoldRaw: bigint) => ({
      mintAddress,
      chain,
      symbol: "DOGE",
      name: "Doge",
      imageUrl: null,
      priceUsd: 0,
      marketCapUsd: 0,
      volumeUsd24h: 0,
      change24hPct: 0,
      holderCount: 0,
      createdAt: "2026-11-03T00:00:00Z",
      bondingCurvePct: null,
      graduated: false,
      creator: { handle: "kira", followers: 0, following: 0 },
      dev: { wallet: chain === "robinhood" ? EVM_WALLET : SOL_WALLET, migrated: false, soldAgoMinutes: null },
      holders: { top10Pct: 0, breakdown: [], proTraders: 0 },
      risk: { insiderPct: 0, snipers: 0, bundlePct: 0 },
      engagement: { hearts: 0, diamonds: 0, views: 0, retweets: 0, comments: 0 },
      features: { gold: false, bigRed: false, goldenHour: false, tokenizedAgent: false, marketing: false, pairUsdc: false },
      // Exactly what /api/terminal/board puts on the wire for this column.
      community: { members: 3, minHold: Number(minHoldRaw), chatEnabled: true, gated: true },
    });
    for (const [chain, mint, raw] of [
      ["robinhood", EVM_MINT, RH_RAW],
      ["solana", SOL_MINT, SOL_RAW],
    ] as const) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const entry = mapApiTokenToEntry(boardRow8(chain, mint, raw) as any);
      const text = terminalText(entry.communityMinHold);
      check(
        entry.communityMinHold === 1000 && text === "Hold ≥ 1.0K $DOGE to join the chat." && !/B \$/.test(text),
        `EXECUTED: a ${chain} minHold of 1,000 tokens reaches the Terminal hover card as "${text}"`,
        `communityMinHold ${entry.communityMinHold}; want 1000 and "Hold ≥ 1.0K $DOGE to join the chat."`
      );
    }

    // The room: lift CommunityPage's own `gateDecimals` and `requirement`
    // initializers and run them, so the expression checked is the one the lock
    // renders.
    const PAGE = "src/components/communities/CommunityPage.tsx";
    const page = code8(PAGE);
    const pageSf = ts.createSourceFile(PAGE, fs.readFileSync(path.join(GATE_ROOT, PAGE), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const inits = new Map<string, string>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walkPage = (n: any): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && ["gateDecimals", "requirement"].includes(n.name.text) && n.initializer) {
        inits.set(n.name.text, n.initializer.getText(pageSf));
      }
      ts.forEachChild(n, walkPage);
    };
    walkPage(pageSf);
    check(inits.has("gateDecimals") && inits.has("requirement"), `${PAGE}: the lock's \`gateDecimals\` and \`requirement\` are found`);
    check(/title=\{`\$\{requirement\} · \$\{gateMint\}`\}/.test(page), "  └ and the lock's title renders `requirement`");
    check(!/formatTokenAmount\(minHoldRaw\)/.test(page), "  └ and no call formats minHoldRaw without decimals");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lift = (params: string[], expr: string): ((...a: any[]) => any) =>
      new Function(`${ts.transpile(`function __lifted(${params.join(", ")}) {\nreturn (${expr});\n}`, { target: ts.ScriptTarget.ES2020 })}\nreturn __lifted;`)();
    for (const [chain, mint, raw] of [
      ["robinhood", EVM_MINT, RH_RAW],
      ["solana", SOL_MINT, SOL_RAW],
    ] as const) {
      const want = `Hold ≥ ${(1000).toLocaleString()} $DOGE`;
      let shown = "";
      try {
        const decimals = lift(["communityTokenDecimals", "isEvmMintParam", "gateMint"], inits.get("gateDecimals") ?? "undefined")(
          fmt.communityTokenDecimals,
          isEvmMintParam,
          mint
        );
        shown = lift(["hasThreshold", "formatTokenAmount", "minHoldRaw", "gateDecimals", "ticker"], inits.get("requirement") ?? "undefined")(
          true,
          fmt.formatTokenAmount,
          raw.toString(),
          decimals,
          "DOGE"
        );
      } catch (e) {
        shown = `threw ${(e as Error).message}`;
      }
      check(shown === want, `EXECUTED: a ${chain} minHoldRaw of 1,000 tokens reaches the room's lock as "${shown}"`, `want "${want}"`);
    }
    // Exact, in the viewer's locale, and never rounded across a threshold, on
    // both scales. The expected strings are the locale's own formatting of the
    // exact decimal, so this holds on any machine.
    const localized = (s: string, d: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: d }).format(s as unknown as number);
    const exact: [string, number, string][] = [
      ["999999", 6, localized("0.999999", 6)],
      ["100000000000000000", 18, localized("0.1", 18)],
      ["1", 18, localized("0.000000000000000001", 18)],
      ["999999999999999999999", 18, localized("999.999999999999999999", 18)],
    ];
    const inexact = exact.filter(([raw, d, want]) => fmt.formatTokenAmount(raw, d) !== want);
    check(
      inexact.length === 0 && fmt.formatTokenAmount("999999999999999999999", 18) !== (1000).toLocaleString(),
      "formatTokenAmount is exact: 0.999999 stays 0.999999 at 6 decimals; 0.1, one base unit, and one base unit under a 1,000-token gate (which a Number rounds to 1,000) print exactly at 18",
      inexact.map(([raw, d, want]) => `${raw}@${d}: got "${fmt.formatTokenAmount(raw, d)}", want "${want}"`).join("; ")
    );

    // The write side and the read side agree on Robinhood's scale.
    const form = code8("src/components/launchpad/LaunchCreateInline.tsx");
    const formDecimals = /const EVM_LAUNCH_TOKEN_DECIMALS = (\d+);/.exec(form)?.[1];
    check(
      formDecimals === String(fmt.EVM_COMMUNITY_TOKEN_DECIMALS) && fmt.communityTokenDecimals("solana") === fmt.COMMUNITY_TOKEN_DECIMALS,
      `the create form stores a Robinhood gate at ${formDecimals ?? "?"} decimals and the displays read it at ${fmt.EVM_COMMUNITY_TOKEN_DECIMALS}; Solana reads at ${fmt.COMMUNITY_TOKEN_DECIMALS}`
    );
  }

}

main()
  .then(() => {
    console.log(
      failures === 0
        ? "\nThe gate branches on chain, refuses a wallet from the wrong one, opens only for an ungated community, and a chat-off community has no room; every pre-launch surface offers the claim to its recipients only and says what the chain counts; the gate is shown at its own chain's decimals.\n"
        : `\n${failures} check(s) FAILED.\n`
    );
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
