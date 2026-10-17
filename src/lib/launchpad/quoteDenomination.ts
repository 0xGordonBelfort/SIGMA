// Is a market SOL-denominated or quote-denominated?
//
// ⚠️ THIS EXISTS BECAUSE THE ANSWER WAS ONCE INFERRED FROM "SOMETHING THREW".
// The graduation keeper probed for the market's QuoteConfig inside a
// `try { … } catch {}` whose comment read "No QuoteConfig => SOL-denominated".
// That is only true for ONE of the ways the block can throw. A transient RPC
// 429, a deserialize failure after a layout change, a blockhash expiry on a
// write that shared the try — every one of them landed in the same branch and
// the keeper then cranked the market as if it were paired against SOL.
//
// What that costs: `graduate` and `migrate` are then sent with null quote
// accounts, revert with QuoteVaultMismatch, and the operator sees an error
// naming an account the keeper never told them was in play — while the DRY RUN,
// which took a different code path, printed "QUOTE market". The two disagreed
// about what the market IS, and the disagreement was invisible.
//
// So the rule here, and the reason this is its own module rather than three
// lines inline: ONLY A DEFINITIVE ABSENCE MEANS SOL. Every other outcome
// propagates. A market whose denomination cannot be established is not a SOL
// market, it is a market the caller must not crank yet.
//
// Denomination is PROVENANCE — "which asset did this market take money in" —
// and a thrown error is not evidence about it either way. Tested by
// scripts/verify-keeper-quote-detection.ts, which is the only coverage
// graduation-keeper.ts has: it needs Prisma and an RPC, so it is not in the
// localnet suite and cannot be. Hence the seam.

/** Minimal PublicKey shape, so a test can drive this with plain fakes. */
export type KeyLike = { toBase58(): string };

/** What the on-chain QuoteConfig tells us, once decoded. */
export type QuoteConfigFields<K extends KeyLike = KeyLike> = {
  quoteMint: K;
  quoteTokenProgram: K;
};

export type Denomination<K extends KeyLike = KeyLike> =
  | { kind: "sol" }
  | { kind: "quote"; quoteMint: K; quoteTokenProgram: K };

export type ClassifyArgs<K extends KeyLike, A> = {
  /** ["quote", mint] on the launchpad. */
  quoteConfigPda: K;
  /**
   * Reads the account. MUST resolve `null` ONLY when the chain answered and the
   * account is absent, and MUST reject for anything else (transport failure,
   * timeout, rate limit). A reader that swallows its own errors into `null`
   * puts the bug back one layer down.
   */
  getAccountInfo: (key: K) => Promise<A | null>;
  /** Decodes the account. Throws on a layout mismatch — do not catch it here. */
  decodeQuoteConfig: (account: A) => QuoteConfigFields<K>;
};

/**
 * Classify a market's denomination, or throw.
 *
 * Returns `{kind:"sol"}` if and only if `getAccountInfo` resolved `null`.
 * Anything else — a rejected read, a decode that throws — propagates to the
 * caller unchanged. There is deliberately no catch in this function.
 */
export async function classifyMarketDenomination<K extends KeyLike, A>(
  args: ClassifyArgs<K, A>
): Promise<Denomination<K>> {
  const account = await args.getAccountInfo(args.quoteConfigPda);
  // The ONLY path to "sol": the chain answered, and there is nothing there.
  if (account === null) return { kind: "sol" };

  // Present. A decode failure here is a REAL problem — a QuoteConfig whose
  // layout this client cannot read means the keeper does not know what asset
  // the market holds, which is strictly worse than not cranking it. Let it fly.
  const fields = args.decodeQuoteConfig(account);
  return {
    kind: "quote",
    quoteMint: fields.quoteMint,
    quoteTokenProgram: fields.quoteTokenProgram,
  };
}
