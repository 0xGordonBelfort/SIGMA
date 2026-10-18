// The quote-asset registry — what a launch may be priced and traded against.
//
// ╔══════════════════════════════════════════════════════════════════════════╗
// ║  THIS FILE IS A SOURCE OF TRUTH, NOT A CONVENIENCE.                      ║
// ╚══════════════════════════════════════════════════════════════════════════╝
//
// ── WHY IT EXISTS BEFORE THE CURVE DOES ──
// docs/custom-pairs-plan.md §1.5 orders the registry ahead of the curve, and
// the reason is one immutable: `autoTriggerMarketCap` is a constructor argument
// on the Big Red vault, which `createLaunch` deploys INLINE, and the vault has
// no setter. A market created before the registry can supply the quote's
// decimals and valuation therefore carries a permanently wrong trigger — 1e12
// too large and the one-shot never arms; 1e12 too small and it fires at the
// thinnest depth the market will ever have. There is no correcting it after.
//
// ── THE TWO AXES, AND THE SECOND ONE HIDES BEHIND THE FIRST ──
//   DECIMALS   a 6-decimal quote needs raw values 1e12 apart from an 18-decimal
//              one. Mechanical — and `verification` below makes it RE-checkable
//              against the chain, not merely checked once.
//   VALUATION  an asset whose UNIT PRICE differs from the chain's native coin
//              needs different values EVEN AT MATCHING DECIMALS.
//              `verify-curve-parity` §2 proves quote-scale invariance for the
//              decimals axis and says nothing about this one.
//
// ⚠️ `initVirtualQuoteRaw` is the valuation axis and it is the most dangerous
// number in this file. If it is wrong for a row, every market launched against
// that row carries a permanently wrong Big Red trigger, and NO LATER GATE
// CATCHES IT, because a wrong number is perfectly self-consistent. Its only
// defence is that its INPUTS stay verifiable — which is why `verification` is
// structured data a machine can execute, not prose a human can skim.
//
// ── ENABLEMENT IS DERIVED, NOT DECLARED ──
// `enabled` is deliberately NOT a field. See `isEnabled()`.

/** Which launchpad a quote asset belongs to. Mirrors `FeeChain`: the two chains
 *  that run a Sigma curve, not every chain the app can price. */
export type QuoteChain = "solana" | "robinhood";

/** The class a creator picks, per the signed D2 decision (docs/custom-pairs.md
 *  §5.5): a creator chooses a CLASS and it resolves to that chain's entry. */
export type QuoteClass = "native" | "stable" | "equity";

/** Which token program owns the mint. `erc20` is the EVM answer and is not a
 *  Solana value — a type that excuses a wrong member stops meaning anything. */
export type TokenProgram = "native" | "spl-token" | "token-2022" | "erc20";

/**
 * Issuer capabilities that change what an AMM may assume.
 *
 * ⚠️ PRESENCE IS THE HAZARD, NOT THE CURRENT VALUE. `transferFeeConfig` at 0 bps
 * with a live authority is not "no fee" — it is "no fee until the issuer says
 * otherwise", and the curve would then credit what it ASKED for rather than what
 * ARRIVED. Every flag is a capability an issuer holds, not a state it is in.
 */
export type QuoteHazard =
  | "permanent-delegate"
  | "pausable"
  | "freezable"
  | "transfer-fee"
  | "transfer-hook"
  | "scaled-ui-amount"
  | "mintable";

/** What each hazard actually does, printed by the gate's summary so the
 *  consequence is on screen rather than in a reader's head. */
export const HAZARD_CONSEQUENCE: Record<QuoteHazard, string> = {
  "permanent-delegate":
    "issuer can move or burn from a pool vault with no signature from it",
  pausable: "issuer can make every transfer revert — sells included",
  freezable: "issuer can freeze an individual account, including a pool vault",
  "transfer-fee":
    "a fee exists or can be switched on; fee-on-transfer desyncs stored reserves",
  "transfer-hook":
    "a hook is armed; if one is installed later every swap begins failing",
  "scaled-ui-amount":
    "displayed = raw x multiplier; raw is safe, every derived display figure is not",
  mintable: "supply can still grow",
};

/**
 * How a verified number can be CHECKED AGAIN. Structured so the gate can run it
 * (`--online`) rather than trusting a sentence that ages silently.
 */
export type Verification =
  | {
      readonly method: "solana-rpc";
      readonly mint: string;
      /** Probe keys the gate knows how to evaluate, and their expected values. */
      readonly expect: Readonly<Record<string, string | number>>;
      readonly checkedOn: string;
    }
  | {
      readonly method: "repo-constant";
      readonly file: string;
      readonly symbol: string;
      readonly checkedOn: string;
    }
  | {
      /** Written by scripts/pull-pyth-calibrations.ts. The feed id is the
       *  asset's IDENTITY — never its ticker, which is not unique (resolvers.ts
       *  records two rows symbolled "SOL" at $0.0000002886 and $101.73, neither
       *  of them Solana). `priceUsd` is the reading the calibration was derived
       *  from, recorded so a future reader can re-run the rule and get the same
       *  number rather than having to trust it. */
      readonly method: "pyth-hermes";
      readonly feedId: string;
      readonly priceUsd: number;
      readonly checkedOn: string;
    }
  | {
      readonly method: "ledger-registry";
      /** Already verified on chain by src/lib/ledger/assets.ts, whose deposit
       *  watcher asserts decimals() at boot and refuses to start on a mismatch. */
      readonly chainKey: string;
      readonly checkedOn: string;
    };

export type QuoteAsset = {
  readonly key: string;
  readonly chain: QuoteChain;
  readonly class: QuoteClass;
  readonly symbol: string;
  /** Solana mint, EVM contract address (lowercase), or null for the chain's
   *  native coin. Null is the registry's `Pubkey::default()` / `address(0)`. */
  readonly address: string | null;
  /** VERIFIED. A wrong value does not throw — it multiplies or divides by a
   *  power of ten. `verification` is how it STAYS verified. */
  readonly decimals: number;
  readonly tokenProgram: TokenProgram;
  readonly hazards: readonly QuoteHazard[];
  /** ⚠️ THE VALUATION AXIS. Null means uncalibrated, which blocks enablement. */
  readonly initVirtualQuoteRaw: bigint | null;
  readonly minBuyQuoteRaw: bigint | null;
  /** Null means no USD feed exists — under the fail-closed rule the market is
   *  unpriceable rather than mispriced, which blocks enablement. */
  readonly usdFeed: string | null;
  readonly verification: Verification;
  readonly note?: string;
};

/**
 * ⚠️ WHAT THE PRODUCT MAY OFFER TODAY. Enablement is derived from this table, so
 * flipping a flag is a claim about DEPLOYED CODE AND THE CLIENT, not an intention.
 *
 * ⚠️ CORRECTED 2026-10-17 (pre-launch marketing, the liquidity-pair step). This
 * block used to say `nonNative` is false because "there is no quote vault of any
 * kind" and "Solana's curve holds lamports on the Market PDA". That stopped being
 * true on Solana: the launchpad build on devnet since 2026-10-16 (f294aa37, the
 * commit scripts/deployed-program-fingerprints.json records) carries
 * `QuoteConfig` ["quote", mint], the curve's ["quote_vault", mint], Big Red's
 * ["bigred_vault", mint], `init_quote_config`, `buy_v2` / `sell_v2`, migrate's
 * quote branch into sigma-dex's `init_pool_quote`, and `execute_big_red`'s quote
 * pot. The picker's grey reason kept saying "no quote vault" for a release after
 * the vault existed — which is why the sentences now live once, in `PAIR_REASON`.
 *
 * `solana.nonNative` stays false for the CLIENT and ACCOUNTING halves, F216 and
 * F217 (items 2 and 3 below). Even with both closed, the program itself admits
 * only QUOTE_DECIMALS_SUPPORTED-decimal pair assets and refuses any mint carrying
 * a transfer-fee or transfer-hook extension — so USDC (6dp) and STRCx (8dp, hook)
 * stay refused until the scale round and Phase E, whatever this flag says.
 * EVM is unchanged: the curve takes `msg.value` and has no pair-asset path.
 *
 * ⚠️ `solana.nonNative` IS AN INTERLOCK, NOT A SWITCH. ITS REAL STATE IS THE
 *    CONJUNCTION OF THE GATES BELOW — READING THE BOOLEAN TELLS YOU ALMOST
 *    NOTHING.
 *
 * Four separate things must be true before it may be flipped, and each is
 * ENFORCED so that flipping early fails a build rather than shipping a defect.
 * Do not flip this and run the suite; run `npm run verify:all` and read these:
 *
 *   1. BOTH programs carry a quote vault — TRUE since f294aa37; the check stays
 *      as the guard against a rollback.
 *        scripts/verify-transport-claims.ts §1
 *   2. The Diamonds/payout path can tell a quote fill from a SOL one.
 *        §2c — TokenTrade.solLamports is a MIXED-UNIT column the moment this is
 *        true, and src/lib/points.ts mints from a sum of it. Tracked as F217
 *        (blocked on a schema marker).
 *   3. The web client can actually trade a quote pool.
 *        §2d — the DEX builders accept a DexQuoteLeg, but the hook must PASS
 *        one or every swap/add/remove reverts with QuoteVaultMissing. Tracked
 *        as F216.
 *   4. Every selectable addressed pair has a calibration AND a USD feed.
 *        scripts/verify-pump-pairs.ts (which guards BOTH arms of this flag —
 *        see its own note about a version that guarded only the false arm).
 *
 * NOT enforced, and the reason it is listed here anyway: F215. With this true, a
 * quote market's USD figures are WITHHELD by src/lib/launchpad/aggregateSweep.ts
 * and then coerced to 0 by /api/terminal/board, so the board shows $0.00. That is
 * a visible placeholder rather than a fabricated valuation, which is why it was
 * deliberately deferred — but it is a known consequence of flipping, not a
 * surprise, and it is the one item on this list a gate does not stop.
 *
 * The pattern to keep: an interlock belongs in a gate, not in a comment. This
 * comment is an INDEX of the gates, and it is the thing most likely to go stale —
 * if it disagrees with verify-transport-claims.ts, the gate is right.
 */
export const TRANSPORT_SUPPORT: Readonly<
  Record<QuoteChain, { readonly nonNative: boolean; readonly token2022: boolean }>
> = {
  // Phase I's PROGRAM half is deployed (above); `nonNative` flips when F216 and
  // F217 close. `token2022` flips with Phase E, which is now a DECISION, not
  // surgery: the quote path already types the mint and both vaults through the
  // token interface, and what refuses a Token-2022 pair asset is the
  // transfer-fee / transfer-hook check (`reject_hazardous_quote_mint`) plus the
  // undecided list of extensions to tolerate. (This comment said "the
  // Interface<TokenInterface> surgery across three programs" until 2026-10-17.)
  solana: { nonNative: false, token2022: false },
  // Plan Phase G flips `nonNative`. `token2022` has no meaning on EVM and no
  // EVM row asks for it.
  robinhood: { nonNative: false, token2022: false },
};

/**
 * SOL/USD used to express a 30-SOL curve scale in a DOLLAR-PEGGED quote.
 *
 * ⚠️ THIS IS FOUNDER POLICY, NOT A PRICE READ. Nothing fetches it and nothing
 * should: `initVirtualQuoteRaw` is written into an immutable constructor
 * argument, so a live price baked in at build time would be wrong by the next
 * block and wrong forever after. It is a chosen SCALE, declared once, and every
 * dollar-pegged calibration below is derived from it — change this line and the
 * derivation moves with it.
 *
 * Sourced rather than invented: scripts/evm/deploy-launchpad.ts:80 states
 * "MIN_BUY_LAMPORTS is 0.001 SOL — about $0.09", which is SOL = $90. That is
 * the only USD anchor recorded anywhere in this repo.
 *
 * ⚠️ IT APPLIES TO DOLLAR-PEGGED QUOTES ONLY. IT SAYS NOTHING ABOUT ETH.
 * An earlier version of this docblock claimed the repo contradicted itself —
 * that deploy-launchpad.ts's "worth 27x more" aside (ETH = $2430) disagreed
 * with the shipped `robinhood:native` calibration, which it read as implying
 * ETH = $1821. That was wrong, and wrong in the specific way this file warns
 * about: it converted one chain's virtual reserve into the other's to compare
 * them. The reserves are not conversions of each other and never were. 85 SOL
 * mirrors pump.fun; 4.2 ETH mirrors Pons. deploy-launchpad.ts says so in terms
 * — "the two numbers differ because the reference venues differ, not because
 * either was converted into the other" — and forbids the USD basis outright.
 * Dividing one by the other manufactures an exchange rate neither number
 * contains, which is how a comparison invents a contradiction out of two
 * correct values. The 27x aside is a spot-price observation sizing the MINIMUM
 * BUY, a genuinely USD-denominated parameter; it is not a curve claim.
 *
 * So this reference governs USDC and USDG — assets with no reference venue of
 * their own, whose scale has to come from somewhere — and nothing else.
 */
export const SOL_USD_POLICY_REFERENCE = 90;

/**
 * The ONLY pair-asset decimals the deployed Solana program admits.
 *
 * ⚠️ THIS MIRRORS RUST AND IS NOT THE SOURCE OF TRUTH.
 * `QUOTE_DECIMALS_SUPPORTED` in programs/sigma-launchpad/src/constants.rs is,
 * and `init_quote_config` require!s against it with
 * `LaunchpadError::QuoteScaleUnsupported`. The mirror exists so the pair picker
 * refuses the same assets the chain refuses instead of offering one the chain
 * rejects; scripts/verify-quote-registry.ts §10 fails if the two drift (this
 * said §9 until 2026-10-17 — that gate's sections were renumbered and §9 is the
 * probe-shape section).
 *
 * WHY 9 IS A RESTRICTION AND NOT A CHOICE: the program carries the curve's scale
 * as two lamport literals (INIT_VIRTUAL_SOL, GRADUATION_SOL_THRESHOLD). A quote
 * market reinterprets those same raw u64s as the pair asset's base units, so the
 * curve's shape survives and its absolute scale is silently SOL's 9 decimals. At
 * 9dp that is exact. At 6dp the graduation bar is 85,000 units where
 * `initVirtualQuoteRaw` x 85/30 calls for 7,650 — 11.11x. At 18dp it is ~0.
 *
 * Raising this is the sequenced SCALE round (a per-asset scale the program can
 * trust, which means an authority-written on-chain registry), not an edit here.
 */
export const QUOTE_DECIMALS_SUPPORTED = 9;

const CHAIN_LABEL: Readonly<Record<QuoteChain, string>> = {
  solana: "Solana",
  robinhood: "Robinhood",
};

/**
 * THE REASON SENTENCES — every "why can't this be the pair" the product says,
 * stated ONCE.
 *
 * `disabledReasons()` below and `availabilityForPair()`
 * (src/lib/launchpad/pairAvailability.ts) both read these, so the registry's
 * refusal, the picker's grey row and the composer's submit refusal are the same
 * words. Two copies of a reason is how one of them goes stale, and both copies
 * did: "the curve has no quote vault" outlived the vault by a release.
 *
 * Each is a claim about the DEPLOYED programs (launchpad f294aa37) and the web
 * client as they stood on 2026-10-17 — reword it here when the fact moves, never
 * at a call site. Fragments, lower-case, no full stop: callers join them
 * ("USDC can't be used as a pair asset: a; b.").
 *
 * ⚠️ PLAIN WORDS FOR THE CREATOR, REFERENCES FOR THE NEXT DEVELOPER. These
 * render on the picker's grey rows, so the sentences say what is true in words a
 * creator can use; the finding numbers, plan phases and gates that keep them
 * true sit in the comment beside each one. (F216/F217 live on /audit, which is
 * dev-only — a code in the sentence would point a creator at nothing.)
 */
export const PAIR_REASON: {
  /** `TRANSPORT_SUPPORT[chain].nonNative` is false. */
  readonly pairsOff: Readonly<Record<QuoteChain, string>>;
  /** `TRANSPORT_SUPPORT.solana.token2022` is false. */
  readonly token2022: string;
  /** A Solana pair asset whose decimals the launchpad's require! refuses. */
  readonly scale: (decimals: number) => string;
  /** A Solana pair asset whose recorded extensions the launchpad refuses outright. */
  readonly refusedExtension: (hazards: readonly ("transfer-fee" | "transfer-hook")[]) => string;
  readonly noCalibration: string;
  readonly noFeed: string;
  /** A catalogue row the hand-curated registry does not know. */
  readonly notInRegistry: string;
  /** A row offered on a chain it does not belong to. */
  readonly wrongChain: (assetChain: QuoteChain, launchChain: QuoteChain) => string;
} = {
  pairsOff: {
    // ⚠️ READ BEFORE FLIPPING `solana.nonNative` ON THE STRENGTH OF "THE VAULT
    //    EXISTS". It does (TRANSPORT_SUPPORT's docblock); this sentence is NOT
    //    "no quote vault" any more. What is missing is the client and the
    //    accounting:
    //      • src/ builds no `init_quote_config`, `buy_v2` or `sell_v2`, and the
    //        DEX hook passes no DexQuoteLeg, so every pair-pool swap after
    //        graduation reverts — F216, scripts/verify-transport-claims.ts §2d;
    //      • trade accounting values every fill at the SOL rate and Diamonds mint
    //        from that sum — F217, the same gate's §2c.
    //    Both arm the moment the flag flips.
    solana:
      "pair markets aren't switched on yet — Sigma's app can't trade a pair market, and its trade accounting only counts SOL",
    // The EVM curve takes `msg.value`; there is no pair-asset path at all
    // (plan Phase G, docs/custom-pairs-plan.md).
    robinhood: "Robinhood's curve takes only ETH — it can't hold a pair asset yet",
  },
  // Not "every Sigma program binds the legacy SPL token program" (true until
  // Phase I, stale since): the quote path takes the token interface. What
  // refuses is `reject_hazardous_quote_mint` in the launchpad and
  // `reject_hazardous_mint_extensions` in sigma-dex — both refuse a transfer fee
  // and a transfer hook — and the tolerated-extension list nobody has decided
  // (plan Phase E, docs/custom-pairs-plan.md §1.2 item 12).
  token2022:
    "Token-2022 pair assets aren't admitted yet — Sigma's programs refuse any mint with a transfer fee or transfer hook, and which other Token-2022 extensions to accept is still undecided",
  // `init_quote_config` require!s `quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED`
  // (QuoteScaleUnsupported) — see QUOTE_DECIMALS_SUPPORTED above for why. Lifted
  // only by the scale round (pre-launch marketing §5 item 7, a founder redeploy).
  scale: (decimals) =>
    `the launchpad only admits ${QUOTE_DECIMALS_SUPPORTED}-decimal pair assets and this one has ${decimals} — Sigma can't scale a curve to it yet`,
  // Independent of every flag: `reject_hazardous_quote_mint` refuses on the
  // extension's PRESENCE (an inert hook included), so flipping `token2022`
  // would not admit this mint.
  refusedExtension: (hazards) =>
    `the launchpad refuses this mint outright — it carries ${hazards
      .map((h) => (h === "transfer-fee" ? "a transfer fee" : "a transfer hook"))
      .join(" and ")}`,
  noCalibration: "no curve calibration yet — this asset's curve scale is unset",
  noFeed: "no USD price feed yet — a market in it couldn't be priced",
  notInRegistry:
    "not calibrated — listed for pairing, but Sigma has no curve scale or USD price for it yet",
  wrongChain: (assetChain, launchChain) =>
    `this is a ${CHAIN_LABEL[assetChain]} asset — a ${CHAIN_LABEL[launchChain]} launch can't pair against it`,
};

/**
 * THE calibration rule, executable rather than described:
 *
 *     initVirtualQuoteRaw = 30 x (SOL_USD / asset_USD) x 10^decimals
 *
 * 30 is INIT_VIRTUAL_SOL, the shipped virtual reserve. Every dollar-basis row
 * derives from this one function so the scale cannot drift between rows, and a
 * hand-typed literal that disagrees with the rule fails verify-quote-registry.
 *
 * `assetUsdMicros` is the asset's USD price x 1e6, as an INTEGER. Micro-dollars
 * because a float basis reintroduces the rounding this repo already fixed once
 * in the EVM deploy script ("a float round-trip through parseEther is how a 4.2
 * becomes a 4.1999999999999996"), and because memecoin prices are small enough
 * that cents are not enough resolution.
 *
 * ⚠️ THIS IS A POLICY SCALE, NOT A PRICE READ, AND IT MUST STAY ONE.
 * Nothing here fetches anything. `initVirtualQuoteRaw` becomes an immutable
 * constructor argument, so a live price baked in at build time is wrong by the
 * next block and wrong forever after.
 *
 * ⚠️ AND IT DOES NOT APPLY TO A CHAIN'S NATIVE COIN.
 * `robinhood:native` is 4.2 ETH x 30/85 — a FIXED native reserve mirroring Pons
 * exactly as Solana's 30 mirrors pump.fun. The rule reproduces its shipped value
 * only by back-solving ETH = $1,821.43, i.e. by treating it as a USD target —
 * which scripts/evm/deploy-launchpad.ts forbids in terms ("IT IS NOT A USD
 * TARGET, AND MUST NOT BECOME ONE AGAIN") and which ddc87ccf locked. Native
 * reserves are fixed per chain and exempt; see verify-quote-registry.
 */
export function calibrationFor(assetUsdMicros: bigint, decimals: number): bigint {
  if (assetUsdMicros <= 0n) throw new Error("assetUsdMicros must be positive");
  return (
    (30n * BigInt(SOL_USD_POLICY_REFERENCE) * 10n ** BigInt(decimals) * 1_000_000n) /
    assetUsdMicros
  );
}

/** A dollar, in the micro-dollar integer basis `calibrationFor` takes. */
export const ONE_DOLLAR_MICROS = 1_000_000n;

/** 30 SOL — INIT_VIRTUAL_SOL — expressed in a $1-pegged quote's base units. */
const DOLLAR_PEGGED_30_SOL_RAW = calibrationFor(ONE_DOLLAR_MICROS, 6); // $2,700 at 6dp

export const QUOTE_ASSETS: readonly QuoteAsset[] = [
  // ── Solana ───────────────────────────────────────────────────────────────
  {
    // ⚠️ MUST MATCH pumpPairs.ts's key for this mint, not a prettier name.
    // `availabilityForPair` resolves this registry BY KEY
    // (`quoteAssetByKey(p.key)`), so a key the catalogue does not use makes
    // that lookup return null and silently skips this row's calibration and
    // feed checks. This read `solana:native` and the catalogue
    // reads `solana:sol`; SOL passed the picker anyway, but only because
    // `address === null` skips the branch that would have caught it.
    // verify-quote-registry §8 now matches the two BY ADDRESS and fails on drift.
    key: "solana:sol",
    chain: "solana",
    class: "native",
    symbol: "SOL",
    address: null,
    decimals: 9,
    tokenProgram: "native",
    hazards: [],
    initVirtualQuoteRaw: 30_000_000_000n, // 30 SOL — the shipped constant
    minBuyQuoteRaw: 1_000_000n,
    usdFeed: "oracle:sol-usd",
    verification: {
      method: "repo-constant",
      file: "programs/sigma-launchpad/src/constants.rs",
      symbol: "INIT_VIRTUAL_SOL",
      checkedOn: "2026-09-21",
    },
    note: "The status quo. Every existing Solana market is this row.",
  },
  {
    key: "solana:usdc",
    chain: "solana",
    class: "stable",
    symbol: "USDC",
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    tokenProgram: "spl-token",
    hazards: ["freezable", "mintable"],
    initVirtualQuoteRaw: DOLLAR_PEGGED_30_SOL_RAW, // $1-pegged: 30 SOL at SOL_USD_POLICY_REFERENCE
    minBuyQuoteRaw: null,
    usdFeed: "assumed-dollar",
    verification: {
      method: "solana-rpc",
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      expect: { decimals: 6, tokenProgram: "spl-token" },
      checkedOn: "2026-09-21",
    },
    note:
      "The signed Solana stable (docs/custom-pairs.md §5.6). Plain legacy SPL — " +
      "the LEAST hazardous quote on this chain by some distance.",
  },
  {
    key: "solana:usdg",
    chain: "solana",
    class: "stable",
    symbol: "USDG",
    address: "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH",
    decimals: 6,
    tokenProgram: "token-2022",
    hazards: [
      "permanent-delegate",
      "freezable",
      "transfer-fee",
      "transfer-hook",
      "mintable",
    ],
    initVirtualQuoteRaw: DOLLAR_PEGGED_30_SOL_RAW, // $1-pegged: 30 SOL at SOL_USD_POLICY_REFERENCE
    minBuyQuoteRaw: null,
    usdFeed: "assumed-dollar",
    verification: {
      method: "solana-rpc",
      mint: "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH",
      expect: {
        decimals: 6,
        tokenProgram: "token-2022",
        metadataSymbol: "USDG",
        // ⚠️ THE LOADED GUN, PINNED. 0 bps today with a live authority. If this
        // probe ever returns non-zero, every pool holding USDG is already
        // losing value on transfer and its stored reserve is already wrong.
        transferFeeBasisPoints: 0,
      },
      checkedOn: "2026-09-21",
    },
    note:
      "⚠️ NOT the same shape as Solana USDC: Token-2022 with a permanent delegate, " +
      "a transfer hook, and a SWITCHABLE transfer fee (0 bps now, authority " +
      "2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk). Recorded so the comparison " +
      "against USDC is on the record rather than in someone's memory. " +
      "⚠️ CORRECTED 2026-09-22: this line said \"an ARMED transfer hook\". It was " +
      "written before anyone read the extension's programId. Measured across all " +
      "68 hook-bearing mints in the catalogue, ZERO are armed — every programId is " +
      "the default pubkey, so no hook program runs on transfer. But no hook " +
      "AUTHORITY has been revoked either, so all 68 stay arm-able at will. Inert is " +
      "a state, not a guarantee; scripts/verify-pump-pairs.ts --online watches it. " +
      "That same authority key turns up again as PAXG's permanent delegate — one " +
      "counterparty, two assets, three powers.",
  },
  {
    key: "solana:strcx",
    chain: "solana",
    class: "equity",
    symbol: "STRCx",
    address: "Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH",
    decimals: 8,
    tokenProgram: "token-2022",
    hazards: [
      "permanent-delegate",
      "pausable",
      "freezable",
      "transfer-hook",
      "scaled-ui-amount",
      "mintable",
    ],
    initVirtualQuoteRaw: null,
    minBuyQuoteRaw: null,
    // ⚠️ Listed in Hermes, NOT posted on Solana — docs/custom-pairs-plan.md §0.2a.
    usdFeed: null,
    verification: {
      method: "solana-rpc",
      mint: "Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH",
      expect: { decimals: 8, tokenProgram: "token-2022" },
      checkedOn: "2026-09-21",
    },
    note:
      "The v1 equity flagship. ⚠️ DECIMALS ARE 8 — matching neither stable (6) nor " +
      "native (9). ⚠️ usdFeed is null and that is honest: neither Pyth feed for this " +
      "wrapper has a price account on Solana mainnet.",
  },

  // ── Robinhood Chain (EVM, 4663) ──────────────────────────────────────────
  {
    key: "robinhood:native",
    chain: "robinhood",
    class: "native",
    symbol: "ETH",
    address: null,
    decimals: 18,
    tokenProgram: "native",
    hazards: [],
    // ⚠️ VIRTUAL RESERVE FIXED AT 4.2 ETH; DO NOT REPRICE AGAINST SPOT.
    // 4.2 ETH graduation target * 30 / 85, exactly as SOL's 30 is 85 * 30 / 85.
    // NATIVE and founder-locked, mirroring Pons the way 85 SOL mirrors
    // pump.fun (scripts/evm/deploy-launchpad.ts). It is not a USD target and
    // must not become one: the curve is deterministic in the chain's own unit,
    // so where ETH trades is irrelevant to it. Do not divide this by SOL's 30
    // to infer an exchange rate — the two are independent reference points,
    // not conversions, and treating them as comparable is what produced the
    // false "the repo disagrees with itself" note corrected in this commit.
    initVirtualQuoteRaw: 1_482_352_941_176_470_588n,
    minBuyQuoteRaw: null,
    usdFeed: "oracle:eth-usd",
    verification: {
      method: "repo-constant",
      file: "scripts/evm/deploy-launchpad.ts",
      symbol: "GRADUATION_TARGET_WEI",
      checkedOn: "2026-09-21",
    },
    note:
      "minBuyQuoteRaw is null because it is not a constant: the deploy script " +
      "divides a USD minimum by a --eth-usd rate typed at the command line.",
  },
  {
    key: "robinhood:usdg",
    chain: "robinhood",
    class: "stable",
    symbol: "USDG",
    address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168",
    decimals: 6,
    tokenProgram: "erc20",
    hazards: ["freezable", "mintable"],
    initVirtualQuoteRaw: DOLLAR_PEGGED_30_SOL_RAW, // $1-pegged: 30 SOL at SOL_USD_POLICY_REFERENCE
    minBuyQuoteRaw: null,
    usdFeed: "assumed-dollar",
    verification: {
      method: "ledger-registry",
      chainKey: "robinhood",
      checkedOn: "2026-09-21",
    },
    note:
      "The signed EVM v1 stable. Paxos-issued, canonical:false in the ledger " +
      "registry — depeg risk independent of Circle.",
  },

  // ⚠️ NO EVM EQUITY ROW, AND THE ABSENCE IS THE DECISION. STRC does not exist
  // on 4663 and bridging either wrapper is unverified — see plan §0.1a.

  // ── GENERATED: BEGIN ─────────────────────────────────────────────────────
  // scripts/pull-pyth-calibrations.ts rewrites everything between these two
  // markers from Pyth Hermes. Empty until a key AND a populated PYTH_FEEDS map
  // exist — the map is a second required input, because a key does not tell
  // you which feed is APPLX and resolving by ticker is how you settle against
  // an impostor (see resolvers.ts).
  //
  // ⚠️ IN THIS FILE ON PURPOSE, NOT IN A GENERATED MODULE. This registry has
  // ZERO imports by design — it is a source of truth, and a source of truth
  // that imports a build artifact is two sources of truth with a load order.
  // Generated rows obey the same calibration rule as hand-written ones and are
  // checked by verify-quote-registry §3b identically; being generated buys a
  // row no exemption.
  //
  // Anything typed between these markers WILL BE OVERWRITTEN on the next pull.
  // ── GENERATED: END ───────────────────────────────────────────────────────
];

const byKey = new Map(QUOTE_ASSETS.map((a) => [a.key, a]));

/**
 * ⚠️ ENABLEMENT IS DERIVED, AND THAT IS THE POINT.
 *
 * An earlier draft made `enabled` a declared boolean with a gate asserting that
 * no Token-2022 row was true. That makes early enablement DETECTABLE but not
 * IMPOSSIBLE: someone flips the boolean, the gate goes red, and the pressure
 * lands on the gate rather than on the missing program work.
 *
 * Deriving it inverts that. To enable a Token-2022 quote you must first flip
 * `TRANSPORT_SUPPORT[chain].token2022` — a claim about deployed code — and that
 * flip enables NOTHING on its own, because the calibration and feed
 * preconditions still hold. There is no single edit that turns a market on.
 *
 * ⚠️ AND THE PROGRAM'S OWN REFUSALS ARE HERE TOO (2026-10-17). The decimals
 * require! and the transfer-fee / transfer-hook refusal are facts about the
 * deployed launchpad that hold whatever `TRANSPORT_SUPPORT` says, so they are
 * stated for Solana pair assets independently of both flags. Before this the
 * scale reason lived only in the picker and the extension refusal nowhere —
 * USDC's admission error named the transport and not the 6 decimals the chain
 * would refuse it for. Adding a reason can only DISABLE, and nothing it touches
 * was enabled before (no Solana pair asset was). Order is the order a creator should read them in — the widest blocker first,
 * because the picker shows `reasons[0]` inline.
 */
export function disabledReasons(a: QuoteAsset): string[] {
  const out: string[] = [];
  const cap = TRANSPORT_SUPPORT[a.chain];
  const pairAsset = a.class !== "native";
  if (pairAsset && !cap.nonNative) out.push(PAIR_REASON.pairsOff[a.chain]);
  if (a.tokenProgram === "token-2022" && !cap.token2022) out.push(PAIR_REASON.token2022);
  if (a.chain === "solana" && pairAsset) {
    if (a.decimals !== QUOTE_DECIMALS_SUPPORTED) out.push(PAIR_REASON.scale(a.decimals));
    // The hazard list records the extension's PRESENCE, which is exactly what
    // `reject_hazardous_quote_mint` refuses on.
    const refused = (["transfer-fee", "transfer-hook"] as const).filter((h) => a.hazards.includes(h));
    if (refused.length > 0) out.push(PAIR_REASON.refusedExtension(refused));
  }
  if (a.initVirtualQuoteRaw === null) out.push(PAIR_REASON.noCalibration);
  if (a.usdFeed === null) out.push(PAIR_REASON.noFeed);
  return out;
}

export function isEnabled(a: QuoteAsset): boolean {
  return disabledReasons(a).length === 0;
}

export function quoteAssetsFor(chain: QuoteChain): readonly QuoteAsset[] {
  return QUOTE_ASSETS.filter((a) => a.chain === chain);
}

export function enabledQuoteAssets(chain: QuoteChain): readonly QuoteAsset[] {
  return quoteAssetsFor(chain).filter(isEnabled);
}

/** Resolve a CLASS to that chain's entry — the D2 mechanism. */
export function resolveQuoteClass(chain: QuoteChain, cls: QuoteClass): QuoteAsset | null {
  const matches = quoteAssetsFor(chain).filter((a) => a.class === cls);
  if (matches.length === 0) return null;
  const live = matches.filter(isEnabled);
  if (live.length === 1) return live[0];
  if (live.length > 1) {
    throw new Error(
      `quoteAssets: class "${cls}" on ${chain} resolves to ${live.length} enabled ` +
        `assets (${live.map((a) => a.key).join(", ")}). A class must name exactly one.`
    );
  }
  return null;
}

export function quoteAssetByKey(key: string): QuoteAsset | null {
  return byKey.get(key) ?? null;
}

/**
 * THE ADMISSION CHECK — the one question a creation path asks.
 *
 * Refuses rather than dropping: a creation flow that silently ignores an
 * unsupported quote is the `pairUsdc` defect (docs/custom-pairs.md §3), where a
 * live toggle wrote a flag no contract ever read.
 */
export function quoteAdmissionError(chain: QuoteChain, key: string): string | null {
  const a = byKey.get(key);
  if (!a) return `Unknown quote asset "${key}".`;
  if (a.chain !== chain) {
    return `${a.symbol} is a ${a.chain} quote asset and cannot be used on ${chain}.`;
  }
  const why = disabledReasons(a);
  if (why.length > 0) {
    return `${a.symbol} can't be used as a pair asset: ${why.join("; ")}.`;
  }
  return null;
}

export function needsToken2022Support(a: QuoteAsset): boolean {
  return a.tokenProgram === "token-2022";
}
