# Market-readiness audit — 2026-11-15

Read-only audit of `main` at `e3ca5d06` (what sigma-beta builds from), plus the three open PRs the launch depends on: #60 (EVM NFT mint), #71 (EVM permissionless migrate), #81 (auction PR A). Nothing was edited, deployed or sent; devnet and Robinhood testnet were read over RPC only.

**Method.** Five slice audits (DEX paths, EVM launchpad, Solana launchpad, NFTs/auctions, UI wiring), then an independent verifier per blocker/high that tried to refute it against the code. Severities below are the post-verification ones. "Verified" = a second reader confirmed it in code; "auditor only" = one reader (mostly mediums and lows). Not run: the localnet suite, a browser session, any sponsored send, typecheck in the audit worktree.

## Verdict

**Neither phase can go live from `main` today.** The contract and program code is in good shape — no fund-draining bug was found in the EVM launchpad, the Solana launchpad/DEX, or the auction escrow. What blocks launch is deployment state, three unmerged PRs, missing automation, and UI surfaces that are live but not real.

Five premises in the brief do not match the tree:

| Brief says | What exists |
|---|---|
| Permissionless migrate "shipped in the audit" | Only in open PR #71. `main` is authority-only (`contracts/evm/SigmaBondingCurve.sol:1472`). |
| Memo auction path marked for deletion — confirm gone | Fully live on `main`. Deleted only in open PR #81. |
| Dev-mint 5% with tag-to-launch may be the active path | Does not exist in the tree or in any commit message. The snipe tax + creator exemption is the only model, on both chains. |
| ImmutableMetadata plugin, reveal-hash route with salt, amber transfer-rule warning | None exists in `src/` on any branch. Only DB columns and the auction program's listing gate. |
| 404 NFT contract | Spec only. No contract or program on any branch; the create console refuses hybrids. |

---

## Blocks launch

### Phase 1 — Robinhood launchpad

**R1. Nothing is deployed on Robinhood mainnet, and the shared curve the app uses has never run live from `main`.** BLOCKER, verified.
- No mainnet address is recorded anywhere; chain 4663 has no code at the testnet addresses.
- The testnet 46630 curve the app points at was built from `6b0457ce`, before `e5a3a677` rewrote the curve onto shared libraries. It has never graduated on a live chain.
- Correction from verification: a per-token stack from `main` (LaunchFactory/Market/Pool/BigRed) did run sellout → graduate → migrate → Big Red on testnet on 2026-11-07 (`docs/evm-bigred-keeper.md:99-121`). That lowers risk for pool and Big Red, not for the shared `SigmaBondingCurve`.
- Needed: redeploy the shared stack from the launch commit to testnet, run one full cycle through the app, then mainnet. `NEXT_PUBLIC_PLATFORM_TREASURY_EVM` and the Safe are still open founder inputs.

> **Update, same day:** PR #71 merged to `main` as `5d8a413a`, so `migrate` is permissionless in the source. The in-app callers (the sell-out buy's follow-up and an "open the pool" prompt on the ticket) are built on `claude/market-readiness-audit`, uncommitted; the fork proof passes 97/97. Still open: the testnet curve is the old authority-gated build, so a stranger landing `migrate` is unproven until the redeploy in R1.

**R2. A graduated Robinhood token freezes until an operator migrates it by hand.** BLOCKER for an unattended launch, verified.
- `migrate` is `onlyAuthority` (`SigmaBondingCurve.sol:1472`; `SigmaMarket.sol:530`). `graduate` is permissionless (`:1425`) but nothing calls it: `scripts/graduation-keeper.ts` is Solana-only, the cron route filters `chain: "solana"` and is a stub, and `scripts/evm/deploy-pool.ts` sends only `migrate`.
- The only permissionless fallback is `migrateStalled` after `STALL_PERIOD = 90 days` (`:323`).
- The contracts are not upgradeable, so whatever is deployed first is permanent. PR #71 must be merged **before** the mainnet deploy, and it still adds no caller — a keeper or an in-app "migrate" action is needed as well.
- PR #71 itself reviewed clean (caller chooses nothing; one-shot guards intact). Gaps: no Foundry test of a stranger migrating on the shared curve; stale "authority-only" comments.

**R3. Robinhood has no deposit or withdraw door for ETH.** BLOCKER, verified.
- Robinhood trades spend native ETH from the embedded EVM wallet (`src/lib/evm/useEvmTrade.ts:127, 192`). The 0x address is rendered nowhere outside the dev-only `/xchain-test` page; `FundWalletModal.tsx:147-176` is Solana-only; `PortfolioPanel.tsx:73, 190-191` filters 0x addresses out on purpose; there is no wallet export.
- `WithdrawModal.tsx:86` is `"SOL" | "USDC"`. Its per-chain picker can send Robinhood USDG, but sell proceeds are native ETH and no ETH withdrawal exists.
- Portfolio is blind to Robinhood buys (`src/lib/portfolio/owners.ts:48-49`; no route reads an EVM trade table).
- Correction: the ticket itself does show the ETH balance in dollars and the token balance for % sells (`TradeViewV2.tsx:3256-3265, 3115-3124`). So "invisible" applies to the wallet panel, top bar and portfolio, not the ticket.
- Fix: an "Add ETH" receive sheet with the embedded 0x address on the ticket; an "ETH (Robinhood)" native withdrawal; portfolio visibility can follow.

**R4. A buy in the first three seconds is taxed up to 99% and succeeds silently.** HIGH, verified. Fix before launch (client-only).
- Tiers 99% / 49.5% / 24.75%, zero at 3 s (`contracts/evm/SigmaCurveMath.sol`); creator exempt on every buy.
- `minOut` is derived from the already-taxed on-chain quote, and the ticket (`TradeViewV2.tsx:3072-3251`, also mounted in the dock at `DockSemiExpanded.tsx:7423`) shows no estimated out, minimum received, fee or tax.
- Exposure is narrower than "every launch": the ticket is disabled before open and polls every 15 s, so it needs a page load or fast send inside the window.
- Fix: refuse in `executeBuy` when `quote.snipeTax > 0`, and add a quote preview to the ticket (see U3).

**R5. `/create` Robinhood coin is a dead form.** HIGH, verified. The tab note at `CreateConsole.tsx:201` says "Solana and Robinhood launches are open" above it.
- `CreateConsole.tsx:696-709, 1428-1441`: fillable, never submits, exit link carries no fields, Solana copy on a Robinhood form (`:3015, :3168`).
- The working Robinhood create is the Terminal composer (`LaunchCreateInline.tsx`), which drops marketing (`:2089`) and has no opening buy (`:2395-2445`).

### Phase 1 — Robinhood NFTs

**N1. No merged path; PR #60 conflicts with `main`.** BLOCKER, verified.
- `src/lib/mint/adapter.ts:229-239` returns `CHAIN_NOT_READY`; the Robinhood chip is selectable on the NFT tab but submit is disabled (`CreateConsole.tsx:667-679`).
- PR #60 is `CONFLICTING`, 61 commits behind. Its contracts are identical to `main`'s; the conflict is app code.

**N2. PR #60 serves traits and rarity for unminted tokens.** HIGH (blocks merging #60), verified.
- `src/lib/collections/itemMetadata.ts:19-45` on the branch has no reveal gate; `/api/collections/[id]/token/[tokenId]` is public; `tokenId = ++totalMinted` (`SigmaBasicNFT.sol:211`).
- A wrapper contract can check `totalMinted()` and mint atomically, so the snipe is guaranteed, not a race.
- A plain rebase does not fix it: the gate has to be ported into the shared builder by hand. DB lag fails closed (hides minted tokens, a liveness issue, not a leak).

**N3. EVM art is creator-mutable indefinitely.** HIGH, auditor only. Ship only with a fix or disclosure.
- No app code calls `freezeMetadata` (`SigmaBasicNFT.sol:276-286`); `/evm/confirm` accepts a baseURI on any origin.

### Any phase that exposes the auctions or marketplace surface

> **Update, same day:** PR #81 merged to `main` as `ac33ba13` after this audit read `e3ca5d06`. A1 below is **closed on `main`**, re-checked at `ac33ba13`: `bidTx.ts` and `listTx.ts` are deleted, and create, list and bid refuse SOL with `ESCROW_PENDING` (`src/app/api/auctions/route.ts:113`, `[id]/list/route.ts:37`, `[id]/bid/route.ts:97`); only comments still mention memos. Not checked: whether any SOL auction row is still LIVE or DRAFT in the database, and whether beta has deployed this build.

**A1. Memo SOL auctions are live.** HIGH, verified (lowered from blocker).
- Bids are wallet-signed memos with no transfer (`src/lib/auctions/bidTx.ts`); `settle.ts:13-14` moves nothing for SOL; claim only stamps `claimedAt`; a listing is bound to no asset (`getAuctions.ts:84`; `CreateSchema` drops `assetId`, `src/app/api/auctions/route.ts:42-61`).
- Correction: listing needs `canPostBounty` (subscriber, org member, whitelist, admin; `route.ts:76-82`); bidding is open to any signed-in user. Nothing can be stolen through Sigma. It still declares a winner for an unverified item with fund-less bids.
- Fix: merge PR #81 (mergeable; all gates green, Vercel check pending when read). First confirm with a read-only count that no SOL auction row is LIVE or DRAFT.

**A2. Buyers cannot reach the one working NFT mint button.** HIGH, verified; effectively a blocker for the NFT leg.
- Real collection cards link to `/diamonds/collection/[slug]` (`src/lib/collections/href.ts:22-25`), which has no Mint control. `PublicMintButton` lives on `/collections/[slug]` and `/collections/[slug]/mint`; nothing in `src/` links to the mint page, and the brand page is reached only from the creator's post-create redirect.
- Fix: a "Mint" call to action on the market page while `minted < supply`.

**A3. Collection offers: contradictory copy on an unfunded, non-durable book.** MEDIUM, verified (lowered).
- The book is a process-memory `Map` (`src/lib/marketplace/offers.ts:132`); `fill()` returns `NO_ESCROW`; the POST has no demo gate. Offers vanish on deploy and differ per instance.
- Correction: an amber "Offers aren't live yet" notice is shown before and after placing (`CollectionPreviewClient.tsx:6160-6168, 6025-6033`), alongside the green "Offer placed" copy. Nothing is debited.
- The secondary Buy and Sweep controls are honestly disabled (no Listing model, `src/lib/marketplace/listings.ts:6-10`). LOW.

### Phase 2 — Solana NFTs

**S1. The paid public mint is a free rarity oracle and a free denial of service.** BLOCKER for paid public mint, verified (raised).
- The reservation increments `minted` before the send (`src/app/api/collections/[id]/mint/submit/route.ts:281-298`, send at `:321`), and `reveal.ts:81` reveals any index below `minted`.
- An unfunded wallet or a fabricated blockhash is enough — cost zero. Failed reservations that are not the tail are burned, so anyone can force a drop to SOLD_OUT and fully revealed.
- Fix: reveal only on a CONFIRMED mint row; require a valid blockhash and sufficient balance before reserving.

**S2. The server co-signs a buyer-built `createV1` without checking plugins, name or URI origin.** HIGH, verified.
- `decodePaidMintTx` (`src/lib/solana/nftCore.ts:526-565`) parses `plugins` and drops them; the route checks only the URI pathname (`route.ts:218-225`). Extra instructions are rejected (`:115`).
- A buyer can mint with a Permanent transfer/freeze/burn delegate naming themselves, an asset-level Royalties override, or a URI on their own host. Sigma's own auction program refuses such assets; outside marketplaces and peer-to-peer sales do not.
- Not confirmed against the mpl-core program itself; a sig-verify-off devnet simulation would settle it.

**S3. Sigma's hot mint key is a permanent UpdateDelegate on every public-mint collection.** HIGH, verified.
- `nftCore.ts:352-358, 425-447`. If the Vercel-held key leaks it can rewrite names and URIs, remove or repoint royalties, and mint past the DB supply cap, across all such collections. It is never revoked.
- Smallest fix: the delegate removes itself at mint-out or window close.

**S4. `/confirm` has no plugin allowlist.** HIGH, verified.
- `verifyCollectionRoyaltyWiring` (`nftCore.ts:646-676`) accepts a hand-built collection carrying permanent delegates; the server then co-signs paid mints into it. Mirror the auction program's allowlist (`programs/sigma-nft-auction/src/lib.rs:766-775`) and re-check at `mint/submit`.

**S5. Escrowed SOL auctions cannot launch.** BLOCKER for Solana auctions, verified by absence.
- No file in `src/` on any branch references `sigma_nft_auction`: no client, crank, retry or alert. ImmutableMetadata is not in the mint path, so existing collections cannot list. Neither NFT program is on mainnet; without the royalty program, Solana mint answers `ROYALTY_NOT_CONFIGURED`.

### Phase 2 — Solana launchpad

**L1. Graduation depends on one opt-in keeper process.** HIGH, verified. Must fix before Solana mainnet.
- At sellout the market is finalized and buy/sell refuse (`programs/sigma-launchpad/src/lib.rs:2905-2906, 2447, 2974`; v2 twins `4610, 4907`). `graduate`, DEX `init_pool` and `migrate` are permissionless, but the only sender is `scripts/graduation-keeper.ts` under a foreground supervisor on one machine. `scripts/ops/run-sidecars.sh:50-56` says so itself.
- Liveness, not loss: nothing can redirect the raise. Also: the keeper pre-filters on an 85 SOL threshold (`graduation-keeper.ts:425-432`), which could skip a sold-out quote market.

**L2. Mainnet scripts put config authority on the deploy hot key, permanently.** HIGH, verified.
- `scripts/mainnet-init-configs.mjs:67-86` passes the payer as `Config.authority`; launchpad and DEX `update_config` never write `authority` (`lib.rs:1369-1403`; `programs/sigma-dex/src/lib.rs:1019-1038`), so it cannot be rotated without a program upgrade.
- `scripts/mainnet-deploy.sh:92-99` omits zerocap (the Zero Capital door would revert, fail-closed), bagwork, and both NFT programs. Correction: plain, Gold and Big Red launches would work.

**L3. Config-authority powers over existing markets.** HIGH, verified.
- Graduation fee can go 0 → 5% on markets already trading (`lib.rs:3329, 3368`), about 4.25 SOL per graduation.
- Pause blocks curve sells (`lib.rs:2942`) and DEX swaps (`dex lib.rs:1390`). The EVM curve exempts sells from pause; Solana does not.
- Treasury can be repointed and capture Sigma's accrued (unpaid) fee leg — Sigma's revenue, not user funds.

**L4. Custom quote pairs cannot exist on Solana.** HIGH for the flagship mechanic, auditor only.
- The program admits only 9-decimal quote mints with no authorities and an empty trusted-issuer list (`constants.rs:50, 592-599`), which refuses USDC and every stock token; the client builds no `buy_v2`/`sell_v2`. SOL-only can ship.

---

## Can ship with a follow-up

**DEX**
- **Slippage is three stores, and the 50% ceiling is on no live path.** MEDIUM, verified. Presets 20/15/10 with no ceiling or validation (`src/lib/launchpad/tradePresets.ts:50-52`; `TokenTradingView.tsx:2217-2222`); QuickBuy clamps at 100 (`src/lib/quickbuy.ts:103`); `/dex` rail has local state with chips 0.5/1/2 (`DexPageRightRail.tsx:399-400, 551`); `MAX_SLIPPAGE_BPS` is used only by two routes the UI never calls. A typed preset ≥100% sends a Solana curve sell with `min_sol_out = 0` and floors Robinhood to 1 wei. QuickBuy and AMM swaps fail closed on zero. The top-bar settings panel writes the QuickBuy store while every ticket reads the preset store. Small fix: one `clampSlippagePct` at both stores and both execution chokepoints.
- **Only Solana and Robinhood are tradable.** Base, BNB, Ethereum and HyperEVM have backend routes with no mounted UI; there is no HyperCore code. `/api/intents/quote`, `/api/intents/[id]/submit` and `/api/positions/sell` are live, non-custodial, unrate-limited, with no off switch. MEDIUM, verified — add a default-off server flag.
- **External screener rows open a ticket that cannot trade** (`TradeViewV2.tsx:4551`). Verified, narrower: the screener tab mounts only with `NEXT_PUBLIC_DEMO_MODE=1` (which beta has on); with it off the doors are the For You Tokens panel and cold `?v2=` links. No transaction is built. Fix: render the ticket only when `TOKEN.isSigma`.
- **Sponsored sends drop the gas limit.** Verified in Privy SDK 3.25.0: `gas_limit` is omitted client-side. Not a gate while `NEXT_PUBLIC_EVM_SPONSOR` is unset (Vercel value not checked). Before enabling: prove sponsored trades on testnet; non-TEE wallets hard-throw on every EVM send.
- **USD sizing has no max age** (`src/lib/launchpad/useSolUsd.ts:68-76`); **EVM deadline is stamped before the wallet prompt** (`evmTradeCore.ts:970-973`). LOW, verified.
- **Priority fee ignored on graduated Solana swaps** (`useSigmaDex.ts:84, 145-149`). Auditor only.

**EVM launchpad**
- Authority is the deployer hot key for at least 48 h after deploy (`scripts/evm/deploy-launchpad.ts:412`); deploy 48 h early or bind Bagwork at deploy.
- No atomic creator buy in the client (`useEvmLaunch.ts:54-72`); the contract has `launchAndBuySplit`.
- Custom pairs / stock-paired Big Red: built and tested, no deploy script, no client wiring.
- The Foundry suite mostly tests the per-token venue, not the shared curve that ships (`test/evm/MarketTestBase.sol:42`).
- Big Red is not binding on the creator (`SigmaBigRed.sol:650-696`) — disclose. Pool swaps accept `minTokensOut = 0` (`SigmaPool.sol:561-616`).
- Sigma's curve fee leg is only paid at graduation or a 90-day stall, on both chains (revenue timing).

**Solana launchpad**
- Curated marketing lets a creator direct up to 20% via a self-published root (`marketing/mod.rs:147-148`); creator bundled buy is uncapped and tax-exempt. Disclosure decision.
- `set_gold_hour` is callable after launch although copy says the split is locked.
- `verify-caller-accounts.ts` is red on `main` (24 problems, auction tests) and not in CI; `scripts/localnet-validated.json` is the 2026-10-18 stamp.
- Fee vaults need the recipient to sign, so a PDA/multisig team wallet can never claim (`lib.rs:6846`).

**NFTs / auctions**
- Devnet auction config has a 2-second minimum duration; one key is upgrade authority for both NFT programs. Mainnet needs a real floor and a multisig.
- `metadata_hash` is stored on chain and checked only for non-zero (`lib.rs:240`).
- Collection URIs bake in the request origin while beta's `NEXT_PUBLIC_APP_URL` is a dev value.
- Solana royalty cap binds only Sigma's RoyaltyConfig; the mpl-core plugin stays creator-editable.

**UI (auditor only unless marked)**
- **Fix before launch (cheap), verified HIGH:** the Trending board renders hardcoded zero risk metrics as measurements — a green "0%" top-10 pill, 0 snipers/insiders/bundle, and "Dev: Holding" — on every real row (`src/app/api/terminal/board/route.ts:172-180`; `TerminalTokenRow.tsx:1446-1485`). A "—" guard exists (`:446`) but the mapper never sets it. The token page shows a real top-10 figure. Add a `riskUnmeasured` flag in `src/lib/terminal/source.ts`.
- **Deposit button passes the wrong arguments to Privy**, verified HIGH for any surface advertising Deposit: `PrivySdkHost.tsx:98, 115` passes a string where SDK 3.25.0 wants `{ address, options }` and uses the EVM hook for a Solana address. Result is a swallowed rejection or an Ethereum funding modal, depending on dashboard config. Deposit by address copy still works.
- Robinhood token page has no chart, holders or stats (honest "unsupported" states).
- NFT create writes a LIVE row before the signature (`CreateConsole.tsx:757-830`); mint window hard-coded to 7 days (`:790-791`).
- `CreateCollectionModal.tsx:718-722` says "no transaction is signed", then prompts the wallet; done pane always says "live".
- Withdraw review omits chain, asset amount and fee; EVM success link goes to the Solana explorer.
- Default "+ min" bid can be rejected after the bidder signs (4 dp rounding vs exact lamports).
- Bottom-bar PnL reads only the demo fixture; "Graduates at ~$69K MC" is hard-coded.
- Create fields collected and dropped: NFT grind hashtag, whitelist spots, curated handles, socials.
- One balance mixes clusters by design of `.env.example` (devnet app, mainnet ledger): the SOL leg, holdings and LP are devnet, the ledger mainnet. Display-only; verified.
- `NEXT_PUBLIC_ROBINHOOD_NETWORK` defaults to mainnet unless exactly "testnet", and the launchpad address is not keyed by network. Verified fail-closed (every value path reads the contract first; no ETH goes to an empty address), but the error is misleading.

---

## What is clean

- **EVM contracts:** fee model exactly 70/20/40 = 130 bps on curve, market and pool; split immutable; rounding favours the pool; overshoot clamped and refunded; reentrancy guards and pull payments throughout; no proxies, no drain function; sells can never be paused; pool destination cannot be chosen; LP permanently locked; no gas policy in any contract. Foundry: 337 passed, 0 failed.
- **Gas headroom:** ×1.2 + 80,000 holds for user-signed trades. Curve buy: Foundry max 347,943; live testnet estimate ~244,600; limit sent ~373,600. Migration is never inside a user trade. Live fee check: exactly 1.30%. Curve sell and pool trades were not estimated live.
- **Robinhood quotes** are the chain's own views, re-read at execute, simulated, and confirmed before success.
- **Solana programs:** checked u128 math; every trade/graduate/migrate account seed- or address-bound; `SplitMissing` covers every split launch; mint authority revoked at create; migration cannot be bricked by a pre-created ATA or donation. Devnet bytes for launchpad, DEX, gold, zerocap, bagwork and both NFT programs match the committed builds and fingerprint record. `verify-fee-invariants.ts` passes. The Big Red client fix is on `main`.
- **Treasury:** launchpad, DEX and auction configs all hold the same treasury on devnet; EVM launchpad and EVM NFT use one env var.
- **Auction escrow program:** settle/unwind windows never overlap, refunds are pull ledgers, config authority is separate from upgrade authority.
- **Demo gate:** `verify:demo-gate` 63/0; no fixture or hardcoded price reaches a demo-off user on the screens read. Every `fetch` in the UI slice resolves to an existing route.
- **Solana coin create, Solana paid mint success path, SOL/USDC withdrawals:** chain-first, confirmed before success.

## Authority summary

| Where | Key | Can do | Verdict |
|---|---|---|---|
| EVM curve / factory | authority (deployer EOA at deploy) | pause creates and buys; timelocked treasury, grad fee ≤1% (new launches), authority transfer | Acceptable once on a Safe |
| EVM curve / market | authority | `migrate` | Remove (PR #71) |
| Solana launchpad + DEX | `Config.authority` | treasury, grad fee ≤5% on live markets, pause incl. sells; no rotation | Needs multisig at init + program changes |
| Solana programs (devnet) | upgrade `2hBKiR6R…` on most; launchpad/DEX differ | upgrade | Multisig before mainnet |
| NFT mint | server hot key | UpdateDelegate on public-mint collections, never revoked | Revoke at mint-out |
| Auction | config `B7uyvAGJ…` | new listings only | OK |

## Suggested order

1. Merge PR #81 (after the SOL-row count) and PR #71.
2. Client-only fixes: snipe-tax refusal + ticket quote preview, slippage clamp, default-off flag on the intent routes.
3. Robinhood funding/portfolio visibility; hide or gate offers, the dead secondary-market controls, and the `/create` Robinhood coin form.
4. Rebase PR #60 with the reveal gate ported into the shared builder.
5. Redeploy the shared EVM stack from the launch commit to testnet, full cycle through the app, add a graduate/migrate caller, then mainnet with the Safe.
6. Phase 2: reveal-on-confirmed + reservation guard, plugin checks at `mint/submit` and `/confirm`, delegate revocation, hosted keeper with alerting, config-authority multisig and the sell-pause exemption, then the auction client.

---

## Founder decisions — 2026-11-15

Recorded as given. Numbers are the blocker numbers from the ranked list. "Reading" is this audit's interpretation where the decision could be built more than one way; "Open" marks what needs a founder answer before it is built.

### Launch blockers

| # | Decision | Reading / open point |
|---|---|---|
| 1 | Robinhood deploy is a step, not code: testnet cycle, then mainnet | Founder step. Must follow PR 71 and any EVM contract change below, since the contracts are not upgradeable. |
| 2 | Permissionless migrate, matching EVM and the pump.fun standard | **Open.** Solana `graduate`/`migrate` are already permissionless on chain; the authority gate is on **EVM** `main` (`SigmaBondingCurve.sol:1472`), removed by PR 71. Reading: merge PR 71, and give both chains a caller (see 14). |
| 3 | USD in, USD out through the swap layer; verify the plumbing; native token shown beside USD | **Open — this is a build, not a verify.** No swap or bridge leg feeds the Robinhood embedded wallet today: trades spend native ETH already in it, the ledger stablecoin on Robinhood is USDG, and no code converts ledger USD to ETH or back. Needs a scope before code. |
| 4 | Robinhood create form submits, routed to the EVM create | Client change. |
| 5+6 | One piece: rebase PR 60 and port `main`'s reveal gate into the shared metadata builder by hand | As audited. |
| 7 | While minting, the collection card is a mint entry point; at sold-out it becomes the trade card | Client change (`src/lib/collections/href.ts`, card component). |
| 8 | Disclose creator-mutable EVM art in fine print on the mint page | Lands with PR 60 (the EVM mint page is not on `main`). |
| 9 | Unmeasured risk fields show a dash or are hidden, never zero | Client change. |
| 10 | Reveal only on a confirmed mint; full hide until mint-out | Reading: nothing is revealed for any index until the collection is minted out, including already-minted items. **Open:** confirm that minted items stay hidden to their own holder until mint-out. |
| 11 | Sigma-only mint flow; no buyer-built `createV1` | Server builds the mint transaction; the buyer only signs. |
| 12 | Revoke update authority at mint-out | **Open.** Two different things: (a) Sigma's hot key removes itself as UpdateDelegate (the audit finding); (b) the creator's own update authority is burned, making the collection immutable. Reading: (a) certainly; (b) needs a yes. |
| 13 | Platform-controlled creation only; mirror the auction allowlist | `/confirm` and mint refuse any plugin outside the auction program's list. |
| 14 | Permissionless graduation on Solana, no keeper | Already permissionless on chain. Reading: the client that lands the sell-out buy sends graduate → init_pool → migrate itself, and any visitor to a sold-out token page can trigger it. **Open:** who pays the ~0.02 SOL pool rent (today the caller). |
| 15 | Dedicated config key, separate from the deploy payer; rotation later | `mainnet-init-configs.mjs` takes a required authority pubkey and refuses the payer. Rotation needs a program change later. |
| 16 | Match pump.fun: config key may adjust fees, no pause on sells | **Open.** "Adjust fees" conflicts with the locked 1.3% total and the fee-split gate (`verify-fee-invariants.ts` pins `trade_fee_bps` to 130). Reading: only the graduation fee stays adjustable, as today; the trade fee stays pinned; sells are exempt from pause. Program change + redeploy. |

### Follow-ups

- **Deposit button:** make the Privy call work.
- **Sponsored sends:** keep the env unset; revisit later.
- **USD sizing:** slippage is the only backstop; no max age.
- **EVM deadline:** stamp at signing for wallet prompts. Quick buys bake the deadline into the Jito bundle at build time (Jito is Solana-side).
- **Priority fee:** apply to graduated Solana swaps on Sigma's own pools.
- **Solana ticket:** FOMO-style impact guard; refuse when impact exceeds the preset.
- **Slippage:** one shared store for the rail and the settings panel.
- **External screener:** every entry point uses the same trade path.
- **Robinhood token page:** unified across chains — chart, holders, stats.
- **EVM authority:** null at creation, fixed parameters. *Consequence:* no pause, no treasury rotation and no later Gold/Bagwork binding on EVM, so every address must be right at deploy.
- **Atomic creator buy:** one transaction, launch plus buy.
- **Big Red:** an optional pick among the four contracts at creation.
- **Pool swaps:** non-zero min-out enforced (EVM contract change).
- **Curated marketing:** pre-launch only, up to 20%, extra supply minted, burned only if unfilled, on a timer.
- **Gold hour:** locked at creation with the creator rewards (contract change on both chains).
- **Curve fee:** per transaction, instant treasury payout; creator share claimable in the dashboard. *Open:* on EVM a push to the treasury inside every trade adds an external call (gas, and a reverting treasury would block trading). Recommended reading: credit the treasury's claimable balance at trade time, so it is withdrawable instantly, instead of holding it until graduation.
- **Fee vaults:** single-key claim.
- **Mainnet deploy script:** add zerocap and both NFT programs.
- **verify-caller-accounts:** resolved — see below.
- **Collection offers:** persist to the database (needs SQL shown first).
- **NFT create:** write the row only after the signature confirms.
- **Mint window:** creator-set length.
- **Create-collection modal:** a linked wallet prompts; the Privy wallet signs silently.
- **Auction minimum:** thirty-minute production floor.
- **Metadata hash:** wire the check into the serve route.
- **Collection URIs:** path-only, host resolved at request time. *Open:* an on-chain URI must be absolute, so the stored URI needs one canonical host; "resolved at request time" can apply to what the server serves, not to what the chain stores.
- **Solana royalty cap:** accepted as industry standard.
- **Create fields:** keep hashtag and whitelist; the backend persists both; the whitelist is usable for NFTs and marketing (needs SQL shown first).

### verify-caller-accounts

**What it asserts.** For every Anchor call site in `tests/` and `scripts/`, it builds the real instruction against a dead RPC using exactly the account keys the source supplies. A site passes only if Anchor can build it offline; a missing required account, an unparseable accounts argument, an aliased `.methods`, or an instruction no listed IDL defines is a failure. It also requires every launchpad instruction the tests call to have at least one scanned site. It exists because call sites went dead when an instruction grew an account and nobody ran them.

**Why it was red.** Its hard-coded IDL list (`scripts/verify-caller-accounts.ts:86`) did not include `sigma_nft_auction`. The auction tests' `createAuction`, `bid`, `settle` and so on matched no IDL, and `updateConfig` was judged against the launchpad, DEX and prediction-escrow instructions of the same name. All 24 failures were in `tests/sigma-nft-auction.test.ts`.

**Verdict.** A blind spot in the gate, not a gap in the callers. With the auction IDL added to the list the gate passes (33 launchpad instructions covered, exit 0). It is in `verify:all` but in neither CI workflow, which is why it stayed red unnoticed.

### Founder answers to the open points — 2026-11-15 (later)

These settle every "Open" marked above.

- **2 — permissionless migrate:** merge PR 71 and give both chains a caller. Anyone can call graduate + migrate on both chains.
- **3 — USD in, USD out:** scope the minimal version first, then build. Ledger USD converts to the native the trade spends (ETH on Robinhood, SOL on Solana); withdraw converts back to USD. USD is primary with the native amount beside it. No raw native-only flow for the user.
- **12 — update authority:** build the audit finding only: Sigma's hot key removes itself at mint-out or window close. The creator's own authority is not burned in this pass (a later product decision).
- **14 — no keeper:** the client that lands the sell-out buy sends graduate and migrate itself, plus a trigger on any sold-out token page so anyone can call it. The caller pays the ~0.02 SOL pool rent.
- **16 — config key:** graduation fee only. The 1.3% total stays pinned by the fee gate. The config key cannot touch the core fee split or pause sells.
- **Instant treasury payout on EVM:** credit the treasury's claimable balance at trade time, not a push. A reverting treasury must not block trading.
- **Collection URIs:** the on-chain URI stays absolute, on one canonical host (the production domain), resolved at request time for display.
- **EVM authority null at creation:** accepted. Every address must be correct at deploy; no pause, no treasury rotation, no later Gold or Bagwork binding.
- **10 and the remaining readings** stand as written above unless corrected.
