// Spot orders: the few instructions a permission may name on Solana, described
// the way Privy read them. Pure data.
//
// A rule there can look inside an instruction by the program's own
// description (an Anchor IDL). Each condition carries a copy of it, and all of
// the copies on one list may come to 128 KB, so each description here holds the
// ONE instruction it is for. That one is whole, as their page asks: every account
// that the program names, in its order, for a rule finds an account by its place.
// permit/rules.check.ts holds the first three to the programs' own files
// (target/idl), name by name.
//
// The last three are not Anchor programs. Theirs are Solana's own: how much
// work a trade may ask for, what it offers for that, and the opening of a
// wallet's account for a token. Each of those begins with ONE byte that says
// which it is. Privy's pages speak of a discriminator of any length and show
// only eight-byte ones: whether they take these is to be seen on the test
// network (`scripts/spot-orders-privy-check.ts`).

export type IdlType = string | { vec: IdlType } | { array: [IdlType, number] };

export interface TrimmedIdl {
  instructions: [
    {
      name: string;
      discriminator: number[];
      accounts: { name: string }[];
      args: { name: string; type: IdlType }[];
    },
  ];
}

const named = (names: readonly string[]) => names.map((name) => ({ name }));

/** The launch market's buy. */
export const CURVE_BUY_IDL: TrimmedIdl = {
  instructions: [
    {
      name: "buy",
      discriminator: [102, 6, 61, 18, 1, 218, 235, 234],
      accounts: named([
        "config",
        "market",
        "vault_token",
        "vault",
        "user",
        "user_token",
        "treasury",
        "creator",
        "contribution",
        "big_red_vault",
        "big_red_state",
        "token_program",
        "system_program",
        "mint",
        "quote_config",
        "associated_token_program",
      ]),
      args: [
        { name: "sol_in", type: "u64" },
        { name: "min_tokens_out", type: "u64" },
        { name: "proof", type: { vec: { array: ["u8", 32] } } },
      ],
    },
  ],
};

/** The launch market's sell. */
export const CURVE_SELL_IDL: TrimmedIdl = {
  instructions: [
    {
      name: "sell",
      discriminator: [51, 230, 133, 164, 1, 127, 131, 173],
      accounts: named([
        "config",
        "market",
        "vault_token",
        "user",
        "user_token",
        "treasury",
        "creator",
        "big_red_vault",
        "big_red_state",
        "token_program",
        "mint",
        "quote_config",
      ]),
      args: [
        { name: "tokens_in", type: "u64" },
        { name: "min_sol_out", type: "u64" },
      ],
    },
  ],
};

/** The pool's swap, which is its buy and its sell. */
export const POOL_SWAP_IDL: TrimmedIdl = {
  instructions: [
    {
      name: "swap",
      discriminator: [248, 198, 158, 145, 225, 117, 135, 200],
      accounts: named([
        "config",
        "pool",
        "token_mint",
        "pool_token",
        "user",
        "user_token",
        "treasury",
        "creator",
        "referrer",
        "token_program",
        "system_program",
        "pool_quote",
        "pool_quote_vault",
        "quote_mint",
        "user_quote",
        "treasury_quote",
        "creator_quote",
        "referrer_quote",
        "quote_token_program",
      ]),
      args: [
        { name: "amount_in", type: "u64" },
        { name: "min_out", type: "u64" },
        { name: "sol_to_token", type: "bool" },
      ],
    },
  ],
};

/** ComputeBudget's SetComputeUnitLimit: how much work the trade may ask for. */
export const COMPUTE_LIMIT_IDL: TrimmedIdl = {
  instructions: [{ name: "limit", discriminator: [2], accounts: [], args: [{ name: "units", type: "u32" }] }],
};

/** ComputeBudget's SetComputeUnitPrice: what it offers for each unit of it. */
export const COMPUTE_PRICE_IDL: TrimmedIdl = {
  instructions: [{ name: "price", discriminator: [3], accounts: [], args: [{ name: "micro_lamports", type: "u64" }] }],
};

/** The token account program's CreateIdempotent. */
export const OPEN_ACCOUNT_IDL: TrimmedIdl = {
  instructions: [
    {
      name: "open",
      discriminator: [1],
      accounts: named(["payer", "account", "wallet", "mint", "system_program", "token_program"]),
      args: [],
    },
  ],
};
