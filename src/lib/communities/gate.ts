import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/solana";

export interface CommunityGateResult {
  allowed: boolean;
  /** Wallet's total raw balance of gateMint across all token accounts. */
  balanceRaw: string;
  /** Effective raw amount required to pass (≥ 1 even when no threshold). */
  requiredRaw: string;
}

/**
 * Token-gate check for a community. Sums the wallet's RAW balance of
 * `gateMint` across every associated token account and compares it to the
 * required threshold.
 *
 * Semantics:
 *   - minHoldRaw > 0  → must hold AT LEAST that many base units.
 *   - minHoldRaw == 0 → "any holder": must hold ≥ 1 base unit. A non-holder
 *     (zero balance) never passes — a token-gate with no holding requirement
 *     isn't a gate.
 *
 * RAW comparison (BigInt) so it's exact and decimals-agnostic — the schema
 * stores the threshold in base units, and getParsedTokenAccountsByOwner
 * exposes the raw `amount` alongside uiAmount.
 *
 * Fail-closed: any RPC / parse / invalid-input error returns allowed:false,
 * so a flaky node or bad input can never grant access to a non-holder
 * (mirrors walletHoldsSplMint, the LiveKit-join gate primitive).
 *
 * NOTE: this only proves holdings for the GIVEN address — it is not, by
 * itself, an authorization boundary. The caller must bind that address to a
 * trusted identity; the /c/[mint] page resolves it from the authenticated
 * session, never from client input, so a visitor can't pass a holder's
 * address to unlock the content.
 */
export async function checkCommunityGate(opts: {
  wallet: string;
  gateMint: string;
  minHoldRaw: bigint;
}): Promise<CommunityGateResult> {
  const requiredRaw = opts.minHoldRaw > 0n ? opts.minHoldRaw : 1n;
  try {
    const owner = new PublicKey(opts.wallet);
    const mint = new PublicKey(opts.gateMint);
    const { value } = await connection.getParsedTokenAccountsByOwner(owner, {
      mint,
    });
    let total = 0n;
    for (const acc of value) {
      const raw = acc.account.data.parsed?.info?.tokenAmount?.amount;
      if (typeof raw === "string") {
        try {
          total += BigInt(raw);
        } catch {
          /* skip an unparseable account amount */
        }
      }
    }
    return {
      allowed: total >= requiredRaw,
      balanceRaw: total.toString(),
      requiredRaw: requiredRaw.toString(),
    };
  } catch (e) {
    console.error("[community-gate] checkCommunityGate failed", e);
    return {
      allowed: false,
      balanceRaw: "0",
      requiredRaw: requiredRaw.toString(),
    };
  }
}
