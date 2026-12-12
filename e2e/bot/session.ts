// Login + first-run onboarding for the bot account, through the real UI.
import type { Browser, BrowserContext, Page } from "playwright";
import { existsSync, writeFileSync } from "fs";
import type { BotAccount } from "./account.ts";
import type { Recorder } from "./recorder.ts";

const STORAGE = `${process.env.HOME}/.sigma-keys/e2e/bot-storage.json`;

/** 1×1-ish solid PNGs for avatar/banner uploads, rendered by the browser itself. */
async function makePng(browser: Browser, path: string, w: number, h: number, color: string) {
  if (existsSync(path)) return;
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<body style="margin:0;background:${color}"><div style="font:bold 48px sans-serif;color:#fff;padding:20px">E2E BOT</div></body>`);
  writeFileSync(path, await p.screenshot());
  await p.close();
}

export async function newContext(browser: Browser, fresh = false): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: !fresh && existsSync(STORAGE) ? STORAGE : undefined,
  });
}

export async function login(rec: Recorder, acct: BotAccount, outDir: string, browser: Browser) {
  const page = rec.currentPage;
  rec.begin("auth", "src/app/(auth)/login/page.tsx");
  await rec.goto("open /login", "/login");
  if (!page.url().includes("/login")) {
    await rec.act("already signed in", async () => `at ${new URL(page.url()).pathname}`);
  } else {
    await rec.act("fill credentials + submit", async () => {
      await page.fill("#login-email", acct.email);
      await page.fill("#login-password", acct.password);
      await page.click('button[type="submit"]');
      await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
      return `landed ${new URL(page.url()).pathname}`;
    }, { settleMs: 3000 });
  }
  if (new URL(page.url()).pathname.startsWith("/onboarding")) await onboard(rec, page, acct, outDir, browser);
  await page.context().storageState({ path: STORAGE });
}

async function onboard(rec: Recorder, page: Page, acct: BotAccount, outDir: string, browser: Browser) {
  rec.begin("onboarding", "src/components/onboarding/ProfileSetupForm.tsx");
  const avatar = `${outDir}/avatar.png`;
  const banner = `${outDir}/banner.png`;
  await makePng(browser, avatar, 400, 400, "#1f7a3a");
  await makePng(browser, banner, 1500, 500, "#10301c");
  const handle = ("e2ebot_" + acct.email.split("-")[2].split("@")[0]).slice(0, 20);
  await rec.act("type handle", async () => {
    await page.fill('input[placeholder="handle"]', handle);
    await page.waitForTimeout(1500);
  }, { expectRequest: /check-handle/ });
  const files = page.locator('input[type="file"]');
  await rec.act("upload banner", async () => { await files.nth(0).setInputFiles(banner); await page.waitForTimeout(2500); });
  await rec.act("upload avatar", async () => { await files.nth(1).setInputFiles(avatar); await page.waitForTimeout(2500); });
  // A crop dialog may open after a file pick; confirm it if so.
  for (const label of [/^apply$/i, /^save$/i, /^done$/i, /^use photo$/i, /^crop$/i]) {
    const b = page.getByRole("button", { name: label });
    if (await b.first().isVisible().catch(() => false)) await rec.click(`confirm crop (${label})`, b);
  }
  await rec.act("fill display name + bio", async () => {
    await page.fill('input[placeholder="Display name (optional)"]', "E2E Bot");
    await page.locator("textarea").first().fill("Automated end-to-end test account. Ignore me.");
  });
  await rec.act("Enter Sigma", async () => {
    await page.getByRole("button", { name: /enter sigma/i }).click({ timeout: 10000 });
    await page.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 30000 });
    return `landed ${new URL(page.url()).pathname}`;
  }, { settleMs: 3000 });
}
