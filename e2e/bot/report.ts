// Builds out/REPORT.md from out/results.jsonl + the triage table below.
//   npx tsx bot/report.ts
// Every failing step of the LAST pass must match a triage rule; anything that
// doesn't is listed under "Untriaged" so it can't be silently dropped.
import { readFileSync, writeFileSync } from "fs";
import type { StepResult, Severity } from "./recorder.ts";
import { TRIAGE } from "./triage.ts";
import { SURFACES } from "./surfaces.ts";

const OUT = process.env.OUT_DIR ?? new URL("../out/", import.meta.url).pathname;
const TRIAGE_JSON = new URL("../out/triage/triage.json", import.meta.url).pathname;
const MODE = (() => { try { return JSON.parse(readFileSync(`${OUT}/mode.json`, "utf8")); } catch { return { shim: false }; } })();
const rows: StepResult[] = readFileSync(`${OUT}/results.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const lastPass = Math.max(...rows.map((r) => r.pass));
const passes = [...new Set(rows.map((r) => r.pass))].filter((p) => p > 0).sort();
// Latest result per (surface, step) across ALL passes: a step a later pass
// skipped (e.g. a one-time create) keeps its last real outcome instead of
// silently turning the surface green.
const latest = new Map<string, StepResult>();
for (const r of rows) if (r.pass > 0) latest.set(`${r.surface}\u0000${r.step}`, r);
const last = [...latest.values()];

const fails = last.filter((r) => !r.ok);
const order: Severity[] = ["blocker", "high", "medium", "low", "info"];
type T = { r: StepResult; sev: Severity; fix: string; id: string; seen: number };
const triaged: T[] = [];
const untriaged: StepResult[] = [];
for (const r of fails) {
  const key = `${r.surface} › ${r.step} — ${r.outcome}`;
  const rule = TRIAGE.find((t) => t.match.test(key));
  const seen = rows.filter((x) => x.surface === r.surface && x.step === r.step && !x.ok).length;
  if (rule) triaged.push({ r, sev: rule.severity, fix: rule.fix, id: rule.id, seen });
  else untriaged.push(r);
}
triaged.sort((a, b) => order.indexOf(a.sev) - order.indexOf(b.sev));

// Console errors / 4xx on otherwise-passing steps.
const noisy = new Map<string, number>();
for (const r of last) for (const b of r.badResponses) noisy.set(`${b.status} ${b.method} ${b.path.split("?")[0]}${b.body ? " " + b.body.slice(0, 70) : ""}`, (noisy.get(`${b.status} ${b.method} ${b.path.split("?")[0]}${b.body ? " " + b.body.slice(0, 70) : ""}`) ?? 0) + 1);
const cons = new Map<string, number>();
for (const r of last) for (const c of [...r.consoleErrors, ...r.pageErrors]) cons.set(c.slice(0, 160), (cons.get(c.slice(0, 160)) ?? 0) + 1);
const dead = last.filter((r) => r.ok && /no visible effect/.test(r.outcome) && !r.uiChanged && r.requests.length === 0 && r.modalDelta === 0);

const surfaceRows = SURFACES.map((s) => {
  const mine = last.filter((r) => r.surface === s.id);
  const bad = mine.filter((r) => !r.ok);
  return `| ${s.id} | ${s.title} | ${mine.length} | ${bad.length ? `✗ ${bad.length}` : mine.length ? "✓ green" : "— not run"} |`;
});

let verified = "";
try {
  const t = JSON.parse(readFileSync(TRIAGE_JSON, "utf8")) as any[];
  const keep = t.flatMap((r) => r.appBugs.map((b: any) => ({ ...b, area: r.area }))).filter((b: any) => b.votes?.some((v: any) => !v.refuted));
  const refuted = t.flatMap((r) => r.appBugs).filter((b: any) => b.votes?.length && b.votes.every((v: any) => v.refuted));
  verified = `## Code-level findings (each survived 2 independent refutation attempts)\n\n| sev | finding | file | fix |\n|---|---|---|---|\n` +
    keep.map((b: any) => { const sev = b.votes.filter((v: any) => !v.refuted).map((v: any) => v.correctedSeverity || b.severity)[0]; return `| **${sev}** | ${b.title.replace(/\|/g, "/")} | \`${b.file}:${b.line ?? ""}\` | ${b.fix.replace(/\|/g, "/").slice(0, 300)} |`; }).join("\n") +
    `\n\nRefuted and dropped: ${refuted.map((b: any) => b.title).join("; ") || "none"}\n`;
} catch {}

const md = `# Sigma beta — E2E bot report (${MODE.shim ? "with the walletList one-line fix shimmed client-side" : "as shipped"})

Target: https://sigma-beta-sigmasocial.vercel.app (build \`${process.env.BUILD ?? "?"}\`)
Passes run: ${passes.join(", ")} (last ${lastPass}) · distinct steps (latest result each): ${last.length} · failing: ${fails.length} (${triaged.length} triaged, ${untriaged.length} untriaged)
Raw: \`e2e/out/results.jsonl\` · screenshots: \`e2e/out/shots/\`

## Surface map (last pass)

| surface | what | steps | result |
|---|---|---|---|
${surfaceRows.join("\n")}

## Failures — severity and one-line fix

| sev | surface › step | route | file | what happened | fix | seen | shot |
|---|---|---|---|---|---|---|---|
${triaged.map(({ r, sev, fix, seen }) => `| **${sev}** | ${r.surface} › ${r.step} | \`${r.route}\` | ${r.file.split(" · ")[0]} | ${r.outcome.replace(/\|/g, "/").slice(0, 220)}${r.mismatch ? ` — MISMATCH: ${r.mismatch}` : ""} | ${fix} | ${seen}× | ${r.screenshot ? `[png](${r.screenshot})` : ""} |`).join("\n")}

${verified}
${untriaged.length ? `## Untriaged (new this pass)\n\n${untriaged.map((r) => `- ${r.surface} › ${r.step} — \`${r.route}\` — ${r.outcome} ${r.screenshot ?? ""}`).join("\n")}\n` : ""}
## Failing responses seen (last pass)

${[...noisy].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `- ${n}× ${k}`).join("\n") || "none"}

## Console / page errors (last pass)

${[...cons].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `- ${n}× ${k}`).join("\n") || "none"}

## Controls with no visible effect (dead-button candidates)

${dead.map((r) => `- \`${r.route}\` ${r.step}`).slice(0, 60).join("\n") || "none"}
`;
writeFileSync(`${OUT}/REPORT.md`, md);
console.log(`REPORT.md: ${fails.length} failing (${untriaged.length} untriaged)`);
for (const u of untriaged) console.log(`UNTRIAGED ${u.surface} › ${u.step} — ${u.outcome}`);
