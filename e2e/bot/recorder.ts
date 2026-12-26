// Per-action recorder. Every interaction the bot performs goes through
// `Recorder.act`, which captures, for the window of that one action:
//   - whether a dialog/modal opened or closed (role=dialog / aria-modal count delta)
//   - every request fired (method, path, status), and any 4xx/5xx among them
//   - whether the UI changed (hash of the visible main text before/after)
//   - console errors and uncaught page errors
//   - a screenshot when the action failed or produced an error
// It never throws: a failure is recorded and the run continues.
import type { Page, Locator } from "playwright";
import { appendFileSync, mkdirSync } from "fs";
import { createHash } from "crypto";

export type Severity = "blocker" | "high" | "medium" | "low" | "info";

export type StepResult = {
  pass: number;
  surface: string;
  step: string;
  route: string;
  file: string;
  ok: boolean;
  outcome: string;
  modalDelta: number;
  uiChanged: boolean;
  requests: { method: string; path: string; status: number | null }[];
  badResponses: { method: string; path: string; status: number; body?: string }[];
  consoleErrors: string[];
  pageErrors: string[];
  mismatch?: string;
  screenshot?: string;
  ms: number;
  at: string;
};

// Console noise that is not the app's fault (third-party beacons, devtools hints).
const NOISE = [
  /Download the React DevTools/i,
  /walletconnect|web3modal|reown/i,
  /vercel-insights|_vercel\/insights|speed-insights/i,
  /Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/i,
  /privy.*analytics/i,
];

export class Recorder {
  results: StepResult[] = [];
  private consoleBuf: string[] = [];
  private pageErrBuf: string[] = [];
  private reqBuf: { method: string; path: string; status: number | null; url: string; body?: string }[] = [];
  pass = 0;
  surface = "";
  file = "";

  constructor(private page: Page, private outDir: string, private origin: string) {
    mkdirSync(`${outDir}/shots`, { recursive: true });
    this.attach(page);
  }

  attach(page: Page) {
    this.page = page;
    page.on("console", (m) => {
      const isSigmaWarn = m.type() === "warning" && /^\[sigma/.test(m.text());
      if (m.type() !== "error" && !isSigmaWarn) return;
      const t = (isSigmaWarn ? "warn: " : "") + m.text().slice(0, 400);
      if (NOISE.some((r) => r.test(t))) return;
      this.consoleBuf.push(t);
    });
    page.on("pageerror", (e) => this.pageErrBuf.push(String(e).slice(0, 400)));
    page.on("requestfinished", async (req) => {
      const u = req.url();
      if (!u.startsWith(this.origin) || u.includes("/_next/")) return;
      const res = await req.response().catch(() => null);
      const status = res?.status() ?? null;
      let body: string | undefined;
      if (status !== null && status >= 400) body = (await res!.text().catch(() => "")).slice(0, 200);
      this.reqBuf.push({ method: req.method(), path: new URL(u).pathname + new URL(u).search.slice(0, 80), status, url: u, body });
    });
    page.on("requestfailed", (req) => {
      const u = req.url();
      if (!u.startsWith(this.origin) || u.includes("/_next/")) return;
      // Aborted RSC prefetches / navigations are the router cancelling, not a failure.
      if (/ERR_ABORTED|NS_BINDING_ABORTED/.test(req.failure()?.errorText ?? "")) return;
      this.reqBuf.push({ method: req.method(), path: new URL(u).pathname, status: null, url: u });
    });
  }

  get currentPage() {
    return this.page;
  }

  begin(surface: string, file: string) {
    this.surface = surface;
    this.file = file;
  }

  private async snapshot() {
    const p = this.page;
    const [modals, text] = await Promise.all([
      p.locator('[role="dialog"]:visible, [aria-modal="true"]:visible').count().catch(() => 0),
      p.evaluate(() => (document.querySelector("main") ?? document.body)?.innerText?.slice(0, 20000) ?? "").catch(() => ""),
    ]);
    return { modals, hash: createHash("sha1").update(text + p.url()).digest("hex") };
  }

  /**
   * Run one action and record it.
   * `fn` performs the action; it may return a string outcome or a
   * `{ ok:false, outcome }` to flag a logical failure (expected thing missing).
   */
  async act(
    step: string,
    fn: () => Promise<void | string | { ok: boolean; outcome: string; mismatch?: string }>,
    opts: { settleMs?: number; expectRequest?: RegExp; expectModal?: boolean; allowStatus?: number[] } = {}
  ): Promise<StepResult> {
    const t0 = Date.now();
    this.consoleBuf = [];
    this.pageErrBuf = [];
    this.reqBuf = [];
    const before = await this.snapshot();
    let ok = true;
    let outcome = "done";
    let mismatch: string | undefined;
    try {
      const r = await fn();
      if (typeof r === "string") outcome = r;
      else if (r && typeof r === "object") {
        ok = r.ok;
        outcome = r.outcome;
        mismatch = r.mismatch;
      }
    } catch (e) {
      ok = false;
      outcome = `threw: ${String((e as Error).message ?? e).split("\n")[0].slice(0, 300)}`;
    }
    await this.page.waitForTimeout(opts.settleMs ?? 1200).catch(() => {});
    const after = await this.snapshot();
    const reqs = this.reqBuf.map(({ method, path, status }) => ({ method, path, status }));
    const allow = new Set(opts.allowStatus ?? []);
    const bad = this.reqBuf
      .filter((r) => r.status === null || (r.status >= 400 && !allow.has(r.status)))
      .map(({ method, path, status, body }) => ({ method, path, status: status ?? 0, body })) as StepResult["badResponses"];
    if (opts.expectRequest && !reqs.some((r) => opts.expectRequest!.test(r.path))) {
      ok = false;
      outcome += ` | expected request ${opts.expectRequest} did not fire`;
    }
    if (opts.expectModal && after.modals <= before.modals) {
      ok = false;
      outcome += " | expected a modal to open";
    }
    // 5xx and uncaught page errors are failures even if the step "worked".
    if (bad.some((b) => b.status === 0 || b.status >= 500) || this.pageErrBuf.length) ok = false;
    if (mismatch) ok = false;
    const res: StepResult = {
      pass: this.pass,
      surface: this.surface,
      step,
      route: new URL(this.page.url()).pathname,
      file: this.file,
      ok,
      outcome,
      modalDelta: after.modals - before.modals,
      uiChanged: after.hash !== before.hash,
      requests: reqs.slice(0, 40),
      badResponses: bad,
      consoleErrors: [...new Set(this.consoleBuf)].slice(0, 10),
      pageErrors: [...new Set(this.pageErrBuf)].slice(0, 5),
      mismatch,
      ms: Date.now() - t0,
      at: new Date().toISOString(),
    };
    if (!ok || res.consoleErrors.length) {
      const name = `${this.pass}-${this.surface}-${step}`.replace(/[^a-z0-9-]+/gi, "_").slice(0, 120) + ".png";
      await this.page.screenshot({ path: `${this.outDir}/shots/${name}` }).catch(() => {});
      res.screenshot = `shots/${name}`;
    }
    this.results.push(res);
    appendFileSync(`${this.outDir}/results.jsonl`, JSON.stringify(res) + "\n");
    const mark = ok ? (res.consoleErrors.length ? "~" : "✓") : "✗";
    console.log(`${mark} [p${this.pass}] ${this.surface} › ${step} — ${outcome}${bad.length ? ` (bad: ${bad.map((b) => `${b.status} ${b.path}${b.body ? " " + b.body.slice(0, 80) : ""}`).join(", ")})` : ""}`);
    return res;
  }

  /** Click helper: records modal/request/UI deltas for a single click. */
  click(step: string, loc: Locator, opts: Parameters<Recorder["act"]>[2] = {}) {
    return this.act(step, async () => {
      await loc.first().scrollIntoViewIfNeeded({ timeout: 8000 });
      await loc.first().click({ timeout: 8000 });
    }, opts);
  }

  /** Navigate and record load status. */
  goto(step: string, path: string, opts: Parameters<Recorder["act"]>[2] = {}) {
    return this.act(step, async () => {
      const r = await this.page.goto(this.origin + path, { waitUntil: "domcontentloaded", timeout: 45000 });
      await this.page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      const st = r?.status() ?? 0;
      if (st >= 400) return { ok: false, outcome: `HTTP ${st}` };
      const notFound = await this.page.getByText(/this page could not be found|page not found/i).first().isVisible().catch(() => false);
      const crashed = await this.page.getByText(/application error|something went wrong/i).first().isVisible().catch(() => false);
      if (crashed) return { ok: false, outcome: "error boundary rendered" };
      if (notFound) return { ok: false, outcome: "404 page rendered" };
      return `HTTP ${st}`;
    }, { settleMs: 1500, ...opts });
  }
}
