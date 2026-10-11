// The badge resolver — ONE pure function every token surface reads its glyphs
// from (docs/TOKEN_CONTRACTS_SPEC.md §6.1).
//
// ── WHY ONE RESOLVER ──
// Before this file, five surfaces each carried their own precedence ladder
// (goldenHour > bigRed > tokenizedAgent > cashback) and the Terminal board
// HASHED three of the flags from the mint — so a token could wear a Golden
// Hour clock on the board, a Big Red target on its cue card, and nothing on
// its trading view. The flags are now REAL (read from the row), and the
// question "which glyph does this token wear" is answered here, once, so the
// surfaces cannot disagree.
//
// ── D1: THE CREATOR LEG HAS AT MOST ONE DESTINATION ──
// Cashback (to the trader who paid it — a binary fork locked at creation,
// 2026-10-11) · Gold · Big Red · or NONE. A row with none of the three set —
// every launch written before the token-contracts pass, and any plain
// `createLaunch` market whose creator keeps the leg — is PLAIN: its creator is
// paid and nothing is rebated, so it wears NO contract glyph (`contract:
// null`). It used to fall through to Cashback here, and once the Cashback copy
// said "paid back to the trader who paid it" that fallthrough promised a
// rebate the chain never pays (docs/TOKEN_CONTRACTS_SPEC.md §1.1/§6.1,
// resolver pass 2026-10-11). Cashback is reported ONLY when the row's kind is
// Cashback (`cashback: true`). The derivation lives here, not in a DB rewrite
// and not on the wire: `cashback: false` on a legacy row is still stored as
// false, and the write routes persist exactly what the creator picked — none
// stays none.
//
// Legacy `goldenHour` (the retired standalone card) reads as Gold — the hour
// window is one half of the merged Gold contract, so the badge is the same.
//
// Marketing Allocation and Tokenized Agent are ORTHOGONAL to the destination
// — a Cashback or Big Red token on Solana can carry a Marketing allocation, a
// Cashback token can be agent-backed — so they are separate booleans, never a
// rung on the contract ladder where they would hide behind the destination
// glyph. Orthogonal is not "any pair": a Gold token cannot carry Marketing
// (one hook per mint, D2a) and Robinhood has no Marketing at all (§1.4). The
// resolver still passes the flag through unconditionally (§6.1) because those
// refusals live in the create form and the programs — a display helper that
// second-guessed them would hide a malformed row instead of showing it.
//
// ISOMORPHIC: imported by server routes, client components and the gate
// (scripts/verify-badges.ts). No React, no DOM — the glyph map is lucide
// component REFERENCES, which are plain functions until a surface renders one.

import {
  Bot,
  CandlestickChart,
  Coins,
  HandCoins,
  Megaphone,
  Target,
  type LucideIcon,
} from "lucide-react";
import { isEquityQuote } from "@/lib/launchpad/quoteClass";
import {
  TRADE_FEE_LABEL,
  bondingTierFor,
  feeLabel,
  platformFeeLabelFor,
} from "@/lib/launchpad/fees";

/** The two chains that run a Sigma curve — the badge vocabulary, not every
 *  chain the app can price. Mirrors `FeeChain` (fees.ts) on purpose. */
export type BadgeChain = "solana" | "robinhood";

/** The three D1 destinations for the creator leg. */
export type TokenContractBadge = "cashback" | "gold" | "bigRed";

/** What a surface knows about a launch. Every flag is optional so the SAME
 *  input type serves a full `LaunchCardData.features` spread, a Terminal
 *  entry's features, and a fixture that sets two keys — an absent flag is
 *  false, which is the honest default for a row that never set it. */
export interface TokenBadgeInput {
  cashback?: boolean;
  gold?: boolean;
  /** Legacy standalone Golden Hour card (TokenLaunch.goldenHour, read-only).
   *  Folded into Gold here — new writes set `gold`. */
  goldenHour?: boolean;
  bigRed?: boolean;
  /** A MarketingCampaign relation is attached (Solana only by design). */
  marketing?: boolean;
  tokenizedAgent?: boolean;
  /** Registry key of the paired asset (quoteAssets.ts), e.g. "solana:strcx".
   *  null/undefined = the chain's native coin. */
  quoteAssetKey?: string | null;
  chain: BadgeChain;
}

/** The resolved badge set a surface renders. `contract` is null for a PLAIN
 *  launch — none of the three kinds set, the creator keeps the leg — and a
 *  surface renders NO contract glyph for it (all-false → plain; Cashback only
 *  when the row's kind is Cashback). */
export interface TokenBadges {
  contract: TokenContractBadge | null;
  marketing: boolean;
  agent: boolean;
  /** The paired asset's registry class is `equity` — the ONE generic "STOCK"
   *  chip (not 190 symbols). */
  stockPair: boolean;
  chain: BadgeChain;
}

/**
 * The rule: `bigRed` if bigRed, else `gold` if gold || goldenHour, else
 * `cashback` ONLY if cashback, else null (plain — no contract glyph). Big Red
 * wins over Gold wins over Cashback only as a DISPLAY tiebreak for a row that
 * somehow carries two — the create form and both write routes refuse the pair
 * (`MULTIPLE_DESTINATIONS`, `GoldMarket`), so those branches exist for
 * malformed legacy data, not for a real launch. There is no fallthrough: a
 * row that names no kind is reported as none, because reporting it as
 * Cashback would promise a rebate the chain never pays.
 */
export function resolveTokenBadges(input: TokenBadgeInput): TokenBadges {
  const contract: TokenContractBadge | null = input.bigRed
    ? "bigRed"
    : input.gold || input.goldenHour
      ? "gold"
      : input.cashback
        ? "cashback"
        : null;
  return {
    contract,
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

/** Cashback HandCoins green · Gold Coins gold-toned · Big Red Target rose. */
export const CONTRACT_GLYPHS: Record<TokenContractBadge, BadgeGlyph> = {
  cashback: {
    icon: HandCoins,
    label: "Cashback",
    tone: "green",
    cls: "text-green-300",
    glow: "rgba(74,222,128,0.55)",
  },
  gold: {
    // Coins, not the old AlarmClock: the hour window is one half of the
    // merged Gold contract, and a clock said "timer" where the product says
    // "reflections to holders". Gold-toned everywhere this renders.
    icon: Coins,
    label: "Gold",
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
};

/** The orthogonal badges: Marketing Megaphone blue · Agent Bot · STOCK
 *  candlestick. */
export const MARKETING_GLYPH: BadgeGlyph = {
  icon: Megaphone,
  label: "Marketing Allocation",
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
 * (docs/TOKEN_CONTRACTS_SPEC.md §1.6) gives those 10 bps a real destination and
 * carves them OUT OF THE CREATOR, so the house leg is now the honest 60 on its
 * own — adding the referral double-counts it, reads Sigma as 0.70%, and prices
 * Gold's hour at 0.90% in the create form instead of §1.2's 0.80%.
 * scripts/verify-badges.ts pins `feeLabel(sigmaBpsFor(c)) === platformFeeLabelFor(c)`
 * so this cannot drift from the label the create form prints.
 */
function sigmaBpsFor(chain: BadgeChain): number {
  return bondingTierFor(chain).split.house;
}

/**
 * What a trade costs inside Gold's hour: the total minus the creator leg —
 * which is exactly the liquidity leg plus Sigma's take, the two legs the hour
 * never touches (spec §1.2, D3). "0.80%" on Solana, "0.60%" on Robinhood,
 * DERIVED from the tier table rather than typed, so verify-usd-surfaces §8a
 * (no typed percentage on a fee surface) holds and a tier change re-prices it.
 */
export function goldHourFeeLabelFor(chain: BadgeChain): string {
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
 */
export const BADGE_INFO: Record<
  TokenContractBadge | "marketing" | "agent" | "stockPair",
  string
> = {
  cashback: `Creator fees route to traders — the creator's leg of every trade is paid back to the trader who paid it, locked at creation, on both chains; only the ${TRADE_FEE_LABEL} total fee applies — no tax on buys or sells beyond it.`,
  gold: `All creator fees reflect to holders; one hour a day the creator leg is dropped so trading costs ${goldHourFeeLabelFor("solana")} on Solana / ${goldHourFeeLabelFor("robinhood")} on Robinhood. The ${TRADE_FEE_LABEL} total never rises.`,
  bigRed:
    "The creator leg funds a buyback pot: a buyback leg buys on the chart, then a liquidity leg thickens the pool, split 20/80 to 80/20 as the creator set it. Fires at a target market cap or by hand from the dashboard.",
  marketing:
    "An extra share of the curve supply is minted into a vault for the marketers on the leaderboard; unclaimed allocation reverts to the founder. Solana only.",
  agent:
    "Backed by an autonomous AI agent whose actions and revenue are tied on-chain to this token.",
  stockPair:
    "Paired against a tokenised stock: buyers pay the stock token and creator fees accrue in it.",
};

/** Exposed for the gate: the Sigma-take rule above, as the label fees.ts prints. */
export function sigmaFeeLabelFor(chain: BadgeChain): string {
  return feeLabel(sigmaBpsFor(chain));
}
/** Re-exported so the gate compares against the SAME fees.ts function. */
export { platformFeeLabelFor };
