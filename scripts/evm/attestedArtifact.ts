/**
 * Load a compiled EVM artifact, ATTESTED — the deploy scripts' door to the same
 * root the harnesses use.
 *
 * ⚠️ WHY THIS EXISTS. The three deploy scripts read build/evm/*.json with a bare
 * `existsSync` + `JSON.parse` and never touched scripts/evm/attest.mjs. So the
 * ONE path that puts bytecode on a chain permanently had the WEAKEST guarantee
 * in the repo: a harness refuses a stale, swapped or source-drifted artifact,
 * and the deploy — which cannot be undone — accepted any file that happened to
 * be on disk.
 *
 * attest.mjs compiles from source, verifies every source hash against the
 * manifest, and refuses an artifact whose runtime OR creation bytecode is not
 * this run's. Importing it here means a deploy gets all of that, and the
 * refusal is `process.exit(1)` before a transaction is built.
 *
 * A `.ts` wrapper rather than importing attest.mjs at each call site, because
 * these scripts run under tsx and the root is an .mjs ESM module: one seam,
 * typed, instead of three.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function attestedArtifact(name: string): Promise<any> {
  const mod = await import("./attest.mjs");
  return (mod as { artifact: (n: string) => unknown }).artifact(name);
}
