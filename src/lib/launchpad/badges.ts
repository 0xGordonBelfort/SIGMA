// The badge resolver — ONE pure function every token surface reads its glyphs
// from (docs/TOKEN_CONTRACTS_SPEC.md §6.1).
//
// ── WHY ONE RESOLVER ──
// Before this file, five surfaces each carried their own precedence ladder
// (goldenHour > bigRed > tokenizedAgent > the retired rebate kind) and the Terminal board
// HASHED three of the flags from the mint — so a token could wear a Golden
// Hour clock on the board, a Big Red target on its cue card, and nothing on
// its trading view. The flags are now REAL (read from the row), and the
// question "which glyph does this token wear" is answered here, once, so the
// surfaces cannot disagree.
//
// ── T4: THE VOCABULARY AFTER THE FEE-SPLIT PIVOT (2026-10-11) ──
// The creator leg is no longer routed to ONE of three kinds; every new launch
// DIVIDES it — team wallet / dev / holders, three whole-bps shares locked at
// creation (docs/fee-split-pivot-2026-10-11.md §6, T4). So the contract badge
// is one of exactly two things:
//   • `split`  — the row carries a split (`teamBps` / `devBps` / `holdersBps`
//                on its features, stamped from the TokenLaunch columns by
//                serializeForCard). ONE glyph for every split launch; the
//                popover prints the row's three shares (`splitBadgeInfo`), never
//                a typed percentage. A pre-pivot GOLD row (`gold` /
//                `goldenHour`) resolves here too, as the split it is on chain:
//                the WHOLE leg to holders — 0 / 0 / leg (`legacyGoldSplitFor`).
//                "Plain" for it would say the creator keeps the leg, which is
//                false for a Gold-hooked market.
//   • `bigRed` — Big Red is ARMED on the row. It redirects the DEV share only
//                (O3), and it is still the flagship, so it wins the slot over
//                `split` as a display tiebreak; the row's split is still
//                reported beside it in `TokenBadges.split`.
//   • `zeroCap` — a ZERO CAPITAL launch (docs/zero-capital-launch-2026-11-06.md
//                §8.1, 2026-11-06): the row carries `zeroCapGrant`, the
//                creator grant `create_launch_zerocap` minted into the
//                `sigma_zerocap` vault on top of the curve's billion — exactly
//                3% of curve + grant, 30,927,835.05… tokens (one constant; a
//                marketing bucket dilutes both).
//                It is STILL a split launch — same LaunchSplit, same routing,
//                same 1.30% — so the split is reported beside it exactly as it
//                is for Big Red, and a fee surface divides the leg the same
//                way. The glyph says the one thing the split glyph cannot: the
//                supply is 1.03B, not 1B, and the creator holds a locked 3%
//                of it. Tiebreak: bigRed > zeroCap > split — Big Red stays the
//                flagship and redirects money on every trade, which a trader
//                must see first; the grant is a one-time supply fact, which
//                matters more than the generic Split glyph because the split
//                is still printed in the popover while the supply would
//                otherwise be invisible.
//   • null     — a LEGACY row with neither: created before the pivot, no Gold,
//                no Big Red. Its creator keeps the leg and nothing is promised,
//                so it wears NO contract glyph (the dashboard's honest "Plain"
//                chip). The retired rebate kind is GONE: it was never deployed, and no row can
//                carry it any more.
//
// Marketing Allocation and Tokenized Agent are ORTHOGONAL to the contract —
// a Marketing allocation rides the same composite hook as the split's holders
// share (O1), and any launch can be agent-backed — so they are separate
// booleans, never a rung on the contract ladder where they would hide behind
// the glyph. The resolver passes them through unconditionally (§6.1) because
// the refusals live in the create form and the programs — a display helper
// that second-guessed them would hide a malformed row instead of showing it.
//
// ISOMORPHIC: imported by server routes, client components and the gate
// (scripts/verify-badges.ts). No React, no DOM — the glyph map is lucide
// component REFERENCES, which are plain functions until a surface renders one.

import {
  Bot,
  CandlestickChart,
  Gift,
  Megaphone,
  Split,
  Target,
  type LucideIcon,
} from "lucide-react";
import { isEquityQuote } from "@/lib/launchpad/quoteClass";
import {
  CURVE_SUPPLY_TOKENS,
  FINAL_SUPPLY_B_DISPLAY,
  GRANT_SHARE_COPY,
  GRANT_SHARE_OF_FINAL_PCT,
  GRANT_TOKENS_DISPLAY,
} from "@/lib/zerocap/constants";
import {
  TRADE_FEE_LABEL,
  bondingTierFor,
  creatorLegBpsFor,
  feeLabel,
  goldHourTradeFeeLabelFor,
  platformFeeLabelFor,
  splitCutsForTier,
  splitSummaryLabelFor,
  tierGoldHourTradeFeeLabel,
  tierTradeFeeLabel,
  type FeeTier,
  type LaunchSplitBps,
} from "@/lib/launchpad/fees";

/** The two chains that run a Sigma curve — the badge vocabulary, not every
 *  chain the app can price. Mirrors `FeeChain` (fees.ts) on purpose. */
export type BadgeChain = "solana" | "robinhood";

/** The contract badge after the pivot (T4): the Split glyph, Big Red when
 *  armed, or Zero Capital when the row carries a grant (2026-11-06). Nothing
 *  else is a kind. */
export type TokenContractBadge = "split" | "bigRed" | "zeroCap";

/** What a surface knows about a launch. Every flag is optional so the SAME
 *  input type serves a full `LaunchCardData.features` spread, a Terminal
 *  entry's features, and a fixture that sets two keys — an absent flag is
 *  false, which is the honest default for a row that never set it. */
export interface TokenBadgeInput {
  /** The locked split, in whole bps of the chain's creator leg — the three
   *  TokenLaunch columns, stamped by serializeForCard. All three present ⇒
   *  the row is a split launch. Numbers, never booleans. */
  teamBps?: number | null;
  devBps?: number | null;
  holdersBps?: number | null;
  /** LEGACY Gold (pre-pivot: the whole creator leg to holders). Read as the
   *  split 0 / 0 / leg. New writes never set it — a new launch's holders share
   *  is `holdersBps`. */
  gold?: boolean;
  /** Legacy standalone Golden Hour card (TokenLaunch.goldenHour, read-only).
   *  Folded into the legacy Gold reading above. */
  goldenHour?: boolean;
  /** Big Red ARMED. The row's `bigRedButton` as stamped; the chain's
   *  `BigRedState.enabled` is the authority a dashboard reads live. */
  bigRed?: boolean;
  /** A MarketingCampaign relation is attached (Solana only by design). */
  marketing?: boolean;
  tokenizedAgent?: boolean;
  /** ZERO CAPITAL: the grant in base units off `TokenLaunch.zeroCapGrant` — a
   *  bigint from a Prisma row, a decimal string once it has crossed JSON
   *  (serializeForCard), null/absent for every standard launch. Any non-null
   *  value is the flag; the figure itself is printed by the popover. */
  zeroCapGrant?: bigint | string | null;
  /** Registry key of the paired asset (quoteAssets.ts), e.g. "solana:strcx".
   *  null/undefined = the chain's native coin. */
  quoteAssetKey?: string | null;
  chain: BadgeChain;
}

/** The resolved badge set a surface renders. `contract` is null for a LEGACY
 *  PLAIN launch — no split, no Gold, no Big Red; the creator keeps the leg —
 *  and a surface renders NO contract glyph for it. */
export interface TokenBadges {
  contract: TokenContractBadge | null;
  /** The split the row carries, or the legacy Gold reading (0 / 0 / leg), or
   *  null for a legacy plain row. Reported beside `contract` so a Big Red row
   *  still shows its shares, and so every fee surface divides the leg by the
   *  SAME figures the glyph's popover prints. */
  split: LaunchSplitBps | null;
  marketing: boolean;
  agent: boolean;
  /** The paired asset's registry class is `equity` — the ONE generic "STOCK"
   *  chip (not 190 symbols). */
  stockPair: boolean;
  chain: BadgeChain;
}

/** The split a row carries, read off its features: all three bps present and
 *  numeric. Null when any is absent — a row written before the columns, or a
 *  fixture that set none. Exported so a fee surface reads the SAME figures the
 *  resolver does rather than re-deriving them from the raw row. */
export function splitFromFeatures(
  f: Pick<TokenBadgeInput, "teamBps" | "devBps" | "holdersBps"> | null | undefined
): LaunchSplitBps | null {
  if (!f) return null;
  const { teamBps, devBps, holdersBps } = f;
  if (typeof teamBps !== "number" || typeof devBps !== "number" || typeof holdersBps !== "number") return null;
  return { teamBps, devBps, holdersBps };
}

/** What a PRE-PIVOT Gold market is, stated as a split: the whole creator leg
 *  to holders, nothing to a team wallet, nothing to the dev — exactly how the
 *  deployed `create_launch_gold` market routes its leg on chain (the legacy
 *  path `find_gold_route` takes when there is no `LaunchSplit`). */
export function legacyGoldSplitFor(chain: BadgeChain): LaunchSplitBps {
  return { teamBps: 0, devBps: 0, holdersBps: creatorLegBpsFor(chain) };
}

/** The Zero Capital grant a row carries, as a bigint, or null — for the
 *  resolver's flag and the popover's figure. Accepts the bigint a Prisma row
 *  holds and the digit string it becomes on the wire; anything else (an empty
 *  string, a non-digit, undefined) is "no grant", because a surface must
 *  never wear the glyph on a value it cannot print. */
export function zeroCapGrantFromFeatures(
  f: Pick<TokenBadgeInput, "zeroCapGrant"> | null | undefined
): bigint | null {
  const v = f?.zeroCapGrant;
  if (typeof v === "bigint") return v > 0n ? v : null;
  if (typeof v === "string" && /^\d+$/.test(v)) {
    const b = BigInt(v);
    return b > 0n ? b : null;
  }
  return null;
}

/**
 * The rule: `bigRed` if armed, else `zeroCap` if the row carries a grant,
 * else `split` if the row carries a split OR is a legacy Gold row (read as
 * 0 / 0 / leg), else null (a legacy plain row — no contract glyph). Big Red
 * wins the slot as a DISPLAY tiebreak: it is the flagship, it redirects the
 * dev share and the row's split is still reported in `split` beside it. Zero
 * Capital outranks the plain Split glyph for the same reason Big Red does —
 * the split is still reported beside it, so nothing is hidden, while the
 * 1.03B supply and the creator's locked grant would be invisible under a
 * Split glyph. There is no fallthrough to a kind: a legacy row that names
 * nothing is reported as none, because any glyph would promise a redirect, a
 * reflection or a buyback the chain never pays for it.
 */
export function resolveTokenBadges(input: TokenBadgeInput): TokenBadges {
  const split =
    splitFromFeatures(input) ??
    (input.gold || input.goldenHour ? legacyGoldSplitFor(input.chain) : null);
  const zeroCap = zeroCapGrantFromFeatures(input) !== null;
  const contract: TokenContractBadge | null = input.bigRed
    ? "bigRed"
    : zeroCap
      ? "zeroCap"
      : split
        ? "split"
        : null;
  return {
    contract,
    split,
    marketing: Boolean(input.marketing),
    agent: Boolean(input.tokenizedAgent),
    stockPair: isEquityQuote(input.quoteAssetKey),
    chain: input.chain,
  };
}

/** Narrow any chain string a launch or row may carry to the badge
 *  vocabulary. Every Sigma launch is Solana or Robinhood; a Base/BNB string
 *  can only arrive on an EXTERNAL DexScreener pair, and for those the chain
 *  pill renders nothing (ChainPill.tsx) — this helper is for Sigma launches,
 *  where "robinhood" is the only non-Solana answer. */
export function badgeChainFrom(chain?: string | null): BadgeChain {
  return chain === "robinhood" ? "robinhood" : "solana";
}

/** The chains an EXTERNAL DexScreener pair can carry — every chain the board
 *  lists that is not a Sigma curve. A token on one of these has no Sigma mint,
 *  no creator leg and NO chain pill: the DEX row's far-left plate says where it
 *  trades (dexScreenerData.ts DEX_CHAIN_META) and ChainPill has marks only for
 *  the two Sigma chains by spec (§6.1). Solana is never external — a chainless
 *  fixture is a Sigma row (badgeChainFrom). The ONE list: the cue-card adapter
 *  used to keep its own copy that knew only Base and BNB, so an Ethereum pair
 *  was "not external" and drew a Solana pill (2026-10-11, Pepe on Ethereum). */
export function isExternalPairChain(chain?: string | null): boolean {
  return chain === "base" || chain === "bnb" || chain === "ethereum" || chain === "hyperevm";
}

/** What the chain PILL on a token graphic shows for a launch's chain: nothing
 *  for an external pair (the plate already says where it trades, and a Solana
 *  pill on an Ethereum token is a lie), the badge chain otherwise. Every pill
 *  mount on a launch (TokenTradingView, TerminalTokenRow, the cue-card adapter)
 *  goes through this and never through badgeChainFrom directly — that helper's
 *  Solana fallback is a Sigma-launch answer, right only for a chainless fixture. */
export function chainPillFor(chain?: string | null): BadgeChain | undefined {
  return isExternalPairChain(chain) ? undefined : badgeChainFrom(chain);
}

/* ── The glyph set (spec §6.1) — the SAME icon + tone on every surface ───── */

export type BadgeTone = "green" | "gold" | "rose" | "blue" | "neutral";

export interface BadgeGlyph {
  icon: LucideIcon;
  label: string;
  tone: BadgeTone;
  /** Tailwind text colour for the bare-glyph treatment. */
  cls: string;
  /** rgba() glow behind a bare glyph (the board's drop-shadow idiom). */
  glow: string;
}

/** Split — lucide `Split` (one path dividing into branches: the leg into its
 *  three destinations), amber like the Gold vault the holders share lands in ·
 *  Big Red — `Target`, rose. The retired rebate kind's HandCoins and Gold's Coins left with
 *  their kinds. */
export const CONTRACT_GLYPHS: Record<TokenContractBadge, BadgeGlyph> = {
  split: {
    icon: Split,
    label: "Split",
    tone: "gold",
    cls: "text-amber-300",
    glow: "rgba(251,191,36,0.55)",
  },
  bigRed: {
    icon: Target,
    label: "Big Red",
    tone: "rose",
    cls: "text-rose-300",
    glow: "rgba(248,113,113,0.55)",
  },
  // Zero Capital — `Gift` (the creator is paid in tokens, not SOL), emerald so
  // it reads as neither the amber Split nor the rose Big Red. `green` is the
  // tone union's closest name; the Agent glyph shares the tone, not the icon.
  zeroCap: {
    icon: Gift,
    label: "Zero Capital",
    tone: "green",
    cls: "text-emerald-300",
    glow: "rgba(52,211,153,0.55)",
  },
};

/** The orthogonal badges: Marketing Megaphone blue · Agent Bot · STOCK
 *  candlestick.
 *
 *  The marketing label is "Pre-launch marketing" since the founder's
 *  2026-10-17 retitle (docs/pre-launch-marketing-2026-10-17.md §3.8; the key,
 *  `marketing`, is unchanged). The label is also the KEY the popover tables
 *  look the sentence up by — TerminalTokenRow's FEATURE_INFO and
 *  TokenTradingView key it as `[MARKETING_GLYPH.label]`, never the literal, so
 *  a retitle here can never leave a popover with no sentence
 *  (scripts/verify-badges.ts §6 pins the computed key). */
export const MARKETING_GLYPH: BadgeGlyph = {
  icon: Megaphone,
  label: "Pre-launch marketing",
  tone: "blue",
  cls: "text-sky-300",
  glow: "rgba(56,189,248,0.55)",
};

export const AGENT_GLYPH: BadgeGlyph = {
  icon: Bot,
  label: "Tokenized Agent",
  tone: "green",
  cls: "text-green-300",
  glow: "rgba(74,222,128,0.55)",
};

export const STOCK_GLYPH: BadgeGlyph = {
  icon: CandlestickChart,
  label: "Stock pair",
  tone: "neutral",
  cls: "text-ink-100",
  glow: "rgba(255,255,255,0.35)",
};

/**
 * Sigma's bonding-stage take in bps for a chain — the rule platformFeeLabelFor
 * (fees.ts) prints, in numbers. It is the HOUSE leg alone, on both chains.
 *
 * ⚠️ THIS USED TO ADD SOLANA'S REFERRAL LEG, and that premise is repealed. It
 * was true while the curve had nowhere to send the 10 bps and split_trade_fee
 * parked it in the treasury: Sigma took 60 under two names. The launch referral
 * (docs/TOKEN_CONTRACTS_SPEC.md §1.6) gave those 10 bps a real destination and
 * carved them OUT OF THE CREATOR, so the house leg is the honest 60 on its own.
 * Nothing in the creator leg — the legacy slice, or a split's three shares —
 * ever touches it. scripts/verify-badges.ts pins
 * `feeLabel(sigmaBpsFor(c)) === platformFeeLabelFor(c)` so this cannot drift
 * from the label the create form prints.
 */
function sigmaBpsFor(chain: BadgeChain): number {
  return bondingTierFor(chain).split.house;
}

/**
 * What a trade costs inside the Golden Hour. With the row's split: the total
 * less the HOLDERS share only (O4 — Gold waives what Gold receives; team and
 * dev are paid in the hour), so it depends on `holdersBps` and equals the full
 * total when holders is 0 (no hour). Without a split — a PRE-PIVOT Gold market
 * — the legacy whole-leg hour: the liquidity leg plus Sigma's take, "0.80%" on
 * Solana / "0.60%" on Robinhood. DERIVED from the tier table either way, never
 * typed, so verify-usd-surfaces §8a holds and a tier change re-prices it.
 */
export function goldHourFeeLabelFor(chain: BadgeChain, split?: LaunchSplitBps | null): string {
  if (split) return goldHourTradeFeeLabelFor(chain, split);
  const t = bondingTierFor(chain);
  return feeLabel(t.split.lp + sigmaBpsFor(chain));
}

/**
 * What each badge MEANS, in one sentence, for the hover popovers.
 *
 * ⚠️ MONEY CLAIMS. A popover on a trading row is where a trader decides what a
 * trade costs them, so every sentence here states where the creator leg goes
 * and that the total never changes. Never "on top": the creator's cut is one
 * leg OF the total, not an addition to it (spec §0.1). Every percentage is a
 * fees.ts label (TRADE_FEE_LABEL is 1.30% on both chains — verify:fees pins
 * the two tiers' totals equal), never a typed figure.
 *
 * `split` here is the GENERIC sentence — a Record of strings cannot read a
 * row. A surface that HAS the row prints `splitBadgeInfo(chain, split)`, which
 * puts the row's three shares in the sentence; `badgeInfoFor` picks between
 * the two.
 */
export const BADGE_INFO: Record<
  TokenContractBadge | "marketing" | "agent" | "stockPair",
  string
> = {
  split: `The creator fee is divided at creation between the team wallet, the dev and holders — three whole-bps shares, locked, no setter. Holders are paid through Gold; one hour a day their share is waived and the trader keeps it. The ${TRADE_FEE_LABEL} total never rises.`,
  bigRed:
    "The dev share of the creator fee funds a buyback pot: a buyback leg buys on the chart, then a liquidity leg thickens the pool, split between the two as the creator set it. Fires at a target market cap or by hand from the dashboard; the team and holders shares are paid as usual.",
  // Zero Capital (spec §8.1, F2; founder changes 2 and 3 of 2026-11-06).
  // Every figure is built from src/lib/zerocap/constants.ts — the grant is
  // exactly three percent of curve + grant (of the final supply only with no
  // marketing bucket; the badge is per launch kind, not per slider, so it
  // says what the constant is), never the superseded flat figure nor its
  // share — so this module types no number of its own (the badges gate
  // forbids a literal percentage here; the share is derived). The unlock is
  // a program fact
  // stamped on the grant, not a creator choice, so no dollar figure appears;
  // "held", not "reaches": the level must survive the stamped window.
  zeroCap: `The creator made no opening buy: ${GRANT_TOKENS_DISPLAY} tokens (${GRANT_SHARE_COPY} — exactly ${GRANT_SHARE_OF_FINAL_PCT.toFixed(0)}% of the curve's ${CURVE_SUPPLY_TOKENS / 1e9}B plus the grant; a marketing bucket dilutes both) were minted into a locked vault at creation — ${FINAL_SUPPLY_B_DISPLAY} in all with no bucket. The creator can claim them once the curve's market cap has held the unlock stamped on the grant for its window, or after graduation. The creator fee is split as on every launch; the ${TRADE_FEE_LABEL} total never rises.`,
  // Pre-launch marketing (retitled 2026-10-17). Mode-neutral on purpose: an
  // Open or Whitelist campaign pays the wallets that earned by posting, a
  // Founder-curated one pays the creator's fixed slices — and both settle
  // paths BURN what is left (fee-split pivot §6 O11), so nothing returns to
  // the creator.
  marketing:
    "Extra supply is minted into a vault and paid to the wallets that promote the token — shares earned by posting, or fixed slices the creator assigns. A farmed campaign that misses its wallet threshold in the window burns the whole allocation; anything unclaimed at the close burns too. Solana only.",
  agent:
    "Backed by an autonomous AI agent whose actions and revenue are tied on-chain to this token.",
  stockPair:
    "Paired against a tokenised stock: buyers pay the stock token and creator fees accrue in it.",
};

/** The Split popover for a ROW: its three shares, built from the split and
 *  never typed — "Creator fee split: team 0.10% · dev 0.20% · holders 0.20%
 *  — locked at creation. Inside the hour trading costs 1.10%; the 1.30% total
 *  never rises." The hour clause appears only when holders have a share.
 *
 *  TIER-AWARE (2026-11-16). The three shares are the split as CREATED, on the
 *  bonding leg — that is what was locked. The hour's price and the total are
 *  what a trade costs NOW, so a surface that knows the tier the coin trades
 *  at passes it. On a pool whose total differs from the bonding one (past the
 *  cliff) the sentence then prints THAT pool's three cuts (the same
 *  proportions of its smaller creator fee — splitCutsForTier, the chain's own
 *  arithmetic), its hour price and its total, and says the total is this
 *  pool's rate for now: the tier is re-derived from the reserves on every
 *  swap, so it returns to the base rate if the pool shrinks. Without a tier,
 *  or on a tier with no creator fee to split, it prices the bonding stage. */
export function splitBadgeInfo(chain: BadgeChain, split: LaunchSplitBps, tier?: FeeTier | null): string {
  const priced = tier && tier.split.creator > 0 ? tier : null;
  if (priced && priced.totalBps !== bondingTierFor(chain).totalBps) {
    const cuts = splitCutsForTier(priced, split);
    const hour =
      split.holdersBps > 0
        ? ` Inside the creator's hour the holders share is waived and trading costs ${tierGoldHourTradeFeeLabel(priced, split)}.`
        : "";
    return (
      `Creator fee split at this pool's size: team ${feeLabel(cuts.team)} · dev ${feeLabel(cuts.dev)} · holders ${feeLabel(cuts.holders)} — ` +
      `the proportions locked at creation, no setter.${hour} The total is ${tierTradeFeeLabel(priced)} while the pool stays this large, and never above ${TRADE_FEE_LABEL}.`
    );
  }
  const hourPrice = priced ? tierGoldHourTradeFeeLabel(priced, split) : goldHourFeeLabelFor(chain, split);
  const hour =
    split.holdersBps > 0
      ? ` Inside the creator's hour the holders share is waived and trading costs ${hourPrice};`
      : "";
  const total = `${hour ? " the" : " The"} ${TRADE_FEE_LABEL} total never rises.`;
  return `Creator fee split: ${splitSummaryLabelFor(chain, split)} — locked at creation, no setter.${hour}${total}`;
}

/** The popover sentence for a resolved badge: the row-aware split copy when
 *  the row's split is in hand, the generic table otherwise. */
export function badgeInfoFor(
  badge: TokenContractBadge,
  chain: BadgeChain,
  split?: LaunchSplitBps | null,
  tier?: FeeTier | null
): string {
  if (badge === "split" && split) return splitBadgeInfo(chain, split, tier);
  // Zero Capital is a split launch wearing a different glyph, so its popover
  // prints the row's split beside the grant — a trader reading the Gift must
  // still see where the creator leg goes.
  if (badge === "zeroCap" && split) return `${BADGE_INFO.zeroCap} ${splitBadgeInfo(chain, split, tier)}`;
  return BADGE_INFO[badge];
}

/* ── A HANDED-OVER coin (fee sharing, 2026-11-15) ──────────────────────────
 * The creator of a launch may hand the market's WHOLE creator leg to a locked
 * fee sharing list. From that transaction the chain pays the leg to the list
 * and nothing else: the team wallet is no longer paid and the holders share
 * stops reflecting from new trades (what was already reflected stays
 * claimable). The row's stored split still describes the launch as it was
 * created, so every trader- or holder-facing surface that knows a coin is
 * handed over (src/lib/feeSharing/useHandedOver.ts) prints THESE instead of
 * the split.
 *
 * THE HOUR (founder, 2026-11-15, second round). A handed-over coin that has a
 * creator's hour waives the WHOLE creator fee inside it — the trader keeps
 * it, the list is paid nothing for those trades — and charges the full total
 * outside it. A handed-over coin with no hour never discounts. The sentences
 * below say both, because the badge popover does not know which coin it is
 * on; a surface that does know the hour says the figure
 * (`tierCreatorLegWaivedFeeLabel` in fees.ts, priced at the tier the coin
 * trades at — never the bonding tier). */

/* THE TOTAL IS THE TIER'S, OR IT IS NOT PRINTED (2026-11-16). These sentences
 * used to carry the bonding total as a constant, so a handed-over coin on a
 * large pool read "the 1.30% total is unchanged" where the chain charges
 * 0.30%. A surface that knows the tier the coin trades at passes its total
 * label (`tierTradeFeeLabel`); one that does not gets the sentence with no
 * figure in it. Never the bonding constant.
 *
 * "A fee sharing list", not "a locked" one: `useHandedOver` answers on the
 * handover, and a handed-over config can exist with its list not yet locked.
 * A surface that has read the lock itself (FeeShareSetup) says so there. */

/** What a trader or holder is told in place of the split. `totalLabel` is
 *  the total at the tier the coin trades at, when the surface knows it. */
export function handedOverInfo(totalLabel?: string | null): string {
  const total = totalLabel ? `the ${totalLabel} total is unchanged` : "the total fee is unchanged";
  return `The creator handed this coin's whole creator fee to a fee sharing list. The team wallet and holders are no longer paid from new trades; rewards holders already earned stay claimable. Outside the creator's hour ${total}. In the creator's hour, on a coin that has one, the creator fee is waived and the trader keeps it.`;
}

/** The same, for a surface that KNOWS the coin has no creator's hour. */
export function handedOverNoHourInfo(totalLabel?: string | null): string {
  const total = totalLabel ? `the ${totalLabel} total is unchanged at every hour` : "the total fee is unchanged at every hour";
  return `The creator handed this coin's whole creator fee to a fee sharing list. The team wallet and holders are no longer paid from new trades; rewards holders already earned stay claimable. This coin has no creator's hour, so ${total}.`;
}

/** The two sentences with NO figure — for a surface with no tier in hand. */
export const HANDED_OVER_INFO = handedOverInfo();
export const HANDED_OVER_NO_HOUR_INFO = handedOverNoHourInfo();

/** The fee row's note while the hour is waiving the leg. */
export const HANDED_OVER_WAIVED_NOTE = "→ waived this hour";

/** The creator-leg row of a fee breakdown: one recipient, the whole leg. */
export const HANDED_OVER_FEE_ROW_LABEL = "Creator fees (shared)";

/** Who that row pays, where a surface names the recipient. */
export const HANDED_OVER_RECIPIENT_NOTE = "Shared by a fee sharing list";

/** The popover sentence for a resolved badge on a handed-over coin — used in
 *  place of `badgeInfoFor`. Split: the handed-over sentence alone. Zero
 *  Capital: the grant is untouched by a handover, so its sentence stays and
 *  the handed-over one follows, saying the split it mentions no longer pays.
 *  Big Red cannot be armed on a handed-over market; its copy is returned as
 *  is for completeness. */
export function handedOverBadgeInfo(badge: TokenContractBadge, tier?: FeeTier | null): string {
  const info = handedOverInfo(tier ? tierTradeFeeLabel(tier) : null);
  if (badge === "split") return info;
  if (badge === "zeroCap") return `${BADGE_INFO.zeroCap} That split no longer pays. ${info}`;
  return BADGE_INFO[badge];
}

/** While a surface does not yet know whether the coin is handed over (its
 *  read has not answered, or failed), it says neither story: no shares, no
 *  holders share, no creator's hour — only what holds either way. */
export const HANDOVER_UNKNOWN_INFO =
  "Creator fee split, locked at creation. Checking whether the creator has handed this coin's creator fee to a fee sharing list; either way the total fee never rises.";

/** The popover sentence for a resolved badge while the handover is unknown —
 *  in place of `badgeInfoFor` / `handedOverBadgeInfo` until one applies. */
export function handoverUnknownBadgeInfo(badge: TokenContractBadge): string {
  if (badge === "split") return HANDOVER_UNKNOWN_INFO;
  if (badge === "zeroCap") return `${BADGE_INFO.zeroCap} ${HANDOVER_UNKNOWN_INFO}`;
  return BADGE_INFO[badge];
}

/** Exposed for the gate: the Sigma-take rule above, as the label fees.ts prints. */
export function sigmaFeeLabelFor(chain: BadgeChain): string {
  return feeLabel(sigmaBpsFor(chain));
}
/** Re-exported so the gate compares against the SAME fees.ts function. */
export { platformFeeLabelFor };
