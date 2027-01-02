// Generic "press every safe control" crawler for one route.
//
// Enumerates visible, hit-testable buttons / tabs / menu triggers inside
// `scope` (default <main>), clicks each once, records what happened (modal,
// request, UI change, console errors), then restores the page. Controls whose
// label matches DANGER are never clicked here: anything that signs, spends,
// posts, deletes, follows or otherwise writes is driven deliberately by the
// per-surface flows.
//
// Targeting: every click re-resolves the control in the live DOM by its
// normalised label, picks the first *visible, not aria-hidden, unobstructed*
// match (after scrolling it to the viewport centre), stamps a one-shot
// `data-e2e-target` token on THAT element and clicks the token. No text
// filters, no `.first()` over hidden duplicates.
//
// Fallbacks are recorded in the outcome: a real click is tried first; if the
// element is covered by something else the click is dispatched in JS
// ("js-click, covered by …"); if it merely failed actionability, a forced
// pointer click is tried ("force-click").
//
// Restore: Escape, then if a dialog / full-viewport overlay that was not there
// at load is still present (several app modals ignore Escape, and dropdowns
// leave a `fixed inset-0` click-catcher behind), or the URL moved, the route
// is reloaded so the next control starts from a clean page.
//
// NB: browser-side code is passed as strings so tsx/esbuild's `__name`
// helper (keepNames) never leaks into page.evaluate.
import type { Page } from "playwright";
import type { Recorder } from "./recorder.ts";

export const DANGER =
  /sign ?out|log ?out|delete|remove|block|report|\bend\b|publish|\bpost\b|send|confirm|\bbuy\b|\bsell\b|swap|withdraw|\bbid\b|place bid|mint|launch|deploy|cancel|settle|refund|unwind|claim|follow|subscribe|\blike\b|repost|go live|join|leave|approve|\bban\b|kick|warn|\btip\b|transfer|pay|checkout|accept|reject|list for sale|make offer|stake|unstake|burn|roll|scan|upgrade|delete account|deactivate|switch account|use a different account|disconnect|unlink|export|reveal|copy private|\bheart\b|unheart|to watchlist|from watchlist|bookmark|\bvote\b|\bpin\b|unpin|\bmute\b|\breact\b|\bsave\b|purchase/i;

const CONTROL_SEL = 'button, [role="tab"], [role="button"], [aria-haspopup]';

// Shared in-page helpers (string so it is not transpiled).
const HELPERS = `
  const SEL = ${JSON.stringify(CONTROL_SEL)};
  const labelOf = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").trim().replace(/\\s+/g, " ").slice(0, 60);
  // Live prices / counts change between enumeration and click: match on the
  // label with every number collapsed and trend arrows dropped.
  const keyOf = (label) => label.toLowerCase().replace(/[▲▼↑↓]/g, "").replace(/\\d[\\d.,:]*/g, "#").replace(/\\s+/g, " ").trim();
  const usable = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none" || st.opacity === "0" || st.pointerEvents === "none") return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    if (el.closest('[aria-hidden="true"], [inert]')) return false;
    return true;
  };
  const desc = (e) => {
    if (!e) return "nothing";
    const t = (e.getAttribute("aria-label") || e.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 30);
    const c = (e.getAttribute("class") || "").split(/\\s+/).slice(0, 4).join(".");
    return e.tagName.toLowerCase() + (c ? "." + c : "") + (t ? ' "' + t + '"' : "");
  };
`;

const LIST = (scope: string) => `(() => { ${HELPERS}
  const root = document.querySelector(${JSON.stringify(scope)}) || document.body;
  const seen = new Set(); const out = [];
  for (const el of root.querySelectorAll(SEL)) {
    if (!usable(el)) continue;
    const label = labelOf(el); if (!label) continue;
    const key = keyOf(label); if (seen.has(key)) continue;
    seen.add(key); out.push({ key, label });
  }
  return out;
})()`;

const STAMP = (scope: string, key: string, token: string) => `(() => { ${HELPERS}
  document.querySelectorAll("[data-e2e-target]").forEach((e) => e.removeAttribute("data-e2e-target"));
  const root = document.querySelector(${JSON.stringify(scope)}) || document.body;
  const want = ${JSON.stringify(key)};
  const cands = Array.from(root.querySelectorAll(SEL)).filter((el) => usable(el) && keyOf(labelOf(el)) === want);
  if (!cands.length) return { n: 0, hit: false, cover: "" };
  let pick = null, cover = "";
  for (const el of cands) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (top && (top === el || el.contains(top))) { pick = el; cover = ""; break; }
    if (!pick) { pick = el; cover = desc(top); }
  }
  pick.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  pick.setAttribute("data-e2e-target", ${JSON.stringify(token)});
  return { n: cands.length, hit: !cover, cover };
})()`;

// Dialogs + fixed elements covering >=80% of the viewport (modal shells,
// dropdown click-catchers). Compared against the count at load.
const OVERLAYS = `(() => {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter((e) => e.getBoundingClientRect().width > 0).length;
  let fixed = 0;
  for (const e of document.body.querySelectorAll("*")) {
    const st = getComputedStyle(e);
    if (st.position !== "fixed" || st.display === "none" || st.visibility === "hidden" || st.pointerEvents === "none") continue;
    const r = e.getBoundingClientRect();
    if (r.width >= innerWidth * 0.8 && r.height >= innerHeight * 0.8) fixed++;
  }
  return { dialogs, fixed };
})()`;

type Control = { key: string; label: string };

async function listControls(page: Page, scope: string): Promise<Control[]> {
  return page.evaluate(LIST(scope));
}

// UI-preference keys (selected tab, view mode, filters) persist in
// localStorage, so a reload alone does not undo a tab click. Snapshot at load
// and roll back only non-auth keys (Privy rotates its refresh token; never
// restore anything auth-shaped).
const AUTH_KEY = /privy|token|auth|session|wallet|jwt|refresh|csrf/i;
const SNAP = `JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])))`;
const RESTORE = (snap: string) => `(() => {
  const snap = JSON.parse(${JSON.stringify(snap)}); const auth = ${AUTH_KEY.toString()};
  for (const k of Object.keys(localStorage)) if (!auth.test(k) && !(k in snap)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(snap)) if (!auth.test(k) && localStorage.getItem(k) !== v) localStorage.setItem(k, v);
})()`;

let seq = 0;

async function reload(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
}

/** Desktop top bar (it is not a <header>, and on most routes not inside <main>). */
export const TOP_BAR = '[data-testid="shell-top-bar"]';

export async function crawl(rec: Recorder, path: string, opts: { scope?: string; max?: number; extraDanger?: RegExp } = {}) {
  const page = rec.currentPage;
  const scope = opts.scope ?? "main";
  await rec.goto(`load ${path}`, path);
  const startUrl = page.url();
  const storage = (await page.evaluate(SNAP).catch(() => "{}")) as string;
  const baseline = (await page.evaluate(OVERLAYS).catch(() => ({ dialogs: 0, fixed: 0 }))) as { dialogs: number; fixed: number };
  const controls = (await listControls(page, scope)).filter((c) => !DANGER.test(c.label) && !opts.extraDanger?.test(c.label));
  const max = opts.max ?? 40;
  let n = 0;
  for (const c of controls) {
    if (n++ >= max) break;
    const token = `t${++seq}`;
    await rec.act(`click "${c.label}"`, async () => {
      let pick = (await page.evaluate(STAMP(scope, c.key, token))) as { n: number; hit: boolean; cover: string };
      if (!pick.n) {
        // A previous click (tab / filter switch) re-rendered the page without
        // moving the URL: roll back UI prefs, reload the route, look again.
        await page.evaluate(RESTORE(storage)).catch(() => {});
        await reload(page, startUrl);
        // Data-driven rows render after their fetch: poll briefly.
        for (let i = 0; i < 6; i++) {
          pick = (await page.evaluate(STAMP(scope, c.key, token))) as { n: number; hit: boolean; cover: string };
          if (pick.n) break;
          await page.waitForTimeout(800);
        }
      }
      const target = page.locator(`[data-e2e-target="${token}"]`);
      if (!pick.n || !(await target.count())) return { ok: true, outcome: "control gone after re-render (skipped)" };
      let how = "";
      try {
        await target.click({ timeout: 2500 });
      } catch (e) {
        const covered = !pick.hit || /intercepts pointer events/.test(String((e as Error).message));
        if (covered) {
          await target.evaluate((el) => (el as HTMLElement).click());
          how = `js-click, covered by ${pick.cover || "another element"}`;
        } else {
          try {
            await target.click({ force: true, timeout: 2000 });
            how = "force-click";
          } catch {
            await target.evaluate((el) => (el as HTMLElement).click());
            how = "js-click";
          }
        }
      }
      await page.waitForTimeout(700);
      const modal = await page.locator('[role="dialog"]:visible, [aria-modal="true"]:visible').count();
      const moved = page.url() !== startUrl;
      const eff = `${modal ? "modal open" : ""}${moved ? ` navigated → ${new URL(page.url()).pathname}` : ""}`.trim() || "no visible effect";
      return how ? `${eff} [${how}]` : eff;
    }, { settleMs: 600 });
    // Restore a clean page for the next control.
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(250);
    const now = (await page.evaluate(OVERLAYS).catch(() => baseline)) as { dialogs: number; fixed: number };
    if (page.url() !== startUrl || now.dialogs > baseline.dialogs || now.fixed > baseline.fixed) await reload(page, startUrl);
  }
}

