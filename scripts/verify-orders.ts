/**
 * verify-orders.ts — spot orders (limit orders and take profit / stop loss,
 * founder 2026-12-23), asserted mechanically: the rules that are money or
 * safety, so that none of them can be changed by accident.
 *
 * NO NETWORK, NO DATABASE, NO KEY. Everything here is read from source or run
 * as pure code; the self-checks it runs are the same (each says so in its own
 * head). The design is docs/spot-orders-design-2026-12-23.md.
 *
 * ── WHAT IT PROVES ──
 *   1. NOBODY SIGNS FOR A USER. No file of the orders code names a keypair, a
 *      secret key, a signing call or a wallet provider's secret, and neither
 *      does anything it can reach by its imports, however far; the only
 *      settings it reads are the two switches and what a wallet keeps back for
 *      the network fee; its service is wired to a
 *      pinned list of modules and none of its files imports an engine that
 *      signs or trades; there is exactly one executor,
 *      "notify", it does not fill while the owner is away, and it is the one
 *      the routes are wired to. An executor that fills unattended is the
 *      founder's decision (design §8): adding one must fail here first.
 *   2. THE SCREEN AND THE SERVER AGREE. The server's side rule gives the same
 *      answer, with the same sentence, as the phone chart's levelProblem over
 *      a grid; the kinds, the waits-above table and the largest order are the
 *      phone's own; slippage is the app's one default and ceiling. The take
 *      profit and stop a limit buy carries begin where the chart drew them; a
 *      limit order that is given no end date lasts thirty days, a take profit
 *      and a stop loss until they are cancelled.
 *   3. AN ORDER MOVES ONLY ALONG ITS TABLE. The moves are exactly the pinned
 *      table: filled only from filling, a fill in flight cannot be cancelled,
 *      and nothing leaves an end state but by a proved trade of its own that
 *      turned up late. Only a fill writes the trade that proves an order; what
 *      a browser reports is never written there. The exits a
 *      limit buy carried begin inside the transaction that writes its fill.
 *   4. THE WATCHER'S RULES. No price, an old price or a bad price moves
 *      nothing; one sighting never triggers; two do (a stock's a full minute
 *      apart); a ready order goes back only past the band. A stock that splits
 *      moves the order's level with its price, never the order over its level.
 *      A chain's price
 *      carries the chain's own time and is read at one block; the dollar rate
 *      has a second source; a stock's pool counts only when what it is priced
 *      in has a price. Then every self-check under src/lib/orders is run and
 *      must pass: the rules, both stores, the browser's part, and the server's
 *      own files as they are, against stand-ins for the chains, the feeds and
 *      the database.
 *   5. WHO MAY WRITE WHAT. Only the store writes the orders tables, and
 *      nothing deletes from them; no route touches the database or writes a
 *      status; every owner's route takes the account from the session, is rate
 *      limited (awaited) and takes no account id from a request; the watcher's
 *      route has the cron's own auth; the service makes an order filled in
 *      exactly one place, from proof. A trade the server finds by itself
 *      must fit the order's size and be no other order's, "cannot tell" never
 *      lets a slide go, a report that arrives while a slide is being let go
 *      wins, a new slide waits while the last one's trade may still be landing
 *      and while the other half of its pair is being filled, and no order ends
 *      over a slide nobody has settled without one more look for its trade. A
 *      slide from a wallet that is not on the account's record is refused before
 *      anything is traded. The engine that trades must promise to ask, before it
 *      signs, whether it still may, and is told no in time for what it signed to
 *      land while the server is looking for it. The app writes no form of
 *      transaction the proof cannot read.
 *   6. THE SQL. Additive only; one transaction; the two partial unique indexes
 *      and the nine CHECKs are there with their predicates; the bell's new
 *      type is one statement in its own file; the Notification table gains no
 *      column; the tables' columns are the schema's, name, type, size, default
 *      and all, and so are the indexes and what goes when an account goes.
 *   7. WHAT CAN BE PLACED ON WHAT. The table in capability.ts is the pinned
 *      one, and assetRefusal really returns it: no sell order on a stock,
 *      nothing on an outside token, nothing on a paired or unopened market.
 *   8. THE SWITCHES AND THE CRON. Both switches are off unless exactly "1";
 *      watching needs both; the watcher's job is in vercel.json every minute.
 *   9. WHAT THE SYSTEM SAYS OF ITSELF. Every list carries whether fills
 *      happen while the owner is away (false) and whether the watcher is
 *      really running; the bell says "filled" of a filled order only and
 *      invites a slide only while one can be made; no string says that Sigma
 *      trades for the owner, in the words tried here; no refusal sentence
 *      names the plumbing.
 *
 * ── RUNNING ──
 *   npx tsx scripts/verify-orders.ts    # or: npm run verify:orders
 * Exit 0 = all pass, 1 = any failure.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { CAPABILITY_TABLE, assetRefusal } from "../src/lib/orders/capability";
import {
  CONFIRM_AFTER_MS,
  CONFIRM_WITHIN_MS,
  FEE_KEPT_BACK,
  FILL_CLAIM_TTL_MS,
  FOUND_TRADE_ALL_OF_IT,
  FILL_LANDING_MS,
  FILL_LONGEST_MS,
  FILL_SETTLING_CAP_MS,
  FILL_UNKNOWN_CAP_MS,
  LIMIT_ORDER_LASTS_MS,
  MAX_LIMIT_ORDERS_PER_ASSET,
  MAX_ORDER_USD,
  MAX_PRICE_AGE_MS,
  ORDER_SLIPPAGE_BPS,
  PLACE_ANSWER_WITHIN_MS,
  PRIOR_SLIDE_SEARCH_MS,
  REARM_BAND_FRACTION,
  REQUEST_RUNS_MS,
  STOCK_CONFIRM_AFTER_MS,
  SAME_COUNT_STEP,
  SAME_FIT_STEP,
} from "../src/lib/orders/constants";
import { REFUSAL_CODES, endedLine, readyLine, refusal } from "../src/lib/orders/copy";
import { evaluateOrder, inShares, splitInto, type WatchedOrder } from "../src/lib/orders/evaluate";
import { notifyExecutor } from "../src/lib/orders/executor";
import { exitLevel } from "../src/lib/orders/exits";
import { BEGIN_ASK_FOR_MS, CONFIRM_MARGIN_MS, SIGN_WITHIN_MS, SLIDE_GOOD_FOR_MS } from "../src/lib/orders/fillFlow";
import { MOVES, canMove, movePatch, moveRings, type MoveName } from "../src/lib/orders/machine";
import { orderNoticeHref, orderNoticeLine } from "../src/lib/orders/notice";
import type { ResolvedAsset } from "../src/lib/orders/ports";
import { checkPlacement, sideProblem } from "../src/lib/orders/rules";
import {
  ORDER_KINDS,
  ORDER_SIDE,
  ORDER_STATUSES,
  ORDER_WAITS_ABOVE,
  placeOf,
  type OrderKind,
  type OrderRecord,
  type OrderStatus,
  type PriceObservation,
} from "../src/lib/orders/types";
import { systemView } from "../src/lib/orders/view";
import { DEFAULT_SLIPPAGE_BPS, MAX_SLIPPAGE_BPS } from "../src/lib/trading/slippage";
import * as phoneMathOwn from "../src/components/token/phone/orderMath";
import { ORDER_ABOVE, gainLevel, gainPlaces, levelProblem } from "../src/components/token/phone/orderMath";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stripComments } = require("./lib/strip-comments.mjs") as {
  stripComments: (src: string, p?: string) => string;
};

const ROOT = join(__dirname, "..");
const LIB = join(ROOT, "src/lib/orders");
const API = join(ROOT, "src/app/api/orders");

/** The longest one self-check may take. They take seconds; one that waits for
 *  something that never comes is a failure, and is told as one. */
const CHECK_LIMIT_MS = 150_000;

/** Run each file with tsx, `atOnce` at a time. Never rejects: a file that
 *  could not be run, or ran too long, has a non-zero status. (Each in a process
 *  group of its own: tsx runs the file in a child, and a limit that ended only
 *  tsx would leave that child holding the pipe, and this gate waiting on it.) */
async function runSelfChecks(
  files: readonly string[],
  atOnce: number
): Promise<Map<string, { status: number; output: string }>> {
  const out = new Map<string, { status: number; output: string }>();
  const waiting = [...files];
  const one = (file: string) =>
    new Promise<void>((resolve) => {
      const child = spawn(join(ROOT, "node_modules/.bin/tsx"), [file], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], detached: true });
      let output = "";
      const stop = () => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // It has ended.
        }
      };
      process.on("exit", stop);
      const timer = setTimeout(() => {
        output += `\nFAIL ${file} was stopped after ${CHECK_LIMIT_MS / 1000} seconds`;
        stop();
      }, CHECK_LIMIT_MS);
      const end = (status: number) => {
        clearTimeout(timer);
        process.off("exit", stop);
        out.set(file, { status, output });
        resolve();
      };
      child.stdout.on("data", (d: Buffer) => (output += d.toString()));
      child.stderr.on("data", (d: Buffer) => (output += d.toString()));
      child.on("error", (e) => {
        output += String(e);
        end(1);
      });
      child.on("close", (code) => end(code ?? 1));
    });
  const lane = async () => {
    for (let file = waiting.shift(); file !== undefined; file = waiting.shift()) await one(file);
  };
  await Promise.all(Array.from({ length: Math.max(1, atOnce) }, lane));
  return out;
}

let failures = 0;
function section(title: string): void {
  console.log(`\n${title}`);
}
function check(ok: boolean, msg: string, detail?: string): void {
  if (!ok) failures++;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
}

/** An order as it is the moment it is placed. */
function sampleOrder(): OrderRecord {
  return {
    id: "o", userId: "u", assetKind: "launch", chain: "solana", evmChainId: null, cluster: "devnet", address: "M", label: "MEME",
    kind: "stop-loss", levelUsd: 1, sizeUsd: null, sizePct: 100, sizeTokens: null, tpPct: null, slPct: null, parentId: null, sharesPerToken: null, slippageBps: 100, placedPriceUsd: 2, wallet: "W", status: "open", executor: "notify",
    linkId: null, expiresAt: null, pendingSince: null, pendingPriceUsd: null, lastCheckedAt: null, lastPriceUsd: null, lastPriceAt: null,
    triggeredAt: null, triggeredPriceUsd: null, triggerCount: 0, lastNotifiedAt: null, fillClaimId: null, fillWallet: null, fillStartedAt: null,
    fillEndedAt: null, fillAttempts: 0, fillReportedAt: null, fillReportedRef: null, fillSearchedAt: null, fillRef: null, attention: null, filledAt: null, filledPriceUsd: null,
    fillTokens: null, filledTokensRaw: null, filledQuoteRaw: null, filledTokens: null, filledUsd: null, filledWallet: null, soldAll: false, putAwayAt: null, closedAt: null, closeReason: null, askedAt: 0, createdAt: 0, updatedAt: 0,
  };
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(ROOT, p);
const raw = (p: string) => readFileSync(p, "utf8");
const code = (p: string) => stripComments(raw(p));

/**
 * Every file of ours that `start` can reach by its imports, each with the one
 * that first reached it, and every package. An import of types alone loads
 * nothing and is not followed. `unread`: the places that load something by a
 * name this cannot follow.
 */
function reachOf(start: readonly string[]): { from: Map<string, string | null>; packages: Set<string>; unread: string[] } {
  const from = new Map<string, string | null>(start.map((p) => [p, null]));
  const packages = new Set<string>();
  const unread: string[] = [];
  const queue = [...start];
  const isFile = (p: string) => existsSync(p) && statSync(p).isFile();
  const LOADS = /\b(?:import|export)\s+(type\s+(?!from\b|,))?[^;'"]*?\bfrom\s+["']([^"']+)["']|\bimport\s+["']([^"']+)["']|\b(?:import|require)\s*\(\s*(?:["'`]([^"'`$]+)["'`]\s*\)|(?!["'`]))/g;
  for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
    if (!/\.tsx?$/.test(p)) continue;
    for (const m of code(p).matchAll(LOADS)) {
      if (m[1]) continue;
      const name = m[2] ?? m[3] ?? m[4];
      if (name === undefined) {
        unread.push(`${rel(p)}: ${m[0]}`);
        continue;
      }
      if (!name.startsWith(".") && !name.startsWith("@/")) {
        packages.add(name);
        continue;
      }
      const base = name.startsWith("@/") ? join(ROOT, "src", name.slice(2)) : join(dirname(p), name);
      const to = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(isFile);
      if (to === undefined) unread.push(`${rel(p)}: ${name}`);
      else if (!from.has(to)) {
        from.set(to, p);
        queue.push(to);
      }
    }
  }
  return { from, packages, unread };
}

const libFiles = walk(LIB);
const apiFiles = walk(API);
/** The code that runs: everything but the self-checks. */
const runtimeFiles = [...libFiles, ...apiFiles].filter((p) => !p.endsWith(".check.ts"));
const routeFiles = apiFiles.filter((p) => p.endsWith("/route.ts"));
const cronRoute = routeFiles.filter((p) => p.includes("/cron/"));
const ownerRoutes = routeFiles.filter((p) => !p.includes("/cron/"));

async function main(): Promise<void> {
// ─────────────────────────────────────────────────────────────────────────
section("§1  Nobody signs for a user");
// ─────────────────────────────────────────────────────────────────────────
{
  check(runtimeFiles.length >= 12, "the orders code is where it is expected", `found ${runtimeFiles.length} files`);

  // Names that only appear where something signs or holds a key. Matched in
  // code, never in comments: the headers say in words what must never be here.
  const SIGNING: [RegExp, string][] = [
    [/\bKeypair\b/, "a Solana keypair"],
    [/\bsecretKey\b|\bfromSecretKey\b|\bfromSeed\b/, "a secret key"],
    [/\bprivateKey\b|\bprivateKeyToAccount\b|\bmnemonicToAccount\b/, "a private key"],
    [/\bsignTransaction\b|\bsignAllTransactions\b|\bsignAndSendTransaction\b|\bsignMessage\b|\bsignTypedData\b/, "a signing call"],
    [/\bsendTransaction\s*\(|\bsendRawTransaction\s*\(|\bwriteContract\s*\(|\bwalletClient\b|\bcreateWalletClient\b/, "a call that sends a transaction"],
    [/\bauthorization_private_keys\b|\buseSigners\b|\baddSigners\b|\bdelegateWallet\b|\bprivyServer\b/, "a wallet provider's signing power"],
    [/_SECRET_KEY\b|_PRIVATE_KEY\b|\bPRIVY_APP_SECRET\b/, "a secret's name"],
  ];
  for (const [re, what] of SIGNING) {
    const hits = runtimeFiles.filter((p) => re.test(code(p))).map(rel);
    check(hits.length === 0, `no file of the orders code names ${what}`, hits.join(", "));
  }

  // Nor does anything it can reach. A signer kept in some other folder, and
  // called from a helper that the orders code already uses (the bell's, say),
  // would pass every scan of these two folders.
  {
    const reach = reachOf(runtimeFiles);
    const far = [...reach.from.keys()].filter((p) => !runtimeFiles.includes(p));
    check(far.length >= 25, "the orders code's imports are followed out of its own folders", `${far.length} files`);
    check(reach.unread.length === 0, "and every one of them can be followed", reach.unread.slice(0, 4).join(" | "));
    const wayTo = (p: string) => {
      const way = [rel(p)];
      for (let at = reach.from.get(p) ?? null; at !== null; at = reach.from.get(at) ?? null) way.push(rel(at));
      return way.join(" <- ");
    };
    const found = far.flatMap((p) => SIGNING.filter(([re]) => re.test(code(p))).map(([, what]) => `${what}: ${wayTo(p)}`));
    check(found.length === 0, `nothing it can reach (${far.length} files more) signs, sends or holds a key`, found.slice(0, 3).join(" | "));
    const KEY_PACKAGES = /^(@privy-io\/|@turnkey\/|@dynamic-labs|@fireblocks|@web3auth|@aws-sdk\/client-(kms|secrets)|@google-cloud\/(kms|secret)|viem\/accounts|ethers|tweetnacl|@noble\/|@scure\/|ed25519|bip39)/;
    const held = [...reach.packages].filter((x) => KEY_PACKAGES.test(x));
    check(held.length === 0, "and no package that keeps keys or makes signatures is loaded", held.join(", "));
  }

  // The only settings read are the two switches, and what a wallet keeps back
  // for the network fee.
  const envReads = new Map<string, string[]>();
  for (const p of runtimeFiles) {
    for (const m of code(p).matchAll(/process\.env\.([A-Z0-9_]+)|process\.env\[\s*["'`]([A-Z0-9_]+)["'`]\s*\]/g)) {
      const name = m[1] ?? m[2];
      envReads.set(name, [...(envReads.get(name) ?? []), rel(p)]);
    }
  }
  const allowed = new Set(["SPOT_ORDERS_ENABLED", "SPOT_ORDERS_WATCH_ENABLED", "SPOT_ORDERS_FEE_SOL", "SPOT_ORDERS_FEE_ETH"]);
  const strangers = [...envReads.keys()].filter((n) => !allowed.has(n));
  check(strangers.length === 0, "the only settings the orders code reads are its two switches and what is kept back for the network fee", strangers.map((n) => `${n} in ${envReads.get(n)?.join(", ")}`).join("; "));
  check(
    !runtimeFiles.some((p) => /process\.env\s*(\[\s*[^"'`\]]|\)|;|,)/.test(code(p)) && !/process\.env\s*\[\s*["'`]/.test(code(p))),
    "no file reads the environment by a computed name"
  );

  // One executor, and it does not fill while the owner is away.
  const typesSrc = code(join(LIB, "types.ts"));
  check(/export type ExecutorId\s*=\s*"notify"\s*;/.test(typesSrc), 'ExecutorId is exactly "notify"');
  const away = runtimeFiles.filter((p) => /fillsWhileAway\s*:\s*true/.test(code(p))).map(rel);
  check(away.length === 0, "no executor says it fills while the owner is away", away.join(", "));
  const ex = notifyExecutor({ announce: () => {} });
  check(ex.id === "notify" && ex.fillsWhileAway === false, "the notify executor: tells the owner, does not fill for them");
  const runtime = join(LIB, "server/runtime.ts");
  check(existsSync(runtime), "server/runtime.ts wires the service");
  if (existsSync(runtime)) {
    const r = code(runtime);
    check(/executor\s*:\s*notifyExecutor\s*\(/.test(r), "the routes' service is wired to the notify executor");
    check((r.match(/executor\s*:/g) ?? []).length === 1, "and to no other");
    // Everything the service is given, by name. A signer kept in some other
    // folder and handed in here would pass every scan of this one.
    const imports = [...r.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]).sort();
    const wired = [
      "../executor", "../service", "./assets", "./evidence", "./prices", "./prismaStore", "./purse", "./switches", "@/lib/notifications", "node:crypto",
    ].sort();
    check(imports.join() === wired.join(), "and it is wired to these modules and no others", imports.filter((x) => !wired.includes(x)).join(", "));
    check(/executor\s*:\s*notifyExecutor\(\{\s*announce\s*:\s*broadcastNotification\s*\}\)/.test(r), "the one thing the executor can do is nudge the bell");
  }
  // No orders file reaches a module that signs or trades. The browser's fill
  // flow is handed the page's own engine; it imports none.
  {
    const TRADES = /@\/lib\/privy|solana\/(useSigma|useSigmaDex|useTokenTrade)|evm\/useEvmTrade|stocks\/useStockBuy|execution\/(useSignAndSubmit|sameChainSwap)|treasury|scripts\//;
    const reach = runtimeFiles.filter((p) => [...code(p).matchAll(/from\s+["']([^"']+)["']/g)].some((m) => TRADES.test(m[1]))).map(rel);
    check(reach.length === 0, "no orders file imports an engine that signs or trades", reach.join(", "));
  }
  const implementers = runtimeFiles.filter((p) => /fillsWhileAway\s*:/.test(code(p)) && !/types\.ts$|ports\.ts$|view\.ts$/.test(p)).map(rel);
  check(
    implementers.length === 1 && implementers[0] === "src/lib/orders/executor.ts",
    "executor.ts is the only file that makes an executor",
    implementers.join(", ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§2  The screen and the server agree");
// ─────────────────────────────────────────────────────────────────────────
{
  check(
    JSON.stringify([...ORDER_KINDS].sort()) === JSON.stringify(Object.keys(ORDER_ABOVE).sort()),
    "the four kinds are the phone chart's own"
  );
  check(
    ORDER_KINDS.every((k) => ORDER_WAITS_ABOVE[k] === ORDER_ABOVE[k]),
    "each kind waits on the same side of the price as on the chart"
  );

  // The side rule over a grid: same verdict, same sentence.
  const levels = [1e-9, 3.1e-7, 0.000042, 0.5, 0.999999, 1, 1.000001, 2, 99.99, 100, 100.01, 1400, 15000, 1e9];
  let compared = 0;
  const mismatches: string[] = [];
  for (const kind of ORDER_KINDS) {
    for (const level of levels) {
      for (const price of levels) {
        compared++;
        const server = sideProblem(kind, level, price);
        const screen = levelProblem(kind, level, price);
        const sentence = server ? refusal(server).message : null;
        if ((server === null) !== (screen === null) || sentence !== screen) {
          mismatches.push(`${kind} level ${level} price ${price}: server ${String(sentence)}, screen ${String(screen)}`);
        }
      }
    }
  }
  check(mismatches.length === 0, `the side rule agrees with the chart's levelProblem (${compared} cases, sentence for sentence)`, mismatches.slice(0, 3).join(" | "));
  check(
    ORDER_KINDS.every((k) => sideProblem(k, 100, 100) !== null),
    "a level AT the price does not wait, for any kind"
  );

  // A limit buy's own take profit and stop. The phone draws their lines by its
  // own arithmetic while the buy waits; the orders that begin when it fills
  // must stand exactly there. And every gain its bars can be set to is one the
  // server takes, on every level.
  const bases = [1e-9, 3.17e-7, 0.000042, 0.666, 1, 99.99, 1400, 250_000];
  const gains = [...new Set(bases.flatMap((now) => [...gainPlaces("take-profit", 1, 1), ...gainPlaces("stop-loss", now, now)]))].filter((g) => g !== 0);
  const astray = bases.flatMap((base) => gains.filter((g) => Math.abs(exitLevel(base, g) - gainLevel(base, g)) > Math.max(1e-18, gainLevel(base, g) * 1e-12)).map((g) => `${base} at ${g}%`));
  check(gains.length >= 20 && gains.some((g) => g > 0) && gains.some((g) => g < 0) && astray.length === 0, `a buy's own exits begin where the chart drew them (${bases.length * gains.length} levels)`, astray.slice(0, 3).join(" | "));
  const asked = (over: Record<string, unknown>) =>
    checkPlacement({ asset: { chain: "solana", address: "Mint1111111111111111111111111111111111111111" }, kind: "limit-buy", levelUsd: 1, sizeUsd: 25, wallet: "So11111111111111111111111111111111111111112", idempotencyKey: "gate-0001", ...over }, "launch", 1_800_000_000_000);
  const notTaken = gains.filter((g) => !asked(g > 0 ? { tpPct: g } : { slPct: g }).ok);
  check(notTaken.length === 0, "and every gain the drawer's bars offer is one the server takes", notTaken.join(", "));
  const refusedGains = [{ tpPct: 0 }, { tpPct: -5 }, { slPct: 0 }, { slPct: 5 }, { slPct: -100 }, { slPct: -250 }, { kind: "stop-loss", sizeUsd: undefined, slPct: -5 }, { kind: "limit-sell", tpPct: 5 }];
  check(refusedGains.every((g) => { const r = asked(g); return !r.ok && r.refusal.code === "INVALID_EXITS"; }), "a take profit that is no gain, a stop that is no loss or loses everything, and either on anything but a limit buy are refused by name");

  // How long an order lasts when its owner did not say. A limit order ends by
  // itself; a stop never does.
  const DAY = 86_400_000;
  check(LIMIT_ORDER_LASTS_MS === 30 * DAY, "a limit order that is given no end date lasts thirty days", String(LIMIT_ORDER_LASTS_MS / DAY));
  const ends = ORDER_KINDS.map((kind) => {
    const r = asked(ORDER_SIDE[kind] === "buy" ? { kind } : { kind, sizeUsd: undefined, sizePct: 100 });
    return `${kind} ${r.ok ? (r.value.expiresAt === null ? "never" : String((r.value.expiresAt - 1_800_000_000_000) / DAY)) : r.refusal.code}`;
  });
  check(ends.join() === "limit-buy 30,limit-sell 30,take-profit never,stop-loss never", "and a take profit or a stop loss is given none", ends.join());

  // The largest order is the ticket's own. Read from source: the phone's
  // module pulls in the points engine, which this gate has no business loading.
  const phoneMath = raw(join(ROOT, "src/components/token/phone/phoneTradeMath.ts"));
  const m = /export const MAX_ORDER_USD\s*=\s*([\d_]+)\s*;/.exec(phoneMath);
  check(!!m && Number(m[1].replace(/_/g, "")) === MAX_ORDER_USD, `the largest order is the ticket's own ($${MAX_ORDER_USD.toLocaleString("en-US")})`, m ? m[1] : "not found");
  check(
    ORDER_SLIPPAGE_BPS === DEFAULT_SLIPPAGE_BPS && ORDER_SLIPPAGE_BPS <= MAX_SLIPPAGE_BPS,
    "slippage is the app's one default"
  );
  check(
    !/slippage/i.test(code(join(LIB, "rules.ts"))) &&
      !/slippage/i.test(/export interface PlaceOrderInput \{[\s\S]*?\n\}/.exec(code(join(LIB, "types.ts")))?.[0] ?? "slippage") &&
      /slippageBps: ORDER_SLIPPAGE_BPS,/.test(code(join(LIB, "service.ts"))),
    "and nobody's to choose: no request names one, and an order is kept with Sigma's"
  );
  // What a wallet keeps back for the fee: the ticket's own MAX leaves as much,
  // so that what it offers is not refused by an order.
  const ticket = code(join(ROOT, "src/components/token/phone/usePhoneTrade.ts"));
  const left = (name: string) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(ticket)?.[1]);
  check(
    left("SOL_FEE_RESERVE") === FEE_KEPT_BACK.solana && left("EVM_MAX_GAS_RESERVE_ETH") === FEE_KEPT_BACK.robinhood,
    "what an order keeps back for the network fee is what the ticket's MAX leaves",
    `${left("SOL_FEE_RESERVE")} SOL, ${left("EVM_MAX_GAS_RESERVE_ETH")} ETH`
  );
  // One limit order to a chart, a buy or a sell (founder, 2026-12-24).
  check(MAX_LIMIT_ORDERS_PER_ASSET === 1, "one limit order stands to a chart", String(MAX_LIMIT_ORDERS_PER_ASSET));
  const places = ORDER_KINDS.map((k) => `${k}=${placeOf(k)}`).join();
  check(places === "limit-buy=limit,limit-sell=limit,take-profit=take-profit,stop-loss=stop-loss", "a buy and a sell have that one place between them, and a take profit and a stop one each", places);
  // (The chart's list keeps one order to a place: two kinds share one where the
  // second takes the first out of it.)
  const drawn = (kind: OrderKind): phoneMathOwn.TokenOrder => ({ id: kind, kind, priceUsd: 1, usd: null, pct: null, at: 0 });
  const share = (a: OrderKind, b: OrderKind) => phoneMathOwn.withOrder([drawn(a)], drawn(b)).length === 1;
  check(ORDER_KINDS.every((a) => ORDER_KINDS.every((b) => share(a, b) === (placeOf(a) === placeOf(b)))), "and that is how the phone's chart gives them their places");
}

// ─────────────────────────────────────────────────────────────────────────
section("§3  An order moves only along its table");
// ─────────────────────────────────────────────────────────────────────────
{
  const PINNED: Record<MoveName, { from: OrderStatus[]; to: OrderStatus }> = {
    trigger: { from: ["open"], to: "triggered" },
    rearm: { from: ["triggered"], to: "open" },
    claim: { from: ["triggered"], to: "filling" },
    recover: { from: ["open", "triggered"], to: "filling" },
    release: { from: ["filling"], to: "triggered" },
    fill: { from: ["filling"], to: "filled" },
    fail: { from: ["filling"], to: "failed" },
    cancel: { from: ["open", "triggered"], to: "cancelled" },
    expire: { from: ["open", "triggered"], to: "expired" },
  };
  const same =
    Object.keys(MOVES).sort().join() === Object.keys(PINNED).sort().join() &&
    (Object.keys(PINNED) as MoveName[]).every(
      (k) => MOVES[k].to === PINNED[k].to && [...MOVES[k].from].sort().join() === [...PINNED[k].from].sort().join()
    );
  check(same, "the moves are exactly the pinned table");

  const moves = Object.keys(MOVES) as MoveName[];
  const into = (to: OrderStatus) => moves.filter((mv) => MOVES[mv].to === to);
  check(into("filled").join() === "fill" && MOVES.fill.from.join() === "filling", "an order becomes filled only by the fill move, only from filling");
  check(!canMove("filling", "cancel") && !canMove("filling", "expire"), "a fill in flight cannot be cancelled or expired");
  const ends: OrderStatus[] = ["filled", "failed", "cancelled", "expired"];
  check(
    ends.every((s) => moves.every((mv) => !canMove(s, mv))),
    "nothing leaves filled, failed, cancelled or expired"
  );
  check(
    ends.every((s) => moves.every((mv) => canMove(s, mv, true) === (mv === "fill" && s !== "filled"))) && !canMove("filling", "fill", true) && !canMove("open", "fill", true),
    "but by a fill that says it comes late, of an order that had not filled"
  );
  check(
    ORDER_STATUSES.every((s) => ends.includes(s) || moves.some((mv) => canMove(s, mv))),
    "every other status has a way on"
  );
  check(MOVES.claim.from.join() === "triggered", "a slide is accepted only on an order that is ready");

  // What each move writes about a fill, by running the moves themselves.
  // Only a fill writes the trade that proves an order; what a browser says is
  // never written there, so nobody can take a trade's name by reporting it.
  const base = sampleOrder();
  const at: Record<MoveName, OrderRecord> = {
    trigger: base,
    rearm: { ...base, status: "triggered" },
    claim: { ...base, status: "triggered", attention: "unconfirmed-attempt", fillReportedRef: "sig:old", fillReportedAt: 1 },
    recover: { ...base, status: "triggered", fillStartedAt: 5, attention: "unconfirmed-attempt" },
    release: { ...base, status: "filling", fillClaimId: "c", fillStartedAt: 5, fillReportedAt: 6, fillReportedRef: "sig:said" },
    fill: { ...base, status: "filling", fillClaimId: "c", fillStartedAt: 5, fillReportedAt: 6, fillReportedRef: "sig:said" },
    fail: { ...base, status: "filling", fillClaimId: "c", fillStartedAt: 5, fillReportedAt: 6, fillReportedRef: "sig:said" },
    cancel: base,
    expire: base,
  };
  const patches: Record<MoveName, Partial<OrderRecord>> = {
    trigger: movePatch(at.trigger, { type: "trigger", priceUsd: 1, notify: true }, 9),
    rearm: movePatch(at.rearm, { type: "rearm" }, 9),
    claim: movePatch(at.claim, { type: "claim", claimId: "n", attention: "unconfirmed-attempt" }, 9),
    recover: movePatch(at.recover, { type: "recover", claimId: "s", ref: "sig:late" }, 9),
    release: movePatch(at.release, { type: "release", attention: null, endedAt: 7 }, 9),
    fill: movePatch(at.fill, { type: "fill", ref: "sig:proved", at: 8, priceUsd: 1, tokensRaw: null, quoteRaw: null, tokens: null, usd: null, wallet: null }, 9),
    fail: movePatch(at.fail, { type: "fail", reason: "unconfirmed", endedAt: 7 }, 9),
    cancel: movePatch(at.cancel, { type: "cancel", reason: "user" }, 9),
    expire: movePatch(at.expire, { type: "expire" }, 9),
  };
  check(
    moves.every((mv) => ("fillRef" in patches[mv]) === (mv === "fill")) && patches.fill.fillRef === "sig:proved",
    "only a fill writes the trade that proves an order, and it writes the proof's, not the browser's"
  );
  check(
    !("fillStartedAt" in patches.release) && !("fillStartedAt" in patches.fail) && patches.release.fillEndedAt === 7,
    "a slide that ended keeps the time it began and the time it was over, so a trade that turns up late is held against both"
  );
  check(
    movePatch({ ...at.release, fillEndedAt: 6 }, { type: "release", attention: null, endedAt: 7 }, 9).fillEndedAt === 6 && !("fillEndedAt" in patches.recover),
    "... and one taken back and let go again was over when it first was: what the owner did by hand since is not the slide's"
  );
  check(
    patches.claim.fillEndedAt === null && patches.claim.attention === "unconfirmed-attempt",
    "a new slide starts its own time, and carries a warning that is not settled yet"
  );
  check(
    patches.recover.fillStartedAt === 5 && !("fillAttempts" in patches.recover),
    "a slide the server takes back is the same slide: its own time, and not counted as another"
  );
  check(
    patches.release.fillClaimId === null && patches.release.fillReportedRef === null && patches.release.fillReportedAt === null,
    "a slide that is let go leaves nothing of what was said about it"
  );
  // An exit that ends with its buy is closed for that reason and rings no bell.
  // An order its owner placed, whose end date has come, says so and rings.
  const exit: OrderRecord = { ...base, kind: "stop-loss", sizeUsd: null, sizePct: null, sizeTokens: 5, parentId: "a-buy" };
  check(
    movePatch(exit, { type: "expire" }, 9).closeReason === "partner-filled" && !moveRings({ type: "expire" }, exit) && patches.expire.closeReason === "expired" && moveRings({ type: "expire" }, base),
    "an order whose end date came tells its owner; a buy's own exit that ends with its buy does not"
  );

  // When a limit buy's fill is written, the exits it carried are kept in that
  // same transaction, by both stores: there is no moment in which the buy has
  // filled and its stop does not exist. Asked there too, and before them: has
  // what it brought in been sold already? Then it starts none. (What they do
  // is run in the stores' own checks.)
  const dbStore = code(join(LIB, "server/prismaStore.ts"));
  const ofMove = /async move\(([\s\S]*?)\n    \},/.exec(dbStore)?.[1] ?? "";
  const inside = /return await prisma\.\$transaction\(async \(tx\)[^{]*\{([\s\S]*?)\n        \}, TRANSACTION\);/.exec(ofMove)?.[1] ?? "";
  check(
    /const gone = kept\.type === "fill" && \(await alreadySold\(tx, \{ \.\.\.order, \.\.\.patch \}\)\);\s*const exits = kept\.type === "fill" && !gone \? exitRows\(\{ \.\.\.order, \.\.\.patch \}, now\) : \[\];/.test(inside) &&
      /for \(const row of exits\) startedExits\.push\(await keep\(tx, row, /.test(inside) &&
      !/\bprisma\./.test(inside),
    "a buy's own exits begin inside the transaction that writes its fill"
  );
  check(/exitsOf\(/.test(code(join(LIB, "memoryStore.ts"))), "and in the reference store too");
  const makers = libFiles.filter((p) => !p.endsWith(".check.ts") && /\bexitsOf\(/.test(code(p))).map(rel).sort().join();
  check(makers === "src/lib/orders/exits.ts,src/lib/orders/memoryStore.ts,src/lib/orders/server/prismaStore.ts", "and nothing else starts one", makers);
}

// ─────────────────────────────────────────────────────────────────────────
section("§4  The watcher's rules, and every self-check");
// ─────────────────────────────────────────────────────────────────────────
{
  const T = 1_800_000_000_000;
  const obs = (priceUsd: number, at: number): PriceObservation => ({ priceUsd, observedAt: at, source: "solana-curve" });
  const open = (kind: OrderKind, levelUsd: number, pendingSince: number | null = null): WatchedOrder => ({
    kind,
    levelUsd,
    status: "open",
    pendingSince,
    expiresAt: null,
  });

  const stop = open("stop-loss", 100);
  check(evaluateOrder(stop, null, T).type === "unpriced", "no price moves nothing");
  check(evaluateOrder(stop, obs(50, T - MAX_PRICE_AGE_MS - 1), T).type === "unpriced", "a price older than the limit moves nothing, however far past the level");
  check(evaluateOrder(stop, obs(0, T), T).type === "unpriced" && evaluateOrder(stop, obs(Number.NaN, T), T).type === "unpriced", "a price of nothing moves nothing");
  check(evaluateOrder(stop, obs(50, T + 60_000), T).type === "unpriced", "a price stamped in the future moves nothing");

  const first = evaluateOrder(stop, obs(99, T), T);
  check(first.type === "pending", "one sighting past the level only starts the count");
  const tooSoon = evaluateOrder(open("stop-loss", 100, T), obs(98, T + CONFIRM_AFTER_MS - 1), T + CONFIRM_AFTER_MS - 1);
  check(tooSoon.type === "none", "a second sighting too soon does not confirm");
  const sameReading = evaluateOrder(open("stop-loss", 100, T), obs(98, T), T + CONFIRM_AFTER_MS + 5_000);
  check(sameReading.type === "none", "the same reading seen twice is one sighting");
  const second = evaluateOrder(open("stop-loss", 100, T), obs(98, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
  check(second.type === "trigger", "a second sighting, long enough after, makes the order ready");
  const tooLate = evaluateOrder(open("stop-loss", 100, T), obs(98, T + CONFIRM_WITHIN_MS + 1), T + CONFIRM_WITHIN_MS + 1);
  check(tooLate.type === "pending", "a first sighting too old to confirm starts the count again");
  const wentBack = evaluateOrder(open("stop-loss", 100, T), obs(101, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
  check(wentBack.type === "clear-pending", "a sighting that did not hold drops the count");

  for (const kind of ORDER_KINDS) {
    const at = evaluateOrder(open(kind, 100, T), obs(100, T + CONFIRM_AFTER_MS), T + CONFIRM_AFTER_MS);
    const waiting = evaluateOrder(open(kind, 100), obs(ORDER_WAITS_ABOVE[kind] ? 99.99 : 100.01, T), T);
    check(at.type === "trigger" && waiting.type === "none", `${kind}: reached at its level, waiting on its own side of it`);
  }

  const ready: WatchedOrder = { kind: "stop-loss", levelUsd: 100, status: "triggered", pendingSince: null, expiresAt: null };
  check(evaluateOrder(ready, obs(100 * (1 + REARM_BAND_FRACTION), T), T).type === "none", "a ready order stays ready inside the band");
  check(evaluateOrder(ready, obs(100 * (1 + REARM_BAND_FRACTION) + 0.01, T), T).type === "rearm", "and goes back to waiting past it");
  check(evaluateOrder(ready, null, T).type === "unpriced", "a ready order with no price stays as it is");
  check(evaluateOrder({ ...stop, expiresAt: T }, null, T).type === "expire", "an end date needs no price");

  // A stock's price is one market feed's, and an answer of it is kept a minute.
  const feed = (priceUsd: number, at: number): PriceObservation => ({ priceUsd, observedAt: at, source: "stock-venue" });
  check(
    STOCK_CONFIRM_AFTER_MS >= 60_000 &&
      evaluateOrder(open("limit-buy", 100, T), feed(98, T + STOCK_CONFIRM_AFTER_MS - 1), T + STOCK_CONFIRM_AFTER_MS - 1).type === "none" &&
      evaluateOrder(open("limit-buy", 100, T), feed(98, T + STOCK_CONFIRM_AFTER_MS), T + STOCK_CONFIRM_AFTER_MS).type === "trigger",
    "a stock's two sightings are a full minute apart, so one bad answer of its feed is never both"
  );
  check(
    evaluateOrder({ ...stop, lastPriceAt: T }, obs(50, T - 1), T).type === "none" && evaluateOrder({ ...open("stop-loss", 100, T - CONFIRM_AFTER_MS - 5_000), lastPriceAt: T }, obs(50, T - 1), T).type === "none",
    "a reading older than the last one an order was judged on decides nothing"
  );

  // A stock's level is dollars for a share, and a split changes what a share
  // is. A reading is taken in the order's own shares before it is judged, or a
  // buy would be ready at once for a fall in price that never happened.
  {
    const placed = { sharesPerToken: 1, levelUsd: 400, placedPriceUsd: 500, triggeredPriceUsd: null };
    const told = (priceUsd: number, sharesPerToken: number) => ({ ...feed(priceUsd, T), sharesPerToken });
    const buy = open("limit-buy", 400);
    check(
      evaluateOrder(buy, told(50, 10), T).type === "pending" && evaluateOrder(buy, inShares(told(50, 10), 1), T).type === "none" && inShares(told(50, 10), 1).priceUsd === 500,
      "a stock that splits brings no order nearer to its level: its price is taken in the order's own shares"
    );
    check(splitInto(placed, 10)?.levelUsd === 40 && evaluateOrder(open("limit-buy", 40), told(50, 10), T).type === "none", "and an order put into the new ones is no nearer to it either");
    check([1.0028, 1.02, 1.1, 1 / 1.1].every((is) => splitInto(placed, is) === null && inShares(told(399, is), 1).priceUsd === 399), "a dividend moves nothing");
    const service = code(join(LIB, "service.ts"));
    check(
      /const same = told \? await inTheSameShares\(listed, told, now\) : \{ order: listed, obs: null \};\s*if \(!same \|\| \(same\.order\.status !== "open" && same\.order\.status !== "triggered"\)\) continue;\s*const \{ order \} = same;\s*const d = evaluateOrder\(\{ \.\.\.order, status: same\.order\.status \}, same\.obs, now\);/.test(service) &&
        /const same = await inTheSameShares\(order, read\.observation, deps\.now\(\)\);\s*if \(!same\) return no\(refusal\("BUSY"\)\);\s*const \{ order: today, obs \} = same;\s*const got = priceOf\(\{ ok: true, observation: obs \}, deps\.now\(\)\);/.test(service) &&
        /if \(!levelReached\(order\.kind, fresh\.priceUsd, today\.levelUsd\)\) \{/.test(service),
      "the watcher and a slide both judge an order in its own shares, whoever counted them otherwise"
    );
    check(
      (service.match(/putInShares\(/g) ?? []).length === 1 &&
        /const next = splitInto\(order, await prices\.sharesPerToken\(pricedAsset\(order\)\)\);[\s\S]{0,420}?store\.putInShares\(order\.id, order\.sharesPerToken as number, next, price, now\)/.test(service) &&
        /shares: readSharesPerToken,/.test(code(join(LIB, "server/prices.ts"))) &&
        !/stocks\/stock(?:Shares|Prices)/.test(code(join(LIB, "server/pricesShares.ts"))),
      "an order is put into new shares by the token's own word, read from its chain, and by no process's memory of it"
    );
    check(
      /const shown = p\.seenPriceUsd \?\? p\.levelUsd;\s*if \(resolved\.kind === "stock" && isSplit\(shown \/ told\.priceUsd\)\) \{\s*const other = inShares\(told, await prices\.sharesPerToken\(priced\)\);\s*if \(nearerTo\(shown, told\.priceUsd, other\.priceUsd\) === "b"\) told = other;\s*\}\s*const fresh = priceOf\(\{ ok: true, observation: told \}, deps\.now\(\)\);\s*if \(!fresh\) return no\(refusal\("PRICE_UNAVAILABLE"\)\);\s*if \(resolved\.kind === "stock" && p\.seenPriceUsd !== null && isSplit\(p\.seenPriceUsd \/ fresh\.priceUsd\)\) \{\s*return no\(refusal\("PRICE_MOVED", \{ priceUsd: fresh\.priceUsd \}\)\);\s*\}\s*const wrongSide = checkSide\(p\.kind, p\.levelUsd, fresh\.priceUsd\);/.test(service) &&
        /sharesPerToken: resolved\.kind === "stock" \? \(told\.sharesPerToken \?\? null\) : null,/.test(service),
      "a new order is kept in the shares its owner's chart was drawn in, and a chart that shows another price places nothing: its owner is told what it is"
    );
    check(
      /async putInShares\([\s\S]{0,420}?status: \{ in: WATCHED_ROW_STATUSES \},\s*sharesPerToken: sharesText\(was\),\s*AND: \[notNewerThan\(price\.observedAt\)\],/.test(code(join(LIB, "server/prismaStore.ts"))),
      "and an order is put in new shares once: only from the count it has, never under a slide, never on old news"
    );
  }

  // Where a price comes from. pricesDecide.check.ts runs the rules; these say
  // that the readers use them.
  const evmPrices = code(join(LIB, "server/pricesEvm.ts"));
  const solanaPrices = code(join(LIB, "server/pricesSolana.ts"));
  check(
    /chainReadingTime\(askedAt, chainSeconds\)/.test(evmPrices) && /chainReadingTime\(sentAt, chainSeconds\)/.test(solanaPrices) && !/observedAt:\s*Date\.now\(\)/.test(evmPrices + solanaPrices),
    "a chain's price carries the chain's own time: a node that has stopped following the chain is not believed"
  );
  check(
    /const then = atBlock\(node, block\.value\.number\);/.test(evmPrices) && /readFacts\(then, curve, w\.token\)/.test(evmPrices) && (evmPrices.match(/readFacts\(/g) ?? []).length === 2,
    "everything one Robinhood price is made of is read at one and the same block"
  );
  check(
    [evmPrices, solanaPrices].every((c) => (c.match(/createRateCheck\(\{/g) ?? []).length === 1 && /pool: async \(\) => \(await stockMarks\(/.test(c)) && /oracle: fetchEthUsd,/.test(evmPrices) && /oracle: fetchSolUsd,/.test(solanaPrices),
    "a jump in what a SOL or an ETH is worth is believed only when a second source says so too"
  );
  {
    // A purse and a proof are in dollars too, and one free feed that turns the
    // server away must not refuse an order or leave a fill without its price.
    const alone = runtimeFiles.filter((p) => /solUsdOracle/.test(code(p))).map((p) => rel(p));
    check(
      alone.sort().join() === ["src/lib/orders/server/pricesEvm.ts", "src/lib/orders/server/pricesSolana.ts"].join(),
      `every dollar here is at that one rate, and nothing asks the oracle by itself${alone.length === 2 ? "" : `: ${alone.join(", ")}`}`
    );
    check(
      /const solUsd = usdWithin\(solRate, RATE_FOR_A_PROOF_MS\);[\s\S]*?getParsedTransaction\([\s\S]*?await solUsd\)/.test(code(join(LIB, "server/evidenceSolana.ts"))) &&
        /const ethUsd = usdWithin\(ethRate, RATE_FOR_A_PROOF_MS\);[\s\S]*?getTransactionReceipt\([\s\S]*?await ethUsd\)/.test(code(join(LIB, "server/evidenceEvm.ts"))),
      "a proof asks for the rate beside the chain and not after it, and waits only so long for it"
    );
  }
  const marks = code(join(ROOT, "src/lib/stocks/stockPrices.ts"));
  check(
    /if \(!quoteHasPrice\(chain, p\.quote\)\) continue;/.test(marks) && (marks.match(/"(?:0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{43,44})"/g) ?? []).length === 6,
    "a stock's pool counts only when what it is priced in has a price of its own"
  );
  check(
    /priceUsd: pool\.usd \/ per,/.test(marks) && /sharesPerToken: per,/.test(marks) && /priceUsd: mark\.priceUsd,/.test(code(join(LIB, "server/pricesDecide.ts"))),
    "a stock's price is dollars for one share, by the app's one reader of them, and is not scaled again"
  );

  // The self-checks, by name: one that was renamed, moved or deleted fails
  // here, it does not quietly stop being run.
  const NAMED = [
    "capability", "evaluate", "exits", "fill", "fillFlow", "funds", "hooks", "machine", "notice", "rules", "service", "spot", "view",
    "server/edges", "server/evidenceMatch", "server/pricesDecide", "server/prismaStore", "server/routes",
  ];
  const missing = NAMED.filter((n) => !existsSync(join(LIB, `${n}.check.ts`)));
  check(missing.length === 0, `the ${NAMED.length} self-checks are where they belong`, missing.join(", "));
  // Each is its own process and none depends on another, so they run side by
  // side (three at a time: this also runs on small machines).
  const files = libFiles.filter((p) => p.endsWith(".check.ts")).sort();
  // One that waits for what never comes ends in the middle, with no error and
  // nothing said. Whoever runs it by itself is told.
  const silent = files.filter((p) => /\bawait /.test(code(p)) && !/process\.on\("exit", \(\) => \{\s*if \(finished\) return;/.test(code(p))).map(rel);
  check(silent.length === 0, "a self-check that stops in the middle says so", silent.join(", "));
  const results = await runSelfChecks(files, 3);
  for (const file of files) {
    const { status, output } = results.get(file) ?? { status: 1, output: "it was not run" };
    const lines = output.trim().split("\n");
    // A check counts itself: "name: N passed, M failed". One that ends any
    // other way has not said that it passed.
    const last = lines.filter((l) => /: \d+ passed, 0 failed/.test(l)).pop() ?? "";
    const troubled = lines.filter((l) => /^(FAIL|KNOWN)\b/.test(l));
    check(
      status === 0 && last !== "" && troubled.length === 0,
      `${rel(file)}: ${last || (lines[lines.length - 1] ?? "")}`,
      troubled.slice(0, 2).join(" | ") || `exit ${status}`
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
section("§5  Who may write what");
// ─────────────────────────────────────────────────────────────────────────
{
  const srcFiles = walk(join(ROOT, "src"));
  const STORE = "src/lib/orders/server/prismaStore.ts";

  // Only the store writes the orders tables. Anywhere in src.
  const WRITE = /\bspotOrder(Event)?\s*\.\s*(create|createMany|update|updateMany|upsert)\b/;
  const writers = srcFiles.filter((p) => !p.endsWith(".check.ts") && WRITE.test(code(p))).map(rel);
  check(writers.length === 1 && writers[0] === STORE, "only the store writes the orders tables", writers.join(", "));
  const DELETE = /\bspotOrder(Event)?\s*\.\s*(delete|deleteMany)\b|DELETE\s+FROM\s+"SpotOrder/i;
  const deleters = srcFiles.filter((p) => !p.endsWith(".check.ts") && DELETE.test(code(p))).map(rel);
  check(deleters.length === 0, "nothing deletes an order or a line of its history", deleters.join(", "));
  const rawSql = srcFiles
    .filter((p) => !p.endsWith(".check.ts") && /"SpotOrder(Event)?"/.test(code(p)) && /\$(executeRaw|queryRaw)/.test(code(p)))
    .map(rel);
  check(rawSql.every((p) => p === STORE), "no raw SQL touches the orders tables outside the store", rawSql.join(", "));

  // Routes: nothing but the service.
  check(ownerRoutes.length === 5, "the five owner routes exist", ownerRoutes.map(rel).join(", "));
  check(cronRoute.length === 1, "one watcher route", cronRoute.map(rel).join(", "));
  const dbRoutes = apiFiles.filter((p) => /\bprisma\b\s*\.|@\/lib\/prisma["']|\bspotOrder\b/.test(code(p))).map(rel);
  check(dbRoutes.length === 0, "no orders route touches the database itself", dbRoutes.join(", "));
  const statusWriters = apiFiles.filter((p) => /status\s*:\s*["'](open|triggered|filling|filled|failed|cancelled|expired|OPEN|TRIGGERED|FILLING|FILLED|FAILED|CANCELLED|EXPIRED)["']/.test(code(p))).map(rel);
  check(statusWriters.length === 0, "no route writes an order's status", statusWriters.join(", "));

  // The owner's routes: the session, a rate limit, and no account id from a request.
  const helperFiles = apiFiles.filter((p) => !p.endsWith("/route.ts"));
  const helperCode = helperFiles.map(code).join("\n");
  for (const p of ownerRoutes) {
    const c = code(p);
    const usesHelper = helperFiles.some((h) => {
      const name = h.split("/").pop()!.replace(/\.tsx?$/, "");
      return new RegExp(`from\\s+["'][./@a-zA-Z/_-]*${name}["']`).test(c);
    });
    const auth = /\brequireUser\s*\(/.test(c) || (usesHelper && /\brequireUser\s*\(/.test(helperCode));
    const limited = /\brateLimit\s*\(/.test(c) || (usesHelper && /\brateLimit\s*\(/.test(helperCode));
    check(auth, `${rel(p)}: the account comes from the session`);
    check(limited, `${rel(p)}: rate limited`);
    check(!/\bisCronAuthorized\b|\bisAdminUser\b/.test(c), `${rel(p)}: no other way in`);
  }
  // The account is the session's, and it is the only one a route is handed.
  const lib = helperFiles.filter((h) => h.endsWith("/_lib.ts")).map(code).join("\n");
  check(
    (lib.match(/\baccount\s*:\s*me\.id\b/g) ?? []).length === 1 && (lib.match(/\baccount\s*:/g) ?? []).length === 2,
    "the account a route is handed is the session's own, set in one place"
  );
  const otherAccount = apiFiles.filter((p) => /(body|b|query|params|headers|req|json)\b[^;\n]{0,40}(\.|\[["'])account\b|\baccount\s*=|\.get\(["'](x-)?(user|account)/i.test(code(p))).map(rel);
  check(otherAccount.length === 0, "and no route reads one from anywhere else", otherAccount.join(", "));
  for (const p of ownerRoutes) {
    const c = code(p);
    const calls = [...c.matchAll(/service\.(\w+)\(\s*([\w.]+)?/g)].filter((m) => m[1] !== "placeable");
    check(calls.length > 0 && calls.every((m) => m[2] === "account"), `${rel(p)}: every call to the service is for that account`, calls.map((m) => `${m[1]}(${m[2] ?? ""})`).join(", "));
  }
  check(/if \(!gate\.ok\) return neverKept\(rateLimited\(gate\.retryAfterMs\)\);/.test(lib), "a rate limit that is reached ends the request");
  check(/if \(!signedOut\(e\)\) throw e;\s*return json\(\{ error: "UNAUTHORIZED" \}, 401\);/.test(lib), "and so does a missing session");
  // What the system will do is sent as it is, not as the switches would have it.
  const bare = apiFiles.filter((p) => /service\.system\s*\(/.test(code(p))).map(rel);
  const says = ownerRoutes.filter((p) => /orders\/route\.ts$|orders\/check\/route\.ts$/.test(p));
  check(bare.length === 0 && says.length === 2 && says.every((p) => /await systemNow\(service\)/.test(code(p)) && /\bsystem\b/.test(code(p))), "every list says what the system will do right now, the watcher's real state included", bare.join(", "));
  const everyApi = apiFiles.map(code).join("\n");
  check(!/(?<!await\s)\brateLimit\s*\(/.test(everyApi.replace(/import[^;]+;/g, "")), "every rate limit is awaited (an un-awaited one answers 429 to everyone)");
  const idFromRequest = apiFiles.filter((p) => /\b(body|json|b|input|payload|searchParams|query|params|headers)\b[^;\n]{0,60}\buserId\b/.test(code(p))).map(rel);
  check(idFromRequest.length === 0, "no route takes an account id from a request", idFromRequest.join(", "));
  if (cronRoute.length === 1) {
    const c = code(cronRoute[0]);
    check(/if \(!\(await isCronAuthorized\(req\)\)\) return json\(\{ error: "UNAUTHORIZED" \}, 401\);/.test(c), "the watcher's route has the cron's own auth, and a caller without it goes no further");
    check(/looked:\s*\(next\)\s*=>\s*markLooked\(lookedName\(scope\), next\)/.test(c), "and writes down each look it finished, and where one that was cut short stopped");
    check(/from:\s*\(\)\s*=>\s*lookStoppedAt\(lookedName\(scope\)\)/.test(c), "and the next look goes on from there, so no order is left out of every look");
    check(/if \(sawNothing\(totals\)\) return json\(\{ error: "SWEEP_BLIND"/.test(c), "a run that could read no price is never reported as a good one");
    check(/export const maxDuration\s*=\s*60\b/.test(c), "and a bounded run");
    check(!/\brequireUser\b/.test(c), "and takes no owner's session");
  }

  // The service: filled in exactly one place, from proof; statuses only by moves.
  const svc = code(join(LIB, "service.ts"));
  const fills = svc.match(/type\s*:\s*"fill"/g) ?? [];
  check(fills.length === 1, "the service makes an order filled in exactly one place", `${fills.length} places`);
  const finish = /async function finish\s*\(([\s\S]*?)\n  \)(?:\s*:[^{]*)?\s*\{([\s\S]*?)\n  \}/.exec(svc);
  check(!!finish && /type\s*:\s*"fill"/.test(finish[2]), "that place is `finish`");
  check(!!finish && /Extract<\s*EvidenceResult\s*,\s*\{\s*state\s*:\s*"confirmed"\s*\}\s*>/.test(finish[1]), "and `finish` takes only confirmed proof");
  // One function's own text, up to the brace that closes it.
  const bodyOf = (name: string) => new RegExp(`async function ${name}\\s*\\([\\s\\S]*?\\n  \\}\\n`).exec(svc)?.[0] ?? "";
  // A trade the server FOUND BY ITSELF fills an order only if it fits its
  // size and is no other order's. There is ONE search in the service; the
  // source asks it about every trade it meets, and what the source answers
  // with was taken there or is asked about again. Every proof comes from that
  // search or from the check of a trade the browser named.
  const searchBody = bodyOf("search");
  const whoseBody = bodyOf("whose");
  const discovers = (svc.match(/evidence\.discover\s*\(/g) ?? []).length;
  check(
    discovers === 1 &&
      /const verdict = await whose\(order, met, priceUsd, \{ sentNothing, ending \}, soFar\);/.test(searchBody) &&
      /const r = await evidence\.discover\(sought, accept\);/.test(searchBody) &&
      /const verdict = taken\.has\(r\.ref\) \? "take" : await accept\(metOf\(r\)\);/.test(searchBody) &&
      (searchBody.match(/return r;/g) ?? []).length === 1 &&
      /if \(verdict === "take" && !tooSoon\) return r;/.test(searchBody),
    "every trade the server finds by itself is asked about before it fills an order",
    `${discovers} searches`
  );
  check(
    /const mine = fitOf\(order, met\.size, priceUsd\);\s*if \(mine\.fit === "other"\) return "unlikely";\s*if \(mine\.fit === "unknown"\) return "unclear";/.test(whoseBody) &&
      (whoseBody.match(/"take"/g) ?? []).length === 1 &&
      whoseBody.indexOf("fitOf(order") < whoseBody.indexOf('"take"'),
    "it must fit the order's size, and where nobody can say how large it was nothing is concluded"
  );
  check(
    /\{\s*if \(elsewhere\(order, met\.wallet\)\) return "unlikely";/.test(whoseBody) &&
      /const elsewhere = \(o: OrderRecord, wallet: string \| null \| undefined\): boolean =>\s*o\.fillWallet !== null && !!wallet && wallet !== o\.fillWallet;/.test(svc),
    "and it must have been made from the wallet that the slide was made from"
  );
  check(
    /const naming = mayStillName\(them, now\);\s*if \(theirs\.fit === "other" && !naming\) continue;\s*soFar\.contested\.add\(met\.ref\);\s*if \(naming \|\| mayStillName\(me, now\)\) wait = true;/.test(whoseBody) &&
      /if \(wait\) \{\s*soFar\.waiting = true;\s*return "unclear";\s*\}\s*if \(leftTo === null\) return "take";/.test(whoseBody),
    "and it is not taken while another of the owner's slides may still name it, or while it fits another better"
  );
  check(
    /const step = \(c: Claim\) => \(tokensOf\(c\.order\) === null \? SAME_FIT_STEP : SAME_COUNT_STEP\);\s*const steps = \(c: Claim\) => Math\.round\(c\.off \/ step\(c\)\) \+ \(over\(c\) \? OVER_FIT_STEPS : 0\);\s*return steps\(a\) < steps\(b\);/.test(svc) &&
      SAME_COUNT_STEP < SAME_FIT_STEP &&
      Math.round((1 / FOUND_TRADE_ALL_OF_IT - 1) / SAME_COUNT_STEP) === 0 &&
      /\? \(1 - size\.shareLeft\) \/ size\.shareSold : 1;\s*const sold = left > 1 && left <= 1 \/ \(1 - TRANSFER_CUT_MOST\) \? ratio \* left : ratio;/.test(svc) &&
      /if \(allThereWas && sold < 1\) return \{ fit: "fits", off: Math\.min\(off, SAME_COUNT_STEP\) \};/.test(svc),
    "which is told finely where the server counted the tokens out, by what left the wallet where the token keeps a cut, and never so finely that an order's own sale is not its own"
  );
  check(
    /const found = await search\(order, priceUsd\);\s*if \(found\.state === "unavailable" && \(found\.why === SEARCHED_TOO_OFTEN \|\| found\.why === ANOTHERS_SLIDE\)\) return;\s*await store\.stampSearched\(order\.id, now\)/.test(bodyOf("lookAgain")),
    "and a look at an order that was let go, which another's slide stood in the way of, is due again at once"
  );
  const proofs = [...svc.matchAll(/await (search|evidence\.check)\s*\(/g)].map((m) => m[1]).sort().join();
  const finishes = [...svc.matchAll(/await finish\s*\(\s*([\w.]+)\s*,\s*(\w+)/g)].map((m) => m[2]).sort().join();
  const takesBack = [...svc.matchAll(/(?:await|return) takeBack\s*\(\s*\w+\s*,\s*(\w+)\s*,\s*(\w+)/g)].map((m) => m[2]).sort().join();
  check(
    proofs === "evidence.check,evidence.check,search,search,search,search,search,search,search,search,search" && finishes === "found,found,landed,last,late,proof,proof,r,r" && takesBack === "earlier,found,found,found,late,null" && (svc.match(/\btakeBack\s*\(/g) ?? []).length === 7,
    "and nothing but the search and the check of a named trade is ever taken as proof",
    `${proofs}; fills by ${finishes}; taken back with ${takesBack}`
  );
  check(
    /=> \{\s*if \(order\.fillReportedRef !== null\) \{\s*if \(!isNamedBy\(order, met\)\) return "theirs";\s*if \(met\.settling\) return "unclear";\s*taken\.add\(met\.ref\);\s*return "take";\s*\}/.test(searchBody),
    "what a slide's own browser has named is the only trade a search takes for it, whatever its size, and nothing else that is met says anything"
  );
  check(
    /const sought: EvidenceOrder =\s*order\.fillReportedRef === null\s*\? \{ \.\.\.evidenceOrder\(order\), notAfter: Math\.max\(lastMoment\(order\), sentNothing \? deps\.now\(\) : 0\) \}\s*: \{ \.\.\.asNamed\(order\), named: order\.fillReportedRef \};/.test(searchBody) &&
      (code(join(LIB, "server/evidenceSolana.ts")).match(/isSought\(order, /g) ?? []).length === 1 &&
      (code(join(LIB, "server/evidenceEvm.ts")).match(/isSought\(order, /g) ?? []).length === 1 &&
      (code(join(LIB, "server/evidenceStock.ts")).match(/isSought\(order, /g) ?? []).length === 1,
    "and each of the three readers is told that name, looks at no other trade for it, and goes as far back for it as that trade is checked"
  );
  // A report that comes late never takes a WAITING order out of the
  // watcher's sight without proof of its trade.
  check(
    /return \(order\.status === "triggered" \? await takeBack\(order, ref, null, now\) : null\) \?\? "again";/.test(bodyOf("namedLate")),
    "a waiting order is taken back into a slide only with proof of that slide's trade"
  );
  check(
    /if \(!back\.ok\) \{\s*const is = back\.current;\s*if \(!proof \|\| !is \|\| is\.status === "open" \|\| is\.status === "triggered" \|\| is\.status === "filled"\) return null;\s*if \(named === null && is\.status === "filling" && is\.fillReportedRef !== null && !isNamedBy\(is, metOf\(proof\)\)\) return null;\s*return \(await finish\(is, proof, null, now, undefined, until\)/.test(bodyOf("takeBack")),
    "a trade that is proved is not dropped because its order was ended, or slid on again, while it was being looked for; only one that nobody named yields to a slide that has named its own"
  );
  check(
    /\{ type: "release", attention: attention \?\? order\.attention, endedAt, notify: true \}/.test(bodyOf("release")),
    "a slide the server lets go of by itself tells its owner, and keeps a warning that is not settled"
  );
  // Every order is judged before any slide's proof is looked for.
  const sweepBody = /async sweep\(opts = \{\}\) \{([\s\S]*?)\n    \},/.exec(svc)?.[1] ?? "";
  check(
    sweepBody.indexOf("judgeAll(") > 0 && sweepBody.lastIndexOf("settleAll(") > sweepBody.lastIndexOf("judgeAll("),
    "a look judges every order before it looks for any slide's proof"
  );
  // "Cannot tell" never lets a slide go.
  const settleBody = bodyOf("settle");
  const cannotTell = /\n    if \(r\.state === "unavailable"\) \{([\s\S]*?)\n    \}/.exec(settleBody)?.[1] ?? "";
  const namedUnread = /\n      if \(r\.state === "unavailable"\) \{([\s\S]*?)\n      \}/.exec(settleBody)?.[1] ?? "";
  check(
    cannotTell !== "" && /^\s*if \(!pastCap\(order, r, waited, now\)\) return;/.test(cannotTell) && /giveUp\s*\(/.test(cannotTell) && !/release\s*\(/.test(cannotTell) &&
      /^\s*if \(pastCap\(order, r, waited, now\)\) await giveUp\(order, now, tally\);\s*return;\s*$/.test(namedUnread),
    "while the proof's source cannot tell, a slide is never let go; only given up on at the cap"
  );
  // A chain's address is many nodes: one of them may be behind.
  check(
    /const inItsTime = waited <= FILL_EVIDENCE_WINDOW_MS\[order\.assetKind\];/.test(settleBody) &&
      /if \(shown\.state === "not-found" && inItsTime\) return;\s*const r = shown\.state === "not-found" \? await search\(order, priceUsd\) : shown;\s*if \(r\.state === "confirmed"\) \{/.test(settleBody) &&
      /if \(shown\.state === "rejected"\) return release\(order, shown\.traded \? "unconfirmed-attempt" : null, shown\.why, now, tally, until\);\s*return release\(order, "unconfirmed-attempt", "the reported trade was never found", now, tally, until\);\s*\}/.test(settleBody) &&
      (settleBody.match(/"the reported trade was never found"/g) ?? []).length === 1,
    "and a named trade that nobody has seen in its time is searched for before its slide is let go"
  );
  check(
    /const shown = await evidence\.check\(asNamed\(order\), order\.fillReportedRef\);\s*const inItsTime = [^;]*;\s*if \(shown\.state === "not-found" && !inItsTime && deps\.now\(\) >= \(until \?\? Number\.POSITIVE_INFINITY\)\) \{\s*if \(tally\) tally\.deferred \+= 1;\s*return;\s*\}\s*await store\.stampChecked\(\[order\.id\], now, null\)\.catch\(\(\) => \{\}\);/.test(settleBody),
    "and one that a look had no time left to search for is not marked as looked at: it goes first in the next"
  );
  check(
    /if \(r\.settling\) return since > FILL_SETTLING_CAP_MS;\s*if \(r\.unread \|\| r\.why === SEARCHED_TOO_OFTEN\) return since > FILL_LONGEST_MS;\s*return waited > FILL_UNKNOWN_CAP_MS;/.test(svc) &&
      FILL_UNKNOWN_CAP_MS < FILL_LONGEST_MS && FILL_LONGEST_MS < FILL_SETTLING_CAP_MS && PRIOR_SLIDE_SEARCH_MS >= FILL_LONGEST_MS,
    "and the cap is the longer, the likelier it is that the answer still comes: a source that is down, a buy that is on its way"
  );
  // No order ends over a slide that nobody has settled: not by its owner, not
  // by a new one that takes its place, not by its date.
  const lastLookBody = bodyOf("lastLook");
  const cancelBody = /async cancel\(userId, id, askedAt = null\) \{([\s\S]*?)\n    \},/.exec(svc)?.[1] ?? "";
  const putAwayBody = /async putAway\(userId, id\) \{([\s\S]*?)\n    \},/.exec(svc)?.[1] ?? "";
  const placeBody = /async place\(userId, body, opts = \{\}\) \{([\s\S]*?)\n    \},/.exec(svc)?.[1] ?? "";
  const first = (text: string, a: string, b: string) => text.indexOf(a) > 0 && text.indexOf(a) < text.indexOf(b);
  check(
    /^async function lastLook[\s\S]*?if \(!unsettled\(order, now\)\) return null;\s*const found = await search\(/.test(lastLookBody) &&
      first(cancelBody, "await lastLook(", "await store.move(id, takeDown") &&
      (cancelBody.match(/store\.move\(/g) ?? []).length === 2 &&
      first(placeBody, "await lastLook(", "store.place(") &&
      (placeBody.match(/store\.place\(/g) ?? []).length === 1 &&
      first(bodyOf("endAfterLook"), "await lastLook(", 'type: "expire"') &&
      /case "expire": \{\s*if \(unsettled\(order, now\)\) break;/.test(svc),
    "an order whose last slide nobody has settled ends only after one more look for that slide's trade"
  );
  // One that stands over nothing is ended first, by the sale or with its buy,
  // and looked for right after: nobody else ever would.
  check(
    /if \(out\.ok\) \{[\s\S]*?await lookAfter\(out\.cancelledPartners, now, tally, until\);\s*return "filled";\s*\}/.test(bodyOf("finish")) &&
      first(putAwayBody, "await lookAfter(out.cancelledExits, now);", "return yes(") &&
      /for \(const o of ended\.filter\(\(e\) => slideUnknown\(e, now\)\)\.slice\(0, SETTLES_PER_ACCOUNT\)\) \{\s*if \(deps\.now\(\) >= until\) return;\s*const found = await search\(o, await priceNow\(o\), \{ ending: true, lastCall: true \}\);\s*if \(found\.state === "confirmed"\) await finish\(o, found, null, now, tally, until\)\.catch\(\(\) => \{\}\);/.test(bodyOf("lookAfter")) &&
      (bodyOf("settleAll").match(/deps\.now\(\), tally, until\)/g) ?? []).length === 3 &&
      /await lookAfter\(out\.cancelledPartners, now, tally, until\);\s*\}\s*$/.test(bodyOf("release")) &&
      /if \(out\?\.ok\) await lookAfter\(out\.cancelledPartners, now, undefined, until\);/.test(bodyOf("takeBack")) &&
      /"nothing was sent", now\)\.catch\(\(\) => \{\}\);\s*await lookAfter\(out\.cancelledPartners, now\);/.test(svc) &&
      /const out = await store\.putAway\(buy\.id, buy\.userId, now\);\s*if \(!out\.ok\) continue;\s*ended = true;\s*await lookAfter\(out\.cancelledExits, now\);/.test(bodyOf("endSoldBuys")) &&
      (svc.match(/type: "release"/g) ?? []).length === 3 &&
      (svc.match(/await lookAfter\(/g) ?? []).length === 6,
    "and one that a sale of everything ends, or the end of its buy, or of another slide, is looked for right after, inside the watcher's own time"
  );
  const waitsForIt = /if \(found === "soon"\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);/;
  check(
    /if \(found\.why === SEARCHED_TOO_OFTEN\) return "soon";\s*if \(found\.settling \|\| found\.why === ANOTHERS_SLIDE\) return now - \(order\.fillStartedAt \?\? now\) <= PRIOR_SLIDE_WAIT_MS \? "soon" : "unread";\s*return found\.maybe && mayTurnUp\(order, now\) \? "soon" : "unread";/.test(lastLookBody) &&
      /const mayTurnUp = \(o: OrderRecord, now: number\): boolean => now <= lastMoment\(o\) \+ FILL_SHOWN_WITHIN_MS;/.test(svc) &&
      waitsForIt.test(cancelBody) &&
      first(cancelBody, 'if (found === "soon")', "await store.move(id, takeDown") &&
      /if \(found === "soon"\) soon = true;/.test(placeBody) &&
      /askOnly: soon \|\| deps\.now\(\) - Math\.min\(now, p\.sentAt \?\? now\) > PLACE_ANSWER_WITHIN_MS,/.test(placeBody) &&
      /: out\.code === "BUSY" && soon\s*\? SLIDE_CHECKING/.test(placeBody) &&
      /if \(found === "soon" \|\| found === "unread"\) return void \(await store\.stampChecked\(/.test(bodyOf("endAfterLook")),
    "and not while that will be known in minutes: a trade is there that may be that slide's, or only the account's searches are used up; and its owner waits no longer than that"
  );
  check(
    /if \(o\.status === "filling" \|\| ends\(o\)\) return settleAt\(o\);\s*if \(!unsettled\(o, deps\.now\(\)\)\) return Number\.POSITIVE_INFINITY;/.test(bodyOf("settleAll")) &&
      /slides\.push\(\.\.\.page\.filter\(\(o\) => o\.status === "filling" \|\| unsettled\(o, began\)\)\);/.test(sweepBody),
    "and while such an order stands, the watcher goes on looking for it"
  );
  check(
    /const next = nextLookAt\(o\);\s*const nameless = orders\.filter\(\(x\) => x\.userId === o\.userId && x\.fillReportedRef === null\);\s*return next <= deps\.now\(\) && besideASlide\(o, nameless\) \? deps\.now\(\) : next;/.test(bodyOf("settleAll")),
    "... after every other, where a slide of its owner's is under way there and has named no trade: its own look may have to wait for that one, and is due until it is over"
  );
  check(
    /o\.status === "filling" \? t : Math\.min\(t, o\.lastCheckedAt \?\? o\.createdAt\)/.test(svc),
    "a look cut short begins with whoever has waited longest, and a new order has only just begun to wait"
  );
  // Nothing is traded on top of a trade that may still be landing.
  const beginBody = /async beginFill\(userId, id, body\) \{([\s\S]*?)\n    \},/.exec(svc)?.[1] ?? "";
  check(
    /const cannotTell = earlier\.maybe \|\| o\.attention !== null \|\| earlier\.why === SEARCHED_TOO_OFTEN;\s*const waits = !long \|\| ORDER_SIDE\[o\.kind\] === "buy" \|\| earlier\.why === ANOTHERS_SLIDE \|\| earlier\.why === SEARCHED_TOO_OFTEN;\s*if \(cannotTell && waits\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);/.test(beginBody) &&
      beginBody.indexOf("await search(") > 0 &&
      beginBody.indexOf("await search(") < beginBody.indexOf('type: "claim"'),
    "a new slide waits while the last one's trade is there and cannot be judged, or could not be looked for"
  );
  check(
    first(beginBody, "await search(", "if (order.expiresAt !== null && now >= order.expiresAt)") &&
      /if \(order\.expiresAt !== null && now >= order\.expiresAt\) \{\s*if \(unread && unsettled\(order, now\)\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);\s*await store\.move\(id, \{ type: "expire" \}/.test(beginBody),
    "a slide after an order's end date ends it only where its last slide's trade could be looked for"
  );
  check(
    /type: "claim", claimId, attention: warning, startedAt: began, wallet: wallet \|\| order\.wallet, tokens \}, at, \{\s*userId,\s*fillAttempts: order\.fillAttempts,\s*attention: order\.attention,\s*\}/.test(beginBody) &&
      (svc.match(/type: "claim"/g) ?? []).length === 1,
    "and is made only on the order as it was read, never on top of another slide or a warning left since"
  );
  check(
    first(beginBody, 'if (wallet && !(await evidence.knowsWallet(order, wallet))) return no(refusal("WALLET_NOT_LINKED"));', "await search(") &&
      beginBody.indexOf("knowsWallet(") < beginBody.indexOf("store.move("),
    "a slide from a wallet that is not on the account's record is refused before anything else is done: its trade could prove nothing"
  );
  check(
    /wallet: boughtBy\(filled\),/.test(code(join(LIB, "exits.ts"))) &&
      first(beginBody, 'if (wallet && order.wallet !== null && order.wallet !== wallet) return no(refusal("OTHER_WALLET"));', "await search("),
    "and so is one from another wallet than the order is for, which is the one that bought for a buy's own exit: it would sell what is not that order's"
  );
  // Each plan sells its own tokens and no others (founder, 2026-12-24).
  check(
    /const from = wallet \|\| order\.wallet;/.test(beginBody) &&
      /const planned = \(o: OrderRecord\) => o\.parentId !== null \|\| carriedExits\(o\)\.length > 0;/.test(beginBody) &&
      /const ofTheRest = \(o: OrderRecord\) => ORDER_SIDE\[o\.kind\] === "sell" && o\.parentId === null;/.test(beginBody) &&
      /if \(ofTheRest\(order\)\) \{/.test(beginBody) &&
      /const stand = await standing\(\);\s*const aside = setAside\(stand, from\);\s*const held = purse\?\.tokens \?\? null;\s*if \(held === null && \(aside > 0 \|\| stand\.some\(\(o\) => o\.status === "filling" && planned\(o\)\)\)\) return no\(refusal\("BALANCE_UNAVAILABLE"\)\);\s*if \(purse !== null && held !== null\) \{\s*if \(await tradedSince\(purse, order\)\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);\s*const own = ownTokens\(held, aside\);/.test(beginBody) &&
      /if \(tokens === null\) return no\(refusal\("NOTHING_TO_SELL", /.test(beginBody) &&
      first(beginBody, "const aside = setAside(stand, from);", 'type: "claim"'),
    "a sell that is no buy's own sells of what is left beside the buys that have exits of their own, counted as its slide begins, and nothing where that cannot be read"
  );
  check(
    /if \(carriedExits\(order\)\.length > 0 && flying\.some\(\(o\) => beside\(o\) && ofTheRest\(o\) && o\.fillTokens === null\)\) \{\s*return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);\s*\}/.test(beginBody) &&
      first(beginBody, "if (carriedExits(order).length > 0 && flying.some(", 'type: "claim"'),
    "and a buy with exits of its own waits for a sell that was handed its share of everything before there was such a buy: it would sell what this one brings in"
  );
  const outBody = bodyOf("stillOut");
  check(
    /if \(others\.some\(planned\)\) \{\s*const purse = await purses\.read\(userId, pricedAsset\(order\), from, "sell"\);\s*let out = false;\s*for \(const o of others\.filter\(\(o\) => o\.status === "filling" \|\| \(planned\(o\) && unsettled\(o, now\)\)\)\) \{\s*out \|\|= planned\(o\) \? await stillOut\(o, others, now\) : ofTheRest\(o\) && waitedFor\(o, now\);\s*\}\s*await nudgesDone\(\);\s*if \(out\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);\s*const stand = await standing\(\);/.test(beginBody) &&
      /if \(flying && order\.fillReportedAt !== null\) await settle\(order, priceUsd, now\)\.catch\(\(\) => \{\}\);\s*else \{\s*const found = await search\(order, priceUsd, \{ lastCall: !waits \}\);/.test(outBody) &&
      /if \(found\.state !== "unavailable"\) \{\s*return flying && ORDER_SIDE\[order\.kind\] === "buy" && mayTurnUp\(order, now\) && found\.state === "rejected" && found\.traded === true;\s*\}\s*return mayTurnUp\(order, now\) \|\| \(waits && \(found\.maybe === true \|\| found\.why === SEARCHED_TOO_OFTEN \|\| besideASlide\(order, others\)\)\);/.test(outBody) &&
      /if \(!flying\) await takeBack\(order, null, found, now\)\.catch\(\(\) => null\);\s*else if \(\(await finish\(order, found, priceUsd, now\)\.catch\(\(\) => null\)\) === "used"\) return false;\s*\}\s*return waits && \(await store\.get\(order\.id\)\)\?\.status === "filling";/.test(outBody),
    "and only once it is known what has traded there: a slide on such a buy, or on an exit of one, that is under way or was let go with nobody knowing what became of it is looked at first, and waited for while nobody can say"
  );
  // The wallet is read before those looks, and says when that was, by its
  // chain's own clock. What trades after it is not in it, and is no fault of it;
  // what traded at that moment or since is met by asking the slide to come again.
  const purseCode = code(join(LIB, "server/purse.ts"));
  check(
    /const last = await store\.listForUser\(o\.userId, \{\s*scope: deps\.scope,\s*asset: \{ chain: o\.chain, address: o\.address \},\s*statuses: \["filled"\],\s*latest: "ended",\s*limit: LAST_FILLS,\s*\}\);\s*return last\.some\(\(x\) => x\.filledAt !== null && x\.filledAt >= purse\.at\);/.test(bodyOf("tradedSince")) &&
      (svc.match(/await tradedSince\(purse, /g) ?? []).length === 2 &&
      (svc.match(/purses\.read\(/g) ?? []).length === 3 &&
      /const look = async \(\) => \{\s*const askedAt = Date\.now\(\);\s*const has = await \(solana \? onSolana : onRobinhood\)\(asset\.address, wallet, selling\);\s*return has\.seconds !== null && chainReadingTime\(askedAt, has\.seconds\)\.ok \? \{ \.\.\.has, at: has\.seconds \* 1000 \} : null;\s*\};/.test(purseCode) &&
      /getMultipleAccountsInfo\(\[owner, SYSVAR_CLOCK_PUBKEY, \.\.\.its\], "confirmed"\)/.test(purseCode) &&
      /await Promise\.all\(\[\s*node\.getBalance\([^;]*?functionName: "getCurrentBlockTimestamp" \}\),\s*selling \? readTokenBalance\(/.test(purseCode) &&
      (purseCode.match(/\bat: /g) ?? []).length === 3,
    "a wallet's reading carries its chain's own time, from the same call, and is none without it; and what an order of theirs traded at that moment or later is not taken to be in it"
  );
  // The page's own engine signs, and reads, asks and waits before it does. A
  // trade signed long after the slide would land when the server no longer
  // looks for it, and the order would be offered a second time.
  const flow = code(join(LIB, "fillFlow.ts"));
  const engineCalls = (flow.match(/\btrade\.(?:buy|sell)\b[^;]*;/g) ?? []).map((c) => c.replace(/\s+/g, " ")).sort();
  check(
    engineCalls.join("\n") ===
      [
        "trade.buy(sizing.usd, optsFor(ctx, slidAt, SIGN_WITHIN_MS)));",
        "trade.buy(usd, { ...optsFor(ctx, yesAt, SLIDE_GOOD_FOR_MS), confirmTotalMicro: totalMicro }));",
        "trade.sell(plan.sizing, optsFor(ctx, slidAt, SIGN_WITHIN_MS)));",
      ].join("\n"),
    "every trade is handed to the page's engine with the question it must ask before it signs, and with nothing that answers it",
    engineCalls.join(" | ")
  );
  check(
    /asksBeforeSigning: true;/.test(flow) && (flow.match(/if \(trade\.asksBeforeSigning !== true\) return/g) ?? []).length === 2 && first(flow, 'if (trade.asksBeforeSigning !== true) return { status: "refused"', "await api.beginFill("),
    "and an engine that does not promise to ask is handed no order"
  );
  check(
    /mayStillSign: \(\) => \{\s*ctx\.asked = true;/.test(flow) &&
      /ctx\.asked = false;\s*const answer = engine\(run\)/.test(flow) &&
      /const own = ctx\.asked \|\| ctx\.named !== null;/.test(flow) &&
      /const txId = own \? o\.txId \|\| ctx\.named \|\| "" : "";/.test(flow) &&
      (flow.match(/ctx\.asked/g) ?? []).length === 3,
    "a trade the engine never asked to sign is not named as the order's: it is the answer to another one"
  );
  check(
    BEGIN_ASK_FOR_MS < SLIDE_GOOD_FOR_MS && SLIDE_GOOD_FOR_MS < SIGN_WITHIN_MS && SIGN_WITHIN_MS + FILL_LANDING_MS.launch <= FILL_CLAIM_TTL_MS && SLIDE_GOOD_FOR_MS + FILL_LANDING_MS.stock <= CONFIRM_MARGIN_MS,
    "what is signed at the last moment it may be still lands inside the slide the server is holding"
  );
  check(
    /const heardOfLately = \(o: OrderRecord, now: number\): boolean =>\s*now - Math\.max\(o\.fillStartedAt \?\? now, o\.fillReportedAt \?\? 0\) <= PRIOR_SLIDE_WAIT_MS;/.test(svc) &&
      /const waitedFor = \(o: OrderRecord, now: number\): boolean => o\.status === "filling" && heardOfLately\(o, now\);/.test(svc) &&
      /if \(pair\.some\(\(o\) => waitedFor\(o, now\)\)\) return no\(refusal\("BUSY", \{ message: SLIDE_CHECKING \}\)\);\s*for \(const o of \[order, \.\.\.pair\]\) \{\s*if \(o\.status === "filling"\) \{\s*await settle\(/.test(beginBody) &&
      /if \(order\.linkId !== null && flying\.some\(\(o\) => o\.linkId === order\.linkId\)\) return no\(refusal\("BUSY"/.test(beginBody),
    "a take profit and its stop are not slid on at once: each waits for the other's last trade to be known, half an hour at most and then after one more look for it"
  );
  // A request that nobody answered is sent again, and what it asks for is
  // about now: a phone that slept in between must not send it hours later.
  const clientCode = code(join(LIB, "client.ts"));
  check(
    /for \(let attempt = 0; inTime\(\); attempt \+= 1\) \{\s*const askedAt = Date\.now\(\);\s*if \(lostAt !== null && lostAt > askedAt\) lostAt = askedAt;\s*try \{\s*return \{ ok: true, value: await run\(\) \};/.test(clientCode),
    "and a request is sent again only while it is still about now: the clock is read before every try"
  );
  // A try that the page gave up on may be at work on the server still, and may
  // place the order after the next try was refused. The server writes nothing
  // once nobody waits for its answer: the page says when it sent the request.
  const spotCode = code(join(LIB, "useSpotOrders.ts"));
  check(
    /export const LATE_ASK_MS = REQUEST_RUNS_MS;/.test(clientCode) &&
      REQUEST_RUNS_MS === 60_000 &&
      ["route.ts", "[id]/route.ts", "[id]/fill/route.ts", "[id]/fill/report/route.ts"].every((f) => /export const maxDuration = 60;/.test(code(join(ROOT, "src/app/api/orders", f)))) &&
      /let unheard = lostAt !== null;/.test(clientCode) &&
      /const early = !!late && !unseen && lostAt !== null && askedAt - lostAt < LATE_ASK_MS && !forEveryTry\(error\);/.test(clientCode) &&
      /const forEveryTry = \(\{ code \}: OrdersError\): boolean =>\s*code === "ALREADY_FILLED" \|\| code === "CHANGED_SINCE" \|\| \(code\.startsWith\("INVALID_"\) && code !== "INVALID_EXPIRY"\);/.test(clientCode) &&
      /sendUntilAnswered\(\(\) => send\(asked\.key, asked\.over\?\.id \?\? asked\.shown, askedAt\), \{ from, late: \{ lostAt: asked\.lostAt \}, pause \}\)/.test(spotCode) &&
      PLACE_ANSWER_WITHIN_MS <= 30_000 &&
      /export const REQUEST_LIMIT_MS = \{[^}]*\bplace: PLACE_ANSWER_WITHIN_MS\b/.test(clientCode) &&
      /body: clockOffsetMs === null \? input : \{ \.\.\.input, sentAt: serverNow\(\) \},/.test(clientCode),
    "a placement is said to be refused only once no earlier try of it can be at work"
  );
  const onceBody = spotCode.slice(spotCode.indexOf("async function placeOnce("), spotCode.indexOf("export const notDone"));
  check(
    /^async function placeOnce\([^{]*\{\s*const from = Date\.now\(\);\s*const anew = !stillWanted\(same\);\s*const askedAt = tapTime\(sort, same, ends\);\s*let before: Placed \| null = null;\s*for \(let other = underway\.get\(same\); other; other = underway\.get\(same\)\) \{/.test(onceBody) &&
      /finally \{\s*underway\.delete\(same\);\s*\}\s*\}\)\(\);\s*underway\.set\(same, \{ done, wake: \(\) => wake\(\) \}\);\s*return \(await done\)\.sent;\s*\}\s*$/.test(onceBody) &&
      (spotCode.match(/placeOrder\(/g) ?? []).length === 1 &&
      /const ends = ONE_PER_ASSET\[draft\.kind\] \|\| !!draft\.replaces;\s*const sent = await placeOnce\(JSON\.stringify\(order\), rest, shown, sortOf\(own, draft\.kind\), ends, \(key, named, askedAt\) =>\s*placeOrder\(\{ \.\.\.order, \.\.\.chart, \.\.\.rest, \.\.\.\(named \? \{ replaces: named \} : \{\}\), \.\.\.\(askedAt === null \? \{\} : \{ askedAt \}\), idempotencyKey: key \}\)/.test(spotCode),
    "one call at a time places an order, from its first request to its last, whoever asks for it meanwhile"
  );
  // A request that was held up does not undo what its owner has asked for
  // since: each says when it was asked for, once and the same with every try.
  const accountCode = code(join(LIB, "useAccountOrders.ts"));
  const tapTimes = [...spotCode.matchAll(/const askedAt = tapTime\(/g)].length;
  const cancels = [...`${spotCode}\n${accountCode}`.matchAll(/cancelOrder\((\w+(?:\.\w+)?)(, \{ askedAt \})?\)/g)];
  check(
    tapTimes === 3 &&
      (onceBody.match(/askedAt/g) ?? []).length === 3 &&
      cancels.length === 3 &&
      cancels.every((m) => m[2] !== undefined) &&
      /const askedAt = tapTime\(null\);\s*return change\(\(\) => cancelOrder\(orderId, \{ askedAt \}\), false\);/.test(accountCode) &&
      /const since = \(o: SpotOrderView\) => askedAt !== null && Date\.parse\(o\.askedAt\) > askedAt;/.test(spotCode) &&
      /export function tapTime\(sort: string \| null, draft: string \| null = null, ends = true\): number \| null \{\s*if \(ends\) for \(const \[other, its\] of wanted\) if \(sort === null \|\| its === sort\) wanted\.delete\(other\);\s*if \(draft !== null && sort !== null\) wanted\.set\(draft, sort\);\s*if \(clockOffsetMs === null\) return null;\s*lastTap = Math\.max\(lastTap \+ 1, serverNow\(\)\);\s*return lastTap;\s*\}/.test(clientCode),
    "whatever a page asks for, it says when its owner asked for it, by the server's clock: once to a tap, later than the tap before it, and the same with every try"
  );
  check(
    /const least = at - Date\.now\(\);\s*const most = at \+ 1_000 - sentAt;\s*if \(clockOffsetMs === null \|\| clockOffsetMs < least \|\| clockOffsetMs > most\) clockOffsetMs = least;\s*if \(lastTap > serverNow\(\) \+ 2_000\) lastTap = serverNow\(\);\s*\}/.test(clientCode) &&
      /if \(!inTime\(\)\) throw tooSlow\(\);\s*noteServerTime\(res, askedAt\);/.test(clientCode) &&
      (clientCode.match(/clockOffsetMs = /g) ?? []).length === 1,
    "and what a page knows of that clock is not moved by an answer that was long on its way, only by one it cannot be squared with"
  );
  // The ten minutes in which the same again is the same placement: a phone that
  // slept on the first try had none of them left when its owner was told.
  check(
    /if \(!sent\.ok\) \{\s*asked\.lostAt = sent\.lostAt;\s*asked\.at = Date\.now\(\);\s*\}/.test(onceBody) &&
      /const \{ sent, asked \} = await other\.done;\s*if \(underway\.has\(same\)\) continue;/.test(onceBody),
    "a placement that nobody answered is the same one for ten minutes from when its owner is told, and of several taps the last one's terms stand"
  );
  // Set, taken down, and set again while the first setting's answer was still on
  // its way: the third tap was told "placed" of the one that had been taken down.
  check(
    /export const stillWanted = \(draft: string\): boolean => wanted\.has\(draft\);/.test(clientCode) &&
      (clientCode.match(/\bwanted\./g) ?? []).length === 3 &&
      /const sortOf = \(asset: OrderAsset, kind: OrderKind\): string => `\$\{assetKey\(asset\)\}:\$\{placeOf\(kind\)\}`;/.test(spotCode) &&
      /const kind = viewRef\.current\.orders\.find\(\(o\) => o\.id === orderId\)\?\.kind;\s*const askedAt = tapTime\(own && kind \? sortOf\(own, kind\) : null\);/.test(spotCode) &&
      /const askedAt = tapTime\(sortOf\(own, kind\)\);\s*const since = /.test(spotCode) &&
      /if \(!anew && \(!isLive\(order\.status\) \|\| onTheseTerms\(order, terms, asked\.since\)\)\) return sent;\s*before = \{ sent, asked \};/.test(onceBody) &&
      /\} else if \(anew \|\| !onTheseTerms\(kept, terms, again\.since\)\) \{\s*sent = await ask\(\(asked = newAsk\(from, shown, \{ asked: again, id: kept\.id \}\)\)\);/.test(onceBody),
    "and one that is asked for again after its owner has asked for something by which it may have ended is not taken for the first asking: the new one takes that one's place"
  );
  // How an order is changed. Taken down first and placed anew, a stop was gone
  // for as long as the new one took, and for good where that was refused.
  const storeCode = code(join(LIB, "server/prismaStore.ts"));
  const keepBody = /async place\(args: PlaceArgs\): Promise<PlaceOutcome> \{([\s\S]*?)\n    \},/.exec(storeCode)?.[1] ?? "";
  check(
    !/cancel/i.test(onceBody) &&
      /const olds = former === null \|\| standing\.some\(\(o\) => o\.id === former\.id\) \? standing : \[former, \.\.\.standing\];/.test(placeBody) &&
      /replaces: \[\.\.\.olds\.map\(\(o\) => o\.id\), \.\.\.\(sold === null \? \[\] : \[sold\]\)\],/.test(placeBody) &&
      /prisma\.\$transaction\(async \(tx\)/.test(keepBody) &&
      first(keepBody, 'return { ok: false, code: "ALREADY_FILLED" };', "await takeDown(tx, old, now)") &&
      first(keepBody, 'return { ok: false, code: "FILL_IN_PROGRESS" };', "await takeDown(tx, old, now)") &&
      first(keepBody, 'return { ok: false, code: "TOO_MANY_ON_ASSET",', "await takeDown(tx, old, now)") &&
      first(keepBody, "await takeDown(tx, old, now)", "await keep(tx, "),
    "an order is changed in one step: the new one takes the old one's place as it is kept, and one that is refused leaves the old one standing"
  );
  check(
    /former\.userId === userId &&\s*\(placeOf\(former\.kind\) === placeOf\(p\.kind\) \|\| \(onePer && ORDER_SIDE\[former\.kind\] === "sell"\)\) &&\s*assetKey\(former\) === assetKey\(its\) &&\s*former\.evmChainId === resolved\.evmChainId &&\s*former\.cluster === resolved\.cluster;\s*if \(!isOne\) return no\(refusal\("NOT_FOUND"\)\);/.test(placeBody) &&
      /const own: Prisma\.SpotOrderWhereInput = \{ \.\.\.here, parentId: null \};/.test(keepBody) &&
      /findMany\(\{\s*where: \{ \.\.\.own, \.\.\.\(onePer \? \{ kind: KIND_TO_ROW\[order\.kind\] \} : \{ kind: \{ in: LIMIT_ROW_KINDS \}, \.\.\.named \}\) \},/.test(keepBody),
    "and only one of the account's own, with the same place on the same asset, gives it up (a limit buy may become a limit sell), and never an exit that a buy carried: any other that a take profit or a stop names is only asked about"
  );
  check(
    first(placeBody, 'await store.note(o.id, "reported", asked, now)', "await lastLook(") &&
      first(placeBody, "await lastLook(", "await store.soldAllSince(userId, { ...its, kind: p.kind }, asked)") &&
      first(placeBody, "await store.soldAllSince(", "store.place("),
    "a request for a new stop that comes twice at once is answered the same both times: the old one is marked with it before anybody looks into it"
  );
  check(
    /store\.listForUser\(userId, \{ scope: deps\.scope, asset: its, statuses: LIVE_STATUSES, limit: LIST_LIMIT \}\)/.test(placeBody) &&
      /if \(onePer && \(o\.status === "filling" \|\| unsettled\(o, now\)\)\) await store\.note\(/.test(placeBody) &&
      /if \(is\.status === "filling"\) sliding\.push\(o\.id\);/.test(placeBody) &&
      /if \(olds\.some\(\(old\) => sliding\.includes\(old\.id\) \|\| !canMove\(STATUS_FROM_ROW\[old\.status\], "cancel"\)\)\) \{\s*return \{ ok: false, code: "FILL_IN_PROGRESS" \};/.test(keepBody) &&
      /where: \{ userId: order\.userId, \.\.\.assetWhere\(order\), status: STATUS_TO_ROW\.filled, soldAll: true, OR: \[\{ id: old\.id \}, \.\.\.since\] \},/.test(keepBody) &&
      /const \[by\] = await leftNone\(tx, sales\);\s*if \(by\) return \{ ok: false, code: "ALREADY_FILLED", by: KIND_FROM_ROW\[by\.kind\] \};/.test(keepBody) &&
      first(keepBody, "const [by] = await leftNone(tx, sales);", "await takeDown(tx, old, now)"),
    "and one that is being filled as it is replaced is looked at with the rest: a new stop never stands over what the old one, or any other of the account's orders there, has just sold"
  );
  // What its owner has asked for since is the later word: the order of the
  // refusals is the same in both stores, and none of them has written anything.
  const refKeepBody = /async place\(args: PlaceArgs\): Promise<PlaceOutcome> \{([\s\S]*?)\n    \},/.exec(code(join(LIB, "memoryStore.ts")))?.[1] ?? "";
  const inTurn = (text: string, writes: string) => {
    const at = ['code: "ALREADY_FILLED", by:', 'if (again) return { ok: false, code: "CHANGED_SINCE" };', 'if (askOnly) return { ok: false, code: "BUSY" };', 'code: "FILL_IN_PROGRESS"', 'code: "TOO_MANY_ORDERS"', 'code: "TOO_MANY_ON_ASSET"', 'if (short) return { ok: false, code: "BUSY" };', writes].map((step) => text.indexOf(step));
    return at.every((n, i) => n > 0 && (i === 0 || n > at[i - 1]));
  };
  const rulesCode = code(join(LIB, "rules.ts"));
  const machineCode = code(join(LIB, "machine.ts"));
  check(
    inTurn(keepBody, "await takeDown(tx, old, now)") &&
      inTurn(refKeepBody, 'apply(old, { type: "cancel", reason: "replaced" }, now, null)') &&
      /const again = onePer\s*\? \(await tx\.spotOrder\.findFirst\(\{ where: \{ userId: order\.userId, \.\.\.askedSince\(order\) \} \}\)\) !== null\s*: over\.some\(\(old\) => changedSince\(order, rowToRecord\(old\)\)\);/.test(keepBody) &&
      /r\.parentId === null && askedAgain\(n, r\)\)\s*: rows\.some\(\(r\) => r\.userId === n\.userId && replaces\.includes\(r\.id\) && changedSince\(n, r\)\);/.test(refKeepBody) &&
      /return \{ \.\.\.assetWhere\(order\), kind: KIND_TO_ROW\[order\.kind\], parentId: null, askedAt: \{ gt: timeOf\(order\.askedAt\) \} \};/.test(code(join(LIB, "server/prismaRows.ts"))) &&
      /return other\.askedAt > order\.askedAt;/.test(rulesCode) &&
      /return named\.closeReason === "replaced" \|\| \(named\.closeReason === "user" && askedAgain\(order, named\)\);/.test(rulesCode),
    "a placement that its owner has asked for something else since is not carried out, and is told so before anything it could only wait for"
  );
  // One limit order to an asset, by one count in both stores: the limit orders
  // that wait there and the limit buys that filled and are held.
  check(
    /if \(!onePer && olds\.length === 0\) \{\s*const limits = await tx\.spotOrder\.count\(\{ where: \{ \.\.\.here, kind: \{ in: LIMIT_ROW_KINDS \} \} \}\);\s*const held = await tx\.spotOrder\.findMany\(\{\s*where: \{ userId: order\.userId, \.\.\.assetWhere\(order\), AND: \[HELD_ROWS\] \},[\s\S]{0,60}?\}\);\s*if \(limits \+ held\.length >= caps\.limitsPerAsset\) \{/.test(keepBody) &&
      /if \(!onePer && standing\.length === 0\) \{\s*const limits = here\.filter\(\(o\) => !ONE_PER_ASSET\[o\.kind\]\)\.length;\s*const held = rows\.filter\(\(o\) => o\.userId === n\.userId && sameAsset\(o, n\) && isHeld\(o\)\);\s*if \(limits \+ held\.length >= caps\.limitsPerAsset\) \{/.test(refKeepBody) &&
      /limitsPerAsset: deps\.limitsPerAsset \?\? MAX_LIMIT_ORDERS_PER_ASSET \}/.test(placeBody) &&
      ![...libFiles, ...apiFiles].some((p) => !p.endsWith(".check.ts") && !/\/(service|ports|memoryStore|prismaStore)\.ts$/.test(p) && /limitsPerAsset/.test(code(p))),
    "one limit order stands to an asset, counted alike in both stores, and a limit buy keeps its place until what it bought is sold; nothing the app runs sets another number"
  );
  // Is the money there? Read beside the price, before anything is written, and
  // an order it is not there for is not kept.
  const shortBody = bodyOf("shortOf");
  check(
    /purses\.read\(userId, priced, p\.wallet, ORDER_SIDE\[p\.kind\]\),/.test(placeBody) &&
      /const short = await shortOf\(order, purse, olds, now\);/.test(placeBody) &&
      /short: short !== null,/.test(placeBody) &&
      /if \(out\.code === "BUSY" && !soon && short\) return no\(short\);/.test(placeBody) &&
      /if \(!purse\) return refusal\("BALANCE_UNAVAILABLE"\);/.test(shortBody) &&
      /if \(!buying\) \{\s*const why = cannotSell\(purse, o, setAside\(live, o\.wallet\)\);\s*if \(!why\) return null;/.test(shortBody) &&
      /const soon = refusal\("BUSY", \{ message: SLIDE_CHECKING \}\);/.test(shortBody) &&
      /const doubted = new Set\(live\.filter\(\(w\) => inDoubt\(w, live, now\)\)\.map\(\(w\) => w\.parentId\)\);\s*const without = live\.filter\(\(w\) => !doubted\.has\(w\.parentId\)\);\s*if \(!cannotSell\(purse, o, setAside\(without, o\.wallet\)\)\) return soon;\s*return \(await tradedSince\(purse, o\)\) \? soon : why;/.test(shortBody) &&
      /const why = cannotPay\(purse, o, waiting\);\s*return why && !cannotPay\(purse, o, waiting\.filter\(\(w\) => !inDoubt\(w, live, now\)\)\) \? soon : why;/.test(shortBody) &&
      /const inDoubt = \(o: OrderRecord, among: readonly OrderRecord\[\], now: number\): boolean =>\s*o\.status === "filling" \|\| \(unsettled\(o, now\) && \(mayTurnUp\(o, now\) \|\| besideASlide\(o, among\)\)\);/.test(svc) &&
      (svc.match(/\bshort\b/g) ?? []).length === 5,
    "an order is kept only where its owner's wallet has the money for it and for the fee, or something for it to sell, and not where that could not be read"
  );
  check(
    /if \(p\.wallet !== null && !\(await evidence\.knowsWallet\(\{ userId, assetKind: resolved\.kind, chain: resolved\.chain \}, p\.wallet\)\)\) \{\s*return no\(refusal\("WALLET_NOT_LINKED"/.test(placeBody) &&
      first(placeBody, "evidence.knowsWallet(", "purses.read(") &&
      /wallet: p\.wallet,/.test(placeBody) &&
      /let wallet: string \| null = null;\s*if \(assetKind === "launch"\) \{\s*const said = typeof b\.wallet === "string" \? b\.wallet\.trim\(\) : "";\s*if \(!said\) return no\(refusal\("NO_WALLET"\)\);\s*wallet = walletOn\(asset\.chain, said\);\s*if \(wallet === null\) return no\(/.test(rulesCode),
    "and every order on a launch names the wallet it is for, one of its account's own"
  );
  check(
    /askedAt: Math\.max\(0, Math\.min\(now, p\.askedAt \?\? p\.sentAt \?\? now\)\),/.test(placeBody) &&
      /const takeDown = \{ type: "cancel", reason: "user", askedAt: Math\.min\(now, askedAt \?\? now\) \} as const;/.test(cancelBody) &&
      /\.\.\.\(input\.reason === "user" \? \{ askedAt: Math\.max\(order\.askedAt, input\.askedAt \?\? now\) \} : \{\}\)/.test(machineCode) &&
      (machineCode.match(/askedAt: Math/g) ?? []).length === 1 &&
      /service\.cancel\(account, id, readTime\(query, "askedAt"\)\)/.test(code(join(ROOT, "src/app/api/orders/[id]/route.ts"))),
    "and when an order's owner last asked for something of it moves with nothing but their own cancel, never past now and never back"
  );
  check(
    /const own = ONE_PER_ASSET\[o\.kind\] && o\.parentId === null;\s*let instead = o;\s*if \(own \|\| o\.closeReason === "replaced"\) \{/.test(cancelBody) &&
      /if \(!askedAgain\(takeDown, instead\)\) \{\s*if \(isLive\(instead\.status\)\) return no\(refusal\("CHANGED_SINCE", \{ message: CHANGED_BEFORE \}\)\);\s*if \(instead\.status === "filled"\) return no\(stateRefusal\(instead\)\);\s*\}\s*return yes\(toView\(o\)\);\s*\};/.test(cancelBody) &&
      (cancelBody.match(/\.status === "cancelled"\) return already\((?:out|again)\.current\);/g) ?? []).length === 2 &&
      (cancelBody.match(/return yes\(/g) ?? []).length === 3,
    "and an order that was changed before its owner cancels it is not said to be cancelled while the one in its place stands, or once that one has filled"
  );
  // And the ones that stood already end with it: one rule, asked from both
  // sides, for a sale can be written before the slide it leaves nothing to.
  const pairRows = code(join(LIB, "server/prismaRows.ts"));
  const refStore = code(join(LIB, "memoryStore.ts"));
  check(
    /const OWN_PAIR: Prisma\.SpotOrderWhereInput = \{\s*kind: \{ in: ORDER_KINDS\.filter\(\(k\) => ONE_PER_ASSET\[k\]\)\.map\(\(k\) => KIND_TO_ROW\[k\]\) \},\s*parentId: null,\s*\};/.test(pairRows) &&
      /if \(!filled\.soldAll \|\| filled\.filledAt === null\) return null;\s*return \{ \.\.\.assetWhere\(filled\), \.\.\.OWN_PAIR, createdAt: \{ lt: timeOf\(filled\.filledAt\) \} \};/.test(pairRows) &&
      /if \(!ONE_PER_ASSET\[order\.kind\] \|\| order\.parentId !== null\) return null;\s*return \{\s*\.\.\.assetWhere\(order\),\s*status: STATUS_TO_ROW\.filled,\s*soldAll: true,\s*filledAt: \{ gt: timeOf\(order\.createdAt\) \},\s*closedAt: \{ gte: /.test(pairRows) &&
      /const over = pairEndedBy\(rowToRecord\(filled\)\);\s*if \(over !== null && \(await leftNone\(tx, \[filled\]\)\)\.length > 0\) which\.push\(over\);\s*return cancelBeside\(tx, filled, which, now\);/.test(storeCode) &&
      /const sales = salesThatEnded\(order\);\s*return sales !== null && \(await leftNone\(tx, await tx\.spotOrder\.findMany\(\{ where: \{ \.\.\.others, \.\.\.sales \}, orderBy: OLDEST_FIRST \}\)\)\)\.length > 0;/.test(storeCode) &&
      /\(beside\(p\) && overMeanwhile\(o, p\) && leftNone\(p\)\)/.test(refStore) &&
      /cancelBeside\(\(p\) => \(paired\(p\) && !placedAfterSlide\(p, o\)\) \|\| \(beside\(p\) && overWith\(p, o\) && leftNone\(o\)\)\);/.test(refStore),
    "a sale that left nothing ends the asset's own take profit and stop, whichever order made it, and one that is mid-slide as soon as its slide is over"
  );
  // A sale is out of one wallet, and of one moment.
  const exitsCode = code(join(LIB, "exits.ts"));
  check(
    /if \(isHeld\(buy\)\) return buy\.id !== sale\.parentId && !goneWith\(buy, sale\);/.test(exitsCode) &&
      /return buy\.kind === "limit-buy" && buy\.assetKind === "launch" && buy\.status === "filling";/.test(exitsCode) &&
      /overWith\(order, sale\) && sale\.closedAt !== null && sale\.closedAt >= \(order\.fillStartedAt \?\? 0\) - REQUEST_RUNS_MS;/.test(exitsCode) &&
      /closedAt: \{ gte: timeOf\(Math\.max\(0, \(order\.fillStartedAt \?\? 0\) - REQUEST_RUNS_MS\)\) \},/.test(pairRows) &&
      /AND: \[MAY_OUTLIVE\] \} \}\);\s*const buys = rows\.map\(rowToRecord\);\s*return sales\.filter\(\(sale\) => !buys\.some\(\(buy\) => outlives\(buy, rowToRecord\(sale\)\)\)\);/.test(storeCode) &&
      (storeCode.match(/await leftNone\(/g) ?? []).length === 4 &&
      (refStore.match(/\bleftNone\(/g) ?? []).length === 5,
    "but not where a buy outlives that sale, held in another wallet, made since or being made: asked wherever a sale of everything speaks of them, in both stores"
  );
  check(
    /const buy = slid\.kind === "limit-buy" && slid\.assetKind === "launch";\s*const known = slid\.status === "filled" \? buy \|\| slid\.soldAll : buy && slid\.attention === null;\s*return known \? Math\.max\(0, \(slid\.fillStartedAt \?\? 0\) - REQUEST_RUNS_MS\) : null;/.test(exitsCode) &&
      /const since = salesToAskAgain\(slid\);\s*return since === null \? null : \{ \.\.\.assetWhere\(slid\), status: STATUS_TO_ROW\.filled, soldAll: true, closedAt: \{ gte: timeOf\(since\) \} \};/.test(pairRows) &&
      /if \(kept\.type === "fill" \|\| kept\.type === "release"\) cancelledPartners\.push\(\.\.\.\(await askAgain\(tx, after, now\)\)\);/.test(storeCode) &&
      first(storeCode, "await endSoldBuys(tx, after, now)", "await askAgain(tx, after, now)") &&
      first(refStore, "if (gone) endBuys([o], now);", "salesToAskAgain(o)") &&
      /const since = input\.type === "fill" \|\| input\.type === "release" \? salesToAskAgain\(o\) : null;\s*if \(since !== null\) \{\s*const sales = rows\.filter\(\(r\) => beside\(r\) && r\.status === "filled" && r\.soldAll && r\.closedAt !== null && r\.closedAt >= since && leftNone\(r\)\);\s*cancelBeside\(\(p\) => beside\(p\) && sales\.some\(\(sale\) => overWith\(p, sale\)\)\);\s*\}/.test(refStore),
    "and what a slide had kept from being said of such a sale is asked once more as it ends, in both stores: a buy that came to nothing, or one that was sold by then"
  );
  check(
    /const sells = ONE_PER_ASSET\[draft\.kind\] && here\(\) \? viewRef\.current\.orders\.filter\(\(o\) => o\.side === "sell" && isLive\(o\.status\)\) : \[\];\s*const exits = sells\.filter\(\(o\) => ONE_PER_ASSET\[o\.kind\]\)\.reverse\(\);\s*const there = exits\.find\(\(o\) => o\.kind === draft\.kind && o\.parentId === null\);\s*const its = there \?\? exits\.find\(\(o\) => o\.status !== "filling"\) \?\? exits\[0\] \?\? sells\.filter\(\(o\) => o\.sizePct === 100\)\.sort\(\(a, b\) => Number\(a\.levelUsd\) - Number\(b\.levelUsd\)\)\[0\];\s*const shown = draft\.replaces \|\| its\?\.id \|\| null;/.test(spotCode) &&
      /let asked = again \?\? newAsk\(from, shown\);/.test(onceBody),
    "and the page names an order it still shows for sale, on every try, so that this can be told of a position that was sold before the request arrived"
  );
  check(
    /if \(asked\.expiresAt === undefined && ONE_PER_ASSET\[kept\.kind\]\) return ends === null;\s*if \(ends === null\) return false;/.test(spotCode) &&
      /Math\.abs\(ends - Date\.parse\(kept\.createdAt\) - LIMIT_ORDER_LASTS_MS\) <= 60_000/.test(spotCode),
    "an end date that is left out is the server's own, on the page as well: one that is taken away is asked for, and not taken for whichever"
  );
  check(
    /const isNamedBy = \(o: OrderRecord, met: MetTrade\): boolean =>\s*o\.fillReportedRef !== null && \(o\.fillReportedRef === met\.ref \|\| met\.names\?\.includes\(o\.fillReportedRef\) === true\);/.test(svc) &&
      /if \(isNamedBy\(o, met\)\) return "theirs";/.test(whoseBody) &&
      /const others = await othersOf\(order\)\.catch\(\(\) => \[\]\);\s*if \(others\.some\(\(o\) => isNamedBy\(o, met\)\)\) return "theirs";/.test(svc),
    "a trade another slide's browser has named is that slide's, whichever of the trade's names it used"
  );
  check(
    /const sawOf = \(o: OrderRecord\) => \(\{ claimId: o\.fillClaimId \?\? undefined, reportedAt: o\.fillReportedAt \}\)/.test(svc) &&
      !/type:\s*"release"[^;]*now\s*\)/.test(svc),
    "every decision to let a slide go is compared with what the browser has said since"
  );
  check(!/\bstatus\s*:\s*"(open|triggered|filling|filled|failed|cancelled|expired)"/.test(svc), "the service writes no status of its own");
  check(!/@\/lib\/prisma|from\s+["']\.\/server\//.test(svc), "the service reaches the database, the chains and the bell only through its seams");
  // A list is only ever asked for by the caller's own account, or (when an
  // order's slide ends) by that order's own owner. Never by an id from a body.
  check(
    !/listForUser\s*\(\s*(?!userId\b|order\.userId\b|o\.userId\b)/.test(svc) &&
      (svc.match(/listForUser\s*\(\s*o\.userId\b/g) ?? []).length === 2 &&
      /store\.listForUser\(o\.userId, /.test(shortBody) &&
      (svc.match(/\bshortOf\(/g) ?? []).length === 2 &&
      /store\.listForUser\(o\.userId, /.test(bodyOf("tradedSince")) &&
      (svc.match(/\btradedSince\(/g) ?? []).length === 3,
    "every list is by the caller's own account, or an order's own owner"
  );

  // The chain is asked for no newer form of transaction than the app writes,
  // so that one listed by somebody else is no reason to be unsure. The day the
  // app writes a newer one, the proof has to read it first.
  const writes = new Set(srcFiles.flatMap((p) => code(p).match(/\bcompileTo\w*Message\b|\bMessageV[1-9]\b/g) ?? []));
  check(
    [...writes].join() === "compileToV0Message" && /const NEWEST_VERSION = 0;/.test(code(join(LIB, "server/evidenceSolana.ts"))),
    "the app writes no newer form of transaction than the proof reads",
    [...writes].join(", ")
  );
}

// ─────────────────────────────────────────────────────────────────────────
section("§6  The SQL");
// ─────────────────────────────────────────────────────────────────────────
{
  const sqlPath = join(ROOT, "prisma/sql/2026-12-23-spot-orders.sql");
  const enumPath = join(ROOT, "prisma/sql/2026-12-23-spot-orders-notification-type.sql");
  check(existsSync(sqlPath) && existsSync(enumPath), "the two SQL files exist");
  const sqlRaw = existsSync(sqlPath) ? raw(sqlPath) : "";
  const sql = sqlRaw.replace(/^\s*--.*$/gm, "");
  const statements = sql.split(";").map((s) => s.trim()).filter(Boolean);

  const destructive = statements.filter((s) =>
    /^\s*(DROP|TRUNCATE|DELETE|UPDATE|INSERT|GRANT|REVOKE)\b/i.test(s) ||
    /\bDROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX|TYPE)\b/i.test(s) ||
    /ALTER\s+TABLE[\s\S]*\b(ALTER\s+COLUMN|RENAME|DROP)\b/i.test(s) ||
    /ALTER\s+TYPE/i.test(s)
  );
  check(destructive.length === 0, "additive only: nothing is dropped, altered in place, renamed, deleted or written", destructive.map((s) => s.slice(0, 60)).join(" | "));
  const touched = [...sql.matchAll(/ALTER\s+TABLE\s+"(\w+)"/gi)].map((m) => m[1]);
  check(touched.every((t) => t === "SpotOrder" || t === "SpotOrderEvent"), "every ALTER TABLE is on a new table", [...new Set(touched)].join(", "));
  const created = [...sql.matchAll(/CREATE\s+TABLE\s+"(\w+)"/gi)].map((m) => m[1]).sort().join();
  check(created === "SpotOrder,SpotOrderEvent", "it creates the two orders tables and no other", created);
  check(/^\s*BEGIN\s*$/m.test(sql.split(";")[0] ?? "") && statements[statements.length - 1].toUpperCase() === "COMMIT", "one transaction");
  check(/SET\s+LOCAL\s+lock_timeout\s*=\s*'3s'/i.test(sql), "which gives up after three seconds instead of queueing behind a long one");

  const flat = sql.replace(/\s+/g, " ");
  check(
    /CREATE UNIQUE INDEX "SpotOrder_one_live_exit_uq" ON "SpotOrder"\("userId", "chain", "address", "kind", COALESCE\("evmChainId", 0\), COALESCE\("cluster", ''\)\) WHERE "kind" IN \('TAKE_PROFIT', 'STOP_LOSS'\) AND "status" IN \('OPEN', 'TRIGGERED', 'FILLING'\) AND "parentId" IS NULL;/.test(flat),
    "one live take profit and one live stop loss per account per asset (partial unique, network included), the ones a buy carried not counted"
  );
  check(
    /CREATE UNIQUE INDEX "SpotOrder_fillRef_uq" ON "SpotOrder"\("fillRef"\) WHERE "fillRef" IS NOT NULL/.test(flat),
    "one trade proves one order (partial unique)"
  );
  check(
    /CONSTRAINT "SpotOrder_filled_has_proof_check" CHECK \("status" <> 'FILLED' OR \("fillRef" IS NOT NULL AND "fillRef" <> '' AND "filledAt" IS NOT NULL\)\)/.test(flat),
    "an order is FILLED only with the trade that proves it"
  );
  check(/CONSTRAINT "SpotOrder_placed_price_check" CHECK \("placedPriceUsd" > 0\)/.test(flat), "an order is kept only with the price it was placed at");
  check((sql.match(/ADD CONSTRAINT "\w+"\s+CHECK/g) ?? []).length === 9, "nine CHECKs, as its head says");
  check(
    /CONSTRAINT "SpotOrder_shares_check" CHECK \( \("assetKind" = 'STOCK'\) = \("sharesPerToken" IS NOT NULL\) AND \("sharesPerToken" IS NULL OR "sharesPerToken" > 0\) \);/.test(flat),
    "a stock's order says how many shares a token stood for, and no other order does"
  );
  check(
    /CONSTRAINT "SpotOrder_put_away_check" CHECK \("putAwayAt" IS NULL OR \("kind" = 'LIMIT_BUY' AND "status" = 'FILLED'\)\);/.test(flat) &&
      /CONSTRAINT "SpotOrder_exits_check" CHECK \( \("tpPct" IS NULL OR \("kind" = 'LIMIT_BUY' AND "tpPct" > 0\)\) AND \("slPct" IS NULL OR \("kind" = 'LIMIT_BUY' AND "slPct" > -100 AND "slPct" < 0\)\) \);/.test(flat),
    "only a limit buy carries gains, and only a buy that filled is ever put away"
  );
  check(
    /CONSTRAINT "SpotOrder_filling_has_claim_check" CHECK \("status" <> 'FILLING' OR \("fillClaimId" IS NOT NULL AND "fillStartedAt" IS NOT NULL\)\)/.test(flat),
    "an order is FILLING only while a slide holds it"
  );
  check(/CONSTRAINT "SpotOrder_level_check" CHECK \("levelUsd" > 0\)/.test(flat), "a level is over zero");
  check(
    /CONSTRAINT "SpotOrder_size_check"/.test(flat) &&
      /AND \(\("parentId" IS NULL\) = \("sizeTokens" IS NULL\)\)/.test(flat) &&
      /"kind" = 'LIMIT_BUY' AND "sizeUsd" IS NOT NULL AND "sizePct" IS NULL AND "sizeTokens" IS NULL/.test(flat) &&
      /"kind" = 'LIMIT_SELL' AND \(\("sizeUsd" IS NULL\) <> \("sizePct" IS NULL\)\) AND "sizeTokens" IS NULL/.test(flat) &&
      /"kind" IN \('TAKE_PROFIT', 'STOP_LOSS'\) AND "sizeUsd" IS NULL AND \(\("sizePct" IS NULL\) <> \("sizeTokens" IS NULL\)\)/.test(flat),
    "the size fits the kind, and one in tokens is always a buy's own exit"
  );
  check(/"executor" TEXT NOT NULL DEFAULT 'notify'/.test(flat), 'a new order is handled by "notify"');
  check(
    /"fillReportedRef" TEXT,/.test(flat) && !/UNIQUE INDEX[^;]*fillReportedRef/.test(flat),
    "what a browser reports is kept apart from the proof, and holds nothing (no unique rule on it)"
  );

  // The enum value: one statement, alone.
  const enumSql = (existsSync(enumPath) ? raw(enumPath) : "").replace(/^\s*--.*$/gm, "").trim();
  check(
    enumSql.replace(/\s+/g, " ") === `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SPOT_ORDER';`,
    "the bell's new type is one statement in its own file"
  );

  // The schema is in step: same columns, and the bell's table gains none.
  const schema = raw(join(ROOT, "prisma/schema.prisma"));
  const model = (name: string) => new RegExp(`\\nmodel ${name} \\{([\\s\\S]*?)\\n\\}`).exec(schema)?.[1] ?? "";
  const scalarFields = (body: string) =>
    body
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
      .map((l) => l.split(/\s+/))
      .filter(([, type]) => !!type && !/^(User|SpotOrder|SpotOrderEvent|Notification)(\?|\[\])?$/.test(type))
      .map(([name]) => name)
      .sort();
  const sqlColumns = (table: string) => {
    const body = new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`).exec(sql)?.[1] ?? "";
    return [...body.matchAll(/^\s*"(\w+)"\s/gm)].map((m) => m[1]).sort();
  };
  for (const table of ["SpotOrder", "SpotOrderEvent"]) {
    const a = scalarFields(model(table)).join();
    const b = sqlColumns(table).join();
    check(a.length > 0 && a === b, `${table}: the SQL's columns are the schema's`, `schema ${a}\n        sql    ${b}`);
  }
  // And each of them is the same thing in both: its type and size, whether it
  // may be empty, and what it starts as. The client writes by the schema and
  // the database keeps by the SQL; where the two differ a figure is cut short
  // or a write fails, and neither shows before the first real order.
  const fieldsOf = (body: string) =>
    body
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
      .map((l) => /^(\w+)\s+(\w+)(\?|\[\])?(?:\s+(.*))?$/.exec(l))
      .filter((m): m is RegExpExecArray => m !== null)
      .map(([, name, type, mark, rest]) => ({ name, type, mark: mark ?? "", rest: rest ?? "" }));
  const NEW_ENUMS = ["SpotOrderKind", "SpotOrderStatus", "SpotOrderAssetKind"];
  /** The column a field of the schema stands for, as the SQL writes it. */
  const columnFor = (f: { name: string; type: string; mark: string; rest: string }): string | null => {
    const size = /@db\.Decimal\((\d+), (\d+)\)/.exec(f.rest);
    const plain: Record<string, string> = { String: "TEXT", Int: "INTEGER", Boolean: "BOOLEAN", DateTime: "TIMESTAMP(3)" };
    const type = f.type === "Decimal" ? (size ? `DECIMAL(${size[1]},${size[2]})` : "DECIMAL without a size") : NEW_ENUMS.includes(f.type) ? `"${f.type}"` : plain[f.type];
    if (!type || f.mark === "[]") return null;
    const starts = /@default\((.*?)\)(?:\s|$)/.exec(f.rest)?.[1];
    const literal = starts === undefined || starts === "cuid()" ? null : starts === "now()" ? "CURRENT_TIMESTAMP" : /^".*"$/.test(starts) ? `'${starts.slice(1, -1)}'` : /^(\d+|true|false)$/.test(starts) ? starts : `'${starts}'`;
    return `"${f.name}" ${type}${f.mark === "?" ? "" : " NOT NULL"}${literal === null ? "" : ` DEFAULT ${literal}`}`;
  };
  const columnsIn = (table: string) => {
    const body = new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`).exec(sql)?.[1] ?? "";
    return body.split("\n").map((l) => l.trim().replace(/,$/, "")).filter((l) => l.startsWith('"'));
  };
  for (const table of ["SpotOrder", "SpotOrderEvent"]) {
    const asSchema = fieldsOf(model(table)).map(columnFor).filter((c): c is string => c !== null);
    const asSql = columnsIn(table);
    const off = [...asSchema.filter((c) => !asSql.includes(c)).map((c) => `schema ${c}`), ...asSql.filter((c) => !asSchema.includes(c)).map((c) => `sql ${c}`)];
    check(asSql.length > 0 && off.length === 0, `${table}: and each has the same type, size and default in both, and may be empty in both or in neither (${asSql.length} columns)`, off.slice(0, 6).join(" | "));
  }
  // Every figure's size, by name: a launch token has a supply of a thousand
  // million and eighteen places, and a price can be a millionth of a cent.
  const SIZES: Record<string, string> = {
    levelUsd: "30,18", placedPriceUsd: "30,18", sharesPerToken: "30,18", pendingPriceUsd: "30,18", lastPriceUsd: "30,18", triggeredPriceUsd: "30,18", filledPriceUsd: "30,18", priceUsd: "30,18",
    sizeUsd: "20,6", sizePct: "5,2", sizeTokens: "40,18", fillTokens: "40,18", filledTokens: "40,18", filledUsd: "20,6", tpPct: "9,2", slPct: "5,2", filledTokensRaw: "78,0", filledQuoteRaw: "78,0",
  };
  const sizes = Object.fromEntries([...sql.matchAll(/"(\w+)" DECIMAL\((\d+,\d+)\)/g)].map((m) => [m[1], m[2]]));
  const wrong = [...new Set([...Object.keys(SIZES), ...Object.keys(sizes)])].filter((n) => SIZES[n] !== sizes[n]);
  check(wrong.length === 0 && Object.keys(sizes).length === 18, "the eighteen figures are kept at their own sizes", wrong.map((n) => `${n}: ${sizes[n] ?? "missing"}, not ${SIZES[n] ?? "known"}`).join(", "));
  for (const name of NEW_ENUMS) {
    const body = new RegExp(`\\nenum ${name} \\{([\\s\\S]*?)\\n\\}`).exec(schema)?.[1] ?? "";
    const a = body.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//")).join();
    const b = [...(new RegExp(`CREATE TYPE "${name}" AS ENUM \\(([^)]*)\\)`).exec(sql)?.[1] ?? "").matchAll(/'(\w+)'/g)].map((m) => m[1]).join();
    check(a.length > 0 && a === b, `${name}: the SQL's words are the schema's, in its order`, `schema ${a}; sql ${b}`);
  }
  // The indexes the schema declares are the ones the SQL makes; the two it
  // cannot declare are held above.
  const keyed = (table: string) => {
    const lines = model(table).split("\n").map((l) => l.trim());
    const plain = lines.map((l) => /^@@index\(\[([^\]]+)\]\)/.exec(l)?.[1]).filter((x): x is string => !!x).map((cols) => `INDEX ${cols.replace(/\s/g, "")}`);
    const unique = fieldsOf(model(table)).filter((f) => /@unique\b/.test(f.rest)).map((f) => `UNIQUE ${f.name}`);
    return [...plain, ...unique].sort().join(" | ");
  };
  const made = (table: string) =>
    [...flat.matchAll(new RegExp(`CREATE (UNIQUE )?INDEX "\\w+(?:_idx|_key)" ON "${table}"\\(([^)]*)\\);`, "g"))]
      .map((m) => `${m[1] ? "UNIQUE" : "INDEX"} ${m[2].replace(/["\s]/g, "")}`)
      .sort()
      .join(" | ");
  check(["SpotOrder", "SpotOrderEvent"].every((t) => keyed(t).length > 0 && keyed(t) === made(t)), "the SQL's indexes are the schema's", ["SpotOrder", "SpotOrderEvent"].map((t) => `${t}: schema ${keyed(t)}; sql ${made(t)}`).join("\n        "));
  // An account that is deleted takes its orders with it, and an order its
  // history. A bell row that is deleted leaves the history standing.
  const goes = [...flat.matchAll(/ALTER TABLE "(\w+)" ADD CONSTRAINT "\w+" FOREIGN KEY \("(\w+)"\) REFERENCES "(\w+)"\("id"\) ON DELETE (CASCADE|SET NULL|RESTRICT|NO ACTION|SET DEFAULT) ON UPDATE CASCADE;/g)].map((m) => `${m[1]}.${m[2]} ${m[3]} ${m[4]}`);
  const said = ["SpotOrder", "SpotOrderEvent"].flatMap((t) =>
    [...model(t).matchAll(/^\s*\w+\s+(\w+)\??\s+@relation\(fields: \[(\w+)\], references: \[id\], onDelete: (\w+)\)/gm)].map((m) => `${t}.${m[2]} ${m[1]} ${{ Cascade: "CASCADE", SetNull: "SET NULL" }[m[3]] ?? m[3]}`)
  );
  check(
    goes.join() === "SpotOrder.userId User CASCADE,SpotOrderEvent.orderId SpotOrder CASCADE,SpotOrderEvent.notificationId Notification SET NULL" && [...said].sort().join() === [...goes].sort().join(),
    "what goes with a deleted account, order or bell row is the same in both",
    `schema ${said.join(", ")}\n        sql    ${goes.join(", ")}`
  );
  check(!/\borderId\b|\bspotOrderId\b/.test(model("Notification")), "the Notification table gains no column");
  // The baseline is what the next change of the schema is measured against. It
  // holds these tables, types, indexes and keys word for word as this file
  // makes them, but for what Prisma has no words for: the CHECKs and the two
  // partial unique rules.
  const ofOrders = (text: string) => text.replace(/^\s*--.*$/gm, "").split(";").map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => /"SpotOrder/.test(s)).sort();
  const basePath = join(ROOT, "prisma/sql/baseline/schema-baseline-2026-12-23-spot-orders.sql");
  const inBase = existsSync(basePath) ? ofOrders(raw(basePath)) : [];
  const inFile = ofOrders(sqlRaw).filter((s) => !/ CHECK /.test(s) && !/_uq"/.test(s));
  const apart = [...inBase.filter((s) => !inFile.includes(s)).map((s) => `baseline ${s.slice(0, 200)}`), ...inFile.filter((s) => !inBase.includes(s)).map((s) => `sql ${s.slice(0, 200)}`)];
  check(inBase.length === 15 && apart.length === 0, "the schema's baseline holds the orders tables as the SQL makes them", apart.join("\n        "));
  check(/\n  SPOT_ORDER\n\}/.test(schema), "the schema's bell types end with SPOT_ORDER");
  const applied = !/NOT YET APPLIED/.test(sqlRaw);
  // The foreign keys lock tables that exist, until COMMIT: nothing follows them.
  const last = statements.slice(-4);
  check(
    (sql.match(/FOREIGN KEY/g) ?? []).length === 3 && last.slice(0, 3).every((s) => /^ALTER TABLE "SpotOrder(Event)?" ADD CONSTRAINT "\w+" FOREIGN KEY /.test(s)) && last[3] === "COMMIT",
    "the three foreign keys, which lock tables that exist, are the file's last statements",
    last.map((s) => s.slice(0, 70)).join(" | ")
  );
  check(applied === !/NOT YET APPLIED[\s\S]{0,200}2026-12-23-spot-orders\.sql/.test(schema), "the schema's banner and the SQL file agree on whether it has been applied");
}

// ─────────────────────────────────────────────────────────────────────────
section("§7  What can be placed on what");
// ─────────────────────────────────────────────────────────────────────────
{
  const PINNED = {
    "sigma-launch": { "limit-buy": "ready", "limit-sell": "ready", "take-profit": "ready", "stop-loss": "ready" },
    "paired-launch": { "limit-buy": "refused", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
    stock: { "limit-buy": "ready", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
    "outside-token": { "limit-buy": "refused", "limit-sell": "refused", "take-profit": "refused", "stop-loss": "refused" },
  };
  check(JSON.stringify(CAPABILITY_TABLE) === JSON.stringify(PINNED), "the table is the pinned one");

  const launch: ResolvedAsset = { kind: "launch", chain: "solana", address: "M", evmChainId: null, cluster: "devnet", label: "MEME", state: "live", paired: false, mayBuy: true };
  const assets: Record<keyof typeof PINNED, ResolvedAsset> = {
    "sigma-launch": launch,
    "paired-launch": { ...launch, paired: true },
    stock: { kind: "stock", chain: "solana", address: "S", evmChainId: null, cluster: null, label: "NVDAX", mayBuy: true },
    "outside-token": { kind: "outside", chain: "base", address: "0xabc" },
  };
  for (const row of Object.keys(PINNED) as (keyof typeof PINNED)[]) {
    const actual = ORDER_KINDS.map((k) => (assetRefusal(assets[row], k) === null ? "ready" : "refused")).join();
    const pinned = ORDER_KINDS.map((k) => PINNED[row][k]).join();
    check(actual === pinned, `${row}: what is refused is what the table says`, `${actual} vs ${pinned}`);
  }
  const stockOnRobinhood: ResolvedAsset = { kind: "stock", chain: "robinhood", address: "0xdef", evmChainId: null, cluster: null, label: "CRCL", mayBuy: false };
  check(ORDER_KINDS.every((k) => assetRefusal(stockOnRobinhood, k) !== null), "a stock Sigma cannot buy here takes no order");
  check(
    assetRefusal({ ...stockOnRobinhood, mayBuy: true }, "limit-buy") === null && /const mayBuy = MONEY_CHAINS\.includes\(stock\.chain\);/.test(code(join(LIB, "server/assets.ts"))),
    "... and one it can, on any chain, takes a limit buy: by the switch the stock buy itself asks"
  );
  for (const state of ["pending", "failed"] as const) {
    check(ORDER_KINDS.every((k) => assetRefusal({ ...launch, state }, k) !== null), `a launch that is ${state} takes no order`);
  }
  check(
    ORDER_KINDS.every((k) => assetRefusal({ kind: "wrong-network", chain: "robinhood", address: "0x1" }, k) !== null),
    "a launch of another network takes no order"
  );
  check(
    assetRefusal({ ...launch, mayBuy: false }, "limit-buy")?.code === "BUYERS_LIST" && ORDER_KINDS.filter((k) => k !== "limit-buy").every((k) => assetRefusal({ ...launch, mayBuy: false }, k) === null),
    "a launch that sells only to a list takes no limit buy from anyone not on it, and any order to sell"
  );
  const sell = assetRefusal(assets.stock, "stop-loss");
  check(!!sell && sell.code === "STOCK_SELL_NOT_AVAILABLE" && /NVDAX/.test(sell.message), "a stop loss on a stock is refused by name");
}

// ─────────────────────────────────────────────────────────────────────────
section("§8  The switches and the cron");
// ─────────────────────────────────────────────────────────────────────────
{
  const switchesPath = join(LIB, "server/switches.ts");
  check(existsSync(switchesPath), "server/switches.ts exists");
  if (existsSync(switchesPath)) {
    const c = code(switchesPath);
    check(/SPOT_ORDERS_ENABLED/.test(c) && /SPOT_ORDERS_WATCH_ENABLED/.test(c), "it reads the two switches");
    check((c.match(/===\s*"1"/g) ?? []).length >= 2 && !/!==\s*"0"|!==\s*"false"/.test(c), 'each is on only when exactly "1"');
    // Run it: the module is pure (it reads the environment when called).
    const probe = `
      const { orderSwitches } = require(${JSON.stringify(switchesPath)});
      const out = [];
      for (const a of [undefined, "", "0", "true", "1"]) for (const b of [undefined, "", "0", "true", "1"]) {
        if (a === undefined) delete process.env.SPOT_ORDERS_ENABLED; else process.env.SPOT_ORDERS_ENABLED = a;
        if (b === undefined) delete process.env.SPOT_ORDERS_WATCH_ENABLED; else process.env.SPOT_ORDERS_WATCH_ENABLED = b;
        const s = orderSwitches();
        out.push([a === "1", b === "1", s.placing, s.watching]);
      }
      console.log(JSON.stringify(out));
    `;
    const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), ["-e", probe], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
    let rows: [boolean, boolean, boolean, boolean][] = [];
    try {
      rows = JSON.parse((r.stdout ?? "").trim().split("\n").pop() ?? "[]");
    } catch {
      rows = [];
    }
    check(rows.length === 25, "the switches can be read with nothing else loaded", (r.stderr ?? "").slice(0, 200));
    check(rows.length === 25 && rows.every(([a, , placing]) => placing === a), 'placing is on only when SPOT_ORDERS_ENABLED is exactly "1"');
    check(rows.length === 25 && rows.every(([a, b, , watching]) => watching === (a && b)), "watching needs both switches");
  }

  const vercel = JSON.parse(raw(join(ROOT, "vercel.json"))) as { crons?: { path: string; schedule: string }[] };
  const job = (vercel.crons ?? []).filter((c) => c.path === "/api/orders/cron/sweep");
  check(job.length === 1 && job[0].schedule === "* * * * *", "the watcher's job runs every minute", JSON.stringify(job));
  check(Object.keys(vercel).join() === "crons", "vercel.json still holds only its crons");
}

{
  // Both SQL files, or nothing: with the tables and without the bell's type
  // every stop would look armed and none could ever ring.
  const ready = code(join(LIB, "server/ready.ts"));
  check(
    /table_name = \$\{SPOT_ORDER_TABLE\}/.test(ready) && /AND EXISTS \(\s*SELECT 1 FROM pg_enum/.test(ready) && /const BELL_TYPE = "SPOT_ORDER"/.test(ready),
    "the system is ready only when the tables AND the bell's type are there"
  );
  const place = code(join(API, "route.ts"));
  check(/service\.place\(account, body, \{ watched: system\.watching \}\)/.test(place), "a new order is kept only while the watcher is really running");
}

// ─────────────────────────────────────────────────────────────────────────
section("§9  What the system says of itself");
// ─────────────────────────────────────────────────────────────────────────
{
  const sys = systemView({ placing: true, watching: true }, notifyExecutor({ announce: () => {} }));
  check(sys.fillsWhileAway === false && sys.executor === "notify", "every list says that nothing fills while the owner is away");

  const line = readyLine({ kind: "stop-loss", label: "DOGE", levelText: "$0.12" });
  check(/reached \$0\.12/.test(line) && /Slide to fill it/.test(line), "the bell says the level was reached and invites a slide");
  check(!/\b(sold|bought|filled|executed|closed)\b/i.test(line), "and never that a trade happened");
  check(
    endedLine({ kind: "limit-buy", label: "DOGE", levelText: "$0.12" }) === "— your limit buy on DOGE at $0.12 has ended." &&
      endedLine({ kind: "limit-buy", label: "DOGE", levelText: "$0.12", carried: true }).endsWith("Its take profit and stop loss were not set.") &&
      endedLine({ kind: "limit-buy", label: "DOGE", levelText: "$0.12", date: true, carried: true }).endsWith("has ended. Its end date passed."),
    "of an order that is over without a fill it says that it has ended, and that what it carried was not set"
  );

  // The bell's line for every status an order can be in when its row is read.
  const lineFor = (status: OrderStatus) =>
    orderNoticeLine({ id: "o1", kind: "stop-loss", status, chain: "solana", address: "Mint1", label: "DOGE", levelUsd: "0.12" });
  check(
    ORDER_STATUSES.every((s) => /\bfilled\b/.test(lineFor(s)) === (s === "filled")),
    "the bell says filled of a filled order and of no other",
    ORDER_STATUSES.map((s) => `${s}: ${lineFor(s)}`).join(" | ")
  );
  check(
    ORDER_STATUSES.every((s) => /Slide to fill it/.test(lineFor(s)) === (s === "triggered")),
    "and invites a slide only while the order is ready"
  );
  check(/[?&]order=o1\b/.test(orderNoticeHref({ id: "o1", kind: "stop-loss", status: "triggered", chain: "solana", address: "Mint1", label: "DOGE", levelUsd: "0.12" })), "the bell's row leads to the order it is about");
  // Nothing a person reads may have Sigma trading for them, or a stop
  // protecting them: every string of the orders code is held to it. No list of
  // words catches every promise, so the examples below are part of the check:
  // a promise that gets past it belongs among them.
  const CLAIMS = new RegExp(
    [
      "\\bsigma(?:'ll| will| would| can| is| has| is going to| is about to) (?:now |then |already |automatically )?(?:buy|bought|sell|sold|fill|close|trade|execute)(?:s|d|ed|ing)?\\b",
      "\\bsigma (?:buys|bought|sells|sold|fills|filled|closes|closed|trades|traded|executes|executed)\\b",
      "\\b(?:we|we'll|we're|our)\\b|\\b(?:with|to|on) us\\b",
      "\\bauto(?:matic|matically|pilot|-?(?:buy|sell|fill|trade)s?)\\b",
      "\\b(?:protect(?:s|ed|ion)?|armed|guarantee[sd]?|hands[- ]?free|set (?:it )?and forget)\\b",
      "\\bwhile you(?:'re| are) (?:away|offline|asleep|gone)\\b|\\bfor you\\b|\\b(?:the moment|as soon as|the second) (?:the|your|it)\\b",
    ].join("|"),
    "i"
  );
  const PROMISES = [
    "Sigma will sell for you while you are away.",
    "Leave it with us. We close this position the moment the price gets there.",
    "Your order is armed.",
    "Sigma is selling it now.",
    "Your stop loss protects you.",
    "This sells automatically at your level.",
    "Set it and forget it.",
  ];
  check(PROMISES.every((p) => CLAIMS.test(p)), "the check below knows a promise when it sees one", PROMISES.filter((p) => !CLAIMS.test(p)).join(" | "));
  const claims: string[] = [];
  for (const p of runtimeFiles) {
    for (const m of code(p).matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
      const said = m[1] ?? m[2] ?? "";
      if (CLAIMS.test(said)) claims.push(`${rel(p)}: ${said.slice(0, 80)}`);
    }
  }
  check(claims.length === 0, "no string says that Sigma trades for the owner, or that an order protects them", claims.slice(0, 3).join(" | "));

  // THE OWNER READS WHAT IS CERTAIN, AND NOTHING ELSE (the founder, 2026-12-24:
  // a trade ends as made or not made, and no text says that one may have gone
  // through). Every string of the orders code that is a sentence is held to
  // that too: words of doubt, words for what Sigma could not find out, and
  // words that send the owner to look. While something is being found out the
  // screen says "Buying…" or "Selling…", and nothing more. (What a line of the
  // order's own history or of the server's log says is not for the owner, and
  // is not a sentence: it starts small.)
  const DOUBT =
    /\b(?:may|might) (?:or may not |still |already |not )?(?:have|be)\b|\bcould (?:still |already |not )?have\b|\bmay or may not\b|\b(?:couldn't|could not|can't|cannot|wasn't able to) (?:be )?(?:confirm|match|record|tell|verif|find out)|\bcheck (?:your|the) (?:position|orders?|portfolio|wallet|balance|holdings)\b|\b(?:perhaps|possibly|probably|maybe|unsure|not sure|unconfirmed|unclear)\b|\b(?:still|is|keep) checking\b|\blast try\b/i;
  const DOUBTS = [
    "Your trade may have gone through. Check your position before trying again.",
    "The trade may have gone through. Sigma is checking.",
    "This order may or may not be placed.",
    "Your last try couldn't be confirmed.",
    "Sigma couldn't match that trade to this order.",
    "Still checking your earlier try.",
    "Check your position before sliding again.",
  ];
  check(DOUBTS.every((d) => DOUBT.test(d)), "the check below knows a doubt when it sees one", DOUBTS.filter((d) => !DOUBT.test(d)).join(" | "));
  const doubts: string[] = [];
  let sentences = 0;
  for (const p of runtimeFiles) {
    for (const m of code(p).matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
      const said = m[1] ?? m[2] ?? "";
      if (!/^(?:—\s|[A-Z]).*\s/.test(said)) continue;
      sentences += 1;
      if (DOUBT.test(said)) doubts.push(`${rel(p)}: ${said.slice(0, 80)}`);
    }
  }
  check(sentences > 60 && doubts.length === 0, `and none of its ${sentences} sentences says that something may have happened, or sends the owner to find out`, doubts.slice(0, 4).join(" | "));
  check(
    /const underWay = \(order: SpotOrderView\) => \(ORDER_SIDE\[order\.kind\] === "buy" \? "Buying…" : "Selling…"\);/.test(code(join(LIB, "fillFlow.ts"))) &&
      !/attention/.test(code(join(LIB, "view.ts"))) &&
      !/attention/.test(code(join(LIB, "server/notificationOrders.ts"))) &&
      !/attention|unsure\?/.test(code(join(LIB, "notice.ts"))),
    "what the server has not settled about an earlier slide stays on its own record: no list, no order and no bell row carries it"
  );

  // The refusals a person reads carry none of the plumbing's words.
  const PLUMBING = /\b(model|schema|column|table|prisma|postgres|route|env|indexer|registry|fixture|adapter|rpc|pda|delegate|cluster|configured|undefined|null|cron|database|server)\b/i;
  const SHAPES = /[`_]|[a-z][A-Z]|[A-Z]{5,}|\/api\/|\.tsx?\b/;
  const bad = REFUSAL_CODES.map((c) => refusal(c)).filter((r) => PLUMBING.test(r.message) || SHAPES.test(r.message));
  check(bad.length === 0, `the ${REFUSAL_CODES.length} refusal sentences are in a trader's words`, bad.map((r) => `${r.code}: ${r.message}`).join(" | "));
  check(
    REFUSAL_CODES.every((c) => {
      const s = refusal(c).status;
      return s >= 400 && s < 600;
    }),
    "every refusal is an error answer"
  );
  const nothingPlaced = REFUSAL_CODES.filter((c) => /Nothing was placed/.test(refusal(c).message));
  const beforeAnyWrite = new Set(["INVALID_BODY", "INVALID_KEY", "OUTSIDE_TOKEN", "PAIRED_MARKET", "ORDERS_DISABLED"]);
  check(nothingPlaced.every((c) => beforeAnyWrite.has(c)), '"Nothing was placed" is said only by refusals that come before any write', nothingPlaced.join(", "));
}

}

main()
  .catch((e: unknown) => {
    failures++;
    console.error(`  FAIL  the gate itself threw: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  })
  .finally(() => {
    console.log(failures === 0 ? "\nverify-orders: all checks passed" : `\nverify-orders: ${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  });
