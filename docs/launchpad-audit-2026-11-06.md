# Launchpad audit — claude/pre-mainnet-fixes @ 272a99fb (2026-11-06)

Read-only. Nothing deployed, nothing pushed, nothing committed. Branch is 6 commits
ahead of origin (0498e574 … 272a99fb). Measured in the worktree
`.claude/worktrees/buy-creates-ata`; devnet read live through the env RPC today.
Method: four parallel audit passes (Solana programs, EVM contracts, EVM keeper,
app wiring + gates), every substantive defect then put to three independent
refuters (correctness / impact / evidence lenses), plus a completeness critic
against the brief. Vote tallies are given per finding.

## 0. Verdict

**Nothing blocks the Solana launchpad upgrade or the sigma_zerocap first deploy
as code.** The launchpad is append-only against deployed db12bb06 (+1
instruction, +1 error), the binary fits the live programdata with 8,504 B to
spare, the Zero Capital packets and compute are exactly the brief's figures, and
every unit, gate, forge and zerocap localnet suite is green.

**Three things block the RELEASE as planned, not the code:**

1. The deployed DEX (0468e7e3) has a griefable graduation that this branch fixes;
   the DEX redeploy is absent from the deploy plan (§3.2).
2. The EVM dashboard's `removeLiquidityToCreator` ABI is the old 3-argument
   form; the branch's vault takes 4. Creator LP redeem is dead on arrival for
   any vault deployed from this tree (§3.1).
3. The full localnet suite is red (302 passing / 14 pending / **45 failing**):
   three test files were never ported to the 2026-11-04 rules, and the freshness
   gate cannot see it. Nothing on this branch has had a green full run (§3.4).

A fourth, for mainnet only: the mainnet deploy script ships a launchpad that
CPIs four programs it never deploys, and those four pin the devnet launchpad id
(§3.3).

## 1. Measured (today)

| What | Measured | Brief | Limit |
|---|---|---|---|
| `sigma_launchpad.so` | 1,805,864 B, sha256 402e44e5… | 1,805,864 | devnet programdata Data Length **1,814,368 B** (read live) → 8,504 B headroom |
| `sigma_zerocap.so` | 410,576 B, sha256 75ce5c5d… | 410,576 | fresh deploy |
| Launchpad IDL | 38 instructions / 116 errors | 38 / 116 vs deployed 37 / 115 | parity §B: 37/37 + `create_launch_zerocap`, 115/115 + `ZeroCapAccountsMissing` = 6115 |
| Zerocap IDL | 7 instructions / 17 errors (6000–6016) | — | fresh |
| Create packet, no bucket | **1,160 B / 22 keys / 151,891 CU** | 1,160 | 1,232 B / 300,000 CU |
| Create packet, 20 % bucket | **1,224 B / 24 keys / 175,260 CU** | 1,224, 8 B headroom | 1,232 B / 300,000 CU |
| `tests/zerocap.ts` | 28 passing (22 s) | — | — |
| `tests/zerocap-marketing.ts` | 11 passing, 1 pending (41 s); grant 30,927,835,051,546; supply 1,230,927,835,051,546; card "2.51"; claims land 28 s before the open; arm Locked one min-buy short, armed at FDV 41,544,388,827 == unlock | matches | the pending spec is the 24 h settle burn (clock) |
| Devnet authorities (live) | launchpad `78YMDp…`, DEX `ECPSLx…`, gold/marketing/paperhands/bagwork `2hBKiR6R…` (deploy wallet) | — | decision 19 confirmed: single hot keys |
| Devnet PDAs (live) | launchpad `config` EXISTS; `marketing_authority` **ABSENT**; zerocap `config` absent (program not deployed) | — | decision 18 still open |
| `cargo test` | launchpad 95, DEX 74, Gold 47, marketing 21, zerocap 11 — all pass | — | CI runs only launchpad/DEX/Gold |
| `forge test` | **334 passed, 0 failed** (18 suites) | 334 | — |
| `verify:market-sizes` | Deployer **20,325 (4,251 free)**, BondingCurve 22,528, Pool 11,271, BigRed 8,915, Market 14,331, LaunchFactory 14,356 (initcode 39,113), Lens 3,151, TokenFactory 3,450 | matches | 24,576; foundry.toml == compile.mjs (via_ir, paris, 0.8.26, runs 200) so measured == shipped |
| harness:evm, harness:bigred, verify:curve-parity, verify:fees (§4c incl. no-cashback), verify:gold, verify:marketing, verify:badges, verify:first-buy (35), verify:launch-tx-budget (4,213/4,213), verify:client-ordinals, verify:launchpad-id-parity, verify:caller-accounts, verify:bigred-custody, verify:test-constants, verify:token-decimals, verify:keeper-quote-detection, verify:lp-valuation, verify:secrets, tsc (app, 0 errors), tsc (tests) | all green | — | `verify:client-ordinals` hard-fails in a fresh worktree until the diamonds IDL is built/copied (known) |
| `verify:deployed-idl-parity` | §A green; §B green (append-only, above); §C "bytecode moved" for launchpad (by design), **and for DEX and Gold (not in the brief, §3.2)**; §D unverifiable (public devnet RPC refused TCP from this host; the env Helius RPC works) | — | — |
| `verify:bigred` | 2 FAILS, byte-identical on main (16 `[mint]` routes vs "exactly 13"; three routes parse the mint privately) | — | pre-existing, not this branch |
| Full localnet, both gates on | **302 passing / 14 pending / 45 failing** (18 min) | — | §3.4 |

## 2. Verified OK (short)

**Solana create path.** `create_launch_split_body!` (lib.rs:970-1256) binds the
13th parameter at :975; v1/v3 doors pass `None` (:1266, :1289), zerocap passes
`Some(grant)` (:1323). Order: Gold `initialize` CPI → `LaunchSplit` written →
2b `record_grant` CPI (gated `ZeroCapAccountsMissing`, amount from
`sigma_zerocap::math::grant_amount`, never a wire argument) → curve mint 1e15 →
bucket mint → grant mint → `set_authority(MintTokens, None)` (:1199-1210).
Freeze authority is a `None` precondition (`SplitMintNotFresh`). `record_grant`
requires `mint.mint_authority == market` under `LAUNCHPAD_PROGRAM_ID`, so only
the launchpad's CPI can record a grant. Grant = 1e15×300/9,700 floored;
2.512562814 % at 2,000 bps (pinned by `zerocap_grant_share_tests`). Marketing
claims read no `trading_starts_at`; exercised before the open on localnet.
Only `trading_starts_at` gates trading; the marketing window (`claim_end`) gates
snapshots, claims and settle, never a swap (devnet 2026-11-07).
Big Red is never part of a create; the client refuses zerocap+BigRed
(`launchPipeline.ts:360-366`); on chain nothing forbids enabling it later with
`dev_bps > 0`. Bagwork is exclusive by construction on both chains (Solana: the
mint must be exactly {TransferFeeConfig, TransferHook} vs the split macro's
exactly-one-Gold-hook rule; EVM: `KindMismatch` in the SigmaMarket constructor).
Zero Capital and marketing do not exist on EVM (documented, decision 20).

**Fee split.** Solana 130 = 50 creator / 20 LP / 60 Sigma, with
`REFERRAL_FEE_BPS = 10` carved out of the creator leg (constants.rs:127-139);
EVM 130 = 70 / 20 / 40 (SigmaFeeSplit.sol:27-31, SigmaPool.sol:161-164), no
referral constant. **The brief's "130/70/20/40" is the EVM figure only**; the
Solana figure differs by design (decision 15, CLAUDE.md). Both chains: team and
holders floored, dust to dev, locked at create, no setter; Big Red redirects
the dev cut only; Golden Hour waives the holders cut only; `SplitMissing`
keyed on the Gold hook cannot be routed around (lib.rs:2627/3128/4592/4890; DEX
:1526). fees.ts `splitCutsForTier` denominators 50/70 by chain, pinned by
verify:fees.

**Decision 6 (delay rule).** Solana `is_bundled_creator_first_buy`
(lib.rs:457-479): top-level index, this program's `Buy`, previous instruction
this program's `CreateLaunchSplitV3`, `prev.accounts[2] == mint`, signer ==
creator. CPI, wrong program, index+2, foreign create, non-creator signer are all
closed (tests/launch-delay.ts:258-297 covers all but the foreign-mint branch).
`buy_v2`/`sell`/`sell_v2` are unconditional `now >= trading_starts_at`: **Solana
quote markets have no bundled buy, confirmed.** EVM: `openingBuy` is
factory-only and timestamp-locked to `createdAt` (SigmaMarket.sol:391-408);
`launchAndBuySplitWithQuote` admits the creator's bundled buy on ERC-20-quote
markets (SigmaLaunchFactory.sol:342-376, tested SigmaMarketQuote.t.sol:665-682)
— the divergence the brief names is real and by design. Every other buy/sell
during the delay reverts on both chains, creator included.

**Graduation and snipe.** Both chains graduate at SELLOUT (`real_token_reserves
== 0`; `realTokenReserves != 0 → NotGraduatable`). "85/30" is curve geometry:
30 virtual quote × 1.073e9 / 0.2799e9 ⇒ raise ≈ 85.005 × (quote/30) — Solana
pins it against the old 85 SOL threshold (curve.rs:470-473); EVM carries it as
`GRADUATION_NUM/DEN` (SigmaCurveMath.sol:30-31) for `setQuote`'s economics check
only. Snipe: 9,900 bps → 4,950 → 2,475 → 0 over three 1-second tiers from the
open on both chains (Solana curve.rs:177-183, EVM SigmaCurveMath.sol:72-85, step
1 s on Robinhood 4663); creator exempt; taken off the gross before the 1.3 %;
clamped-fill re-derivation on both. Solana migrate debits the migration fee
after `seed_pool` (db12bb06), quote markets pay from payer up front.

**Zero Capital state machine.** `arm`/`challenge`/`claim` ordering, signer and
PDA checks, ProgramData-gated `initialize_config`, u128 FDV, saturating window,
no re-entry, no reset except `challenge` — all as §8 F2 says.

**EVM keeper.** Keeper trigger == contract trigger by construction (`canAutoFire`
shares `_sizeFiring` with `fire`); `PriceOffTwap` deferred, no revert loop;
slippage bounded on chain (1 % floors, ≤0.5 % of matured depth); dedicated key,
no deployer fallback, no committed key; chain-id preflight. 79/79 forge tests on
the BigRed/Market/QuoteEndToEnd suites.

## 3. Findings

Severity is the audit's; "blocker" means for the Solana launchpad + zerocap
devnet redeploy as planned. Votes are upheld/3 from the adversarial pass.

### HIGH

**3.1 EVM dashboard `removeLiquidityToCreator` ABI is stale — blocker for any
EVM vault redeploy, not for Solana.** `contracts/evm/SigmaBigRed.sol:681-686`
takes `(shareAmount, minQuoteOut, minTokensOut, deadline)`;
`src/lib/evm/useEvmBigRed.ts:128-137` declares and `:370-380` encodes the
3-argument form. The selector no longer exists, so "Redeem LP"
(`DashboardPanels.tsx:843`, `:1418`) reverts against a vault deployed from this
tree. The latch harness already uses the 4-arg selector
(`scripts/evm/harness-bigred-latch.mjs:107`); no gate covers the hook. Confirmed
in the tree by this session. Fix: add `deadline` to the ABI literal and the
encoder.

**3.2 Deployed DEX graduation is griefable; the fix is on this branch; the DEX
redeploy is missing from the plan.** The deployed DEX (0468e7e3) uses Anchor
`init` on the pool's ATA; this branch's `programs/sigma-dex/src/lib.rs` (comment
above the `pool_token` slot, ~:669-695) switched to `init_if_needed` after the
2026-11-01 review because ATA creation is permissionless, so anyone can
pre-create the pool PDA's ATA and leave "a graduated market with no pool to
migrate into (curve closed, ~85 SOL and the LP tokens stuck in launchpad PDAs)".
The same commit (f727f107) added the DEX fee vaults (`claim_fee_vault`, errors
6029–6033) that the app already passes (`useSigmaDex.ts:434`). Parity §B says
the DEX change is append-only; §C says its bytecode moved (574,776 → 596,232 B;
devnet programdata 759,344 B, fits). `docs/zero-capital-launch §11` names only
the launchpad. The DEX upgrade is signed by `ECPSLx…`, a different key from the
launchpad's. Blocker for the release plan: shipping the launchpad alone leaves
every graduation griefable.

**3.3 Mainnet deploy script cannot produce a working launchpad (mainnet path
only). 3/3.** `scripts/mainnet-deploy.sh` WHITELIST (:91-98) = launchpad, DEX,
Gold, bounty_escrow, prediction_escrow, diamonds_settlement. The launchpad links
`cpi` to sigma_marketing, sigma_paperhands, sigma_bagwork and sigma_zerocap
(programs/sigma-launchpad/Cargo.toml:29-53) and pins their ids
(`seeds::program = sigma_zerocap::ID` lib.rs:6336-6356; marketing :5867-5870;
`BAGWORK_PROGRAM_ID = sigma_bagwork::ID` constants.rs:493). None is deployed by
the script, step 6 rewrites none of their declare_ids, and all four hard-pin the
DEVNET launchpad id (`LAUNCHPAD_PROGRAM_ID = NLLt…Sigma`: zerocap constants.rs:54,
marketing :57, bagwork :116) that step 5 forbids reusing on mainnet. Result on
mainnet as-is: the v3 create, trading and graduation work; the zerocap,
marketing and bagwork doors and marketing graduation fail at the CPI.
`~/.sigma-keys/mainnet` is empty, so nothing is wrong on chain yet. Also stale:
mainnet-deploy.sh:143 "launchpad 1,804,128 B" (built 1,805,864); Anchor.toml:74-82
still says bagwork is "360 B OVER" and absent from the capacity table (it is in
the table at 494,216 and fits).

### MEDIUM

**3.4 The full localnet suite has never been green on this branch, and the gate
that should say so says "current". 3/3.** Run today with `BIGRED_FIRING=1
MARKETING_GRADUATION=1`, explicit file targets (no stamp written): 302 passing,
14 pending, **45 failing** — `tests/launch-referral.ts` (16), `tests/big-red.ts`
(8), `tests/bagwork.ts` (2) plus the snipe-fee and DEX-split describes inside
them. Every failure is one of two 2026-11-04 rules the fixtures predate: 19 ×
`QuoteMintHasAuthority` (6110, lib.rs:5419 — the fixtures mint quote tokens with
a live authority) and the rest read the creator's WALLET where the fee now lands
in `["fee_vault", recipient]` ("the creator was paid 0 where their FULL leg is
5000000"; "STALE SNAPSHOT: the creator's fee leg did not move"). 272a99fb ported
only gold.ts and fee-split.ts. Consequences: (a) the referral path, quote Big
Red path and Bagwork quote refusals have no executing coverage against the
shipped rules; (b) `scripts/localnet-validated.json` is the 2026-10-18 stamp (9
programs, no zerocap, 297/13) and `verify-localnet-freshness.ts:82-94` iterates
the STAMP's keys, so it cannot see a program added to `PROGRAM_NAMES` or any
source change since; (c) `.github/workflows/launchpad-gates.yml:75` runs `cargo
test` for launchpad/DEX/Gold only (no `sigma-zerocap`, no localnet); (d) neither
§11 nor mainnet-deploy.sh has a numbered full-suite step. One refuter called this
a blocker; the other two did not. Treat it as a blocker for the plan: port the
three files, run the full suite, stamp.

**3.5 Gold's bytecode moved with an unchanged IDL and is not in the plan.**
452ce498 (2026-11-05) changed `programs/sigma-gold/src/lib.rs` (the paper-hands
outflow path now goes through `paperhands::on_outflow`), +158 lines in
paperhands.rs, +58 in math.rs; §C reports 341,624 → 342,584 B. Non-wire, so §B
is silent. Decide: redeploy Gold (devnet programdata 434,568 B, fits; signed by
the deploy wallet) in the same window, or record that devnet runs the old hook
behaviour while localnet certified the new one.
**Resolved 2026-11-07: redeployed.** One-shot deploy by the deploy wallet into the
existing 434,568 B programdata, slot 519865480, sig `4LfCBWWD…`, sha256
`a36b92c4…` (342,584 B) matched byte for byte against the chain dump;
`--record=sigma_gold` re-pinned, `DEPLOYED.sigma_gold` → 13b42ee2.

**3.6 EVM `setPool` is never wired at migration; e081a04c fixed it in the UI
only, and only for shared-curve vaults. 3/3.** `SigmaBigRed.setPool` is
`onlyCreator`, one-shot (SigmaBigRed.sol:283-312); `SigmaMarket._migrateInto`
(:554-577) and `SigmaBondingCurve` migrate seed the pool with the vault as
creator-leg recipient but never connect the vault, so `fire`/`claimFromPool`
revert `NoPool` (:526, :706) until the creator clicks "Connect pool"
(`DashboardPanels.tsx:1360-1375`). That button resolves vaults only via the
shared curve's `markets(token)` (`useEvmBigRed.ts:206-220`); per-token
SigmaLaunchFactory vaults have no app surface, so the keeper reports `NO_POOL`
for them forever; and the card reads `getBalance(vault)` and renders the trigger
`/1e18` as ETH (`DashboardPanels.tsx:1319-1320`), wrong for an ERC-20-quote
vault. Funds never lost (`withdrawQuote` :656). Documented deferral
(docs/evm-bigred-keeper.md:130). If the EVM contracts are redeployed anyway, the
one append worth making is to let the curve call `setPool` from `_migrateInto`.

**3.7 EVM ship scope is split across two half-wired venues. 3/3.**
`scripts/evm/deploy-launchpad.ts:170` attests and deploys `SigmaBondingCurve`;
the app signs only its `createLaunchSplit` (`useEvmLaunch.ts:72, :399`). There is
no deploy script and no app ABI for SigmaLaunchFactory / SigmaMarket /
SigmaMarketLens (the testnet factory 0x4995CE… was a hand rehearsal). Meanwhile
e5a3a677 ported every behavioural forge suite and both harnesses to the factory
(MarketTestBase.sol; harness-fee-split.mjs:15-19; harness-bigred-latch.mjs:267-274),
so the SHIPPING curve's delay / separate-buy / item-6 behaviour is executed only
by `test_DifferentialAgainstSharedCurve` (SigmaMarket.t.sol:78-115, zero delay).
Decide which venue ships; if the curve, restore a curve-side item-6 test; if the
factory, write the deploy script and switch the app ABI.

**3.8 The EVM product cannot make the one admitted pre-open buy. 3/3.**
`LaunchCreateInline.tsx:2345` returns on the Robinhood branch before the
FirstBuyModal gate (:2377); `useEvmLaunch.ts` signs the non-payable
`createLaunchSplit` only; no TS caller of `launchAndBuySplit` /
`launchAndBuySplitWithQuote` / `openingBuy` exists. So decision 6's admitted
bundled buy is unreachable through the product and the creator buys at the open
like everyone else (correctly refused during the delay). Contract and tests
already implement the path.

**3.9 Keeper evidence is prose; the fork cycle does not exist. 3/3.**
`docs/evm-bigred-keeper.md:96-124` gives the testnet rehearsal with TRUNCATED
hashes (sweep 0x92c9…276a, fire 0xb7dec403…c1ca7, block 149810793, 488,356 gas);
no full hash, receipt or log is in the tree. The Anvil-fork cycle (launch →
Big Red fire, 533,544/563,238 gas at :84) has no script (`scripts/evm/*cycle*`
empty; `anvil` appears only in docs). Decision 3 (docs/pre-mainnet-decisions:15)
requires one. Contract behaviour is independently pinned by forge and the latch
harness, so this is auditability debt, not a correctness gap.

**3.10 Quote-mint authority rule vs the stock-pair flagship — founder decision
pending, redeploy-neutral.** `reject_hazardous_quote_mint` (lib.rs ~5380-5460,
review M-2 2026-11-01) refuses any quote mint with a live mint or freeze
authority, PermanentDelegate, DefaultAccountState=Frozen, NonTransferable or an
unknown (Pausable) extension unless it is in `QUOTE_TRUSTED_ISSUER_MINTS`. Its
own docblock says this refuses USDC/USDT/PYUSD, and docs/custom-pairs.md:598-610
records that STRCx carries `permanentDelegate` and `pausableConfig`. Today the
`QUOTE_DECIMALS_SUPPORTED = 9` gate refuses them first, so nothing live changes,
but the flagship custom pair cannot exist on Solana until someone populates
`QUOTE_TRUSTED_ISSUER_MINTS` or flips `QUOTE_ALLOW_*` — a program change and a
redeploy. Not a defect; the decision has no owner in the decisions doc.

### LOW

**3.11 Zero Capital FDV on a marketing-on mint. 3/3 (downgraded from medium).**
`arm`/`challenge`/`claim` read `mint.supply` live (sigma-zerocap lib.rs:208,
233, 259). At 2,000 bps the unlock is reached at a 19.4 % lower token price than
a bare zerocap launch, and the permissionless `settle_marketing` burn
(marketing/mod.rs:685-700) can cut supply by up to 16.2 % in one instruction,
more than the recommended 1,000 bps band, so a settle during an armed hold can
make `challenge` pass or `claim` read `Locked`. Strictly creator-adverse and
bounded (one re-arm, one window; the settle time is public), never an early
unlock. §8 is silent on it; the localnet settle spec is pending (clock). Doc
line or `cargo test` pin, founder's call.

**3.12 `configure_big_red` can be enabled with `dev_bps == 0` by omitting both
remaining accounts (lib.rs:3843-3850). 2/3.** Inert: every trade site redirects
only when `cuts.dev > 0`. Pinned as known by tests/gold.ts:1128 and
verify-client-ordinals.ts:745; only the `bigRed` badge could mislead.

**3.13 Big Red on a Solana quote pool: stale comment and unscaled floors.**
lib.rs:4116-4119 still says "Until then Big Red fires on SOL pools only" three
lines above the code that pays from the quote pot (:4123-4125; tests/big-red.ts:2521
exercises it). `MIN_BUY_LAMPORTS` (constants.rs:169) and
`MIN_BIGRED_MANUAL_REFIRE_LAMPORTS` (:245) are compared unscaled against a
quote-denominated pot (:4080, :4097); exact only because `QUOTE_DECIMALS_SUPPORTED
== 9`. Revisit with 3.10.

**3.14 "1.5× on every send" is true only inside the keeper. 3/3.**
`bigRedKeeper.ts:393-410` margins fire/pull/claimFromPool; its comment claims the
repo. `deploy-pool.ts:154`, `deploy-launchpad.ts:463-468`, every
`deployContract`, and the Privy paths (`PrivySdkHost.tsx:537-545, :578-582`) pass
no gas. The EVM buy/sell client that bringup §1c item 5 says must carry the
margin does not exist.

**3.15 Keeper in-flight hash has no expiry (scripts/evm/bigred-keeper.ts:227-237).
3/3.** A dropped tx pins its vault to "still pending" until restart;
`RECEIPT_TIMEOUT_MS` bounds only the awaited receipt. Fix: age the entry and
check `getTransaction` / account nonce.

**3.16 Lens `quoteSell` lacks the graduated check `quoteBuy` has
(SigmaMarketLens.sol:96 vs :106-116); neither sees pause or `minBuyQuote`.
3/3.** Display-only; the missing trading-open gate is intentional and pinned by
TradingStartsAt.t.sol:234-248 — do not "fix" that part.

**3.17 An approved ERC-20 quote that later turns fee-on-transfer strands a
graduated market at `seed` (SigmaPool.sol:483-485 via SigmaMarket.sol:572-573).
3/3.** Issuer-only trigger; one symptom of a venue-wide failure already
accepted in writing (SigmaLaunchFactory.sol:579-584); recoverable by pre-funding
the predictable pool address.

**3.18 Devnet operational state (read live).** `marketing_authority`
`BKj4Jqq2…` was ABSENT (decision 18); **set 2026-11-07** to a fresh dedicated key
`6ByQd7Uc4TUb2oRqW5vA58WtwDyuzgxFK95ALv5k2Jwx` (`~/.sigma-keys/marketing-authority-devnet.json`,
1 SOL, `MARKETING_AUTHORITY_SECRET_KEY` locally; NOT yet on Vercel) by
`scripts/set-marketing-authority.ts` signed by `Config.authority`, slot 519865560,
sig `2MVY74tq…`. Every upgrade authority is still one hot key (decision 19).

### INFO

- §11 step 4's fit rule is off by 45 B in the conservative direction: `solana
  program show` Data Length already excludes the header, so the test is Data
  Length ≥ .so (parity script :125-129 has it right). This build fits (8,504 B);
  the extend is optional margin (loader minimum 10,240 B), not a precondition.
- Doc drift: zero-capital §8.1 says `ZeroCapAccountsMissing` = 6103; it is 6115
  (6103 is `FeeVaultMissing`). SigmaMarket.sol:32 says the curve is 22,580 B
  (22,528). `openingBuy` comments say "creation block"; the guard is
  `block.timestamp != createdAt` (SigmaMarket.sol:66, :98, :384, :392).
- Brief wording: the "13th parameter" is the Rust macro's; the wire carries 11
  args (identical to v3) and 22 account slots; 24 is the distinct-key count with
  the bucket on. `openingBuy` was born with its current 2-arg signature in
  e5a3a677 — there was no earlier shape, and no TS caller exists.
- `useEvmBigRed.ts:41-80` `markets(address)` ABI lists 17 outputs; the struct has
  18 (`tradingStartsAt` last). Decodes correctly, cannot see the field.
- Zerocap door has no bundled creator buy by design (lib.rs:475 admits only
  `CreateLaunchSplitV3`; `launchPipeline.ts:594` forces `firstBuySol: 0`;
  zero-capital §5.1). 1/3 upheld — recorded as intended, not a gap.
- Working tree: `target/deploy/{bounty_escrow,prediction_escrow,sigma_nft_royalty}.so`
  are modified vs HEAD and tracked although Anchor.toml:99 says target/deploy is
  ignored. Do not `--record` from this tree without rebuilding.
- tests/launch-delay.ts has no "create of a DIFFERENT mint preceding" case for
  the `prev.accounts[2] == mint` branch (lib.rs:478).

## 4. Cross-chain table

| Rule | Solana | Robinhood EVM | Diverges? |
|---|---|---|---|
| Creator bundled buy during delay | admitted only as the instruction after `create_launch_split_v3`, same tx, creator signer (lib.rs:457-479); **not** on quote markets (`buy_v2` unconditional), **not** on the zerocap door | `openingBuy` factory-only at `createdAt`, creator forced (SigmaMarket.sol:391-408); admitted on ETH, ERC-20-quote and Bagwork launches | yes — ERC-20 quote and Bagwork admit it on EVM; Solana quote markets and zerocap do not; and the EVM **app** never sends it (3.8) |
| Separate buy/sell during delay | `TradingNotOpen` for everyone incl. creator | `TradingNotOpen` for everyone incl. creator; Lens quotes not gated | no |
| Graduation | sellout, `real_token_reserves == 0`; raise ≈ 85.005 SOL at 30 virtual | sellout; raise = ivq × 85/30 (+0.006 %) | no |
| Snipe | 99 % → 49.5 % → 24.75 % → 0, 1 s tiers from the open, creator exempt | same; tax to LP reserve or treasury per `snipeTaxToLp` | no |
| Fee split | 130 = **50 / 20 / 60**, referral 10 inside the 50 | 130 = **70 / 20 / 40**, no referral | yes, by design (decision 15) |
| Creator leg cut | team/holders floored, dev remainder, locked | same | no |
| Golden Hour | `(now mod 86400)/3600 == hour`, 255 = none, waives holders only, creator-only setter | same semantics (SigmaGoldToken.sol:225-238) | no |
| Big Red | dev cut redirect; PDA pot; works on quote pools (9-dec) | dev cut redirect; vault per launch; **pool must be connected by the creator** (3.6) | yes — manual connect on EVM |
| Bagwork | exclusive kind, legacy 50-bps path, no split row | exclusive kind inside the split system as all-dev 70, bundled buy taxed | partial |
| Zero Capital / marketing | present | absent (decision 20) | yes, by design |

## 5. NFT side (out of scope) — blockers for a later pass

- No on-chain auction on either chain (`grep -ri auction programs contracts/evm`
  empty; prisma/schema.prisma:3718-3723 "On-chain auction escrow = phase 2").
  CLAUDE.md's "listings support auctions" is DB-only today.
- EVM royalty: `SigmaBasicNFT` signals ERC-2981 (receiver = itself,
  `SIGMA_TRADE_FEE_BPS 100 + royaltyBps ≤ 500`, :90-94, :182, `splitRoyalty`
  :232-244) and says it is not enforced (:30-35); `SigmaNFTCollection` has no
  royalty surface at all. Two drop contracts, two guarantees.
- Solana `sigma_nft_royalty` is independent of the launchpad (no reference),
  unchanged vs the record, deployed with ZERO headroom (208,208 == .so) and not
  in the mainnet whitelist.

## 6. Recommended order of operations

**Before anything is signed**
1. Port tests/launch-referral.ts, tests/big-red.ts, tests/bagwork.ts to the fee
   vaults and authority-free quote mints; run the FULL suite with both gates on;
   stamp (3.4). Add `-p sigma-zerocap` to CI's cargo line; consider a numbered
   "full localnet green" step in §11 and mainnet-deploy.sh.
2. Fix `useEvmBigRed.ts` `removeLiquidityToCreator` (add `deadline`) and give it
   a gate (3.1). Decide shared curve vs factory (3.7) and whether the EVM
   contracts redeploy at all this window; if they do, wire `setPool` at
   migrate (3.6) and the payable launch-and-buy in the app (3.8).
3. Decide Gold: redeploy or record (3.5). Decide `QUOTE_TRUSTED_ISSUER_MINTS`
   ownership (3.10) — no action for this window.

**Devnet, the founder's §11 order with the gaps filled**
4. SQL first (three nullable columns, additive; confirmed no DROP/DELETE).
5. Deploy `sigma_zerocap` at `4kbe…`; `initialize_config` signed by its upgrade
   authority (unlock lamports at the day's rate, 3,600 s, 1,000 bps).
6. **Upgrade the DEX** (`ECPSLx…` signs; fits 759,344) — before or in the same
   window as the launchpad (3.2).
7. Upgrade the launchpad (`78YMDp…` signs). No extend needed for this build
   (8,504 B spare); if you want margin for the next append, extend by the
   loader minimum 10,240 B first.
8. Gold per step 3. **Done 2026-11-07** (slot 519865480).
9. `verify-deployed-idl-parity` §A–§D against chain dumps, then `--record` the
   launchpad, DEX (and Gold if moved); add `sigma_zerocap` to the PROGRAMDATA
   table; re-stamp localnet.
10. `set_marketing_authority` (decision 18). **Done 2026-11-07** — fresh key
    `6ByQd7Uc…`, `scripts/set-marketing-authority.ts`, slot 519865560.
11. Env vars last (`NEXT_PUBLIC_SIGMA_ZEROCAP_PROGRAM_ID`, `_MAINNET`,
    `SIGMA_ZEROCAP_PROGRAM_ID`); fund `ZEROCAP_CRANK_KEYPAIR`, set the sweep.

**Mainnet (later)**
12. Add sigma_zerocap, sigma_marketing, sigma_paperhands, sigma_bagwork to the
    whitelist (or document those doors as dead at launch), rewrite their
    `LAUNCHPAD_PROGRAM_ID` pins to the mainnet id and the DEX's PAPERHANDS/
    BAGWORK pins, extend the declare_id swap to them (3.3); first deploys land at
    zero headroom — extend right after. Multisig the upgrade authorities and
    `Config.authority` (decision 19).

## 7. What this audit did not do

Did not reach api.devnet.solana.com directly (TCP refused from this host; the env
Helius RPC was used for the live reads). Did not dump deployed bytecode for §D.
Did not render the dashboard card in a browser (its arithmetic is gated against
source). Did not run a production-length unlock window. Did not query the
Robinhood testnet for the keeper's truncated hashes. Did not apply SQL, write
env, or deploy anything.
