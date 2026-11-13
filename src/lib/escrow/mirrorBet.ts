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
// Transient (network / 5xx) failures are retried with a short backoff, and
// so are the "not visible on chain yet" 4xx answers (NOT_YET_VISIBLE) — the
// server may read through a lagging RPC. Deterministic 4xx rejections (e.g.
// POSITION_ALREADY_MIRRORED while the betPda unique-drop migration is still
// pending) are not retried — the answer won't change.

const MIRROR_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_200;

/** "The chain hasn't shown me that yet" answers. These are 4xx on the wire
 *  but NOT deterministic: the wallet confirmed on its RPC, the server reads
 *  through its own (possibly a different, lagging node), and the identical
 *  request succeeds a few seconds later. Treating them as final stranded a
 *  paid create_market or place_bet with no DB row and nothing to re-mirror
 *  it. They get a longer, patient retry window instead. */
const NOT_YET_VISIBLE = new Set([
  "TX_NOT_FOUND", // verifyTx: getParsedTransaction returned null
  "MARKET_NOT_ONCHAIN", // escrow/markets: the Market PDA isn't readable yet
  "POSITION_NOT_FOUND", // escrow/bets: the Position PDA isn't readable yet
  "NOT_CLAIMED_ONCHAIN", // escrow/claim: the position isn't marked claimed yet
  "NOT_RESOLVED_ONCHAIN", // escrow/resolve: the market still reads OPEN
]);
/** Attempts for a not-yet-visible answer: 0 + 1.2 + 2.4 + … ≈ 18 s in all,
 *  enough for a lagging node to catch up to "confirmed". */
const LAG_ATTEMPTS = 6;

/** Retry this response? 5xx / 429 always; a not-yet-visible 4xx while the
 *  lag budget lasts; any other 4xx is the server's final answer. */
function retryable(status: number, error: string | undefined, attempt: number): boolean {
  if (status >= 500 || status === 429) return attempt + 1 < LAG_ATTEMPTS;
  if (error && NOT_YET_VISIBLE.has(error)) return attempt + 1 < LAG_ATTEMPTS;
  return false;
}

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
  for (let attempt = 0; attempt < LAG_ATTEMPTS; attempt++) {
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
      // A deterministic 4xx is final; a not-yet-visible one is chain lag.
      if (!retryable(res.status, body?.error, attempt)) break;
    } catch {
      lastDetail = "network error";
      if (attempt + 1 >= MIRROR_ATTEMPTS) break;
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
 * Same retry rule as `mirrorEscrowBet` (transient network / 5xx and the
 * not-yet-visible 4xx answers; any other 4xx is a deterministic answer), but
 * it NEVER throws. That difference is deliberate:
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
  for (let attempt = 0; attempt < LAG_ATTEMPTS; attempt++) {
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
      if (!retryable(res.status, body?.error, attempt)) break;
    } catch {
      lastDetail = "network error";
      if (attempt + 1 >= MIRROR_ATTEMPTS) break;
    }
  }
  console.error(
    `[escrow-mirror] ${path} failed AFTER the on-chain leg landed ` +
      `(${lastDetail}). The chain is the source of truth; re-POST the same ` +
      `body to repair the DB row.`
  );
  return false;
}
