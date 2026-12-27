/**
 * Phase 2 gate — the Robinhood NFT path's invariants, asserted mechanically.
 *
 * ── WHAT THIS PROVES, AND WHAT IT CANNOT ──
 * It proves the SHAPE of the path: that the adapter reports the right
 * capabilities for each chain, that compression is refused off-Solana at every
 * layer that can refuse it, that the trait engine has no chain branch to get
 * wrong, and that the create flow reads readiness rather than a hardcoded list.
 *
 * It cannot prove a mint works, because that needs a deployed ERC-721 and a
 * funded wallet on 4663. Those are blocked on an operator. Everything this file
 * asserts is checkable from source, and is asserted here precisely so "the
 * Robinhood NFT path works" stops being a claim and starts being a check.
 *
 * ⚠️ RUN IT THROUGH THE SUITE, NOT DIRECTLY. This file imports
 * ../src/lib/mint/adapter, whose first line is `import "server-only"` — a
 * package that resolves to a throwing module under the default (browser)
 * condition. `npx tsx scripts/verify-robinhood-nft.ts` from a shell therefore
 * dies before the first check runs. The header used to document exactly that
 * invocation.
 *
 *   npm run verify:all          # the supported path (sets the react-server condition)
 *   npm run verify:robinhood-nft
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { adapterFor, adapterReadiness, logReadinessRefusal } from "../src/lib/mint/adapter";
import { evmNftCanonicalOrigin } from "../src/lib/evm/nft/evmNftReadiness";
import {
  isEvmMintChain,
  MINT_CHAINS,
  mintChainLabel,
  toMintChain,
  toSigmaChain,
} from "../src/lib/mint/chains";

// ONE stripper for every gate. See scripts/lib/strip-comments.mjs for what the
// two-line regex this file used to carry actually did to a source with `/*`
// inside a line comment.
import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

let failures = 0;
function check(ok: boolean, msg: string, detail?: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}

console.log("\n── 1. The chain registry knows Robinhood as an EVM mint chain ──");
check(MINT_CHAINS.includes("ROBINHOOD"), "ROBINHOOD is a MintChain");
check(isEvmMintChain("ROBINHOOD"), "ROBINHOOD routes through the EVM adapter");
check(toSigmaChain("ROBINHOOD") === "robinhood", "MintChain -> SigmaChain slug is 'robinhood'");
check(toMintChain("robinhood") === "ROBINHOOD", "SigmaChain -> MintChain round-trips");
check(
  toMintChain("base") === null && toMintChain("bsc") === null && toMintChain("hyperevm") === null,
  "base / bsc / hyperevm have no mint adapter, and say so with null"
);
check(mintChainLabel("ROBINHOOD") === "Robinhood Chain", `label is "${mintChainLabel("ROBINHOOD")}"`);

console.log("\n── 2. The adapter reports three capabilities, not one boolean ──");
const rh = adapterFor("ROBINHOOD").capabilities();
check(rh.read.ready, "ROBINHOOD reads are LIVE (an RPC is configured)");
// ⚠️ CHANGED DELIBERATELY 2026-11-10 (the EVM NFT mint,
// docs/evm-nft-mint-2026-11-10.md). This pinned "ROBINHOOD deploy is refused
// (needs a funded operator key)" and a refusal naming `deploy:evm:nft`. That
// was true while the only EVM deploy path was the operator script. The
// creator now deploys SigmaBasicNFT from their own embedded wallet, and the
// one thing a deployment needs to OFFER it is Sigma's EVM treasury
// (NEXT_PUBLIC_PLATFORM_TREASURY_EVM — the contract's immutable `treasury`).
// So the verdict must FOLLOW that variable, both ways, for both EVM chains —
// and the refusal must name it, the same way the Solana refusal names
// SOLANA_RPC_URL.
//
// ⚠️ CHANGED DELIBERATELY 2026-11-15 (review of the EVM NFT mint, launch
// blocker). Deploy readiness now follows TWO variables, not one: the treasury
// AND a usable public app origin (NEXT_PUBLIC_APP_URL). The origin is written
// into the contract's baseURI, which the app cannot change afterwards, and it
// used to fall back to the request's own host — so a preview URL or
// http://localhost:3000 could be baked into a collection for good. A
// deployment without a usable origin now does not offer the deploy at all.
// The ambient verdict below is `treasury && origin`; the matrix after it
// EXECUTES the origin rule against stated values, so "usable" is pinned as a
// truth table and not as whatever the function happens to return.
const evmTreasurySet = (() => {
  const v = process.env.NEXT_PUBLIC_PLATFORM_TREASURY_EVM?.trim() ?? "";
  return /^0x[0-9a-fA-F]{40}$/.test(v) && !/^0x0{40}$/.test(v);
})();
const evmOriginUsable = evmNftCanonicalOrigin() !== null;
const evmDeployExpected = evmTreasurySet && evmOriginUsable;
for (const c of ["ROBINHOOD", "ETHEREUM"] as const) {
  const caps = adapterFor(c).capabilities();
  check(
    caps.deploy.ready === evmDeployExpected,
    evmDeployExpected
      ? `${c} deploy is READY (creator-signed SigmaBasicNFT; the treasury and a usable public app origin are both set)`
      : `${c} deploy is refused while ${evmTreasurySet ? "NEXT_PUBLIC_APP_URL is not a usable public https origin (no permanent metadata root)" : "NEXT_PUBLIC_PLATFORM_TREASURY_EVM is unset (no treasury to write into the contract)"}`
  );
  check(
    evmTreasurySet ||
      (loggedFor(c, caps.deploy).includes("NEXT_PUBLIC_PLATFORM_TREASURY_EVM") &&
        (caps.deploy as { reason?: string }).reason?.includes("NEXT_PUBLIC_PLATFORM_TREASURY_EVM") === false),
    `${c}: and the refusal, when there is one, names NEXT_PUBLIC_PLATFORM_TREASURY_EVM in the server log (not in the viewer reason)`
  );
  check(
    adapterFor(c).readiness().ready === caps.deploy.ready,
    `${c}: readiness() (what POST /api/collections gates on) agrees with the deploy capability`
  );
}
check(!rh.mint.ready, "ROBINHOOD server-side mint is refused (the buyer signs, in their browser)");

// ── 2a. The origin rule, executed (2026-11-15) ──
// Each row sets the variables, asks the adapter, and puts them back. A valid
// treasury is supplied so the origin is the only thing being judged — except
// the last row, which proves the treasury still refuses on its own.
{
  const GATE_TREASURY = "0x00000000000000000000000000000000000000A1";
  const KEYS = ["NEXT_PUBLIC_PLATFORM_TREASURY_EVM", "NEXT_PUBLIC_APP_URL", "VERCEL_URL", "VERCEL_BRANCH_URL"] as const;
  type Env = Partial<Record<(typeof KEYS)[number], string>>;
  const withEnv = <T,>(env: Env, fn: () => T): T => {
    const saved = KEYS.map((k) => [k, process.env[k]] as const);
    for (const k of KEYS) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    try {
      return fn();
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
  const verdict = (env: Env) =>
    withEnv(env, () => {
      const out = (["ROBINHOOD", "ETHEREUM"] as const).map((c) => {
        const a = adapterFor(c);
        const d = a.capabilities().deploy;
        return { ready: d.ready, agrees: a.readiness().ready === d.ready, reason: d.ready ? "" : d.reason, log: loggedFor(c, d) };
      });
      return out;
    });
  const usable: [string, Env][] = [
    ["a public https origin", { NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example" }],
    ["the same with a trailing slash", { NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example/" }],
    [
      "a STABLE alias on the hosting platform, while this build's own host is something else",
      { NEXT_PUBLIC_APP_URL: "https://sigma-gate-team.vercel.app", VERCEL_URL: "sigma-gate-a1b2c3d4e-team.vercel.app" },
    ],
  ];
  for (const [what, env] of usable) {
    const v = verdict({ NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_TREASURY, ...env });
    check(v.every((x) => x.ready && x.agrees), `origin rule: ${what} → the EVM deploy is OFFERED on both chains`, JSON.stringify(v));
  }
  const unusable: [string, Env][] = [
    ["unset", {}],
    ["the development default http://localhost:3000", { NEXT_PUBLIC_APP_URL: "http://localhost:3000" }],
    ["plain http on a public name", { NEXT_PUBLIC_APP_URL: "http://app.sigma-gate.example" }],
    ["https://localhost", { NEXT_PUBLIC_APP_URL: "https://localhost:3000" }],
    ["https://127.0.0.1", { NEXT_PUBLIC_APP_URL: "https://127.0.0.1:3000" }],
    ["a .local host", { NEXT_PUBLIC_APP_URL: "https://sigma-gate.local" }],
    ["an origin with a path after it", { NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example/app" }],
    [
      "this build's own per-deployment host",
      { NEXT_PUBLIC_APP_URL: "https://sigma-gate-a1b2c3d4e-team.vercel.app", VERCEL_URL: "sigma-gate-a1b2c3d4e-team.vercel.app" },
    ],
    [
      "this build's own per-branch host",
      { NEXT_PUBLIC_APP_URL: "https://sigma-gate-preview-team.vercel.app", VERCEL_BRANCH_URL: "sigma-gate-preview-team.vercel.app" },
    ],
    ["a -git- branch alias", { NEXT_PUBLIC_APP_URL: "https://sigma-gate-git-feature-team.vercel.app" }],
  ];
  for (const [what, env] of unusable) {
    const v = verdict({ NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_TREASURY, ...env });
    check(
      v.every((x) => !x.ready && x.agrees),
      `origin rule: ${what} → the EVM deploy is REFUSED on both chains (readiness() agrees)`,
      JSON.stringify(v.map((x) => x.ready))
    );
    check(
      v.every((x) => x.log.includes("NEXT_PUBLIC_APP_URL") && !x.reason.includes("NEXT_PUBLIC_APP_URL") && !/https?:|localhost|vercel/i.test(x.reason)),
      `  …the server log names NEXT_PUBLIC_APP_URL; the viewer reason names neither the variable nor a host`,
      JSON.stringify(v.map((x) => ({ reason: x.reason, log: x.log.slice(0, 80) })))
    );
  }
  {
    const v = verdict({ NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example" });
    check(
      v.every((x) => !x.ready && x.log.includes("NEXT_PUBLIC_PLATFORM_TREASURY_EVM") && !x.log.includes("NEXT_PUBLIC_APP_URL")),
      "origin rule: a usable origin does not stand in for the treasury — unset, it still refuses, and the log names the treasury",
      JSON.stringify(v.map((x) => x.ready))
    );
  }
  const reasons = new Set(
    [verdict({ NEXT_PUBLIC_APP_URL: "https://app.sigma-gate.example" })[0].reason, verdict({ NEXT_PUBLIC_PLATFORM_TREASURY_EVM: GATE_TREASURY })[0].reason]
  );
  check(reasons.size === 2, "the treasury refusal and the origin refusal are DIFFERENT sentences (the log is keyed on the sentence)");
}

// ── 2b. No EVM NFT code path reads the request for the baseURI (2026-11-15) ──
// Readiness refusing is half of it; the other half is that nothing can hand a
// request's origin to the constructor arguments, and that /evm/confirm records
// only a deploy whose baseURI() is the exact string the server would write.
{
  const server = stripComments(read("src/lib/evm/nft/evmNftServer.ts"));
  const readiness = stripComments(read("src/lib/evm/nft/evmNftReadiness.ts"));
  const confirm = stripComments(read("src/app/api/collections/[id]/evm/confirm/route.ts"));
  const deployArgs = stripComments(read("src/app/api/collections/[id]/evm/deploy-args/route.ts"));
  const create = stripComments(read("src/app/api/collections/route.ts"));
  check(
    /const origin = evmNftCanonicalOrigin\(\);\s*if \(!origin\) throw new Error\(/.test(server) &&
      /baseURI: baseUriFor\(origin, row\.id\),/.test(server),
    "buildDeployArgs takes the metadata root from evmNftCanonicalOrigin() itself, and throws when there is none"
  );
  check(
    /export async function buildDeployArgs\(\s*row: DeployRow,\s*creator: `0x\$\{string\}`\s*\): Promise/.test(server) &&
      /export async function buildEvmDeployOffer\(\s*row: DeployRow,\s*chain: EvmMintChain,\s*creator: `0x\$\{string\}`\s*\): Promise/.test(server),
    "and neither builder HAS an origin parameter a route could fill from a request"
  );
  const REQUEST_ORIGIN = /\breq(?:uest)?\.url\b|\breq(?:uest)?\.headers\b|x-forwarded-host|\bheaders\(\)|\bappOrigin|canonicalOriginFor|baseUriPatternFor/;
  for (const [name, src] of [
    ["src/lib/evm/nft/evmNftServer.ts", server],
    ["src/lib/evm/nft/evmNftReadiness.ts", readiness],
    ["src/app/api/collections/[id]/evm/confirm/route.ts", confirm],
    ["src/app/api/collections/[id]/evm/deploy-args/route.ts", deployArgs],
  ] as const) {
    check(
      src.length > 0 && !REQUEST_ORIGIN.test(src),
      `${name} reads no request URL, host header or request-following origin helper`,
      (REQUEST_ORIGIN.exec(src) ?? [""])[0]
    );
  }
  // POST /api/collections legitimately reads req.url in its GET (the board's
  // query string), so it is pinned on the CALL instead: three arguments, none
  // of them the request.
  {
    const at = create.indexOf("buildEvmDeployOffer(");
    const call = at >= 0 ? create.slice(at, create.indexOf(");", at)) : "";
    check(
      call.length > 0 && !/\breq\b|origin/i.test(call) && /chainToStore,\s*evmCreator\s*$/.test(call) && !/canonicalOriginFor/.test(create),
      "POST /api/collections builds the offer from the row, the chain and the creator — no origin argument",
      call.replace(/\s+/g, " ").slice(0, 200)
    );
  }
  check(
    /buildEvmDeployOffer\(c, c\.chain, creator\)/.test(deployArgs),
    "/evm/deploy-args does the same"
  );
  check(
    /const origin = evmNftCanonicalOrigin\(\);\s*if \(!origin\) \{[^}]*return NextResponse\.json\(/.test(confirm) &&
      /baseURI: baseUriFor\(origin, c\.id\),/.test(confirm) &&
      !/RegExp|baseURI: \//.test(confirm),
    "/evm/confirm compares baseURI() to the EXACT baseUriFor(canonical origin, id) — no any-host pattern — and refuses with no origin"
  );
  check(
    /logReadinessRefusal\("collections\/evm\/deploy-args", c\.chain, ready\);\s*return NextResponse\.json\(\{ error: "CHAIN_NOT_READY", message: ready\.reason \}, \{ status: 409 \}\);/.test(
      deployArgs
    ),
    "/evm/deploy-args logs a readiness refusal before its 409, like POST /api/collections"
  );
}

// ── 2c. The deploy and the mint are never sponsored; a remembered hash is
//        forgotten only on a definite not-found (2026-11-15) ──
{
  const hook = stripComments(read("src/lib/evm/nft/useEvmNftCollection.ts"));
  // The verifier only records a plain CREATE sent by the creator
  // (evmNftVerify.ts), and a sponsored send is relayed. With the app-wide
  // switch on, every deploy would be refused as permanent.
  check(
    /sendAndWait\(chainId, \{ data, value: 0n \}, false, \(h\) =>/.test(hook),
    "the contract-creation send passes a literal `sponsor: false`"
  );
  check(
    /sendAndWait\(chainId, \{ to: args\.contract, data, value: price \* BigInt\(count\) \}, false, \(h\) =>/.test(hook),
    "and so does the mint send, which pays the price once for each token"
  );
  check(
    /functionName: "mint", args: \[BigInt\(count\)\]/.test(hook),
    "the mint asks for as many tokens as it pays for"
  );
  {
    const sends = (hook.match(/\bsendAndWait\(/g) ?? []).length;
    const claimAt = hook.indexOf("const claimProceeds = useCallback(");
    const flagUses = [...hook.matchAll(/evmSponsorshipEnabled\(\)/g)].map((m) => m.index ?? -1);
    check(
      sends === 4 && claimAt > 0 && flagUses.length === 2 && flagUses.every((i) => i > claimAt),
      "the sponsorship switch is read only inside claimProceeds (2 of the 4 sends) — never by the deploy or the mint",
      `sends ${sends}, switch reads at ${flagUses.join(",")}, claimProceeds at ${claimAt}`
    );
    check(
      /sponsor: boolean,/.test(hook) && /\bsponsor,\s*\}\);/.test(hook) && !/sponsor: evmSponsorshipEnabled\(\)/.test(hook),
      "and sendAndWait forwards exactly the flag its caller stated"
    );
  }
  const verify = stripComments(read("src/lib/evm/nft/evmNftVerify.ts"));
  check(
    /export function isNotFound\(/.test(verify) && /const \{ isNotFound \} = await import\("\.\/evmNftVerify"\);/.test(hook),
    "settlePending uses the server's own not-found test (evmNftVerify.ts isNotFound)"
  );
  {
    const at = hook.indexOf("const settlePending = useCallback(");
    const body = at >= 0 ? hook.slice(at, hook.indexOf("const deployCollection = useCallback(", at)) : "";
    const guarded = (body.match(/catch \(e\) \{\s*if \(!isNotFound\(e\)\) throw couldNotCheck\(e\);/g) ?? []).length;
    check(
      guarded === 2 && !/catch \{/.test(body.slice(0, body.indexOf("waitLanded("))),
      "both reads rethrow anything that is not a definite not-found — a failed read keeps the remembered hash",
      `guarded catches: ${guarded}`
    );
    check(
      /if \(!known && Date\.now\(\) - \(p\.at \?\? 0\) > DROPPED_AFTER_MS\) return "gone";/.test(body) &&
        /new EvmNftError\(\s*"TX_PENDING",/.test(body),
      'and "gone" still needs the hash to be unknown past the drop window; a failed check is TX_PENDING'
    );
  }
}
// 2026-11-12, founder: no raw internals reach the client. `reason` is served
// to the browser (GET /api/mint/chains, POST /api/collections), so it is now
// viewer copy; the command that fixes the refusal is named in the SERVER LOG
// by logReadinessRefusal(). This used to pin `reason.includes("deploy:evm:nft")`;
// since the EVM NFT mint (2026-11-10) the EVM refusal follows the treasury
// variable instead, and §2 pins THAT name in the log, not in the reason.
// verify-viewer-copy §H pins the viewer side.
function loggedFor(chain: "ROBINHOOD" | "ETHEREUM" | "SOLANA", r: Parameters<typeof logReadinessRefusal>[2]): string {
  const lines: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    logReadinessRefusal("verify-robinhood-nft", chain, r);
  } finally {
    console.warn = warn;
  }
  return lines.join("\n");
}
// ── 2d. The price a deploy is recorded at, and the counter (2026-11-15) ──
{
  const server = stripComments(read("src/lib/evm/nft/evmNftServer.ts"));
  const confirm = stripComments(read("src/app/api/collections/[id]/evm/confirm/route.ts"));
  const mints = stripComments(read("src/app/api/collections/[id]/evm/mints/route.ts"));
  const create = stripComments(read("src/app/api/collections/route.ts"));
  // The signed offer made the server's own price recordable "at any age",
  // which also made an OLD offer's price recordable. It is bounded at the
  // deploy's block time; past it the live tolerance decides.
  check(
    /export const EVM_OFFER_MAX_AGE_MS = 15 \* 60 \* 1000;/.test(server) &&
      /if \(deployedAtMs === null \|\| !Number\.isFinite\(deployedAtMs\)\) return false;/.test(server) &&
      /return age >= -EVM_OFFER_CLOCK_SKEW_MS && age <= EVM_OFFER_MAX_AGE_MS;/.test(server),
    "a signed offer is fresh only within 15 minutes of its issue, and never when the deploy's time is unknown"
  );
  check(
    /client\.getBlock\(\{ blockNumber: v\.blockNumber \}\)/.test(confirm) &&
      /const offerMatches =\s*offer !== null &&\s*evmOfferFreshAt\(offer, deployedAtMs\) &&/.test(confirm) &&
      /if \(!offerMatches && !weiWithinTolerance\(v\.onChain\.mintPriceWei, quoteWei\)\)/.test(confirm),
    "/evm/confirm accepts the signed price only for a deploy made while the offer was fresh; otherwise the live tolerance decides"
  );
  check(
    /updateMany\(\{ where: \{ id, minted: \{ lt: target \} \}, data: \{ minted: target \} \}\)/.test(mints) &&
      !/data: \{ minted: Math\.min\(/.test(mints),
    "/evm/mints only ever RAISES Collection.minted to the contract's count"
  );
  {
    // ⚠️ CHANGED DELIBERATELY 2026-12-19 (M3). This pinned the counter being
    // raised before a MULTI_MINT_UNRECORDABLE refusal. That refusal is gone: a
    // transaction that minted several tokens is recorded, one row per token,
    // in ONE database transaction, and only the lowest token's row carries the
    // hash (Mint.txHash is unique; the other rows hold null). No size of
    // transaction is turned away. What the old check promised still holds for
    // the refusals that remain: a multi-token post that is turned away has the
    // counter raised first. So has one whose write fails (M3 fix): its rows
    // and its own counter write are rolled back together, and the tokens are
    // on chain all the same.
    check(
      !mints.includes("MULTI_MINT_UNRECORDABLE") && !/\b(?:mints|rest)\.length\s*(?:[<>]=?|[!=]==?)\s*[1-9]/.test(mints),
      "/evm/mints refuses no transaction for how many tokens it minted"
    );
    const txAt = mints.indexOf("prisma.$transaction(");
    const writes = [...mints.matchAll(/\b(\w+)\.mint\.(?:create|createMany)\(/g)];
    check(
      txAt > 0 &&
        writes.length === 2 &&
        writes.every((w) => w[1] === "db" && (w.index ?? 0) > txAt) &&
        /db\.mint\.create\(\{ data: rowFor\(first, txHash\), select: \{ id: true \} \}\)/.test(mints) &&
        /db\.mint\.createMany\(\{ data: rest\.slice\(i, i \+ INSERT_CHUNK\)\.map\(\(m\) => rowFor\(m, null\)\) \}\)/.test(mints) &&
        !/skipDuplicates/.test(mints),
      "every token of a transaction is a row written inside one database transaction: the hash on the lowest token's row, null on the rest, none skipped",
      `mint writes found: ${writes.map((w) => w[0]).join(" ")}`
    );
    check(
      /if \(rest\.length === 0 \|\| totalMinted === null\) return;\s*await raiseMinted\(prisma, c\.id, totalMinted, c\.supply\)/.test(mints) &&
        /if \(notMine \|\| beyondSupply\) \{\s*await raiseBeforeRefusal\(\);/.test(mints) &&
        /await raiseBeforeRefusal\(\);\s*return NextResponse\.json\(\{ error: "ALREADY_RECORDED"/.test(mints) &&
        /write failed:"[^\n]*\n\s*await raiseBeforeRefusal\(\);\s*return NextResponse\.json\(\s*\{ error: "RECORD_FAILED"/.test(mints),
      "and a multi-token post that is refused, or whose write fails, still has the counter raised first"
    );
    const p2002 = mints.slice(mints.indexOf('if (code === "P2002")'));
    check(
      /twin && twin\.collectionId === c\.id/.test(p2002) && /alreadyRecorded: true/.test(p2002) && p2002.indexOf("alreadyRecorded: true") < p2002.indexOf('error: "ALREADY_RECORDED"'),
      "a duplicate post of the same transaction answers the idempotent 200, before the 409"
    );
  }
  check(
    /if \(usdMicro === null\) \{\s*return NextResponse\.json\(\s*\{ error: "PRICE_REQUIRED",[^}]*\},\s*\{ status: 400 \}/.test(create) &&
      !/priceWeiFromMicroUsd\(usdMicro \?\? 0n\)/.test(create),
    "POST /api/collections refuses an EVM chain with no USD price (a missing price is not a free mint)"
  );
}
// And the server-side deployCollection() stays a refusal: the server holds
// no key; the creator's wallet signs.
{
  const adapterSrc = stripComments(read("src/lib/mint/adapter.ts"));
  check(
    /readiness: \(\) => evmNftReady\(evmChain\)/.test(adapterSrc) &&
      /deploy: evmNftReady\(evmChain\)/.test(adapterSrc) &&
      /\.\.\.refuse\(EVM_SERVER_DEPLOY_REASON, EVM_MINT_REASON\)/.test(adapterSrc),
    "the EVM adapter reads evmNftReady() for deploy, and its server-side deploy/mint stay refusals"
  );
}
// 2026-11-09: Solana collections are created and minted CLIENT-SIDE through
// mpl-core (src/lib/solana/nftCore.ts) and verified by the server over
// SOLANA_RPC_URL, so the adapter reports deploy READY exactly when that RPC
// is configured — and refused, naming the RPC, when it is not. The old
// "no creator-drop tree" refusal is gone with the Bubblegum design.
const sol = adapterFor("SOLANA").capabilities();
const solRpc = !!process.env.SOLANA_RPC_URL?.trim();
check(
  sol.deploy.ready === solRpc,
  solRpc
    ? "SOLANA deploy is READY (client-signed mpl-core; SOLANA_RPC_URL set for the server's read-back)"
    : "SOLANA deploy is refused while SOLANA_RPC_URL is unset (the server could not verify a collection)"
);
check(
  solRpc ||
    (loggedFor("SOLANA", sol.deploy).includes("SOLANA_RPC_URL") &&
      (sol.deploy as { reason?: string }).reason?.includes("SOLANA_RPC_URL") === false),
  "and the refusal, when there is one, names SOLANA_RPC_URL in the server log (not in the viewer reason)"
);

console.log("\n── 3. adapterReadiness() has a consumer ──");
const rows = adapterReadiness();
check(rows.length === 3, `adapterReadiness returns ${rows.length} chains`);
// ⚠️ `typeof === "boolean"` IS TRUE OF `true`. The old pair asserted the row
// count and the FIELD TYPE, so hardcoding `deploy: true` in adapter.ts passed
// both — and §2 could not catch it either, because §2 asks the adapter directly
// and never compares the two. The readiness table is what the PICKER gates on,
// so it has to agree with the capability it claims to mirror.
for (const r of rows) {
  const live = adapterFor(r.chain).capabilities();
  check(
    r.capabilities.deploy === live.deploy.ready,
    `${r.chain}: the readiness row's deploy verdict MATCHES the adapter's own`,
    `row ${String(r.capabilities.deploy)} vs adapter ${String(live.deploy.ready)}`
  );
}
// And the table must not be uniformly true — a picker that enables everything
// is the failure this whole section exists to prevent.
// ⚠️ CHANGED DELIBERATELY 2026-11-10. This was an unconditional "at least
// one chain is NOT deployable". Since EVM deploy follows the EVM treasury
// variable (§2), a deployment with BOTH that and SOLANA_RPC_URL set is
// correctly deployable everywhere, and the old check would fail on correct
// config. The discrimination is now stated as what it is: unless every
// prerequisite is configured, at least one chain must be refused — and the
// per-chain verdicts above are already pinned to their variables.
// ⚠️ CHANGED DELIBERATELY 2026-11-15: "every prerequisite" now includes the
// usable app origin (§2), so the exemption reads evmDeployExpected.
check(
  rows.some((r) => r.capabilities.deploy === false) || (evmDeployExpected && solRpc),
  evmDeployExpected && solRpc
    ? "every chain is deployable, and that is because every prerequisite is configured"
    : "and at least one chain is NOT deployable, so the verdict discriminates"
);
// STRIPPED, like every sibling in this file, and bound to the CALL rather than
// the name: the route's own comment contains the literal "adapterReadiness", so
// deleting the import and hardcoding the rows left the raw substring matching.
const routeSrc = stripComments(read("src/app/api/mint/chains/route.ts"));
check(
  /adapterReadiness\(\)/.test(routeSrc),
  "GET /api/mint/chains CALLS adapterReadiness(), not merely mentions it"
);
check(
  /import \{[^}]*adapterReadiness[^}]*\} from/.test(routeSrc),
  "and imports it, so the call is the real one"
);
// ⚠️ AND RETURNS WHAT IT READ. Calling adapterReadiness() and then serialising
// a literal array is green under both checks above, and the picker would show
// a fixed set of chains no matter what the adapters say.
check(
  /NextResponse\.json\(\s*\{\s*chains,/.test(routeSrc),
  "and returns THAT value as `chains`, not a literal of its own"
);
const modalSrc = stripComments(read("src/components/collections/CreateCollectionModal.tsx"));
check(modalSrc.includes("/api/mint/chains"), "CreateCollectionModal consumes that route");
// ⚠️ TIED TO THE `disabled` BINDING, not merely present. The bare substring
// passed with the expression renamed to `dimmed` and used only for opacity —
// the chain then LOOKS unavailable and is still clickable.
// ⚠️ ONE STRICTER FORM IS ADMITTED (e2e sweep 2026-11-17): a Diamonds-priced
// drop has no on-chain mint leg (the server 400s DIAMONDS_NOT_ON_CHAIN), so the
// modal also disables every chain while the price is in Diamonds. That form
// can only disable MORE chains, never fewer — the deployable-set term is still
// required verbatim in both, and `isSol` must stay the SOL-currency test.
check(
  /const disabled = c !== null && (?:!deployableChains\.has\(c\)|\(!isSol \|\| !deployableChains\.has\(c\)\));/.test(
    modalSrc
  ),
  "the picker's `disabled` IS derived from the server's deployable set"
);
check(
  !/\(!isSol \|\|/.test(modalSrc) || /const isSol = currency === "SOL";/.test(modalSrc),
  "and the Diamonds term, when present, reads the SOL-currency flag, not a constant"
);
check(
  /disabled=\{disabled\}/.test(modalSrc),
  "and that binding reaches the control's disabled prop, not just its styling"
);
// ⚠️ THE POSITIVE HALF. This was a bare negative — satisfied by a file with no
// reason rendering at all, which is the outcome it exists to prevent. Deleting
// the whole `{unavailable.length > 0 && …}` block left it green while every
// greyed-out chain lost its explanation. The same "an EMPTY FILE passes" defect
// §5 documents below; only one of the two was fixed at the time.
check(
  /\{unavailable\.map\(\(u\) =>/.test(modalSrc),
  "the picker renders each unavailable chain's reason as text"
);
check(
  !modalSrc.includes('title={disabled ? reasonFor(c)'),
  "and not as a title on a disabled button (which never fires)"
);

console.log("\n── 4. Compressed NFTs are Solana-only, at every layer ──");
// UI
// ⚠️ AND THE GUARD ABOVE IT. The substring alone passed with the early return
// widened to `if (chain !== "SOLANA") return;`, which makes the forcing line
// unreachable for ROBINHOOD/ETHEREUM — the exact chains it exists for.
// ⚠️ THROUGH THE DEPENDENCY ARRAY. The regex stopped at the setter, so
// changing the deps to `[]` made the effect run once on mount — the forcing
// never re-fires when the user picks a chain, and the check stayed green while
// a Robinhood collection kept compressed=true.
check(
  /if \(chain === null\) return;\s*setCompressed\(chain === "SOLANA"\);\s*\}, \[chain\]\);/.test(
    modalSrc
  ),
  "modal FORCES the compressed STATE off-Solana, re-running when the chain changes"
);
// API
const apiSrc = stripComments(read("src/app/api/collections/route.ts"));
// ⚠️ THE REFUSAL, NOT THE CONDITION. The substring is exactly the `if`
// predicate and stops at its closing paren, so replacing the body with a
// console.warn left it green while the request went through.
// ⚠️ AND NOTHING MAY SIT BETWEEN THE GUARD AND ITS RETURN. My first version
// spanned `[\s\S]{0,400}?` from the `if` to the `return`, which happily crossed
// a closing brace — so wrapping the return in a second `if (false) { … }` while
// the original block only warned still matched. `[^}]*` keeps the return inside
// the block it belongs to.
check(
  /if \(body\.compressed && body\.chain && body\.chain !== "SOLANA"\) \{[^}]*return NextResponse\.json\([\s\S]{0,300}?"COMPRESSION_UNSUPPORTED"[\s\S]{0,300}?status: 400/.test(
    apiSrc
  ),
  "POST /api/collections REFUSES compressed on a non-Solana chain — 400 is the FIRST thing that block does"
);
check(
  apiSrc.includes("compressed: z.boolean().default(true)"),
  "compressed DEFAULTS true, so omitting it trips the guard rather than bypassing it"
);
// DB
// STRIPPED (SQL uses `--`), because commenting the DDL out is the ordinary way
// a blocking constraint gets disabled during a migration — and the raw read
// still matched every literal inside the comment.
const ddl = stripComments(read("prisma/sql/2026-08-30-compression-solana-only.sql"), ".sql");
check(
  /ALTER TABLE[\s\S]{0,400}?ADD CONSTRAINT[\s\S]{0,400}?CHECK/i.test(ddl),
  "a CHECK constraint is actually ADDED, not just described"
);
check(
  ddl.includes(`"chain" = 'SOLANA'`) && ddl.includes(`"compressed" = false`),
  "and it names the chain and the flag it constrains"
);
// Contract
// ⚠️ ANCHOR THE NEGATIVE. This was `!/compressed/` alone, against a file read
// with its OWN inline copy of the old two-line stripper. A purely negative check
// is satisfied by an EMPTY FILE — emptying SigmaNFTCollection.sol made no gate in
// the suite fail, so nothing was actually reading it. Assert the contract is
// there first, then that it has no compression surface.
const nftSol = stripComments(read("contracts/evm/SigmaNFTCollection.sol"), ".sol");
check(
  /contract SigmaNFTCollection is ERC721 \{/.test(nftSol) &&
    /function mint\(uint256 quantity\) external payable/.test(nftSol),
  "the ERC-721 is present and is the contract this section claims to check"
);
check(
  !/\bcompressed\b/i.test(nftSol),
  "and it exposes NO compression surface at all (a fourth place to get it wrong)"
);

console.log("\n── 5. The trait engine has no chain branch to get wrong ──");
for (const f of [
  "src/lib/mint/traits/generate.ts",
  "src/lib/mint/traits/render.ts",
  "src/lib/mint/traits/renderWorker.ts",
]) {
  // ⚠️ THE SHARED STRIPPER, LIKE EVERY OTHER READ IN THIS FILE. §5 was the one
  // call site still carrying its own two-line copy — and it ran the BLOCK pass
  // FIRST, which is the exact defect scripts/lib/strip-comments.mjs was written
  // to remove: a `//` line containing `/*` opens a phantom block that swallows
  // everything to the next `*/`, hiding live code from the grep below.
  const src = stripComments(read(f), f);
  // ⚠️ AND THE BARE WORD `chain`. The list named twelve alternatives and not the
  // one an ordinary chain branch is actually spelled with:
  // `function paletteFor(o: { chain: string }) { return o.chain === "sol" ? 0 : 1; }`
  // matched none of them.
  // ⚠️ AND THE POSITIVE ANCHOR. Every check in this loop is a NEGATION, so a
  // gutted or emptied file passes all of them — the strongest possible pass for
  // the weakest possible file.
  check(
    /export (async )?function|export const/.test(src),
    `${f} still exports something — a negation over an empty file proves nothing`
  );
  // ⚠️ `\bchain\b` DOES NOT MATCH `chainId`: \b needs a non-word character and
  // `I` is one. The alternation below used to carry `chainId` and lost it when
  // the bare-word check was added, so the pair covered strictly LESS than
  // before. `chainId` is how an ordinary EVM branch is actually spelled.
  check(
    !/chain/i.test(src),
    `${f} names no chain at all — the Robinhood path reuses it unchanged`,
    (src.match(/.{0,60}chain.{0,60}/i) ?? [""])[0].trim()
  );
  // Numeric separators too: `4_663` is the same literal as `4663` to the
  // compiler and defeated the old alternation outright.
  check(
    !/SOLANA|ROBINHOOD|ETHEREUM|solana|robinhood|ethereum|MintChain|SigmaChain|caip2|4_?663/.test(src),
    `${f} names no specific chain, type or id either`
  );
}

console.log("\n── 6. Collections require a banner AND a main graphic ──");
// ⚠️ TERMINATED, not prefixed. `includes("… .max(600)")` is satisfied by
// `.max(600).optional()` — and "non-optional" is the whole claim, so the check
// could not see the one thing it was for. The trailing comma pins the end of
// the chain.
check(
  /bannerUrl: z\.string\(\)\.url\(\)\.max\(600\),/.test(apiSrc) &&
    /avatarUrl: z\.string\(\)\.url\(\)\.max\(600\),/.test(apiSrc),
  "both are non-optional on the server, not client-only"
);
// ⚠️ BOUND TO THE GATE, not merely typed somewhere. The bare substring passed
// with the art half split into an unread `const artOk = ...`, leaving step 1
// advanceable with no graphic at all.
check(
  /const step1Valid =[^;]*!!avatarUrl && !!bannerUrl/.test(modalSrc),
  "the client gates step 1 on both as well — in step1Valid itself"
);

console.log("\n── 7. TOKEN launches require the same profile art, on BOTH chains ──");
// STRIPPED. This one was not, while its Robinhood sibling below was — so the
// launchOpensAt check matched a block comment NAMING the field and stayed
// green with all five lines that write it deleted. Same check, two chains,
// rigorous on one.
const metaSrc = stripComments(read("src/app/api/launchpad/metadata/route.ts"));
// ⚠️ THE REFUSAL, NOT THE SENTENCE. Both regexes matched the MESSAGE STRING, so
// changing the sink to a console.warn kept them green while the launch went
// through with no art.
for (const field of ["imageUrl", "bannerUrl"]) {
  // The missing field must reach the `issues` collector...
  check(
    new RegExp(`if \\(!body\\.${field}\\) issues\\.push\\("${field} is required`).test(metaSrc),
    `a missing ${field} is recorded as a validation issue`
  );
}
// ...and `issues` must actually refuse. Asserting the message alone let the
// sink be swapped for a console.warn with both regexes still matching, so the
// launch went through with no art. The two halves together are the guarantee.
check(
  /if \(issues\.length > 0\) \{\s*return NextResponse\.json\(\s*\{ error: "VALIDATION_FAILED", issues \},\s*\{ status: 400 \}/.test(
    metaSrc
  ),
  "and a non-empty issues list RETURNS 400 — the message is not the refusal"
);
// ⚠️ AND NOTHING BEFORE THAT REFUSAL CAN THROW PAST IT. The isNewLaunch lookup
// ran on whatever body.mint held, outside any try, before the issues were
// returned: `{}` reached Prisma as `mint: undefined`, threw, and answered a bare
// 500 instead of the 400 above.
check(
  /const mintIsValid = typeof body\.mint === "string" && MINT_BASE58_REGEX\.test\(body\.mint\);/.test(metaSrc) &&
    /const isNewLaunch = mintIsValid\s*\?/.test(metaSrc),
  "and the row lookup ahead of that refusal runs only on a mint that passed validation"
);
// ⚠️ A RETRY THAT ALREADY LANDED IS IDEMPOTENT FOR ITS OWN CREATOR. The pipeline
// retries a lost POST and treats 409 LAUNCH_LIVE as terminal, so a network
// failure after the write told the creator their recorded launch had failed.
{
  const liveBranch = /if \(existing && existing\.status !== "PENDING"\) \{([\s\S]*?)\n  \}/.exec(metaSrc)?.[1] ?? "";
  const idemAt = liveBranch.indexOf("alreadyRecorded: true");
  check(
    /existing\.createdById === user\.id/.test(liveBranch) &&
      /existing\.createTxHash === retrySig/.test(liveBranch) &&
      idemAt >= 0 &&
      idemAt < liveBranch.indexOf('error: "LAUNCH_LIVE"'),
    "a retried POST for a launch its own creator already recorded answers 200 alreadyRecorded — before the 409"
  );
}
// Comments stripped: a note ABOUT an ownership check is not an ownership check,
// and §7's assertions previously matched either.
const evmRecord = stripComments(read("src/app/api/launchpad/evm/record/route.ts"));
// Same defect one layer down: an unanchored prefix that `.optional()`,
// `.nullish()` and `.default(null)` all slip past.
// ⚠️ TWO HOLES IN ONE HELPER, BOTH VERIFIED.
//  1. The exclusion list omitted `.catch`, and `.catch("")` is the one that
//     matters: a POST with no art then PARSES, writing an empty-graphic launch
//     rather than being rejected.
//  2. `[^,\n]*` stops at the first comma, so a message argument inside the
//     chain — `.max(600, "image url too long").optional()` — put the
//     disqualifying token beyond the span. Both halves then read only as far as
//     that comma and saw a clean required field.
// Read the WHOLE chain instead: from the field to the line's end, and refuse
// any modifier that makes it not-required.
//  3. AND A BLACKLIST CANNOT BE FINISHED. The list grew `.catch` after
//     `.catch("")` was found, and still omitted `.or(...)` — so
//     `z.string().url().max(600).or(z.literal(""))` read as required, and a
//     POST with imageUrl:"" parsed and was written: a launch with no main
//     graphic, the exact outcome this check exists to prevent. Every future
//     zod combinator that widens a type would land the same way.
//     Inverted to an ALLOWLIST: the chain must consist only of modifiers that
//     cannot make a field optional. Anything else — known or not yet invented —
//     fails closed.
//  4. AND THE CHAIN IS READ TO ITS END, NOT TO THE END OF ITS LINE. `[^\n]*`
//     bounds the capture at the newline, and the allowlist then judges only what
//     fits there. A chain prettier wraps — which is what prettier does once the
//     line passes printWidth — would hand this function a fragment consisting
//     entirely of harmless modifiers and be declared REQUIRED, with
//     `.or(z.literal(""))` sitting on the next line, unread. That is the exact
//     defect note 3 above says the allowlist inversion fixed: `imageUrl: ""`
//     parses, and a launch ships with no main graphic. An allowlist that fails
//     closed on unknown combinators still fails OPEN on combinators it never saw.
//
//     Both fields are ~35 characters today, far from any wrap, so nothing is
//     mis-passed now. The fix is not to widen the bound — a wider bound has the
//     same three outcomes and only moves the cliff — but to detect the
//     continuation and refuse to judge: chain-complete / chain-bad / chain-not
//     delimited, the third being a failure and not a pass.
const chainContinues = (field: string, src: string) => {
  // `z\\.` would miss the other wrap shape prettier produces — `imageUrl: z` alone
  // on the line with `.string()` beneath it. That one is caught anyway (the
  // fragment `z` fails the `^z\.string\(\)\.url\(\)` head test, so `required`
  // returns false), but it would have been reported as "the field is not
  // required" rather than "the chain is wrapped", which is the misdirection this
  // pair of checks exists to prevent. Match `field: z` and let the next-line
  // test decide.
  const m = new RegExp(`${field}: z[^\\n]*`).exec(src);
  if (!m) return false;
  const after = src.slice((m.index ?? 0) + m[0].length);
  // The first non-blank line after the captured one. A leading `.` or `?` there
  // means the zod chain kept going and the capture above is a fragment.
  const next = (after.split("\n").find((l) => l.trim().length > 0) ?? "").trim();
  return /^[.?]/.test(next);
};
const required = (field: string, src: string) => {
  // A wrapped chain is unresolvable, not required. Returning false here routes
  // it into the same failure as a genuinely optional field, and `unterminated`
  // below names which of the two it was so the message does not mislead.
  if (chainContinues(field, src)) return false;
  const line = new RegExp(`${field}: (z\\.[^\\n]*)`).exec(src)?.[1] ?? "";
  if (!/^z\.string\(\)\.url\(\)/.test(line)) return false;
  // Strip the leading `z.string().url()`, then every remaining call must be one
  // of the harmless narrowing modifiers.
  const rest = line.replace(/^z\.string\(\)\.url\(\)/, "").replace(/,\s*$/, "");
  const allowed = /^(\.(max|min|trim|length|regex|describe)\([^)]*\))*$/;
  return allowed.test(rest);
};
check(
  required("imageUrl", evmRecord) && required("bannerUrl", evmRecord),
  "the Robinhood token route requires both too — not a door around the rule"
);
// ⚠️ AND SAY WHICH FAILURE IT WAS. "requires both" going red because a
// formatter wrapped the chain reads as "the field became optional", which sends
// the next reader to the wrong file. This separates the two.
{
  const wrapped = ["imageUrl", "bannerUrl"].filter((f) => chainContinues(f, evmRecord));
  check(
    wrapped.length === 0,
    `and both zod chains are on one line — the allowlist is judging a whole chain, not a fragment`,
    `${wrapped.join(", ")}: the chain continues on the following line, so the modifiers after the ` +
      `wrap were never read. Re-join the declaration (or teach required() to span it) before trusting ` +
      `the check above.`
  );
}
// Two independent proofs, and BOTH are required: the market must be real (chain
// read) AND the poster must own the creator wallet (linked-wallet lookup).
// Either alone leaves a squatting path — the first lets anyone claim a market
// they read off chain, the second lets anyone claim an address that does not
// exist.
check(
  /verifyMarketOnChain/.test(evmRecord),
  "the record route verifies the market exists on chain"
);
check(
  /CREATOR_NOT_YOUR_WALLET/.test(evmRecord) && /prisma\.wallet\.findFirst/.test(evmRecord),
  "and that the caller actually owns the creator address"
);
// ⚠️ ANCHORED, LIKE ITS SOLANA SIBLING BELOW. This was
// `/community:\s*\{[\s\S]{0,400}?create:/` — the brace-crossing span that the
// note under the Solana check calls out as the GW-126 defect. Only one of the
// two siblings was hardened at the time. Wrapping the create in a false
// conditional kept `create:` inside the 400-char span, so every Robinhood
// launch could be written with no Community row while the gate said otherwise,
// and /c/[mint] 404s. It also bound nothing about the gate identity, so gating
// the room on the CREATOR's address instead of the token was equally green.
// MOVED DELIBERATELY 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md
// §3.2): the create carries the creator's three community choices — the
// minimum hold (18 dp, 0 for No gate), the chat toggle and the gate's
// explicit off — instead of a hardcoded `0n`. Still anchored on the create
// shape and still gated on the TOKEN (gateMint: contractAddress).
check(
  /community:\s*\{[^{}]*create:\s*\{ gateMint: contractAddress, minHoldRaw: communityMinHoldRaw, chatEnabled: body\.chatEnabled, gated: body\.gated \}/.test(
    evmRecord
  ),
  "a Robinhood launch auto-creates its community/chat room, gated on the token, with the creator's chat and gate choices"
);
// ⚠️ THE CREATE BRANCH SPECIFICALLY. `community: { … upsert:` also matches the
// UPDATE branch further down the same call, so deleting the room creation from
// the CREATE path left this green — and a NEW Solana launch got no room while
// the gate said it did. Anchor on the create-side shape and require both.
// MOVED DELIBERATELY 2026-10-17 (§3.2): the create also writes `chatEnabled`
// and `gated` — the backend chat toggle and the true ungated state.
check(
  /community:\s*\{\s*create:\s*\{ gateMint: body\.mint, minHoldRaw: communityMinHoldRaw, chatEnabled, gated \}/.test(
    metaSrc
  ),
  "a NEW Solana launch creates its community/chat room, with the creator's chat and gate choices"
);
check(
  /community:\s*\{\s*upsert:\s*\{\s*create:/.test(metaSrc),
  "and an existing one is upserted rather than duplicated"
);
// BOTH routes. Reading only the Solana one let the gate report the feature
// present while the Robinhood path had no timer at all — a check that passes
// for the wrong reason is worse than no check.
// ⚠️ THE COLON THIS USED TO REQUIRE APPEARS NOWHERE NEAR EITHER WRITE.
// The check was `/launchOpensAt:/ && /launchTimerHours/` under a comment
// claiming "A WRITE, not a mention". Both writes are ES shorthand —
// `launchOpensAt,` — so the only `launchOpensAt:` in the file are the `let`
// declaration's TYPE ANNOTATION and the GET serializer. Deleting BOTH writes
// left every Solana launch with launchTimerHours=6 opening immediately, and
// the gate still printed OK. Bind the derivation and count the writes.
check(
  /launchOpensAt = new Date\(Date\.now\(\) \+ h \* 3_600_000\)/.test(metaSrc),
  "Solana: launchOpensAt is DERIVED from launchTimerHours, not pinned"
);
{
  // metaSrc is stripped, so a commented-out write cannot pad this count.
  const writes = (metaSrc.match(/^\s*launchOpensAt,$/gm) ?? []).length;
  check(
    writes === 2,
    `and BOTH the create and the PENDING-retry branch write it (found ${writes})`
  );
}
check(
  /launchTimerHours\?: number;/.test(metaSrc),
  "and the route accepts the field it derives from"
);
// ⚠️ TWO BARE IDENTIFIERS, AND THE ROBINHOOD HALF LACKED EVEN THE COLON ITS
// SOLANA SIBLING REQUIRES. Replacing the whole derivation with
// `launchOpensAt: null,` kept both matching — `launchOpensAt` from the mutated
// line, `launchTimerHours` from the zod field — while every Robinhood launch
// silently lost its go-live timer. Bind the DERIVATION.
// ⚠️ TWO BARE IDENTIFIERS, AND THE ROBINHOOD HALF LACKED EVEN THE COLON ITS
// SOLANA SIBLING REQUIRES. Replacing the whole derivation with
// `launchOpensAt: null,` kept both matching — `launchOpensAt` from the mutated
// line, `launchTimerHours` from the zod field — while every Robinhood launch
// silently lost its go-live timer. Bind the DERIVATION.
//
// ⚠️ AND THERE ARE NOW TWO DERIVATIONS TO BIND, WHICH IS STRICTLY MORE THAN BEFORE.
// E3 put `tradingStartsAt` on chain and made the contract the authority, so this
// column became a MIRROR of it: `new Date(body.tradingStartsAt * 1000)`, with the old
// hours derivation kept only as a fallback for a client too old to send the chain's
// figure. Pinning only the fallback would let the primary path be replaced by a
// constant while this stayed green — exactly the hole the comment above describes,
// one source later.
check(
  /launchOpensAt:\s*body\.tradingStartsAt\s*\?\s*new Date\(body\.tradingStartsAt \* 1000\)/.test(
    evmRecord
  ),
  "Robinhood: launchOpensAt MIRRORS the chain's tradingStartsAt, not a second computation of it"
);
check(
  /:\s*body\.launchTimerHours > 0\s*\?\s*new Date\(Date\.now\(\) \+ body\.launchTimerHours \* 3_600_000\)/.test(
    evmRecord
  ),
  "and the pre-E3 fallback is still a DERIVATION from the hours, not pinned"
);
check(
  /tradingStartsAt: z\./.test(evmRecord),
  "and the route accepts the chain figure it mirrors"
);
check(
  /launchTimerHours: z\./.test(evmRecord),
  "and the route accepts the field it derives from"
);

// ⚠️ AND NOW THE SOLANA HALF MIRRORS TOO, WHICH IT DID NOT WHEN THE CHECKS
// ABOVE WERE WRITTEN. The three assertions further up bind Solana's
// `launchOpensAt = new Date(Date.now() + h * 3_600_000)` as a DERIVATION — and
// that was the strongest thing available, because `create_launch` took no delay
// at all and there was no chain figure to mirror. The creator's launch timer
// existed only in this column, enforced only by /whitelist/check, whose callers
// are all UI components; a buy sent straight to the program ignored it.
//
// S1+S3 put `trading_starts_at` on chain and made every swap path refuse before
// it, so the hours derivation is now the FALLBACK and the chain is the primary.
// Binding only the fallback is what let the Robinhood primary be replaceable by
// a constant while its gate stayed green — the same hole, so the same shape of
// check, on the other chain.
{
  const wl = stripComments(
    read("src/app/api/launchpad/whitelist/check/route.ts")
  );
  const pipeline = stripComments(read("src/lib/solana/launchPipeline.ts"));
  const programs = stripComments(read("src/lib/solana/programs.ts"));

  check(
    /launchOpensAt = t \* 1000 > Date\.now\(\) \? new Date\(t \* 1000\) : null/.test(metaSrc),
    "Solana: launchOpensAt MIRRORS the chain's trading_starts_at, not a second computation of it"
  );
  check(
    /tradingStartsAt\?: number;/.test(metaSrc),
    "and the route accepts the chain figure it mirrors"
  );
  // The fallback must be REACHABLE ONLY when the chain figure is absent. Without
  // this, both derivations could run and the last write would win silently —
  // which is two authorities again, just ordered.
  check(
    /h > 0 && body\.tradingStartsAt == null/.test(metaSrc),
    "and the hours derivation is the FALLBACK, guarded on the chain figure being absent"
  );

  // The timer has to reach the PROGRAM, or the column above mirrors a field
  // nothing ever sets and the whole path quietly returns to advisory.
  check(
    /delay_seconds: u32/.test(programs) || /delaySeconds: number;/.test(programs),
    "Solana: the create_launch builder takes delay_seconds at all"
  );
  check(
    /encodeU32\(args\.delaySeconds\)/.test(programs),
    "and ENCODES it into the instruction data — scripts/verify-client-ordinals.ts §2c pins the byte count"
  );
  check(
    /Math\.round\(\(input\.launchTimerHours \?\? 0\) \* 3600\)/.test(pipeline),
    "and the pipeline sends launchTimerHours to the program, in seconds"
  );
  {
    // THREE sites, because this file's own history says a field added to the
    // type and the caller is still dropped by the wire literal that does not
    // name it — and tsc cannot see it.
    const sites = (pipeline.match(/tradingStartsAt/g) ?? []).length;
    check(
      sites >= 4,
      `and the pipeline carries the chain's answer through every site (found ${sites}, want >= 4)`
    );
  }

  // The route the founder named. It read TokenLaunch.launchOpensAt, a column
  // with no authority behind it; it must read the chain now, and must NOT be
  // able to fall back to the column — so the SELECT must not contain it.
  check(
    /decodeMarketAccount/.test(wl) && /deriveSigmaMarket/.test(wl),
    "Solana: /whitelist/check resolves the open from the CHAIN"
  );
  check(
    /market\.tradingStartsAt/.test(wl),
    "and reads trading_starts_at specifically, not some other market field"
  );
  // ⚠️ THE CALL SITE, NOT THE DEFINITION — measured, not assumed.
  // Falsifying the three checks above by restoring the advisory derivation left
  // them GREEN: `readOpenFromChain` was still declared in the file, merely no
  // longer called, and a regex for its body cannot tell a live reader from dead
  // code. Only the prisma-select check below caught it. Bind the USE.
  check(
    /const open = await readOpenFromChain\(mint\)/.test(wl),
    "and the chain reader is actually CALLED, not merely defined in the file"
  );
  check(
    /if \(open\.opensAt\) \{/.test(wl),
    "and its answer is what the refusal branches on"
  );
  check(
    !/launchOpensAt/.test(wl),
    "and cannot reach the launchOpensAt column at all — not even in its prisma select"
  );
  // Three outcomes, not two: could-not-tell must be its own answer and must be
  // visible to the caller, or a silent pass is indistinguishable from a check.
  check(
    /openUnverified/.test(wl),
    "and an unreachable RPC is reported as could-not-tell, not folded into open"
  );
  // ⚠️ THE FLAG IS ONLY WORTH ITS SIGNAL, SO PIN BOTH ENDS.
  // `openUnverified` is the ONLY trace left when NEXT_PUBLIC_SIGMA_PROGRAM_ID is
  // unset or wrong: programs.ts resolves it at module scope, falls back to a
  // sentinel, and deriveSigmaMarket then derives every PDA under
  // PublicKey.default and finds nothing. The route correctly reports
  // could-not-tell — and the launch timer is silently unenforced on every UI
  // surface. Measured, not theorised: the first run of devnet-read-mirror.ts hit
  // exactly this.
  //
  // So this asserts the flag is DERIVED from the verification result rather than
  // hardcoded (a `openUnverified: false` literal would satisfy the check above),
  // and that verify:env still carries the existence check that catches the
  // set-but-wrong half. That gate needs an RPC and so lives outside verify:all;
  // hollowing it out would leave nothing checking the value at all.
  check(
    /openUnverified:\s*!open\.verified/.test(wl),
    "and that flag is DERIVED from the chain read, not a hardcoded false"
  );
  {
    const env = stripComments(read("scripts/verify-launchpad-env.ts"));
    check(
      /getAccountInfo\(pidKey\)/.test(env),
      "Solana: verify:env still asks the chain whether a program EXISTS at the configured id"
    );
    check(
      /\.executable/.test(env),
      "and whether it is executable — a stranded id resolves but is dead code"
    );
  }
}

console.log("\n── The reveal gate is in the shared metadata builder (audit F073) ──");
// Both public metadata URIs — the Solana `uri` and the EVM `tokenURI` — are
// served by ONE builder, and an unminted piece's traits, rank and art must
// not come out of it: on EVM the next token id is `totalMinted() + 1`, which
// a contract reads in the same transaction as its mint, so a leak there is a
// guaranteed rarity snipe. The gate was a line in one route until the EVM
// route was added beside it without one (2026-11-10 → 2026-11-15); pinned
// here so a third route cannot repeat that.
{
  const builder = stripComments(read("src/lib/collections/itemMetadata.ts"));
  check(
    /from "@\/lib\/marketplace\/reveal"/.test(builder) && /isRevealed\(await revealScope\(c, null\), i\)/.test(builder),
    "buildItemMetadata asks the shared reveal rule, with no viewer exemption"
  );
  check(
    /const item = revealed\s*\?\s*await prisma\.generatedItem\.findUnique/.test(builder),
    "and reads the generated piece ONLY when it is revealed"
  );
  check(
    !/ITEM_METADATA_CACHE/.test(builder) && /revealed \? "public, max-age=60, s-maxage=60" : "no-store"/.test(builder),
    "the placeholder is never cached (no fixed cache header is exported)"
  );
  // ⚠️ STRENGTHENED 2026-11-15 (review). The pins above fail if the gate is
  // deleted, but two mutations sailed through them: changing the chain
  // override's `i < onChain` to `i <= onChain` (which serves the NEXT token's
  // traits — the atomic snipe itself), and adding a route that reads the
  // generated pool directly (the loop below named two fixed files while its
  // comment promised a third route could not repeat the omission).
  check(
    /if \(!revealed && opts\.chainMintedCount\) \{\s*const onChain = await opts\.chainMintedCount\(\{ chain: c\.chain, contractAddress: c\.contractAddress \}, i\)\.catch\(\(\) => null\);\s*revealed = onChain !== null && Number\.isInteger\(onChain\) && i < onChain;\s*\}/.test(
      builder
    ),
    "the chain override reveals ONLY an index strictly below the chain's count, and a failed read (null) reveals nothing"
  );
  {
    const writes = (builder.match(/\brevealed\s*=(?!=)/g) ?? []).length;
    check(
      writes === 2,
      `and \`revealed\` is written in exactly two places — the shared rule and that override (found ${writes})`
    );
  }
  check(
    /name: `\$\{c\.name\} #\$\{opts\.displayNumber \?\? i\}`,/.test(builder) &&
      !/displayNumber/.test(builder.replace(/name: `[^`]*`,/, "").replace(/displayNumber\?: number;/, "")),
    "the display number only names the piece — it is read nowhere else in the builder"
  );
  {
    const token = stripComments(read("src/app/api/collections/[id]/token/[tokenId]/route.ts"));
    check(
      /buildItemMetadata\(id, Number\(tokenId\) - 1, \{ chainMintedCount, displayNumber: Number\(tokenId\) \}\)/.test(token),
      "the token route asks for item tokenId - 1 and names it by its token id"
    );
    check(
      /await adapterFor\(chain\)\.getMintedCount\(contract\)\.catch\(\(\) => null\)/.test(token) &&
        !/readContract|prisma|totalMinted|createPublicClient/.test(token),
      "its chain count comes ONLY from the mint adapter's getMintedCount — no second reader, no database figure"
    );
    {
      const writes = (token.match(/\be\.count\s*=(?!=)/g) ?? []).length;
      check(
        writes === 1 &&
          /if \(count === null \|\| !Number\.isInteger\(count\) \|\| count < 0\) return null;\s*if \(e\.count === null \|\| count > e\.count\) e\.count = count;/.test(
            token
          ),
        "a failed read is never remembered, and a remembered count only ever goes up",
        `writes to the remembered count: ${writes}`
      );
    }
    check(
      /if \(e\.count !== null && index < e\.count\) return e\.count;/.test(token) && !/CHAIN_COUNT_TTL_MS/.test(token),
      "the memory answers only when it already covers the requested index (no time-based cache of a lower count)"
    );
    check(
      /const CHAIN_READ_MIN_GAP_MS = 1_500;/.test(token) && /if \(e\.inflight\) return e\.inflight;/.test(token),
      "otherwise the contract is re-read, at most once per 1.5 s per contract, concurrent requests sharing one read"
    );
  }
  for (const route of [
    "src/app/api/collections/[id]/items/[index]/metadata.json/route.ts",
    "src/app/api/collections/[id]/token/[tokenId]/route.ts",
  ]) {
    const src = stripComments(read(route));
    check(
      /buildItemMetadata\(/.test(src) && /itemMetadataCacheFor\(r\)/.test(src) && !/generatedItem/.test(src),
      `${route} serves the builder's document and reads no generated piece of its own`
    );
  }
  // EVERY collection route, found by walking the tree: a route that touches
  // the generated pool must take the shared reveal rule, or be on this list.
  // The list is short on purpose and each entry is justified by what the
  // file DOES with the pool — and that is checked too: an allowlisted file
  // may only COUNT rows. A count says how many pieces exist (or have art),
  // never which traits an index carries, so it cannot single out the next
  // mint; the moment one of these files reads a row, it fails here.
  const COUNT_ONLY: Record<string, string> = {
    // PUT (creator-only, behind ownedCollection): refuses to edit layers once
    // pieces exist. Reads one total.
    "src/app/api/collections/[id]/traits/route.ts": "counts the pool to refuse a trait edit under generated pieces",
    // POST/DELETE are creator-only; GET is PUBLIC and serves render progress
    // as two totals (pieces, pieces with art) — aggregate, no index.
    "src/app/api/collections/[id]/render/route.ts": "counts pieces and rendered pieces for the progress bar",
  };
  {
    const walkRoutes = (rel: string, out: string[] = []): string[] => {
      for (const name of readdirSync(join(ROOT, rel))) {
        const r = `${rel}/${name}`;
        if (statSync(join(ROOT, r)).isDirectory()) walkRoutes(r, out);
        else if (name === "route.ts") out.push(r);
      }
      return out;
    };
    const routes = walkRoutes("src/app/api/collections");
    const POOL = /\bgeneratedItem\b/;
    const readers = routes.filter((r) => POOL.test(stripComments(read(r))));
    check(routes.length >= 10 && readers.length >= 3, `walked ${routes.length} collection routes; ${readers.length} touch the generated pool`);
    for (const r of readers) {
      const src = stripComments(read(r));
      if (r in COUNT_ONLY) {
        const uses = [...src.matchAll(/\bgeneratedItem\s*\.\s*(\w+)/g)].map((m) => m[1]);
        const bare = (src.match(/\bgeneratedItem\b(?!\s*\.)/g) ?? []).length;
        check(
          uses.length > 0 && uses.every((u) => u === "count") && bare === 0,
          `${r} is allowlisted (${COUNT_ONLY[r]}) and only ever COUNTS the pool`,
          `uses: ${uses.join(", ")}${bare ? `; ${bare} bare reference(s)` : ""}`
        );
      } else {
        check(
          /from "@\/lib\/marketplace\/reveal"/.test(src) && /\b(?:revealScope|revealedIndexWhere|isRevealed)\(/.test(src),
          `${r} reads the generated pool and takes the shared reveal rule`
        );
      }
    }
    const stale = Object.keys(COUNT_ONLY).filter((r) => !readers.includes(r));
    check(stale.length === 0, "every allowlist entry still names a route that touches the pool", stale.join(", "));
  }
  check(
    /evm-mint-mutable-art-note/.test(read("src/components/collections/EvmPublicMintButton.tsx")),
    "the EVM mint panel discloses that the creator can change the artwork until they lock it"
  );
}

console.log(
  failures === 0
    ? "\nRobinhood NFT + token create path: all structural checks passed.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
