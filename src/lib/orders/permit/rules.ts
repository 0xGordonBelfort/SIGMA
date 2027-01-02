// Spot orders: the exact rules Privy hold Sigma's trading key to. Pure, and one
// file for both sides: the owner's browser signs what `rulesOf` gives, and the
// server sends the same thing on. permit/rules.check.ts runs it, and the proofs
// on local chains (scripts/prove-orders-*.ts) try to get past it.
//
// ── HOW A LIST IS READ THERE ──
// A signature is refused unless a rule ALLOWS it, and on Solana EVERY
// instruction of a transaction needs a rule that allows it. So a trade with a
// second step hidden in it is refused, and so is anything this file has no rule
// for: a transfer, an approval to a stranger, another program.
//
// ── WHAT IS NAMED, AND WHY ──
//   • the program or contract, always: a coin may be named like another's
//   • the coin
//   • on Solana, whose trade it is: this wallet's, and nobody else's beside it
//   • what may be spent, which is what was set aside for the order (types.ts
//     `payMostRaw`), and the fewest tokens to be had for it. That is an outer
//     bound of the price of a buy: the order is in dollars and this in the chain's
//     coin, with room for that to fall (constants.ts `PERMIT_COIN_FALL`). Sigma's
//     own trades keep to the order's price (`OWN_PRICE_WITHIN_BPS`).
//   • how many may be sold, where that is known
//   • the moment after which nothing is allowed any more (on Robinhood the trade's
//     own deadline too: what is signed there keeps no longer than that either)
//   • in the pool, the token account: that program takes whichever one it is
//     handed. (The launch market pays only the buyer's own.)
//
// What a sale brings in goes to the wallet that signed it, on both chains, by
// the programs' own rule. There is no way on this list to pay anybody else.

import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ComputeBudgetProgram, PublicKey } from "@solana/web3.js";
import { getAddress } from "viem";
import { CURVE_TRADE_ABI, ERC20_TRADE_ABI, POOL_TRADE_ABI } from "@/lib/evm/tradeAbi";
import { COMPUTE_LIMIT_IDL, COMPUTE_PRICE_IDL, CURVE_BUY_IDL, CURVE_SELL_IDL, OPEN_ACCOUNT_IDL, POOL_SWAP_IDL, type TrimmedIdl } from "./idl";
import { RULES_VERSION, type Grant, type PermitCondition, type PermitPlaces, type PermitRule, type PermitWallet } from "./types";

export { RULES_VERSION };

/** The most work a trade may ask Solana for: what the network allows at all. */
export const MOST_COMPUTE = 1_400_000;
/** The most it may offer for each unit of that, in millionths of a lamport.
 *  With the figure above it is what one transaction can cost at the worst:
 *  about 0.007 SOL. */
export const MOST_COMPUTE_PRICE = 5_000_000;

/** What a list says when there is nothing it allows. */
export const NOTHING: PermitRule = { name: "Nothing", method: "*", conditions: [], action: "DENY" };

// ── Solana ──

const program = (id: string): PermitCondition => ({ field_source: "solana_program_instruction", field: "programId", operator: "eq", value: id });
const inside = (idl: TrimmedIdl, field: string, operator: "eq" | "lte" | "gte", value: string): PermitCondition => ({
  field_source: "solana_instruction_data",
  field: `${idl.instructions[0].name}.${field}`,
  idl,
  operator,
  value,
});
const before = (until: number): PermitCondition => ({ field_source: "system", field: "current_unix_timestamp", operator: "lt", value: String(until) });

/** The wallet's own account for a coin. */
export function ownTokenAccount(wallet: string, token: string, tokenProgram: string): string {
  return getAssociatedTokenAddressSync(new PublicKey(token), new PublicKey(wallet), false, new PublicKey(tokenProgram)).toBase58();
}

function solanaRules(wallet: PermitWallet, places: PermitPlaces, grants: readonly Grant[]): PermitRule[] {
  const rules: PermitRule[] = [];
  const allow = (name: string, conditions: PermitCondition[]) => rules.push({ name, method: "signTransaction", conditions, action: "ALLOW" });
  for (const g of grants) {
    if (g.program === null) throw new Error("a coin on Solana with no token program");
    const coin = g.token.slice(0, 6);
    const account = ownTokenAccount(wallet.address, g.token, g.program);
    if (g.side === "buy") {
      if (g.most === null || g.least === null) throw new Error("a buy with no figures");
      if (g.curve) {
        allow(`Buy ${coin} on the launch market`, [
          program(places.curve),
          inside(CURVE_BUY_IDL, "accounts.user", "eq", wallet.address),
          inside(CURVE_BUY_IDL, "accounts.mint", "eq", g.token),
          inside(CURVE_BUY_IDL, "args.sol_in", "lte", g.most),
          inside(CURVE_BUY_IDL, "args.min_tokens_out", "gte", g.least),
          before(g.until),
        ]);
      }
      if (g.pool !== null && places.dex !== null) {
        allow(`Buy ${coin} in its pool`, [
          program(places.dex),
          inside(POOL_SWAP_IDL, "accounts.user", "eq", wallet.address),
          inside(POOL_SWAP_IDL, "accounts.token_mint", "eq", g.token),
          inside(POOL_SWAP_IDL, "accounts.user_token", "eq", account),
          inside(POOL_SWAP_IDL, "args.sol_to_token", "eq", "true"),
          inside(POOL_SWAP_IDL, "args.amount_in", "lte", g.most),
          inside(POOL_SWAP_IDL, "args.min_out", "gte", g.least),
          before(g.until),
        ]);
        // The pool, unlike the launch market, does not open the account itself.
        allow(`Open the wallet's own ${coin} account`, [
          program(ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()),
          inside(OPEN_ACCOUNT_IDL, "accounts.wallet", "eq", wallet.address),
          inside(OPEN_ACCOUNT_IDL, "accounts.mint", "eq", g.token),
          before(g.until),
        ]);
      }
    } else {
      if (g.curve) {
        allow(`Sell ${coin} on the launch market`, [
          program(places.curve),
          inside(CURVE_SELL_IDL, "accounts.user", "eq", wallet.address),
          inside(CURVE_SELL_IDL, "accounts.mint", "eq", g.token),
          ...(g.most === null ? [] : [inside(CURVE_SELL_IDL, "args.tokens_in", "lte", g.most)]),
          before(g.until),
        ]);
      }
      if (g.pool !== null && places.dex !== null) {
        allow(`Sell ${coin} in its pool`, [
          program(places.dex),
          inside(POOL_SWAP_IDL, "accounts.user", "eq", wallet.address),
          inside(POOL_SWAP_IDL, "accounts.token_mint", "eq", g.token),
          inside(POOL_SWAP_IDL, "args.sol_to_token", "eq", "false"),
          ...(g.most === null ? [] : [inside(POOL_SWAP_IDL, "args.amount_in", "lte", g.most)]),
          before(g.until),
        ]);
      }
    }
  }
  if (rules.length === 0) return rules;
  // What every trade carries beside itself: how much work it may take, and what
  // it offers for that. For as long as anything at all is allowed.
  const last = Math.max(...grants.map((g) => g.until));
  const budget = ComputeBudgetProgram.programId.toBase58();
  allow("Ask for enough work", [program(budget), inside(COMPUTE_LIMIT_IDL, "args.units", "lte", String(MOST_COMPUTE)), before(last)]);
  allow("Offer a fair network fee", [program(budget), inside(COMPUTE_PRICE_IDL, "args.micro_lamports", "lte", String(MOST_COMPUTE_PRICE)), before(last)]);
  return rules;
}

// ── Robinhood ──

/** One function of a contract, as the app's own trades call it. A rule reads a call's
 *  parts by their names, and the two pools have a part that lost its own (the retired
 *  referrer): it gets one here. A name changes nothing in the call itself. */
function call(abi: readonly { type: string; name: string; inputs?: readonly { name: string; type: string }[] }[], name: string): readonly unknown[] {
  const item = abi.find((entry) => entry.type === "function" && entry.name === name);
  if (!item) throw new Error(`no ${name} in the app's own description`);
  return [{ ...item, inputs: (item.inputs ?? []).map((part, i) => (part.name === "" ? { ...part, name: `unused${i}` } : part)) }];
}
const CURVE_BUY = call(CURVE_TRADE_ABI, "buy");
const CURVE_SELL = call(CURVE_TRADE_ABI, "sell");
const POOL_BUY = call(POOL_TRADE_ABI, "swapQuoteForToken");
const POOL_SELL = call(POOL_TRADE_ABI, "swapTokenForQuote");
const APPROVE = call(ERC20_TRADE_ABI, "approve");

/** An address as it is written in a rule: with its checksum. A contract call's
 *  own addresses are read out that way, so the two are the same letters. */
export const spelled = (address: string): string => getAddress(address);

function robinhoodRules(wallet: PermitWallet, places: PermitPlaces, grants: readonly Grant[]): PermitRule[] {
  const rules: PermitRule[] = [];
  const allow = (name: string, to: string, value: { operator: "lte" | "eq"; value: string }, rest: PermitCondition[], until: number) =>
    rules.push({
      name,
      method: "eth_signTransaction",
      conditions: [
        { field_source: "ethereum_transaction", field: "chain_id", operator: "eq", value: wallet.network },
        { field_source: "ethereum_transaction", field: "to", operator: "eq", value: to },
        { field_source: "ethereum_transaction", field: "value", ...value },
        ...rest,
        before(until),
      ],
      action: "ALLOW",
    });
  const says = (abi: readonly unknown[], field: string, operator: "eq" | "lte" | "gte" | "in", value: string | string[]): PermitCondition => ({
    field_source: "ethereum_calldata",
    field,
    abi,
    operator,
    value,
  });
  const curve = spelled(places.curve);
  const nothing = { operator: "eq", value: "0" } as const;
  for (const g of grants) {
    const token = spelled(g.token);
    const pool = g.pool === null ? null : spelled(g.pool);
    const coin = token.slice(0, 8);
    if (g.side === "buy") {
      if (g.most === null || g.least === null) throw new Error("a buy with no figures");
      const spend = { operator: "lte", value: g.most } as const;
      if (g.curve) {
        allow(
          `Buy ${coin} on the launch market`,
          curve,
          spend,
          [
            says(CURVE_BUY, "function_name", "eq", "buy"),
            says(CURVE_BUY, "buy.token", "eq", token),
            says(CURVE_BUY, "buy.minTokensOut", "gte", g.least),
            says(CURVE_BUY, "buy.deadline", "lte", String(g.until)),
          ],
          g.until
        );
      }
      if (pool !== null) {
        allow(
          `Buy ${coin} in its pool`,
          pool,
          spend,
          [
            says(POOL_BUY, "function_name", "eq", "swapQuoteForToken"),
            says(POOL_BUY, "swapQuoteForToken.minTokensOut", "gte", g.least),
            says(POOL_BUY, "swapQuoteForToken.deadline", "lte", String(g.until)),
          ],
          g.until
        );
      }
    } else {
      if (g.curve) {
        allow(
          `Sell ${coin} on the launch market`,
          curve,
          nothing,
          [
            says(CURVE_SELL, "function_name", "eq", "sell"),
            says(CURVE_SELL, "sell.token", "eq", token),
            ...(g.most === null ? [] : [says(CURVE_SELL, "sell.tokensIn", "lte", g.most)]),
            says(CURVE_SELL, "sell.deadline", "lte", String(g.until)),
          ],
          g.until
        );
      }
      if (pool !== null) {
        allow(
          `Sell ${coin} in its pool`,
          pool,
          nothing,
          [
            says(POOL_SELL, "function_name", "eq", "swapTokenForQuote"),
            ...(g.most === null ? [] : [says(POOL_SELL, "swapTokenForQuote.tokensIn", "lte", g.most)]),
            says(POOL_SELL, "swapTokenForQuote.deadline", "lte", String(g.until)),
          ],
          g.until
        );
      }
      // Both markets take the tokens themselves, once they have been told that
      // they may. Only they may be told.
      const markets = [...(g.curve ? [curve] : []), ...(pool === null ? [] : [pool])];
      if (markets.length > 0) {
        allow(
          `Let its market take ${coin}`,
          token,
          nothing,
          [says(APPROVE, "function_name", "eq", "approve"), says(APPROVE, "approve.spender", "in", markets)],
          g.until
        );
      }
    }
  }
  return rules;
}

/** Everything the key may do for these orders. The same rule is written once,
 *  whoever needs it (a take profit and a stop sell the same tokens). Its name says
 *  which rules these are: a list made by older ones is another list. */
export function rulesOf(wallet: PermitWallet, places: PermitPlaces, grants: readonly Grant[]): PermitRule[] {
  const made = (wallet.chain === "solana" ? solanaRules : robinhoodRules)(wallet, places, grants);
  const seen = new Set<string>();
  const once = made.filter((rule) => {
    const says = JSON.stringify([rule.method, rule.conditions]);
    return seen.has(says) ? false : (seen.add(says), true);
  });
  return once.length === 0 ? [NOTHING] : once.map((rule) => ({ ...rule, name: `${rule.name} (rules ${RULES_VERSION})` }));
}

/** Is what Privy hold these very rules? They give each one a name of their own,
 *  and may write an address in other letters than it was sent in. */
export function sameList(kept: unknown, rules: readonly PermitRule[]): boolean {
  if (!Array.isArray(kept) || kept.length !== rules.length) return false;
  const says = (v: unknown) => JSON.stringify([v].flat().map((one) => (/^0x/i.test(String(one)) ? String(one).toLowerCase() : String(one))));
  return rules.every((rule, i) => {
    const is = kept[i] as Partial<PermitRule> | null;
    return (
      is?.name === rule.name &&
      is.method === rule.method &&
      is.action === rule.action &&
      Array.isArray(is.conditions) &&
      is.conditions.length === rule.conditions.length &&
      rule.conditions.every((c, n) => {
        const has = is.conditions?.[n];
        return has?.field_source === c.field_source && has.field === c.field && has.operator === c.operator && says(has.value) === says(c.value);
      })
    );
  });
}

/** How long a list is, as it is sent. */
export const listBytes = (rules: readonly PermitRule[]): number => new TextEncoder().encode(JSON.stringify(rules)).length;
