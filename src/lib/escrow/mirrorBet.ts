// Client-side helper: record an already-landed on-chain place_bet in
// the DB ledger via POST /api/predictions/escrow/bets.
//
// CRITICAL CONTEXT: by the time this runs, the wallet-signed on-chain
// leg has ALREADY executed — real funds moved. So this helper must
// never let a mirror failure pass silently (the ledger, volume and
// activity would silently diverge from real money), and the error it
// throws must be unmistakable that the BET ITSELF SUCCEEDED, so a user
// reading it in the bet sheet doesn't re-submit and double-spend.
//
// Transient (network / 5xx) failures are retried with a short backoff.
// Deterministic 4xx rejections (e.g. POSITION_ALREADY_MIRRORED while
// the betPda unique-drop migration is still pending) are not retried —
// the answer won't change.

const MIRROR_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_200;

export interface MirrorBetPayload {
  escrowAddress: string;
  side: "YES" | "NO";
  stakeRaw: string;
  signature: string;
  userWallet: string | null;
}

export async function mirrorEscrowBet(
  payload: MirrorBetPayload
): Promise<void> {
  let lastDetail = "network error";
  for (let attempt = 0; attempt < MIRROR_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
    }
    try {
      const res = await fetch("/api/predictions/escrow/bets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      lastDetail = body?.error ?? `HTTP ${res.status}`;
      // 4xx = the server made a deterministic decision; retrying the
      // identical request can't change it.
      if (res.status < 500) break;
    } catch {
      lastDetail = "network error";
    }
  }
  throw new Error(
    `Your bet WAS placed on-chain (funds moved), but recording it in ` +
      `Sigma failed (${lastDetail}). Do NOT place it again — your ` +
      `position is safe on-chain and payouts settle from the chain.`
  );
}

/**
 * Best-effort mirror POST for the NON-bet escrow legs: create, resolve, claim.
 *
 * Same retry rule as `mirrorEscrowBet` (transient network / 5xx only; a 4xx is
 * a deterministic answer), but it NEVER throws. That difference is deliberate:
 * by the time these run the on-chain leg has settled, and the callers render a
 * success state off it — a thrown error would tell the user their PAID create
 * or their completed claim failed, which is false and invites a duplicate.
 * All three routes are idempotent (the markets route dedupes on
 * escrowAddress; resolve/claim re-derive everything from chain), so a row that
 * fails here can be repaired by replaying the identical POST.
 *
 * Returns true if the mirror landed.
 */
export async function postEscrowMirror(
  path: string,
  payload: unknown
): Promise<boolean> {
  let lastDetail = "network error";
  for (let attempt = 0; attempt < MIRROR_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
    }
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) return true;
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      lastDetail = body?.error ?? `HTTP ${res.status}`;
      if (res.status < 500) break;
    } catch {
      lastDetail = "network error";
    }
  }
  console.error(
    `[escrow-mirror] ${path} failed AFTER the on-chain leg landed ` +
      `(${lastDetail}). The chain is the source of truth; re-POST the same ` +
      `body to repair the DB row.`
  );
  return false;
}
