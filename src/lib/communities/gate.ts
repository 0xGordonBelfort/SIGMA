import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/solana";
import { prisma } from "@/lib/prisma";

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

// Resolve a signed-in user's registered wallet(s) and check the community gate
// against them — any wallet passing = allowed. THE single source of truth for
// "can this user access this community", used by both the /c/[mint] page (to
// render the gate vs hub) and the join endpoint (to authorize a Join), so the
// gate is enforced identically. Wallets come from the User record, never from
// client input.
export async function checkCommunityAccessForUser(opts: {
  userId: string;
  gateMint: string;
  minHoldRaw: bigint;
}): Promise<{ allowed: boolean; balanceRaw: string; hasWallet: boolean }> {
  const account = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { embeddedWalletAddress: true, walletAddress: true },
  });
  const wallets = [account?.embeddedWalletAddress, account?.walletAddress].filter(
    (w): w is string => !!w
  );

  let allowed = false;
  let best = 0n;
  for (const wallet of wallets) {
    const gate = await checkCommunityGate({
      wallet,
      gateMint: opts.gateMint,
      minHoldRaw: opts.minHoldRaw,
    });
    const bal = BigInt(gate.balanceRaw);
    if (bal > best) best = bal;
    if (gate.allowed) allowed = true;
  }

  return { allowed, balanceRaw: best.toString(), hasWallet: wallets.length > 0 };
}
