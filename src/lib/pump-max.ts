// Pump.Max — token launchpad economics + server-side validation.
//
// One central place for the rules so the UI, the API, and the smart-contract
// glue all read the same numbers. If any of these change, change them HERE,
// not in the form labels or the API routes.
//
// This file is import-safe from both client AND server code — keep it free
// of `next/server`, `next/headers`, Prisma, etc. Pure data + pure functions.

import { z } from "zod";

/* ── Constants ─────────────────────────────────────────────────── */

export const PUMP_MAX = {
  /** Flat fee paid by the creator to spin up a launch. */
  CREATION_FEE_SOL: 0.1,

  /** Hard cap on how much SOL a single launch can raise. */
  MAX_RAISE_SOL: 60,

  /** Platform's flat SOL cut taken once a launch reaches max raise. */
  PLATFORM_FEE_SOL: 2,

  /** Share of token supply minted to the creator's revenue wallet. */
  CREATOR_SUPPLY_PCT: 5,

  /** Share of token supply minted to the platform treasury. */
  PLATFORM_SUPPLY_PCT: 2,

  /** Hard cap on how much SOL a single wallet can buy in. */
  MAX_BUY_PER_USER_SOL: 2,

  /**
   * "Never Down More" — the maximum drawdown a buyer can take from cost
   * basis before the bonding-curve protection kicks in and stops further
   * losses. Capped at 10%.
   */
  HAIRCUT_CAP_PCT: 10,

  /** Hard cap on ticker length, enforced both client- and server-side. */
  MAX_TICKER_LENGTH: 8,
} as const;

export type PumpMaxRevenueMode = "SOL" | "TOKENS";

/* ── Address validation ────────────────────────────────────────── */

/**
 * Loose Solana address validator. Real addresses are base58-encoded
 * 32-byte public keys (32–44 chars). We don't require an on-chain
 * lookup here — the API layer can do that when the Solana SDK is
 * wired in. This pattern catches obvious garbage (whitespace, '0',
 * 'O', 'I', 'l' which base58 forbids) without a network call.
 */
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(addr: string): boolean {
  return SOLANA_ADDRESS_RE.test(addr.trim());
}

const solanaAddressSchema = z
  .string()
  .trim()
  .refine(isValidSolanaAddress, {
    message:
      "Must be a valid base58 Solana address (32–44 chars, no 0/O/I/l).",
  });

/* ── Create-launch input ───────────────────────────────────────── */

export const CreatePumpMaxSchema = z.object({
  name: z.string().trim().min(1, "Pick a token name.").max(48),
  ticker: z
    .string()
    .trim()
    .min(1, "Pick a ticker.")
    .max(
      PUMP_MAX.MAX_TICKER_LENGTH,
      `Ticker must be at most ${PUMP_MAX.MAX_TICKER_LENGTH} characters.`
    )
    .regex(
      /^[A-Z0-9]+$/,
      "Ticker must be uppercase letters and numbers only."
    ),
  description: z.string().trim().min(1, "Add a description.").max(280),
  devWallet: solanaAddressSchema,
  revenueWallet: solanaAddressSchema,
  revenueMode: z.enum(["SOL", "TOKENS"]),
  imageUrl: z
    .string()
    .url("Upload a card image first.")
    .nullable()
    .refine((v): v is string => !!v, {
      message: "Upload a card image first.",
    }),
});

export type CreatePumpMaxInput = z.infer<typeof CreatePumpMaxSchema>;

/* ── Contribute input ──────────────────────────────────────────── */

export const ContributePumpMaxSchema = z.object({
  amountSol: z
    .number()
    .positive("Contribution must be positive.")
    .max(
      PUMP_MAX.MAX_BUY_PER_USER_SOL,
      `Max ${PUMP_MAX.MAX_BUY_PER_USER_SOL} SOL per wallet.`
    ),
  /** Buyer's wallet — required so the on-chain leg can quote a tx
   *  back to them. Validated as a Solana address. */
  buyerWallet: solanaAddressSchema,
});

export type ContributePumpMaxInput = z.infer<typeof ContributePumpMaxSchema>;

/* ── Helpers ───────────────────────────────────────────────────── */

/**
 * Returns the canonical economics dict that every API response can
 * include so the client always knows the rules at the time of the call
 * (these constants might shift between deploys; pinning them in the
 * response gives the buyer a clear contract).
 */
export function pumpMaxEconomics() {
  return {
    creationFeeSol: PUMP_MAX.CREATION_FEE_SOL,
    maxRaiseSol: PUMP_MAX.MAX_RAISE_SOL,
    platformFeeSol: PUMP_MAX.PLATFORM_FEE_SOL,
    creatorSupplyPct: PUMP_MAX.CREATOR_SUPPLY_PCT,
    platformSupplyPct: PUMP_MAX.PLATFORM_SUPPLY_PCT,
    maxBuyPerUserSol: PUMP_MAX.MAX_BUY_PER_USER_SOL,
    haircutCapPct: PUMP_MAX.HAIRCUT_CAP_PCT,
  };
}

/**
 * Validation-only check that a contribution is within the per-wallet cap.
 * Returns the clamped amount and any reason string if it had to be
 * adjusted. The API layer should call this AFTER summing the buyer's
 * existing contributions to this launch and pass `priorContribSol` so
 * the cap applies cumulatively, not per-transaction.
 */
export function validateContributeAmount(
  amountSol: number,
  priorContribSol = 0
): { ok: true; amountSol: number } | { ok: false; error: string } {
  if (!Number.isFinite(amountSol) || amountSol <= 0) {
    return { ok: false, error: "Contribution must be positive." };
  }
  const total = priorContribSol + amountSol;
  if (total > PUMP_MAX.MAX_BUY_PER_USER_SOL) {
    const remaining = Math.max(
      0,
      PUMP_MAX.MAX_BUY_PER_USER_SOL - priorContribSol
    );
    return {
      ok: false,
      error:
        remaining > 0
          ? `You can only contribute ${remaining.toFixed(2)} more SOL — wallet cap is ${PUMP_MAX.MAX_BUY_PER_USER_SOL} SOL.`
          : `Wallet cap reached — max ${PUMP_MAX.MAX_BUY_PER_USER_SOL} SOL per wallet.`,
    };
  }
  return { ok: true, amountSol };
}

/* ── createPumpMax ─────────────────────────────────────────────── */

export interface CreatePumpMaxResult {
  /** Server-stamped fields: id, creatorId, createdAt — these would be
   *  Prisma-assigned in the real implementation. We stub them here so
   *  the response shape is stable from day one. */
  launch: {
    id: string;
    creatorId: string;
    name: string;
    ticker: string;
    description: string;
    devWallet: string;
    revenueWallet: string;
    revenueMode: PumpMaxRevenueMode;
    imageUrl: string;
    createdAt: string;
  };
  economics: ReturnType<typeof pumpMaxEconomics>;
}

/**
 * Validate + shape a Pump.Max launch.
 *
 * What it does TODAY:
 *   - Re-validates the input via CreatePumpMaxSchema (defense in depth —
 *     the API route also parses with this schema).
 *   - Sanity checks: dev and revenue wallets must differ. (Allowing them
 *     to match would route the entire launch into one wallet, which
 *     defeats the point of the split.)
 *   - Returns a typed result the API can wrap in JSON.
 *
 * What it will ALSO do once the on-chain leg lands:
 *   - Take the {CREATION_FEE_SOL} SOL fee from `devWallet`.
 *   - Initialize a Pump.fun bonding-curve PDA for the new mint.
 *   - Write a Prisma `PumpMaxLaunch` row.
 *   - Notify followers via the existing fanout helpers.
 */
export function createPumpMax(
  input: CreatePumpMaxInput,
  ctx: { creatorId: string }
): CreatePumpMaxResult {
  // Defense in depth — the API route already parses, but this lets
  // server callers (background jobs, tests) reach createPumpMax with
  // a bare object and still get safety.
  const parsed = CreatePumpMaxSchema.parse(input);

  if (parsed.devWallet === parsed.revenueWallet) {
    // Can't represent this as a Zod error cleanly across two fields,
    // so we throw a typed error the API layer turns into a 400.
    throw new PumpMaxValidationError(
      "Developer and revenue wallets must be different."
    );
  }

  // Stub fields the on-chain + Prisma legs will eventually populate.
  // Using a deterministic `pm_<base36 timestamp>` id is enough for the
  // placeholder response — real ids will be Prisma cuid()s.
  const id = `pm_${Date.now().toString(36)}`;

  return {
    launch: {
      id,
      creatorId: ctx.creatorId,
      name: parsed.name,
      ticker: parsed.ticker,
      description: parsed.description,
      devWallet: parsed.devWallet,
      revenueWallet: parsed.revenueWallet,
      revenueMode: parsed.revenueMode,
      imageUrl: parsed.imageUrl,
      createdAt: new Date().toISOString(),
    },
    economics: pumpMaxEconomics(),
  };
}

/**
 * Domain validation errors that don't cleanly fit the Zod schema (cross-
 * field rules, on-chain prechecks, etc). The API layer catches this and
 * returns a 400 with the message.
 */
export class PumpMaxValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PumpMaxValidationError";
  }
}
