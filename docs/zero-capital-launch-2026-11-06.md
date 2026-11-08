# Zero Capital launch — design report (2026-11-06)

shared branch claude/pre-mainnet-fixes; EVM stages 1–4 committed as 94937d13; this window owns programs/sigma-zerocap and programs/sigma-launchpad Solana paths only; do not touch contracts/evm.

**Status: BUILT and tested on localnet, committed on `claude/pre-mainnet-fixes`
(2026-11-06); nothing deployed, SQL unapplied — §11 is the deploy plan.** The
original design report follows; §8–§11 are the as-built record. The founder's brief laid
against the Gold Standard create as built (`create_launch_split_v2` on
`programs/sigma-launchpad`, the composite hook on `programs/sigma-gold`, the
locked fee-split contract `docs/fee-split-pivot-2026-10-11.md` §6). Every
number below is read from source; every file named is the one the build
touches. §7 lists the decisions the founder still owns.

## 0. The brief, pinned

> Modeled exactly on the Gold Standard contracts. The one addition: at create
> it mints an extra thirty million tokens on top of the standard one-billion
> supply and sends that three percent straight to the developer wallet. No
> atomic buy, no SOL upfront — the creator is paid in tokens. Curve math
> identical, same pricing; the dilution means curve holders own three percent
> less. Fee split mirrors Gold: 0.5% dev share out of the 1.3% total, the same
> sliders for team wallet / dev wallet / community. Solana only. Own program,
> own deploy, own tests, wired into the app as a separate create option next
> to the standard launch.

Working name below: **Zero Capital** — program `sigma_zerocap`, PDA seed
`"zerocap"`, instruction `create_launch_zerocap`. The name is the founder's
to change (§7.1); nothing else depends on it.

## 1. What "modeled on Gold" means in this tree

Since the fee-split pivot there is no standalone Gold create. "Gold Standard"
in the app (`LaunchCreateInline.tsx`, `CONTRACT_OPTIONS`) is
`create_launch_split_v2` with `holders_bps > 0` and a Golden Hour; "Big Red"
is the same instruction with `holders_bps == 0` and `configure_big_red`
afterwards. Every launch mint is Token-2022 with exactly one extension,
`TransferHook → sigma_gold`, authority None. So Zero Capital is **the Gold
Standard create plus one extra mint-to**, and everything Gold does — the
`LaunchSplit`, the Golden Hour, holder reflections, the paper-hands rule, Big
Red's eligibility, the DEX's hook admission — comes along unchanged.

## 2. Structure

### 2.1 The constraint that fixes the shape

The grant (30,927,835.05… tokens as built — §8 F5; "30M" in §2–§7 is the
brief's own rounding, superseded) cannot be minted by a standalone program. In
the split create:

- the mint authority is the **market PDA** (`["market", mint]` on the
  launchpad), and the client must hand the mint over fresh —
  `SplitMintNotFresh` refuses `supply != 0`;
- the create mints exactly `TOTAL_SUPPLY` to the curve vault (plus the
  marketing bucket when on) and **revokes the mint authority in the same
  instruction** (`set_authority(MintTokens, None)`).

There is therefore no moment before or after `create_launch_split_v2` at
which any other program can mint. The grant must be minted **inside a
launchpad create body**, by the market PDA, between the curve mint and the
revoke — exactly where the marketing bucket is minted today.

### 2.2 The two pieces

**(A) `programs/sigma-zerocap` — the new program (own id, own deploy, own
tests).** The grant's on-chain record and identity:

```
#[account] ZeroCapGrant   PDA ["zerocap", mint]   (8 + 32 + 32 + 8 + 8 + 1 = 89 B)
  mint:       Pubkey
  creator:    Pubkey      // the wallet the grant was minted to (= Market.creator)
  amount:     u64         // base units actually minted — 30_927_835_051_546 as built (§8 F5); the row as built is §8.1's twelve fields, 132 B
  granted_at: i64
  bump:       u8

record_grant(amount: u64)   // CPI-ONLY
  accounts: market (signer — PDA ["market", mint] under LAUNCHPAD_PROGRAM_ID),
            payer (the creator), mint, grant (init), system_program
```

`record_grant` is gated the way `sigma_gold::initialize` is: its `market`
account must be the signing PDA derived under the pinned
`LAUNCHPAD_PROGRAM_ID`, so only the launchpad's create can write a grant, and
the `creator` it records is exactly the creator the launchpad recorded. One
constant lives here and is exported for the launchpad:
`GRANT_BPS: u16 = 300` (of the curve supply). No setter, no admin key, no
`Config` account: the grant is a program fact, locked at creation like the
split.

Why a program at all for one record: (i) the brief asks for it; (ii) it gives
the indexer, badges and the DEX a **program-owned account to key on** without
decoding launchpad events; (iii) it is the natural home for a later lock or
vesting of the grant (§7.3) — minting into a `sigma_zerocap` vault instead of
the creator's ATA would be an append to this program, not a launchpad change.
It is thin on purpose. Gold's `initialize` is the precedent for a CPI-only
record written by the market PDA.

**(B) `create_launch_zerocap` — one appended instruction on the launchpad.**
Same eleven arguments as `create_launch_split_v2` (mode, whitelist_root,
delay_seconds, hour_utc, team_wallet, team_bps, dev_bps, holders_bps,
marketing_bps, marketing_window_seconds, marketing_mode). The grant size is
**not an argument** — nothing to tune, nothing to mis-send. Accounts:
`CreateLaunchSplit`'s list plus

```
creator_token            init_if_needed, associated_token::mint = mint,
                         associated_token::authority = creator, token_program
zerocap_grant            ["zerocap", mint] on sigma_zerocap — created by the CPI
zerocap_program          Program<SigmaZerocap>
associated_token_program
```

Body = `create_launch_split_impl` with one extra step. The shared body gains an
`Option<GrantAccounts>` parameter (crate-level fn, not wire; v1/v2 pass
`None`, so their behaviour and bytes do not move — `verify-deployed-idl-parity`
§B stays green). Order:

1. the split create's checks, unchanged (paused, delay, sum == 50, team
   wallet, hour ↔ holders, PresaleFixed, Token-2022 fresh mint with exactly
   the Gold hook, marketing args ↔ accounts);
2. CPI `sigma_gold::initialize(hour_utc)` — market PDA signs;
3. write `LaunchSplit`;
4. mint `TOTAL_SUPPLY` to the curve vault;
5. marketing bucket, if on (unchanged);
6. **mint `GRANT = TOTAL_SUPPLY × 300 / 10_000` to `creator_token`** — a
   mint-to, so the hook does not run (same as steps 4–5);
7. **CPI `sigma_zerocap::record_grant(GRANT)`** — market PDA signs, creator
   pays the 89-byte row's rent;
8. revoke the mint authority — fixed supply forever;
9. `open_market` (the curve state is written from `Config` exactly as for
   every other launch; nothing about the grant enters `Market`);
10. events `MarketCreated`, `LaunchSplitSet`, (`MarketingAllocated`), and new
    `ZeroCapGranted { mint, creator, amount }`.

Refusals appended after 6102: `ZeroCapGrantMismatch` (the grant PDA or the
creator ATA on the wire is not the derived one / not owned by `creator`). The
`creator_token` constraints (`associated_token::authority = creator`) are what
make "straight to the developer wallet" a program fact rather than a client
courtesy: no account the creator does not own can receive the grant.

### 2.3 What does NOT change

- **`programs/sigma-gold`**: nothing. Mint-to never invokes the hook; the
  composite validation list, `GoldConfig` (151 B) and `HolderState` (73 B)
  are untouched. The creator may `enroll` the ATA holding the grant and earn
  holder reflections on it like any holder.
- **`programs/sigma-dex`**: nothing. It admits a mint by hook id
  (`mint_hooked_by_gold`) and routes by `["split", mint]`; it never reads
  supply. Graduation seeds `lp_reserved_tokens` (206.9M) as today.
- **Trade handlers** `buy` / `sell` / `buy_v2` / `sell_v2`: nothing. A split
  market routes by `split_cuts`; a Zero Capital market *is* a split market.
- **`create_launch_split` / `_v2`**: byte-identical on the wire; the shared
  body's new parameter is `None` for both.

## 3. Mint math

Constants, from `programs/sigma-launchpad/src/constants.rs`:

| Quantity | Value |
|---|---|
| `TOKEN_DECIMALS` | 6 |
| `TOTAL_SUPPLY` (curve supply, minted to the curve vault) | 1,000,000,000 tokens = 1e15 base units |
| `CURVE_TOKENS` (sellable on the curve) | 793,100,000 |
| `LP_RESERVED_TOKENS` (held for the DEX seed) | 206,900,000 |
| `INIT_VIRTUAL_SOL` / `INIT_VIRTUAL_TOKEN` | 30 SOL / 1,073,000,000 tokens |
| `GRADUATION_SOL_THRESHOLD` | 85 SOL |
| **`GRANT_BPS`** (`sigma_zerocap`) | **300 of the FINAL supply** (founder, 2026-11-06 — change 3) |
| **Grant** = `TOTAL_SUPPLY × 300 / 9_700`, floored in base units | **30,927,835,051,546 base units = 30,927,835.051546 tokens** |
| Final mint supply (no marketing) | **1,030,927,835,051,546 base units = 1,030,927,835.05 tokens** |
| Final mint supply with a marketing allocation of *m* bps | 1e15 × (1 + m/10,000) + 30,927,835,051,546 base units — the grant does not move with the slider, so a bucket dilutes curve and grant alike: 2.86% of the mint at 500 bps, 2.51% at 2,000 (pinned per slider end by `zerocap_grant_share_tests`, `programs/sigma-launchpad/src/lib.rs`) |

The base of the 3% is **curve + grant** — the final supply of a create with
no marketing bucket: the grant is sized so that grant / (curve + grant) =
3/100, i.e. grant = curve × 3/97. The founder named the figure ("30,927,835
tokens … one constant change"), so it is one constant and does not scale with
the marketing slider; a bucket is minted on top of both. The division is
not exact, so the figure is floored in base units; it is not a whole token
and no surface prints it as one — the copy says "30,927,835 tokens" and "3%
of supply", both honest to nine decimal places (grant / final =
2.999999999%, curve / final = 97.000000000%, floored at 1e-9 %). One
constant's meaning and one divisor changed (`GRANT_BPS` stays 300;
`grant_amount` divides by `BPS − GRANT_BPS`, `programs/sigma-zerocap/src/math.rs:21`);
the launchpad still mints what `sigma_zerocap::math::grant_amount(TOTAL_SUPPLY)`
returns (`programs/sigma-launchpad/src/lib.rs:1134`) and carries no second
copy of the number. The marketing slider keeps its own base (the curve
supply); the two still stack without either changing the other.

**Curve math is untouched.** `Market.virtual_sol`, `virtual_token`,
`real_token_reserves = CURVE_TOKENS` and `lp_reserved_tokens` are written from
`Config` by `open_market`, which never sees the grant. k, the price at every
point, the SOL raised at graduation and the LP seed are identical to a
standard launch. The grant lives in `sigma_zerocap`'s vault
(`["zerocap_vault", mint]`), outside the curve, until the creator claims it
(§8 F2 / F2c).

**Dilution, stated precisely.** With no marketing bucket a curve holder owns
**exactly 3.000% less** of the token than on a standard launch, and the dev
holds 3.000% of what exists after the create. With a bucket of *m* bps the
grant is unchanged and both the curve and the grant are diluted by it — the
dev's share of the mint is 30,927,835,051,546 / (1e15 × (1 + m/10,000) +
30,927,835,051,546): 2.51% at the slider's 2,000-bps end — and every surface's
"3% of supply" means 3% of curve + grant (the dashboard card shows the real
share off `mint.supply` beside the phrase). §7.2 is closed in this direction
(the "thirty million" of the brief was the founder's own rounding — change 3
overrules it). Pinned by `grant_is_three_percent_of_final_supply` in
`programs/sigma-zerocap/src/lib.rs` and, per slider position, by
`zerocap_grant_share_tests` in `programs/sigma-launchpad/src/lib.rs`.

**Market-cap readout.** FDV at launch is **28,823,704,614 lamports ≈ 28.82
SOL** (1,030,927,835,051,546 × 30e9 / 1.073e15, u128, floored; pinned by
`fdv_at_launch_is_pinned`); a standard launch at the same price reads
27,958,993,476. At any price the FDV shown for a Zero Capital token is
1.0309× that of a standard token (same price, 3.09% more tokens over the
curve's 1e9); graduation still fires at 85 SOL of real curve SOL, so the
"~$69K FDV at graduation" copy (`GRADUATION_MARKET_CAP_USD`) reads ≈$71.1K
here if FDV is computed off `mint.supply`. Wherever the app derives supply
from a constant rather than reading the mint, that is a place to check (§5.4).

**The grant can be sold into the curve.** A sell adds `received` to
`real_token_reserves`, so after the dev sells, the curve can hold more than
`CURVE_TOKENS` — the same shape a marketing claimant selling an airdrop
already produces, and tolerated for the same reason: graduation triggers on
SOL, and unsold curve tokens stay in the vault as today. At open
`real_sol_reserves == 0`, so nothing can be sold until someone has bought.
Unlike a marketing claim, the grant carries **no paper-hands row**: once
claimed, the dev may sell all 30,927,835 tokens at once, hook-tracked but
untaxed. That is a product
decision, not an oversight to paper over (§7.3).

## 4. Fee split

Identical to Gold, by construction — the same `LaunchSplit`, the same
routing, the same gates:

| Leg | bps | Where it goes |
|---|---|---|
| `TRADE_FEE_BPS` total | 130 | — |
| `TREASURY_FEE_BPS` (Sigma) | 60 | platform treasury — never touched by any contract |
| `LP_FEE_BPS` | 20 | `lp_fee_reserve`, folded into the pool at graduation |
| `CREATOR_FEE_BPS` = `LEG_BPS` | 50 | **divided** by the three sliders |

The sliders take whole bps summing to 50 — team wallet / dev wallet /
holders ("community" in the brief = the holders share, paid through Gold) —
validated in the form, in the pipeline, in the builder and on chain
(`validateLaunchSplit` ↔ `SplitSumMismatch`). Each share is applied as a
**ratio** of the venue's creator leg, `cut = leg × share / 50`, team and
holders floored, dust to the dev; the DEX's 5-bps large tier divides by the
same ratio. The holders cut goes to `["gold_vault", mint]` and is waived in
the Golden Hour; the dev cut goes to `Market.creator` (or Big Red's vault if
armed, which needs `dev_bps > 0`); the team cut requires the team wallet on
the wire (`TeamWalletMissing`). Locked at creation — no setter, no admin key.

The brief's "0.5% dev share" is this 50-bps creator leg. On a Zero Capital
launch nothing is added to it and nothing is taken from it: the grant is paid
in **tokens at creation** (into the vault, §8 F2), the fee leg is paid in
**SOL per trade**, and the two
never meet. Sigma's 60 and the LP's 20 are unmoved.

**Slider constraints for the new card**: **free** (founder, §8 F1 — change 1
of the finalized spec). Any whole-bps split summing to 50; the creator may zero
any of team, dev or holders; an hour 0–23 is required iff `holders_bps > 0`,
else `NO_GOLD_HOUR`. Verified on chain (`create_launch_split_impl`'s split
checks), in `validateLaunchSplit` and in `LaunchCreateInline` (Golden Hour
picker shown only when holders > 0). Big Red is not combinable on this card.

## 5. The create transaction

### 5.1 On the wire — ONE transaction, the mint keypair partial-signs

```
ComputeBudget.setComputeUnitLimit(ZEROCAP_LAUNCH_COMPUTE_UNITS)   // 600k today + one mint_to + one CPI; measure
SystemProgram.createAccount(mint, owner = Token-2022, space = getMintLen([TransferHook]))   ← mint signs
Token-2022.initializeTransferHook(mint, authority = None, program = sigma_gold)
Token-2022.initializeMint2(mint, decimals 6, mintAuthority = ["market", mint], freeze = None)
sigma_launchpad.create_launch_zerocap(
    mode, whitelist_root, delay_seconds, hour_utc,
    team_wallet, team_bps, dev_bps, holders_bps,
    marketing_bps, marketing_window_seconds, marketing_mode)
  accounts: config · market(init) · mint · vault_token(init) · vault · creator(signer, payer)
            big_red_state(init) · gold_config · gold_vault · extra_account_meta_list
            launch_split(init) · [marketing_allocation(init)] · [marketing_vault(init)]
            creator_token(init_if_needed ATA)            ← new
            zerocap_grant(created by CPI)                ← new
            gold_program · zerocap_program(new) · token_program(Token-2022)
            associated_token_program(new) · system_program · rent
```

That is the split create's transaction (`useSigma.ts`, `createSplitLaunch`)
with the launchpad instruction swapped and four accounts added. **There is no
buy in it, by design**: the opening-buy field is hidden on this card and
`lamports` is 0, so the pipeline's optional second "first buy" transaction is
simply not sent. The creator signs once and pays rent only: the mint account,
`Market`, `vault_token`, `BigRedState`, `LaunchSplit`, `GoldConfig`,
`gold_vault`'s floor, the validation list, the 132-byte grant row and its
vault (§8.1; no creator ATA is created at the create) —
on the order of 0.03–0.04 SOL on devnet, the same as a Gold launch plus two
small accounts. No SOL goes into the curve.

### 5.2 After it lands (what the chain says — as built, §8 F2 / F5; asserted by `tests/zerocap.ts`)

- `mint.supply == 1,030,927,835,051,546` (no marketing bucket; with one, the
  bucket on top), `mint_authority == None`, `freeze_authority == None`, one
  extension (Gold hook).
- `vault_token.amount == 1e15` (the curve's billion; `real_token_reserves`
  793.1M, `lp_reserved_tokens` 206.9M).
- `creator ATA`: does not exist — nothing is minted to the creator at the
  create.
- `["zerocap_vault", mint].amount == 30_927_835_051_546` (the grant, held
  until `claim`).
- `["zerocap", mint]` on `sigma_zerocap`: the 132-byte row §8.1 lists —
  `{ mint, creator, amount: 30_927_835_051_546, unlock_fdv_lamports,
  granted_at, claimed_at: 0, bump, vault_bump, unlock_window_seconds,
  challenge_band_bps, armed_at: 0, armed_fdv_lamports: 0 }`.
- `["quote_vault", mint]`: the native-SOL quote lock (§8 F2b).
- `["split", mint]`, `["gold", mint]`, `["gold_vault", mint]`,
  `["extra-account-metas", mint]`, `["market", mint]`, `["bigred_state", mint]`
  exactly as a Gold launch.

### 5.3 Packet size — the one build risk to measure first

The split create already sits near the 1,232-byte legacy limit: that is why
the first buy was moved to a second transaction. Zero Capital adds four
account keys (~128 B of keys plus metas) and no arguments. It is likely to
fit — the marketing optionals are passed as the program id when off, so most
of the list is already present — but it must be **measured in the localnet
test before the UI is wired**. If it does not fit, the fallback is a v0
transaction with an address lookup table holding the eight program/sysvar
keys; neither the instruction nor the program changes.

**Measured 2026-11-06 — it fits. See §9.**

### 5.4 The app

- **`LaunchCreateInline.tsx`**: a third *selectable* card in
  `CONTRACT_OPTIONS` beside Big Red and Gold Standard (Bagwork stays shown and
  unselectable); `ContractPick` gains `"zerocap"`. The card's sliders are
  free (§8 F1: hour iff holders > 0), the opening-buy input is hidden, and the supply
  line is honest — as built (`ZEROCAP_SUPPLY_LINE`, §8 F5): "1.03B total — 1B
  on the curve, 30,927,835 (3% of supply) minted for you at creation. No SOL
  needed." Solana only: on Robinhood the
  card is shown greyed with "Solana only for now" (the Bagwork pattern), never
  silently mapped to Gold.
- **`programs.ts`**: `buildCreateLaunchZerocapInstruction` beside
  `buildCreateLaunchSplitInstruction`; `deriveZerocapGrant(mint)`;
  `NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID` with the same sentinel/unset handling
  as the other program ids ("unset means the kind is unavailable").
- **`useSigma.ts`**: `createZerocapLaunch` — the transaction in §5.1;
  `launchPipeline.ts` routes `contractPick === "zerocap"` to it with the
  first-buy amount forced to 0.
- **Record and read-back**: `/api/launchpad/metadata` accepts the pick and
  records it; `prisma/schema.prisma` gains `TokenLaunch.zeroCapGrant BigInt?`
  (base units; null = not a Zero Capital launch) via ONE CREATE/ALTER-ADD-only
  SQL file, unapplied (hard rule 3, `TOKEN_CONTRACTS_SPEC.md` §0). The
  indexer decodes `ZeroCapGranted` as a fourth event kind. `badges.ts` gains
  `"zeroCap"` in the contract vocabulary (display tiebreak: bigRed > zeroCap >
  split), the popover printing the grant and the split beside it.
- **FDV / supply surfaces**: anywhere the app derives supply from
  `TOTAL_SUPPLY` instead of `mint.supply` shows a 3% low FDV for these
  tokens; `fees.ts`'s `GRADUATION_MARKET_CAP_USD` copy is the first place to
  look. Read the mint.

## 6. Build order, tests, and the gates this trips

The repo's rule: deployed programs change by appends only, and every
cross-pin and capacity is gated. Zero Capital trips these, each deliberately:

1. **`programs/sigma-zerocap`** (new crate; `Cargo.toml` workspace picks up
   `programs/*`): `ZeroCapGrant`, `record_grant`, `GRANT_BPS`,
   `LAUNCHPAD_PROGRAM_ID` pin, `LAUNCHPAD_MARKET_SEED` mirror. Unit tests:
   the grant arithmetic (`3.0e13`, exact), the 89-byte layout and
   discriminator pin (`sha256("account:ZeroCapGrant")[..8]`), the market-PDA
   gate. Keypair generated by the build, kept in `~/.sigma-keys/` and the
   Desktop private folder like the others (`docs/KEY-MIGRATION.md`); id into
   `Anchor.toml [programs.localnet]`, `scripts/test-localnet.sh
   PROGRAM_NAMES`, and `scripts/verify-launchpad-id-parity.ts BUILD_COUPLED`
   (its launchpad cross-pin, like gold's and bagwork's).
2. **Launchpad append**: `sigma-zerocap = { path, features = ["cpi"] }` in
   `programs/sigma-launchpad/Cargo.toml`; `create_launch_zerocap` +
   `CreateLaunchZerocap`; the `Option<GrantAccounts>` on the shared body;
   error 6103 `ZeroCapGrantMismatch`; event `ZeroCapGranted`. Gates to
   update on purpose: `verify-fee-invariants` §4c (error roster 6062–6102 →
   6103; the `split | bigRed` badge vocabulary) and §4d (the 2-selectable +
   1-shown card shape); `verify-deployed-idl-parity` §A/§B (appends only — the
   split body's new parameter must leave v1/v2 byte-identical) and
   `PROGRAMDATA` (the launchpad `.so` is 1,504,344 B of 1,612,928 B; one
   instruction and one CPI should fit in the 108,584 B of headroom — the gate
   measures it; if not, `solana program extend` first, as on 2026-10-16).
   `scripts/verify-gold.ts` offsets are unaffected (no Gold layout change).
3. **`tests/zerocap.ts`** (localnet, `LOCALNET_PORT=18899`, modelled on
   `tests/gold.ts` with a 10/20/20 split and a team wallet): create → the §5.2
   facts to the base unit; the transaction's serialized size (§5.3); a second
   grant is impossible (mint authority None); `record_grant` from a non-market
   signer is refused; a posing grant PDA / an ATA owned by someone else is
   `ZeroCapGrantMismatch`; a buy and a sell outside the hour route the 50-bps
   leg 10/20/20 to the lamport exactly as `gold.ts` proves for its fixture;
   inside the hour the holders cut is waived; the dev sells part of the grant
   into the curve and `real_token_reserves` rises by exactly `received`;
   graduation seeds 206.9M and the leftover stays in the vault; with a
   marketing allocation on, supply is `1e9 × 1.05` tokens plus the
   30,927,835,051,546-base-unit grant (it does not move with the slider) and
   both buckets are where they should be.
4. **App** (§5.4), then `npm run verify:all` with the three gates above
   updated in the same change, never read as breaks.
5. **Deploy** (founder's go, devnet first, the 2026-10-16 order): the new
   program first — nothing else references its id until the launchpad does —
   then the launchpad; byte-for-byte chain dump before `--record`; move
   `DEPLOYED_COMMIT`, `PROGRAMDATA` (add `sigma_zerocap`) and
   `deployed-program-fingerprints.json` together; set
   `NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID` last so the card appears only when
   the chain can serve it.

## 8. FINALIZED (founder, 2026-11-06 — "finalized spec") — this section wins over §2–§7 where they differ

The founder's spec, pinned, and the four things it changes:

- **F1 Free sliders.** Team / dev / community (holders) are three free sliders
  summing to the 50-bps leg; the creator may zero any of them. No
  holders-required rule; the hour follows `holders_bps` as on every split
  (`hour_utc` 0–23 iff holders > 0, else 255). §4's "Gold's constraints"
  paragraph and §7.4 are closed. Verified this turn (founder change 1, a
  pointer the integrator confirms): on chain
  `programs/sigma-launchpad/src/lib.rs:1014-1026` requires only
  team + dev + holders == the leg, `team_wallet` iff team > 0 and the hour
  iff holders > 0 — no holders-required rule; the same rules and no per-pick
  holders minimum in `validateLaunchSplit`
  (`src/lib/solana/launchSplit.ts:230-313`); `LaunchCreateInline.tsx`
  gates only the hour picker on `holdersBps > 0`.
- **F2 The grant is FROZEN until a $30K market cap, then liquid.** (Raised
  from $10K by the founder on 2026-11-08: `UNLOCK_MCAP_USD` is 30,000 and
  every surface says $30K; the chain's lamport threshold moves only when the
  authority sends `set_unlock` on each cluster — grants stamped before a
  retune keep their stamped unlock. Devnet retuned the same day with
  `scripts/set-zerocap-unlock.ts --usd 30000 --sol-usd 88 --execute`:
  ZeroCapConfig 6CfRibWW… 112,107,623,318 → 340,909,090,909 lamports
  (340.909 SOL ≈ $30K at $88), window 3,600 s and band 1,000 bps unchanged,
  sig cs85DvZm…, slot 520,162,302. Mainnet gets its own `initialize_config`
  at launch.) A launch
  opens around $3K FDV (1.03e9 tokens × 30 / 1.073e9 SOL ≈ 28.8 SOL). So the
  grant cannot land in the creator's ATA at create — a Token-2022 mint with
  no freeze authority has nothing that can hold it there. It lands in a
  **vault owned by `sigma_zerocap`** and the creator **claims** it once the
  curve's FDV crosses the threshold. §7.3 is closed in that direction. The
  founder's sentence "mint the grant to the creator's ATA" is read as "for
  the creator" — the ATA is the claim's destination.
- **F3 The threshold is a program fact, not a creator argument.** There is no
  SOL/USD rate on chain (the app reads `/api/oracle/sol-usd`; Big Red's
  TARGET_MCAP converts client-side and would let a hand-built create stamp a
  1-lamport unlock). So `sigma_zerocap` carries `ZeroCapConfig
  ["zerocap_config"] { authority, unlock_fdv_lamports, bump }`, set by Sigma's
  authority (`initialize_config`, `set_unlock`) and kept at ≈$30K as SOL
  moves — the same authority-tuned-parameter shape as the launchpad's
  `Config`. `record_grant` reads it and **stamps the value into the grant**,
  so a later retune never moves an existing launch's unlock. The create keeps
  **exactly the eleven arguments** of `create_launch_split_v2`, as the spec
  says. `initialize_config` is gated on the program's **upgrade authority**
  (the ProgramData account, as the launchpad's own InitializeConfig is), so
  the singleton cannot be claimed by a bot watching the deploy, and
  `set_authority` lets the key rotate.
- **F2a What the freeze is — stated so it is accepted knowingly (review,
  2026-11-06).** The unlock is a **spot** test: `claim` compares the curve's
  FDV at the instant of the call. On a constant-product curve the creator can
  buy the price across the threshold (≈15.8 SOL from the launch FDV to ≈67
  SOL), claim, and sell back in the SAME transaction; a same-slot buyer, or
  any third-party SOL in the curve, absorbs the dump, and the creator is left
  holding ≈30.9M liquid tokens for ≈1.3% of the round-trip volume in fees. A
  reserve floor does not change that (reserves are read mid-round-trip too)
  and a two-slot arm/claim only moves the round trip across a slot. So
  "frozen until $30K, then liquid" is a **fee on an early claim, not a lock
  against one**. Built as §8.1 states it; a stronger rule (sustained FDV over
  N slots, a cliff, a drip) is an append to `claim` — nothing on the create
  moves. **Founder's call** whether the fee is enough (§7.6). *Closed by
  F2c below (founder change 2): the spot test is now the degraded mode, not
  the rule.*
- **F2b SOL only, enforced.** `claim` reads `virtual_sol` as lamports, but
  the launchpad's `init_quote_config` lets a market's creator re-denominate
  an untouched split market whose `holders_bps` is 0 — a split F1 allows — so
  a 9-decimal quote worth a fraction of SOL (or self-minted) would carry the
  "FDV" past a lamport unlock at a market cap of cents. `create_launch_zerocap`
  therefore creates the **native-SOL quote lock** (`NativeQuoteLock` at
  ["quote_vault", mint]) exactly as `create_launch_bagwork` does, so
  `init_quote_config` fails in the system program's `allocate` for the life
  of the market. One more account on the create (slot 21), 33 more bytes on
  the packet.
- **F2c The unlock is SUSTAINED, not spot (founder, 2026-11-06 — change 2;
  closes F2a and §7.6).** The grant unlocks when the curve's FDV has been
  **armed** at or above the stamped unlock, has stayed **un-challenged** for
  the stamped window, and reads at or above the unlock **again at the
  instant of `claim`**. Three permissionless-or-creator steps on
  `sigma_zerocap`, nothing on the create, nothing on the launchpad:

  - `arm()` — anyone, no arguments, pays nothing. Refused `Locked` below the
    unlock, `AlreadyArmed` if the window is already running,
    `MarketNotActive` after graduation (just claim). Stamps `armed_at = now`
    and `armed_fdv_lamports` on the grant and emits `ZeroCapArmed`.
  - `challenge()` — anyone, no arguments, pays nothing. Succeeds only when
    the FDV has fallen **below the challenge level** `unlock × (10_000 −
    challenge_band_bps) / 10_000`; then `armed_at` and `armed_fdv_lamports`
    go back to 0 and `ZeroCapChallenged` carries the FDV and the level.
    Refused `NotBelowUnlock` otherwise (a refused challenge writes nothing —
    Big Red's "named error, no burnt state" rule), `NotArmed` when there is
    nothing to reset.
  - `claim()` — the creator, accounts unchanged. Refused `Locked` (FDV below
    the unlock NOW — the band does not apply at the ends), `NotArmed`,
    `WindowNotElapsed` (`now − armed_at < unlock_window_seconds`); otherwise
    the vault moves as before. `status != Active` still unlocks at once:
    the curve is gone and its `virtual_*` no longer mean a price. `claim`
    leaves `armed_at` as it was.

  **Why a challenge rather than an accumulator.** The level cannot be
  recorded where the price is made: the launchpad's `Market` is a deployed
  Borsh layout frozen at 8 + 206 bytes (its own `state.rs` records the
  AccountDidNotDeserialize history), there is no realloc anywhere in the
  program, a new named account on buy/sell fails the IDL-parity gate, and
  four swap bodies of accumulator code do not fit 2,376 bytes of programdata.
  So the record is written by `sigma_zerocap`'s own instructions reading
  `Market` by the three offsets `claim` already pins, and the chain is the
  judge in the optimistic-oracle sense: an arm is a claim that the level was
  reached, the window is the time anyone has to prove it was lost, and the
  claim's re-read is the settlement. The spot test let a creator buy across
  the threshold, claim and sell back in one transaction for ≈0.41 SOL of
  fees (F2a); a timer alone (arm, wait, claim) doubles the fee and holds
  nothing between. With a challenger running, the creator must keep ≈16 SOL
  of curve exposure **through the whole window** against anyone who sells
  into it — capital at risk, which a fee never was.

  **Why a band.** A bare challenge resets for the price of dust: a
  1,000-token sell (844 lamports of fee) moves the FDV from 67.000000003 to
  66.9998 SOL and, with a challenge in the same transaction, restarts the
  window — every window, forever, for less than a transaction fee. With
  `challenge_band_bps = 1_000` the level that must be lost is 60.3 SOL, which
  takes ≈2.35 SOL of tokens sold into the curve at the unlock price; a 5 SOL
  holder can still force ≈7.7 SOL of overshoot. The band bounds small grief,
  not whale grief, and it is the authority's dial (0 is the strict rule,
  `MAX_CHALLENGE_BAND_BPS = 5_000` keeps a challenge always reachable).

  **Sigma-tuned, stamped.** `ZeroCapConfig` carries `unlock_window_seconds`
  and `challenge_band_bps` beside `unlock_fdv_lamports`; `record_grant` COPIES
  all three into the grant, so a retune never moves an existing launch (F3's
  rule, unchanged), and refuses (`BadWindow` / `BadBand`) a config written by
  an older binary rather than stamp it. The program enforces
  `MIN_UNLOCK_WINDOW_SECONDS = 2` (so localnet can sleep through a window —
  **not a production value**) and `MAX_UNLOCK_WINDOW_SECONDS = 30 d` (an
  authority typo cannot lock a grant for years; graduation unlocks
  regardless). Seconds of `Clock::unix_timestamp`, as every window in this
  tree (snipe fee, paper-hands, marketing, stall sweep): the founder's
  "multiple blocks" is read as a time window; nothing in `programs/` reads
  `Clock.slot` and a slot is not a wall-clock promise. **Recommended
  production tuning: `unlock_window_seconds = 3_600`, `challenge_band_bps =
  1_000`**, set at `initialize_config` and retuned by `set_unlock`. The
  localnet suite stamps window 3 / band 1,000 and waits one window on the
  wall clock; a production-length window is never run end to end — the
  elapsed rule is pinned by `cargo test` with `now` as an argument
  (`window_elapsed_rule`, `unlock_state_in_order`), the paper-hands precedent.

  **What this is, and is not — accepted knowingly.** The chain samples the
  price at the arm, at each challenge and at the claim, never continuously:
  "sustained" means *nobody could show it fell*. The lock is therefore only
  as honest as the challenger. Sigma's indexer sees every launchpad trade
  and runs the challenge crank (a funded hot key, `ZEROCAP_CRANK_KEYPAIR`;
  unset means off, logged once, the zerocap leg's own gate shape), plus a
  periodic sweep over armed grants so a dip the subscription missed is still
  challenged; anyone else may run one too. This is a new operational
  dependency with a funded hot key and nothing on chain enforces it. If no
  one challenges during a dip the rule degrades to the timer (two reads a
  window apart, ≈0.82 SOL of fees) — never to a brick, and never below the
  spot test as built. An honest creator floats ≈16 SOL for the window to
  free a grant worth ≈1.9 SOL at the unlock, and a 1 SOL sniper positioned
  before the lift costs them ≈1.5 SOL on exit; ordinary holders selling into
  an honestly hovering launch reset it too — that is the market, and the
  card must say so ("a sell below X SOL resets the hold"). "Zero capital" is
  true of the create, not of an early claim; the card says so. `arm` is
  permissionless, so a stranger can start the creator's clock at a pump the
  creator did not choose — harmless, since `claim` re-reads, but the card
  reads "Armed" regardless of who armed. The window length is the dial:
  longer is more honest and more exposure.
- **F4 EVM-generic shape.** Nothing in the instruction is Solana-specific
  beyond the mint-to: no chain arg, no price arg, the grant size and the
  unlock live on the program. A Robinhood variant is the same eleven inputs
  plus a factory that mints into a lock contract. Solana only for v1.
- **F4' EVM-generic, kept (founder change 4).** Nothing new reaches the
  create: the eleven inputs, the 22 slots and the packet are as F4 states.
  `arm / challenge / claim` on `block.timestamp` is the same state machine
  inside a lock contract, so a Robinhood variant inherits the rule.
- **F5 "Exactly three percent of final supply"** in the spec sits beside
  "thirty million" and "about ninety-seven point one percent" in the same
  paragraph. First built as 30,000,000 flat (97.087%) and flagged (§7.2).
  **Built as exactly 3% of final supply (founder, this turn — change 3)**:
  30,927,835.051546 tokens (§3). §7.2 closed. The overrule was one
  constant's base and one divisor in `grant_amount`. ONE constant, as the
  founder named it: "final supply" is curve + grant; a marketing bucket (F1
  allows one on a Zero Capital launch) is minted on top and dilutes the curve
  and the grant alike — the grant does not follow the slider (2.51% of the
  mint at 2,000 bps; pinned per slider end). Every surface's "3% of supply"
  carries that meaning, and the dashboard card shows the real share off
  `mint.supply`.

### 8.1 The interface, as built

```
programs/sigma-zerocap  (new; own id; LAUNCHPAD_PROGRAM_ID pinned like gold's)
  program id 4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2 (undeployed; layouts moved before the first deploy)
  const GRANT_BPS: u16 = 300            // of the FINAL supply → grant = total × 300 / 9_700, floored
                                        //   = 30_927_835_051_546 base units (30,927,835.051546 tokens)
  const BPS: u64 = 10_000
  const MIN_UNLOCK_WINDOW_SECONDS: i64 = 2 · MAX_UNLOCK_WINDOW_SECONDS: i64 = 2_592_000 · MAX_CHALLENGE_BAND_BPS: u16 = 5_000
  const CONFIG_SEED = b"zerocap_config"; GRANT_SEED = b"zerocap"; VAULT_SEED = b"zerocap_vault"

  ZeroCapConfig ["zerocap_config"]  59 B  (8 + 51, Borsh, no padding; disc [114,13,242,146,187,68,163,17])
                                          { authority: Pubkey @8, unlock_fdv_lamports: u64 @40, bump: u8 @48,
                                            unlock_window_seconds: i64 @49, challenge_band_bps: u16 @57 }
  ZeroCapGrant  ["zerocap", mint]   132 B (8 + 124; disc [187,216,221,56,97,3,61,162])
                                          { mint @8, creator @40, amount: u64 @72, unlock_fdv_lamports: u64 @80,
                                            granted_at: i64 @88, claimed_at: i64 @96 (0 = unclaimed),
                                            bump: u8 @104, vault_bump: u8 @105,
                                            unlock_window_seconds: i64 @106, challenge_band_bps: u16 @114 (both stamped),
                                            armed_at: i64 @116 (0 = unarmed), armed_fdv_lamports: u64 @124 (0 when unarmed) }
                                          new fields APPENDED after the bumps so every existing client offset stays true
  vault         ["zerocap_vault", mint] Token-2022 token account, authority = the grant PDA (unchanged)

  initialize_config(unlock_fdv_lamports: u64, unlock_window_seconds: i64, challenge_band_bps: u16)
                                           [authority (signer, mut), config (init), system_program, program_data]
                                           authority signs & pays; once; `program_data` (ProgramData PDA under
                                           the BPF upgradeable loader) must name the signer as upgrade
                                           authority — the launchpad's InitializeConfig gate; checks in
                                           order: unlock > 0 (BadUnlock), window ∈ [MIN, MAX] (BadWindow),
                                           band ≤ MAX (BadBand); emits ZeroCapUnlockSet
  set_unlock(unlock_fdv_lamports: u64, unlock_window_seconds: i64, challenge_band_bps: u16)
                                           [authority (signer), config (mut, has_one authority)]
                                           same three checks, same order; existing grants keep their stamps
  set_authority(new_authority)             authority signs; hands the config to a new key (≠ default)
  record_grant(amount)                     CPI-ONLY: [market (signing PDA ["market", mint] under
                                           LAUNCHPAD_PROGRAM_ID), payer (signer, mut), mint, config,
                                           grant (init), vault (init), token_program (Token-2022),
                                           system_program]; creates the grant AND the vault; requires
                                           amount > 0, mint.mint_authority == market; re-checks the
                                           config's rule (BadUnlock / BadWindow / BadBand — a config from an
                                           older binary is refused, never stamped); stamps unlock, window
                                           and band into the grant; armed_at = armed_fdv_lamports = 0;
                                           emits ZeroCapGranted (six fields)
  arm()                                    ANYONE signs (caller), no args, pays nothing:
                                           [caller (signer, not mut), grant (mut, ["zerocap", mint], has_one mint),
                                            mint (read), market (owner == launchpad, PDA ["market", mint])];
                                           data = sha256("global:arm")[..8] = [230,51,249,116,166,65,21,70];
                                           refused in order: AlreadyClaimed · BadMarket · MarketNotActive
                                           · AlreadyArmed · MathOverflow · Locked (fdv < unlock);
                                           armed_at = now, armed_fdv_lamports = fdv · ZeroCapArmed
  challenge()                              ANYONE signs, no args, pays nothing: same four accounts, same
                                           order, same constraints (one Accounts struct, `Arm`);
                                           data = sha256("global:challenge")[..8] = [16,107,14,39,244,150,81,187];
                                           refused in order: AlreadyClaimed · BadMarket · MarketNotActive
                                           · NotArmed · MathOverflow · NotBelowUnlock
                                           (fdv ≥ unlock × (BPS − band) / BPS);
                                           armed_at = armed_fdv_lamports = 0 · ZeroCapChallenged.
                                           A refused challenge writes nothing.
  claim()                                  grant.creator signs; accounts UNCHANGED and in the same order:
                                           [creator (signer, mut), grant (mut, has_one mint, has_one creator),
                                            mint, vault (mut), creator_token (init_if_needed ATA), market,
                                            token_program (Token-2022), associated_token_program,
                                            system_program; remaining = Gold's hook extras];
                                           refused in order: AlreadyClaimed · BadMarket · MathOverflow, then
                                           unlock_state(fdv, unlock, status, armed_at, now, window):
                                             Locked           (Active and fdv < unlock — the band never applies here)
                                             NotArmed         (armed_at == 0)
                                             WindowNotElapsed (now − armed_at < unlock_window_seconds)
                                             … or Unlocked at once when market.status != Active;
                                           NothingToClaim if the vault is empty; hooked transfer_checked
                                           vault → creator ATA (the hook tolerates the vault's absent rows);
                                           claimed_at = now written AFTER the CPI; armed_at untouched;
                                           ZeroCapClaimed
  math    (pure, `now` is always an argument)
          grant_amount(total) = total × 300 / 9_700 floored
          fdv_lamports(supply, virtual_sol, virtual_token) = supply × virtual_sol / virtual_token (u128, floored)
          challenge_level(unlock, band) = unlock × (BPS − band) / BPS floored (band 0 → the unlock)
          window_elapsed(armed_at, now, window) = armed_at != 0 && now.saturating_sub(armed_at) ≥ window
          rule_in_range(window, band) = window ∈ [2, 2_592_000] && band ≤ 5_000
          unlock_state(fdv, unlock, status, armed_at, now, window) → Unlocked | Locked | NotArmed | WindowNotElapsed
            in this order: status != Active → Unlocked; fdv < unlock → Locked; armed_at == 0 → NotArmed;
            !window_elapsed → WindowNotElapsed; else Unlocked          (is_unlocked deleted)
  events  (disc = sha256("event:<Name>")[..8], all six pinned as literals in the lib.rs unit test)
          ZeroCapGranted    { mint, creator, amount, unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps }
                            [100,150,250,119,42,193,88,215] — two fields appended, 90 B payload
          ZeroCapClaimed    { mint, creator, amount }                              [162,187,11,82,88,51,48,32]
          ZeroCapUnlockSet  { unlock_fdv_lamports, unlock_window_seconds, challenge_band_bps }
                            [202,224,68,34,147,168,135,115] — two fields appended, 18 B payload
          ZeroCapAuthoritySet { authority }                                        [158,219,54,203,59,67,36,94]
          ZeroCapArmed      { mint, fdv_lamports: u64, armed_at: i64 }              [130,72,254,209,248,185,200,250]  NEW
          ZeroCapChallenged { mint, fdv_lamports: u64, challenge_level_lamports: u64 } [15,15,207,47,52,139,243,122]  NEW
  errors  6000 Unauthorized · 6001 BadUnlock · 6002 BadAmount · 6003 MintAuthorityNotMarket · 6004 NotCreator
          · 6005 Locked · 6006 AlreadyClaimed · 6007 BadMarket · 6008 NothingToClaim · 6009 MathOverflow (unchanged);
          APPENDED 6010 BadWindow · 6011 BadBand · 6012 MarketNotActive · 6013 AlreadyArmed · 6014 NotArmed
          · 6015 WindowNotElapsed · 6016 NotBelowUnlock
  Market read BY OFFSET (no crate dep — the launchpad depends on this crate): owner == LAUNCHPAD_PROGRAM_ID,
  key == PDA ["market", mint]; virtual_sol @73, virtual_token @81, status @161 (0 Active, 1 Graduated).
  fdv_lamports = supply × virtual_sol / virtual_token  (u128, floored)

programs/sigma-launchpad — APPENDED
  create_launch_zerocap(<the eleven args of create_launch_split_v2>)
  accounts: CreateLaunchSplit's list + zerocap_config (read) + zerocap_grant (mut, created by CPI)
            + zerocap_vault (mut, created by CPI) + zerocap_program
            + quote_lock (mut, `init` NativeQuoteLock at ["quote_vault", mint] — F2b; 22 slots in all)
  body: the split checks → gold initialize CPI → write LaunchSplit → CPI record_grant(GRANT)
        → mint TOTAL_SUPPLY to the curve vault → [marketing bucket] → mint GRANT to zerocap_vault
        → revoke mint authority → open_market → MarketCreated · LaunchSplitSet · [MarketingAllocated]
  (ZeroCapGranted is emitted by record_grant). create_launch_split / _v2 byte-identical; the shared
  body takes Option<grant accounts>, None for both. Error 6103 ZeroCapAccountsMissing.
```

Order matters as it did for marketing: `record_grant` runs before the
grant's mint-to because it creates the vault the launchpad mints into.

The launchpad block above is unchanged by F2c and F5: `create_launch_zerocap`
keeps its 22 slots, no launchpad instruction, account, layout or error
moved, and it mints whatever `grant_amount` returns (now
30_927_835_051_546). Test config bound for `tests/zerocap.ts`:
`initialize_config(unlock = the file's post-3-buys FDV, unlock_window_seconds
= 3, challenge_band_bps = 1_000)`.

## 7. Open — the founder's calls

1. **Name.** "Zero Capital" is a placeholder for the program, seed, card and
   badge. Pick before step 1; renaming after the first devnet deploy orphans
   the id.
2. **Closed — exactly 3.000% of final supply** (founder change 3, §3, §8 F5).
   30,927,835.051546 tokens; "3% of supply" is now the honest phrase.
3. **The grant's liquidity.** *(Superseded by §8 F2/F2a: built as a vault +
   `claim`, frozen until the stamped unlock.)* As first specified it lands in the creator's ATA,
   sellable the moment the curve has SOL, with no paper-hands rule (that rule
   measures marketing *claims*). If the founder wants a lock, cliff or
   drip, the grant mints into a `sigma_zerocap` vault instead of the ATA and
   this program gains `claim` — an append to the new program and one account
   swap in the launchpad instruction, not a redesign. Deciding now is cheaper
   than after the first launch, because the account the grant lands in is
   wire.
4. **Closed — free sliders, §8 F1** (founder change 1). Any split summing
   to 50, hour iff holders > 0; no holders-required rule. Verified on chain,
   in `validateLaunchSplit` and in the card.
6. **Closed — a sustained rule, §8 F2c** (founder change 2). Arm /
   challenge / claim with a Sigma-tuned window and band, stamped per grant.
   The fee-shaped freeze of F2a survives only as the degraded mode when no
   challenger runs. The founder's remaining dial is the tuning (recommended
   1 h / 10%), set at `initialize_config` before the first devnet launch and
   retunable by `set_unlock` without touching any existing grant.
5. **Robinhood later?** Nothing here is chain-specific except the mint-to;
   the EVM equivalent is `SigmaLaunchToken` minting the 3%-of-curve-plus-grant
   constant into a lock contract with `arm / challenge / claim` on
   `block.timestamp` in the factory's create (§8 F4'). Out of scope for this
   version, named so the Solana shape does not foreclose it.

## 9. Measured (2026-11-06, localnet, the sustained-unlock / exact-3% build of this tree)

Everything below was measured on the bytes in `target/deploy` after the
founder's four changes landed (`anchor build` exit 0, no BPF frame overflow in
the log; launchpad .so sha256 33e894d0…, zerocap .so sha256 75ce5c5d… after the
review-fix pass — comments and one unit test moved, not a byte of either size), by
`LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/zerocap.ts`,
28 specs passing in 23 s (one wall-clock wait of 3 s at F8), and
`… tests/gold.ts`, 35 passing + 2 pending — Gold's create is untouched by the
append.

| What | Measured | Limit | Headroom |
|---|---|---|---|
| Create transaction, serialized, both signatures | **1,160 B** | 1,232 B | 72 B — **no ALT needed**; unchanged by the hold, as expected: the grant row grew by CPI rent, not by packet |
| Account keys in the create transaction | 22 (one instruction's 22 slots; 17 are the split create's, 4 Zero Capital, 1 quote lock; asserted, not only printed) | 64 | — |
| `create_launch_zerocap` compute (two runs, this build, no marketing bucket) | 148,910 and 165,410 CU | budget set to 300,000 | spread across all runs 132,813–165,410; marketing-on branch not measured |
| `sigma_launchpad.so` | 1,610,552 B — the same byte count as the pre-change build; only `grant_amount`'s divisor and two doc comments moved | PROGRAMDATA 1,612,928 B | **2,376 B** — one more small append will not fit; `solana program extend` before or with the next upgrade |
| `sigma_zerocap.so` | 410,576 B (was 392,152 B; +18,424 B for `arm` / `challenge` and the state machine) | fresh deploy, size free | — |
| FDV at launch (1,030,927,835,051,546 × 30e9 / 1.073e15) | 28,823,704,614 lamports ≈ 28.82 SOL (a standard launch at the same price: 27,958,993,476) | unlock is Sigma-tuned (ZeroCapConfig) | launches below the unlock → Locked (F1 asserted) |
| Grant | 30,927,835,051,546 base units = 30,927,835.051546 tokens — exactly 3% of the 1,030,927,835,051,546 final supply with no marketing bucket, floored at the ninth decimal of a percent (grant/final × 1e11 = 2,999,999,999); one constant, so a bucket dilutes it (2.86% at 500 bps, 2.51% at 2,000 — pinned) | — | curve holders 97.000% with no bucket |
| ZeroCapConfig / ZeroCapGrant rows | 59 B / 132 B (were 49 / 106; appended fields at 49 / 57 and 106 / 114 / 116 / 124, read raw and compared with the Anchor decode on every row read) | — | rent only |
| The hold, on localnet | window 3 s, band 1,000 bps stamped per grant; arm → WindowNotElapsed → (challenge resets on a sell-all that lands below the level) → re-arm → one wait → Locked on an un-challenged dip → claim | production 3,600 s / 1,000 bps (§8 F2c) | production-length windows are pinned by `cargo test` (`window_elapsed_rule`, `unlock_state_in_order`), never executed end to end — no clock warp on this localnet |

**Deploy-plan note.** Headroom after this build, ON MAIN'S BINARY: **2,376 B**
(1,610,552 of 1,612,928 B). **SUPERSEDED at handoff** — see §11: on
`claude/pre-mainnet-fixes` the launchpad with this append builds to
**1,805,864 B** (the branch carries v3 create, fee vaults, the presale
deadline and more), and that branch's record says devnet was redeployed at
db12bb06 with a 1,811,064 B binary, so the 1,612,928 B programdata figure no
longer describes the chain either. `solana program extend` is a NUMBERED STEP of
the deploy plan, run before the launchpad upgrade with the figure read from
`solana program show` on the day — never discovered at the upgrade.

One test expectation moved during integration, deliberately: F7's claim after
a successful `challenge` is `Locked`, not `NotArmed` — the sell that made the
challenge possible left the FDV below the unlock, and `unlock_state` answers
the level before it looks at `armed_at` (`math.rs`). `challenge` itself checks
`armed_at` first, so the second challenge is `NotArmed` as written. The program
is the design's; the spec's title and assertion say why.

Gates on this tree, all re-run after the build: verify:fees,
verify:launchpad-id-parity, verify:badges (fixture 30927835051546),
verify:indexer, verify:test-constants, verify:token-decimals,
verify-client-ordinals (385 OK; §2h pins the four-slot arm / challenge and
derives the 59 / 132 layouts from the IDL), verify-caller-accounts (the two
new four-account instructions resolve against the fresh IDL),
verify-gold, cargo test (39 gold + 76 launchpad + 11 zerocap — the 76th is
`zerocap_grant_share_tests`, the grant's share pinned at marketing 0 / 500 /
2,000 bps),
`tsc -p tsconfig.test.json` — all green. `verify-deployed-idl-parity` §B green
(launchpad 33/33 instructions, 103/103 errors pre-existing identical; +1
instruction `create_launch_zerocap`, +1 error `ZeroCapAccountsMissing`, the
only appends; DEX 9/9, Gold 8/8, NFT royalty 3/3 unchanged); §C reads
"bytecode moved" for the launchpad **by design** — the fingerprint record
describes the 2026-10-18 deployed binary and is re-recorded only after the
devnet deploy with the chain dump reachable (§D could not reach devnet from
this run). `tsc -p tsconfig.json` carries the two pre-existing errors in the
unrelated, uncommitted filters work.

Not measured here: the create with a marketing bucket on (compute only; the
packet does not change — the optional slots are present either way), a
production-length window end to end (see the hold row), the dashboard card in
a browser against a live grant, the challenge crank end to end (needs a funded
`ZEROCAP_CRANK_KEYPAIR` and an indexer run), the metadata route's chain read
against a live RPC, and chain parity (nothing is deployed; the
`prisma/sql/2026-11-06-zero-capital.sql` columns — now three — are unapplied).

## 10. Zero Capital + 20% marketing, measured (2026-11-06, localnet)

The founder's question (2026-11-06): one `create_launch_zerocap` with
`marketing_bps = 2_000` (the slider's end) and the smallest window the program
allows (24 h), on the 10/20/20 split with a real team wallet — does the packet
still fit, does the accounting add up, does the sustained-FDV unlock arm and
claim against the COMBINED supply? Measured by
`LOCALNET_PORT=18899 SKIP_BUILD=1 bash scripts/test-localnet.sh tests/zerocap-marketing.ts`
(`npm run test:anchor:zerocap-marketing`) on the same `target/deploy` bytes as
§9. Figures from the gap-closing pass (the second pair of runs, below); the
first pair differed only by a blockhash flake and a fixture that has since
grown. Nothing was patched: the file reports, it does not work around.

| What | Measured (chain, not the test's constants) | Limit / expectation | Result |
|---|---|---|---|
| Create transaction, serialized, both signatures | **1,224 B** (both runs) | 1,232 B legacy cap | **8 B headroom** — no ALT needed; 64 B over §9's 1,160 B no-bucket create, exactly the two marketing PDAs that were Anchor's `None` (program id, deduplicated) there |
| Account keys in the create transaction | **24** (asserted `==`, not only printed) | 64 | §9's 22 + `["allocation", mint]` + `["marketing_vault", mint]` |
| `create_launch_zerocap` compute, marketing ON | 155,777 / 181,277 CU (first pair) · **163,277 / 157,277 CU** (gap-closing pair) | **300,000** — the budget the APP sets (`useSigma.ts:785` `ZEROCAP_LAUNCH_COMPUTE_UNITS`), now asserted `≤`; the file's own 1,000,000 `CU_LIMIT` is only the measuring ceiling, asserted `<` | ≥ 118,723 CU headroom in every run; the run-to-run spread (155–181k, §9 saw 132–165k with no bucket) is not explained — it is the launchpad's top-level `consumed` line, CPIs included |
| `mint.supply` | **1,230,927,835,051,546** base units = 1e15 curve + 2e14 bucket + 30,927,835,051,546 grant ≈ 1.23 B tokens; mint and freeze authority `None` | §8 `final_supply(2_000)` | asserted exactly, re-asserted after the claims and after the grant claim (a claim is a transfer, never a mint) |
| Curve vault `["vault", mint]` | **1,000,000,000,000,000** | 1e15 | the curve never sees the bucket or the grant; reserves are a standard launch's (vs 30e9, vt 1.073e15, real 793.1e12) |
| Marketing vault `["marketing_vault", mint]`, owner = market PDA | **200,000,000,000,000** at create → **180,000,000,000,000** after the three claims | `TOTAL_SUPPLY × 2_000 / 10_000` | a REAL 100-leaf farmed tree (3 claimants + 97 fillers, 7-hash proofs; `participant_count` 100 is now the tree's true leaf count): m1 (40 / 1,000 points) paid 8e12, m2 (10 / 1,000) paid 2e12 — each `reserved × points / total`, below the 1e13 cap; **m3 (100 / 1,000) has a 2e13 share and is paid exactly 1e13 — the per-wallet cap branch** (`marketing/math.rs` `entitlement`, `min(share, cap)`), its claim row and `MarketingClaimed.amount` record the capped figure and a re-claim is `MarketingNothingToClaim`; balances read off the claimants' ATAs; `claimant_count` 3, `total_claimed` 2e13; every claim's own **block time** < `trading_starts_at` (margin 28 s of the 30 s delay, printed as `ZEROCAP_MKT_PREOPEN_MARGIN_SECONDS`) and a buy was `TradingNotOpen` |
| Zero Capital vault `["zerocap_vault", mint]`, owner = grant PDA | **30,927,835,051,546** at create → **0** after the claim | the chain constant; asserted `!== 30,000,000,000,000` | the grant did not move with the slider; `ZeroCapGranted.amount`, the grant row, the vault and the creator's ATA after `claim` all read the same figure |
| Grant share the dashboard card renders (`ZeroCapGrantCard.tsx:136` `formatShare(grant.amount, mint.supply)`, called at `:301`) | **"2.51"** (floor of 251.256… bps); to nine decimals grant 2.512562814 % · curve 81.239530988 % · bucket 16.247906197 % | the honest diluted figure; `!== "3.00"`; matches lib.rs `zerocap_grant_share_tests` (2_000 → 2_512_562_814) | asserted via a verbatim copy of the card's one line (the card is a `"use client"` .tsx the test tsconfig cannot import) — the copy is now **gated**: spec (f) reads the card's source and fails if the line `return (Number((amount * 10_000n) / supply) / 100).toFixed(2);` or the call site `formatShare(read!.grant.amount, read!.mintSupply)` is no longer there exactly once (found at `:136` / `:301` this run). The card is still not rendered in a browser |
| FDV at launch (`mint.supply × 30e9 / 1.073e15`, floored) | **34,415,503,309 lamports** ≈ 34.42 SOL | no-bucket §9 figure 28,823,704,614 | the bucket raises the launch FDV 19.4 % at the same price; below the stamped unlock → `claim` Locked, `arm` Locked, `challenge` NotArmed |
| Unlock stamped on the grant (this file's `ZeroCapConfig`: FDV after three mirrored 1 SOL buys WITH the 1.23e15 supply, window 3 s, band 1,000 bps) | **41,544,388,827 lamports** | > launch FDV | the no-bucket file (`tests/zerocap.ts`) stamps 34,794,295,500 for the same three buys |
| SOL that lifted the chain's FDV across the unlock, solved from the live reserves | **2,999,999,999 lamports**, sent as **2,998,999,999 + 1,000,000** (one `MIN_BUY_LAMPORTS` short, then the minimum buy — the curve refuses a 1-lamport top-up, so the probe is one minimum buy short, not one lamport) | — | ≈ 3 SOL in both files BY CONSTRUCTION — the unlock scales with the supply, so the lift does not. **The direct on-chain probe:** after the short buy the chain's FDV is below the unlock and `arm` returns **Locked on chain** (nothing written: `armed_at` / `armed_fdv` 0). After the top-up the chain's FDV is **41,544,388,827** (== the unlock, to the lamport) while the FDV on the no-bucket supply at the same reserves is **34,794,295,500** < unlock — so an `arm` reading anything but `mint.supply` would still be Locked; it armed, and `armed_fdv_lamports` (raw offset 124) equals the combined-supply figure |
| The hold | (before the arm: Locked on the short buy, then) claim → NotArmed · a stranger arms · claim → WindowNotElapsed · stranger's claim → NotCreator · one 3 s wait on the validator's clock · `claim` moves exactly 30,927,835,051,546 to the creator's ATA (created by the claim), vault 0, `claimed_at ≥ armed_at + 3` · AlreadyClaimed / NotCreator afterwards | §8 F2c state machine | conservation after everything: curve vault + h2's two buys = 1e15; + marketing vault + three claims + creator's ATA = 1,230,927,835,051,546 |

**Result per spec** (`tests/zerocap-marketing.ts`, gap-closing run): (a)
packet, bytes AND compute — pass · (b) mint — pass · (c) three buckets — pass ·
(d) grant row — pass · (e) airdrop before the open, 100-leaf tree, cap branch —
pass · (e) settle refused during the window — pass · PENDING: the window's end
(settle burns the 1.8e14 remainder; 24 h floor, no clock warp — pinned by
`marketing/math.rs` unit tests, as `tests/marketing-bolt-on.ts` pins it) ·
(f) dashboard share "2.51", not "3.00", card source gated — pass · **(f) the
same card with the bucket OFF reads "3.00" — FAIL, renders "2.99"** · (g) FDV
at launch — pass · (h) the hold against the combined supply, with the on-chain
Locked probe — pass · (i) after the claim — pass. **10 passing, 1 pending,
1 failing, 41 s.** The run before it (same tree) also had the gate's own first
draft red: it compared the card's line against `formatShare.toString()`, and
the test loader rewrites `10_000n` to `10000n`; the gate now compares the
card's source against this file's source. Not a program finding.

**The founder's loose figures vs the chain constant.** The brief says the grant
"stays at 30,927,835 base units" and "the grant vault holds exactly 3e13". The
constant is **30,927,835,051,546 base units** (30,927,835.051546 tokens;
`TOTAL_SUPPLY × 300 / 9_700`, floored — §3, §8 F5, `sigma_zerocap::math::grant_amount`).
"30,927,835" is the token figure with the decimals dropped, and 3e13 would miss
the vault by 927,835,051,546 base units; the test asserts the chain constant
exactly on the event, the row, the vault and the claimed ATA, and asserts the
vault is NOT 3e13. The brief's "about 2.5 percent" is "2.51"; "around 1.23
billion" is 1,230,927,835.051546 tokens.

**What is proven and what is not.** Proven on chain: the packet, the three
mints and their sum, two leaderboard claims paid to the base unit before the
open, the arm/claim state machine against the combined supply. Also proven on chain now:
the per-wallet cap branch (m3's 2e13 share paid as 1e13), claims with 7-hash
proofs out of a real 100-leaf tree whose leaf count is the published
`participant_count`, `arm` Locked on chain one minimum buy short of the lift
and armed only where the combined supply (not the no-bucket supply) crosses
the unlock, and the create's compute under the app's 300,000 budget. Not
proven here: the burn of the unclaimed 180,000,000 tokens at the window's end
(the validator cannot reach it; the 97 filler leaves' entitlements stay in
that remainder), the threshold as a chain rule (`participant_count` is still
the publisher's assertion by design — `marketing/math.rs:160` — the test only
makes it true), and the card in a browser (its arithmetic is copied and the
copy is gated against the card's source, not imported).

**The one failure is not the combination's — FIXED at handoff (2026-11-06).**
`formatShare` now rounds half-up to the hundredth of a percent
(`(grant × 10_000 + supply / 2) / supply`), so the no-bucket card prints "3.00"
and the 20% bucket card still prints "2.51"; spec (f) is green. The record of
the finding, as found: with the bucket OFF, the card's
`formatShare` floors `grant × 10_000 / supply` = 299.999… to **299** and prints
**"2.99% of supply"** beside copy that says "3% of supply" — the card's own
docstring (`ZeroCapGrantCard.tsx:132-133`, "3.00" with no marketing bucket),
`src/lib/zerocap/constants.ts:74-76` (`GRANT_SHARE_OF_FINAL_PCT = 3.0`, "printed
as 3.0") and §3 / §7.2 / §8 F5 ("exactly 3.000%") all state 3. Every plain
Zero Capital launch's dashboard is affected; the combined-supply figure the
founder asked for ("2.51") is unaffected (251.256… floors and rounds alike).
Pre-existing, display-only, surfaced by a spec the brief did not ask for; left
red in the combined-test turn per the brief ("don't patch it"), then fixed by
the founder's handoff instruction (round, not floor). The very first run's (e) failure was
environmental: web3.js `sendAndConfirmTransaction` with no blockhash set polls
`getLatestBlockhash('finalized')` 50 × 200 ms (`index.cjs.js:7942`) and the
validator, starved by a concurrent `tsc` and gate run, finalized nothing for
10 s. The file's `send()` now sets a `'confirmed'` blockhash and fee payer, as
`createLaunchZerocap` always did; the before-the-open proof reads each claim's
own block time rather than a later Clock, and prints the margin (28 s of the
30 s delay this run) so a slow validator is visible before it is red.

**Verdict: nothing broke.** Packet 1,224 ≤ 1,232 B, accounting exact to the
base unit at every step, the unlock arms and claims against
1,230,927,835,051,546. No reason to block Zero Capital + marketing at the app
layer. The one red spec was the no-bucket card's "2.99" vs the tree's stated
"3.00" — a rounding-display defect that existed without the marketing arm, fixed
at handoff (above).

## 11. Deploy plan (handoff, 2026-11-06 — the order is the founder's)

Measured on `claude/pre-mainnet-fixes` after the rebase (anchor build exit 0):
`sigma_launchpad.so` **1,805,864 B** (sha256 402e44e5…; 38 instructions, 116
errors — `create_launch_zerocap` and `ZeroCapAccountsMissing` = 6115 are the
only appends after the branch's own 2026-11-01 tail), `sigma_zerocap.so`
**410,576 B** (sha256 75ce5c5d…, unchanged by the rebase). The create packet is
unchanged by the rebase: **1,160 B / 22 keys** with no bucket, **1,224 B / 24
keys** at the 20% bucket (`ZEROCAP_CREATE_TX_BYTES` / `ZEROCAP_MKT_CREATE_TX_BYTES`
in the localnet logs). The devnet RPC was unreachable from the build
environment (connection refused), so the launchpad programdata's current
`Data Length` is **not recorded here** — step 4 reads it.

1. **SQL first.** Apply `prisma/sql/2026-11-06-zero-capital.sql` (three nullable
   columns on `TokenLaunch`: `zeroCapGrant`, `zeroCapClaimedAt`,
   `zeroCapArmedAt`). Nullable, so the running app is unaffected until it
   writes them; the indexer and the metadata route read them by name.
2. **Deploy `sigma_zerocap`** (fresh program, id
   `4kbeZgRkSaBf8oksHTC366SYzH531SSQcwd6VNVb6jr2`; keypair in
   `~/.sigma-keys/sigma_zerocap-keypair.json`, mirrored in
   `~/Desktop/sigma-keypairs-private/`). Size is free — a new programdata is
   sized from the buffer.
3. **`initialize_config`** on sigma_zerocap, signed by the program's UPGRADE
   AUTHORITY (the gate is `ProgramData.upgrade_authority_address`, §8 F2b):
   `unlock_fdv_lamports` = the ≈$30K FDV in lamports at the day's SOL/USD rate
   (the localnet fixture used the post-3-buys figure; retune with `set_unlock`),
   `unlock_window_seconds` = 3_600, `challenge_band_bps` = 1_000 (§8 F2c).
   `create_launch_zerocap` refuses `ZeroCapAccountsMissing` until this exists.
4. **`solana program extend` the launchpad programdata BEFORE the upgrade.**
   Read `solana program show NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma`
   → `Data Length`. The upgrade needs `Data Length ≥ 45 + <new .so bytes>`
   (the 45-byte programdata header). With this build that is **1,805,909 B**;
   extend by the shortfall plus the next append's margin:
   `solana program extend NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma <bytes>`
   (the deployer wallet funds the extra rent). On main the headroom was 2,376 B
   against a 1,612,928 B programdata (§9); on this branch the binary is 195,312 B
   larger than main's and the devnet programdata was already redeployed at
   db12bb06, so **do not assume either figure — read it**. Mainnet (fresh
   deploy, `scripts/mainnet-deploy.sh` step 9) sizes programdata from the
   buffer and deploys with NO headroom: extend there right after the first
   deploy, before the first upgrade.
5. **Upgrade `sigma_launchpad`** (append-only: `verify-deployed-idl-parity`
   §A/§B must read every deployed instruction and error unchanged, +1 / +1).
   Then `--record` the fingerprints against the chain dump.
6. **Env var LAST**: `NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID` (and `_MAINNET`),
   `SIGMA_ZEROCAP_PROGRAM_ID` for the indexer. Unset, the composer greys the
   Zero Capital card and the pipeline refuses `ZEROCAP_NOT_CONFIGURED` before
   any wallet prompt; set, the card appears only once the chain can serve it.
7. **Fund the crank keypair** `ZEROCAP_CRANK_KEYPAIR` (a dedicated hot key; fees
   only) and set `ZEROCAP_CRANK_SWEEP_SECONDS` (60). Without it the hold rule
   degrades to two spot reads a window apart (§8 F2c) — run it in production.

Branch note: the rebase onto `claude/pre-mainnet-fixes` re-seated the append on
that branch's `create_launch_split_body!` macro (a 13th parameter,
`$grant: Option<ZerocapGrantAccounts>`, `None` from the three split doors), and
the tests now thread the 2026-11-01 review's recipient fee vaults
(`["fee_vault", recipient]`, rent top-up on first credit) and a positive
`min_tokens_out` through every trade. The zerocap program itself did not change.

