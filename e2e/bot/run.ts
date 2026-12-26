// Sigma E2E bot — loop runner.
//
//   cd e2e && npx tsx bot/run.ts [--passes N] [--only surfaceA,surfaceB] [--headed]
//
// Each pass walks every surface in SURFACES. A surface is green when all of
// its steps pass in a pass. The loop ends when every surface is green, or when
// the failing set has been identical for STABLE_PASSES consecutive passes (a
// stable failure is a documented failure, not a flake), or at --passes.
// Results stream to out/results.jsonl; out/summary.json is rewritten each pass.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "fs";
import { ensureAccount } from "./account.ts";
import { Recorder, type StepResult } from "./recorder.ts";
import { login, newContext } from "./session.ts";
import { SURFACES, type Ctx } from "./surfaces.ts";
import { fundSolana } from "./fund.ts";

// --shim-walletlist: client-only rewrite of PrivySdkHost's `walletList:[]` to
// `walletList:["phantom"]` in the served JS (the one-line fix for the Solana
// wallet blocker, see REPORT W1). Lets the run exercise the devnet signing
// flows that sit behind that blocker. Never touches the server.
const SHIM = process.argv.includes("--shim-walletlist");
if (SHIM) process.env.E2E_SIGN = "1";
const BOT_SOL = "H38BxFaVna4E7DqUCysiXaGN3HJPBnfZtEuR2RXRKFug";

const ORIGIN = process.env.SIGMA_ORIGIN ?? "https://sigma-beta-sigmasocial.vercel.app";
const OUT = process.env.OUT_DIR ?? new URL("../out/", import.meta.url).pathname;
const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const MAX_PASSES = Number(arg("--passes") ?? 6);
const STABLE_PASSES = 2;
const only = arg("--only")?.split(",");

async function main() {
  if (!args.includes("--keep")) { rmSync(`${OUT}/results.jsonl`, { force: true }); rmSync(`${OUT}/shots`, { recursive: true, force: true }); }
  mkdirSync(OUT, { recursive: true });
  const keyFile = `${process.env.HOME}/.sigma-keys/e2e/bot-account.json`;
  if (!existsSync(keyFile)) throw new Error("no bot account; run bot/account.ts once with the beta publishable key");
  const acct = await ensureAccount(JSON.parse(readFileSync(keyFile, "utf8")).publishableKey);
  const browser = await chromium.launch({ headless: !args.includes("--headed") });
  const surfaces = SURFACES.filter((s) => !only || only.includes(s.id));
  const history: string[] = [];
  const state: Ctx["state"] = {};
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const ctx = await newContext(browser);
    if (SHIM) {
      await ctx.route(/\/_next\/static\/chunks\/.*\.js/, async (route) => {
        try {
          const res = await route.fetch({ timeout: 30000 });
          const body = await res.text();
          if (!body.includes("walletList:[]")) return await route.fulfill({ response: res, body });
          return await route.fulfill({ response: res, body: body.replaceAll("walletList:[]", 'walletList:["phantom"]') });
        } catch {
          // Transient network error: let the browser fetch it itself (unshimmed
          // chunks are fine unless it is the Privy host chunk; wallet-readiness
          // would then show it).
          await route.continue().catch(() => {});
        }
      });
    }
    try { console.log("[fund]", await fundSolana(BOT_SOL, 15)); } catch (e) { console.log("[fund] failed:", String(e).slice(0, 160)); }
    const page = await ctx.newPage();
    const rec = new Recorder(page, OUT, ORIGIN);
    rec.pass = pass;
    await login(rec, acct, OUT, browser);
    for (const s of surfaces) {
      rec.begin(s.id, s.file);
      try {
        await s.run({ page: rec.currentPage, rec, origin: ORIGIN, state, pass });
      } catch (e) {
        await rec.act("surface crashed", async () => ({ ok: false, outcome: String((e as Error).message).split("\n")[0] }));
      }
      // A surface may have navigated into a popup or closed the page; recover.
      if (rec.currentPage.isClosed()) rec.attach(await ctx.newPage());
      await rec.currentPage.keyboard.press("Escape").catch(() => {});
    }
    const mine = rec.results.filter((r) => r.pass === pass);
    const failing = [...new Set(mine.filter((r) => !r.ok).map((r) => `${r.surface} › ${r.step}`))].sort();
    const green = surfaces.filter((s) => !mine.some((r) => r.surface === s.id && !r.ok)).map((s) => s.id);
    writeSummary(pass, mine, green, failing);
    writeFileSync(`${OUT}/mode.json`, JSON.stringify({ shim: SHIM, origin: ORIGIN }));
    await ctx.close();
    console.log(`\n=== pass ${pass}: ${green.length}/${surfaces.length} surfaces green, ${failing.length} failing steps ===\n`);
    if (failing.length === 0) break;
    history.push(failing.join("\n"));
    if (history.length >= STABLE_PASSES && history.slice(-STABLE_PASSES).every((h) => h === history.at(-1))) {
      console.log(`failing set unchanged for ${STABLE_PASSES} passes — documenting and stopping`);
      break;
    }
  }
  await browser.close();
}

function writeSummary(pass: number, rs: StepResult[], green: string[], failing: string[]) {
  writeFileSync(`${OUT}/summary-pass${pass}.json`, JSON.stringify({ pass, green, failing, steps: rs.length, failures: rs.filter((r) => !r.ok) }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
