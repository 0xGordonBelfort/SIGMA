import { PublicKey } from "@solana/web3.js";
import { connection } from "@/lib/solana";
import { isEvmMintParam } from "@/lib/launchpad/mintParam";
import { prisma } from "@/lib/prisma";
import { robinhoodChain } from "@/lib/wallets/robinhoodChain";

/**
 * The gate's ONE decision: does this holding clear the threshold?
 *
 * ⚠️ EXTRACTED BECAUSE NOTHING COULD TEST IT. Both branches inlined
 * `allowed: total >= requiredRaw`, and every call then in
 * scripts/verify-community-gate.ts reached an ERROR path by construction (a
 * Solana wallet against an EVM mint, and the reverse), so the gate never
 * observed a successful chain read. Proven by execution: replacing BOTH
 * comparisons with `allowed: true` — a token gate that admits everyone, on
 * both chains — left that gate at exit 0 with 0 failures.
 *
 * The comparison needs no network. Naming it makes the decision reachable by a
 * test without mocking a chain, and gives both branches one definition rather
 * than two that can drift. Naming it is not enough on its own: a local binding
 * can shadow the name where a text scan still sees it called, so that gate
 * also runs both branches on stubbed successful reads (its §3c).
 */
export function clearsThreshold(total: bigint, requiredRaw: bigint): boolean {
  return total >= requiredRaw;
}

/** Minimal ERC-20 balance read for an EVM-chain community gate. */
const ERC20_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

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
  /**
   * Which chain's balance was actually read.
   *
   * ⚠️ THIS EXISTS SO THE BRANCH IS OBSERVABLE. Both the Solana and the EVM
   * failure paths return allowed:false + errored:true, so a test could not tell
   * "took the EVM branch and refused a Solana wallet" from "took the Solana
   * branch and threw on an EVM mint" — my first version of
   * scripts/verify-community-gate.ts passed with the branch DELETED. A guard
   * whose effect cannot be observed cannot be tested, and an untestable guard
   * is one nobody will notice losing.
   *
   * It is also useful to a caller: "you need N tokens" means different things,
   * and different wallets, on different chains.
   */
  chain: "solana" | "robinhood";
}

/**
 * Token-gate check for a community. Sums the wallet's RAW balance of
 * `gateMint` across every associated token account and compares it to the
 * required threshold.
 *
 * Semantics (for a GATED community — this function is only ever the holding
 * read; whether a community is gated at all is Community.gated, decided by
 * checkCommunityAccessForUser below, which never calls this for an ungated
 * one):
 *   - minHoldRaw > 0  → must hold AT LEAST that many base units.
 *   - minHoldRaw == 0 → "any holder": must hold ≥ 1 base unit. A non-holder
 *     (zero balance) never passes — a token-gate with no holding requirement
 *     isn't a gate. "No gate" is its own state (gated = false), never a
 *     threshold of zero.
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
/**
 * The EVM half of the gate: a single ERC-20 balanceOf on chain 4663.
 *
 * No token-account enumeration — an ERC-20 balance is one number per holder,
 * where an SPL holding can be spread across several accounts. Same fail-closed
 * contract: a read that did not happen is `errored`, never a zero.
 */
async function checkEvmCommunityGate(
  wallet: string,
  gateMint: string,
  requiredRaw: bigint
): Promise<CommunityGateResult> {
  // A Solana address here means the caller handed us a wallet for the wrong
  // chain. Refuse rather than let viem coerce it into something.
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) {
    return {
      allowed: false,
      balanceRaw: "0",
      requiredRaw: requiredRaw.toString(),
      errored: true,
      chain: "robinhood",
    };
  }
  try {
    const { createPublicClient, http } = await import("viem");
    const client = createPublicClient({ chain: robinhoodChain, transport: http() });
    const total = await client.readContract({
      address: gateMint as `0x${string}`,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [wallet as `0x${string}`],
    });
    return {
      allowed: clearsThreshold(total, requiredRaw),
      balanceRaw: total.toString(),
      requiredRaw: requiredRaw.toString(),
      chain: "robinhood",
    };
  } catch (e) {
    console.error("[community-gate] checkEvmCommunityGate failed", e);
    return {
      allowed: false,
      balanceRaw: "0",
      requiredRaw: requiredRaw.toString(),
      errored: true,
      chain: "robinhood",
    };
  }
}

export async function checkCommunityGate(opts: {
  wallet: string;
  gateMint: string;
  minHoldRaw: bigint;
}): Promise<CommunityGateResult> {
  const requiredRaw = opts.minHoldRaw > 0n ? opts.minHoldRaw : 1n;

  // ⚠️ BRANCH ON CHAIN. `new PublicKey("0xab…")` THROWS.
  // A Robinhood community's gateMint is the token's 0x contract address, and
  // base58 has no "0", so this whole function used to throw and be caught by
  // the fail-closed handler below. Every Robinhood community was permanently
  // unjoinable and unreadable — by everyone, including its own creator: the
  // page rendered the token-gate wall, POST /join returned GATE_NOT_MET so no
  // membership row could ever exist, and because membership is the only bypass,
  // room reads 403'd too. And since `errored` is true the answer is never
  // cached, so each page load burned a live RPC round-trip to produce the same
  // denial.
  //
  // The fail-closed handler read as a safeguard ("a flaky node or bad input")
  // while it was actually the thing hiding a total outage of the feature on one
  // chain. Failing closed on a MALFORMED input is right; failing closed on a
  // well-formed input for a chain you forgot to handle is a bug wearing a
  // safeguard's clothes.
  //
  // The FORMAT is decisive here, unlike inferring a WALLET's chain from its
  // shape: a Solana mint is base58 and an EVM contract address is 0x + 40 hex,
  // disjoint sets, and isEvmMintParam is the same validator every by-mint route
  // already uses to tell them apart.
  if (isEvmMintParam(opts.gateMint)) {
    return checkEvmCommunityGate(opts.wallet, opts.gateMint, requiredRaw);
  }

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
      allowed: clearsThreshold(total, requiredRaw),
      balanceRaw: total.toString(),
      requiredRaw: requiredRaw.toString(),
      chain: "solana",
    };
  } catch (e) {
    console.error("[community-gate] checkCommunityGate failed", e);
    return {
      allowed: false,
      balanceRaw: "0",
      requiredRaw: requiredRaw.toString(),
      errored: true,
      chain: "solana",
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

type GateAnswer = {
  allowed: boolean;
  balanceRaw: string;
  hasWallet: boolean;
  /** True when the community has NO token gate (Community.gated = false):
   *  `allowed` came from the community's own setting, no wallet or balance
   *  was read, and balanceRaw / hasWallet carry no information. */
  ungated?: boolean;
};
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

/** The answer for a community with no token gate. One value, so every
 *  enforcement point that reaches it hands back the identical shape. */
const UNGATED_ANSWER: GateAnswer = Object.freeze({
  allowed: true,
  balanceRaw: "0",
  hasWallet: false,
  ungated: true,
});

// Resolve a signed-in user's registered wallet(s) and check the community gate
// against them — any wallet passing = allowed. THE single source of truth for
// "can this user access this community", used by the /c/[mint] page (to
// render the gate vs hub), the join endpoint (to authorize a Join) and the
// room-messages read path, so the gate is enforced identically. Wallets come
// from the User record, never from client input.
export async function checkCommunityAccessForUser(opts: {
  userId: string;
  gateMint: string;
  minHoldRaw: bigint;
  /**
   * Community.gated. REQUIRED, not defaulted, on purpose: every caller reads
   * the row it is enforcing, so it has the flag in hand, and a defaulted
   * parameter is how a fourth enforcement point would silently gate (or
   * un-gate) a community against its creator's choice.
   *
   * false → the explicit "no gate" state (founder 2026-10-17: "Token gating
   * is optional with a true ungated state"): access is granted with NO wallet
   * lookup and NO chain read. minHoldRaw is ignored — it only has a meaning
   * for a gated row, where 0 still means "hold at least one base unit".
   */
  gated: boolean;
  /** Skip the TTL cache and re-read the chain. Set by the JOIN path, which
   *  writes membership off this answer and should not act on a stale one. */
  fresh?: boolean;
}): Promise<GateAnswer> {
  // ── NO GATE: nothing to read ──
  // Decided BEFORE the cache, the wallet query and the balance loop, so an
  // ungated community costs no database or RPC work on any path (the room
  // poll included) and no ungated answer is ever written into the cache a
  // gated community could read back. `=== false`, not falsiness: only the
  // explicit ungated state opens the door.
  if (opts.gated === false) return UNGATED_ANSWER;

  // Threshold is part of the key: an admin lowering minHoldRaw must not be
  // masked by an entry computed against the old requirement.
  const cacheKey = `${opts.userId}:${opts.gateMint}:${opts.minHoldRaw}`;
  if (!opts.fresh) {
    const cached = gateCacheGet(cacheKey);
    if (cached) return cached;
  }

  // ⚠️ THE WALLETS MUST MATCH THE GATE'S CHAIN.
  // User.embeddedWalletAddress and User.walletAddress are both SOLANA (the
  // schema says so at their declarations), so an EVM community checked against
  // them would fail for every user even with the chain branch in place — the
  // gate would just reject the address shape instead of throwing on it. The
  // Wallet table carries chainType per row and is the only place a user's EVM
  // address lives.
  const evmGate = isEvmMintParam(opts.gateMint);
  let wallets: string[];
  if (evmGate) {
    const rows = await prisma.wallet.findMany({
      where: { userId: opts.userId, chainType: "EVM" },
      select: { address: true },
    });
    // ⚠️ DEDUPE. Wallet is unique on (caip2, address), and the registry carries
    // FIVE EVM chains (base 8453, bsc 56, robinhood 4663, ethereum 1,
    // hyperevm 999) — so ONE Privy EVM wallet is five rows holding the
    // identical address, and the balance loop below did five identical RPC
    // reads for it. Same answer, five times the calls, on a path that runs on
    // every gated read.
    //
    // NOT filtered by caip2, deliberately: an EVM address is the same address
    // on every EVM chain, and narrowing to the gate token's own chain would
    // exclude a user whose row for that chain happens not to exist while their
    // address is provably theirs. Deduping keeps the full set and removes only
    // the repetition.
    wallets = [
      ...new Set(rows.map((r) => r.address).filter((w): w is string => !!w)),
    ];
  } else {
    // ⚠️ THE SOLANA HALF WAS LEFT ON THE DEPRECATED MIRRORS. When the chain
    // branch was added, the EVM side was taught to read the `Wallet` table and
    // this side was not — but schema.prisma says plainly that `Wallet` is "THE
    // source of truth for addresses" and that embeddedWalletAddress /
    // walletAddress are "retained as deprecated read-only mirrors of the
    // primary Solana row". A holder whose mirror column was never written was
    // denied entry to a Solana community for a wallet Sigma itself provisioned
    // and had already attested.
    //
    // UNION, not replacement: the mirrors are still populated for most accounts
    // and a row could in principle exist in one place and not the other, so
    // reading both can only widen the set. Deduped, because a mirror and its
    // Wallet row are usually the same address and each is balance-checked.
    const [rows, account] = await Promise.all([
      prisma.wallet.findMany({
        where: { userId: opts.userId, chainType: "SOLANA" },
        select: { address: true },
      }),
      prisma.user.findUnique({
        where: { id: opts.userId },
        select: { embeddedWalletAddress: true, walletAddress: true },
      }),
    ]);
    wallets = [
      ...new Set(
        [
          ...rows.map((r) => r.address),
          account?.embeddedWalletAddress,
          account?.walletAddress,
        ].filter((w): w is string => !!w)
      ),
    ];
  }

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
