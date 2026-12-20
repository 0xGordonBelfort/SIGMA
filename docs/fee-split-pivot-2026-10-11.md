# The fee-split pivot — Cashback scrapped, the creator leg divided at creation (2026-10-11)

> **2026-10-17 — RETITLED.** The mechanic is **pre-launch marketing** and the
> pot is the **pre-launch marketing allocation** (founder directive;
> `docs/pre-launch-marketing-2026-10-17.md`). Code identifiers, DB names,
> routes and error codes keep `marketing`; the founder's P2–P7 sentences stand
> verbatim. Headings below are historical.
>
> Here that is the marketing bolt-on of §6.2 (and O11, P-numbers, `marketing`
> everywhere below); the locked §6 contract is not edited by the retitle.

> **2026-11-15 — AMENDED: fee sharing (§6.9).** A split market's creator may
> hand the WHOLE creator leg to a per-mint sharing config and write its share
> list exactly once. The split record of §6.2 is still locked at creation
> with no setter; it is no longer the last word on a market its creator
> handed over. §6.9 states the founder's three decisions and exactly what
> changed; the sentences of §6 it qualifies carry a dated pointer to it.
> Built in the tree, NOT deployed.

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


## 6. The locked build contract (founder: "Pick. Lock every recommendation and start at step 0.")

Everything below is decided. It is the contract the build is written to; a
change to it is a change to this section first. (Changed that way once since:
§6.9, 2026-11-15, fee sharing.) File ownership is noted so
the parallel work streams never touch the same file.

### 6.1 Decisions as locked

O1 (a) one composite hook under the existing `sigma_gold` id, one mint shape
for every new launch (hooked even when `holders_bps == 0`); O2 (b) a trade
on a market with `team_bps > 0` is REFUSED unless the team wallet's accounts
are on the wire (`TeamWalletMissing`); O3 (a) Big Red redirects the dev
share only, `configure_big_red` refuses when `dev_bps == 0`; O4 (b) the
Golden Hour waives the HOLDERS share only, `hour_utc = 255` encodes "no
hour" and is REQUIRED when `holders_bps == 0`, 0–23 required when
`holders_bps > 0`; O5 three-way tax — team and dev in tokens to their ATAs,
the holders' share of a TOKEN-denominated tax is BURNED (Gold reflects
lamports, not tokens; a burn is the token-denominated reflection: every
holder's share of supply rises pro-rata — the one interpretation this lock
needed, flagged to the founder); O6 (a) `init_quote_config` refuses a split
with `holders_bps > 0` (`SplitHoldersOnQuoteMarket`); O7 `team_bps > 0`
requires the wallet in the create; O8 zeros allowed; O9 three columns by
hand-applied SQL file, not applied by the build; no handle column; O10 ship
with `NO_WALLET_ON_CHAIN`; O11 vault-only (the threshold gates claims, never
trading), tax period 7 d from the wallet's first claim, the met-path
remainder burns too, the founder's wallet does not count toward the
threshold. T1–T4 as written. Marketing P1–P13 as written.

### 6.2 Solana launchpad (`programs/sigma-launchpad`, deployed — appends; behaviour changes on live handlers only where stated)

**New account** `LaunchSplit`, PDA `["split", mint]` (`SPLIT_SEED`), 79 bytes,
discriminator `[22, 202, 94, 61, 172, 64, 92, 193]` (`sha256("account:LaunchSplit")[..8]`):
`mint: Pubkey @8 · team_wallet: Pubkey @40 · team_bps: u16 @72 · dev_bps: u16 @74 · holders_bps: u16 @76 · bump: u8 @78`.
Immutable: no setter exists. `LEG_BPS = CREATOR_FEE_BPS = 50` is the
denominator everywhere on Solana. *(Amended 2026-11-15, §6.9.2: still true of
the RECORD — nothing writes it after create. But the record no longer decides
the leg of a market its creator has handed over to a sharing config; from the
handover on, the whole leg goes to that config, whose own share list is
written once and then locked.)*

**New instruction** `create_launch_split(mode, whitelist_root, delay_seconds,
hour_utc: u8, team_wallet: Pubkey, team_bps: u16, dev_bps: u16,
holders_bps: u16, marketing_bps: u16, marketing_window_seconds: u32)` — the
ONE create for every new launch. Checks, in order: not paused; delay ≤
`MAX_LAUNCH_DELAY_SECONDS`; `team_bps + dev_bps + holders_bps ==
CREATOR_FEE_BPS` (`SplitSumMismatch`); `team_bps > 0 ⇒ team_wallet !=
default && team_wallet != creator` (`SplitTeamWalletRequired`); `holders_bps
> 0 ⇒ hour_utc ≤ 23` and `holders_bps == 0 ⇒ hour_utc == 255`
(`SplitHourInvalid`); mode != PresaleFixed when `holders_bps > 0 ||
marketing_bps > 0` (no trade fee, nothing to reflect; `SplitMintExtensions`
reused for the kind refusal is wrong — use `GoldMintExtensions`'s sibling:
`SplitPresaleFixedUnsupported`); the mint is Token-2022, fresh, decimals 6,
authority = market, no freeze, EXACTLY one extension `TransferHook →
sigma_gold::ID, authority None` (`SplitMintNotFresh`, `SplitMintExtensions`);
`marketing_bps == 0 || (100 ≤ marketing_bps ≤ 2000 && marketing_bps % 100 ==
0)` (`MarketingBpsOutOfRange`, existing 6043); `marketing_bps > 0 ⇒ 86_400 ≤
window ≤ 1_814_400` (`MarketingWindowOutOfRange`). Then: CPI
`sigma_gold::initialize(hour_utc)` (market PDA signs; the composite list is
written there); write `LaunchSplit`; if `marketing_bps > 0`: init the
`MarketingAllocation` + its vault (optional accounts, `init`), `reserved =
TOTAL_SUPPLY × bps / 10_000`, `threshold_wallets = (bps / 100) × 5`,
`claim_end = now + window`, mint `reserved` into the vault; mint
`TOTAL_SUPPLY` to the curve vault; revoke mint authority; `open_market`.
Events: `MarketCreated`, `LaunchSplitSet { mint, creator, team_wallet,
team_bps, dev_bps, holders_bps, hour_utc }`, and `MarketingAllocated { mint,
allocation_bps, reserved, window_seconds, threshold_wallets, claim_end }`
when marketing is on. Accounts: the `CreateLaunchGold` list (config, market,
mint, vault_token, vault, creator, big_red_state, gold_config, gold_vault,
extra_account_meta_list, gold_program, token_program, system_program, rent)
plus `launch_split` (init) and `Option<marketing_allocation>` (init) +
`Option<marketing_vault>` (init, token account, authority = the MARKET
PDA — one signer for the Gold CPIs and the vault moves) + `associated_token_program` if needed.

**Routing on `buy` / `sell` / `buy_v2` / `sell_v2`** — `find_launch_split(mint,
remaining) -> Result<Option<LaunchSplit>>` (owner = this program,
`try_deserialize`, mint match, address re-derived from the stored bump →
`SplitConfigMismatch` on a posing account). *(Amended 2026-11-15, §6.9.3:
on `buy` and `sell` a THIRD state is decided before the two below — a
handed-over market pays its whole `creator_slice` to the sharing config's fee
vault: no team, holders or dev cut, no Big Red, no referral, no Golden Hour
waiver. `buy_v2` / `sell_v2` have no such state: a quote market cannot be
handed over.)* `None` → the LEGACY path exactly
as today minus Cashback (fixed 10-bps `LaunchReferral` slice, Gold whole-leg
route, Big Red, creator) — deployed markets keep trading unchanged. `Some(s)`:
`team_cut = creator_slice × team_bps / 50`, `holders_cut = creator_slice ×
holders_bps / 50`, `dev_cut = creator_slice − team_cut − holders_cut` (dust to
the dev). If `team_bps > 0`: the team destination MUST be on the wire — on a
SOL market the system-owned writable account whose key == `team_wallet`, on a
pair market a token account of the quote mint owned by `team_wallet` (the
`find_launch_referral` destination rule, generalised) — else
`TeamWalletMissing`; the `LaunchReferral` PDA is NOT consulted on a split
market. If `holders_bps > 0`: `find_gold_route` is REQUIRED
(`GoldAccountsMissing`) and the holders cut goes to the Gold vault — or, inside
the hour (`is_gold_hour(now, hour)`), is WAIVED: not charged on a buy,
returned to the seller on a sell; team and dev are paid in the hour. The dev
cut → `creator`, or the Big Red vault when `big_red_state.enabled`
(`BigRedVaultMissing` if absent, as today). `TradeEvent.sol_amount` reports
what actually moved. Sigma's leg and the LP leg are computed from the full fee
exactly as today. *(All of this paragraph describes a market that was NOT
handed over. The team-wallet requirement, the hour's waiver and the Big Red
redirect do not apply after a handover — §6.9.3.)*

**`init_quote_config`**: with a split present, refuse `holders_bps > 0`
(`SplitHoldersOnQuoteMarket`); the Gold-hooked-mint refusal
(`GoldQuoteMarketUnsupported`) applies only to legacy Gold mints (no split).
`buy_v2`/`sell_v2`'s `GoldQuoteMarketUnsupported` likewise fires only when a
Gold-hooked mint has NO split. *(2026-11-15, §6.9.3: the instruction itself
is UNCHANGED — the nine accounts it was deployed with, no new check. A
handed-over market still cannot run it: the handover leaves a
`NativeQuoteLock` at `["quote_vault", mint]`, the account this instruction
must `init`, so it fails in the system program before its handler runs.)*

**`configure_big_red`**: with a split present, enabling requires `dev_bps > 0`
(`BigRedNothingToRedirect`); the Gold refusal (`GoldMarket` via
`refuse_gold_mint_if_passed`) applies only when there is NO split (legacy);
the Cashback probe is deleted. The remaining-accounts contract: the mint, plus
the `["split", mint]` PDA when the market has one. *(Amended 2026-11-15,
§6.9.3: its FIRST statement now refuses a handed-over market — 6116
`CreatorFeesHandedOver`, enable and disable alike. Big Red and the handover
are mutually exclusive for good.)*

**Cashback removed** per the inventory (§4 step 2): every symbol, the four
arms, errors 6062–6064, both events, `CASHBACK_SEED`, `CashbackConfig`.

**Marketing bolt-on (module `programs/sigma-launchpad/src/marketing.rs`,
owned by its build stream; thin wrappers in `lib.rs`)** — accounts (all
launchpad-owned): `MarketingAllocation ["allocation", mint]` { mint, founder,
allocation_bps: u16, reserved: u64, launch_at: i64, claim_end: i64,
window_seconds: u32, wallet_cap_bps: u16 (500), threshold_wallets: u16,
threshold_met: bool, snapshot_root: [u8;32], total_points: u64,
participant_count: u32, snapshot_version: u32, snapshot_at: i64,
total_claimed: u64, claimant_count: u32, settled: bool, vault_bump: u8, bump:
u8 } (discriminator `[66, 95, 177, 36, 105, 45, 65, 157]`); vault
`["marketing_vault", mint]` token account, authority = the MARKET PDA (built: one
signer for the sigma_gold CPIs and the vault transfers/burn);
`MarketingClaim ["mclaim", allocation, claimant]` { allocation, claimant,
claimed: u64, bump } (`[35, 129, 154, 98, 226, 23, 90, 19]`);
`MarketingAuthority ["marketing_authority"]` { authority: Pubkey, bump } set
once by the launchpad `Config.authority` (`set_marketing_authority`).
Instructions: `publish_marketing_snapshot(root, total_points,
participant_count)` — signer = `MarketingAuthority.authority`; only while
`now < claim_end` (`MarketingSnapshotClosed`); `total_points` monotonic
(`MarketingSnapshotNotMonotonic`); `threshold_met |= participant_count >=
threshold_wallets`; the founder's wallet is excluded from the count
server-side (O11). `claim_marketing(points, proof)` — claimant signs and
pays rent; requires `snapshot_version > 0` (`MarketingNoSnapshot`),
`threshold_met` (`MarketingThresholdNotMet`), `now < claim_end +
CLAIM_GRACE_SECONDS` (7 d; `MarketingClaimsClosed`), `claimant != founder`
(`MarketingFounderCannotClaim`), merkle proof over `(wallet, points)` with
the marketing program's leaf/node prefixes (`MarketingInvalidProof`);
`entitlement = min(reserved × points / total_points, reserved × 500 /
10_000)`; pays `entitlement − claim.claimed` (`MarketingNothingToClaim`);
CPI `sigma_gold::enroll_allocation(claimed_total)` (market PDA signs,
claimant pays the row) THEN the hooked transfer vault → claimant ATA
(`transfer_launch_token` with the hook extras). `settle_marketing()` —
permissionless; allowed when `(now >= claim_end && !threshold_met) || now >=
claim_end + grace` (`MarketingSettleNotYetAllowed`), once
(`MarketingAlreadySettled`); BURNS the vault's whole remaining balance
(`token_interface::burn`, the market PDA signs) — both paths burn (O11);
event `MarketingSettled { mint, burned, threshold_met }`.
`pay_paper_hands_tax(excess)` — payer signs; requires a `MarketingClaim`
(`MarketingNotAClaimant`); `tax = ceil(excess × 3_300 / 10_000)`; CPI
`sigma_gold::grant_excess(excess, tax)` (market PDA signs) FIRST, then the
tax leaves the payer's token account three ways by the launch's split:
`team = tax × team_bps / 50` → the team wallet's ATA, `holders = tax ×
holders_bps / 50` → BURNED, `dev = tax − team − holders` → the founder's ATA
(all hooked transfers/burn from the payer's account); event
`PaperHandsTaxPaid { mint, wallet, excess, tax, team, dev, burned }`. Errors
appended after the split's (see 6.5). Math and merkle ported from
`sigma-marketing` with their unit tests.

**Built (Streams L + M, 2026-10-11) — deviations recorded:** `create_launch_split`
is in with the account list above (the two marketing accounts optional — the
program id in their slots when `marketing_bps == 0`; `MarketingAllocationMissing`
6089 when the args and the slots disagree); the four trade handlers route by the
split with the legacy path untouched and `SplitPaid { mint, trader, is_buy, team,
dev, holders, waived }` after `TradeEvent`; `configure_big_red` and
`init_quote_config` branch on the split as written. The deployed
`create_launch_marketing` is RETIRED: its wire stays, its body refuses with
**6090 `MarketingRetiredUseSplit`** (a paperhands-hooked mint would be a second
mint shape). **Tightened after the localnet suite (2026-10-11): `create_launch_gold`
is RETIRED too — 6091 `GoldRetiredUseSplit` (a holders-only launch is
0/0/50) — so every Gold-hooked mint IS a split launch, and the four trade
handlers, `buy_v2`/`sell_v2` included, REFUSE a hooked mint whose split is not on
the wire — 6092 `SplitMissing` (the DEX: 6028) — because omitting the split
would have routed the whole leg to the holders and shorted the team and the
dev, the routing-around O2 forbids. *(The handover follows the same rule,
§6.9.3: a handed-over trade that hides its handoff record is refused — 6119
`HandoffAccountsMissing` — never folded back to the three old destinations.)* The team wallet is required whenever
`team_bps > 0`, even when the cut floors to 0 (the DEX's rule). The
paper-hands grant prepays `excess + team + dev` — what the hook will measure —
not `excess + tax`: the holders' leg is a burn the hook never sees and prepaying
it left `tax × holders / 50` of untaxed allowance on the row.** The marketing module: `MarketingAllocation` is 178 bytes
(`claim_end @90`, `threshold_wallets @104`, `settled @175`), `MarketingClaim` 81,
`MarketingAuthority` 41 (discriminator `[164, 58, 212, 178, 197, 232, 9, 143]`);
`MARKETING_CLAIM_SEED = b"mclaim"` (the client's claim PDA changes from the old
program's "claim"); `claim_marketing` and `publish_marketing_snapshot` also
refuse once `settled`; `pay_paper_hands_tax` has no period check (the period is
the hook's, anchored on the row's `first_claim_at`), takes the team ATA as an
optional account required iff `team_bps > 0` (`TeamWalletMissing` reused), and
the holders' burn is not a hooked outflow; `MarketingSnapshotPublished` carries
no root; `MarketingClaimed.claimed_total` is the wallet's cumulative. Unit
tests: launchpad 62 (18 legacy + 5 split + 39 marketing), DEX 68, sigma_gold 39.
§B: launchpad 22/22 + 6 appended, errors 62/62 + 29 (6062–6090). **Sizes:
`sigma_launchpad.so` 1,422,168 B against 1,350,784 B of programdata (−71,384 B)
and `sigma_gold.so` 341,624 B against 303,496 B (−38,128 B) — the founder
extends BOTH before deploying: `solana program extend
NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma 262144` and `solana program extend
9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz 131072`; raise `PROGRAMDATA` then.**
The DEX fits (574,256 of 759,344 B).

### 6.3 sigma_gold (`programs/sigma-gold`, deployed with zero accounts — wire of the six instructions kept; behaviour + appends)

`initialize(hour_utc)` accepts `255` = no hour (`BadHour` otherwise above 23
and not 255); `is_gold_hour` returns false for 255 (already tolerant). The
extra-account-meta list becomes the COMPOSITE list: 5 `["gold", mint]`, 6
`["gold_vault", mint]`, 7 `["holder", mint, source owner]`, 8 `["holder",
mint, destination owner]`, 9 `["ph", mint, source owner]` (`PH_SEED =
b"ph"`, tolerated absent) — `size_of(5)`. New account `PaperHandsRow ["ph",
mint, wallet]` { mint, wallet, claimed: u64, first_claim_at: i64,
last_outflow_at: i64, window_outflow: u64, prepaid_excess: u64, bump }
(`[140, 56, 121, 173, 249, 65, 151, 235]`). New instructions (CPI-only: the
launchpad MARKET PDA `["market", mint]` under `LAUNCHPAD_PROGRAM_ID` signs,
as `initialize` already requires): `enroll_allocation(claimed_total)` —
creates the row on first call (payer = the claimant, passed as `payer`),
`claimed` only grows, `first_claim_at` set once; `grant_excess(excess, tax)`
— `apply_grant`. `execute` = Gold's holder tracking as today, THEN, when the
source owner's row exists (extra 9 non-empty, owner = this program): skip if
`period_over(first_claim_at, now)` (`TAX_PERIOD_SECONDS` 7 d) or a self-move
into an `ImmutableOwner` destination; else `apply_outflow(row, amount, now,
free_amount(claimed))` → `PaperHandsTaxDue` when `needed > prepaid_excess`.
Constants `FREE_BPS 2_000`, `TAX_BPS 3_300`, `WINDOW_SECONDS 86_400`,
`TAX_PERIOD_SECONDS 7 × 86_400`; math ported from `sigma-paperhands` with its
tests (`window_resets_at_24h_and_not_at_23h59m`,
`the_window_runs_from_the_last_outflow_not_the_first`, the free-amount and
ceil-tax vectors). `GoldConfig` (151) and `HolderState` (73) unchanged.
Errors appended after `MathOverflow`: `PaperHandsTaxDue`, `BadRow`,
`BadAmount`. `sigma_marketing` and `sigma_paperhands` are not built against
any more by the launchpad (their crate deps and `use` lines go); the crates
stay in the tree, deployed and retired, until the founder removes them.

**Built (Stream G, 2026-10-11) — deviations recorded:** extra 9 (the
source owner's `["ph", mint, owner]` row) is read from
`ctx.remaining_accounts[0]` inside `execute`, NOT as a tenth named account —
a named field would change the deployed instruction's account list and fail
§B; Token-2022 resolves and verifies the extra against the on-chain list
either way, and presence/writability are checked explicitly. `set_gold_hour`
stays 0–23 (a 255-market's hour is never consulted). `enroll_allocation`
keeps `claimed_total > 0`; `payer` is not bound to `wallet` (who pays rent is
a business decision, not a contract constant). `PaperHandsRow` is 113 bytes
(`first_claim_at @80`). The .so is 341,624 B against 303,496 B of programdata:
**`solana program extend 9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz 131072`
from the deploy wallet before any deploy**; raise `PROGRAMDATA.sigma_gold`
then.

### 6.4 sigma_dex (`programs/sigma-dex`, deployed — appends)

`find_launch_split(mint, remaining) -> Result<Option<SplitByOffset>>`: owner =
`LAUNCHPAD_PROGRAM_ID`, `LAUNCH_SPLIT_DISCRIMINATOR [22, 202, 94, 61, 172,
64, 92, 193]`, `LAUNCH_SPLIT_LEN 79`, `MINT_OFFSET 8`, `TEAM_WALLET_OFFSET
40`, `TEAM_BPS_OFFSET 72`, `DEV_BPS_OFFSET 74`, `HOLDERS_BPS_OFFSET 76`,
`BUMP_OFFSET 78`; address re-derived from the stored bump
(`SplitConfigMismatch`). In `swap`, when a split is present on a
creator-bearing pool: the GROSS creator leg is `bps_of(amount, split.creator
+ split.referral)` (standard 40 + 10 = 50, large 5 + 0 = 5, Tier 2 has no
creator and no split); `team = gross × team_bps / 50`, `holders = gross ×
holders_bps / 50`, `dev = gross − team − holders`; `team_bps > 0` requires
the team wallet's system-owned WRITABLE account among the remaining accounts
or in the named `referrer` slot (`TeamWalletMissing`), paid directly — the
`resolve_referral` fold never applies to a split pool; `holders_bps > 0`
requires the Gold route (`GoldAccountsMissing`), the holders cut to the
vault or WAIVED in the hour (buy: not charged; sell: added to the payout);
dev → `creator` (the rent fold applies to the dev leg as to the creator leg
today). `SwapEvent.creator_fee` = dev, `referral_fee` = team; a new event
`SplitPaid { pool, mint, trader, team, dev, holders, waived }`. No split →
the legacy path exactly as today minus Cashback. Quote pools: a split with
`holders_bps > 0` cannot exist on one (the launchpad refuses it), so
`GoldQuotePoolUnsupported` stays for legacy Gold. Cashback removed (6026
freed). Errors appended after 6025: `TeamWalletMissing` 6026,
`SplitConfigMismatch` 6027.

**Built (Stream D, 2026-10-11) — deviations recorded:** `find_launch_split`
also re-checks `team + dev + holders == 50` (`SplitConfigMismatch` on a record
that cannot exist). The split pool's gross is ONE floor of 50 bps where the
legacy path floors 40 and 10 separately, so for some amounts the LP leg is one
lamport lower than legacy and the trader total and house are identical
(pinned across eleven amounts). A split pool whose `holders_bps == 0` still
needs the Gold config and vault on the wire — the mint is hooked and the hook
needs them anyway; the route is simply unused. On a split pool the named
`creator` / `creator_quote` slots carry the DEV cut and `referrer` /
`referrer_quote` carry the TEAM cut; the Gold vault carries holders;
`SwapEvent.creator_fee` = dev, `referral_fee` = team; `SplitPaid { pool, mint,
trader, team, dev, holders, waived }` follows it. The .so is 574,256 B against
759,344 B of programdata (fits).

*(Amended 2026-11-15, §6.9.5: everything above describes a pool whose creator
is a wallet. A pool whose `creator` is the fee program's config for its mint
— set by `seed_pool` at migration or by the new, launchpad-only, one-way
`set_pool_creator` — does not read the recorded split: the whole gross leg
rides the `creator` slot to the DEX's `["fee_vault", pool.creator]`, the
`referrer` slot and the Gold vault carry nothing of it. Inside the launch's
Golden Hour that whole gross leg is waived to the trader instead (§6.9.1a
decision 2); a pool whose mint has no hour never waives. No error code was
added; the .so is 606,136 B.)*

### 6.5 Error codes (launchpad, after 6061 — Cashback's 6062–6064 are deleted)

6062 `SplitSumMismatch` · 6063 `SplitTeamWalletRequired` · 6064
`SplitHourInvalid` · 6065 `TeamWalletMissing` · 6066
`SplitHoldersOnQuoteMarket` · 6067 `BigRedNothingToRedirect` · 6068
`SplitMintNotFresh` · 6069 `SplitMintExtensions` · 6070
`SplitPresaleFixedUnsupported` · 6071 `SplitConfigMismatch` · 6072
`MarketingWindowOutOfRange` · 6073 `MarketingSnapshotClosed` · 6074
`MarketingInvalidSnapshot` · 6075 `MarketingNoSnapshot` · 6076
`MarketingThresholdNotMet` · 6077 `MarketingClaimsClosed` · 6078
`MarketingInvalidProof` · 6079 `MarketingInvalidPoints` · 6080
`MarketingNothingToClaim` · 6081 `MarketingInsolvent` · 6082
`MarketingAlreadySettled` · 6083 `MarketingSettleNotYetAllowed` · 6084
`MarketingNotAClaimant` · 6085 `MarketingNothingDue` · 6086
`MarketingFounderCannotClaim` · 6087 `MarketingSnapshotNotMonotonic` · 6088
`MarketingUnauthorized` · 6089 `MarketingAllocationMissing`.

*(Amended 2026-11-15. This list is the roster as locked on 2026-10-11 and
stops at 6089; the program's roster has been appended to five times since,
never renumbered, and `verify-fee-invariants` §4c pins the whole of it by
name and order:* 6090 `MarketingRetiredUseSplit` · 6091 `GoldRetiredUseSplit`
· 6092 `SplitMissing` *(§6.2's "Tightened" paragraph)* · 6093–6102
pre-launch marketing's ten (`MarketingModeInvalid` … `MarketingNotCurated`
6101, `MarketingCuratedClaimsMoved` 6102; `docs/pre-launch-marketing-2026-10-17.md`)
· 6103–6114 the 2026-11-01 review's twelve (`FeeVaultMissing` …
`MinTokensOutZero`) · 6115 `ZeroCapAccountsMissing`
(`docs/zero-capital-launch-2026-11-06.md`) · **6116 `CreatorFeesHandedOver` ·
6117 `HandoffBigRedEnabled` · 6118 `HandoffQuoteMarket` · 6119
`HandoffAccountsMissing`** *(fee sharing, §6.9.7). The DEX's roster ends at
6033 `PoolTokenAccountTampered`; fee sharing added nothing to it.)*

### 6.6 EVM (`contracts/evm`, undeployed — free)

`SigmaBondingCurve`: Cashback removed; `createLaunchSplit(name, symbol,
delaySeconds, hourUtc, teamWallet, teamBps, devBps, holdersBps,
bigRedBuybackBps, bigRedAutoTriggerMcap)` with `require(team + dev + holders
== CREATOR_FEE_BPS)` where `CREATOR_FEE_BPS` becomes the GROSS 70
(`REFERRAL_FEE_BPS` retired from the sum; the four-term pins move to
130 = 70 + 20 + 40), `teamWallet != 0 iff teamBps > 0`, `hourUtc ≤ 23 iff
holdersBps > 0` else 255; the Gold token is deployed when `holdersBps > 0`,
the plain token otherwise (EVM has no hook-slot problem; two token shapes are
fine), the Big Red vault when `buybackBps > 0`; a `splits[token]` struct
mapping (not a `Market` field); `_routeFee` three cuts — team → `claimable[teamWallet]`,
holders → `claimable[token]` (the Gold token pulls), dev → `claimable[bigRed ?: creator]`;
treasury the remainder; `_goldWaived` = the holders cut only, inside the hour;
`setLaunchReferral` / `createGoldLaunch` / `createCashbackLaunch` retired
(undeployed). `SigmaPool`: reads the split by staticcall where it read
`referralWallet`, credits three recipients, `_goldWaived` holders-only;
`setGoldToken` stays for pools whose token is Gold. The 404 contract is on
its own branch: its leg is 50 (D17) and its split and marketing bolt-on are
built when that branch is picked up. Contract size: `forge build --sizes`
must stay under 24 576 B on both; if `SigmaBondingCurve` does not fit,
`createLaunchSplit` moves to a `SigmaLaunchKinds` helper the curve
delegatecalls — decide by measurement, not guess.

**Built (Stream E, 2026-10-11) — deviations recorded:** `createLaunchSplit(name,
symbol, delaySeconds, hourUtc, teamWallet, teamBps, devBps, holdersBps,
bigRedBuybackBps, bigRedAutoTriggerMcap)` plus its atomic twin
`launchAndBuySplit(…, minTokensOut)`; `splits(address)` returns five words
(teamWallet, teamBps, devBps, holdersBps, hourUtc); event `LaunchSplitSet`
beside `MarketCreated`; `CREATOR_FEE_BPS` is the gross 70, `REFERRAL_FEE_BPS`
retired, the constructor asserts 70 + 20 + 40 = 130; `NO_GOLD_HOUR = 255`;
errors `SplitSumMismatch`, `SplitTeamWalletRequired`, `SelfReferral`,
`SplitHourInvalid`, `BigRedNothingToRedirect` (the Big Red vault is attached in
the create on the EVM, so O3's refusal lives there). `createLaunch`,
`launchAndBuy`, `createGoldLaunch`, `launchAndBuyGold`, the Cashback creators,
`setLaunchReferral`, `referralWallet`, `isGold`, `isCashback` are gone (all
undeployed); `createBagworkLaunch` records the all-dev split so every market has
a record. `SigmaPool.seed()` no longer rewrites `creatorLegRecipient_` at all:
the dev share goes to the recipient as handed, the holders share to
`goldToken`'s own field, the team share to the team wallet — `launchSplit()` is
the pool's read; a team share with no wallet or a holders share with no Gold
token folds to the dev (fail-closed into claimable money). Gold + Big Red are
COMBINABLE on the EVM, so `SigmaGoldToken.setBigRed` (launchpad-only, one-shot)
introduces the vault as venue #3 — otherwise its buybacks would accrue
reflections it could never claim. `splits[token].hourUtc` is the creation
record; the LIVE hour is the Gold token's `goldHourUtc` (creator-movable, as
before). Sizes: curve 18,530 B, pool 8,307 B (both shrank). Forge 229/229 across
13 suites; harness-fee-split rewritten (93 checks — `RECORDED_MIN_CHECKS` raised,
not lowered); verify-curve-parity §7 is red by design until the client ABI
literal names `createLaunchSplit` / `launchAndBuySplit` / `splits`.

### 6.7 Client (`src/`)

`fees.ts`: the fee model gains a per-launch split {teamBps, devBps,
holdersBps} and the breakdown rows team / dev / holders; `cashback*`
removed; label helpers take the split. `programs.ts`:
`deriveLaunchSplit`, `readLaunchSplit` (cached), `buildCreateLaunchSplitInstruction`,
`launchSplitKeys(mint, split, teamWallet, quote?)` (the split PDA + the team
wallet's destination when `teamBps > 0` + the Gold accounts when `holdersBps
> 0`), the Cashback section deleted; the trade builders take `split`.
`useSigma.createSplitLaunch` (model `createGoldLaunch`; the mint is created
with the sigma_gold hook in the same tx), `buy`/`sell` read the split and
append its keys; `useSigmaDex.swap` the same; `configureBigRed` mirrors
`BigRedNothingToRedirect`; `useEvmLaunch` ABI literal for
`createLaunchSplit`. `launchPipeline`: one dispatch; refusals `SPLIT_SUM`,
`SPLIT_TEAM_WALLET_REQUIRED`, `SPLIT_HOUR`, `SPLIT_HOLDERS_ON_PAIR`,
`MARKETING_WINDOW`; `features.cashback/gold/bigRedButton` → `split`,
`teamWallet`, `hourUtc`, `marketing: { bps, windowSeconds }`. Routes:
metadata and EVM record validate the sum and the wallet rule server-side and
persist `teamBps/devBps/holdersBps` (SQL file `prisma/sql/2026-10-11-fee-split.sql`,
not applied by the build), `referralWallet` = the team wallet. `badges.ts`:
`TokenContractBadge = "split" | "bigRed"` *(amended 2026-11-15: `"split" |
"bigRed" | "zeroCap"` since Zero Capital, 2026-11-06 — fee sharing adds no
badge kind. A "split" badge's "locked at creation" copy describes the RECORD;
on a handed-over market the record is no longer what the leg is divided by,
§6.9.2, and a `BigRedState.buyback_bps` of 65,535 is the handed-over flag,
never a buyback share)* ("split" renders the glyph whose
popover prints team / dev / holders; `bigRed` when armed; legacy rows with
none → null/"Plain"); glyph consumers follow. The form: three integer
sliders (whole bps, `min 0`, `max 50 | 70`, sum gate live and at submit), the
team-wallet field with the `@` mode, `GoldHourPicker` shown iff `holdersBps >
0`, Big Red as the post-launch arming toggle, the Marketing card (1–20%
whole-percent slider, the window picker 24 h–21 d default 7 d, the five-per-
percent threshold line, the founder's copy verbatim — P6, P7, the burn
notice, the airdrop copy), `describeTxError` rows for 6062–6089 and DEX
6026–6027. `@handle`: `?handle=&chain=` on the referral check route through
`resolveWallet`, `NO_WALLET_ON_CHAIN`, typeahead on `/api/users/search` with
a per-IP ceiling, the `@` mode in `ReferralPartnerField`. The wallet
disclosure acknowledgement before the first sell of a claimed allocation
(P8). verify-marketing's §0.4 "airdrop" grep flips to PIN the founder's
strings.

**Built (client + gates, 2026-10-16).** Everything above landed; what the
build changed beyond it, so the next reader is not surprised: the `useEvmLaunch`
ABI literal declares `createLaunchSplit`, `splits` and the two events and
NOTHING the curve retired (the `createLaunch` entry and hook callback are gone;
the form calls `createSplitLaunch`); verify-curve-parity §7 reads a `public`
mapping's compiler-written getter as the function it is (`splits(address)`),
which is what turned its red-by-design lines green. `src/lib/gold/launch.ts`
(the retired `create_launch_gold` builder) is deleted — nothing may build an
instruction that only refuses. The gates were re-pinned rather than loosened:
verify-client-ordinals §2 carries `create_launch_split` in both optional
branches, the split as 3-or-4 trailing accounts on buy/sell, the launchpad's
five marketing instructions (through the module's own names AND the `ix*`
wrappers), and §2f asserts launchSplitKeys' CONTENT plus every
`validateLaunchSplit` refusal before a signature; verify-gold §1 holds the hook
at seven metas (the source owner's `["ph"]` row is the fifth extra), the error
rosters at ten / 6024–6028, `[0, 2, 0]` validation seeds, and §8 pins the trade
paths' `readLaunchSplit` → `split` → `launchSplitKeys` chain; verify-marketing
§6/§6b mirror the 178 / 81 / 41 / 113-byte layouts, `settle` not sweep, the
launchpad-and-gold PDA split, and the worked tax vector by the split (17 → team
3 / holders 6 burned / dev 8, measured 11); verify-fee-invariants credits the
routes' sum check through the ONE rule (`validateLaunchSplit`, whose `SPLIT_SUM`
branch it also pins). `ScoringInfoBubble` says both paths burn (O11).
`npm run test:anchor:marketing-graduation` targets `tests/marketing-bolt-on.ts`.

### 6.8 File ownership for the parallel build

- Stream L (launchpad core): `programs/sigma-launchpad/src/{lib,state,constants,errors,events}.rs` except the marketing module.
- Stream M (marketing bolt-on): `programs/sigma-launchpad/src/marketing.rs` (+ `marketing_math.rs`, `merkle.rs` ported), its wrappers added to `lib.rs` by Stream L from M's exported signatures; M appends its error variants AFTER the marker `// ── marketing bolt-on errors (6072+) ──` in `errors.rs` and its events after `// ── marketing bolt-on events ──` in `events.rs`.
- Stream G (composite hook): `programs/sigma-gold/**`.
- Stream D (DEX): `programs/sigma-dex/**`.
- Stream E (EVM): `contracts/evm/**`, `test/evm/**`, `scripts/evm/**`, `scripts/verify-bigred.mjs`'s EVM pins.
- Stream C (client + gates + docs): `src/**`, `scripts/verify-*.ts|mjs`, `docs/**`, `prisma/sql/**`, after the program IDLs are built.
- Stream T (localnet tests): `tests/**`, after the program IDLs are built.

### 6.9 Amendment, 2026-11-15 — fee sharing: the creator may hand the whole leg over, once, to a list that locks once

**Status: built in the tree, NOT deployed anywhere, not committed.** This
section amends the contract above; where an earlier sentence in §6 is no
longer the whole truth it now carries a dated pointer here rather than being
rewritten. `scripts/verify-fee-invariants.ts` §4e is the gate for this
section, as §4c is for the rest of §6.

#### 6.9.1 The founder's three decisions (fixed)

1. **The whole leg.** The WHOLE creator leg of a handed-over market — the
   dev, team and holders cuts together — goes to the sharing config. Until a
   config exists the market trades and divides its leg exactly as it does
   today: `buy` / `sell` / `buy_v2` / `sell_v2` and `configure_big_red` are
   unchanged byte for byte, and so is `init_quote_config` (deployed; its
   account list is frozen). ONE instruction DID move on the wire for every
   market, handed over or not: `migrate` gained one required appended
   account (§6.9.3, §6.9.8).
2. **One write, then locked.** The lock is one-shot and irreversible. The
   share list can be written exactly once after the config is created, and
   that write IS the lock (`admin_revoked = true`). No setter afterwards, no
   reset key, no CTO admin, no transfer of the admin role, no standalone
   revoke.
3. **No team-wallet-as-PDA workaround.** Fee sharing is not done by naming a
   program address as a split's team wallet at creation. It is an explicit
   handover of the leg, so the launchpad AND the DEX both carry appended code
   (the DEX change is what makes "the whole leg" true after graduation).

#### 6.9.1a Second round, 2026-11-15 — four more decisions (fixed)

1. **Team partner consent: no signature required.** The creator alone hands
   the leg over and the creator alone writes the list. A wallet named in the
   list signs nothing; it is simply paid by `distribute_creator_fees_v2`
   whenever anyone runs it. No code changed for this.
2. **The Golden Hour zeroes the creator's cut — after a handover too.** On a
   handed-over market whose mint carries a Golden Hour (the Gold config's
   `hour_utc` is 0–23), the WHOLE creator leg is waived inside that one-hour
   daily window: on a buy it is not charged to the buyer, on a sell it is
   returned to the seller with the proceeds — on the curve AND on the DEX,
   on every fee tier. The sharing config's vault receives nothing for that
   leg in that window, and the leg resumes, whole, the second the hour ends.
   A handed-over market with no hour (`hour_utc == 255`, or a mint with no
   Gold route) never waives. Sigma's leg and the LP leg are never touched:
   in the hour a trade pays 0.80% (Sigma 0.60 + LP 0.20) instead of 1.30%.
   This SUPERSEDES the first build's "no Golden Hour waiver after a
   handover"; every sentence that said so is corrected below.
   *As first built (2026-11-15), superseded the next day:* the hour was the
   Gold config's live value, which the mint's creator could move at any time
   with `set_gold_hour`, handed over or not — so the window in which the
   locked shareholders receive nothing was the creator's to place, and to
   move. Whether it should freeze was left open here.
   **CLOSED 2026-11-16 — founder decision D4: the hour is FROZEN AT THE FEE
   HANDOFF.** After `hand_over_creator_fees` the creator can no longer move
   it; the same irreversible spirit as the share lock. Contract in §6.9.1b.
3. **Seven wallets, one transaction, from the app.** The share screen
   configures a list of 1–7 wallets in ONE transaction. A list of eight to
   ten is not configurable from the screen at all; the two-transaction path
   is removed from it. **The program is unchanged and still accepts 1..=10
   entries** (`MAX_SHAREHOLDERS = 10`, pinned by §4e and exercised at ten by
   `tests/fee-sharing.ts`): seven is the app's limit, not the contract's, and
   a caller that builds `update_fee_shares_v2` itself can still write ten.
4. **Skip copy stays.** With no config, fees keep following the split set at
   launch; the screen's skip wording says exactly that and was not changed.

#### 6.9.1b Amendment, 2026-11-16 — the Golden Hour freezes at the handover (D4)

**The rule.** From the instruction that hands a market's creator fees over,
that mint's `hour_utc` never changes again. It freezes at the handover — not
at the share list's lock — so a config that is set up but not yet locked is
already frozen. Before the handover nothing changed: the creator moves the
hour as often as they like.

**How (`programs/sigma-gold`, the only code that changed).**
- `SetGoldHour` gained a THIRD account, appended last, required, read-only:
  `creator_handoff`, pinned by `seeds = [LAUNCHPAD_HANDOFF_SEED, config.mint]`
  with `seeds::program = LAUNCHPAD_PROGRAM_ID`. `LAUNCHPAD_HANDOFF_SEED =
  b"creator_handoff"` mirrors the launchpad's `HANDOFF_SEED` (pinned equal by
  `verify-gold` and `verify-launchpad-id-parity` §K). It is not optional and
  not a remaining account: leaving it out is `AccountNotEnoughKeys`, any
  other address is `ConstraintSeeds`.
- `set_gold_hour` refuses with **`HourFrozenAtHandover` (6010, appended last
  to `GoldError`)** when that account is **owned by the launchpad and holds
  data** (`math::is_handed_over`). Both halves are needed: anyone can send
  lamports to the address before a handover, which leaves it system-owned
  and dataless — that is not a handover and freezes nothing (and the
  handover's `init` still succeeds over the gift).
- `GoldConfig` did not move a byte (the launchpad and the DEX read `hour_utc`
  at a pinned offset). No other instruction writes `hour_utc`: `initialize`
  sets it once at creation, `set_gold_hour` is the only setter.

**Why it is permanent.** `hand_over_creator_fees` is the only instruction
that creates `["creator_handoff", mint]` (`init`, inside the fee program's
CPI), and the launchpad has no instruction that closes, reassigns or resizes
it (§4e pins every write). So once the test is true for a mint it stays
true. As with every promise in this section, that is a statement about the
deployed programs: an upgrade of sigma-gold or the launchpad could change
it, and the upgrade authority is the standing trust assumption.

**Consequences, accepted.**
- *The creator picks the frozen value.* The hour may be moved right up to
  the handover — including in the same transaction, in an instruction
  BEFORE it. It freezes at whatever it holds when the record appears. (The
  other order — handover, then `set_gold_hour` — fails the whole
  transaction.) The share screen's "this cannot be undone" list says so.
- *A coin with no hour keeps none.* `hour_utc == 255` is frozen like any
  other value: a handed-over coin launched without an hour can never gain
  one, so its list is never waived against.
- *A coin with an hour keeps it.* There is no way to remove a frozen hour
  either; the list is paid nothing for one hour a day, forever.
- *Not on EVM.* Fee sharing does not exist on Robinhood/Ethereum;
  `SigmaGoldToken.setGoldHour` is untouched.

**Client.** `buildSetGoldHourInstruction` sends the third account; the
dashboard's Gold panel shows the hour read-only with one sentence instead of
"Save window" on a handed-over coin; `describeTxError` carries 6010. The
`gold-hour` mirror route needs no guard — it only ever records the hour the
chain holds, and re-mirroring a frozen hour must keep working.

**Deploy — sigma-gold is now part of this release** (§6.9.8). 350,216 B
as built from this tree (342,584 B before this amendment, 345,720 B after it;
the held on-chain fixes, D5 on 2026-12-11, added 4,496 B). `sigma_launchpad.so`, `sigma_dex.so` and
`sigma_fee_sharing.so` are byte-identical to the build before this
amendment: the launchpad links the gold crate but calls nothing that moved.

**Tests.** `tests/fee-sharing.ts` "the Golden Hour is FROZEN at the
handover" (before/after, omission, substitution, the lamport gift, both
orders in one transaction, the no-hour coin). The two waiver specs there
used to move the hour on an already handed-over market to line it up with
the clock; they now set the hour first and hand over second, each on a
market of its own.

#### 6.9.2 What "locked forever" means now

§6.2's `LaunchSplit` is unchanged: 79 bytes, written at creation, no setter,
no admin key, and still what every market that was never handed over is
divided by. What changed is that the record is no longer the last word on a
market whose creator chooses otherwise:

- **Before a handover** — the split record decides, as §6.2 says. Nothing
  about how those markets trade or divide the leg moved; the only wire
  change is the one appended account on `migrate` (§6.9.3, §6.9.8).
- **The handover** — creator-initiated, one-way, once per mint. From that
  instruction on, the split record is no longer what the leg is divided by;
  the whole leg accrues to the sharing config. Nothing un-hands a market.
- **The lock** — the config's share list starts as the creator alone at
  10,000 bps, may be written ONCE, and is final from that write.

So the two-step promise is: the split is locked at creation; a creator may
replace it, once, with a share list that itself locks once. A shareholder's
cut can never be edited away, by the creator or by Sigma — the fee program
has no instruction that could do it and no upgrade-independent key that
could (§6.9.4).

#### 6.9.3 Launchpad (`programs/sigma-launchpad`) — appends only

No field was added to `Market`, `BigRedState` or `LaunchSplit`, and no named
account was added to `buy`, `sell`, `buy_v2`, `sell_v2` or
`configure_big_red`.

**The sentinel.** "Handed over" ⇔ `BigRedState.buyback_bps ==
BIG_RED_HANDED_OVER_SENTINEL` (`u16::MAX`, asserted at compile time to be
above 10,000). `big_red_state` is the one per-market account `buy` and `sell`
already REQUIRE by seeds, so a trader can neither omit nor substitute the
flag and no trade's account list moved. The value is unreachable any other
way: both inits write 0 and `configure_big_red` requires `buyback_bps <=
10_000` before its write. Off-chain readers of `BigRedState` must treat
65,535 as the flag and never render it as a buyback share.

**New account** `CreatorHandoff`, PDA `["creator_handoff", mint]`
(`HANDOFF_SEED`), 73 bytes: `mint: Pubkey @8 · recipient: Pubkey @40 · bump:
u8 @72`. Written once by the handover (`init`, never `init_if_needed`); no
setter, no close.

**New instruction** `hand_over_creator_fees()` — no args, appended last,
fourteen accounts: `market` (read-only, `has_one = creator`) · `mint` ·
`creator` (signer, pays all rent) · `sharing_config` (SIGNER, seeds
`["sharing-config", mint]` under `FEE_SHARING_PROGRAM_ID`) · `launch_split`
(typed, read-only) · `big_red_state` (mut) · `quote_config` (existence probe)
· `creator_handoff` (init) · `recipient_fee_vault` (the launchpad's
`["fee_vault", sharing_config]`) · `dex_fee_vault` (the DEX's) · `dex_pool` ·
`dex_program` · `system_program` · `quote_lock` (mut, the launchpad's
`["quote_vault", mint]`, untyped — last).

- **Who can call it.** The market's creator must sign AND the fee program's
  config PDA for that mint must sign. Only the fee program can produce the
  second signature, so the instruction runs only inside that program's
  `create_fee_sharing_config`, for that mint. No client builds it directly.
- **Split markets only.** `launch_split` is a required typed account: a
  legacy market (plain `create_launch`, Bagwork) has none and fails at
  account validation (Anchor 3012). The handover reads the record's existence
  and never writes it.
- **Big Red — mutual exclusion, both ways, for good.** The handover is
  refused while Big Red is enabled (**6117 `HandoffBigRedEnabled`**). After
  it, `configure_big_red` refuses ANY call — enable or disable — as its first
  statement (**6116 `CreatorFeesHandedOver`**), because either call rewrites
  the field the flag lives in. Hence: handed over ⇒ Big Red can never be
  enabled ⇒ `execute_big_red` (which requires `enabled`) never reaches the
  DEX with a creator that is no longer `pool.creator`. `reclaim_big_red`
  still works and pays the human creator what an earlier Big Red left in its
  vault.
- **Quote / pair markets are excluded — from both sides.** The handover is
  refused when `["quote", mint]` exists (**6118 `HandoffQuoteMarket`**): the
  config holds SOL only. And a handed-over market can never BECOME a pair
  market, without a line changing in `init_quote_config`:
  - **`init_quote_config`'s wire is UNCHANGED** — the nine accounts it was
    deployed with, no `big_red_state`, no read of the flag, no 6116. It is a
    live instruction; `verify-quote-registry` §13c freezes its account list
    (a tenth account, even appended, bricks every caller already running —
    an earlier draft of this section appended one and that gate refused it).
  - **The handover squats its quote vault.** `hand_over_creator_fees` leaves
    a `NativeQuoteLock` (41 B: discriminator, `mint`, `bump`) at
    `["quote_vault", mint]` — the address `InitQuoteConfig.quote_vault` is
    Anchor `init` on. An `init` onto an account that holds data under a
    non-system owner fails in the system program's `allocate` ("already in
    use") during account validation, before the handler runs, whoever calls
    and whatever they leave out. This is the mechanism `create_launch_bagwork`
    and `create_launch_zerocap` already use, at the same address with the
    same bytes. Nothing reads that address's existence as "this is a pair
    market" (that is `["quote", mint]`, which is NOT occupied), so no trade,
    migration or Big Red path reads the market differently.
  - **Created by hand, not by `init`.** A Zero Capital launch is a split
    market and already holds its lock from birth; an `init` there would make
    every Zero Capital market impossible to hand over. So the slot is an
    untyped, seeds-bound, required account and `ensure_quote_lock` decides:
    this mint's lock already there → accepted as it stands, not rewritten,
    nothing charged; the untouched address → `create_account`; an address a
    stranger sent lamports to → topped up to rent, `allocate`, `assign` (the
    gift is kept, so a rent deposit cannot block a handover); anything else
    → `HandoffQuoteMarket`. The creator pays the lock's rent (1,176,240
    lamports) when it is created.
  So `buy_v2` / `sell_v2` are unchanged and unreachable for a handed-over
  market.
- **Body.** Ensure the quote lock → top up both venues' fee vaults of the config to
  `Rent::minimum_balance(0)` from the creator (so no trader on either venue
  pays a first-credit rent top-up) → write the record (`recipient` = the
  config) and the sentinel → if the market has migrated, CPI
  `sigma_dex::set_pool_creator(config)` signed by the market PDA → emit
  `CreatorFeesHandedOver { mint, creator, recipient }`. Works on an Active, a
  Graduated and a migrated market. A second call fails at the `init`.

**Routing on `buy` / `sell`** — a FIRST arm, ahead of the split arm and the
legacy arm: if the sentinel is set, `find_creator_handoff(mint, remaining)`
(owner = this program, discriminator, mint match, address re-derived from the
stored bump) and pay the WHOLE `creator_slice` to the launchpad's
`["fee_vault", handoff.recipient]`.

- No team cut, no holders cut, no dev cut, no Big Red, no legacy referral.
- **The Golden Hour waives the WHOLE leg after a handover** (§6.9.1a
  decision 2; this replaces the first build's "no waiver"). Each pay helper
  resolves the handoff record and the config's vault FIRST, then asks
  `handed_over_leg_waived(creator_slice, hour, now)` — the whole
  `creator_slice` when `is_gold_hour(now, hour)` for the Gold route's hour,
  else 0; no route or hour 255 is always 0. In the hour, on a buy
  `creator_leg_waived = creator_slice` and the lamports never leave the
  buyer; on a sell `debit_market` pays the slice back to the seller with
  the proceeds. Nothing is credited to the config's vault (so no rent top-up
  either), and `TradeEvent.sol_amount` nets the waived leg exactly as it
  does for the split arm's hour. Outside the hour the whole slice goes to
  the config as before. The mint's hook and its Gold accounts are
  unaffected (the hook still runs on every transfer); the Gold vault is not
  credited by a handed-over market's trades at any hour.
- **Omission is refused, never routed around** — the SplitMissing rule
  (§6.2): a handed-over trade that does not carry the record fails **6119
  `HandoffAccountsMissing`**; one that carries the record but not the vault
  fails `FeeVaultMissing` (6103) — inside the Golden Hour exactly as
  outside it: the hour changes what is charged, never what must be on the
  wire. `find_gold_route` and the `SplitMissing` check still run first,
  unchanged, so the split record and the Gold pair still ride.
- Reported as `FeeVaultCredited { role: 3 }` (3 = sharing config, whole
  creator leg) and NO `SplitPaid` — both would double-count. Inside the
  hour nothing is credited, so there is no `FeeVaultCredited`; the one
  report is the existing event `SplitPaid { team: 0, dev: 0, holders: 0,
  waived: creator_slice }` — the same `waived` field an indexer already
  reads for the split arm's hour. No event was added.
- Sigma's leg and the LP leg are computed from the full fee exactly as
  before. The trader's total is still 1.3%.

**`migrate`** — one required, seeds-bound account APPENDED last
(`creator_handoff`, twentieth): when the record exists the DEX pool is seeded
with `handoff.recipient` as its creator instead of `market.creator`, so a
market handed over before graduation is handed over on the DEX from its
first swap. Every `migrate` caller must now pass the address, handed over or
not.

**The paper-hands token tax is UNCHANGED.** `pay_paper_hands_tax` is
token-denominated and still divides by the `LaunchSplit` record — team and
dev in tokens to their ATAs, the holders' share burned (O5) — on a
handed-over market as on any other. The handover moves the SOL creator leg
of trades and nothing else. Whether that tax should follow the share list is
an open product question, deliberately not decided here.

#### 6.9.4 Fee program (`programs/sigma-fee-sharing`, new, id `EkC4tM9q89B3KUw2Z8U4ShY7hYbHmRGwRB6ydg1LtAJo`)

`SharingConfig`, PDA `["sharing-config", mint]`, allocated at exactly 1024
bytes: `bump u8 @8 · version u8 @9 · status u8 @10 · mint @11 · admin @43 ·
admin_revoked bool @75 · shareholders Vec<{ address, share_bps: u16 }> @76 ·
owed Vec<u64>` (same length and order as the list).

EXACTLY three instructions:

1. `create_fee_sharing_config()` — the market's creator signs and pays.
   Inits the config (admin = creator, unlocked, list `[(creator, 10_000)]`)
   and CPIs `hand_over_creator_fees` with the config PDA signing. One
   instruction, all or nothing.
2. `update_fee_shares_v2(shareholders)` — the config's admin, requires
   `!admin_revoked`. In this order, none of it skippable: validate the list
   (1..=10 entries — the PROGRAM's bound; the app's screen configures 1–7
   in one transaction and nothing longer, §6.9.1a decision 3 — every share
   > 0, no address twice, none of the config /
   its two fee vaults / the programs on the wire, sum exactly 10,000) and
   every new shareholder's wallet (passed writable, System-owned, not
   executable, already rent-funded — whether anyone can SIGN for the address
   is not checked, so a funded multisig vault passes and so does a mistaken
   funded PDA) → sweep BOTH venues → pay the old shareholder (the admin)
   everything the config holds above its own rent floor, refusing by name
   (`AdminNotPayable`) when that credit would leave the admin's wallet below
   its rent-exempt minimum → write the list, zero the earmarks, set
   `admin_revoked = true`. Fees earned before the lock are the creator's;
   the new shareholders never receive them.
3. `distribute_creator_fees_v2()` — permissionless. Sweeps both venues, then
   `distributable = lamports − rent floor − Σ owed`; each shareholder is due
   `owed_i + floor(distributable × share_bps_i / 10_000)`.

**Lock semantics.** `shareholders`, `admin` and `admin_revoked` are written
by `create` and `update` only — five assignments in the whole crate; with the
deferral ledger `owed` (create, update, and one slot per shareholder in
distribute) the gate enumerates eight, of any assignment operator, and
refuses a `&mut` borrow of any of the four fields. `update` is refused before
its handler runs once `admin_revoked` is true (`AdminRevoked`), and nothing
ever writes it back to false. There is no instruction named or shaped like an
admin change, a reset, a transfer, a revoke, a close or a setter, and the
config is never reallocated, closed or reassigned — nor drained: both
handlers that pay out of it define `floor = rent.minimum_balance(config's own
size)` and pay only what is above it, so no payout can take the account to
zero and have the runtime purge it. That matters beyond the share list: the
DEX takes "`pool.creator` is this program's config for the mint" as proof of
a handed-over pool, and a purged config would read as an ordinary wallet.

**The config is the vault — and why.** There is no separate vault account.
Fees accrue on each venue to that venue's own existing `["fee_vault",
config]` and are swept by the fee program CPI-ing the venue's existing
`claim_fee_vault` with the config PDA signing as the vault's recipient, so
the lamports land in the config account itself; payouts are direct debits of
the config. A separate System-owned vault was designed first and rejected in
review: moving lamports config → vault by hand and then paying out of the
vault with a System CPI fails `UnbalancedInstruction` (the launchpad measured
exactly this in `migrate`). The rule that falls out, in every instruction:
all CPIs first, then direct lamport moves, and no CPI after the first direct
move. Both venues' vaults are required, address-pinned accounts on the lock
and on every distribution, so a caller cannot leave a venue unswept.

**A deferral ledger instead of Pump's whole-skip — and why.** A direct
credit that leaves a System account between zero and its rent-exempt minimum
aborts the whole transaction. Pump's program handles that by skipping the
ENTIRE payout when any one share would land under rent. With a list that can
never be edited, that lets one shareholder who keeps their wallet empty
stall everyone else for as long as they like (a 1-bps share needs about 8.9
SOL of accrued fees before it clears rent). So here a shareholder who cannot
be credited — an empty wallet whose cut is under the minimum, or an address
that has become program-owned — has their cut EARMARKED in `owed[i]`: it
stays in the config, is excluded from every later split, and is paid to that
shareholder alone the first time they can be credited. Everyone else is paid
in full in the same call. Rounding dust is never earmarked and rolls into the
next round, so `Σ paid + Σ owed + dust == distributable (+ earlier
earmarks)`. The one thing the CALLER controls about a recipient — whether it
is passed writable — is a hard error, never a deferral: a deferral the caller
could force would let anyone postpone a shareholder's money.

#### 6.9.5 DEX (`programs/sigma-dex`) — one append, no new error code

**New instruction** `set_pool_creator(new_creator)`, appended last. Accounts:
`pool` (mut, `has_one = token_mint`) · `token_mint` · `authority` (signer,
the launchpad's market PDA for the mint — exactly `seed_pool`'s guard, so
the launchpad is the only possible caller). `new_creator` must equal
`PDA(["sharing-config", token_mint], FEE_SHARING_PROGRAM_ID)`
(`BadCreatorAccount` 6017) and the pool must be seeded with a creator
(`NotGraduated` 6006). One-way by construction: the only value it can write
is that derived address. Emits `PoolCreatorSet { pool, mint, old_creator,
new_creator }`.

**`swap`** — a pool is handed over ⇔ `pool.creator` IS that derived address
(the account's owner is a prefilter that skips the derivation on every
ordinary pool, never the proof: a wallet can `assign` itself to any program
id). When handed over the recorded split is not read; the swap trades under a
synthetic split of team 0 / dev `SPLIT_LEG_BPS` / holders 0, so the whole
GROSS creator leg (50 bps standard, 5 large) rides the dev position to the
DEX's `["fee_vault", pool.creator]` — no team destination, no holders cut
(so no `SplitMissing`; a Gold-hooked mint's swap still carries its Gold
config and vault, because `find_gold_route` runs first and the hook needs
them). Reported as `FeeVaultCredited { role: 3 }` with no `SplitPaid`;
`SwapEvent.creator_fee` is the whole leg.

**The Golden Hour on a handed-over pool** (§6.9.1a decision 2; replaces the
first build's "nothing to waive"). The hour is read where it always was —
`find_gold_route`'s `hour_utc` — and `waived_in_hour` gained one argument,
`handed_over`: when it is set and the hour is on, the waiver is every cut
`apply_split` carved (on the synthetic split, the one dev-position cut — the
whole gross leg), on the standard and the large tier alike; a pool with no
route or hour 255 waives 0. Swap takes it out of `fees.creator` ALONE
(`dev_waived`); the holders leg's own waiver on an ordinary split pool is
the same code it was (`holders_waived`). On a buy the buyer is charged
`amount_in − waived` and the pool receives the same `to_pool` as outside the
hour; on a sell the seller is paid `trader_net + waived` and the pool gives
up the same `out_gross − lp`. House is paid its full `fees.house` and the
LP leg is unchanged. The config's DEX vault is still REQUIRED on the wire in
the hour (`FeeVaultMissing` 6030) although nothing is credited to it. In the
hour `SwapEvent.creator_fee` is 0 and `amount_in` (buy) / `amount_out` (sell)
carry the waiver; there is no `FeeVaultCredited`, and `SplitPaid { team: 0,
dev: 0, holders: 0, waived }` is the report — the launchpad's convention. Swap's account list
and the `Pool` layout are unchanged. The error roster still ends
`PoolTokenAccountTampered` 6033.

The fee program id is restated in three places — the fee crate's
`declare_id!`, the launchpad's `FEE_SHARING_PROGRAM_ID` and the DEX's — and
they fail differently: a wrong launchpad copy refuses every handover (loud);
a wrong DEX copy fails nothing and pays the leg by the old split (silent).
`verify-launchpad-id-parity` §K and `verify-fee-invariants` §4e pin all three
and Anchor.toml.

#### 6.9.6 The Big Red form mutes the team share (client rule, same day)

Separate from the handover and shipped beside it: when Big Red is the pick
in the create form, the TEAM slider is held at 0 and disabled, exactly as
holders already is, and the team's figure is folded into the dev share
before anything is signed (`launchPipeline` applies the same fold for any
caller that is not the form). Big Red redirects the dev share only (O3), so a
Big Red launch's whole leg is the dev share it redirects. This is a client
rule by design: the split locks at create and Big Red arms afterwards, so a
program rule would break team-share markets already live.

#### 6.9.7 Errors and events

Launchpad, appended after 6115 `ZeroCapAccountsMissing`: **6116
`CreatorFeesHandedOver`** · **6117 `HandoffBigRedEnabled`** · **6118
`HandoffQuoteMarket`** · **6119 `HandoffAccountsMissing`**. DEX: none.
Fee program (its own roster, 6000–6011, append-only and pinned by §4e
against the source enum and the built IDL): `NotAdmin` · `AdminRevoked` ·
`BadShareholderCount` · `ZeroShare` · `SharesNotWhole` ·
`DuplicateShareholder` · `ForbiddenShareholder` ·
`ShareholderAccountsMismatch` · `ShareholderNotWritable` ·
`ShareholderNotFundedWallet` · `MathOverflow` (6010) · **6011
`AdminNotPayable`** (the lock's payout to the admin could not land: fund the
admin wallet and retry).

Events: launchpad `CreatorFeesHandedOver`; DEX `PoolCreatorSet`; both venues'
`FeeVaultCredited` gain role 3; both venues' existing `SplitPaid` is emitted
by a handed-over market only inside its Golden Hour, as `(0, 0, 0, waived)`
(§6.9.1a decision 2 — a value convention, no layout change); the fee program emits
`FeeSharingConfigCreated`, `FeeSharesLocked`, `CreatorFeesSwept`,
`CreatorFeesDistributed`, `ShareDeferred`.

#### 6.9.8 Deploy order (the founder's steps; nothing here was deployed)

**ONE order: clients → DEX → launchpad → fee program LAST.** Two facts fix
it. No handover can exist before the fee program is deployed — the
launchpad's `hand_over_creator_fees` needs the fee program's config PDA as a
signer, and only that program can sign for it — so everything before step 4
is unreachable code. And the DEX must already understand a config-owned
`pool.creator` before any launchpad that could seed one is on chain. Each
step is therefore inert until the one after it, and the order can stop
anywhere.

1. **Clients first** — the app, the indexer and the graduation keeper. The
   app reads the sentinel, which no market carries yet, and builds every
   trade exactly as before. The keeper built against the new IDL sends
   `migrate` with the twentieth account; against the launchpad still on
   chain that account lands at the head of the remaining accounts, which
   `migrate` searches by key and by content, never by position — expected
   harmless, NOT rehearsed against the deployed build: rehearse one
   graduation on devnet before relying on it. A keeper that is NOT updated
   fails every `migrate` once the launchpad is upgraded (step 3), on every
   market, handed over or not: restart it from this tree before that step.
2. **DEX** — `set_pool_creator` is callable only by a launchpad market PDA
   and no deployed launchpad calls it; the handed-over branch of `swap` is
   unreachable while no pool's creator is a config. 605,600 B against
   759,344 B of programdata (fits; the reserve-derived tier of §6.10 made
   it 536 B smaller than the fee-sharing build's 606,136 B).
3. **Launchpad — after the DEX, and `solana program extend` FIRST.** The
   `sigma_launchpad.so` built from this tree is 1,874,952 B against 1,872,408 B of programdata:
   2,544 B over, and the loader refuses an extend under 10,240 B. (History:
   the fee-sharing deploy of 2026-11-17 extended 58,040 B from 1,814,368 B
   for a 1,872,408 B build, the fee-sharing build's 1,870,888 B plus §6.10's
   Big Red change; the held on-chain fixes, D5 on 2026-12-11, added 2,544 B.)
   Extend by at least that (with headroom), then upgrade,
   then raise `PROGRAMDATA.sigma_launchpad` and move `DEPLOYED` in
   `scripts/verify-deployed-idl-parity.ts` and `--record` — after a
   byte-for-byte chain dump, never before. Its handover is still
   unreachable: the required signer is a PDA of a program that is not on
   chain yet.
   - **Never upgrade the launchpad while the DEX on chain lacks
     `set_pool_creator`.** Nothing on chain enforces this; confirm it from
     the deployed DEX's IDL first. The new launchpad's `migrate` seeds the
     pool with a handed-over market's config as its creator, and
     `seed_pool`'s wire did not change, so an OLD DEX accepts it — but only
     the new `swap` routes the whole leg to a config. An old DEX would carve
     the leg by the recorded split: the dev cut alone would reach the
     config's vault while the team and holders cuts were paid around the
     locked share list, on every swap, with no error, until the DEX was
     upgraded. (A handover of an already-migrated market fails atomically on
     an old DEX, which has no `set_pool_creator`; that direction is safe.)
     This is the opposite of the standing "launchpad before the DEX" note on
     `SeedPool` in the DEX source, which is about account APPENDS to
     `seed_pool` only and says so.
   - From this step every `migrate` needs its twentieth account.
     `init_quote_config` is untouched: the same nine accounts before and
     after, so no pair-market caller moves.
4. **Fee program, LAST** — first deploy, 278,720 B. Only now can a config
   exist, so only now can a market be handed over; by this point both venues
   already route a handed-over leg whole. Set
   `NEXT_PUBLIC_SIGMA_FEE_SHARING_PROGRAM_ID` after it lands; unset means the
   share surfaces are unavailable.

**sigma-gold — added 2026-11-16 (§6.9.1b): any time after step 1, and
BEFORE step 4.** The four steps above are unchanged; the Gold upgrade is
independent of the DEX and the launchpad and may land before, between or
after steps 2 and 3. What fixes its place:
- *After the clients.* The new client sends `set_gold_hour` with three
  accounts; the Gold program on chain today reads two and ignores the
  third, so an updated client works against both. An OLD client against the
  NEW Gold program sends two accounts and every hour change fails
  (`AccountNotEnoughKeys`) until it is updated — it fails closed, nothing
  is lost, but the dashboard's "Save window" is broken for that interval.
- *Before the fee program.* A new Gold program is inert until a handover
  exists (no `["creator_handoff", mint]` record can exist before step 4, so
  the freeze never fires and the instruction behaves exactly as today). A
  fee program deployed while the OLD Gold program is still on chain opens
  the very window D4 closes: a creator could hand over and still move the
  hour until Gold is upgraded. Nothing on chain enforces this order;
  confirm `set_gold_hour` has three accounts in the deployed Gold IDL
  before step 4.
- Size: 350,216 B. On devnet Gold's programdata is 434,568 B (fits, no
  extend; 345,720 B before the held on-chain fixes, D5 on 2026-12-11). Then move `DEPLOYED.sigma_gold` in
  `scripts/verify-deployed-idl-parity.ts` and `--record` — after a
  byte-for-byte chain dump, never before.

Until step 3 `verify-deployed-idl-parity` is red BY DESIGN for
`sigma_launchpad` and `sigma_dex` (and, from 2026-11-16, for `sigma_gold`
until its upgrade: §B reports `set_gold_hour`'s appended account, §C the
moved fingerprint): §B reports `migrate` as changed (it
gained one appended required account — a deliberate wire change on an
instruction only the keeper builds; `init_quote_config`, `buy_v2` and
`sell_v2`, which `verify-quote-registry` §13c freezes, are untouched),
§C reports the programdata shortfall and both moved fingerprints. None of it
is to be `--record`ed before the redeploy.

#### 6.9.9 Gates and client

- `verify-fee-invariants` — rosters moved deliberately (launchpad
  instructions 38 → 39, read off the IDL AND off the `#[program]` mod's
  source; launchpad errors +6116–6119); new §4e "Fee sharing: one write, then
  locked". It reads all three crates WHOLE, each by a pinned file list (the
  launchpad's eleven files, `marketing/` included), cuts only the
  `#[cfg(test)] mod` blocks, and fails if anything but a test module follows
  the first one. What it holds: the fee program's three instructions and no
  door by name; its twelve error codes in order; the eight enumerated
  assignments to `shareholders` / `admin` / `admin_revoked` / `owed` (any
  operator, any receiver), their mention counts per place, and no `&mut`
  borrow of them; the lock guard and its order; no realloc / close, and the
  config's rent floor in `update` and `distribute` (no self-closing payout);
  the sentinel's and the record's single writers, by assignment and by
  mention count per file across the launchpad crate; the `configure_big_red`
  refusal first; `init_quote_config` UNTOUCHED (its nine accounts in source
  and in the built IDL, no read of the flag) and the handover unable to write
  the record before `ensure_quote_lock` has put a `NativeQuoteLock` at
  `["quote_vault", mint]`; the handed-over arm ahead of the split and legacy arms
  as EXACTLY one call (whole slice and the Gold route's hour in, the waiver
  out); the Golden Hour rule of §6.9.1a decision 2 by exact body — the
  launchpad's `handed_over_leg_waived` and both pay helpers (record and vault
  resolved before the hour is consulted; `creator_slice` the only figure
  waived; mention counts of `creator_leg_waived` and of the helper), the
  DEX's `waived_in_hour` and both swap legs (the waiver out of `fees.creator`
  alone, the vault still required, `gold_waived` / `dev_waived` /
  `holders_waived` by mention count, no new write to `fees.house` or
  `fees.lp`) — so it fails if the waiver is removed and if it is widened to
  Sigma's or the LP's leg; `LaunchSplit` still without a setter (five typed
  sites, one `&mut` borrow); the DEX roster and every assignment to a
  `.creator` field listed with the fn it sits in (never by binding name); the
  three id copies; the ledger arithmetic by source. It is a source lint, not
  a Rust write analysis: it pins shapes and counts, and a change that moves
  one must move the pin deliberately.
- `verify-launchpad-id-parity` §K; `verify-client-ordinals` §2i (the three
  builders' slot content, the handed-over trade tails, the layouts);
  `verify:rust-units` and CI run `-p sigma-fee-sharing`.
- `verify-caller-accounts` judges every `tests/fee-sharing.ts` call site
  against the fee IDL. It is part of `verify:all` and is NOT a CI step. It
  could not signal anything while it sat red on 24 unrelated sites in
  `tests/sigma-nft-auction.test.ts`; `sigma_nft_auction` was missing from its
  IDL list and was added on 2026-11-15, after which all 295 sites pass and a
  fee-sharing omission flips the exit status.
- `verify-localnet-freshness` now also requires every name in
  `scripts/test-localnet.sh`'s `PROGRAM_NAMES` to be in the stamp (it used to
  compare only the names already stamped, so a program that joined the suite
  later was never missed). It certifies program IDS only — the fee program's
  real coverage is `tests/fee-sharing.ts` on localnet and the crate's host
  tests.
- **Commit step — two files a plain `git add -A` leaves behind.** `target/`
  is git-ignored; every program's IDL and `.so` are in the repo because they
  were force-added, and CI restores committed files (`git checkout --
  target/idl target/deploy`) rather than building them. The gates above read
  the fee program's IDL and the localnet suite loads its `.so`, so the commit
  that lands this must run:

  ```
  git add -f target/idl/sigma_fee_sharing.json target/deploy/sigma_fee_sharing.so
  ```

  Never `target/deploy/sigma_fee_sharing-keypair.json`. CI now has a step
  that fails by name when a program the localnet suite loads has either file
  uncommitted, and each gate's missing-file message says the same.
- Client: `src/lib/feeSharing/` (ids and PDAs, the three builders, the
  config decoder, the list validator, reads); `programs.ts` gains
  `deriveCreatorHandoff`, `readCreatorLegRoute` and the `handoff` argument of
  the buy / sell builders (the record and the config's vault replace the
  creator's and the team's vaults in the tail; `handoff: null` is byte for
  byte the old trade).

### 6.10 Amendment, 2026-11-15 — the DEX fee tier is DERIVED FROM THE POOL'S OWN RESERVES

Founder, 2026-11-15. Nothing in §6.1–§6.9 moves: the split is a ratio of
whatever gross creator leg the tier carries (50 bps standard, 5 bps large,
§6.4), a handed-over pool pays that leg whole, the Golden Hour waives what
it waived. What changes is **who decides which tier a swap is in** — and
one rounding rule. No rate constant changed.

#### 6.10.1 The rule

On every swap of a token **launched on Sigma**, on the Solana DEX, the tier
is computed from the pool's own **PRE-TRADE** reserves:

```
market cap in lamports = mint supply × sol_reserves ÷ token_reserves
```

- at or above the threshold → the existing **LARGE** split, 0.30% (creator
  0.05, LP 0.20, Sigma 0.05);
- below → the existing **STANDARD** split, 1.30% (creator 0.50, LP 0.20,
  Sigma 0.60).

No oracle, no keeper, no authority signature. The stored `Pool.large_cap`
flag no longer decides anything. Nothing is stored and there is no
hysteresis: a swap is charged the tier it **starts** in, for its whole
size, and the tier snaps back the moment the cap is below the line — so the
buy that carries a pool over the line pays 1.30%, the next swap pays 0.30%,
the sell that drops it back pays 0.30%, and the one after pays 1.30%.

`supply` is the mint's **live** supply (the mint is already on `swap`'s
wire), so a burn lowers the cap — toward the higher fee, never the lower.
The comparison is a u128 cross-multiplication,
`supply × sol_reserves >= threshold × token_reserves`: no division, no
rounding to choose, and no overflow (u64 × u64 < 2^128; the threshold is
under 2^48). Exactly at the threshold is LARGE. An empty side is never
LARGE.

#### 6.10.2 The constant

`sigma_dex::constants::LARGE_TIER_MARKET_CAP_LAMPORTS = 170_455_000_000_000`
— **170,455 SOL**, a named, compiled constant in lamports. There is no
dollar figure on chain. It corresponds to roughly **$15M at about $88/SOL**
at the time of writing (November 2026 — the rate the Zero Capital unlock was
tuned at, 340.909 SOL ≈ $30K) and drifts from that dollar figure as SOL
moves. **Revisit it when the Pyth integration lands.** Until then it moves
only by redeploying the DEX **and** the launchpad together (the launchpad
links the DEX crate and computes the same tier for Big Red).
`DEX_LARGE_TIER_MARKET_CAP_USD` stays in the crate as the documented intent;
nothing on chain reads it.

For scale: a pool seeded at graduation holds ≈85 SOL against 206.9M tokens,
a cap of ≈411 SOL — about 415 times under the line. With locked-only
liquidity the line is reached at ≈1,731 SOL of reserves (≈10.16M tokens
left in the pool).

#### 6.10.3 Scope — three pools that never tier

- **Only pools the launchpad seeded.** `Pool.graduated == true` is the one
  unforgeable "launched on Sigma" fact (`seed_pool`, under the launchpad's
  `migrate` CPI, is its only writer). For any other pool
  `swap_tier_is_large` returns false before it looks at a reserve, and
  `fee_split(_, false)` is the fixed Tier 2 schedule exactly as before —
  0.70%: referral 0.20, Sigma 0.50, no creator leg, no LP leg — **rates and
  rounding untouched** (its total is still floored). The EVM equivalent,
  0.50% (referral 0.10, Sigma 0.40) on Robinhood / Ethereum / Base / BNB /
  HyperEVM, exists only in `src/lib/launchpad/fees.ts`
  (`nonplatform_evm`); no contract charges it. Neither was changed.
  *(As before, a Tier 2 pool cannot hold reserves on this DEX at all —
  `add_liquidity` requires `graduated` — so that arm is unreachable on
  chain; it is kept byte for byte.)*
- **Quote (pair) pools are pinned to STANDARD.** Their `sol_reserves` count
  the pair asset's base units, there is no pair→SOL price on chain, and a
  lamport threshold means nothing there. This is D10 of
  `docs/custom-pairs.md`, now a rule of the program rather than a
  consequence of a keeper that could not be built.
- **The bonding curve is untouched.** A curve market sells out at
  virtual reserves of 115.005 SOL against 279.9M tokens — a cap of ≈411 SOL
  on a 1e9 supply, ≈415× under the line (a fixed-raise presale opens its
  pool at ≈4,833 SOL of cap, ≈35× under). It cannot approach the threshold
  before graduating, so the curve keeps its flat 1.30% and no curve code
  changed.

#### 6.10.4 Rounding — the total is rounded UP

The **total** trade fee on a Sigma-launched pool is
`ceil(amount × total_bps / 10_000)` (`constants::trade_fee_total`), the
direction the launchpad's curve and the EVM pool already round. The
recipient legs did not move — creator, referral and Sigma floored, split
cuts floored with the dust to the dev — and **LP = total − the other
legs**, so the at-most-one extra lamport lands in the pool and every
conservation identity holds as written. This is the deliberate reading of
"round fees up like pump.fun"; pump.fun's own source is not in this repo
and no line-for-line match is claimed.

Consequences, each pinned by a test:

- no trade is fee-free any more: a dust trade pays exactly one lamport, to
  the pool, and no recipient is paid a rounded-up cut;
- the fee can never exceed the amount (`total_bps ≤ 10_000`);
- a 1-lamport buy is all fee, buys nothing, and is refused `ZeroOutput` as
  every zero-output buy is;
- a sale whose gross output is one base unit is all fee; `swap` refuses it
  (`ZeroOutput`) instead of taking the tokens for nothing. Any larger gross
  nets at least one.

#### 6.10.5 `set_pool_tier`, `Pool.large_cap`, `Pool.fee_bps`

The account layout did not change (126 bytes; `large_cap` is still byte 131
of the account). `set_pool_tier` keeps its name, its accounts and its
argument — the deployed IDL's roster is append-only — and **refuses every
call** with `TierIsReserveDerived` (6034, appended last to the DEX's error
roster). It writes nothing and emits nothing; `PoolTierChanged` stays
defined and is never emitted. Refusal was chosen over a "display" setter
because a call that succeeded while changing nothing a trader pays is a
no-op that looks like it worked.

`Pool.large_cap` and `Pool.fee_bps` are inert leftovers: written once by
`init_pool` (`false`, and the config's default) and read by nothing on
chain. They do not say what a swap is charged.

#### 6.10.6 Big Red

`execute_big_red` read `pool.large_cap` in two places. Both now call the
DEX's own helper (`big_red::pool_is_large` → `swap_tier_is_large`) on the
reserves it reads plus the mint's supply:

- **The permissionless AUTO gate** keys on the tier computed at the fire
  (`!large_cap`). A LARGE pool still needs the creator's or the keeper's
  MANUAL fire. The gate keeps its meaning under a tier a trade can move: a
  sandwich's front buy must leave the pool below the line (or the fire is
  refused as LARGE), so it pays STANDARD on its whole size, and its back
  leg pays at least LARGE — 130 + 30 = 160 bps round trip against the ≈100
  bps a 0.5%-of-depth fire moves the price. Pushing a pool above the line
  only blocks AUTO (the latch stays armed); selling it below to make AUTO
  eligible leaves the seller on the wrong side of the buyback.
- **The minimum-out quotes** use that tier and the DEX's rounded-up total,
  so the quote equals what the swap delivers at the same reserves — never
  above it. LEG B recomputes the tier from the pool re-read (and the mint
  reloaded) after LEG A moved the reserves.

#### 6.10.7 Deploy

Both programs change and must be redeployed **together, DEX first** (§6.9.8
order): the DEX is 605,600 B against 759,344 B of programdata (fits); the
launchpad is 1,872,408 B against 1,814,368 B — 58,040 B over, so `solana
program extend` first. `sigma_fee_sharing.so` is byte-identical (278,720
B). A launchpad upgraded alone would gate and quote on a tier the old DEX
does not charge (it would be within the 3% band, but the AUTO gate would
be keyed on a tier nothing enforces); a DEX upgraded alone leaves the old
launchpad reading a flag that is always false — AUTO permanently open on
pools charged 30 bps. Nothing here was deployed.

The client must fetch the mint's supply with the pool and reproduce the
comparison bit for bit (`src/lib/solana/dexPoolDecode.ts`), or a quote is
1% off at the boundary. A tier change between quote and landing moves the
fee by 1%. An app-built trade is NOT stopped by that: its floor is on the
1.30% quote (D3, below), so a flip from the large tier to the base tier
lands and pays 1.30%. Only a tighter `min_out` supplied by the caller would
refuse it.

**DECIDED 2026-11-16 (founder decision D3) — the slippage floor stays on
the 1.30% quote.** The swap `min_out` a client sends is built on the
STANDARD (1.30%) fee whichever tier the pool is in. On a LARGE-tier pool the
fill pays 0.30%, so that floor sits about 1% below the real quote: the
trader's stated tolerance is, in effect, about one point wider there. That
extra tolerance on large pools is accepted. No code changed; a client must
not "tighten" the floor to the 0.30% quote, because a tier flip between
quote and landing (§6.10.10) would then fail an honest trade.

#### 6.10.8 DECIDED 2026-11-16 — the 404 stays at 1.30% at every market cap (D24 stands)

*(Was "OPEN — the conflict with the 404 spec (D24)", 2026-11-15.)*

`SELL_RATE_LIMITER_SPEC.md` D24 (closed 2026-10-10) says **"the 404 is
cap-invariant: 130 bps at every market cap"**. The reserve-derived tier of
this section has no branch for a 404 pool, so the two were recorded as in
conflict.

**Founder decision D2, 2026-11-16: D24 stands.** In the founder's words:
*"The sell-rate-limiter spec says 404 stays at one point three zero at every
market cap. Keep that. No exemption, and when 404 code gets built later it
inherits this rule."* Confirmed by the founder the same day: **a 404 pool
stays at 1.30% at every market cap, with no tier exemption** — it
never takes the 0.30% tier, however large it grows — and the 404 build,
when it happens, inherits that as a requirement rather than reopening it.

- **Nothing was built and nothing changed.** No 404 code exists under
  `programs/`, so no pool on chain is affected today and
  `swap_tier_is_large` is untouched. `SELL_RATE_LIMITER_SPEC.md` was not
  edited; it already says this.
- **What the 404 build inherits.** A 404 pool must be marked as such by a
  per-pool, creation-time fact that `swap_tier_is_large` (and the
  launchpad's mirror, and the client's) reads FIRST and answers STANDARD
  for — the same shape as the existing "not `graduated`" and "quote pool"
  guards of §6.10.3. It must be set where the pool is seeded, have no
  setter, and be pinned by `verify-fee-invariants` §4f. Until that exists a
  404 pool must not be seeded through the launchpad, because it would tier
  like any other.
- **The one code path that would contradict this rule, stated plainly.**
  `swap_tier_is_large` today answers from `graduated`, `is_quote` and the
  reserves alone. It has no notion of a 404, so a 404 pool seeded through
  the launchpad BEFORE that guard exists would charge 0.30% above the line.
  No such pool can exist today (there is no 404 program, no 404 seed path
  and no 404 tier in `src/lib/launchpad/fees.ts`); the guard is a hard
  precondition of the 404 build, not an optional follow-up.

#### 6.10.9 Gates and tests

- `verify-fee-invariants` §4f (new) pins the constant, the comparison, the
  scope guard, the pre-trade ordering in `swap`, that nothing reads the
  stored flag, `set_pool_tier`'s refusal, the rounding rule, Big Red's two
  call sites, the mirrors and this section. The DEX's error roster moved
  deliberately (+6034), there and in `verify-gold`.
- `verify-badges` §4 no longer forbids a market cap in the fee-tier hook;
  it requires the reserve-derived rule and the mirrored constant.
- Rust units in both crates (boundary to the lamport, zero reserves,
  overflow, snap-back, quote pool, un-graduated pool, the ceil rule,
  conservation on both tiers, Big Red's quote against the DEX's fill).
- Localnet: every fixture that reached the LARGE tier through
  `set_pool_tier` now buys the pool across the line (≈1,650 SOL of buys on
  a fresh pool; the local faucet is unlimited) — `tests/big-red.ts` "the
  fee tier is DERIVED FROM THE RESERVES", `tests/fee-sharing.ts` (a
  handed-over pool), `tests/fee-split.ts` (a split pool).

#### 6.10.10 DECIDED 2026-11-16 — ONE RATE PER SWAP, FROM THE PRE-TRADE RESERVES (the explicit rule)

*(Was "OPEN — the tier can be chosen by the trade before it", review of
2026-11-15.)*

**Founder decision D1, 2026-11-16. This is the rule, not an oversight:**

> The rate is determined **once per swap, when the swap is priced, from the
> PRE-trade reserves.** If the pool is under the line at that moment, the
> **whole swap pays 1.30%**, wherever it lands. If it is at or above the
> line, the **whole swap pays 0.30%**, wherever it lands. **No per-side
> splitting, no band, no stored state.**

This is exactly what §6.10.1 already builds — `swap` calls
`swap_tier_is_large` on the stored reserves before it moves them, and
nothing reads a flag — so **no code changed**. The decision is that the
behaviour below is the intended one.

**Known consequences, ACCEPTED.** None of them breaks an invariant; they
are what "one rate, pre-trade, no state" costs, and they were weighed.

- **Push, then sell.** With a pool a little under the line, a seller buys
  ΔS at 1.30% to lift it over, then sells the whole position in one swap
  at 0.30%. The saving is about 1.0% × V − 1.6% × ΔS. At 95% of the line
  ΔS is about 2.6% of the SOL reserves, so any sale above roughly 4.2% of
  the reserves comes out ahead.
- **One swap pays one tier; splitting an order moves the fee.** A sell that
  starts at or above the line pays 0.30% on its whole size however far it
  carries the pool below; a buy that starts below pays 1.30% on its whole
  size. An order split into several swaps is re-priced at each one, so it
  can pay a different total than the same order in one swap.
- **Who pays.** The creator and Sigma legs lose about 95 of the 100 bps
  between the tiers. The LP leg is 20 bps on both and is untouched.
- **The creator-side mirror.** A creator earns ten times more below the
  line (50 bps against 5), so a small sell that dips the pool under it
  ahead of flow costs 0.30% and raises the creator's take on what follows.
  The traders behind it are not stopped: an app-built trade carries a floor
  on the 1.30% quote (§6.10.7, D3), so it lands and pays 1.30% where it was
  quoted 0.30%. That is the tolerance D3 accepts; only a tighter
  caller-supplied `min_out` refuses such a trade.
- **Not reachable.** Adding and removing liquidity is proportional and
  leaves the cap unmoved; a lamport donation after seeding never reaches
  the stored reserves; the mint authority is none at seeding, so supply
  only falls, and a burn moves the pool toward the higher fee.

**Considered and rejected** (both by the decision above): charging each
side of the line its own rate inside one swap (per-side splitting), and a
band the pool must clear before the tier changes (stored state — no longer
"no keeper, no flag").

**The 404 is outside this rule entirely:** it never tiers (§6.10.8, D2).
