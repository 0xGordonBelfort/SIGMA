import { IS_MAINNET, SOLANA_NETWORK } from "@/lib/solanaConfig";

// Program ids, resolved PER NETWORK.
//
// ══════════════════════════════════════════════════════════════════════════
//  A PROGRAM ID IS ONLY MEANINGFUL ON THE CLUSTER IT WAS DEPLOYED TO.
// ══════════════════════════════════════════════════════════════════════════
// solanaConfig made the RPC, the network and the USDC mint network-aware, and
// its header explains why: a single missing env var used to route reads at the
// wrong cluster silently. Program ids were left out of that fix. They are
// single-valued env vars read directly by six modules, so flipping
// NEXT_PUBLIC_SOLANA_NETWORK to mainnet-beta keeps every devnet program id
// exactly as it was.
//
// Verified against both clusters on 2026-08-22 — all four Sigma programs are
// DEPLOYED on devnet and ABSENT on mainnet:
//
//   SIGMA (launchpad)  3oh7iNomCCoD…   devnet=DEPLOYED  mainnet=ABSENT
//   DEX                yF5dQ4Jh6zYZ…   devnet=DEPLOYED  mainnet=ABSENT
//   BAGWORK escrow     Darz1Gtwmhvi…   devnet=DEPLOYED  mainnet=ABSENT
//   PREDICTION escrow  HFdqwhtv6f4w…   devnet=DEPLOYED  mainnet=ABSENT
//
// So the migration everyone wants — point the app at mainnet — would today
// leave the app addressing accounts that do not exist. The failures would be
// obscure (an RPC "account not found" from deep inside an instruction builder,
// or worse, a collision with an unrelated account that DOES exist at that
// address on mainnet) and they would arrive while real money is on the table.
//
// ── THE RULE ──
// On mainnet a program is configured ONLY by its explicit _MAINNET variable.
// There is deliberately NO fallback to the devnet id: every consumer already
// has an "unconfigured" state it handles safely (isDexConfigured, sentinel
// pubkeys, disabled UI), and being visibly switched off is strictly better than
// being pointed at the wrong chain. Refusing to guess is the whole point.

const warned = new Set<string>();

/**
 * The program id for the CURRENT network, or null when it is not configured.
 *
 * @param envBase e.g. "NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID". On mainnet the value
 *                is read from `${envBase}_MAINNET` and nowhere else.
 *
 * NOTE: Next.js inlines `process.env.NEXT_PUBLIC_*` at build time only for
 * STATIC member expressions, so callers must pass the literal values rather
 * than have this function index process.env by a computed name.
 */
export function pickProgramId(
  envBase: string,
  devnetValue: string | undefined,
  mainnetValue: string | undefined
): string | null {
  const raw = (IS_MAINNET ? mainnetValue : devnetValue)?.trim();
  if (raw) return raw;

  if (IS_MAINNET && devnetValue?.trim() && !warned.has(envBase)) {
    warned.add(envBase);
    // eslint-disable-next-line no-console
    console.warn(
      `[solana] ${envBase} is set, but the network is ${SOLANA_NETWORK} and ` +
        `${envBase}_MAINNET is not. That id was deployed to devnet and does not ` +
        `exist here, so this program is treated as UNCONFIGURED rather than ` +
        `addressed on the wrong cluster.`
    );
  }
  return null;
}
