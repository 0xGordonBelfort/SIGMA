// The Robinhood launch, end to end — ONE sequence for every create surface.
//
// The Terminal composer (LaunchCreateInline) and the /create console
// (CreateConsole) both launch on Robinhood. This is the EVM twin of
// src/lib/solana/launchPipeline.ts's runFairLaunchPipeline: UI-free, typed
// inputs in, a step callback and an outcome out, so the two surfaces cannot
// drift on what a Robinhood launch sends or on what its record says.
//
//   1. the art     — both graphics are URLs before anything is signed (the
//                    record route requires both);
//   2. the create  — useEvmLaunch().createSplitLaunch: the split, the team
//                    wallet, the hour and Big Red in ONE transaction;
//   3. the record  — POST /api/launchpad/evm/record, the one body built here.
//
// ⚠️ AFTER STEP 2 THE MARKET EXISTS. Nothing past it throws: a record that did
// not land comes back as an `unrecorded` outcome carrying the token address,
// the sentence to show, and — only when re-posting the SAME body can clear it
// — the kept body. The caller holds that body and must refuse another create
// while it does: submitting again would deploy (and pay for) a SECOND market.
// Everything BEFORE the create throws, and nothing was sent.

import type { EvmBigRedTrigger } from "@/lib/evm/bigRedTrigger";
import type { EvmLaunchResult, EvmSplitLaunchArgs } from "@/lib/evm/useEvmLaunch";
import { NO_GOLD_HOUR, type LaunchSplitInput } from "@/lib/solana/launchSplit";

export type EvmLaunchPipelineStep = "uploading" | "deploying" | "deploying-gold" | "recording";

/** The busy line for a step — one wording for both surfaces. */
export function describeEvmLaunchStep(step: EvmLaunchPipelineStep): string {
  switch (step) {
    case "uploading":
      return "Uploading your artwork…";
    case "deploying":
      return "Deploying your market on Robinhood…";
    case "deploying-gold":
      return "Deploying your market and its Gold token on Robinhood…";
    case "recording":
      return "Recording your launch…";
  }
}

export interface EvmLaunchPipelineInput {
  name: string;
  /** Uppercased by the caller; the ERC-20's symbol and the row's ticker. */
  ticker: string;
  tagline: string;
  description: string;
  /** The two graphics: a File this pipeline uploads, or the URL of one a
   *  surface already uploaded as it was dropped (`imageUrl` / `bannerUrl`
   *  win when both are given). Both graphics are required. */
  image: File | null;
  banner: File | null;
  imageUrl?: string | null;
  bannerUrl?: string | null;
  /** 0–24. The CONTRACT stamps tradingStartsAt from it (× 3600 seconds) and
   *  refuses every swap before; the record carries the chain's own figure. */
  launchTimerHours: number;
  /** Whole bps summing to the GROSS 70-bps creator leg — locked at creation. */
  split: LaunchSplitInput;
  /** An 0x address; consulted only while `split.teamBps > 0`. */
  teamWallet: string | null;
  /** UTC 0–23; consulted only while `split.holdersBps > 0`. */
  goldHourUtc: number;
  /** Big Red. `buybackBps > 0` IS the arming: the curve deploys the vault in
   *  the create. `autoTrigger` is in the market's quote units (from
   *  evmBigRedTriggerRaw, null = manual); `targetMcapUsd` is the dollar
   *  figure the creator typed, kept for the row. */
  bigRed: {
    buybackBps: number;
    mode: "TARGET_MCAP" | "MANUAL";
    autoTrigger: EvmBigRedTrigger | null;
    targetMcapUsd: number | null;
  };
  /** The market's quote, as a `quoteAssets.ts` key — the key the trigger was
   *  converted for, the one the hook checks, and the one recorded. */
  quoteKey: string;
  chatEnabled: boolean;
  gated: boolean;
  /** Raw at the ERC-20's 18 decimals, as a decimal string; absent = any
   *  holder (and ignored by the route under No gate). */
  communityMinHoldRaw?: string;
  twitterUrl?: string;
  telegramUrl?: string;
  websiteUrl?: string;
  tokenizedAgent: boolean;
}

/** A market that is live but unrecorded, and the exact body that records it. */
export type PendingEvmRecord = { token: string; txHash: string; body: string };

export type EvmLaunchOutcome =
  | {
      status: "recorded";
      token: string;
      txHash: string;
      /** The 200 body's campaign verdict (§8.8). A missing key — the
       *  idempotent `alreadyRecorded` answer — or an unparseable body stays
       *  null = unknown; a caller must not read either as "registered". */
      marketing: { registered: boolean; reason?: string } | null;
    }
  | {
      status: "unrecorded";
      token: string;
      txHash: string;
      /** Whether re-posting the SAME body can clear the refusal. */
      retryable: boolean;
      /** The body to re-post; null when a retry would fail identically. */
      pending: PendingEvmRecord | null;
      /** The sentence to show — it names the address either way. */
      message: string;
    };

/** POST a Robinhood launch's record body. One definition for the first try
 *  and every retry, so a retry is the same request, byte for byte. */
function postEvmRecord(body: string): Promise<Response> {
  return fetch("/api/launchpad/evm/record", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body,
  });
}

/** Which record refusals a re-post of the SAME body can clear: RPC lag
 *  (the route's chain read trails the receipt), a server or network fault,
 *  an expired session, rate limiting. Everything else — TERMS_MISMATCH,
 *  CREATOR_MISMATCH, the team-wallet verdicts, INVALID_BODY — is decided
 *  by the body and the chain, so it fails identically every time. */
export function isTransientEvmRecordFailure(status: number, body: { error?: string } | null): boolean {
  if (status >= 500 || status === 401 || status === 429) return true;
  const code = body?.error;
  return code === "CHAIN_UNREACHABLE" || code === "NOT_A_SIGMA_MARKET";
}

export function evmRecordFailureMessage(
  token: string,
  body: { error?: string; message?: string } | null,
  retryable: boolean
): string {
  const reason = body?.message ? `: ${body.message}` : body?.error ? ` (${body.error})` : "";
  return retryable
    ? `Your market is live at ${token}, but Sigma could not record it${reason}. ` +
        `Nothing was charged again — use Retry recording below, and save that address.`
    : `Your market is live at ${token}, but Sigma refused to record it${reason}. ` +
        `Retrying the same record will not help, so there is no retry here — save that address.`;
}

/** Post `pending.body` and read the answer — the first try and every retry.
 *  Never throws: the market is live whatever this request does. */
async function recordEvmLaunch(pending: PendingEvmRecord): Promise<EvmLaunchOutcome> {
  const { token, txHash } = pending;
  let saved: Response;
  try {
    saved = await postEvmRecord(pending.body);
  } catch (netErr) {
    // Network fault on the record POST: the market is live and the same
    // body can still be recorded, so keep it for Retry recording.
    return {
      status: "unrecorded",
      token,
      txHash,
      retryable: true,
      pending,
      message: evmRecordFailureMessage(
        token,
        { message: netErr instanceof Error ? netErr.message : String(netErr) },
        true
      ),
    };
  }
  if (!saved.ok) {
    const body = (await saved.json().catch(() => null)) as { error?: string; message?: string } | null;
    // The market EXISTS on chain at this point. Say so, give the address,
    // and — when the refusal is the kind a retry can clear — keep the
    // body so "Retry recording" can re-post it. Telling a creator their
    // launch "failed" when it is live and taking trades would be the
    // worse error by far; offering a retry that fails the same way every
    // time is the next worst.
    const retryable = isTransientEvmRecordFailure(saved.status, body);
    return {
      status: "unrecorded",
      token,
      txHash,
      retryable,
      pending: retryable ? pending : null,
      message: evmRecordFailureMessage(token, body, retryable),
    };
  }
  const recorded = (await saved.json().catch(() => null)) as {
    marketing?: { registered: boolean; reason?: string } | null;
  } | null;
  return { status: "recorded", token, txHash, marketing: recorded?.marketing ?? null };
}

/** Re-post the kept record body for a market that is already live. A
 *  deterministic refusal comes back with `pending: null` — the retry loop
 *  ends, and with it the caller's block on a new create. */
export function retryEvmLaunchRecord(pending: PendingEvmRecord): Promise<EvmLaunchOutcome> {
  return recordEvmLaunch(pending);
}

async function uploadGraphic(file: File | null, what: string): Promise<string> {
  if (!file) throw new Error(`A ${what} is required.`);
  const form = new FormData();
  form.append("file", file);
  const r = await fetch("/api/launchpad/upload", { method: "POST", body: form });
  if (!r.ok) throw new Error(`${what} upload failed.`);
  const j = (await r.json()) as { publicUrl?: string };
  if (!j.publicUrl) throw new Error(`${what} upload returned no URL.`);
  return j.publicUrl;
}

/**
 * Run a Robinhood launch. `launcher` is `useEvmLaunch()` — the hook owns the
 * wallet, the pre-signing refusals (validateLaunchSplit against the creator's
 * own wallet, the quote, the curve's capabilities) and the send; it refuses
 * before signing while NEXT_PUBLIC_SIGMA_LAUNCHPAD_EVM is unset.
 *
 * Throws (an EvmLaunchError, or an Error from the upload) only while nothing
 * has been deployed. Once the create lands it RETURNS, recorded or not.
 */
export async function runEvmLaunchPipeline(
  input: EvmLaunchPipelineInput,
  launcher: { createSplitLaunch: (a: EvmSplitLaunchArgs) => Promise<EvmLaunchResult> },
  onStep?: (step: EvmLaunchPipelineStep) => void
): Promise<EvmLaunchOutcome> {
  const { split, bigRed } = input;

  // Upload the art FIRST. The record route requires both URLs, and a
  // market that is already on chain with no profile page to link is the
  // one outcome worth an extra round trip to avoid.
  onStep?.("uploading");
  const imageUrl = input.imageUrl || (await uploadGraphic(input.image, "main graphic"));
  const bannerUrl = input.bannerUrl || (await uploadGraphic(input.banner, "banner"));

  onStep?.(split.holdersBps > 0 ? "deploying-gold" : "deploying");
  // The timer, to the CONTRACT. It was previously sent only to the record
  // route, which stamped a launchOpensAt the chain knew nothing about — the
  // program was the authority on paper and the database was the authority in
  // fact. The contract now stamps tradingStartsAt and refuses every swap
  // before it; this is the value it stamps from.
  const delaySeconds = input.launchTimerHours * 3600;
  // ONE create since the pivot (§6.6): the split, the team wallet, the
  // hour and Big Red in the SAME transaction. The curve deploys the Gold
  // token when holders have a share (the plain token otherwise), writes
  // `splits[token]` once (no setter), deploys the Big Red vault when the
  // buyback share is non-zero and pins Market.bigRed. The team wallet
  // needs no second transaction — nothing can land apart from the launch.
  const teamWallet = split.teamBps > 0 ? input.teamWallet : null;
  const bigRedArmed = bigRed.buybackBps > 0;
  const res = await launcher.createSplitLaunch({
    name: input.name,
    symbol: input.ticker,
    delaySeconds,
    hourUtc: split.holdersBps > 0 ? input.goldHourUtc : NO_GOLD_HOUR,
    teamWallet: teamWallet as `0x${string}` | null,
    teamBps: split.teamBps,
    devBps: split.devBps,
    holdersBps: split.holdersBps,
    // In the MARKET'S quote units (wei on native ETH); null in Manual mode.
    // The hook refuses a trigger whose quote is not this market's.
    bigRed: { buybackBps: bigRed.buybackBps, autoTrigger: bigRed.autoTrigger },
    quoteKey: input.quoteKey,
  });

  onStep?.("recording");
  const body = JSON.stringify({
    chain: "robinhood",
    contractAddress: res.token,
    creatorAddress: res.creator,
    txHash: res.txHash,
    // The open time AS THE CHAIN COMPUTED IT, from the block the launch
    // landed in. The server used to derive its own from launchTimerHours and
    // Date.now(), which is a second answer to a question the contract had
    // already answered — and the two drift by however long the tx sat in the
    // mempool. The contract is the authority; this is it being read, not
    // re-derived.
    tradingStartsAt: res.tradingStartsAt,
    name: input.name,
    ticker: input.ticker,
    tagline: input.tagline,
    description: input.description,
    imageUrl,
    bannerUrl,
    launchTimerHours: input.launchTimerHours,
    // Always 0 here: pre-launch marketing is Solana-only for now and the
    // record route answers 400 MARKETING_SOLANA_ONLY to anything else. A
    // toggle left on from a Solana draft must not turn a successful
    // Robinhood launch into a failed record — so this is not an input.
    marketingAllocationBps: 0,
    // ── THE COMMUNITY CONTROLS AND THE SOCIALS, ON THIS CHAIN TOO (§3.2,
    // review spec#8). This body used to carry none of them, and the
    // route wrote a hardcoded 0 gate — so a Robinhood creator who turned
    // the chat off still got a chat, and one who picked No gate still
    // got a gate. The minimum hold is raw at the ERC-20's 18 decimals,
    // as a decimal string (BigInt math, never a Number).
    chatEnabled: input.chatEnabled,
    gated: input.gated,
    communityMinHoldRaw: input.communityMinHoldRaw,
    twitterUrl: input.twitterUrl || undefined,
    telegramUrl: input.telegramUrl || undefined,
    websiteUrl: input.websiteUrl || undefined,
    // ── THE SPLIT, as signed into createLaunchSplit (pivot §6.6) ──
    // The route re-validates the sum and the wallet rule through the
    // same `validateLaunchSplit` and reads `splits(token)` back, so
    // what is recorded is what was deployed.
    teamBps: split.teamBps,
    devBps: split.devBps,
    holdersBps: split.holdersBps,
    // The Golden Hour, only with a holders share — the chain holds
    // NO_GOLD_HOUR otherwise and the column stays null.
    goldHourUtc: split.holdersBps > 0 ? input.goldHourUtc : undefined,
    // Big Red: armed at creation, the curve deployed the vault.
    bigRedButton: bigRedArmed,
    // The USD target the creator typed; the chain holds its conversion
    // into the market's quote units at the rate of the signing moment.
    bigRedMode: bigRedArmed ? bigRed.mode : undefined,
    bigRedTargetMcapUsd:
      bigRedArmed && bigRed.mode === "TARGET_MCAP" && bigRed.targetMcapUsd != null ? bigRed.targetMcapUsd : undefined,
    bigRedBuybackBps: bigRedArmed ? bigRed.buybackBps : undefined,
    // Sent so the body shape is the same one the route reads for every chain.
    tokenizedAgent: input.tokenizedAgent,
    // The market's quote — the same key the trigger was converted for
    // and the hook checked (native ETH on the shared curve).
    quoteAssetKey: input.quoteKey,
    // The team wallet (`referralWallet` on the wire, F5). The route
    // re-runs the badge check before it persists this, exactly as the
    // Solana metadata route does — one rule, one implementation, both
    // chains.
    referralWallet: teamWallet ?? undefined,
  });
  return recordEvmLaunch({ token: res.token, txHash: res.txHash, body });
}
