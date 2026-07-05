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
