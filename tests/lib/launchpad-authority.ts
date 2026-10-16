/**
 * ONE deterministic `Config.authority` for the launchpad, shared by every
 * localnet suite.
 *
 * ── WHY A SHARED KEY AND NOT `Keypair.generate()` PER FILE ──
 * The launchpad `Config` is a singleton claimed by whichever suite's `before`
 * runs first (tests/big-red.ts's ROOT hook in a full run, alphabetical order
 * otherwise) and every other file reads whatever it finds. That was fine while
 * no spec needed to SIGN as `Config.authority` — until the marketing bolt-on:
 * `set_marketing_authority` is gated `has_one = authority` on that config
 * (programs/sigma-launchpad/src/marketing/mod.rs), and without it no snapshot
 * can be published and no claim, tax or settle spec can run. With a random key
 * per file, tests/marketing-bolt-on.ts could sign only when it ran ALONE.
 *
 * So every suite that may claim the singleton claims it with THIS key, and the
 * one suite that needs to sign as the authority signs with it too. Whoever
 * claimed first, the authority is the same key. Localnet only: the validator
 * is `--reset` on every run and this key is never used on devnet or mainnet,
 * where the founder's wallet holds the authority.
 *
 * This file lives under tests/ so mocha's `tests/**` glob loads it; it
 * declares no spec, so that is harmless, and it declares no ALL-CAPS numeric
 * const, so scripts/verify-test-constants.ts has nothing to classify here.
 */
import { Keypair } from "@solana/web3.js";
import { createHash } from "node:crypto";

export const LAUNCHPAD_CONFIG_AUTHORITY: Keypair = Keypair.fromSeed(
  createHash("sha256").update("sigma localnet: the launchpad Config.authority every suite shares").digest()
);
