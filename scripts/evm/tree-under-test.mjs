// Is scripts/evm/verify-attestation.mjs running right now?
//
// That gate breaks contracts/evm ON PURPOSE and puts them back, so anything
// compiled during its window is compiled against a tree that is invalid by
// design for a few seconds. Every entry point that compiles must defer, or it
// reports the gate's deliberate breakage as a finding about the contracts.
//
// ⚠️ THIS LIVED INSIDE attest.mjs AND NOWHERE ELSE. compile.mjs — which is a
// documented command (`npm run compile:evm`) anyone can run — had no deferral
// at all. Running it while the gate held the lock hit section 5's planted
// duplicate-name shadow contract and printed
//
//   ✗ COMPILE REFUSED — two contracts are both named "SigmaPool"
//
// which is the most alarming message the toolchain can produce and was entirely
// false: nothing was wrong with the repo. One module, imported by both, so a
// third entry point cannot be added without one.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Exits 2 with an explanation when the attestation gate owns the tree. */
export function refuseIfTreeIsUnderTest() {
  // ⚠️ A CLEARED DESCENDANT MUST NOT DEFER AGAINST ITS OWN ANCESTOR.
  // The exemption below is `pid === process.pid || pid === process.ppid` — it
  // reaches a child, not a grandchild. Under the gate the chain is
  //   verify-attestation (holds the lock) -> harness -> attest.mjs -> compile.mjs
  // so compile.mjs's PARENT is the harness and the lock owner is two levels up.
  // Adding the check to compile.mjs without this made every harness the gate
  // runs defer instead of compiling: 17 checks failed on a correct tree. The
  // caller that already cleared the tree says so explicitly rather than the
  // callee guessing at ancestry, which is not portable anyway.
  if (process.env.SIGMA_ATTESTATION_CLEARED === "1") return;
  // The gate's OWN probe channel. verify-attestation §6 must prove that a
  // harness and compile.mjs defer while a live, foreign process owns the lock,
  // and it used to do that by overwriting its OWN real lock with a child's pid —
  // which handed the tree to nobody for a whole harness run. Pointing the probe
  // at a temp lock keeps the real lock owned throughout. Setting this anywhere
  // else points that one process's deferral at a different file, which is the
  // same power SIGMA_ATTESTATION_CLEARED above already grants, and says so.
  // The right-hand path must be the LOCK verify-attestation.mjs holds. Its §6
  // runs a harness and compile.mjs with no override, as grandchildren that gate
  // is a live foreign owner to, and requires both to defer naming its pid — so
  // a wrong or missing path here, or a moved LOCK there, fails that gate.
  const lock =
    process.env.SIGMA_ATTESTATION_LOCK_PROBE ?? path.join(ROOT, "build/evm/.attestation.lock");
  if (!fs.existsSync(lock)) return;
  const pid = Number(fs.readFileSync(lock, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0) return;
  // Our own gate's children must run — that is the whole point of the gate.
  if (pid === process.pid || pid === process.ppid) return;
  try {
    process.kill(pid, 0);
  } catch {
    return; // owner is gone; the tree is nobody's
  }
  console.error(
    "\n✗ ATTESTATION DEFERRED — scripts/evm/verify-attestation.mjs is running\n" +
      `   (pid ${pid}). It breaks contracts/evm on purpose and puts them back, so\n` +
      "   anything compiled right now would be attested against a tree that is\n" +
      "   invalid BY DESIGN for a few seconds. This is NOT a finding about the\n" +
      "   contracts. Wait for that run to finish, then re-run.\n"
  );
  process.exit(2);
}
