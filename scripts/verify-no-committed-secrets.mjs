#!/usr/bin/env node
// No tracked file may carry a live credential literal.
//
// ── THE LEAK THIS EXISTS FOR ──────────────────────────────────────────────────
// DEVNET_BETA_SOP.md:48 carried a real Helius API key in plaintext, inside a
// copy-pasteable "revive the indexer" command, from 8aeb6226 (2026-09-12) until
// 2026-09-29. Seventeen days, in a file whose whole purpose is to be read by
// someone new. Nothing caught it: it is a markdown table cell, so no linter, no
// type-checker and no test could see it, and `verify:all` had no notion of
// secrets at all.
//
// Worse, OPS.md asserted the opposite in prose — "Secrets never live in git:
// committed files use __PLACEHOLDER__ tokens or source the untracked .env at
// runtime" — which is exactly the kind of claim that stops anyone from looking.
// That sentence is now corrected to say what is true and to point here.
//
// ── WHAT IT MEASURES, AND WHY `git ls-files` ─────────────────────────────────
// The claim is about what is COMMITTED, so the enumeration is the tracked set,
// not a directory walk. An untracked .env holding the real value is the intended
// design and must not be flagged; a tracked file holding it is the defect.
//
// ── IT PRINTS REDACTED, ALWAYS ───────────────────────────────────────────────
// A secret scanner that echoes the secret into CI output has moved the leak
// rather than found it. Findings show the parameter, the file, the line and a
// fingerprint (first 4 chars + length) — never the value.
//
// ⚠️ SCRUBBING FORWARD IS NOT UNLEAKING. This gate can only keep a credential
// out of FUTURE commits. Anything it ever flagged must be rotated at the
// provider, because git history and every existing clone still hold it.
//
// Usage: node scripts/verify-no-committed-secrets.mjs

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
let failures = 0;
const check = (ok, msg, detail) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    if (detail) console.log(`        ${detail}`);
    failures += 1;
  }
};

/** Files that legitimately contain a credential-SHAPED string, by name and with
 *  a reason. Held to a "must still match" rule below, so an exemption that stops
 *  applying FAILS rather than rotting into a silent blanket. */
const EXEMPT = {
  "scripts/verify-no-committed-secrets.mjs":
    "this gate's own detector patterns and its known-bad fixtures",
};

/** Parameter names whose value is a credential when it is not a placeholder. */
const KEYISH =
  /(api[-_]?key|apikey|access[-_]?token|auth[-_]?token|bearer|secret[-_]?key|client[-_]?secret|private[-_]?key)\s*[=:]\s*["']?([^\s"'`&<>,)]{0,200})/gi;

/** A URL whose query carries a long hex or UUID blob — catches the parameter
 *  names nobody thought to enumerate. */
const URL_BLOB =
  /https?:\/\/[^\s"'`]*\?[^\s"'`]*?([0-9a-f]{32,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

/** Placeholder and elision shapes. A value matching ANY of these is not a leak. */
const PLACEHOLDER = [
  /^__[A-Z0-9_]+__$/,               // the repo's own convention
  /^\.{3,}$|^…+$/,                  // ... or …
  /^<[^>]*>$/,                      // <your-key>
  /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/, // $VAR / ${VAR}
  /^\{\{.*\}\}$/,                   // {{VAR}}
  /^(YOUR|MY|SOME|TEST|FAKE|DUMMY|EXAMPLE)[-_A-Z0-9]*$/i,
  /^(redacted|placeholder|sensitive|changeme|xxx+|none|null|undefined|empty)$/i,
  /^process\.env\./,
  /^$/,
];
const isPlaceholder = (v) => PLACEHOLDER.some((re) => re.test(v));

/** Credential-shaped: long enough and dense enough to be a real key. */
const looksLikeSecret = (v) =>
  (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) ||
  (v.length >= 16 && /^[A-Za-z0-9_\-.]+$/.test(v) && /[0-9]/.test(v) && /[a-z]/i.test(v));

const fingerprint = (v) => `${v.slice(0, 4)}…(${v.length} chars)`;

/** Scan one file's text. Pure, so §SELF-TEST can drive it with fixtures. */
export function scanText(rel, text) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const m of line.matchAll(KEYISH)) {
      const [, param, value] = m;
      if (isPlaceholder(value) || !looksLikeSecret(value)) continue;
      hits.push({ rel, line: i + 1, what: param.toLowerCase(), fp: fingerprint(value) });
    }
    for (const m of line.matchAll(URL_BLOB)) {
      const value = m[1];
      if (hits.some((h) => h.line === i + 1)) continue; // already reported on this line
      hits.push({ rel, line: i + 1, what: "url query blob", fp: fingerprint(value) });
    }
  });
  return hits;
}

console.log("\n── §1 · no tracked file carries a credential literal ──");
const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, maxBuffer: 1 << 28 })
  .toString()
  .split("\0")
  .filter(Boolean);

const BINARY = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2",
  ".ttf", ".otf", ".pdf", ".mp4", ".webm", ".wasm", ".so", ".zip", ".keystore"]);

let scanned = 0;
const findings = [];
for (const rel of tracked) {
  if (BINARY.has(path.extname(rel).toLowerCase())) continue;
  const abs = path.join(ROOT, rel);
  let text;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > 4 << 20) continue; // a 4MB+ text file is not a secrets risk
    text = fs.readFileSync(abs, "utf8");
  } catch {
    continue;
  }
  scanned += 1;
  if (rel in EXEMPT) continue;
  findings.push(...scanText(rel, text));
}

check(
  findings.length === 0,
  `swept ${scanned} tracked text file(s)`,
  findings.length === 0
    ? undefined
    : findings.map((f) => `${f.rel}:${f.line}  ${f.what} = ${f.fp}`).join("\n        ") +
      `\n\n        Values are REDACTED on purpose — a scanner that echoes the secret has moved the
        leak, not found it. Replace each with a __PLACEHOLDER__ and source the real value from
        the untracked .env. And ROTATE IT AT THE PROVIDER: scrubbing the working tree does not
        remove it from git history or from any clone that already exists.`
);

// An exemption that no longer applies is a permanent hole waiting for a literal
// to drift under it.
const deadExempt = Object.keys(EXEMPT).filter((f) => !tracked.includes(f));
check(deadExempt.length === 0, `  └ all ${Object.keys(EXEMPT).length} exemption(s) name a tracked file`,
  deadExempt.join(", "));
check(scanned > 500, `  └ the sweep is not vacuous (${scanned} files)`,
  "far fewer tracked text files than this repo has — is git ls-files being read correctly?");

console.log("\n── §2 · the detector still fires on known-bad input ──");
// A gate only ever run against a clean tree is indistinguishable from one whose
// pattern matches nothing. These run every time.
// ⚠️ SYNTHETIC, AND THAT IS LOAD-BEARING. The first draft of this fixture used
// the ACTUAL leaked Helius key for realism — which would have re-committed the
// very value this gate exists to keep out, inside the gate itself, and made
// the file need an exemption from its own detector for a real credential.
// A synthetic UUID proves the detector fires just as well.
const BAD_UUID = 'SOLANA_RPC_URL="https://devnet.helius-rpc.com/?api-key=deadbeef-0000-4000-8000-feedfacecafe"';
const BAD_HEX = 'export TOKEN=access_token=a1b2c3d4e5f60718293a4b5c6d7e8f90';
const BAD_QUERY = 'https://example.com/rpc?session=0123456789abcdef0123456789abcdef';
const OK_PLACE = 'SOLANA_RPC_URL="https://devnet.helius-rpc.com/?api-key=__HELIUS_API_KEY__"';
const OK_ELIDE = '`https://devnet.helius-rpc.com/?api-key=…`';
const OK_ENV = 'const k = process.env.HELIUS_API_KEY;';
// ⚠️ NOT A LAUNCHPAD ID, AND THAT IS DELIBERATE. This fixture only needs "a
// base58 pubkey is not a credential"; using the launchpad's own id made this
// file trip verify-launchpad-id-parity §D the moment that id was superseded and
// added to PRIOR_LAUNCHPAD_IDS. Two gates, one literal, and the coupling was
// invisible until the switch. The platform treasury is id-stable and is the same
// pubkey the parity gate uses for its own negative fixture.
const OK_PUBKEY = 'const TREASURY = new PublicKey("3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa");';
check(scanText("f", BAD_UUID).length === 1, "a UUID api-key in an RPC URL is caught");
check(scanText("f", BAD_HEX).length === 1, "a 32-hex access_token is caught");
check(scanText("f", BAD_QUERY).length === 1, "a long hex blob in ANY url query is caught");
check(scanText("f", OK_PLACE).length === 0, "and a __PLACEHOLDER__ is not a false positive");
check(scanText("f", OK_ELIDE).length === 0, "nor an elided `…` value");
check(scanText("f", OK_ENV).length === 0, "nor a process.env read");
check(scanText("f", OK_PUBKEY).length === 0, "nor a base58 program id, which is public by nature");

console.log(
  failures === 0
    ? "\nNo tracked file carries a credential literal.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
