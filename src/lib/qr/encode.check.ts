// Self-check for the QR codes (encode.ts).
// Run:
//   npx tsx src/lib/qr/encode.check.ts
// Pure: fetches nothing, stores nothing.
//
// The known answers are the `qrcode` library's (1.5), at level M and mask 3, one
// "1" or "0" a module: a code that is one module off is a code that may not scan,
// or scans as somebody else's address.
import { createHash } from "node:crypto";
import { encodeQr, qrPath } from "./encode";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: unknown) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${JSON.stringify(got)}`);
}

const digest = (text: string) => createHash("sha256").update(encodeQr(text, 3).map((row) => row.map((dark) => (dark ? "1" : "0")).join("")).join("")).digest("hex").slice(0, 16);
const KNOWN: readonly [name: string, text: string, size: number, digest: string][] = [
  ["a Solana address", "47qrS2LT6Xf5EhXxxCTphJzudjp3fYzMkCAut4UApump", 33, "c42d88ad21e4c1d0"],
  ["a 0x address", "0x39dBED3a2bd333467115dE45665cC57F813C4571", 29, "208a3c52a87e929b"],
  ["a profile's link", "https://sigmadex.io/profile/max", 29, "c9c35113e727ed6e"],
  ["the longest one it takes", "z".repeat(213), 57, "480f528e9a9a429a"],
];
for (const [name, text, size, known] of KNOWN) check(`${name} is the other encoder's, module for module`, encodeQr(text, 3).length === size && digest(text) === known, [encodeQr(text, 3).length, digest(text)]);

const throws = (text: string) => {
  try {
    encodeQr(text);
    return false;
  } catch {
    return true;
  }
};
check("one character more is refused, never cut short", throws("z".repeat(214)), "214 characters");

// ── The path it is drawn as ─────────────────────────────────────────────────
const code = encodeQr(KNOWN[0][1]);
const drawn = Array.from({ length: code.length }, () => new Array<boolean>(code.length).fill(false));
for (const [, x, y, w] of qrPath(code).matchAll(/M(\d+)[ ,](\d+)h(\d+)/g)) for (let i = 0; i < Number(w); i++) drawn[Number(y)][Number(x) + i] = true;
check("the path draws every dark module and no light one", JSON.stringify(drawn) === JSON.stringify(code), qrPath(code).slice(0, 48));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
