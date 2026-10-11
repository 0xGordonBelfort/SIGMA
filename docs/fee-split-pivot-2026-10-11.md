# The fee-split pivot — Cashback scrapped, the creator leg divided at creation (2026-10-11)

**Status: decision document. Nothing is built, nothing is removed yet.** The
founder's pivot laid against the code as built on `feat/marketing-allocation`
at `ac2eeeaf`. §2 is what the founder's words settle; §3 is what they leave
open, each with the options and the code cost; §4 is the delta list in build
order, Cashback's removal included. Every claim about code cites the symbol.
Numbers are read from source. The build follows the §3 answers.

Why a document first: the pivot reverses the Cashback build of this week
(built, committed, NOT deployed — removable), redefines the creator leg from
a constant to a per-launch three-way split on two DEPLOYED Solana programs
and two undeployed EVM contracts, and makes Gold a destination on every
launch — which collides with the one-hook-per-mint rule the marketing
bolt-on also needs. Those are the founder's calls, and several routing
questions are not in the text.

## 1. The founder's texts

### 1a. Item one, before the pivot (the contradiction is kept verbatim)

> "Item one — the plain fallback is wrong. If the referral state isn't shown,
> the trade is plain: the creator keeps the full leg, and the trader forfeits
> the rebate. That's the intended behavior — the referral is a tool at the
> trader's disposal, not a requirement. A trader who leaves the partner out
> pockets the partner's slice, and that's by design. The fixed ten bps is
> being replaced by a slider in the creation flow — the creator sets the
> partner rate at launch, and the referral account reads that value instead
> of a compile-time constant."

Sentence two describes exactly what is built ("the creator keeps the full
leg, and the trader forfeits the rebate"); sentence four says the opposite
("a trader who leaves the partner out pockets the partner's slice"). With
Cashback gone (1b) a trader never holds the creator's leg, so the second
reading has no money to carry — the open question that remains is where the
TEAM's share goes when a trade does not show the team wallet: see O2.

### 1b. The pivot

> "Big pivot — scrap Cashback as a launch kind entirely. It's redundant:
> Pump.fun already shipped a deprecated Cashback Coin that sends the full fee
> to traders, so a configurable-rate version is a me-too feature with a worse
> version already out there. The holders contract — Gold — becomes the single
> fee-destination contract.
> The creator divides the fee leg at creation across three destinations: team
> wallet, dev wallet, and holders. Three sliders, one per destination, whole
> BPS only — no 0.012, no 1.2. The Solana leg is fifty BPS total, EVM is
> seventy. The sliders must validate that the sum equals the full leg before
> launch — 0.1 to the team wallet, 0.2 to the dev, 0.2 to holders is valid;
> anything that doesn't sum to the leg is rejected.
> The split is locked at creation. Whatever BPS the creator chooses are
> immutable after launch — no admin key, no governance, no changes. The
> locked split is the trust signal: the partner knows the cut before they
> agree to anything, and holders know exactly what they're getting.
> The referral system becomes the team wallet. The partner's wallet address
> is the team wallet, and the slider sets the rate, replacing the fixed ten
> BPS. The on-chain proof stays: the partner's wallet is on the contract, the
> cut is locked, and neither side can change it after launch.
> The wallet input supports both a raw address and an @handle search — we're
> a social platform, every account equals a wallet, and Privy wallets are
> hooked to accounts, so the creator can pull up a partner by handle and
> click to select.
> The marketing mechanic bolts onto this too — the airdrop allocation, the
> 24-hour-to-21-day timer, the five-wallets-per-percent threshold, the 33%
> paper-hands tax on sales exceeding 20% of the ledger entry, and the
> automatic burn if the threshold isn't met. All of that creation-flow copy
> from the earlier prompt still applies, unchanged.
> The four open questions in marketing-pivot-2026-10-11.md still need
> answers: does the threshold gate trading or only unlock the vault; where
> the 7-day tax period anchors under a 21-day window; what happens to the
> remainder when the threshold is met; whether the creator's own wallet
> counts toward the threshold."

## 2. Pinned by the founder's words

- **F1** Cashback is removed as a launch kind — program, contracts, client,
  copy, gates, tests, docs. Nothing of it is deployed (the Solana appends and
  the EVM contracts post-date the 2026-10-07 fingerprints), so removal is a
  delete, not a migration (§4 step 1).
- **F2** The creator leg — 50 bps on Solana, 70 bps on the EVM curve and
  pool — is divided at creation across exactly three destinations: team
  wallet, dev wallet, holders. (The EVM 404's creator leg is 50, not 70 —
  D17 stands, founder 2026-10-11 — so its sliders sum to 50.)
- **F3** Three sliders, whole bps only; the sum must equal the leg; anything
  else is rejected before launch — in the form AND on chain.
- **F4** Locked at creation, immutable: no setter, no admin key, no
  governance. The lock is the product ("the trust signal").
- **F5** The referral system IS the team wallet: the partner's address is the
  team wallet and the team slider is its rate, replacing the fixed 10 bps.
  The on-chain proof stays: the wallet and the cut are on the contract.
- **F6** The team-wallet input accepts a raw address or an @handle search
  (every account is a wallet; Privy wallets are attached to accounts).
- **F7** Holders are paid through Gold — the single fee-destination contract.
- **F8** The marketing bolt-on (`docs/marketing-pivot-2026-10-11.md`, all
  thirteen pinned points and the creation-flow copy, unchanged) attaches to
  this model.
- **F9** The four marketing questions remain the founder's to answer (they
  are restated in §3 with recommendations).

## 3. What the code says, and what is open

Four read-only maps were taken against `ac2eeeaf` (Gold as built, the
create flow and resolver, the @handle→wallet path, the Cashback removal
inventory). The facts that govern every decision, then the decisions.

### 3.1 Facts that govern the build (read from source and from devnet)

- **sigma_gold is DEPLOYED on devnet** (slot 507482423, upgrade authority =
  the deploy wallet), with **zero bytes of programdata headroom** (303,496 B
  on chain = the local `.so` to the byte) and **zero accounts** — no
  `GoldConfig`, no `HolderState`, no `ExtraAccountMetaList` exists. Both
  venues' Gold wiring is LIVE on chain (`CreateLaunchGold`,
  `SetLaunchReferral`, the Gold error strings are in the deployed binaries;
  zero "cashback" strings). sigma_gold is in neither `PROGRAMDATA` nor the
  fingerprint lockfile, so no gate warns before a redeploy that grows it.
  Its layout is inert rather than free: a change strands nothing today.
- **The §B baseline predates the live Gold and referral appends.**
  `DEPLOYED_COMMIT = 8d86e23b` (2026-10-02) has no `create_launch_gold`,
  `set_launch_referral` or `create_launch_bagwork`, so §B cannot protect
  those LIVE instructions — the baseline must move to the 2026-10-07
  deployed build before any of this work starts.
- **Nothing of Cashback is deployed.** The appends post-date the 10-07
  fingerprints; the deployed binaries contain no Cashback string. §B walks
  baseline definitions only, so deleting the appends (launchpad 6062–6064
  are the error tail, DEX 6026 is the tail) cannot turn it red.
- **The holders share is NEVER the whole leg today, and it is never config.**
  Every venue computes the leg from constants, carves the fixed 10-bps slice
  when a team wallet is on the wire, and sends the entire remainder to one
  destination — Gold's vault when the market is Gold. Holders get 50 bps
  unreferred and 40 bps referred on Solana; 70 / 60 on EVM. The three
  destinations already exist as accounts on the trade path: dev =
  `Market.creator`, team = `LaunchReferral.wallet`, holders =
  `["gold_vault", mint]`. **Only the two rates are missing.**
- **The creator leg differs by tier**, so "whole bps summing to 50 / 70" is
  the INPUT rule, not the on-chain arithmetic: the DEX large tier pays the
  creator 5 bps (`LARGE_CREATOR_FEE_BPS`), Tier 2 pays 0, the EVM 404 pays 50
  (D17). A 10/20/20 split must be applied as `leg × share / 50` on every
  venue, or it is unrepresentable at 5 bps.
- **One hook per mint — the crux.** Gold on Solana IS a Token-2022 transfer
  hook (`create_launch_gold` demands exactly `TransferHook → sigma_gold`);
  the hook is the only balance oracle for pro-rata (`execute` moves
  `tracked_balance` on every transfer). Marketing Allocation is the OTHER
  hook (`sigma_paperhands`). Five refusals keep them apart today, two of them
  live on chain (`GoldMintExtensions`, `MarketingMintExtensions`). Bagwork is
  a third hook. The deployed DEX admits only the paperhands and Gold hook
  ids (and the Bagwork two-extension shape). **If every launch pays holders
  through Gold, every launch is a Gold-hooked mint and the marketing bolt-on
  has no mint to hook** — unless the hook slot is shared (O1).
- **Gold refuses quote markets** on both venues (`GoldQuoteMarketUnsupported`
  / `GoldQuotePoolUnsupported`): the stock-paired flagship cannot carry a
  holders share until Gold admits the pair asset.
- **The Golden Hour already waives three different things** on three venues:
  the whole leg including the partner's slice on the Solana curve and on EVM;
  only the net 40 on the Solana AMM (a Payable partner is still paid). A
  split leg forces one answer (O4).
- **The team wallet's @handle path barely exists.** The only handle→wallet
  endpoint is the whitelist resolver — Solana legacy columns only. `Wallet`
  (`caip2`, `address`, `provider`, `isPrimary`) is the source of truth and
  the only home of an EVM address; it is written only by the client-driven
  `/api/wallets/link`, and the table is tiny (nine attested rows at the last
  count), so many verified partners have no EVM row at all.
  `User.ethereumAddress` is self-typed and unverified and must never be used.
  `/api/users/search` is public, unlimited, excludes the caller and ships
  badges — usable for the picklist, never for the pairing.
- **The removal and the replacement cannot be split into two steps.** The
  pre-Cashback tree had the same "Cash back" card as the misnamed PLAIN
  default; the new model has no plain kind; `verify-indexer` §5e and
  `verify-fee-invariants` §4c pin the current default and the eleven
  implementing files. Deleting Cashback alone resurrects a kind the founder
  does not have; the split lands in the same change.

### 3.2 Decisions

**Pinned by the founder (F1–F9 above) plus the technical necessities that
follow from the facts — these are settled unless the founder objects:**

- **T1 Ratio arithmetic.** Sliders take whole bps summing to the leg (50
  Solana curve/AMM standard, 70 EVM curve/pool, 50 EVM 404); the chain
  stores the three figures as entered and applies each as a ratio of THAT
  venue's creator leg (`cut = leg × share / LEG_BPS`), floors team and
  holders, and gives the dev the remainder (dust to the dev).
- **T2 Storage on Solana is a sibling PDA, written at creation.** `Market`
  is frozen; `LaunchReferral` (73 B) is deployed and read by offset.
  `LaunchSplit ["split", mint] { mint, team_wallet, team_bps, dev_bps,
  holders_bps, bump }`, created by the ONE new create instruction in the
  same transaction as the mint — "locked at creation" is atomic, the first
  trade routes by the split, and there is no setter. `set_launch_referral`
  stays on chain for the deployed caller and is no longer sent by the app.
  Both venues read the PDA from the remaining accounts, the DEX by offset
  under the pinned launchpad id (the `LaunchReferral` precedent).
- **T3 Sigma's leg and the LP leg are untouched** on every venue — the same
  shape as before; only the creator leg is divided.
- **T4 The badge vocabulary changes.** `TokenContractBadge = cashback | gold
  | bigRed` describes nothing once every launch is split: one "Split" glyph
  whose popover prints team / dev / holders from the row (no typed
  percentages), `bigRed` when ARMED (read on chain), Marketing / Agent /
  STOCK orthogonal as today, "Plain" only for pre-pivot rows.

**Open — the founder's call:**

- **O1 The hook slot (gates everything).** (a) ONE composite hook under the
  existing `sigma_gold` program id: holder tracking plus the paper-hands
  rules (merged, or CPI'd into `sigma_paperhands` — hook → paperhands is
  legal, only self re-entry is forbidden); the union of both extra-account
  lists rides every transfer; keeps `GOLD_PROGRAM_ID` true in both deployed
  venues and keeps the DEX admission valid. Open ONLY while sigma_gold owns
  zero accounts; needs `solana program extend` first. (b) A new composite
  program id — everything in (a) plus a redeploy of both venues to re-pin
  the id and widen the admission. (c) Marketing only when `holders_bps ==
  0` (a paperhands mint), holders only otherwise — two mint shapes, no
  merge, and "marketing bolts onto this too" holds for part of the launches.
  (d) Drop the hook for holders — snapshot/push, which G2 already rejected.
  **Recommendation: (a).** Sub-question: a launch with `holders_bps == 0` —
  hooked anyway (one mint shape for every launch, hook CU on every
  transfer) or a plain SPL mint (two shapes)? Recommendation under (a): one
  shape, hooked.
- **O2 What happens when a trade does not show the team wallet.** The
  founder's item-one text says both "the creator keeps the full leg" and
  "the trader pockets the partner's slice". With Cashback gone the trader
  holds nothing, so the choice is: (a) the team share folds to the DEV
  (today's contract; the honest client always shows the wallet; a
  hand-rolled trade shortens the partner, never pays the trader) — the
  founder's "a tool at the trader's disposal, not a requirement"; (b) the
  trade is refused unless the team wallet's accounts are present
  (`TeamWalletMissing`), as a Gold market refuses without its vault
  (`GoldAccountsMissing`) — the only reading under which "the partner knows
  the cut … neither side can change it" holds against every client. The
  half-presented refusal (`ReferralWalletMismatch`) stays either way.
  **Recommendation: (b)** — a locked split that a third-party client can
  route around is not locked; (a) is what the founder's sentence says, so one
  word decides.
- **O3 Big Red's place.** Not named in the pivot; still the flagship. Today
  it redirects the creator's leg AFTER the partner's slice into the vault,
  armed post-launch, refused on Gold and Cashback markets because the leg
  has a locked destination. Under the split: (a) Big Red redirects the DEV
  share only — the team share is the partner's by contract, the holders
  share is Gold's; `configure_big_red` refuses when `dev_bps == 0`; the pot
  accrues at `dev_bps / 50` of the old rate and the previews say so; (b) a
  fourth slider destination at creation; (c) retired. **Recommendation:
  (a).**
- **O4 What the Golden Hour waives.** (a) the whole leg T+D+H (curve and
  EVM today) — waives the partner's locked cut one hour a day; (b) only the
  holders share H ("Gold waives what Gold receives") — team and dev are paid
  in the hour, the trader's discount is launch-specific and 0 when H = 0;
  (c) only the dev share (the AMM's "the creator's OWN slice" rule
  generalised). Whichever, the deployed curve, the deployed DEX
  (`gold_hour_waiver`), both EVM contracts and every pin move together. And
  "every launch has an hour" needs an explicit "no hour" encoding
  (`initialize` refuses `hour_utc > 23` today). **Recommendation: (b).**
- **O5 The paper-hands tax under the split.** "routes to the creator's
  wallets using the same split" (two wallets) versus "one rule for all
  creator-bound money … including the tax" (the three-way split, holders
  included). **Recommendation: three-way** — one reader, one rule; the
  holders' share of the tax reflects through the same vault.
- **O6 Pair/stock markets.** Until Gold admits the pair asset, a quote
  market cannot carry a holders share: (a) the holders slider is 0 and
  disabled on pair markets (the dev and team divide the leg); (b) build
  Gold's quote support first. **Recommendation: (a) now, (b) on its own
  ticket** — the flagship cannot wait on Gold.
- **O7 The team wallet at creation.** May a creator set `team_bps > 0` and
  name the wallet later? **Recommendation: no** — `team_bps > 0` requires
  the wallet in the create; "the partner knows the cut before they agree"
  presumes the partner is named.
- **O8 Slider bounds.** Any of the three may be 0 (a creator who keeps
  everything sets dev = leg); the sum rule is the only constraint.
  **Recommendation: yes, 0 allowed on each**, with `team_bps > 0 ⇒ wallet`
  (O7) and `holders_bps == 0 ⇒ no hour` (O4).
- **O9 DB.** `TokenLaunch` needs `teamBps`, `devBps`, `holdersBps` (the
  wallet is `referralWallet`); `cashback` goes dead. Hand-applied SQL, never
  `prisma db push`, only with the founder's authorisation. Persisting the
  partner's handle beside the wallet is a second column (precedent
  `LaunchWhitelistEntry`) — recommendation: not unless asked; the handle is
  re-derivable for a signed-in viewer.
- **O10 The @handle picker's gap.** Most verified partners have no `Wallet`
  row until they sign in once (the linker is client-driven). (a) ship with
  `NO_WALLET_ON_CHAIN` and the copy "ask them to sign in once"; (b) add
  server-side provisioning first. **Recommendation: (a).**
- **O11 The four marketing questions (restated; still open).** Threshold
  gates trading or only unlocks the vault — recommend vault-only; where the
  7-day tax period anchors under a 21-day window — recommend from the
  wallet's first claim; the remainder when the threshold is met — recommend
  burn too; the founder's own wallet — recommend it does not count.

## 4. Delta list, in build order

**Step 0 — gate hygiene before any program change.** Move the parity
baseline (`DEPLOYED_COMMIT`) to the 2026-10-07 deployed build so §B pins the
live `create_launch_gold` / `set_launch_referral` / `create_launch_bagwork`;
add `sigma_gold`, `sigma_marketing`, `sigma_paperhands` to `PROGRAMDATA` and
the fingerprint lockfile; `solana program extend` sigma_gold (zero
headroom) before its first redeploy. Correct `verify-gold.ts`'s "GoldConfig
(152)" comment (151).

**Step 1 — the hook (O1).** Composite hook under the `sigma_gold` id:
paper-hands rows and rules folded in or CPI'd; `ExtraAccountMetaList` =
the union; `sigma_marketing`'s vault and ledger move to the launchpad
(marketing P10) and its `initialize` accepts the gold-hooked mint;
`create_launch_gold`'s "exactly one hook, no marketing" refusals retire with
the instruction. `verify-gold`'s six-instruction pin and §1 lists re-pinned.

**Step 2 — remove Cashback and land the split in the same change.**
Removal per the inventory: launchpad (`create_launch_cashback`,
`CreateLaunchCashback`, `CashbackConfig`, `CASHBACK_SEED`,
`find_cashback_config`, `refuse_cashback_market_if_passed`,
`referral_state_shown`, the four cashback arms, 6062–6064, the two events —
all pure deletes back to the pre-Cashback shape), DEX (`LAUNCHPAD_CASHBACK_*`,
`read_cashback_config` / `find_cashback_config` / `referral_state_honoured`,
the swap arms, 6026, `CashbackAccrued`, four units), EVM (`isCashback`,
`createCashbackLaunch`, `launchAndBuyCashback`, the `_routeFee` arm,
`SigmaPool.setCashback` / `_rebateCashbackLeg` / the sentinel / `KindConflict`,
`SigmaCashback.t.sol`, the harness block — lower `RECORDED_MIN_CHECKS` from 75
deliberately — the curve-parity and verify-bigred pins), client (`programs.ts`
Cashback section and the `cashback` builder args, `useSigma.createCashbackLaunch`,
`useSigmaDex` keys, `launchPipeline` dispatch and refusals, `useEvmLaunch` ABI,
`describeTxError` rows, `fees.ts` `cashbackPaidOnTier` / `cashbackEnabled` /
the recipients row / `DEX_CASHBACK_FEE_BPS`, `badges.ts` glyph + info +
resolver branch, both routes' flag, every glyph consumer, fixtures),
gates (§4c replaced by a split section; `verify-client-ordinals` case and §2f,
`configure_big_red` back to one trailing account; `verify-gold` roster and §8;
`verify-badges` §1 combos and copy; `verify-indexer` §5e), `tests/cashback.ts`,
docs (§0 rule 6, §1 D1, §1.1, §1.6, §2, §3, §6, §9, §10; the 404 spec's
Cashback rows; the marketing spec's rule 5; CLAUDE.md's bullet and the §4c
rule; the schema comments). The DB column stays, dead.
Replacement, Solana: `LaunchSplit` PDA + `create_launch_split(mode, root,
delay, hour_utc, team_wallet, team_bps, dev_bps, holders_bps[, marketing
args])` — the one create for every new launch, Gold-hooked mint under O1 —
with the sum check and `team_bps > 0 ⇒ wallet` on chain; `find_launch_split`
beside `find_gold_route`; `buy` / `sell` compute three cuts by ratio (T1), pay
team → wallet, holders → gold vault, dev → creator or the Big Red vault (O3);
`buy_v2` / `sell_v2` the same with holders = 0 until Gold admits quote (O6);
`configure_big_red` refuses `dev_bps == 0`; the hour per O4; new errors
appended after 6061, events `LaunchSplitSet`. DEX: `find_launch_split` by
offset, three cuts by ratio of `fees.creator` (standard 50, large 5), the
rent fold and `gold_hour_waiver` per O4, `STD_CREATOR 40 / STD_REFERRAL 10`
retired for the gross 50. EVM: one create taking the split, wallet, hour and
Big Red args, deploying the Gold token when `holders_bps > 0` and the vault
when `buybackBps > 0`; a split mapping (not a `Market` field);
`_routeFee` three cuts, treasury the remainder; `_goldWaived` per O4;
`SigmaPool` reads the split by staticcall and credits three recipients (the
one-write `creatorLegRecipient` rule and the harness body pin move);
`CREATOR_FEE_BPS` 60 → the gross 70 with the four-term pins; the 404 at 50.

**Step 3 — client.** `fees.ts` split model (team / dev / holders rows per
launch; `creatorNetFeeLabelFor` and friends take the split; the tier loops);
`programs.ts` `buildCreateLaunchSplitInstruction`, `deriveLaunchSplit`,
`readLaunchSplit`, `launchSplitKeys`; `useSigma.createSplitLaunch` (model:
`createGoldLaunch`); `useEvmLaunch` ABI literal; `launchPipeline` validation
(sum == leg, wallet iff team > 0, holders = 0 on pair markets) and one
dispatch; metadata and EVM record routes validate and persist (O9); the form:
three integer sliders with the sum gate in `valid` and in `handleSubmit`, the
team-wallet field with @handle search (step 4), `GoldHourPicker` top-level
(hidden when holders = 0), Big Red as a post-launch arming toggle, the
Marketing card re-derived from O1; `serialize.ts` features; `badges.ts` T4
and every glyph consumer; `describeTxError` rows; copy. `verify-client-ordinals`
rows, `verify-badges`, `verify-indexer` §5e, `verify-fee-invariants` split
section, `verify-gold` §8 successor.

**Step 4 — @handle search.** `?handle=&chain=` on the referral check route
through `resolveWallet(userId, chain)` (never the whitelist resolver, never
`User.ethereumAddress`), `NO_WALLET_ON_CHAIN`; typeahead on
`/api/users/search` (add a per-IP ceiling); `ReferralPartnerField` gains an
`@` mode (the DM recipient picker pattern) that writes the resolved wallet
into the one `referralInput` string; the D9 re-check in both writers stays.

**Step 5 — the marketing bolt-on** per `docs/marketing-pivot-2026-10-11.md`
§5, on the composite hook, with the tax routed by the split (O5).

**Step 6 — tests.** `tests/launch-referral.ts` rewritten to the recorded
rate (its two "THE FOUNDER'S SPEC" specs included); `tests/gold.ts` to a
partial share; `tests/big-red.ts` to the dev share; a new `tests/fee-split.ts`
(sum refusals, zero sliders, each destination to the lamport on curve and
AMM, the hour per O4, Big Red on the dev share, pair markets with holders 0);
the EVM suites (`LaunchReferral`, `ReferralSurvivesGraduation`, `FeeSplit`,
`PoolUnreferredSplit`, `SigmaGold` absolute pins, `SigmaBigRed`); both
localnet gates; the stamp re-recorded by a run, never edited.

**Step 7 — docs and the contract list.** `TOKEN_CONTRACTS_SPEC` §0 rule 6,
§1 (D1 becomes the split), §1.1 removed, §1.2 (holders share, the hour), §1.6
(team wallet + rate), §2 matrix, §3, §6, §9, §10; the 404 spec (leg 50, its
split); the marketing spec; CLAUDE.md: Cashback leaves the contract list,
Golden Hour is a field of Gold, the §4c working rule rewritten for the split
section; memory.

**Step 8 — deploy (founder).** sigma_gold (extend first) → launchpad →
DEX → EVM; `verify:deployed-idl-parity --record`; the stamp.

## 5. Found on the way — code vs docs today

- `docs/TOKEN_CONTRACTS_SPEC.md` §2's matrix did not say the Solana Gold
  program and both venues' Gold wiring are deployed on devnet — corrected in
  this pass.
- `scripts/verify-gold.ts` header said "GoldConfig (152)"; the executable pins
  and `encode.ts` say 151 — corrected in this pass.
- sigma_gold sits outside `PROGRAMDATA` and the fingerprint lockfile with
  zero headroom — the Bagwork blind spot again (step 0).
- `set_launch_referral`'s docblock still says the DEX keeps a separate
  per-trade referral; false since the DEX reads the PDA (also in `fees.ts`
  and `TerminalTokenRow.tsx`).
- `TerminalTokenRow.tsx` and `DexScreener.tsx` comments say nothing on Solana
  pays Cashback; the programs do — moot once Cashback is removed.
