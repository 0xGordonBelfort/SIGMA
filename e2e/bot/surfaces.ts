// The surface map. One entry per surface the founder listed, plus a crawler
// sweep. Each `run` drives the real UI through the Recorder.
//
// MONEY RULES (enforced here, not by convention):
//   - Signs only on Solana devnet and Robinhood testnet 46630. `assertTestNetworks`
//     runs before any signing flow and refuses otherwise.
//   - Base / BNB / Hyperliquid: never signed (no shipped ticket anyway; quick
//     buy would route real USDC through Relay/deBridge).
//   - Auction bids use ledger diamonds only (no chain), and only on auctions
//     the bot itself can see as LIVE.
import type { Page } from "playwright";
import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import type { Recorder } from "./recorder.ts";
import { crawl, TOP_BAR } from "./crawl.ts";

export type Ctx = {
  page: Page;
  rec: Recorder;
  origin: string;
  pass: number;
  state: Record<string, unknown>;
};
export type Surface = { id: string; title: string; file: string; run: (c: Ctx) => Promise<void> };

// The project RPC when set (the public endpoint rate-limits — a 429 here was
// swallowed and read as "no transaction"), else the public devnet endpoint.
const DEVNET = new Connection(process.env.SOLANA_RPC_URL?.trim() || "https://api.devnet.solana.com", "confirmed");
const BOT_SOL = "H38BxFaVna4E7DqUCysiXaGN3HJPBnfZtEuR2RXRKFug";
const TREASURY_SOL = "2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp";

// ───────────────────────── helpers ─────────────────────────

async function api<T = any>(page: Page, path: string): Promise<{ status: number; body: T | null }> {
  return page.evaluate(async (p) => {
    const r = await fetch(p, { credentials: "same-origin" });
    let b = null;
    try { b = await r.json(); } catch {}
    return { status: r.status, body: b };
  }, path);
}

async function solBalance(addr = BOT_SOL) {
  return (await DEVNET.getBalance(new PublicKey(addr))) / LAMPORTS_PER_SOL;
}

/** What the app thinks the signer is. Null = every signing surface is dead. */
async function signerState(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    return {
      signer: !!w.__sigmaWalletSigner__,
      signerAddr: w.__sigmaWalletSigner__?.publicKey?.toBase58?.() ?? w.__sigmaWalletSigner__?.address ?? null,
      privy: w.__sigmaPrivy__ ?? null,
    };
  });
}

/**
 * Approve whatever Privy confirmation surface appears (its own modal or an
 * iframe). Returns what it clicked, or null if nothing appeared.
 */
async function approvePrivy(page: Page, timeoutMs = 15000): Promise<string | null> {
  const labels = /^(approve|confirm|sign|sign and send|sign & send|send|continue|accept)$/i;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const roots = [page.locator("#privy-modal-content"), page.locator('[id^="privy"]')];
    for (const r of roots) {
      const b = r.getByRole("button", { name: labels });
      if (await b.first().isVisible().catch(() => false)) {
        const t = (await b.first().innerText().catch(() => "")).trim();
        await b.first().click().catch(() => {});
        // Privy then shows a "Transaction signed!" sheet; the app's send only
        // proceeds once it is closed.
        // Scoped to Privy's own container: the app's modals have Close buttons too.
        const sheet = page.locator("#privy-modal-content, #privy-dialog").first();
        const done = sheet.getByRole("button", { name: /^(close|done)$/i }).filter({ hasText: /close|done/i });
        for (let i = 0; i < 30; i++) {
          if ((await sheet.getByText(/transaction signed|all set/i).count()) && (await done.first().isVisible().catch(() => false))) {
            await done.first().click().catch(() => {});
            return `privy: ${t} → closed success sheet`;
          }
          await page.waitForTimeout(500);
        }
        return `privy: ${t}`;
      }
    }
    for (const f of page.frames()) {
      if (!/privy/i.test(f.url())) continue;
      const b = f.getByRole("button", { name: labels });
      if (await b.first().isVisible().catch(() => false)) {
        await b.first().click().catch(() => {});
        return "privy iframe";
      }
    }
    await page.waitForTimeout(500);
  }
  return null;
}

/** Visible error/toast text right now (sonner, role=alert, inline errors). */
async function visibleErrors(page: Page) {
  const t = await page
    .locator('[role="alert"]:visible, [data-sonner-toast]:visible, .text-red-400:visible, .text-red-500:visible')
    .allInnerTexts()
    .catch(() => []);
  return [...new Set(t.map((s) => s.trim()).filter(Boolean))].slice(0, 4).join(" | ");
}

function notBuilt(rec: Recorder, step: string, detail: string) {
  return rec.act(step, async () => ({ ok: false, outcome: `NOT BUILT — ${detail}` }), { settleMs: 0 });
}


/**
 * Lamport delta for the bot wallet across the transactions it SIGNED since
 * `sinceSec` (top-ups from the treasury are not signed by the bot, so they are
 * excluded). Immune to the other loop's spends and to mid-step top-ups.
 */
async function botSpendSince(sinceSec: number, waitMs = 40000, watch?: string): Promise<{ sol: number; sigs: string[]; watched: number }> {
  const me = new PublicKey(BOT_SOL);
  const deadline = Date.now() + waitMs;
  while (true) {
    const sigs = (await DEVNET.getSignaturesForAddress(me, { limit: 15 }).catch(() => [])).filter((x) => (x.blockTime ?? 0) >= sinceSec - 2 && !x.err);
    let total = 0;
    let watched = 0;
    const mine: string[] = [];
    for (const x of sigs) {
      const tx = await DEVNET.getTransaction(x.signature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      if (!tx?.meta) continue;
      const keys = tx.transaction.message.staticAccountKeys.map((k) => k.toBase58());
      const nSigners = tx.transaction.message.header.numRequiredSignatures;
      const i = keys.indexOf(BOT_SOL);
      if (i < 0 || i >= nSigners) continue; // bot did not sign it (e.g. a treasury top-up)
      total += (tx.meta.preBalances[i] - tx.meta.postBalances[i]) / LAMPORTS_PER_SOL;
      const w = watch ? keys.indexOf(watch) : -1;
      if (w >= 0) watched += (tx.meta.postBalances[w] - tx.meta.preBalances[w]) / LAMPORTS_PER_SOL;
      mine.push(x.signature.slice(0, 10));
    }
    if (mine.length || Date.now() > deadline) return { sol: total, sigs: mine, watched };
    await new Promise((r) => setTimeout(r, 2500));
  }
}

// ───────────────────────── surfaces ─────────────────────────

export const SURFACES: Surface[] = [
  {
    id: "wallet-readiness",
    title: "Embedded wallet is linked and a signer is published",
    file: "src/lib/privy/EmbeddedWalletLinker.tsx · src/app/api/wallets/link/route.ts · src/lib/solana/SigmaWalletBridge.tsx",
    async run({ page, rec }) {
      await rec.goto("load /portfolio", "/portfolio", { settleMs: 3000 });
      await rec.act("Privy Solana wallet + signer reach the client", async () => {
        // Poll instead of a fixed settle: the fixed app publishes in under 2 s; give it 30 s.
        let s = await signerState(page);
        let sig = "";
        for (let i = 0; i < 30 && !s.signer; i++) {
          await page.waitForTimeout(1000);
          s = await signerState(page);
          sig = await page.evaluate(() => String((window as any).__sigmaLinkedSig__ ?? ""));
        }
        // __sigmaLinkedSig__ = `${authenticated}:${solana}:${evm}`
        return { ok: s.signer, outcome: `signer=${s.signer} signerAddr=${s.signerAddr ?? "null"} linkedSig=${sig} privyWallets=${s.privy?.privyWalletCount}` };
      }, { settleMs: 0 });
      await rec.act("Server has the embedded address (/api/me)", async () => {
        const me = await api(page, "/api/me");
        const addr = (me.body as any)?.user?.embeddedWalletAddress ?? (me.body as any)?.user?.walletAddress;
        return { ok: !!addr, outcome: `addr=${addr ?? "null"} (null => /api/wallets/link attestation failed; see PRIVY_APP_SECRET)` };
      }, { settleMs: 0 });
      await rec.act("Dashboard Deposit enabled", async () => {
        const dis = await page.getByRole("button", { name: /^deposit$/i }).first().isDisabled().catch(() => true);
        const chip = await page.getByText(/not connected/i).first().isVisible().catch(() => false);
        return { ok: !dis && !chip, outcome: `deposit disabled=${dis}, "Not connected" chip=${chip}` };
      }, { settleMs: 0 });
    }
  },

  {
    id: "trade-solana",
    title: "Trade ticket — Solana (devnet curve)",
    file: "src/components/launchpad/tradeViewV2/TradeViewV2.tsx (TradePanel) · src/lib/solana/useTokenTrade.ts",
    async run({ page, rec, state }) {
      const live = await api(page, "/api/launchpad/live");
      const sol = ((live.body as any)?.launches ?? []).filter((l: any) => l.chain !== "robinhood");
      const mint = sol[0]?.mint ?? "EW6ejCBuRoWMzjiqUKb6Qs6EqdaAPdLKgSqN6hvsiGma";
      state.solMint = mint;
      await rec.goto(`load ticket ${mint.slice(0, 6)}`, `/trade-view-v2/${mint}`, { settleMs: 6000 });
      const amount = page.getByLabel("Amount in USD").first();
      await rec.click("Buy tab", page.getByRole("button", { name: /^buy$/i }));
      for (const v of ["5", "10", "25"]) {
        const chip = page.getByTestId(`tv2-trade-fill-${v}`);
        if (await chip.count()) await rec.click(`fill chip ${v}`, chip);
      }
      await rec.act("type $1 amount", async () => { await amount.fill("1"); return `input=${await amount.inputValue()}`; });
      await rec.click("Trade settings gear", page.getByLabel("Trade settings"), { expectModal: true });
      await page.keyboard.press("Escape");
      const cta = page.locator("button").filter({ hasText: /^(buy|sell \w+|add solana|connect wallet to trade|sign in to trade|setting up your wallet…|loading market…)$/i }).last();
      let ctaText = (await cta.innerText().catch(() => "")).trim();
      // 'Add Solana' = zero/unknown SOL balance -> wallet.fundWallet() (TradeViewV2.tsx:3157). It is a FUNDING flow, never approve it.
      if (/^add solana$/i.test(ctaText)) {
        await rec.act("click 'Add Solana' (opens funding; must NOT be approved)", async () => {
          const s0 = await signerState(page);
          await cta.click();
          await page.waitForTimeout(4000);
          const privyModal = await page.locator("#privy-modal-content, #privy-dialog, iframe[src*='privy.io'][src*='fund'], iframe[src*='moonpay']").count();
          await page.keyboard.press("Escape");
          // Opening a Privy funding surface counts as pass; a dead click with no address is the app bug.
          return {
            ok: privyModal > 0,
            outcome: `signer=${s0.signer} addr=${s0.signerAddr ?? "null"} fundingModal=${privyModal > 0} ${privyModal ? "" : "(dead click — fundWallet had no address)"}`,
          };
        }, { settleMs: 1000 });
        ctaText = (await cta.innerText().catch(() => "")).trim();
      }
      if (!/^buy$/i.test(ctaText)) {
        await rec.act("CTA ready to buy", async () => ({ ok: false, outcome: `CTA reads "${ctaText || "(none)"}" — cannot trade` }), { settleMs: 0 });
        return;
      }
      await rec.act("Buy $1 → sign on devnet", async () => {
        const t0 = Math.floor(Date.now() / 1000);
        await cta.click();
        const clicked = await approvePrivy(page);
        const { sol: spent, sigs } = await botSpendSince(t0);
        const err = await visibleErrors(page);
        const success = await page.getByText(/bought|success|confirmed|view tx/i).first().isVisible().catch(() => false);
        // $1 at devnet SOL price — read the price the ticket used to compare.
        const usdPerSol = Number((await api(page, "/api/oracle/sol-usd")).body?.usd ?? 0) || null;
        const expectedSol = usdPerSol ? 1 / usdPerSol : null;
        let mismatch: string | undefined;
        if (expectedSol && spent > 0 && Math.abs(spent - expectedSol) > expectedSol * 0.10 + 0.00204 + 0.0002)
          mismatch = `ticket showed $1 (~${expectedSol.toFixed(5)} SOL) but wallet paid ${spent.toFixed(5)} SOL`;
        return { ok: spent > 0 && !mismatch, outcome: `privy=${clicked ?? "no prompt"} spent=${spent.toFixed(5)} SOL tx=${sigs.join(",") || "none"} success=${success} ${err ? "err: " + err : ""}`, mismatch };
      }, { settleMs: 2000 });
      await rec.click("Sell tab", page.getByRole("button", { name: /^sell$/i }));
      const fill50 = page.getByTestId("tv2-trade-fill-50");
      if (await fill50.count()) await rec.click("sell 50% chip", fill50);
    },
  },

  {
    id: "trade-robinhood",
    title: "Trade ticket — Robinhood (testnet curve)",
    file: "src/components/launchpad/tradeViewV2/TradeViewV2.tsx · src/lib/evm/useEvmTrade.ts",
    async run({ page, rec, state }) {
      const live = await api(page, "/api/launchpad/live");
      const rh = ((live.body as any)?.launches ?? []).filter((l: any) => l.chain === "robinhood");
      state.rhMint = rh[0]?.mint ?? state.rhCreated;
      if (!state.rhMint) {
        await rec.act("find a Robinhood launch", async () => ({ ok: false, outcome: `0 Robinhood launches on /api/launchpad/live (status ${live.status}); nothing to trade until create-robinhood succeeds` }), { settleMs: 0 });
        return;
      }
      await rec.goto("load Robinhood ticket", `/trade-view-v2/${state.rhMint}`, { settleMs: 6000 });
      await rec.act("pool state shown", async () => {
        const t = await page.getByTestId("tv2-evm-pool-state").innerText().catch(() => "");
        return { ok: !!t, outcome: t || "tv2-evm-pool-state missing" };
      });
      await page.getByLabel("Amount in USD").first().fill("1").catch(() => {});
      const cta = page.locator("button").filter({ hasText: /^(buy|not available here|sign in to trade|setting up your wallet…|loading market…)$/i }).last();
      const txt = (await cta.innerText().catch(() => "")).trim();
      // Never clicked: signing is only allowed on testnet 46630, and the trade
      // flow is gated on that in create-robinhood before any launch exists.
      await rec.act("CTA state (not clicked)", async () => ({ ok: /^buy$/i.test(txt), outcome: `CTA "${txt}"` }), { settleMs: 0 });
    },
  },

  {
    id: "trade-base-bnb-hyperliquid",
    title: "Trade ticket — Base, BNB, Hyperliquid",
    file: "src/components/launchpad/DexScreener.tsx L1801 · src/lib/execution/router.ts",
    async run({ page, rec }) {
      for (const [chain, label] of [["base", "Base"], ["bsc", "BNB"], ["hyperevm", "Hyperliquid"]] as const) {
        const r = await api(page, `/api/market-tokens?chain=${chain}&limit=3`);
        const toks = (r.body as any)?.tokens ?? [];
        await rec.act(`${label}: market tokens listed`, async () => ({ ok: r.status === 200 && toks.length > 0, outcome: `HTTP ${r.status}, ${toks.length} tokens` }), { settleMs: 0 });
        await notBuilt(rec, `${label}: in-app trade ticket`, "no ticket ships for external EVM pairs; DexScreener shows a dimmed 'Quick buy … isn't live yet' chip; cross-chain buy path only mounts on /xchain-test (dev only)");
      }
      await rec.goto("load /dex", "/dex", { settleMs: 4000 });
      await rec.act("quick-buy chip copy for non-Solana rows", async () => {
        const n = await page.getByText(/isn't live yet/i).count();
        return `${n} 'isn't live yet' notes visible`;
      });
    },
  },

  {
    id: "create-solana",
    title: "Create console — Solana coin",
    file: "src/components/create/CreateConsole.tsx · src/lib/solana/launchPipeline.ts",
    async run({ page, rec, pass, state }) {
      await rec.goto("load /create", "/create", { settleMs: 4000 });
      for (const tab of ["Coins", "NFTs", "Hybrid"]) {
        const t = page.getByRole("tablist", { name: "What to create" }).getByRole("tab", { name: new RegExp(tab, "i") });
        if (await t.count()) await rec.click(`tab ${tab}`, t);
      }
      await rec.click("tab Coins", page.getByRole("tablist", { name: "What to create" }).getByRole("tab", { name: /coins/i }));
      for (const chip of ["Robinhood", "Ethereum", "Base", "BNB", "Solana"]) {
        await rec.act(`chain chip ${chip}`, async () => {
          const b = page.getByRole("button", { name: new RegExp(`^${chip}`, "i") }).first();
          const dis = await b.isDisabled().catch(() => true);
          if (!dis) await b.click();
          return `${dis ? "disabled" : "selected"} aria-pressed=${await b.getAttribute("aria-pressed").catch(() => null)}`;
        });
      }
      for (const card of ["Gold Standard", "Zero Capital", "Bagwork", "Big Red"]) {
        await rec.click(`contract card ${card}`, page.getByText(card, { exact: true }).first());
      }
      if (pass > 1 && state.solCreateDone) return; // one launch per run is enough
      await rec.act("fill name/ticker/description/image", async () => {
        await page.fill("#create-name", `E2E Bot ${Date.now() % 100000}`);
        await page.locator('input[placeholder="GOAT"]').first().fill("E2EB").catch(() => {});
        await page.locator('textarea[placeholder^="What is it"]').first().fill("End-to-end test coin. Ignore.").catch(() => {});
        const f = page.locator('input[type="file"]');
        const n = await f.count();
        for (let i = 0; i < n; i++) await f.nth(i).setInputFiles(new URL(i % 2 ? "../out/banner.png" : "../out/avatar.png", import.meta.url).pathname).catch(() => {});
        return `${n} file inputs filled`;
      });
      const submit = page.getByRole("button", { name: /^create token$/i });
      await rec.act("Create token → sign on devnet", async () => {
        if (!(await submit.count())) return { ok: false, outcome: "no 'Create token' button" };
        if (await submit.isDisabled()) return { ok: false, outcome: `'Create token' disabled — ${await visibleErrors(page) || (await page.getByText(/still needed|required|connect/i).first().innerText().catch(() => "no reason shown"))}` };
        const t0 = Math.floor(Date.now() / 1000);
        await submit.click();
        // The launch pipeline can ask for more than one signature.
        const prompts: string[] = [];
        for (let k = 0; k < 3; k++) { const p1 = await approvePrivy(page, k ? 8000 : 20000); if (!p1) break; prompts.push(p1); }
        const p = prompts.join(" + ") || null;
        await page.waitForURL(/trade-view-v2|launchpad\?.*v2=|\/c\/[1-9A-HJ-NP-Za-km-z]{32,44}/, { timeout: 60000 }).catch(() => {});
        const { sol: spent } = await botSpendSince(t0, 5000);
        const landed = /trade-view-v2|v2=|\/c\/[1-9A-HJ-NP-Za-km-z]{32,44}/.test(page.url());
        if (landed) { state.solCreateDone = true; state.solCreated = page.url().split("/").pop(); }
        return { ok: landed, outcome: `privy=${p ?? "no prompt"} landed=${landed} spent=${spent.toFixed(4)} SOL ${await visibleErrors(page)}` };
      }, { settleMs: 2000 });
    },
  },

  {
    id: "create-robinhood",
    title: "Robinhood create form",
    file: "src/components/launchpad/LaunchCreateInline.tsx · src/lib/evm/useEvmLaunch.ts",
    async run({ page, rec, state }) {
      await rec.goto("load create /create Robinhood hand-off", "/create", { settleMs: 3000 });
      await rec.act("Robinhood chip → hand-off link", async () => {
        await page.getByRole("button", { name: /^robinhood/i }).first().click();
        const link = page.locator('a[href*="chain=robinhood"]');
        return { ok: (await link.count()) > 0, outcome: `${await link.count()} hand-off link(s)` };
      });
      await rec.goto("load Robinhood create form", "/launchpad?create=coin&chain=robinhood", { settleMs: 5000 });
      await rec.act("fill Robinhood coin form", async () => {
        await page.fill('input[placeholder="Name your coin"]', `E2E RH ${Date.now() % 100000}`);
        await page.fill('input[placeholder="DOGE"]', "E2ERH");
        await page.locator('input[placeholder="One line that lands the vibe."]').fill("E2E test").catch(() => {});
        const f = page.locator('input[type="file"]').first();
        if (await f.count()) await f.setInputFiles(new URL("../out/avatar.png", import.meta.url).pathname);
      });
      const chains = await api(page, "/api/launchpad/chains");
      const rh = ((chains.body as any)?.chains ?? []).find((c: any) => c.chain === "robinhood");
      const onTestnet = /46630/.test(JSON.stringify(rh ?? {}));
      if (!rh?.available || !onTestnet) {
        await rec.act("Robinhood launch available on testnet", async () => ({ ok: false, outcome: `BLOCKED (not signed) — available=${rh?.available}; ${String(rh?.reason ?? "").slice(0, 160)}` }), { settleMs: 0 });
        await rec.act("Create coin button state", async () => {
          const b = page.getByRole("button", { name: /^create coin$/i });
          return `present=${(await b.count()) > 0} disabled=${await b.isDisabled().catch(() => null)}`;
        }, { settleMs: 0 });
        return;
      }
      const submit = page.getByRole("button", { name: /^create coin$/i });
      await rec.act("Create coin → sign on Robinhood testnet", async () => {
        if (!(await submit.count())) return { ok: false, outcome: "no 'Create coin' button" };
        if (await submit.isDisabled()) return { ok: false, outcome: `'Create coin' disabled — ${await visibleErrors(page) || "no reason shown"}` };
        await submit.click();
        const p = await approvePrivy(page, 20000);
        await page.waitForTimeout(25000);
        const err = await visibleErrors(page);
        const url = page.url();
        const m = url.match(/0x[0-9a-f]{40}/i);
        if (m) state.rhCreated = m[0].toLowerCase();
        return { ok: !!m, outcome: `privy=${p ?? "no prompt"} url=${new URL(url).pathname}${new URL(url).search.slice(0, 60)} ${err}` };
      }, { settleMs: 2000 });
    },
  },

  {
    id: "mint-pages",
    title: "NFT mint pages — minting / sold out / not yet started",
    file: "src/app/(app)/collections/[slug]/mint/page.tsx · src/components/collections/PublicMintButton.tsx · src/lib/collections/getCollections.ts",
    async run({ page, rec, state }) {
      const B = new URL(page.url() || "https://sigma-beta-sigmasocial.vercel.app").origin;
      const cases: [string, string, RegExp][] = [
        ["minting", "sigma-mint-path-test", /^LIVE$/],
        // Harness fixture: stored UPCOMING, no dates, onChain false. Derives LIVE today (app bug, getCollections.ts:130).
        ["not yet started (undeployed fixture)", "render-verify-1788146751464", /^UPCOMING$/],
        ["window closed (derives SOLD OUT)", "gat-ethereum-usd", /^SOLD OUT$/],
      ];
      if (state.ownCollection) cases.push(["sold out (bot's own, minted out)", String(state.ownCollection), /^SOLD OUT$/]);
      for (const [label, slug, want] of cases) {
        await rec.goto(`${label}: load /collections/${slug}/mint`, `/collections/${slug}/mint`, { settleMs: 5000 });
        await rec.act(`${label}: status reads ${want.source.replace(/[\^$]/g, "")}`, async () => {
          const v = await page.getByText("Status", { exact: true }).first()
            .locator("xpath=following-sibling::div[1]").innerText({ timeout: 5000 }).catch(() => "");
          const s = v.trim();
          return { ok: want.test(s), outcome: `Status stat: ${s || "none"}` };
        }, { settleMs: 0 });
        await rec.act(`${label}: mint button state`, async () => {
          const sec = page.locator('section[aria-label="Mint"]');
          if (!(await sec.count())) return { ok: true, outcome: "(no Mint section)" };
          const btn = sec.getByRole("button", { name: /^(Mint|Minted out)/ }).first();
          const enabled = await btn.isEnabled().catch(() => false);
          const label = (await btn.innerText().catch(() => "")).trim();
          const hasSigner = await page.evaluate(() => !!(window as any).__sigmaWalletSigner__?.address).catch(() => false);
          const quoteLine = (await sec.locator("p").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 120);
          // Never click: a click with a signer would start a real mint.
          return {
            ok: !!label,
            outcome: `button="${label}" enabled=${enabled} signer=${hasSigner}${!hasSigner && enabled ? " (BLOCKED_BY_WALLET: click would throw NO_WALLET 'Connect your Sigma wallet')" : ""} · ${quoteLine}`,
          };
        }, { settleMs: 0 });
      }
      // Sold-out state: mint out the bot's OWN supply-1 collection (never anyone else's).
      if (process.env.E2E_SIGN === "1" && state.ownCollection && !state.ownMinted) {
        const slug = String(state.ownCollection);
        await rec.goto("own collection: load mint page", `/collections/${slug}/mint`, { settleMs: 5000 });
        await rec.act("own collection: Mint #1 → sign on devnet → SOLD OUT", async () => {
          const btn = page.locator('section[aria-label="Mint"]').getByRole("button", { name: /^Mint/ }).first();
          if (!(await btn.count())) return { ok: false, outcome: "no Mint button on own collection (not on-chain / no mintDelegate — see create-collection confirm)" };
          const t0 = Math.floor(Date.now() / 1000);
          await btn.click();
          const p = await approvePrivy(page, 20000);
          const { sol, sigs } = await botSpendSince(t0, 40000);
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForTimeout(5000);
          const st = (await page.getByText("Status", { exact: true }).first().locator("xpath=following-sibling::div[1]").innerText().catch(() => "")).trim();
          if (st === "SOLD OUT") state.ownMinted = true;
          return { ok: st === "SOLD OUT" && sigs.length > 0, outcome: `privy=${p ?? "no prompt"} paid=${sol.toFixed(5)} SOL tx=${sigs.join(",") || "none"} status after=${st || "?"}` };
        }, { settleMs: 1000 });
      }
      // An undeployed collection must refuse a quote (read-only POST: quote reserves nothing).
      await rec.act("undeployed fixture: quote refused 409 NOT_ON_CHAIN", async () => {
        const list: any = await (await page.request.get(`${B}/api/collections?take=200`)).json().catch(() => ({}));
        const rows: any[] = list?.collections ?? [];
        const undeployedLive = rows.filter((c) => !c.onChain && c.status === "LIVE").map((c) => c.slug);
        // The public list now hides harness fixtures (render-verify-*), so the
        // fixture is resolved by slug, not found in the list.
        const one: any = await (await page.request.get(`${B}/api/marketplace/collections/render-verify-1788146751464`)).json().catch(() => ({}));
        const id = one?.collection?.id;
        if (!id) return { ok: false, outcome: "fixture not found by slug" };
        const r = await page.request.post(`${B}/api/collections/${id}/mint/quote`, { headers: { origin: B } });
        const body = (await r.text()).slice(0, 120);
        return { ok: r.status() === 409 && body.includes("NOT_ON_CHAIN"), outcome: `HTTP ${r.status()} ${body} · ${undeployedLive.length} undeployed rows read LIVE in /api/collections` };
      }, { settleMs: 0 });
    },
  },

  {
    id: "create-collection",
    title: "Create-collection modal (Privy-wallet path; linked-wallet path shares the signer)",
    file: "src/components/collections/CreateCollectionModal.tsx · src/app/api/collections/[id]/confirm/route.ts",
    async run({ page, rec, state }) {
      await rec.goto("open /diamonds?create=collection", "/diamonds?create=collection", { settleMs: 5000 });
      const dlg = page.getByRole("dialog", { name: "Create collection" });
      const stepLabel = dlg.getByText(/^Step \d of 3$/);
      const cont = dlg.getByRole("button", { name: /^continue/i });
      await rec.act("modal open", async () => ({ ok: await dlg.isVisible().catch(() => false), outcome: `dialog 'Create collection' ${await stepLabel.innerText().catch(() => "")}` }), { settleMs: 0 });
      if (state.ownCollection) return;
      await rec.act("Details step", async () => {
        await dlg.locator("#col-name").fill(`E2E Bot Drop ${Date.now() % 100000}`);
        await dlg.locator("#col-symbol").fill("E2EB");
        await dlg.locator("#col-desc").fill("Automated test collection, supply 1.");
        const img = new URL("../out/avatar.png", import.meta.url).pathname;
        const f = dlg.locator('input[type="file"]'); // [0] = main graphic, [1] = banner — BOTH required
        const n = await f.count();
        for (let i = 0; i < n; i++) {
          const up = page.waitForResponse((r) => r.url().includes("/api/upload/"), { timeout: 20000 }).catch(() => null);
          await f.nth(i).setInputFiles(img);
          await up;
        }
        await page.waitForTimeout(800);
        const enabled = await cont.isEnabled().catch(() => false);
        return { ok: n === 2 && enabled, outcome: `${n} image inputs uploaded; Continue ${enabled ? "enabled" : "DISABLED (name>=3, symbol 2-10 alnum, graphic+banner required)"}` };
      });
      await rec.click("Continue → Mint step", cont);
      await rec.act("Mint step: diamonds, supply 1, price 0", async () => {
        const s = await stepLabel.innerText().catch(() => "");
        if (s !== "Step 2 of 3") return { ok: false, outcome: `still on ${s}` };
        // On-chain collections must be SOL-priced (server: DIAMONDS_NOT_ON_CHAIN).
        await dlg.getByRole("button", { name: process.env.E2E_SIGN === "1" ? "SOL" : "Diamonds", exact: true }).click();
        await dlg.locator("#col-price").fill("0");
        await dlg.locator("#col-supply").fill("1");
        // Signing runs (E2E_SIGN=1) take the Solana / Privy-wallet path; otherwise DB-only.
        await dlg.getByRole("button", { name: process.env.E2E_SIGN === "1" ? "Solana" : "No chain", exact: true }).click();
        const chains = await dlg.getByRole("button", { name: /^(No chain|Solana|Ethereum|Robinhood)$/ })
          .evaluateAll((els) => els.map((e) => `${e.textContent}${(e as HTMLButtonElement).disabled ? "(off)" : ""}`).join(" "));
        const enabled = await cont.isEnabled().catch(() => false);
        return { ok: enabled, outcome: `chains: ${chains}; Continue ${enabled ? "enabled" : "DISABLED"}` };
      });
      await rec.click("Continue → Create step", cont);
      await rec.act("Create step: receipt + submit enabled", async () => {
        const s = await stepLabel.innerText().catch(() => "");
        const b = dlg.getByRole("button", { name: /^create collection$/i });
        const enabled = (await b.count()) === 1 && (await b.isEnabled().catch(() => false));
        const receipt = (await dlg.innerText()).replace(/\n+/g, " | ").slice(0, 300);
        return { ok: s === "Step 3 of 3" && enabled, outcome: `${s}; submit ${enabled ? "enabled" : "DISABLED"}; ${receipt}` };
      }, { settleMs: 0 });
      // Submit only on signing runs (Solana devnet collection, supply 1, free) or when opted in.
      if (process.env.E2E_SIGN !== "1" && process.env.E2E_CREATE_COLLECTION !== "1") return;
      await rec.act(`Create collection (${process.env.E2E_SIGN === "1" ? "Solana, Privy wallet signs" : "no chain, DB row"})`, async () => {
        const b = dlg.getByRole("button", { name: /^create collection$/i });
        const resP = page.waitForResponse((r) => r.url().endsWith("/api/collections") && r.request().method() === "POST", { timeout: 20000 }).catch(() => null);
        const confP = page.waitForResponse((r) => /\/api\/collections\/[^/]+\/confirm$/.test(r.url()), { timeout: 90000 }).catch(() => null);
        await b.click();
        const res = await resP;
        const body: any = res ? await res.json().catch(() => ({})) : {};
        let privy = "", conf = "";
        if (body?.onchain?.status === "SIGNATURE_REQUIRED") {
          privy = (await approvePrivy(page, 25000)) ?? "no prompt";
          const c = await confP;
          conf = c ? `confirm ${c.status()} ${(await c.text().catch(() => "")).slice(0, 120)}` : "confirm never called";
        }
        await page.waitForTimeout(3000);
        const done = await dlg.getByText(/collection created/i).isVisible().catch(() => false);
        const slug = body?.slug ?? body?.collection?.slug;
        if (typeof slug === "string") state.ownCollection = slug;
        const confOk = !conf || /^confirm 2/.test(conf);
        return { ok: !!res && res.ok() && done && confOk, outcome: `POST /api/collections ${res?.status() ?? "no response"} slug=${slug ?? "-"} onchain=${body?.onchain?.status ?? "-"} ${privy ? "privy=" + privy : ""} ${conf} ${await visibleErrors(page)}` };
      }, { settleMs: 2000 });
    },
  },

  {
    id: "auctions",
    title: "Auctions — board, cards, mystery tiles, detail, bid; settle/refund/cancel/unwind",
    file: "src/components/auctions/AuctionsView.tsx · AuctionDetailView.tsx · BidModal.tsx · src/lib/auctions/settle.ts",
    async run({ page, rec }) {
      await rec.goto("load auctions board", "/diamonds?tab=auctions", { settleMs: 5000 });
      const r = await api(page, "/api/auctions");
      const list = (r.body as any)?.auctions ?? [];
      await rec.act("GET /api/auctions", async () => ({ ok: r.status === 200, outcome: `HTTP ${r.status}, ${list.length} auctions, ${list.filter((a: any) => a.kind === "LOOT_BOX").length} mystery` }), { settleMs: 0 });
      const createBtn = page.getByRole("button", { name: /create/i }).first();
      await rec.act("Create auction control (admin-only)", async () => `visible=${await createBtn.isVisible().catch(() => false)} (bot is not admin)`, { settleMs: 0 });
      if (!list.length) {
        await rec.act("auction cards / detail / bid", async () => ({ ok: false, outcome: "BLOCKED — 0 auctions exist on beta and only platform/admin sellers can list; cards, mystery tiles, detail and bid modal cannot be exercised" }), { settleMs: 0 });
      } else {
        const a = list.find((x: any) => x.status === "LIVE") ?? list[0];
        await rec.goto("auction detail", `/diamonds/auctions/${a.id}`, { settleMs: 4000 });
        await rec.click("Bid CTA", page.getByRole("button", { name: /^bid/i }), { expectModal: true });
      }
      await notBuilt(rec, "settle / refund in UI", "server-only via /api/auctions/cron/close; winner sees 'Claim' only");
      await notBuilt(rec, "cancel a LIVE auction", "no route or control; DELETE discards DRAFT only");
      await notBuilt(rec, "unwind path", "exists only in the on-chain program (0be1f1e3, 91ff088b), nothing in src/");
    },
  },

  {
    id: "transfer-rule-warning",
    title: "Amber transfer-rule warning",
    file: "docs/auction-p0-app-work-2026-11-14.md §4.1 (spec only)",
    async run({ rec }) {
      await notBuilt(rec, "amber warning on auction detail", "spec only; needs Auction.transferRuleChangedAt from unapplied prisma/sql/2026-11-15-auction-escrow.sql");
    },
  },

  {
    id: "settings-slippage",
    title: "Settings panel + slippage store shared across top bar and dock",
    file: "src/components/chrome/TradeSettingsPanel.tsx · src/lib/quickbuy.ts · src/lib/launchpad/tradePresets.ts",
    async run({ page, rec }) {
      await rec.goto("load /dex", "/dex", { settleMs: 4000 });
      await rec.click("top bar Quick Buy settings", page.getByLabel("Quick Buy settings"), { settleMs: 1500 });
      const panel = page.getByTestId("trade-settings-panel");
      await rec.act("panel visible", async () => ({ ok: await panel.first().isVisible().catch(() => false), outcome: "trade-settings-panel" }), { settleMs: 0 });
      await rec.click("mode Sell", page.getByTestId("quickbuy-mode-sell"));
      await rec.click("mode Buy", page.getByTestId("quickbuy-mode-buy"));
      await rec.act("set slippage 33 → store", async () => {
        await page.getByTestId("setting-slippage").first().fill("33");
        await page.getByTestId("setting-slippage").first().blur();
        await page.waitForTimeout(500);
        const s = await page.evaluate(() => localStorage.getItem("sigma:quickbuy"));
        const v = s ? JSON.parse(s).maxSlippagePct : null;
        return { ok: v === 33, outcome: `sigma:quickbuy.maxSlippagePct=${v}` };
      });
      await rec.act("slippage 99 clamps to 50", async () => {
        const inp = page.getByTestId("setting-slippage").first();
        await inp.fill("99");
        await inp.blur();
        await page.waitForTimeout(500);
        const v = JSON.parse((await page.evaluate(() => localStorage.getItem("sigma:quickbuy"))) ?? "{}").maxSlippagePct;
        const shown = await inp.inputValue();
        const slider = await page.getByTestId("setting-slippage-slider").first().inputValue().catch(() => "");
        const maxAttr = await inp.getAttribute("max");
        return {
          ok: typeof v === "number" && v <= 50 && Number(shown) <= 50 && Number(shown) === v && (slider === "" || Number(slider) === v),
          outcome: `stored=${v} shown=${shown} slider=${slider} inputMax=${maxAttr}`,
        };
      });
      await rec.act("out-of-range 150 does not leave a stale field", async () => {
        const inp = page.getByTestId("setting-slippage").first();
        await inp.fill("150");
        await inp.blur();
        await page.waitForTimeout(500);
        const v = JSON.parse((await page.evaluate(() => localStorage.getItem("sigma:quickbuy"))) ?? "{}").maxSlippagePct;
        const shown = await inp.inputValue();
        return { ok: Number(shown) === v && v <= 50, outcome: `stored=${v} shown=${shown}` };
      });
      await rec.click("Done", page.getByTestId("settings-done"));
      await rec.act("reopen shows same value (shared store)", async () => {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(3000);
        await page.getByLabel("Quick Buy settings").first().click();
        await page.waitForTimeout(800);
        const shown = await page.getByTestId("setting-slippage").first().inputValue().catch(() => "");
        const v = JSON.parse((await page.evaluate(() => localStorage.getItem("sigma:quickbuy"))) ?? "{}").maxSlippagePct;
        return { ok: shown !== "" && Number(shown) === v, outcome: `after reload panel=${shown} store=${v}` };
      });
      await rec.act("ticket preset slippage (separate store) is independent", async () => {
        const p = await page.evaluate(() => localStorage.getItem("sigma:tradePresets:v1"));
        return `sigma:tradePresets:v1=${(p ?? "unset").slice(0, 120)} — two stores: Quick Buy panel does NOT drive the TV2 ticket's slippage`;
      }, { settleMs: 0 });
      await rec.act("rail (dock) presentation on /feed shows the same stored value", async () => {
        await page.evaluate(() => { const q = JSON.parse(localStorage.getItem("sigma:quickbuy") ?? "{}"); q.maxSlippagePct = 27; localStorage.setItem("sigma:quickbuy", JSON.stringify(q)); });
        await page.goto(page.url().split("/").slice(0, 3).join("/") + "/feed", { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(5000);
        await page.getByLabel("Quick Buy settings").first().click();
        await page.waitForTimeout(1200);
        const inDock = await page.locator('[data-testid="dock-column"] [data-testid="trade-settings-panel"], aside [data-testid="trade-settings-panel"]').count();
        const shown = await page.getByTestId("setting-slippage").first().inputValue().catch(() => "");
        return { ok: Number(shown) === 27, outcome: `panel ${inDock ? "docked in the rail" : "as modal"} shows ${shown || "(none)"} for stored 27` };
      });
      await rec.click("Reset", page.getByTestId("settings-reset"));
      await rec.click("Done", page.getByTestId("settings-done"));
    },
  },

  {
    id: "screener-links",
    title: "External screener deep links",
    file: "src/components/dock/modules/TopGainersModule.tsx · src/components/launchpad/DexScreener.tsx · src/lib/terminal/source.ts",
    async run({ page, rec }) {
      const r = await api(page, "/api/market-tokens?sort=gainers&limit=25");
      const toks = (r.body as any)?.tokens ?? [];
      await rec.act("market tokens carry dexUrl", async () => {
        // A well-formed deep link: dexscreener.com/<row chain>/<row pairAddress> (DexScreener lowercases the path).
        const bad = toks.filter((t: any) => {
          const m = /^https:\/\/dexscreener\.com\/([a-z0-9]+)\/([A-Za-z0-9]+)$/.exec(t.dexUrl ?? "");
          return !m || m[1] !== t.chain || !t.pairAddress || m[2].toLowerCase() !== String(t.pairAddress).toLowerCase();
        });
        return { ok: toks.length > 0 && bad.length === 0, outcome: `${toks.length - bad.length}/${toks.length} well-formed (chain + pair match); bad: ${bad.slice(0, 3).map((t: any) => `${t.chain}:${t.symbol}→${t.dexUrl}`).join(" | ") || "none"}` };
      }, { settleMs: 0 });

      // The dock does NOT mount on /dex (not a DOCK_PAGE_PREFIXES route). /feed carries it at >=1200px.
      // Picking a view PUTs /api/me/dock (a DB write of the saved view) — answer it locally so the pass stays read-only.
      const dockWrite = (route: import("playwright").Route) =>
        route.request().method() === "GET" ? route.continue() : route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      await page.route("**/api/me/dock", dockWrite);
      try {
        await rec.goto("load /feed (dock route)", "/feed", { settleMs: 5000 });
        const dock = page.getByTestId("dock-column");
        await rec.click("dock: Switch view", dock.locator('button[title="Switch view"]'));
        await rec.click("dock: pick Top Gainers", page.getByRole("menuitemradio", { name: /top gainers/i }));
        await page.getByTestId("dock-top-gainers").waitFor({ timeout: 15000 }).catch(() => {});
        const open = page.locator('[aria-label^="Open "][aria-label$="on its source DEX"]').first();
        await rec.act("dock: Open on source DEX", async () => {
          if (!(await open.count())) return { ok: false, outcome: "Top Gainers mounted but no rows (empty MarketToken table or fetch failed)" };
          const [popup] = await Promise.all([page.context().waitForEvent("page", { timeout: 8000 }).catch(() => null), open.click()]);
          // Read the URL immediately: DexScreener serves a Cloudflare challenge to headless browsers — never interact with it.
          const url = popup?.url() ?? "(no popup)";
          await popup?.close().catch(() => {});
          return { ok: /^https:\/\/dexscreener\.com\/[a-z0-9]+\/[a-z0-9]+/i.test(url), outcome: url.slice(0, 120) };
        });
      } finally {
        await page.unroute("**/api/me/dock", dockWrite).catch(() => {});
      }

      // CoinGecko attribution lives in the DEMO_MODE DexScreener table on /launchpad's DEX tab — not on /dex.
      await rec.goto("load /launchpad?tab=dex", "/launchpad?tab=dex", { settleMs: 6000 });
      await rec.act("CoinGecko attribution link", async () => {
        const a = page.getByTestId("dex-coingecko-attribution");
        const href = await a.locator("a").first().getAttribute("href").catch(() => null);
        return { ok: (await a.count()) > 0 && /coingecko\.com/.test(href ?? ""), outcome: href ?? "missing (no real row carries a 7d figure, or screener not rendered)" };
      }, { settleMs: 0 });

      // Solscan links must carry the cluster on a devnet build (beta is devnet).
      await rec.goto("load /launchpad?tab=multidex", "/launchpad?tab=multidex", { settleMs: 6000 });
      await rec.act("Solscan links carry ?cluster= on devnet", async () => {
        const hrefs: string[] = await page.$$eval('a[href*="solscan.io"]', (as) => [...new Set(as.map((x) => (x as HTMLAnchorElement).href))]);
        const bare = hrefs.filter((h) => !/[?&]cluster=/.test(h));
        return { ok: hrefs.length > 0 && bare.length === 0, outcome: hrefs.length ? `${bare.length}/${hrefs.length} without cluster; e.g. ${(bare[0] ?? hrefs[0]).slice(0, 110)}` : "no Solscan links rendered" };
      }, { settleMs: 0 });
    },
  },

  {
    id: "robinhood-token-page",
    title: "Robinhood token page — chart, holders, stats",
    file: "src/app/(app)/trade-view-v2/[mint]/page.tsx · api/launchpad/[mint]/chart · holders",
    async run({ page, rec, state }) {
      const mint = (state.rhMint ?? state.rhCreated) as string | undefined;
      if (!mint) {
        await rec.act("find Robinhood Sigma token", async () => ({ ok: false, outcome: "no Robinhood Sigma launch on this network (create-robinhood must succeed first)" }), { settleMs: 0 });
        return;
      }
      await rec.goto("load page", `/trade-view-v2/${mint}`, { settleMs: 6000 });
      const chart = await api(page, `/api/launchpad/${mint}/chart?range=1d&points=200`);
      await rec.act("chart data", async () => ({ ok: ((chart.body as any)?.points ?? []).length > 0, outcome: `HTTP ${chart.status} points=${((chart.body as any)?.points ?? []).length} ${(chart.body as any)?.unsupported ?? ""}` }), { settleMs: 0 });
      const h = await api(page, `/api/launchpad/${mint}/holders`);
      await rec.act("holders", async () => ({ ok: ((h.body as any)?.holders ?? []).length > 0, outcome: `HTTP ${h.status} holders=${((h.body as any)?.holders ?? []).length} ${(h.body as any)?.error ?? ""}` }), { settleMs: 0 });
      const t = await api(page, `/api/launchpad/${mint}/trades`);
      await rec.act("trades tape", async () => ({ ok: t.status === 200, outcome: `HTTP ${t.status} trades=${((t.body as any)?.trades ?? []).length}` }), { settleMs: 0 });
      await rec.act("stats card renders", async () => {
        const txt = await page.locator("main").innerText();
        return { ok: /market cap|liquidity|holders/i.test(txt), outcome: (txt.match(/market cap[^\n]*\n?[^\n]*/i)?.[0] ?? "no stats text").slice(0, 80) };
      }, { settleMs: 0 });
    },
  },

  {
    id: "fund-withdraw",
    title: "Fund and Withdraw modals",
    file: "src/components/wallet/FundWalletModal.tsx · src/components/wallet/WithdrawModal.tsx",
    async run({ page, rec }) {
      await rec.goto("load /settings", "/settings", { settleMs: 5000 });
      // FundWalletModal has no role=dialog (detect by heading, not modal delta).
      const fundHeading = page.getByRole("heading", { name: "Fund your Sigma Wallet" });
      const fundCard = page.locator("div.fixed.inset-0").filter({ has: fundHeading });
      await rec.act("Fund Wallet", async () => {
        await page.getByRole("button", { name: /fund wallet/i }).first().click();
        await fundHeading.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
        const vis = await fundHeading.isVisible().catch(() => false);
        return { ok: vis, outcome: vis ? "Fund modal open" : "Fund modal did not open" };
      });
      let hasAddress = false;
      await rec.act("fund modal shows a Solana address", async () => {
        if (await fundCard.getByText("Your Sigma Wallet is not ready yet").isVisible().catch(() => false))
          return { ok: false, outcome: "BLOCKED_BY_WALLET: modal says 'Your Sigma Wallet is not ready yet' (no address provisioned)" };
        const t = await fundCard.innerText().catch(() => "");
        const a = t.match(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/)?.[0];
        hasAddress = !!a;
        return { ok: !!a, outcome: a ? `address ${a.slice(0, 6)}… ${a === BOT_SOL ? "(matches Privy wallet)" : "(≠ bot's Privy wallet!)"}` : "no address in modal" };
      }, { settleMs: 0 });
      if (hasAddress) {
        const copy = fundCard.getByRole("button", { name: /copy/i });
        if (await copy.count()) await rec.click("Copy address", copy.first());
      }
      // Escape does NOT close FundWalletModal; its z-[300] overlay would swallow the next click.
      await rec.act("close Fund modal", async () => {
        await fundCard.getByRole("button", { name: "Close" }).click();
        await fundHeading.waitFor({ state: "hidden", timeout: 3000 });
      }, { settleMs: 300 });

      const walletBtn = page.getByRole("button", { name: "Wallet balance and holdings" });
      await rec.click("top bar wallet dropdown", walletBtn);
      await rec.act("Deposit tile (walletless must not be a dead click)", async () => {
        await page.getByRole("button", { name: /^deposit\b/i }).last().click();
        await page.waitForTimeout(1500);
        const opened = (await fundHeading.isVisible().catch(() => false)) || (await page.locator('[role="dialog"]:not([aria-label="Navigation"]):visible').count()) > 0;
        if (await fundHeading.isVisible().catch(() => false)) await fundCard.getByRole("button", { name: "Close" }).click().catch(() => {});
        return { ok: opened, outcome: opened ? "deposit surface opened" : "dead click: dropdown closed, nothing opened (SigmaTopBar.tsx:417 → fundWallet no-op without address)" };
      }, { settleMs: 300 });
      await rec.click("top bar wallet dropdown (again)", walletBtn);
      // Accessible name is "Withdraw Send to wallet" — ^withdraw$ never matches.
      await rec.click("Withdraw tile", page.getByRole("button", { name: /^withdraw\b/i }).last(), { expectModal: true });
      const dlg = page.getByRole("dialog", { name: "Withdraw" });
      if (!(await dlg.isVisible().catch(() => false))) return;
      const cta = dlg.getByRole("button", { name: /review withdrawal|wallet not connected|wallet signer not ready|waiting for live price|need funds/i });
      const ctaText = ((await cta.first().innerText().catch(() => "")) || "").trim();
      if (/wallet not connected|signer not ready/i.test(ctaText)) {
        await rec.act("withdraw CTA explains block", async () => ({
          ok: false,
          outcome: `BLOCKED_BY_WALLET: CTA disabled="${ctaText}" (disabled=${await cta.first().isDisabled()})`,
        }), { settleMs: 0 });
          await rec.act("close Withdraw", async () => { await dlg.getByRole("button", { name: "Close" }).click(); }, { settleMs: 300 });
        return;
      }
      await rec.act("USDC tab (disabled with a reason when no USDC)", async () => {
        const b = dlg.getByRole("button", { name: /^usdc$/i });
        if (!(await b.count())) return { ok: false, outcome: "USDC tab not rendered (dialog not on form step)" };
        if (await b.isDisabled()) {
          const why = await b.getAttribute("title");
          return { ok: !!why, outcome: `disabled, title="${why ?? ""}"` };
        }
        await b.click({ timeout: 5000 });
        return "selected";
      });
      await rec.click("token SOL", dlg.getByRole("button", { name: /^sol$/i }));
      await rec.act("fill recipient + 0.01", async () => {
        await dlg.locator('input[placeholder="Solana address"]').fill(TREASURY_SOL);
        await dlg.locator('input[placeholder="0.00"]').fill("0.01");
      });
      await rec.click("Review withdrawal", dlg.getByRole("button", { name: /review withdrawal/i }));
      await rec.act("Confirm withdrawal → sign on devnet", async () => {
        const b = dlg.getByRole("button", { name: /confirm withdrawal/i });
        if (!(await b.count()) || (await b.isDisabled())) return { ok: false, outcome: `confirm unavailable — ${await visibleErrors(page) || (await dlg.innerText()).slice(-160)}` };
        const t0 = Math.floor(Date.now() / 1000);
        await b.click();
        const p = await approvePrivy(page);
        const { watched: got, sigs } = await botSpendSince(t0, 40000, TREASURY_SOL);
        // The amount field is in USD ("$ 0.00"): $0.01 must arrive as 0.01 / SOL-USD.
        const usd = Number((await api(page, "/api/oracle/sol-usd")).body?.usd ?? 0);
        const want = usd ? 0.01 / usd : 0;
        const mismatch = got > 0 && want && Math.abs(got - want) > want * 0.02 ? `displayed $0.01 (= ${want.toFixed(6)} SOL at $${usd}), recipient received ${got.toFixed(6)} SOL` : undefined;
        return { ok: got > 0 && !mismatch, outcome: `privy=${p ?? "no prompt"} recipient +${got.toFixed(6)} SOL in tx ${sigs.join(",") || "none"} ${await visibleErrors(page)}`, mismatch };
      }, { settleMs: 1000 });
    },
  },

  {
    id: "trending-board",
    title: "Trending board",
    file: "src/components/terminal/TrendingCueRail.tsx · src/app/(app)/dex/DexPageLayout.tsx",
    async run({ page, rec }) {
      const b = await api(page, "/api/terminal/board?tab=trending");
      await rec.act("GET /api/terminal/board?tab=trending", async () => ({ ok: b.status === 200, outcome: `HTTP ${b.status} rows=${JSON.stringify(b.body)?.match(/"mint"/g)?.length ?? 0}` }), { settleMs: 0 });
      await rec.goto("load /launchpad?tab=trending", "/launchpad?tab=trending", { settleMs: 5000 });
      await rec.goto("load /dex", "/dex", { settleMs: 4000 });
      for (const tab of ["Top MC", "Trending", "Movers", "New listings", "Favorites"]) {
        await rec.click(`/dex tab ${tab}`, page.getByRole("button", { name: tab, exact: true }).or(page.getByRole("tab", { name: tab, exact: true })));
      }
      await rec.act("search tokens", async () => { await page.getByLabel("Search tokens").fill("sol"); await page.waitForTimeout(1500); return `rows=${await page.getByTestId("dex-row-chain").count()}`; });
      await rec.act("rows render (not loading/failed)", async () => {
        const failed = await page.getByTestId("dex-rows-failed").count();
        const loading = await page.getByTestId("dex-rows-loading").count();
        return { ok: !failed && !loading, outcome: `failed=${failed} loading=${loading}` };
      }, { settleMs: 0 });
    },
  },

  {
    id: "collection-offers",
    title: "Collection offers",
    file: "src/app/preview/CollectionPreviewClient.tsx (CollectionBody / OffersTab / CollectionOfferSheet) · src/app/api/marketplace/collections/[key]/offers/route.ts",
    async run({ page, rec }) {
      // The list rows carry `slug` (and `id`); there is no `key` field.
      const r = await api(page, "/api/marketplace/collections");
      const first = (r.body as any)?.collections?.[0];
      const slug: string | undefined = first?.slug;
      await rec.act("GET /api/marketplace/collections", async () => ({
        ok: r.status === 200 && !!slug,
        outcome: `HTTP ${r.status} n=${(r.body as any)?.collections?.length ?? 0} first slug=${slug}`,
      }), { settleMs: 0 });
      const key = slug ?? "sigma-mint-path-test";
      await rec.goto("load collection page", `/diamonds/collection/${encodeURIComponent(key)}`, { settleMs: 5000 });

      // data-testid="offers-tab" is the PANEL; the tab itself is a role=tab button.
      await rec.click("Offers tab", page.getByRole("tab", { name: "Offers", exact: true }), { expectRequest: /\/offers/ });
      const panel = page.getByTestId("offers-tab");
      await rec.act("offers panel rendered", async () => {
        await panel.first().waitFor({ state: "visible", timeout: 15000 });
        return { ok: true, outcome: "offers-tab panel visible" };
      }, { settleMs: 1500 });

      // Two visible "Make collection offer" buttons exist (sweep bar + panel); scope to the panel.
      await rec.click("Make collection offer", panel.getByRole("button", { name: /^make collection offer$/i }), { settleMs: 1500 });
      const sheet = page.getByTestId("collection-offer-sheet");
      await rec.act("offer sheet open", async () => ({ ok: await sheet.isVisible().catch(() => false), outcome: "collection-offer-sheet" }), { settleMs: 0 });
      await rec.act("price $1, qty +1/-1", async () => {
        await sheet.getByLabel("Offer per item in USD").fill("1");
        await sheet.getByRole("button", { name: "One more" }).click();
        await sheet.getByRole("button", { name: "One fewer" }).click();
      });
      // Footer is "Review · $1.00" first; "Sign offer" only exists after Review.
      await rec.click("Review offer", sheet.getByRole("button", { name: /^review/i }), { settleMs: 500 });
      // NOTE: this POST writes only to the route's process-memory book (no DB, no chain).
      await rec.click("Sign offer", sheet.getByRole("button", { name: /^sign offer$/i }), { expectRequest: /\/collections\/[^/]+\/offers$/ });
      await rec.act("offer placed confirmation", async () => {
        const placed = await sheet.getByText("Offer placed").isVisible().catch(() => false);
        const note = await sheet.getByRole("status").innerText().catch(() => "");
        return { ok: placed, outcome: placed ? "Offer placed" : `not placed: ${note}` };
      }, { settleMs: 0 });

      await rec.act("offer listed after reload (persistence)", async () => {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForTimeout(4000);
        // Payload is { offers: { book, traitOffers, totals, mine, source, gaps } }. Sample several
        // instances: the book is a per-serverless-instance Map (src/lib/marketplace/offers.ts:132).
        const seen: string[] = [];
        let hits = 0;
        for (let i = 0; i < 5; i++) {
          const o = await api(page, `/api/marketplace/collections/${encodeURIComponent(key)}/offers`);
          const off = (o.body as any)?.offers;
          const mine = off?.mine?.length ?? 0;
          if (mine > 0) hits++;
          seen.push(`${o.status}:mine=${mine}:src=${off?.source}`);
        }
        return {
          ok: hits === 5,
          outcome: `${hits}/5 reads saw my offer [${seen.join(", ")}] — no Offer model; book is per-instance process memory (GAP_OFFERS)`,
          ...(hits < 5 ? { mismatch: "offer not durable across serverless instances (not_built: no Offer table)" } : {}),
        };
      }, { settleMs: 0 });
    },
  },

  {
    id: "route-sweep",
    title: "Every main route loads; every safe control clicked",
    file: "src/app/(app)/**/page.tsx",
    async run({ rec, state }) {
      const routes = ["/feed", "/dex", "/launchpad", "/diamonds", "/portfolio", "/settings", "/settings/wallet", "/leaderboard", "/prediction-markets", "/communities", "/streams", "/bag-work", "/orgs", "/notifications", "/messages", "/referrals", "/search", "/clips", "/create"];
      if (state.solMint) routes.push(`/trade-view-v2/${state.solMint}`);
      routes.push("/collections/sigma-mint-path-test", "/diamonds/collection/sigma-mint-path-test");
      for (const r of routes) await crawl(rec, r, { max: 25 });
      await crawl(rec, "/dex", { scope: TOP_BAR, max: 20 });
    },
  },
];
