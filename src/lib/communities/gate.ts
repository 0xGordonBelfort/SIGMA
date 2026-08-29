import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/solana";
import { prisma } from "@/lib/prisma";

export interface CommunityGateResult {
  allowed: boolean;
  /** Wallet's total raw balance of gateMint across all token accounts. */
  balanceRaw: string;
  /** Effective raw amount required to pass (≥ 1 even when no threshold). */
  requiredRaw: string;
  /**
   * The answer came from a FAILED READ, not from the chain.
   *
   * This gate fails closed, so an RPC outage and a genuine zero balance both
   * produce allowed:false — indistinguishable to a caller, which is fine for
   * authorization and NOT fine for caching. checkCommunityAccessForUser uses
   * this to refuse to store an answer it could not actually verify.
   */
  errored?: boolean;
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
      errored: true,
    };
  }
}

/* ───────────────────────── gate result cache ───────────────────────────── */

/**
 * How long a gate answer may be reused for the same (user, mint, threshold).
 *
 * ── WHY THIS EXISTS ──
 * /c/[mint] gates the PAGE on access.allowed rather than on membership, so a
 * gate-passing NON-MEMBER mounts ChatRoom and polls the room-messages endpoint
 * every 6 seconds — and each poll re-ran this gate, costing one
 * getParsedTokenAccountsByOwner per linked wallet. That is 10-20 RPC calls per
 * minute per open tab, forever, against the shared Solana endpoint: the
 * likeliest rate-limit outage vector in the app, and it scales linearly with
 * concurrent viewers.
 *
 * The route's own cost note named this remedy and ruled out the alternative:
 * "the fix is a short server-side TTL on the gate result, NOT restoring a
 * short-circuit." Short-circuiting the wallet loop would change what
 * balanceRaw means (it is the MAX across wallets, and /c/[mint] renders it);
 * a TTL leaves the semantics alone and only bounds their freshness.
 *
 * ── THE WINDOW, STATED HONESTLY (checklist G) ──
 * 30s. Someone who acquires the token waits up to 30s for access; someone who
 * sells it keeps access for up to 30s. Both directions are bounded, small, and
 * far shorter than the eventual consistency the RPC itself offers. The gate
 * still FAILS CLOSED — errors are never cached (see below), so a flaky node
 * cannot pin an `allowed: true` in place.
 *
 * Per-process, like rateLimit: on Vercel each instance keeps its own map, so
 * this reduces RPC load rather than capping it globally.
 */
const GATE_TTL_MS = 30_000;
/** Hard cap so a long-lived instance cannot grow this without bound. */
const GATE_CACHE_MAX = 5_000;

type GateAnswer = { allowed: boolean; balanceRaw: string; hasWallet: boolean };
const gateCache = new Map<string, { at: number; answer: GateAnswer }>();

function gateCacheGet(key: string): GateAnswer | null {
  const hit = gateCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > GATE_TTL_MS) {
    gateCache.delete(key);
    return null;
  }
  return hit.answer;
}

function gateCacheSet(key: string, answer: GateAnswer): void {
  if (gateCache.size >= GATE_CACHE_MAX) {
    // Drop the oldest insertion. Map preserves insertion order, so the first
    // key is the least recently written.
    const oldest = gateCache.keys().next();
    if (!oldest.done) gateCache.delete(oldest.value);
  }
  gateCache.set(key, { at: Date.now(), answer });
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
  /** Skip the TTL cache and re-read the chain. Set by the JOIN path, which
   *  writes membership off this answer and should not act on a stale one. */
  fresh?: boolean;
}): Promise<GateAnswer> {
  // Threshold is part of the key: an admin lowering minHoldRaw must not be
  // masked by an entry computed against the old requirement.
  const cacheKey = `${opts.userId}:${opts.gateMint}:${opts.minHoldRaw}`;
  if (!opts.fresh) {
    const cached = gateCacheGet(cacheKey);
    if (cached) return cached;
  }

  const account = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { embeddedWalletAddress: true, walletAddress: true },
  });
  const wallets = [account?.embeddedWalletAddress, account?.walletAddress].filter(
    (w): w is string => !!w
  );

  let allowed = false;
  let best = 0n;
  let anyErrored = false;
  // NOT short-circuited on `allowed`, deliberately: balanceRaw is the MAX
  // across the user's wallets and /c/[mint] renders it, so stopping early
  // would change what the number means. The TTL above is what removes the
  // repeat cost, exactly as the room-messages cost note prescribed.
  for (const wallet of wallets) {
    const gate = await checkCommunityGate({
      wallet,
      gateMint: opts.gateMint,
      minHoldRaw: opts.minHoldRaw,
    });
    if (gate.errored) anyErrored = true;
    const bal = BigInt(gate.balanceRaw);
    if (bal > best) best = bal;
    if (gate.allowed) allowed = true;
  }

  const answer: GateAnswer = {
    allowed,
    balanceRaw: best.toString(),
    hasWallet: wallets.length > 0,
  };

  // ── NEVER CACHE AN ERROR-DERIVED ANSWER ──
  // checkCommunityGate fails closed, so an RPC outage looks exactly like a
  // zero balance. Storing that would pin a denial in place for the whole TTL
  // and turn a momentary node blip into 30 seconds of locked-out holders —
  // and, far worse if the polarity ever flipped, could pin an approval. A
  // failed read is not data; it is simply not written.
  if (!anyErrored) gateCacheSet(cacheKey, answer);
  return answer;
}
