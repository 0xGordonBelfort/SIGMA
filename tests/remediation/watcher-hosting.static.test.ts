// Watcher hosting (C2): what the files under deploy/intent-watcher/ have to
// keep true. Static and offline: source and config files are read, nothing is
// built, started or connected.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import * as ts from "typescript";

const DIR = "deploy/intent-watcher";
const read = (p: string) => readFileSync(p, "utf8");
/** A config file's lines that are not blank and not comments. */
const live = (p: string) =>
  read(p)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));

const WATCHERS = [
  { unit: "intent-watcher.service", env: ".env.example", script: "scripts/intent-watcher.ts" },
  { unit: "deposit-watcher.service", env: "deposit-watcher.env.example", script: "scripts/usdc-deposit-watcher.ts" },
] as const;

/* ───────────── the run-time import graph of a tsx entry point ───────────── */

const TS_FILE = /\.(ts|tsx|mts|cts)$/;
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", ".json", "/index.ts", "/index.tsx", "/index.js"];

const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

/** A file before a folder of the same name, as the compiler resolves it. */
function resolveLocal(base: string): string | null {
  for (const ext of EXTENSIONS) if (isFile(base + ext)) return base + ext;
  return null;
}

type Graph = { files: Map<string, string>; packages: Set<string> };

/**
 * Every repository file `entry` loads when tsx runs it, with the JavaScript
 * each one becomes, and the packages they import. Each file is transpiled the
 * way tsx does it (one file at a time, comments dropped), so an import that
 * only carries types is gone before the imports are read.
 */
function runtimeGraph(entry: string): Graph {
  const files = new Map<string, string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    const source = read(file);
    const js = TS_FILE.test(file)
      ? ts.transpileModule(source, {
          fileName: file,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.Preserve,
            isolatedModules: true,
            removeComments: true,
          },
        }).outputText
      : source;
    files.set(file, js);
    if (file.endsWith(".json")) return;
    for (const { fileName: spec } of ts.preProcessFile(js, true, true).importedFiles) {
      const local = spec.startsWith(".")
        ? join(dirname(file), spec)
        : spec.startsWith("@/")
          ? join("src", spec.slice(2))
          : null;
      if (local === null) {
        packages.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
        continue;
      }
      const resolved = resolveLocal(local);
      assert.ok(resolved, `${file} imports "${spec}", which does not resolve to a file`);
      visit(resolved);
    }
  };
  visit(entry);
  return { files, packages };
}

/** The env names a graph reads, and where an env read has no literal name. */
function envReads(graph: Graph): { names: Set<string>; unnamed: string[] } {
  const names = new Set<string>();
  const unnamed: string[] = [];
  for (const [file, js] of graph.files) {
    for (const m of js.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) names.add(m[1]);
    for (const m of js.matchAll(/process\.env\[\s*["']([^"']+)["']\s*\]/g)) names.add(m[1]);
    // The watchers read their tuning knobs through small helpers:
    //   intFromEnv("INTENT_POLL_MS", 8_000)
    for (const m of js.matchAll(/\b[A-Za-z]*FromEnv\(\s*["']([^"']+)["']/g)) names.add(m[1]);
    if (/process\.env\[\s*(?!["'])/.test(js) || /=\s*process\.env\s*[;,)\n]/.test(js)) unnamed.push(file);
  }
  // The database client reads its URL from the name the schema gives it.
  if (graph.packages.has("@prisma/client")) {
    const url = read("prisma/schema.prisma").match(/^\s*url\s*=\s*env\("([^"]+)"\)/m);
    assert.ok(url, "prisma/schema.prisma names the datasource url through env()");
    names.add(url[1]);
  }
  return { names, unnamed };
}

/** A unit file as { section: { key: value } }. */
function unitSections(path: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let section = "";
  for (const line of live(path)) {
    const head = line.match(/^\[(.+)\]$/);
    if (head) {
      section = head[1];
      out[section] = out[section] ?? {};
      continue;
    }
    const eq = line.indexOf("=");
    assert.ok(eq > 0 && section, `${path}: unexpected line "${line}"`);
    out[section][line.slice(0, eq)] = line.slice(eq + 1);
  }
  return out;
}

/* ─────────────────────────────── the checks ─────────────────────────────── */

test("C2: intent watcher has a cloud host config", () => {
  assert.ok(existsSync(`${DIR}/Dockerfile`));
  assert.match(read(`${DIR}/Dockerfile`), /intent-watcher\.ts/);
});

test("C2: the image installs the runner it starts and never fetches one", () => {
  const lines = live(`${DIR}/Dockerfile`);
  const all = lines.join("\n");
  // tsx is a devDependency: an install that leaves dev dependencies out has no
  // runner, and `npx` would download one instead of failing.
  assert.match(all, /npm ci\b[^\n]*--include=dev/, "dev dependencies are installed on purpose");
  assert.doesNotMatch(all, /\bnpx\b/, "nothing in the image goes through npx");
  assert.match(all, /node_modules\/\.bin\/prisma generate/, "the client is generated by the lockfile's CLI");
  const cmd = lines.filter((l) => l.startsWith("CMD "));
  assert.equal(cmd.length, 1);
  assert.match(cmd[0], /node_modules\/\.bin\/tsx", "scripts\/intent-watcher\.ts"\]$/);
  const pkg = JSON.parse(read("package.json"));
  for (const name of ["tsx", "prisma", "@prisma/client"]) {
    assert.ok(pkg.dependencies?.[name] ?? pkg.devDependencies?.[name], `package.json declares ${name}`);
  }
});

test("C2: the image copies everything the watchers load, and the build context leaves secrets out", () => {
  const copied = live(`${DIR}/Dockerfile`)
    .filter((l) => l.startsWith("COPY "))
    .flatMap((l) => l.split(/\s+/).slice(1, -1));
  for (const need of ["package.json", "package-lock.json", "tsconfig.json", "prisma", "src", "scripts"]) {
    assert.ok(copied.includes(need), `the Dockerfile copies ${need}`);
  }
  const pkg = JSON.parse(read("package.json"));
  const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  const folders = copied.filter((c) => !c.includes("."));
  for (const { script } of WATCHERS) {
    const graph = runtimeGraph(script);
    for (const file of graph.files.keys()) {
      assert.ok(
        folders.some((f) => file.startsWith(`${f}/`)),
        `${script} loads ${file}, which the image does not copy`
      );
    }
    for (const name of graph.packages) {
      if (name.startsWith("node:")) continue;
      // server-only throws when it is imported outside a React server build.
      assert.notEqual(name, "server-only", `${script} must stay runnable as a plain Node script`);
      assert.ok(declared.has(name), `${script} imports ${name}, which package.json does not declare`);
    }
  }
  // The ignore file is an allow-list: one entry per COPY source, and no env
  // file from an allowed folder.
  const ignore = live(`${DIR}/Dockerfile.dockerignore`);
  assert.equal(ignore[0], "*");
  for (const source of copied) assert.ok(ignore.includes(`!${source}`), `the ignore file lets ${source} back in`);
  for (const rule of ["**/.env", "**/.env.*"]) assert.ok(ignore.includes(rule), `the ignore file has ${rule}`);
  // Build output and installed packages stay out too. A program's target/
  // sits under src/ in a working checkout, and "!src" alone lets it in.
  for (const rule of ["**/target", "**/node_modules"]) assert.ok(ignore.includes(rule), `the ignore file has ${rule}`);
  // Every other rule leaves something out again, at any depth: the last
  // matching rule wins, so they come after the allow-list. None of them may
  // drop a file a watcher loads.
  const allowed = ignore.filter((rule) => rule.startsWith("!"));
  const leftOut = ignore.slice(1 + allowed.length);
  assert.deepEqual(ignore.slice(1, 1 + allowed.length), allowed, "the allow-list comes first");
  const anySegment = leftOut.map((rule) => {
    assert.match(rule, /^\*\*\/[^/]+$/, `${rule}: an exclusion is "**/" and one file or folder name`);
    const name = rule.slice(3).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*");
    return { rule, name: new RegExp(`^${name}$`) };
  });
  for (const { script } of WATCHERS) {
    for (const file of runtimeGraph(script).files.keys()) {
      for (const { rule, name } of anySegment) {
        assert.ok(!file.split("/").some((part) => name.test(part)), `${script} loads ${file}, which ${rule} leaves out of the image`);
      }
    }
  }
});

for (const { unit, script } of WATCHERS) {
  test(`C2: ${unit} restarts always and starts the lockfile's runner`, () => {
    const s = unitSections(`${DIR}/${unit}`);
    assert.ok(existsSync(script));
    // Losing the lease election is exit 0: only "always" retries it.
    assert.equal(s.Service.Restart, "always");
    assert.equal(s.Unit.StartLimitIntervalSec, "0");
    assert.equal(s.Service.StartLimitIntervalSec, undefined, "a [Unit] setting");
    assert.equal(s.Service.ExecStart, `${s.Service.WorkingDirectory}/node_modules/.bin/tsx ${script}`);
    // Secrets live outside the checkout.
    assert.match(s.Service.EnvironmentFile, /^\//);
    assert.ok(!s.Service.EnvironmentFile.startsWith(`${s.Service.WorkingDirectory}/`));
  });
}

test("C2: fly.toml restarts always and starts the lockfile's runner", () => {
  const all = live(`${DIR}/fly.toml`).join("\n");
  assert.match(all, /^\[\[restart\]\]\n\s*policy = "always"$/m);
  assert.match(all, /^\s*watcher = "\/app\/node_modules\/\.bin\/tsx scripts\/intent-watcher\.ts"$/m);
  assert.doesNotMatch(all, /\bnpx\b/);
});

for (const { env, script } of WATCHERS) {
  test(`C2: ${env} lists exactly the env names ${script} reads`, () => {
    const { names, unnamed } = envReads(runtimeGraph(script));
    // An env read with no literal name can only be one of the entry script's
    // own helpers, whose callers are matched by name above.
    assert.deepEqual(unnamed, [script], "an env read without a literal name appeared; list what it reads");
    const listed = new Set<string>();
    for (const line of read(`${DIR}/${env}`).split("\n")) {
      const m = line.match(/^(# )?([A-Z][A-Z0-9_]*)=(.*)$/);
      if (!m) continue;
      listed.add(m[2]);
      // Unset and empty are different things to the readers: an optional name
      // is commented out, never left as "NAME=".
      assert.notEqual(m[3].trim(), "", `${env}: ${m[2]} has no placeholder value`);
    }
    assert.deepEqual(
      [...listed].sort(),
      [...names].sort(),
      `${DIR}/${env} must list exactly the names ${script} and its imports read. A hosted watcher gets no ` +
        `other configuration, so a name that is added here also has to reach the host's env file.`
    );
  });
}

/* ─────────────────────── the runbook (README.md) ─────────────────────── */

/** One section of the README, from its heading to the next heading. */
function readmeSection(heading: string): string {
  const text = read(`${DIR}/README.md`);
  const at = text.indexOf(`\n${heading}\n`);
  assert.ok(at >= 0, `README.md has the section "${heading}"`);
  const rest = text.slice(at + heading.length + 2);
  const next = rest.search(/^#{2,3} /m);
  return next < 0 ? rest : rest.slice(0, next);
}

/** The command lines of a section's bash blocks, in the order they are given. */
const commands = (section: string) =>
  [...section.matchAll(/```bash\n([\s\S]*?)```/g)]
    .flatMap((block) => block[1].split("\n"))
    .map((line) => line.trim())
    .filter((line) => line !== "");

test("C2: the update steps stop both watchers before the install and start them after it", () => {
  const steps = commands(readmeSection("### Updating"));
  const at = (step: RegExp) => steps.findIndex((line) => step.test(line));
  const stop = at(/^systemctl stop\b/);
  const pull = at(/\bgit pull\b/);
  const install = at(/\bnpm ci\b/);
  const start = at(/^systemctl start\b/);
  assert.ok(
    stop >= 0 && pull > stop && install > pull && start > install,
    `the order is stop, pull, install, start; found: ${steps.join(" | ")}`
  );
  for (const { unit } of WATCHERS) {
    const name = `sigma-${unit.replace(/\.service$/, "")}`;
    assert.ok(steps[stop].includes(name), `${name} is stopped before the install`);
    assert.ok(steps[start].includes(name), `${name} is started after it`);
  }
  // `npm ci` removes node_modules before it installs: nothing may start or
  // restart a watcher on that tree.
  assert.ok(
    !steps.some((line) => /\bsystemctl (restart|reload|try-restart)\b/.test(line)),
    "the update steps restart nothing"
  );
});

test("C2: the install steps name the host architecture they are written for", () => {
  const install = readmeSection("### 1. Install");
  assert.match(install, /\bx86-64\b/, "the steps say which architecture they assume");
  // Two lockfile packages have no ready-made binary for ARM64 Linux, so there
  // `npm ci` compiles them and needs a toolchain first.
  assert.match(
    install,
    /ARM64[\s\S]*apt-get install -y build-essential python3[\s\S]*```bash/,
    "and what an ARM64 host needs, ahead of the commands"
  );
});

test("C2: the cutover checks the host's clock before the hosted watchers start", () => {
  // The lease is a time in the database that each host compares with its own
  // clock, and the cutover runs two hosts side by side.
  const cutover = readmeSection("### 4. Cut over, in this order");
  const steps = commands(cutover);
  const clock = steps.findIndex((line) => /^timedatectl\b/.test(line));
  const enable = steps.findIndex((line) => /^systemctl enable --now\b/.test(line));
  assert.ok(clock >= 0 && enable > clock, `timedatectl comes before systemctl enable --now; found: ${steps.join(" | ")}`);
  assert.match(cutover, /System clock synchronized: yes/, "and the README says which line to look for");
});
