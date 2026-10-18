// The launchpad's `claim_marketing_v2` — the leaderboard panel's Claim button
// (docs/fee-split-pivot-2026-10-11.md §6.2; sigma-marketing is retired).
//
// v2 SINCE 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md §3.3–§3.4).
// The founder's whitelist and removals are enforced ON CHAIN: the claim
// carries the allocation's ["mgate"] and the claimant's ["mmember"] accounts,
// and v1 is retired (the program refuses it, 6097). This file reads both
// before the wallet prompt and names the refusal (NOT_WHITELISTED, REMOVED)
// exactly where the program would raise it, so a removed or unlisted wallet
// is never asked to sign and pay for a claim the chain will refuse.
//
// CLIENT-ONLY. The flow is: fetch the viewer's leaf + proof from
// /api/marketing/proof (the server built the tree; the browser never hashes),
// read the MarketingAllocation and the viewer's MarketingClaim to say HOW MUCH
// is claimable right now (reproduced in bigint so the button is honest before
// a wallet prompt), then build the instruction from the shared encoder, append
// the COMPOSITE Gold hook's extras for the vault → claimant transfer (source
// owner = the MARKET PDA, derived locally — no RPC), and send it through the
// wallet bridge. The end of a window is `settle_marketing`, which BURNS the
// remainder on both paths (O11) — there is no sweep to the founder any more.
//
// v2: NO VESTING. A participant's whole entitlement is payable at once, so
// the estimate is `entitlement − claimed`; a later snapshot that raises the
// entitlement makes the difference claimable. What gates a claim is the
// participation threshold and the claim window, not the clock.
//
// Nothing here estimates what the chain will not pay: every gate the program
// checks (swept, no snapshot, threshold, window, zero payout) is checked
// first and named, so a refused click has a reason instead of an Anchor code.

import { ComputeBudgetProgram, Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { ixClaim, ixSettle, decodeAllocation, decodeClaim, decodeGate, decodeMember } from "@/lib/marketing/onchain/encode";
import { allocationPda, claimPda, gatePda, isMarketingProgramConfigured, memberPda } from "@/lib/marketing/pda";
import { BPS_DENOMINATOR, CLAIM_COMPUTE_UNITS, CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
import type {
  AllocationAccount,
  MarketingGateMode,
  MarketingMemberStatus,
  SnapshotProof,
} from "@/lib/marketing/types";
import { appendGoldHookAccounts } from "@/lib/gold/hookAccounts";
import { deriveSigmaMarket } from "@/lib/solana/programs";
import {
  MarketingNoWalletError,
  MarketingTxError,
  marketingConnection,
  readMarketingSigner,
  resolveMintTokenProgram,
  sendMarketingTx,
} from "@/lib/marketing/client/send";

/* ── Hex ─────────────────────────────────────────────────────────────── */

/** Local copy of merkle.ts's fromHex. That module is `import "server-only"`
 *  (it needs node:crypto to BUILD trees); the client only ever decodes a
 *  finished proof, and pulling the server module in would fail the build. */
export function proofHexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (clean.length !== 64 || /[^0-9a-fA-F]/.test(clean)) {
    throw new MarketingTxError({ message: "Malformed proof node from the server.", code: "BAD_PROOF" });
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/* ── Proof lookup ────────────────────────────────────────────────────── */

/** What /api/marketing/proof said about this wallet. The route answers 404
 *  for FOUR different states and goes out of its way to keep them apart
 *  (it 409s an empty snapshot rather than let it read as "left out"), so the
 *  client keeps them apart too: "no snapshot exists yet", "the campaign is
 *  not registered" and "published but not recorded yet" must never be shown
 *  as "you weren't in the snapshot". */
export type ClaimProofLookup =
  | { kind: "leaf"; proof: SnapshotProof }
  | { kind: "not_in_snapshot" }
  /** No poll has built a snapshot for this campaign yet. */
  | { kind: "no_snapshot" }
  /** Founder-curated only: the chain holds a published slice tree that Sigma
   *  has no snapshot row for yet (the record POST never landed — a closed
   *  tab, an RPC blip). The poll records a published curated snapshot every
   *  run, so the next nightly run serves the proof. Whether THIS wallet holds
   *  a slice is unknown until then — never "not in the snapshot". */
  | { kind: "not_recorded" }
  /** No MarketingCampaign row for this ticker. */
  | { kind: "not_found" };

/** The viewer's leaf in the latest snapshot for `ticker`, or the named
 *  reason there is none. Any other failure throws — "not in the snapshot"
 *  and "the server is down" must not collapse into one state either. */
export async function fetchClaimProof(
  ticker: string,
  wallet: string,
  signal?: AbortSignal
): Promise<ClaimProofLookup> {
  const qs = new URLSearchParams({ ticker, wallet });
  const res = await fetch(`/api/marketing/proof?${qs.toString()}`, { cache: "no-store", signal });
  if (res.status === 404) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error === "NOT_IN_SNAPSHOT") return { kind: "not_in_snapshot" };
    if (body.error === "NO_SNAPSHOT") return { kind: "no_snapshot" };
    if (body.error === "NOT_RECORDED") return { kind: "not_recorded" };
    if (body.error === "NOT_FOUND") return { kind: "not_found" };
    // An unnamed 404 is not "excluded" — refuse to guess.
    throw new MarketingTxError({
      message: "Proof lookup returned an unexpected 404.",
      code: typeof body.error === "string" ? body.error : "PROOF_HTTP",
    });
  }
  if (!res.ok) throw new MarketingTxError({ message: `Proof lookup failed (HTTP ${res.status}).`, code: "PROOF_HTTP" });
  const d = (await res.json()) as Partial<SnapshotProof>;
  if (
    typeof d.version !== "number" ||
    typeof d.root !== "string" ||
    typeof d.points !== "string" ||
    !Array.isArray(d.proof) ||
    typeof d.totalPoints !== "string" ||
    typeof d.participantCount !== "number"
  ) {
    throw new MarketingTxError({ message: "Proof response was not the expected shape.", code: "BAD_PROOF" });
  }
  return { kind: "leaf", proof: d as SnapshotProof };
}

/* ── Chain state ─────────────────────────────────────────────────────── */

export interface ClaimState {
  allocation: AllocationAccount;
  /** Base units this wallet has already been paid (0n when no Claim PDA). */
  claimed: bigint;
  /** The mode the CHAIN enforces: the gate's, OPEN when it is absent. */
  gateMode: MarketingGateMode;
  /** This wallet's standing on the founder's list: CLEARED when absent. */
  memberStatus: MarketingMemberStatus;
  /** The mint's decimals — for printing the estimate. */
  decimals: number;
  tokenProgram: PublicKey;
}

/** Allocation + the viewer's running total, or null when no allocation exists
 *  for `mint`. In v2 the launchpad creates the Allocation in the launch
 *  transaction itself, so null means "this coin did not launch with a
 *  marketing allocation" (or the campaign row points at a mint that is not
 *  on this cluster) — never "not funded yet". */
export async function readClaimState(
  connection: Connection,
  mint: PublicKey,
  claimant: PublicKey
): Promise<ClaimState | null> {
  if (!isMarketingProgramConfigured()) return null;
  const allocation = allocationPda(mint);
  const [allocInfo, claimInfo, gateInfo, memberInfo, mintInfo] = await Promise.all([
    connection.getAccountInfo(allocation, "confirmed"),
    connection.getAccountInfo(claimPda(allocation, claimant), "confirmed"),
    connection.getAccountInfo(gatePda(mint), "confirmed"),
    connection.getAccountInfo(memberPda(mint, claimant), "confirmed"),
    connection.getParsedAccountInfo(mint, "confirmed"),
  ]);
  if (!allocInfo) return null;
  const decoded = decodeAllocation(allocInfo.data);
  if (!decoded) {
    throw new MarketingTxError({ message: "Allocation account has an unexpected layout.", code: "BAD_ACCOUNT" });
  }
  const claim = claimInfo ? decodeClaim(claimInfo.data) : null;
  // The program's own reading: a gate or member is read only when it is a
  // well-formed launchpad account of THIS allocation (and wallet); anything
  // else is absent — open, cleared. Bytes that ARE ours but do not decode are
  // a layout drift, and guessing "open" there could show a Claim button the
  // chain refuses, so it throws like the allocation does.
  const ours = (info: { owner: PublicKey } | null) => !!info && info.owner.equals(allocInfo.owner);
  const gate = ours(gateInfo) ? decodeGate(gateInfo!.data) : null;
  if (ours(gateInfo) && !gate) {
    throw new MarketingTxError({ message: "The allocation's gate account has an unexpected layout.", code: "BAD_ACCOUNT" });
  }
  const member = ours(memberInfo) ? decodeMember(memberInfo!.data) : null;
  if (ours(memberInfo) && !member) {
    throw new MarketingTxError({ message: "This wallet's member account has an unexpected layout.", code: "BAD_ACCOUNT" });
  }
  const gateMode: MarketingGateMode = gate && gate.allocation === allocation.toBase58() ? gate.mode : "OPEN";
  const memberStatus: MarketingMemberStatus =
    member && member.allocation === allocation.toBase58() && member.wallet === claimant.toBase58() ? member.status : "CLEARED";
  // getParsedAccountInfo hands back the mint's owner AND decimals in one read;
  // fall back to the raw owner check if the RPC did not parse it.
  const parsed = mintInfo.value?.data;
  let decimals = 0;
  let tokenProgram: PublicKey;
  if (parsed && !(parsed instanceof Buffer) && "parsed" in parsed) {
    const p = parsed as { parsed?: { info?: { decimals?: number } } };
    decimals = typeof p.parsed?.info?.decimals === "number" ? p.parsed.info.decimals : 0;
    tokenProgram = mintInfo.value!.owner;
  } else {
    tokenProgram = await resolveMintTokenProgram(connection, mint);
  }
  return { allocation: decoded, claimed: claim?.claimed ?? 0n, gateMode, memberStatus, decimals, tokenProgram };
}

/* ── §2.2.3.4 math, bigint ───────────────────────────────────────────── */

export type ClaimGate =
  /** The allocation was settled — its remainder burned. */
  | "SETTLED"
  | "NO_SNAPSHOT"
  | "THRESHOLD_NOT_MET"
  | "WINDOW_CLOSED"
  /** The founder removed this wallet from the allocation's list (program:
   *  MarketingMemberRemoved, 6096) — refused in either mode. */
  | "REMOVED"
  /** The allocation is in whitelist mode and this wallet is not approved
   *  (program: MarketingNotWhitelisted, 6095). */
  | "NOT_WHITELISTED"
  /** The proof's tree is not the tree the chain holds (program: InvalidProof
   *  / InvalidPoints). The poll's publish and its DB "published" mark are two
   *  steps, so the server's latest published leaf and the stored root can
   *  legitimately disagree for a while. */
  | "SNAPSHOT_MISMATCH"
  | "NOTHING_TO_CLAIM"
  | "OK";

export interface ClaimEstimate {
  gate: ClaimGate;
  /** Base units the program would pay on a claim right now (0n unless OK). */
  payout: bigint;
  /** This wallet's whole entitlement: its points-share of the vault, capped
   *  per wallet. Paid in full on the first claim; a later snapshot that
   *  raises it makes the difference claimable. */
  entitlement: bigint;
}

function mulDiv(a: bigint, b: bigint, denom: bigint): bigint {
  return (a * b) / denom;
}

/** Hex roots compared byte-for-byte regardless of case or an 0x prefix —
 *  the decoder emits bare lowercase, the route emits whatever toHex does. */
function sameRoot(a: string, b: string): boolean {
  const norm = (h: string) => h.replace(/^0x/i, "").toLowerCase();
  return norm(a) === norm(b);
}

/** The program's claim math for a leaf of `points` millipoints, at `nowSec`.
 *  Every gate is in the program's order (§2.2.3.4) so the FIRST reason the
 *  chain would give is the one shown.
 *
 *  `proofRoot` is the root the proof was built against. When given it stands
 *  in for the program's merkle check — the ONE gate the client cannot
 *  pre-check any other way — because a leaf from a different tree mixed with
 *  this allocation's `totalPoints` is an invented figure. Root only: DB
 *  snapshot versions advance on rows the poll could not publish, so
 *  `proof.version` and `snapshotVersion` legitimately diverge. */
export function estimateClaimPayout(
  state: ClaimState,
  points: bigint,
  nowSec: number = Math.floor(Date.now() / 1000),
  proofRoot?: string
): ClaimEstimate {
  const a = state.allocation;
  const none = (gate: ClaimGate): ClaimEstimate => ({ gate, payout: 0n, entitlement: 0n });
  if (a.settled) return none("SETTLED");
  if (a.snapshotVersion === 0) return none("NO_SNAPSHOT");
  if (!a.thresholdMet) return none("THRESHOLD_NOT_MET");
  const now = BigInt(nowSec);
  // Claims stay open through the window plus the grace (the program's
  // MarketingClaimsClosed is `now >= claim_end + CLAIM_GRACE_SECONDS`).
  if (now >= a.claimEnd + BigInt(CLAIM_GRACE_SECS)) return none("WINDOW_CLOSED");
  if (points <= 0n) return none("NOTHING_TO_CLAIM");
  // The membership rule, where the program checks it: after the clock and
  // the points, before the proof (claim_marketing_v2 → membership_allows).
  if (state.memberStatus === "REMOVED") return none("REMOVED");
  if (state.gateMode === "WHITELIST" && state.memberStatus !== "APPROVED") return none("NOT_WHITELISTED");
  if (proofRoot !== undefined && !sameRoot(proofRoot, a.snapshotRoot)) return none("SNAPSHOT_MISMATCH");
  // A leaf larger than the whole tree can only come from a tree the chain does
  // not hold (the program says InvalidPoints), so it is a mismatch, not
  // "nothing to claim".
  if (a.totalPoints === 0n || points > a.totalPoints) return none("SNAPSHOT_MISMATCH");

  // entitlement = min(reserved × points / total_points, reserved × cap / 10_000)
  const share = mulDiv(a.reserved, points, a.totalPoints);
  const cap = mulDiv(a.reserved, BigInt(a.walletCapBps), BigInt(BPS_DENOMINATOR));
  const entitlement = share < cap ? share : cap;
  const payout = entitlement > state.claimed ? entitlement - state.claimed : 0n;
  if (payout === 0n) return { gate: "NOTHING_TO_CLAIM", payout: 0n, entitlement };
  return { gate: "OK", payout, entitlement };
}

/** The sentence for a `not_recorded` lookup — one constant, shown by every
 *  claim surface (the leaderboard panel, the token's community page, the
 *  Pre-launch board) so none of them words the wait differently. */
export const NOT_RECORDED_CLAIM_COPY =
  "The founder's slices are published on chain — Sigma records them by the next nightly run; check back then.";

/** The user-facing sentence for a non-OK gate. */
export function describeClaimGate(gate: ClaimGate): string {
  switch (gate) {
    case "SETTLED":
      return "This allocation has closed and its remainder was burned.";
    case "NO_SNAPSHOT":
      // "From", not "at": the poll starts at 7 PM ET and continues hourly
      // through 11 PM while linked accounts are still unread, and the day's
      // snapshot publishes at whichever hour reads the last one (§11.5) — so
      // naming a clock time here is false on any big day.
      return "No snapshot has been published on chain yet — the nightly poll publishes the first one, from 7 PM ET.";
    case "THRESHOLD_NOT_MET":
      return "The wallet threshold hasn't been met yet, so claims are locked.";
    case "WINDOW_CLOSED":
      return "The claim window has closed.";
    case "REMOVED":
      return "The founder removed this wallet from this allocation, so it can't claim.";
    case "NOT_WHITELISTED":
      return "This allocation pays only the wallets its founder approved, and this wallet isn't on that list.";
    case "SNAPSHOT_MISMATCH":
      // Not "the next 7 PM refresh fixes it": the poll does not reconcile a
      // published-but-unmarked row, so promising a time would be a guess.
      return "The snapshot on chain doesn't match the proof the server holds. Try again in a few minutes.";
    case "NOTHING_TO_CLAIM":
      return "You've already claimed your full share of this snapshot.";
    case "OK":
      return "";
  }
}

/* ── Build + send ────────────────────────────────────────────────────── */

export interface ClaimAllocationArgs {
  mint: string;
  proof: SnapshotProof;
  /** Skips the pre-flight estimate when the caller already ran it. */
  state?: ClaimState;
}

export interface ClaimAllocationResult {
  signature: string;
  /** What the estimate said the chain would pay; the chain is the record. */
  expectedPayout: bigint;
}

/**
 * The `claim_marketing_v2` instruction with the composite hook's extras appended
 * for the vault → claimant_token transfer. The source owner is the MARKET PDA
 * (the vault's authority), which has no paper-hands row, so the hook passes
 * that half; the accounts are still required because Token-2022 invokes the
 * hook on every transfer of the mint and the launchpad forwards whatever
 * remaining accounts it got. Derived locally — the claimant's ATA may be
 * created inside the instruction (`init_if_needed`).
 */
export function buildClaimInstruction(a: {
  mint: PublicKey;
  claimant: PublicKey;
  tokenProgram: PublicKey;
  points: bigint;
  proof: Uint8Array[];
}): TransactionInstruction {
  const ix = ixClaim({
    mint: a.mint,
    claimant: a.claimant,
    tokenProgram: a.tokenProgram,
    points: a.points,
    proof: a.proof,
  });
  return appendGoldHookAccounts(ix, a.mint, deriveSigmaMarket(a.mint)[0], a.claimant);
}

/**
 * Claim the viewer's entitlement. Refuses BEFORE the wallet prompt when the
 * program would refuse, naming the gate. Returns the confirmed signature.
 */
export async function claimAllocation(args: ClaimAllocationArgs): Promise<ClaimAllocationResult> {
  const signer = readMarketingSigner();
  if (!signer) throw new MarketingNoWalletError();
  const claimant = new PublicKey(signer.address);
  const mint = new PublicKey(args.mint);
  const connection = marketingConnection();

  const state = args.state ?? (await readClaimState(connection, mint, claimant));
  if (!state) {
    throw new MarketingTxError({
      message: "This coin has no pre-launch marketing allocation on chain.",
      code: "NO_ALLOCATION",
    });
  }
  const points = BigInt(args.proof.points);
  // The proof's root rides along so a stale leaf is refused HERE, before the
  // wallet prompt, instead of as InvalidProof after a signed, fee-paying tx.
  const est = estimateClaimPayout(state, points, undefined, args.proof.root);
  if (est.gate !== "OK") throw new MarketingTxError({ message: describeClaimGate(est.gate), code: est.gate });

  const ix = buildClaimInstruction({
    mint,
    claimant,
    tokenProgram: state.tokenProgram,
    points,
    proof: args.proof.proof.map(proofHexToBytes),
  });
  // An explicit ceiling (CLAIM_COMPUTE_UNITS): the claim runs a Gold CPI and
  // a hooked transfer, and must not fail on the 200k default after the prompt.
  const signature = await sendMarketingTx(
    [ComputeBudgetProgram.setComputeUnitLimit({ units: CLAIM_COMPUTE_UNITS }), ix],
    signer.address
  );
  return { signature, expectedPayout: est.payout };
}

/* ── Settle ──────────────────────────────────────────────────────────── */

/**
 * The permissionless `settle_marketing`: BURNS the vault's whole remaining
 * balance once the window closed unmet, or the 7-day grace after a met
 * window has run out (MarketingSettleNotYetAllowed before; both paths burn —
 * O11, "no refund, no extension"). No hook accounts: a burn is not a
 * transfer. Returns null when no allocation exists for `mint`.
 */
export async function buildSettleInstruction(a: {
  connection: Connection;
  mint: PublicKey;
  tokenProgram: PublicKey;
}): Promise<TransactionInstruction | null> {
  const info = await a.connection.getAccountInfo(allocationPda(a.mint), "confirmed");
  if (!info) return null;
  const allocation = decodeAllocation(info.data);
  if (!allocation) {
    throw new MarketingTxError({ message: "Allocation account has an unexpected layout.", code: "BAD_ACCOUNT" });
  }
  return ixSettle({ mint: a.mint, tokenProgram: a.tokenProgram });
}
