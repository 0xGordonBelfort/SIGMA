import "server-only";

// Award the on-chain half of a Vault win: transfer ONE awardable diamond of the won tier
// from the dispenser to the winner via a Bubblegum v2 transferV2 (the dispenser is the
// leaf owner, so it signs directly — no settlement program, no Listing PDA). This is the
// server port of program/scripts/vault-transfer.mjs, proven on devnet.
//
// umi/mpl-bubblegum are lazy-imported so they only load on this server path.
//
// Delivery is confirmed by the transaction's own SIGNATURE (getSignatureStatuses), never by
// re-reading current asset ownership — so a concurrent transfer of the same leaf (e.g. the
// same user double-scanning, identical winner wallet) can't be mistaken for this award's
// success. DEPLOYMENT NOTE: DIAMONDS_DAS_RPC_URL must be a FULL RPC endpoint (serves the
// standard getSignatureStatuses), not a DAS-only gateway; with a DAS-only URL the submit
// itself would fail before confirmation, so the award simply errors and the caller refunds.
import { Connection, type Keypair } from "@solana/web3.js";
import { DIAMONDS_COLLECTION, DIAMONDS_DAS_RPC_URL } from "../onchain/config";
import type { DiamondTier } from "../tiers";
import { recordSolanaGasFromSignature } from "@/lib/gas/ledger";

export interface AwardResult {
  /** The awarded cNFT asset id. */
  assetId: string;
  /** The transferV2 signature (base58). */
  signature: string;
}

/**
 * Optional reservation hooks (the per-scan breadcrumb). When provided, awardDiamond reserves a
 * candidate leaf in the caller's store BEFORE committing to it, and records each attempted
 * signature before submit — so a concurrent scan can't claim the same leaf, and a crash between
 * delivery and the caller's success write is recoverable. Omit for the original first-match,
 * no-reservation behavior.
 */
export interface AwardHooks {
  /** Claim `assetId` for this award. Return false if another scan already holds it (→ try next). */
  reserve?: (assetId: string) => Promise<boolean>;
  /** Persist an attempted transfer signature (called right before each submit). */
  recordSig?: (sig: string) => Promise<void>;
  /**
   * Run post-response work (the landed-fee gas ledger write) after the response
   * is sent, e.g. `next/server`'s `after()`. A bare `void` promise is not safe on
   * serverless: the function can freeze once the route responds and the write
   * never lands. Without a scheduler the write is awaited with a short bound.
   */
  schedule?: (task: () => Promise<unknown>) => void;
}

/** Upper bound on awaiting the gas write when no scheduler was passed. */
const GAS_RECORD_INLINE_BUDGET_MS = 8_000;

// Loose shape of a DAS asset / getAssetWithProof result (umi's types aren't exported here).
type DasItem = { id: string; ownership?: { owner?: string }; content?: { metadata?: { attributes?: { trait_type?: string; value?: unknown }[] } } };

function attr(a: DasItem, t: string): string {
  const v = a.content?.metadata?.attributes?.find(
    (x) => (x.trait_type ?? "").toLowerCase() === t.toLowerCase()
  )?.value;
  return v == null ? "" : String(v);
}

/**
 * Transfer one dispenser-owned diamond of `tier` to `winner`. Skips any assetId in
 * `excludeAssetIds` (already-awarded or reserved, per the DB) so two concurrent wins can't race
 * onto the same leaf. Returns null when the dispenser holds no awardable diamond of that tier
 * (out of stock) — the caller refunds. Throws on RPC/transfer failure (caller refunds).
 *
 * `hooks` (optional) is the per-scan reservation breadcrumb: `reserve` atomically claims a
 * candidate leaf before we commit to it (a lost claim → try the next), and `recordSig` persists
 * each attempted signature before submit so a crash mid-award is recoverable. Omit for the
 * original first-match behavior.
 */
export async function awardDiamond(
  dispenser: Keypair,
  tier: DiamondTier,
  winner: string,
  excludeAssetIds: Set<string>,
  hooks?: AwardHooks
): Promise<AwardResult | null> {
  if (!DIAMONDS_DAS_RPC_URL || !DIAMONDS_COLLECTION) {
    throw new Error("Diamonds DAS RPC / collection not configured");
  }

  const [
    { createUmi },
    { keypairIdentity, publicKey, some },
    { dasApi },
    { getAssetWithProof, transferV2 },
  ] = await Promise.all([
    import("@metaplex-foundation/umi-bundle-defaults"),
    import("@metaplex-foundation/umi"),
    import("@metaplex-foundation/digital-asset-standard-api"),
    import("@metaplex-foundation/mpl-bubblegum"),
  ]);

  const umi = createUmi(DIAMONDS_DAS_RPC_URL).use(dasApi());
  umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(dispenser.secretKey)));
  const owner = umi.identity.publicKey.toString();

  // Pick an awardable diamond: dispenser-owned, of the won tier, not already awarded.
  // (The leaf owner can transfer regardless of any stale delegate.) .use(dasApi()) adds
  // the DAS methods to umi.rpc at runtime, but the base RpcInterface type doesn't reflect
  // them — cast to the shape we use.
  const dasRpc = umi.rpc as unknown as {
    getAssetsByGroup(input: {
      groupKey: string;
      groupValue: ReturnType<typeof publicKey>;
      page: number;
      limit: number;
    }): Promise<{ items: DasItem[] }>;
  };
  // Paginate the collection: at the full ~20k supply a tier's awardable leaf can sit beyond
  // the first 1000-asset page, so a single-page read would falsely report OUT_OF_STOCK. Stop at
  // the first reservable match (one diamond is all a win needs) or when the collection is
  // exhausted. `skip` grows with any leaf we lose to a concurrent scan's reservation mid-search.
  const PAGE_LIMIT = 1000;
  const MAX_PAGES = 25; // 25 × 1000 = 25k ≥ the ~20k max supply (Gold 750 / Blue 4k / Green 15k)
  const skip = new Set(excludeAssetIds);
  let cand: DasItem | undefined;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const list = await dasRpc.getAssetsByGroup({
      groupKey: "collection",
      groupValue: publicKey(DIAMONDS_COLLECTION),
      page,
      limit: PAGE_LIMIT,
    });
    for (const a of list.items) {
      if (a.ownership?.owner !== owner || attr(a, "Tier").toLowerCase() !== tier || skip.has(a.id)) {
        continue;
      }
      // Reserve the leaf (the caller's DB-enforced claim) before committing to it. A lost
      // reservation means a concurrent scan grabbed it first → skip it and keep scanning.
      if (hooks?.reserve && !(await hooks.reserve(a.id))) {
        skip.add(a.id);
        continue;
      }
      cand = a;
      break;
    }
    if (cand) break;
    // Last page reached: an empty page, or a short page (fewer items than requested).
    if (list.items.length === 0 || list.items.length < PAGE_LIMIT) break;
  }
  if (!cand) return null;

  const { default: bs58 } = await import("bs58");

  // A web3.js connection used ONLY to confirm a transfer by its exact signature (umi's rpc
  // doesn't expose getSignatureStatuses). Same endpoint umi signs+sends against.
  const connection = new Connection(DIAMONDS_DAS_RPC_URL, "confirmed");
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // The dispenser paid this fee and nothing was quoted for it: the whole landed
  // cost is margin impact. recordSolanaGasFromSignature never throws. Handed to
  // the caller's scheduler (after()) so it survives the response; otherwise
  // awaited, bounded so a slow RPC cannot hold the award past its budget.
  async function recordAwardGas(sig: string): Promise<void> {
    const task = () =>
      recordSolanaGasFromSignature({ connection, signature: sig, surface: "diamond-award" });
    if (hooks?.schedule) {
      try {
        hooks.schedule(task);
        return;
      } catch (e) {
        // e.g. after() called outside a request scope — fall back to inline.
        console.error("[diamonds/award] scheduler refused the gas write; recording inline", e);
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = await Promise.race([
      task().then(() => false),
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(true), GAS_RECORD_INLINE_BUDGET_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (timedOut) {
      console.error("[diamonds/award] gas ledger write exceeded its inline budget; tx", sig);
    }
  }

  // Confirm a SPECIFIC signature WE sent. "confirmed" only when that exact transaction
  // landed with no execution error. This is keyed on our own signature — NOT on current
  // asset ownership — so a concurrent transfer of the same leaf (e.g. the same user
  // double-scanning, whose winner wallet is identical) can never be mistaken for ours.
  async function confirmSig(
    sig: string,
    tries: number,
    gapMs: number,
    history: boolean
  ): Promise<"confirmed" | "failed" | "unknown"> {
    for (let i = 0; i < tries; i++) {
      try {
        const { value } = await connection.getSignatureStatuses([sig], {
          searchTransactionHistory: history,
        });
        const st = value[0];
        if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
          return st.err == null ? "confirmed" : "failed";
        }
      } catch {
        // transient RPC error — keep polling
      }
      if (i < tries - 1 && gapMs) await sleep(gapMs);
    }
    return "unknown";
  }

  const sentSigs: string[] = [];
  let lastErr: unknown;
  // Up to 4 attempts. A FRESH getAssetWithProof each attempt is key: a transfer on this tree
  // (a prior award) changes the root, and DAS can hand back a stale proof → ConcurrentMerkleTree
  // error 0x1771. With preflight on (the default), that stale proof is rejected at SUBMIT so
  // NOTHING lands — re-fetching the proof on the next attempt heals it.
  for (let attempt = 1; attempt <= 4; attempt++) {
    const p = (await getAssetWithProof(
      umi as unknown as Parameters<typeof getAssetWithProof>[0],
      publicKey(cand.id),
      { truncateCanopy: true }
    )) as Record<string, unknown>;

    // Build + SIGN first, and record the signature BEFORE submitting. The tx id is the
    // dispenser (fee-payer) signature, fixed at signing time — so even if sendTransaction
    // throws AFTER the node already forwarded the tx (a lost response / socket reset), we
    // still hold the signature and can confirm it. Without this, a delivered cNFT followed
    // by a thrown submit would be refunded anyway (a double loss).
    let signedTx: Awaited<ReturnType<ReturnType<typeof transferV2>["buildAndSign"]>>;
    try {
      signedTx = await transferV2(umi, {
        leafOwner: p.leafOwner as never,
        leafDelegate: p.leafDelegate as never,
        newLeafOwner: publicKey(winner),
        merkleTree: p.merkleTree as never,
        coreCollection: publicKey(DIAMONDS_COLLECTION),
        root: p.root as never,
        dataHash: p.dataHash as never,
        creatorHash: p.creatorHash as never,
        assetDataHash: some((p.asset_data_hash ?? p.assetDataHash) as never),
        flags: some(Number(p.flags ?? 0)),
        nonce: p.nonce as never,
        index: Number(p.index),
        proof: p.proof as never,
      }).buildAndSign(umi);
    } catch (e) {
      // build/sign failed (e.g. blockhash fetch) — nothing was submitted. Retry fresh proof.
      lastErr = e;
      if (attempt < 4) await sleep(5000);
      continue;
    }

    // signatures[0] is the fee-payer (dispenser) signature = the txid. Reject a missing OR
    // all-zero (unsigned placeholder) slot — bs58 of 64 zero bytes is a truthy-but-bogus id
    // that would never confirm. (Defensive: unreachable on this single-signer path, but it
    // keeps the signature we key delivery on honest if this ever grows more signers.)
    const sigBytes = signedTx.signatures[0];
    if (!sigBytes || sigBytes.every((b) => b === 0)) {
      lastErr = new Error("signed transaction has no valid signature");
      if (attempt < 4) await sleep(5000);
      continue;
    }
    const sig = bs58.encode(sigBytes);
    // Persist the signature to the caller's store BEFORE submit, so a crash after the node
    // forwards the tx (but before the caller's success write) leaves a breadcrumb the sweeper
    // can use to recover the delivery. BEST-EFFORT: a recordSig failure must NOT escape this
    // loop — if it did, it would bypass the sentSigs history search below and let the caller
    // refund a win that actually delivered (a double-payout). On failure we log and continue:
    // the in-memory sentSigs still drives recovery within this process, and the DB breadcrumb is
    // only needed if the process ALSO crashes (degrading at worst to the pre-breadcrumb behavior).
    if (hooks?.recordSig) {
      try {
        await hooks.recordSig(sig);
      } catch (e) {
        console.error("[awardDiamond] recordSig failed (best-effort breadcrumb; continuing)", (e as Error).message);
      }
    }
    sentSigs.push(sig); // recorded BEFORE submit — recoverable even if the submit throws

    let submitted = true;
    try {
      // Submit with preflight ON: a stale proof / already-moved leaf is rejected here so
      // nothing lands (the common 0x1771 retry path — fast, no confirm wait below).
      await umi.rpc.sendTransaction(signedTx);
    } catch (e) {
      // Usually a clean preflight reject (nothing landed); occasionally a post-submit network
      // error (the tx may still land). Either way `sig` is recorded, so the final history
      // search recovers a tx that actually landed. Skip the in-loop confirm and retry fast.
      lastErr = e;
      submitted = false;
    }

    if (submitted) {
      // Confirm OUR exact signature (covers a slow / client-timed-out confirmation), keyed on
      // the signature — never on current ownership — so a sibling transfer can't be ours.
      if ((await confirmSig(sig, 8, 2500, false)) === "confirmed") {
        await recordAwardGas(sig);
        return { assetId: cand.id, signature: sig };
      }
      lastErr = new Error("transfer submitted but not confirmed");
    }
    if (attempt < 4) await sleep(5000);
  }

  // Definitive last check before giving up: search history for ANY signature WE sent. This
  // recovers a transfer that DID land but the RPC was too slow to confirm in the loop above,
  // OR whose submit threw after the node forwarded it — without it, that leaf would be gone
  // AND we'd refund (a double loss). Keyed on our own signatures, so a concurrent same-winner
  // award is NEVER counted as ours.
  for (const sig of sentSigs) {
    if ((await confirmSig(sig, 4, 2500, true)) === "confirmed") {
      await recordAwardGas(sig);
      return { assetId: cand.id, signature: sig };
    }
  }
  throw lastErr ?? new Error("award transfer failed"); // genuine failure → caller refunds.
}
