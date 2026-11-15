# Pyth crank — scope, 2026-11-14

## 1 What exists today

- **There is no Pyth crank.** No `@pythnetwork/*` package is installed, nothing posts a `PriceUpdateV2`, and nothing calls EVM `updatePriceFeeds`.
- **The only on-chain reader is `programs/prediction-escrow`.**
  - `src/pyth.rs` hand-decodes `PriceUpdateV2`. It checks the owner (`rec5EKMG…`), the feed id, that publish_time <= now, that |publish_time − resolves_at| <= 90 s (pyth.rs:109-119), that price > 0, and that conf/price <= 50 bps.
  - It decodes `verification_level` and `prev_publish_time` but never checks them (pyth.rs:43,51).
  - It skips the 8-byte discriminator without checking it (pyth.rs:95-98).
  - Constants are at constants.rs:27-34. The doc comment at :27-29 is stale: it says freshness is measured at resolve time, but the code measures it against resolves_at.
- **`resolve` is permissionless** once `now >= resolves_at` (lib.rs:317-323). The signer can be any wallet, and `price_update` is an `Option<UncheckedAccount>` (lib.rs:803-808).
- **Any read error voids the market.** lib.rs:353 maps every read error to `None` (`Err(_) => None`), and :376-386 then voids the market. That includes a wrong owner or wrong feed, so **anyone can void any PRICE_PYTH market by passing a junk account**. Leaving `price_update` out entirely makes the transaction fail instead (:338-342).
- **There is no exit for an Open market that is never resolved.** `close_market` requires status Resolved or Voided and `resolved_at != 0` (lib.rs:597-607).
- **Feed ids are not checked when a market is created.** `create_market` only requires feed_id != 0 (lib.rs:152-154). The SOL/BTC allowlist exists only in the UI (ESCROW_PROGRAM_SPEC.md:122).
- **Bets close 5 s before resolves_at** (`RESOLVE_BUFFER_SECS`, constants.rs:19).
- **The build drifted from the spec.** ESCROW_PROGRAM_SPEC.md:182-188 pinned a stored price-update account and used the SDK. The built program takes an arbitrary account, which is where the junk-account void comes from.
- **The Cargo.toml:23-30 reason for skipping the SDK is outdated.** The crate is on anchor-lang 0.31.1 and Anchor.toml pins solana 4.0.0. Whether the SDK actually builds with that toolchain has not been tested.
- **The program id is in conflict.** `declare_id`, Anchor.toml:20 and src/lib/escrow/programs.ts:23 all say `j5SSaPBr…Sigma`. But src/lib/solana/programIds.ts:25 and src/lib/predictions/duration.ts:36 record the deployed devnet program as `5a18DpSi…` (slot 497857450).
- **The app has no resolve path for PRICE_PYTH.**
  - ParimutuelActions.tsx:222 hides the resolve button for these markets.
  - CreatePredictionComposer.tsx:372-383 carries the "NO RESOLVE PATH … must NOT reach mainnet" warning. That comment's claim that the 90-day grace "forfeits the pot" is false.
  - Feed ids are at CreatePredictionComposer.tsx:60-79 (SOL/USD, BTC/USD).
  - ESCROW_PROGRAM_SPEC.md:198-202 planned this crank.
- **The existing prediction cron does not touch escrow markets.** `/api/predictions/cron/resolve` (vercel.json, every 5 min) skips them (`escrowAddress: null`, route.ts:62-80). It resolves database-only markets through Hermes (resolvers.ts:118-150).
  - That Hermes call sends no `Authorization` header, so it gets a 401 (custom-pairs-plan.md:1134-1138).
  - `parseHermes` reads only price and expo (:160-181).
- **The database mirror for resolutions is inline behind `requireUser`** in src/app/api/predictions/escrow/resolve/route.ts:37-214.
- **Keeper patterns to copy:** `/api/launchpad/cron/bigred` (key loader, `isCronAuthorized`, report-only when the key is unset); the zerocap crank in scripts/sigma-indexer.ts:162-190 (dedicated key, no fallback). sigma-indexer runs under launchd on the founder's Mac (OPS.md:143+).
- **Other price sources:**
  - `PYTH_API_KEY` is read by scripts/pull-pyth-calibrations.ts:36.
  - src/lib/launchpad/pythFeeds.ts has 66 matches, 65 unique feed ids.
  - solUsdOracle.ts uses CoinGecko only.
  - Equity prices are fixtures (equityFixture.ts).
- **There are no PricePyth tests** (tests/ has only bounty-escrow).

## 2 What the crank must do (and must not)

**Must:**
- For every Open PricePyth market whose resolves_at has passed, fetch that market's own update from Hermes: the first update with publish_time >= resolves_at (`/v2/updates/price/{ts}`, Bearer `PYTH_API_KEY`).
- Post it fully verified through the receiver.
- Call `resolve` and close the update accounts.
- Mirror the result to the database.
- Be idempotent.
- Sweep orphaned accounts.
- Alert on markets still unresolved some time after resolves_at.

**Must not:**
- Choose between prices.
- Post partially verified updates.
- Put any gas or priority-fee policy on chain.
- Fall back to any other key.
- Run against mainnet before the on-chain fixes in §4.

**Correction to the brief: a late crank does not only void.** The window is anchored to resolves_at, not to the current time, and the receiver does not check an update's age when it is posted. So a late post of the right update still settles the market correctly, within two limits:
- **Hermes retention.** The in-memory cache is about 640 s. Older timestamps depend on a fallback that has not been verified with the API key.
- **Guardian-set expiry.** An old guardian set stays valid about 24 h after a rotation.

That makes cadence and backlog caps a safety setting, not just a UX choice. The real present-day danger is someone else voiding the market before the crank arrives.

## 3 Recommended design

**Where it runs:** primarily a Vercel cron route, `/api/predictions/escrow/cron/resolve`, every 1 minute.
- Node runtime, maxDuration 60, a budget of about 45 s, 1–3 markets per run.
- Auth through `isCronAuthorized`.
- The core logic lives in `src/lib/predictions/escrowResolver.ts`.
- A twin script, `scripts/prediction-resolver-keeper.ts`, covers manual runs and a long-running mode if serverless turns out too slow.
- Do not run it inside sigma-indexer: that is a laptop launchd agent, and a crank that settles money needs a host that is always on.

**Flow:**
1. **Find candidates on chain.** Use `getProgramAccounts` on prediction-escrow, filtered to status Open, kind PricePyth, and resolves_at <= now − 15 s. The chain is the authority. Database rows are used only to mirror results. This also catches markets created directly on chain or whose create-mirror failed.
2. **Take a lease per market** (database lease or advisory lock), then re-read the PDA. If the market is no longer Open, mirror it and stop.
3. **Fetch the update** with `HermesClient.getPriceUpdatesAtTimestamp(resolves_at, [feed], {parsed, base64})`, sending `accessToken`.
4. **Pre-check off chain** with the same rules the hardened program will use: prev_publish_time < T <= publish_time, publish_time <= the chain clock, and the gap and confidence predicted outcome. If Hermes returns a 404 or 5xx, back off and alert well before the timeout in §4.
5. **Post and resolve.** Use `PythSolanaReceiver.newTransactionBuilder({closeUpdateAccounts:true})`, then `addPostPriceUpdates` (Full only), then `addPriceConsumerInstructions` with the escrow `ixResolve` (programs.ts:382-414), then `buildVersionedTransactions` with a compute-unit price taken from env. Send the transactions in order and confirm by polling, not websocket.
   - This is 3–5 sequential transactions per market, not one bundle.
   - For USDC markets, create the creator's and the platform's ATAs idempotently first. Otherwise resolve reverts.
6. **Treat `AlreadyResolved` as success** and go to the mirror step.
7. **Mirror** through a new `mirrorEscrowResolution(marketPda, sig?)`, lifted from the user route so the two paths cannot drift. It must handle Resolved, oracle-Voided, and the timeout void.
8. **Sweep hourly:**
   - `PriceUpdateV2` accounts on rec5EK (memcmp on `write_authority` at offset 8): call `reclaim_rent`.
   - **Encoded-VAA accounts owned by the Wormhole receiver `HDwcJBJX…`:** different layout, closed with `close_encoded_vaa`.
9. **Monitor:** alert on low crank-key balance, and on markets still Open more than N minutes after resolves_at.

**Keys (names only):**
- New: `PREDICTION_RESOLVER_SECRET_KEY`, a dedicated hot key with a small balance. If it is unset, the route runs report-only.
- Existing: `PYTH_API_KEY`, `PYTH_HERMES_URL`, `CRON_SECRET`, and the server-side Solana RPC variable. Never use a `NEXT_PUBLIC` RPC.
- Optional: `PREDICTION_RESOLVER_CU_PRICE`.
- Nothing is deleted. Setting the Vercel Production values is the founder's step.

**Packages:**
- `@pythnetwork/hermes-client` 3.1.0.
- `@pythnetwork/pyth-solana-receiver` 0.17.0. It depends on anchor ^0.29 while the app is on ^0.31.1, so expect a nested copy and keep it server-only.
- A "Resolve now" button for users needs a server route that returns the update data or unsigned transactions, rate-limited. It must never ship the API key to the browser.

**Devnet vs mainnet:**
- Receiver, push-oracle and Wormhole ids are documented as the same on both clusters, and feed ids are the same hex.
- Unverified until P0:
  - that devnet accepts stable-channel VAAs;
  - who owns a freshly posted account after Pyth's 2026-08-26 Core upgrade (a "Core Compatible" receiver `rec2HHDD…` is documented). If the owner is no longer rec5EK, every resolve fails today.

**Side fix:** move resolvers.ts onto the shared Hermes client so it sends the auth header, and add a publish_time check to `parseHermes`.

## 4 On-chain changes needed

The crank needs none of these to function, but **all are prediction-escrow contract changes that each need a founder yes**. They mean a devnet upgrade or redeploy, an IDL re-pin, and errors appended to the end of the error list, never inserted. Mainnet will be immutable.

- **C1 Revert on bad evidence [yes needed].** Wrong owner, discriminator mismatch, wrong feed, not Full, or not the market's own update all make the transaction fail.
  - "The market's own update" means prev_publish_time < resolves_at <= publish_time.
  - Only that update's own verdict voids: a gap greater than 90 s, conf > 50 bps, or price <= 0.
  - Warning: a rule that voids on "outside the window" would keep the griefing open, because anyone can post a genuine but off-window update.
- **C2 Require `VerificationLevel::Full` [yes needed].**
- **C3 `void_expired` [yes needed, mandatory alongside C1].** Permissionless, allowed when the market is Open and now >= resolves_at + RESOLVE_DEADLINE_SECS. Without it, C1 can leave funds locked forever. The deadline should be long, and set with Hermes retention in mind, so a slow crank does not turn into a void.
- **C4 Short-circuit the one-sided void before reading the price [yes needed].** Otherwise voiding a one-sided market requires posting a full update.
- **C5 Feed allowlist in Config [recommended yes].** Equity feeds outside session hours, or nonexistent feeds, can only void.
- **C6 Optional:** use `pyth-solana-receiver-sdk` =1.0.1 (needs a test build). Re-decide `RESOLVE_BUFFER_SECS` (5 s gives a sniping edge) and `MAX_CONF_BPS` before freezing them. Fix the stale comments. Shipping the 7-day maximum couples with `DEPLOYED_MAX_DURATION_SEC` in duration.ts.

**Unknown:** whether "exactly one update satisfies prev < T <= publish" holds against real Hermes data (several slots in one second, missing aggregates). This must be proven on devnet before it is frozen.

## 5 Phases

- **P0 (read-only):**
  - Settle the program id (j5SS vs 5a18) and compare the deployed .so with source.
  - Fetch from Hermes with the key, for a recent timestamp and one older than 15 minutes.
  - Inspect real `prev_publish_time` values.
  - Post one update on devnet, confirm its owner, and confirm pyth.rs decodes it.
  - Check the API key's tier and rate limits.
  - List any devnet PricePyth markets currently Open.
- **P1:** C1–C5 plus tests (junk account, Partial, off-window update, the market's own update, gap void, confidence void, `void_expired`, late resolve that succeeds). Founder-approved devnet upgrade.
- **P2:** shared Hermes client, resolvers.ts auth fix, `mirrorEscrowResolution` extraction.
- **P3:** crank core, cron route, sweeper, lease, alerts, keeper-script twin.
- **P4:** devnet end-to-end runs (resolve, void, `void_expired`), plus a griefing drill. Remove the composer warning and un-gate ParimutuelActions only after that. Rewrite ESCROW_PROGRAM_SPEC.md §5–6.
- **P5:** mainnet gate. `scripts/mainnet-deploy.sh` blocks prediction-escrow until P4 passes. The founder funds and sets the keys.
- **Later:**
  - a Pyth source in solUsdOracle, cross-checked against CoinGecko (this is a money path, so it needs a rule for when they disagree);
  - equity board prices from Hermes, display-only;
  - a stock price pusher only once something on chain reads a stock feed (custom pairs Phase E).

## 6 Risks and mitigations

- **Junk-account void (critical, on-chain).** C1. Until then, PRICE_PYTH stays off mainnet.
- **Caller picks the price within the ±90 s window, with bets open until T−5 s (high).** C1 (only the market's own update counts).
- **Partial updates accepted (medium; it is a trust floor, not a cheap exploit).** C2.
- **Funds stuck forever under C1.** C3.
- **Losers stall the crank until the deadline, then void.** Long deadline, balance and lag alerts, and the user button as a fallback.
- **Hermes retention or guardian expiry.** Run every minute, keep backlog caps low, alert early.
- **Orphaned rent (both account types).** The sweeper in §3.
- **Overlapping runs.** Per-market lease.
- **USDC ATA missing.** Create it idempotently.
- **Decoder layout drift after the Core upgrade.** P0 decode test, or adopt the SDK.
- **Crank hot key exposure.** Dedicated key, small balance. Resolve gives the key no special power.
- **Anchor 0.29 duplication.** Keep the receiver package server-only.

## 7 Interactions

- **Auction settlement build:** no shared code. Both add a crank-style cron, so reuse the same lease and alert helpers. vercel.json already runs `auctions/close` every minute.
- **Custom pairs:** the stock pusher stays deferred. Equity feeds void outside hours (custom-pairs-plan.md:1136-1138).
- **Bagwork floor, zerocap unlock, the DEX tiers, Big Red, Gold/fee split, marketing and the EVM contracts stay oracle-free.** None has an oracle account and none changes.
- **`verify-fee-invariants` §4c is untouched.**
- **Gas and priority fees stay as off-chain env configuration.**

## 8 Founder decisions

1. Approve C1 + C2 + C3 + C4 and a devnet upgrade of prediction-escrow. [Yes. Without it, no mainnet PRICE_PYTH.]
2. RESOLVE_DEADLINE_SECS. [Long (e.g. 7 d), below the 90-day grace, after P0 measures Hermes retention.]
3. Feed allowlist on chain (C5) or in the app only. [On chain.]
4. Freeze MAX_CONF_BPS = 50 and RESOLVE_BUFFER_SECS = 5, or retune. [Retune the buffer upward; keep 50 bps pending the devnet void rate.]
5. Host. [Vercel cron every minute, with the keeper script as backup; not the laptop indexer.]
6. Fund `PREDICTION_RESOLVER_SECRET_KEY` and set the priority-fee and ATA-creation cost policy. [A small balance; margin-driven, off-chain.]
7. Full only. [Yes.]
8. Low-confidence update for the market's own time: void and refund. [Yes, as specified.]
9. User "Resolve now" button through a server route. [Yes, after P4.]
10. Which program id is canonical (j5SS vs 5a18). [P0 decides; record it.]

## 9 Out of scope

- A stock or equity price pusher.
- An EVM `updatePriceFeeds` crank (no EVM contract reads Pyth).
- Pyth wired into the DEX, launchpad, Big Red, Bagwork or zerocap.
- Replacing solUsdOracle in this build.
- Pricing the equity board.
- Mainnet deploys, env writes, and SQL. All are founder steps.
