# The fee-split pivot — Cashback scrapped, the creator leg divided at creation (2026-10-11)

> **2026-10-17 — RETITLED.** The mechanic is **pre-launch marketing** and the
> pot is the **pre-launch marketing allocation** (founder directive;
> `docs/pre-launch-marketing-2026-10-17.md`). Code identifiers, DB names,
> routes and error codes keep `marketing`; the founder's P2–P7 sentences stand
> verbatim. Headings below are historical.
>
> Here that is the marketing bolt-on of §6.2 (and O11, P-numbers, `marketing`
> everywhere below); the locked §6 contract is not edited by the retitle.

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
change to it is a change to this section first. File ownership is noted so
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
denominator everywhere on Solana.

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
`SplitConfigMismatch` on a posing account). `None` → the LEGACY path exactly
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
exactly as today.

**`init_quote_config`**: with a split present, refuse `holders_bps > 0`
(`SplitHoldersOnQuoteMarket`); the Gold-hooked-mint refusal
(`GoldQuoteMarketUnsupported`) applies only to legacy Gold mints (no split).
`buy_v2`/`sell_v2`'s `GoldQuoteMarketUnsupported` likewise fires only when a
Gold-hooked mint has NO split.

**`configure_big_red`**: with a split present, enabling requires `dev_bps > 0`
(`BigRedNothingToRedirect`); the Gold refusal (`GoldMarket` via
`refuse_gold_mint_if_passed`) applies only when there is NO split (legacy);
the Cashback probe is deleted. The remaining-accounts contract: the mint, plus
the `["split", mint]` PDA when the market has one.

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
dev, the routing-around O2 forbids. The team wallet is required whenever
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
`TokenContractBadge = "split" | "bigRed"` ("split" renders the glyph whose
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
