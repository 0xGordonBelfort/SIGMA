// launchPipeline — orchestrates the full Fair Launch creation flow:
//
//   1. Claim a pre-grinded sigma-suffix mint from /api/mint/grinded
//   2. Upload the token graphic to S3 via /api/launchpad/upload
//   3. Call useSigma.createFairLaunch(mint, firstBuySol) to sign +
//      send the on-chain create tx
//   4. POST metadata to /api/launchpad/metadata WITH that signature,
//      which the route verifies on chain and writes the row LIVE
//
// CHAIN-FIRST (founder 2026-08-30). Steps 3 and 4 used to run the other way
// round, and that ordering was the defect: a closed wallet prompt left a
// PENDING TokenLaunch and a Community row with no mint on chain, publicly
// listed by /api/launchpad/live, with no compensating delete anywhere.
// Now the only way to lose is a token on chain with no DB row — which the
// indexer's MarketCreated handler already writes, so it self-heals.
//
// We split this out of the form component so:
//   • the form only knows about "give me a function to call on
//     submit" — it doesn't drag in @solana/web3.js
//   • each step is independently testable / mockable
//   • progress reporting via a `onStep` callback keeps the UI
//     fluid (the form's "Preparing launch…" copy can update to
//     reflect the actual current step)
//
// Every step throws a typed error on failure so the form's catch
// can render an actionable message ("S3 upload failed", "RPC
// rejected the tx", etc.).

import { Keypair } from "@solana/web3.js";
import type { UseSigmaApi } from "./useSigma";
import { TxError } from "./useSigma";
import { buildWhitelistRoot, toHex } from "@/lib/launchpad/merkleWhitelist";

export type LaunchPipelineStep =
  | "building-whitelist"
  | "claiming-mint"
  | "uploading-image"
  | "uploading-banner"
  | "writing-metadata"
  | "signing-tx"
  | "complete";

export interface LaunchPipelineInput {
  /** From FairLaunchCreateForm. */
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  /** Either a File (browser File object from the input) OR null
   *  when the user didn't upload one. We accept File so we can
   *  send multipart/form-data without re-encoding from base64. */
  image: File | null;
  /** Optional wide BANNER graphic (DexScreener-style profile hover).
   *  Image, GIF, or short MP4. Uploaded via the same media route as the
   *  image; null when the creator didn't add one. */
  banner: File | null;
  socials: {
    twitter?: string;
    telegram?: string;
    website?: string;
  };
  /** Atomic first-buy. 0 to skip. */
  firstBuySol: number;
  /** Discriminator — fair launches go through this same pipeline,
   *  Sigma Presales go through the PUMP_MAX branch (no first buy,
   *  no creation fee — create_launch charges nothing). PUMP_MAX is the enum value
   *  preserved across the frontend rebrand. */
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  /** Creator opted into Degen Mode. Persisted on the metadata row so
   *  the Degen cron can run the +1B mint / 24h trade / burn lifecycle.
   *  The on-chain create itself is unchanged until the program gains a
   *  Degen-aware path. */
  degenMode: boolean;
  /** Creator feature toggles from the Create New Coin cue cards.
   *  Persisted on the metadata row; each gates a mechanic we build
   *  separately. On-chain create is unchanged. */
  features: LaunchFeatureFlags;
  /** Big Red trigger config — present only when features.bigRedButton
   *  is true. Persisted so the buyback can fire later. */
  bigRed?: BigRedConfig;
  /** Whitelist-Only Bonding Curve config — present only when
   *  features.whitelistBondingCurve is true (Presale/PUMP_MAX only).
   *  Persisted so the buy gate + auto-graduate cron can read it. */
  whitelist?: WhitelistConfig;
  /** Tokenized Agent persona — present only when
   *  features.tokenizedAgent is true. Persisted on the metadata row at
   *  creation; launch metadata is frozen once the row leaves PENDING,
   *  so this write is the persona's only chance to survive. */
  agent?: AgentPersonaConfig;
  /** Community-chat gate: minimum hold to enter, in RAW base units (the
   *  launch's 6 decimals) as a decimal STRING — JSON can't carry BigInt.
   *  Undefined = open to any holder (schema default 0). */
  communityMinHoldRaw?: string;
  /** Launch timer in hours (0–24). >0 → the server stamps launchOpensAt
   *  and Sigma surfaces refuse buys until it passes (app-layer policy —
   *  the program has no time logic). 0/undefined = opens immediately. */
  launchTimerHours?: number;
}

export interface AgentPersonaConfig {
  name: string;
  personality: string;
  /** Freeform skills / instructions text (typed or .md upload). */
  skills: string;
  /** Share of agent revenue routed to buyback+burn, 0..100. */
  revenueSharePct: number;
}

export interface LaunchFeatureFlags {
  tokenizedAgent: boolean;
  cashback: boolean;
  pairUsdc: boolean;
  bigRedButton: boolean;
  goldenHour: boolean;
  /** Presale-only: gate bonding-curve buys to a creator-set @handle
   *  allowlist. */
  whitelistBondingCurve: boolean;
}

export interface WhitelistConfig {
  /** @handles (without leading @) allowed to buy on the curve. */
  handles: string[];
  /** Optional ISO date the creator wants the coin to graduate by, if
   *  earlier than the 30-day hard cap. Null = use the cap alone. */
  customGraduationAt: string | null;
}

export interface BigRedConfig {
  mode: "TARGET_MCAP" | "MANUAL";
  /** USD market cap that auto-fires the buyback (TARGET_MCAP mode).
   *  Null in MANUAL mode. */
  targetMcapUsd: number | null;
}

export interface LaunchPipelineResult {
  /** Non-null when the on-chain create SUCCEEDED but the metadata POST did
   *  not. The launch exists; its details will be filled in by the indexer. */
  metadataFailed?: string | null;
  mint: string;
  signature: string;
  imageUrl: string | null;
  bannerUrl: string | null;
}

/** Media kind a launch asset can be, as detected server-side by the upload
 *  route from the file's MIME type. Drives the stored *MediaType columns. */
export type LaunchMediaType = "image" | "gif" | "video";

/** Pipeline runner. Pass the `useSigma()` return value as the second
 *  argument — we can't construct a hook here (this isn't a React
 *  component) so the form is responsible for grabbing the hook
 *  value and passing it through. */
export async function runFairLaunchPipeline(
  input: LaunchPipelineInput,
  sigma: UseSigmaApi,
  onStep?: (step: LaunchPipelineStep) => void
): Promise<LaunchPipelineResult> {
  if (!sigma.ready || !sigma.walletAddress) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "NO_WALLET",
      message: "Wallet not connected. Connect your Sigma wallet first.",
    });
  }

  // ── Step 1: claim a grinded mint ──────────────────────────
  onStep?.("claiming-mint");
  const claim = await claimGrindedMint();
  // Decode the base64 secret into a Keypair. The on-chain create
  // ix requires the mint to sign so the program can initialize
  // the SPL Mint account; we hold the keypair locally and use it
  // to co-sign the transaction.
  let mintKeypair: Keypair;
  try {
    const bytes = base64ToBytes(claim.secretKey);
    if (bytes.length !== 64) {
      throw new Error(`expected 64-byte secret, got ${bytes.length}`);
    }
    mintKeypair = Keypair.fromSecretKey(bytes);
    if (mintKeypair.publicKey.toBase58() !== claim.publicKey) {
      throw new Error("decoded mint keypair pubkey doesn't match claim");
    }
  } catch (e) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "BAD_MINT_KEY",
      message: `Mint keypair invalid: ${(e as Error).message}`,
    });
  }
  const mintPubkey = mintKeypair.publicKey;

  // ── Step 2: media upload (token image, then optional banner) ──
  let imageUrl: string | null = null;
  let imageMediaType: LaunchMediaType | null = null;
  if (input.image) {
    onStep?.("uploading-image");
    const up = await uploadMedia(input.image, "uploading-image");
    imageUrl = up.url;
    imageMediaType = up.mediaType;
  }
  let bannerUrl: string | null = null;
  let bannerMediaType: LaunchMediaType | null = null;
  if (input.banner) {
    onStep?.("uploading-banner");
    const up = await uploadMedia(input.banner, "uploading-banner");
    bannerUrl = up.url;
    bannerMediaType = up.mediaType;
  }

  // ── Step 3: sign + send on-chain create ───────────────────
  // The FULL mint Keypair goes through (not just the pubkey): the
  // program's create_launch initializes the mint account, so the mint
  // must PARTIAL-SIGN the transaction (same as the e2e script's
  // `.signers([mintKp])`).
  //
  // LaunchMode mapping: FAIR_LAUNCH → FairLaunch. PUMP_MAX → PresaleWhitelist
  // when the creator supplied an allowlist, otherwise PresaleFixed. The
  // whitelist branch was a documented "follow-up" for months on the false
  // premise that the program had no allowlist check; it has had one all along
  // (lib.rs:255-262), so the root is now built and passed for real.
  let whitelistRoot: Uint8Array | null = null;
  // Persisted alongside the launch so the proof endpoint rebuilds the EXACT
  // leaf set that went into the on-chain root, which is immutable.
  let whitelistWallets: { handle: string; wallet: string }[] = [];
  if (input.kind === "PUMP_MAX" && input.whitelist?.handles?.length) {
    onStep?.("building-whitelist");
    const resolved = await resolveWhitelistWallets(input.whitelist.handles);
    // Refuse rather than silently shrink the allowlist. Signing a root that
    // omits people the creator listed is invisible until those buyers are
    // rejected on chain, and the root cannot be changed afterwards —
    // create_launch writes whitelist_root once and no instruction updates it.
    if (resolved.unresolved.length > 0) {
      throw new PipelineError({
        step: "building-whitelist",
        code: "WHITELIST_UNRESOLVED",
        message:
          `Couldn't find a wallet for: ${resolved.unresolved
            .map((u) => "@" + u.handle)
            .join(", ")}. Remove them or ask them to connect a wallet — the ` +
          `allowlist is fixed at creation and can't be edited later.`,
      });
    }
    whitelistRoot = await buildWhitelistRoot(resolved.wallets.map((w) => w.wallet));
    whitelistWallets = resolved.wallets;
  }

  onStep?.("signing-tx");
  // Typed rather than inferred: postMetadataOnce below closes over it, and an
  // implicit `any` from a `let` with no initialiser breaks that closure's
  // inference (TS7034).
  let result: { signature: string; mint: string; tradingStartsAt?: number | null };
  // ⚠️ THE TIMER GOES TO THE PROGRAM, IN SECONDS.
  // It used to reach only /api/launchpad/metadata, which stamped a
  // `launchOpensAt` the chain knew nothing about: the program was the
  // authority on paper and the database was the authority in fact, and the
  // only thing enforcing the creator's timer was a UI route any direct buy
  // ignored. `create_launch` now takes `delay_seconds` and every swap path
  // refuses until it elapses. Same fix E3 made on the EVM side, and
  // LaunchCreateInline passes `launchTimerHours * 3600` to both chains.
  const delaySeconds = Math.round((input.launchTimerHours ?? 0) * 3600);
  try {
    if (input.kind === "FAIR_LAUNCH") {
      result = await sigma.createFairLaunch(
        mintKeypair,
        input.firstBuySol,
        delaySeconds
      );
    } else {
      result = await sigma.createPumpMax(
        mintKeypair,
        whitelistRoot,
        delaySeconds
      );
    }
  } catch (e) {
    if (e instanceof TxError) {
      throw new PipelineError({
        step: "signing-tx",
        code: e.code,
        message: e.message,
        signature: e.signature,
      });
    }
    throw new PipelineError({
      step: "signing-tx",
      code: "UNKNOWN",
      message: (e as Error).message,
    });
  }

  // ── Step 4: metadata write, AFTER the chain confirmed ─────
  // CHAIN-FIRST (founder 2026-08-30). This POST used to run BEFORE the
  // signature, which meant a closed wallet prompt left a PENDING TokenLaunch
  // and a Community row with no mint on chain — publicly listed, with no
  // compensating delete anywhere in src/, forever.
  //
  // The signature rides along so the route can VERIFY the launch on chain and
  // write the row straight to LIVE. Templates: /api/predictions/escrow/markets
  // re-reads the Market PDA before persisting, and /api/dex/boosts reads the
  // payment off chain and prices it server-side.
  //
  // The failure direction is better but NOT self-healing, and the earlier
  // version of this comment overstated it. scripts/sigma-indexer.ts does write
  // a row from MarketCreated — but a PLACEHOLDER one (name "Token xxxxxxxx",
  // ticker "TOKEN", no createdById, no whitelist entries, whitelistBondingCurve
  // left false) and that script is a hand-run sidecar in none of vercel.json's
  // crons. So a lost metadata POST loses the name, art, links AND — for a
  // whitelist presale — the leaf set every buyer's proof is built from.
  // Hence the retry below, and hence the banner says to contact support rather
  // than claiming the details arrive on their own.
  //
  // RETRIED, following the in-repo template (src/lib/escrow/mirrorBet.ts:74-105,
  // which retries 3× with backoff after ITS on-chain leg lands). The stakes are
  // higher here than a missing display row: for a WHITELIST presale the
  // LaunchWhitelistEntry rows are written by this POST, and
  // /api/launchpad/whitelist/proof builds every buyer's proof from them. Lose
  // this write and the market has a whitelist_root on chain that nobody can
  // produce a proof against — an unbuyable launch, not merely an unlabelled one.
  let metadataFailed: string | null = null;
  const META_ATTEMPTS = 3;
  const META_BACKOFF_MS = 1200;
  for (let attempt = 0; attempt < META_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, META_BACKOFF_MS * attempt));
    }
    try {
      onStep?.("writing-metadata");
      await postMetadataOnce();
      metadataFailed = null;
      break;
    } catch (e) {
      metadataFailed =
        e instanceof PipelineError ? e.message : (e as Error).message;
      // Stop early only on rejections that a retry cannot change. This used to
      // test `code.startsWith("HTTP_4")`, which never matched: postMetadata
      // sets code to `body?.error ?? HTTP_${status}` and every 4xx this route
      // emits carries a semantic error string, so the HTTP_ form only appears
      // for a non-JSON body. The break was dead and every deterministic
      // rejection burned all three attempts.
      //
      // Listed explicitly rather than by status class.
      //
      // CREATE_TX_UNVERIFIED IS terminal now. It was excluded on the grounds
      // that the commonest cause was the node not seeing the signature yet —
      // but that case is no longer reported as a rejection at all: the
      // verifier returns RPC_ERROR:NOT_VISIBLE_YET and the route takes its
      // soft 200/PENDING path. Every remaining producer is deterministic
      // (BAD_MINT, TX_FAILED, MINT_DID_NOT_SIGN, PROGRAM_NOT_INVOKED,
      // WRONG_SIGNER, …), so retrying only burns backoff and rate-limit slots.
      const TERMINAL = new Set([
        "UNAUTHORIZED",
        "BAD_JSON",
        "VALIDATION_FAILED",
        "LAUNCH_LIVE",
        "MINT_CLAIMED_BY_OTHER",
        "MINT_NOT_CLAIMED",
        "CREATE_TX_UNVERIFIED",
      ]);
      if (e instanceof PipelineError && TERMINAL.has(e.code)) break;
    }
  }

  async function postMetadataOnce() {
    await postMetadata({
      mint: mintPubkey.toBase58(),
      kind: input.kind,
      name: input.name,
      ticker: input.ticker,
      tagline: input.tagline,
      description: input.description,
      imageUrl,
      imageMediaType,
      bannerUrl,
      bannerMediaType,
      twitterUrl: input.socials.twitter,
      telegramUrl: input.socials.telegram,
      websiteUrl: input.socials.website,
      degenMode: input.degenMode,
      features: input.features,
      bigRed: input.bigRed,
      whitelist: input.whitelist,
      agent: input.agent,
      communityMinHoldRaw: input.communityMinHoldRaw,
      launchTimerHours: input.launchTimerHours,
      // The open time AS THE CHAIN STAMPED IT. The route prefers this over its
      // own `Date.now() + hours` derivation — see /api/launchpad/metadata.
      tradingStartsAt: result.tradingStartsAt ?? undefined,
      createTxSig: result.signature,
      whitelistWallets,
      whitelistRoot: whitelistRoot ? toHex(whitelistRoot) : null,
    });
  }
  // A surviving failure is deliberately NOT rethrown: the coin is on chain and
  // the user's money has moved. Throwing would report a failed launch that
  // actually succeeded, and the retry it invites cannot re-create an `init`ed
  // mint. It is surfaced as `metadataFailed` instead.

  onStep?.("complete");
  return {
    mint: result.mint,
    signature: result.signature,
    imageUrl,
    bannerUrl,
    metadataFailed,
  };
}

/* ── Step implementations ────────────────────────────────────── */

async function claimGrindedMint(): Promise<{
  publicKey: string;
  secretKey: string;
}> {
  let res: Response;
  try {
    res = await fetch("/api/mint/grinded", {
      method: "POST",
      headers: { "content-type": "application/json" },
    });
  } catch (e) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "NETWORK",
      message: `Network error claiming mint: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "claiming-mint",
      code: body?.error ?? `HTTP_${res.status}`,
      message:
        body?.message ??
        `Mint pool returned ${res.status} ${res.statusText}`,
    });
  }
  const body = (await res.json()) as {
    publicKey?: string;
    secretKey?: string;
  };
  if (!body.publicKey || !body.secretKey) {
    throw new PipelineError({
      step: "claiming-mint",
      code: "BAD_RESPONSE",
      message: "Mint pool response missing publicKey or secretKey.",
    });
  }
  return { publicKey: body.publicKey, secretKey: body.secretKey };
}

async function uploadMedia(
  file: File,
  step: "uploading-image" | "uploading-banner"
): Promise<{ url: string; mediaType: LaunchMediaType }> {
  const what = step === "uploading-banner" ? "banner" : "image";
  const form = new FormData();
  form.append("file", file);
  let res: Response;
  try {
    res = await fetch("/api/launchpad/upload", {
      method: "POST",
      body: form,
    });
  } catch (e) {
    throw new PipelineError({
      step,
      code: "NETWORK",
      message: `Network error uploading ${what}: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step,
      code: body?.code ?? `HTTP_${res.status}`,
      message: body?.error ?? `${what} upload failed: ${res.statusText}`,
    });
  }
  const body = (await res.json()) as {
    publicUrl?: string;
    kind?: LaunchMediaType;
  };
  if (!body.publicUrl) {
    throw new PipelineError({
      step,
      code: "BAD_RESPONSE",
      message: `${what} upload response missing publicUrl.`,
    });
  }
  return { url: body.publicUrl, mediaType: body.kind ?? "image" };
}

interface MetadataPayload {
  /** The confirmed create_launch signature. Present on the chain-first path;
   *  the route verifies it on chain and writes the row LIVE instead of
   *  PENDING. Omitted → the route keeps its original PENDING behaviour. */
  createTxSig?: string;
  /** Resolved leaf set for a whitelist presale — frozen with the root. */
  whitelistWallets?: { handle: string; wallet: string }[];
  /** Hex of the 32-byte root actually signed into create_launch. */
  whitelistRoot?: string | null;
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description: string;
  imageUrl: string | null;
  imageMediaType: LaunchMediaType | null;
  bannerUrl: string | null;
  bannerMediaType: LaunchMediaType | null;
  twitterUrl?: string;
  telegramUrl?: string;
  websiteUrl?: string;
  degenMode: boolean;
  features: LaunchFeatureFlags;
  bigRed?: BigRedConfig;
  whitelist?: WhitelistConfig;
  agent?: AgentPersonaConfig;
  communityMinHoldRaw?: string;
  launchTimerHours?: number;
  /** `Market.trading_starts_at`, unix seconds, as the PROGRAM stamped it.
   *  Omitted when the read-back failed, which the route must treat as unknown
   *  rather than re-derive from `launchTimerHours`. */
  tradingStartsAt?: number;
}

/** The EXACT wire shape POST /api/launchpad/metadata reads.
 *
 *  Every key is REQUIRED here (optionality is expressed with `| undefined`)
 *  so the body literal below must mention all of them. That is the point:
 *  three fields were once added to MetadataPayload and to the call site but
 *  not to the literal, and they were silently dropped — a literal with fewer
 *  keys than its typed parameter is still assignable, so tsc said nothing.
 *  With this type annotated on the literal, omitting a field is a build error. */
interface MetadataWire {
  mint: string;
  kind: "FAIR_LAUNCH" | "PUMP_MAX";
  name: string;
  ticker: string;
  tagline: string;
  description: string | undefined;
  imageUrl: string | undefined;
  imageMediaType: LaunchMediaType | undefined;
  bannerUrl: string | undefined;
  bannerMediaType: LaunchMediaType | undefined;
  twitterUrl: string | undefined;
  telegramUrl: string | undefined;
  websiteUrl: string | undefined;
  degenMode: boolean | undefined;
  tokenizedAgent: boolean | undefined;
  cashback: boolean | undefined;
  pairUsdc: boolean | undefined;
  bigRedButton: boolean | undefined;
  goldenHour: boolean | undefined;
  bigRedMode: string | undefined;
  bigRedTargetMcapUsd: number | undefined;
  whitelistBondingCurve: boolean | undefined;
  whitelistHandles: string[] | undefined;
  customGraduationAt: string | undefined;
  agentName: string | undefined;
  agentPersonality: string | undefined;
  agentSkills: string | undefined;
  agentRevenueSharePct: number | undefined;
  communityMinHoldRaw: string | undefined;
  launchTimerHours: number | undefined;
  /** `Market.trading_starts_at`, unix seconds, as the program stamped it. */
  tradingStartsAt: number | undefined;
  createTxSig: string | undefined;
  whitelistWallets: { handle: string; wallet: string }[] | undefined;
  whitelistRoot: string | undefined;
}

async function postMetadata(payload: MetadataPayload): Promise<void> {
  const wire: MetadataWire = {
        mint: payload.mint,
        kind: payload.kind,
        name: payload.name,
        ticker: payload.ticker,
        tagline: payload.tagline,
        description: payload.description || undefined,
        imageUrl: payload.imageUrl ?? undefined,
        imageMediaType: payload.imageMediaType ?? undefined,
        bannerUrl: payload.bannerUrl ?? undefined,
        bannerMediaType: payload.bannerMediaType ?? undefined,
        twitterUrl: payload.twitterUrl,
        telegramUrl: payload.telegramUrl,
        websiteUrl: payload.websiteUrl,
        degenMode: payload.degenMode,
        tokenizedAgent: payload.features.tokenizedAgent,
        cashback: payload.features.cashback,
        pairUsdc: payload.features.pairUsdc,
        bigRedButton: payload.features.bigRedButton,
        goldenHour: payload.features.goldenHour,
        bigRedMode: payload.bigRed?.mode,
        bigRedTargetMcapUsd: payload.bigRed?.targetMcapUsd ?? undefined,
        whitelistBondingCurve: payload.features.whitelistBondingCurve,
        whitelistHandles: payload.whitelist?.handles,
        customGraduationAt: payload.whitelist?.customGraduationAt ?? undefined,
        agentName: payload.agent?.name,
        agentPersonality: payload.agent?.personality,
        agentSkills: payload.agent?.skills,
        agentRevenueSharePct: payload.agent?.revenueSharePct,
        communityMinHoldRaw: payload.communityMinHoldRaw,
        launchTimerHours: payload.launchTimerHours,
        // ⚠️ AND THIS IS THE THIRD SITE THE NOTE BELOW IS ABOUT. `tradingStartsAt`
        // is declared on MetadataPayload and passed by the caller; without it
        // named HERE the fetch would drop it and the route would fall back to
        // its own Date.now() derivation — the exact hole this closes, reopened
        // by omission rather than by a decision.
        tradingStartsAt: payload.tradingStartsAt,
        // THESE WERE MISSING. MetadataPayload declared createTxSig /
        // whitelistWallets / whitelistRoot and the call site passed all three,
        // but this literal enumerates the body field by field and did not
        // include them — so they were dropped before the fetch and the route
        // never saw a signature. tsc cannot catch it: a literal with FEWER
        // keys than the typed parameter is still assignable.
        //
        // The effect was that chain-first verification silently did nothing
        // (chainVerified always false → every row still PENDING) and the
        // frozen whitelist set was never persisted. Adding a field to the type
        // and the caller is not enough here; this serializer is the third site.
    createTxSig: payload.createTxSig,
    whitelistWallets: payload.whitelistWallets,
    whitelistRoot: payload.whitelistRoot ?? undefined,
  };

  let res: Response;
  try {
    res = await fetch("/api/launchpad/metadata", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(wire),
    });
  } catch (e) {
    throw new PipelineError({
      step: "writing-metadata",
      code: "NETWORK",
      message: `Network error writing metadata: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "writing-metadata",
      code: body?.error ?? `HTTP_${res.status}`,
      message:
        body?.message ??
        (body?.issues
          ? `Validation failed: ${body.issues.join("; ")}`
          : `Metadata write failed: ${res.statusText}`),
    });
  }
}

/* ── Errors + helpers ────────────────────────────────────────── */

/** @handles → wallets, via the server (a client cannot read other users'
 *  addresses). Used only on the whitelist presale path. */
async function resolveWhitelistWallets(handles: string[]): Promise<{
  wallets: { handle: string; wallet: string }[];
  unresolved: { handle: string; reason: string }[];
}> {
  let res: Response;
  try {
    res = await fetch("/api/launchpad/whitelist/resolve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handles }),
    });
  } catch (e) {
    throw new PipelineError({
      step: "building-whitelist",
      code: "NETWORK",
      message: `Network error resolving the whitelist: ${(e as Error).message}`,
    });
  }
  if (!res.ok) {
    const body = await safeJson(res);
    throw new PipelineError({
      step: "building-whitelist",
      code: body?.error ?? `HTTP_${res.status}`,
      message: "Couldn't resolve the whitelist handles.",
    });
  }
  return (await res.json()) as {
    wallets: { handle: string; wallet: string }[];
    unresolved: { handle: string; reason: string }[];
  };
}

export class PipelineError extends Error {
  step: LaunchPipelineStep;
  code: string;
  signature?: string;
  constructor(opts: {
    step: LaunchPipelineStep;
    code: string;
    message: string;
    signature?: string;
  }) {
    super(opts.message);
    this.name = "PipelineError";
    this.step = opts.step;
    this.code = opts.code;
    this.signature = opts.signature;
  }
}

/** Optional shape that every error response from our launchpad APIs
 *  is allowed to use. Every field is optional because the route may
 *  return a partial body (e.g. just { error: "POOL_EMPTY" } with no
 *  message, or { issues: [...] } with no code). */
interface ApiErrorBody {
  error?: string;
  message?: string;
  code?: string;
  issues?: string[];
}

async function safeJson(res: Response): Promise<ApiErrorBody | null> {
  try {
    return (await res.json()) as ApiErrorBody;
  } catch {
    return null;
  }
}

function base64ToBytes(b64: string): Uint8Array {
  // atob is available in modern browsers and Node ≥16. We avoid
  // Buffer because the pipeline runs in the browser.
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ── User-facing step labels ─────────────────────────────────── */

export function describeStep(step: LaunchPipelineStep): string {
  switch (step) {
    case "claiming-mint":
      return "Reserving sigma mint…";
    case "uploading-image":
      return "Uploading token graphic…";
    case "uploading-banner":
      return "Uploading banner…";
    case "writing-metadata":
      return "Saving metadata…";
    case "building-whitelist":
      return "Building the allowlist…";
    case "signing-tx":
      return "Sign the on-chain create transaction…";
    case "complete":
      return "Launch confirmed on-chain.";
  }
}
