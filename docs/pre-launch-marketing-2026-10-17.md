# Pre-launch marketing — the founder's creation-flow directive, read against the code (2026-10-17)

**Status: design record + build log.** The founder's directive is quoted verbatim in §1. §2 lays every clause against the locked contracts and the code as it stands at `fef6989d` (main, after the fee-split pivot merge). §3 is the plan as built, filled in commit by commit. §4 is what is deliberately not done and why. §5 is the founder-only questions.

## 1. The directive (verbatim)

> Retitle marketing as the pre-launch marketing mechanic throughout. In the creation flow, step one is picking exactly one contract — Big Red, Gold Standard, or Bagwork. Mutually exclusive, no combining. Step three comes after, the pre-launch marketing toggle. When it's on, three modes appear: Open — anyone tagging the hashtag can register and farm; Whitelist — only dashboard-approved wallets participate; Founder-curated — you assign specific wallets slices of the percentage directly, no farming, no threshold. Open and private are switchable from the dashboard at any time. In public mode you can only remove wallets, never add — the hashtag is the only entry. In private mode, adding wallets is how the list gets built. The dashboard's existing managed-whitelist box gets a Pre-Launch tab placed first — order is Pre-Launch, NFTs, Pre-Sales. Inside Pre-Launch, each contract the creator owns gets its own sub-section for adding and removing participant wallets. If a creator has multiple contracts, each has a separate list. Scaling bars run one to twenty percent extra supply; every one percent carries a five-wallet minimum threshold that must be met or that allocation burns and supply reverts to one billion. Founder-curated skips both the threshold and the open-private toggle since it's a direct allocation. Step four, after the marketing choices, is the liquidity pair picker — the creator selects the pairing asset: stocks, cryptos, or other supported pairs. That pick is part of the creation flow, not a later setting.

### 1a. The founder's handoff of 2026-10-17 (same day), what it adds

The founder re-stated the spec when the session changed models. Everything above stands; these clauses are new or sharper, and they govern where they differ — with one exception, the step numbering, reconciled below and listed in §3.10:

- *"the pre-launch marketing toggle unlocks only after a contract is selected. It cannot be toggled before."*
- Whitelist — *"only dashboard-approved wallets participate; the dashboard manages the list and the contract enforces it on-chain at registration."* (The directive alone read as a server-side filter. This makes it a program change; §3.3.)
- Founder-curated — *"fixed slices of the percentage directly, no farming, no points, no threshold. Curated bypasses the open-private toggle and skips the five-wallet minimum because it's a direct allocation, not a campaign."*
- *"The open-versus-private toggle lives inside open and whitelist modes and can be flipped later from the dashboard. In public mode you can remove wallets but cannot add them — adding is private-mode only."*
- *"The backend chat is a separate toggle, default on, with opt-out. Token gating is optional with a true ungated state."* — the audit's §9, now in this build.
- *"The console's coin and presale tabs are display-only and hand off to the Terminal composer losing typed input — that item was closed as-is because the one-of picker is correct."* — audit §10.1 is CLOSED as-is.
- *"No hashtag availability route exists yet, so the composer's pre-signature check will need one."*

**Step numbering, reconciled.** The directive numbers the contract 1, the marketing toggle 3 and the pair 4; the handoff describes the toggle and the modes as steps two and three. Both fix the same order — contract, then the marketing toggle (locked until a contract is picked), then the modes, then the pair — and neither places the coin's name and media. The composer is therefore: **1 Contract** (chain, the one-of pick, the pick's configuration) · **2 Coin details & media** (with the backend-chat toggle and the gate) · **3 Pre-launch marketing** (the toggle, then the modes inside it) · **4 Liquidity pair**.

## 2. Read against the locked contracts

### 2.1 "Exactly one contract" and the universal split

The fee-split contract (`docs/fee-split-pivot-2026-10-11.md` §6, locked) makes every launch a split launch: team / dev / holders sliders summing to the leg, Gold = the holders share + the Golden Hour, Big Red = the dev share's redirect. On chain Gold and Big Red can coexist on one mint — `configure_big_red` refuses only a zero dev share (`BigRedNothingToRedirect`) and a LEGACY Gold market, never a split market with holders > 0. The directive's "mutually exclusive, no combining" is therefore a **product-surface rule layered on the chain contract**, and that is how it is built:

- **Big Red** = holders locked at 0 (no Gold hour), dev > 0 required, Big Red armed.
- **Gold Standard** = holders > 0 required (Golden Hour shown), Big Red off.
- **Bagwork** = rendered and disabled: `create_launch_bagwork` writes no `LaunchSplit` yet (audit high #4; founder 2026-10-17: no surface offers it until the program append; pinned by `verify-fee-invariants` §4d).

The chain stays the universal split. Nothing on chain enforces the exclusivity; the composer refuses to send the other shape, and the dashboard stops offering Big Red arming on a Gold Standard launch. The `/create` console's one-of picker — which the 2026-10-17 audit §2 read as contradicting the locked split — turns out to have been the product; the composer now carries that picker and the console stays the open §10.1 item.

### 2.2 The three modes and what lives on chain

`MarketingAllocation` (`programs/sigma-launchpad/src/marketing/state.rs`) fixes at creation: `allocation_bps` (100–2000), `window_seconds`, `wallet_cap_bps` (500 = 5 % per wallet), `threshold_wallets` = (bps / 100) × 5. The threshold latches on publish: `threshold_met |= participant_count >= threshold_wallets`, where `participant_count` is **asserted by the server** in `publish_marketing_snapshot` (O11 — nothing on chain can count wallets). The snapshot root is built off chain from whatever the server decides the leaves are. Consequences:

- **Open** = today's mechanic with the hashtag as the key (the 2026-10-13 directive, decided 2026-10-17). The leaves are the scored wallets minus any the founder removed.
- **Whitelist** = the approved wallets' scores only, **enforced by the program** (handoff): founder-signed member accounts the claim checks (§3.3). The threshold still applies (five per percent), so a whitelist shorter than the threshold burns, and the dashboard says so.
- **Open ↔ Whitelist** is the sibling account's mode, flipped by the founder's signature from the dashboard; the allocation itself never changes.
- **Founder-curated** = the founder's slices are the leaves, published by the founder's own signature. "No threshold" cannot be served by the deployed program: `threshold_wallets` is derived from the bps at creation, so a creation-time mode sets it to 0 and lifts `wallet_cap_bps` to 10 000 (a slice is paid in full instead of being capped at 5 %). It is not switchable, exactly as the directive says.
- The paper-hands tax (33 % over 20 % / 24 h during the window) is the hook on the mint and keys on enrolled claimants; it is unchanged by the mode.

### 2.3 The hashtag is a prerequisite of Open mode

"Anyone tagging the hashtag can register and farm" is only true once the campaign is keyed by the hashtag. Today's live registration is ticker-keyed (`MarketingCampaign.ticker @unique`, whole-word ticker scoring in `poll.ts`); main's grind side already has the hashtag registry (`GrindHashtag` kind MARKETING, `tag @unique` load-bearing per X_AUTHORIZATION_SPEC §4.2), the per-hashtag pull and `GrindScore`, with no writer for its X binding (`XAccountLink`). Both X pipelines are blocked on X API credits today (every pull returns 402), so the re-key changes what is *registered* now and what is *scored* once credits exist. The registration half is in this build; the scoring join is in §3.

### 2.4 The dashboard box is a demo

The "Manage whitelist" box the directive names is in `CreatorRevenueSections.tsx`, a `NEXT_PUBLIC_DEMO_MODE`-only band whose curated lists are local component state keyed by mint and never persisted; its scopes are the grind kinds presale and collection, with MARKETING the unused third. The Pre-Launch tab is therefore the box's first real read/write layer, not a third demo scope.

### 2.5 The pair picker already exists; what is selectable is derived

Step 3 "Pairing" today renders the 155-pair catalogue with availability derived in `src/lib/launchpad/pairAvailability.ts` from the registry: every non-native quote is unselectable because `TRANSPORT_SUPPORT.solana.nonNative` is false. The directive moves the step to fourth, after marketing, and asks it to present stocks, cryptos and other supported pairs. The presentation changes; selectability stays derived from what the deployed program accepts, and each unavailable row shows the registry's own reason. §3 records what unblocks USDC and STRCx.

### 2.6 "Supply reverts to one billion"

`TOTAL_SUPPLY` is one billion; the allocation is minted **extra** into the vault at creation (`reserved` = supply × bps / 10 000) and both settle paths burn what is unclaimed, so a missed threshold burns the whole extra mint and circulating supply is the billion again. The composer's copy now says this in the founder's words.

## 3. The design, locked — and the contracts every part builds to

Every name below is final; parts are built in parallel against these contracts, so a part that needs something another part owns reads it here, never invents it.

**Revision 2 (same day).** Three independent reviewers attacked revision 1 before any code was written (44 findings; record in §6). The blockers it fixed: a whitelist *root + second proof* overflows Solana's 1,232-byte transaction for any whitelist campaign big enough to meet its own threshold at 13 % or more, so the whitelist is now **per-wallet member accounts the founder signs**; Founder-curated payouts rested on the server alone, so **the founder signs the curated snapshot**; and a Curated launch skipped the ticker check that keeps audit high #2 closed, so **the pre-signature check runs in every mode**.

### 3.1 The one-of contract pick (composer step 1; dashboard)

- `type ContractPick = "bigred" | "gold"` — **Bagwork is not a member.** It renders as a third, non-selectable option from one constant entry (`selectable: false`, copy "Coming soon — its fee split isn't live yet."); no state, payload, wire or route names it. `verify-fee-invariants` §4d is re-pinned to that shape: the composer's only Bagwork text lives inside that one entry; the pipeline, the EVM hook and both write routes still never say it.
- **Big Red** → holders locked at 0, dev > 0 required, Big Red armed (`bigRedButton` becomes derived: `contractPick === "bigred" && isCurveToken && !bigRedUnavailable`; its wire name and every `verify-bigred` C1 expression stay verbatim). The arming switch goes; the pick is the arming.
- **Gold Standard** → holders > 0 required (seeded `floor((leg − team) / 2)` on pick, dev the remainder), Golden Hour shown, Big Red off.
- **Resets.** A pick that becomes unselectable (chain switch, a capability read arriving) resets `contractPick` to null and step 1 says why. Submit refuses a pick whose derived state does not hold (`CONTRACT_UNAVAILABLE`) — a Big Red pick is never sent as a plain split. When no option is selectable on the chosen chain, step 1 reads "No contract can be created on Robinhood right now — launch on Solana", and Create stays disabled with that reason. `CURVE_CAPABILITY_COPY`'s sentences are rewritten for a one-of picker (no "leave it off").
- No pick → Create disabled, and step 3's toggle locked ("Pick a contract first"). A fixed-raise presale has no curve and is exempt: step 1 says no contract applies to it.
- **No double mount.** At every width the main column holds the four steps in order; the xl rail shows the preview and a read-only summary only. `contractsTree`'s second mount is dissolved.
- **Read-back** (dashboard, badges): armed (`bigRedButton`) → Big Red; `holdersBps > 0`, or a legacy `gold` / `goldenHour` row → Gold Standard (the dashboard does not offer Big Red on it); otherwise "Big Red — not armed" (Solana: the dashboard offers arming, as today). The badge key set stays `split | bigRed`; the split glyph's display label becomes "Gold Standard" only if the resolver's `split` is true exactly for that shape — otherwise the badge keeps "Split" and §3.10 says so.

### 3.2 Coin details & media (composer step 2) — and the §9 chat/gate controls

Identity, media, socials, launch timer, then the community controls (both chains):
- **Community chat** toggle (the founder's "backend chat"), default ON → `chatEnabled`; with it off, the communities page opens the token's trading view instead of a room.
- **Token gate**, three states: *No gate* · *Any holder* · *Minimum hold* → `gated` (false only for No gate) + `communityMinHoldRaw` (Minimum hold only; raw at the chain's decimals — 6 on Solana, 18 on Robinhood; BigInt string math).
- Tokenized agent and Degen Mode move here (they ride beside the contract; they are not contracts).
- **Robinhood carries them too:** the EVM record body gains `chatEnabled`, `gated`, `communityMinHoldRaw` and the socials; the route writes them (no hardcoded `0n`).

### 3.3 Pre-launch marketing on chain (one launchpad append, one redeploy)

All appends; every deployed instruction keeps its wire (`verify-deployed-idl-parity` §B stays green; §C goes red by design until the founder redeploys). Helpers shared by two instructions are crate-level fns declared **outside** `pub mod sigma_launchpad` (beside `open_market`) — Anchor 0.31.1 turns every fn inside the program mod into an instruction or the fallback, whatever its visibility. The launchpad's instruction-name roster gets an exact pin (as `verify-gold` pins gold's).

| Item | Shape |
|---|---|
| `create_launch_split_v2` | The same `CreateLaunchSplit` accounts and ten args, plus `marketing_mode: u8` (0 farmed, 1 founder-curated). The body moves verbatim into crate-level `create_launch_split_impl(…, curated: bool)`; both create fns are one-line wrappers (v1 passes false). `fill_allocation` / `init_allocation` take `curated` and set `threshold_wallets = 0`, `wallet_cap_bps = 10_000` **before** `MarketingAllocated` is emitted. `MarketingAllocation` keeps its 178-byte layout (curated ⇔ `threshold_wallets == 0`; a farmed threshold is ≥ 5 on every legal bps). A mode off the roster, or curated without an allocation → `MarketingModeInvalid`. |
| `MarketingGate` | PDA `["mgate", allocation]`: `allocation, mode: u8 (0 open, 1 whitelist), approved_count: u32 (program-maintained), version: u32 (mode flips), updated_at: i64, bump`. Absent ⇔ open, version 0. |
| `MarketingMember` | PDA `["mmember", allocation, wallet]`: `allocation, wallet, status: u8 (0 cleared, 1 approved, 2 removed), updated_at: i64, bump`. Absent ⇔ cleared. |
| `set_marketing_mode(expected_version: u32, mode: u8)` | Signed by `allocation.founder` (payer); `init_if_needed` on the gate. Refuses: curated (`MarketingGateCurated`), settled (`MarketingAlreadySettled`), `now ≥ claim_end` (`MarketingSnapshotClosed` — the list freezes with the snapshot), mode ∉ {0, 1} (`MarketingModeInvalid`), `gate.version ≠ expected_version` (`MarketingGateStale` — compare-and-swap), whitelist with `approved_count == 0` (`MarketingWhitelistEmpty`). `version += 1`; event `MarketingModeSet`. |
| `set_marketing_member(wallet: Pubkey, status: u8)` | Signed by the founder; `init_if_needed` on the gate (open, version 0) and the member. Refuses curated, settled, `now ≥ claim_end`, status ∉ {0, 1, 2} (`MarketingModeInvalid`), `wallet == founder` (`MarketingFounderCannotClaim`). Keeps `approved_count` exact. Event `MarketingMemberSet`. Several per transaction; the client chunks and a gate proves the chunk fits 1,232 bytes. |
| `claim_marketing_v2(points: u64, proof: Vec<[u8; 32]>)` | `claim_marketing`'s accounts plus `marketing_gate` and `marketing_member` — `UncheckedAccount`s constrained to their PDAs, so neither can be swapped or omitted; each is read only when owned by the launchpad with the right discriminator and matching keys, otherwise absent. Rules: member REMOVED → `MarketingMemberRemoved` (any mode — an Open-mode prune is immediate and on chain); gate in whitelist mode → member must be APPROVED, else `MarketingNotWhitelisted`. Checked on every claim; the list is frozen from `claim_end`, so nothing can be changed after the final snapshot. Body shared with v1 through a crate-level fn. No second proof — the claim is 66 bytes over v1. |
| `claim_marketing` (v1) | **Retired** — refuses `MarketingClaimUseV2` before any write. Wire unchanged. Its client builder is renamed `…RetiredV1` and used only by the retirement test. |
| `publish_curated_snapshot(root: [u8; 32], participant_count: u32)` | Signed by `allocation.founder`. Curated only (`MarketingNotCurated`). `total_points` = `allocation_bps`, fixed. Same refusals as the farmed publish (settled, `now ≥ claim_end`, zero root/count). `version += 1`; the threshold (0) latches on the first publish. `publish_marketing_snapshot` (the server's authority) refuses a curated allocation (`MarketingCuratedFounderPublish`). |
| Errors | Appended after `SplitMissing` (6092): `MarketingModeInvalid` 6093, `MarketingGateCurated` 6094, `MarketingNotWhitelisted` 6095, `MarketingMemberRemoved` 6096, `MarketingClaimUseV2` 6097, `MarketingGateStale` 6098, `MarketingWhitelistEmpty` 6099, `MarketingCuratedFounderPublish` 6100, `MarketingNotCurated` 6101. |
| Unchanged | `pay_paper_hands_tax` and `settle_marketing` never read the gate or a member: a removed wallet keeps what it claimed and can still pay its tax (a localnet spec pins it). |

**"At registration".** A wallet's on-chain registration is its `MarketingClaim` PDA, created by its first claim; the membership rule is checked then and on every later claim. User-facing, *registering* means connecting X on Sigma (§3.7); the on-chain step is always called *claim*.

**Trust.** Whitelist: each wallet is an instruction argument in the founder's own signed transaction, built by the dashboard from the list it displays — a compromised or buggy server cannot add a payee. Curated: the founder's browser builds the slice tree from the slices it displays and the founder signs the publish. Open: the server's snapshot decides who earned what, the founder can prune on chain. Handles are resolved to wallets by the server and shown beside each handle before anything is signed.

**Curated encoding.** Leaf = the snapshot leaf (`0x00 ‖ wallet ‖ points LE`), points = the slice in **bps of supply**; `total_points` = `allocation_bps`; Σ slices ≤ `allocation_bps`. `entitlement = reserved × points / allocation_bps` = exactly the slice of supply. Unassigned and unclaimed remainder burns at settle. Slices are set in the composer at creation (at least one) and editable from the dashboard until `claim_end`; a wallet that has claimed can never go below what it claimed, and Σ max(slice, claimed) ≤ `allocation_bps` (claimed amounts are sunk — no clawback exists).

**Size.** A gate serialises `claim_marketing_v2` at the deepest proof the server will publish and asserts ≤ 1,232 bytes (depth 11 → 2,048 leaves). The server never publishes a deeper tree: it publishes the top 2,048 wallets by points (deterministic ties), logs the cut, and the board says so.

**Monotonic denominator.** `snapshot_monotonic` refuses a shrinking `total_points` after the first publish, so every farmed publish uses `max(Σ leaves, on-chain total)`. A wallet pruned after a publish has its share burned at settle, not redistributed. The threshold latches on the server-asserted `participant_count`; once met it stays met, in either mode.

**Deploy order.** Apply the SQL, redeploy the launchpad, `--record`, then merge. A client that ships first fails curated creates and every claim loudly — never a silent downgrade.

### 3.4 Client contracts (Solana)

- `src/lib/solana/launchSplit.ts`: `MarketingMode = "OPEN" | "WHITELIST" | "CURATED"`; `MarketingSlice = { wallet: string; points: number; handle?: string }` (points = bps of supply); `MarketingInput = { bps; windowSeconds; mode; hashtag: string | null; slices: MarketingSlice[] | null }` — hashtag required unless CURATED (via `inspectHashtag`); slices required and non-empty for CURATED, each ≥ 1, Σ ≤ bps, no duplicate wallets. New `SplitRefusalCode`s `MARKETING_MODE`, `MARKETING_HASHTAG`, `MARKETING_SLICES`.
- `src/lib/marketing/snapshotTree.ts` (NEW, isomorphic, Web Crypto): `snapshotLeaf(wallet, points)`, `buildSnapshotTree(leaves) → { root, depth, proofFor }` — byte-identical to `merkle.rs` and the server's `merkle.ts` (a fixed vector pinned in Rust host tests and `verify-marketing`). The browser uses it for the curated publish.
- `src/lib/solana/programs.ts`: v1/v2 create by mode; `deriveMarketingGate`, `deriveMarketingMember`; decoders; `buildSetMarketingModeInstruction`, `buildSetMarketingMemberInstruction`, `buildPublishCuratedSnapshotInstruction`, `buildClaimMarketingV2Instruction`; the v1 claim builder renamed `buildClaimMarketingInstructionRetiredV1`.
- **The live claim path moves to v2:** `encode.ts` `encodeClaim` / `ixClaim`, `client/claim.ts` `buildClaimInstruction` / `claimAllocation`; `estimateClaimPayout` / `readClaimState` read the gate and member and refuse `NOT_WHITELISTED` / `REMOVED` before the wallet prompt. `useSigma.claimMarketing` is retargeted to v2 or removed.
- `src/lib/marketing/onchain/solana.ts`: `readMarketingGate(connection, mint)`, `readMarketingMembers(connection, mint)` (every member of the allocation).
- `useSigma`: `setMarketingMode(mint, { expectedVersion, mode })`, `setMarketingMembers(mint, [{ wallet, status }])` (chunked, one signature per chunk), `publishCuratedSnapshot(mint, slices)` (tree built client-side).
- `launchPipeline.ts`: before any signature, whenever marketing is on (every mode), `GET /api/marketing/hashtag/check?ticker=<ticker>[&tag=<tag>]` (tag only for Open/Whitelist) must answer available — otherwise refuse by name (`HASHTAG_TAKEN`, `TICKER_TAKEN`, `HASHTAG_CHECK_FAILED`). Curated → v2 create; after the metadata write, `publish_curated_snapshot` from the composer's slices, then `POST …/pre-launch/curated/record` — non-fatal, surfaced like a failed `configure_big_red` ("publish your slices from the dashboard"). Whitelist needs no transaction at creation: the list is built and saved on the dashboard, and nothing is paid until it is. `MetadataWire` gains `marketingMode`, `marketingHashtag`, `marketingSlices`, `chatEnabled`, `gated`.

### 3.5 Server contracts

**Additive SQL — written, NOT applied** (`prisma/sql/2026-10-17-pre-launch-marketing.sql`; every statement shown to the founder first): enums `MarketingMode` (OPEN, WHITELIST, CURATED) and `MarketingParticipantStatus` (APPROVED, REMOVED, CLEARED); `MarketingCampaign` + `mode MarketingMode NOT NULL DEFAULT 'OPEN'` (the founder's INTENT), `hashtag TEXT` (unique), `modeChangedAt`; table `MarketingParticipant` (`campaignId` → MarketingCampaign ON DELETE CASCADE, `wallet`, `userId` nullable without FK, `status`, `sliceBps` nullable = bps of supply, `addedById`, `addedAt`, `updatedAt`; unique `(campaignId, wallet)`; index `(campaignId, status)`). Nothing dropped, renamed or rewritten; rows are never deleted. The chain is the authority on membership and mode; these rows are the dashboard's staging and the handle ↔ wallet record.

- **Intent vs enforced.** `MarketingCampaign.mode` is the founder's intent; the live gate is the enforced mode (absent or 0 = OPEN, 1 = WHITELIST). The poll publishes only when they agree; otherwise it defers with a named reason (`GATE_NOT_ON_CHAIN`, `GATE_MODE_DRIFT`), and the dashboard shows the banner.
- **Snapshot** (`poll.ts`, `planModeLeaves`, farmed only): OPEN — scored wallets minus members REMOVED on chain minus the founder set (`allocation.founder` ∪ every wallet of the creator); WHITELIST — scored users paid at their wallet that is APPROVED on chain (primary preferred), founder set excluded. Scores: `GrindScore` by hashtag for hashtag campaigns (gated on the grind pull being complete for the tag: `lastPulledAt` after the latest pull start and `lastCursor` null; hashtag campaigns no longer wait on the XAccount recount), `XEngagementScore` for legacy ticker rows. The publish floor and the 2,048-leaf cap apply. Adoption requires the allocation's shape to match the intent (CURATED ⇔ threshold 0 and cap 10 000; `MODE_MISMATCH`). Curated is never published by the server.
- **Settle keeper.** The poll sends `settle_marketing` for every adopted allocation where `settle_allowed && !settled` (permissionless; the fee payer is an ops choice, never contract policy), so "the allocation burns and supply reverts to one billion" actually happens.
- **Hashtag check** `GET /api/marketing/hashtag/check?ticker=&tag=` (tag optional) → `{ available: true }` | `{ available: false, code: "FORMAT" | "TAKEN" | "TICKER_TAKEN", reason }`; checks `GrindHashtag.tag`, `MarketingCampaign.hashtag`, `MarketingCampaign.ticker` (the ticker index stays). Flood-limited; never names the holder; a DB failure is a 503.
- **Resolve** `POST /api/marketing/resolve { handles }` (creator-authenticated, rate-limited like `/api/launchpad/whitelist/resolve`) → `[{ handle, wallet | null, self }]` with the marketing pipeline's own rule (`resolveWalletForUser(…, "solana")`), so the wallet shown is the wallet paid.
- **Registration** (both metadata-route call sites): on P2002 re-read by `launchId` first, then classify by the index (`HASHTAG_TAKEN` / `TICKER_TAKEN`); writes `hashtag`, `mode`, `thresholdWallets` (0 for CURATED), `walletCapBps` (10 000 for CURATED); for OPEN/WHITELIST a `GrindHashtag { tag, mint, kind: MARKETING, activeFrom: TokenLaunch.createdAt, activeUntil: activeFrom + window }` only for a chain-verified launch (or on the retry that verifies it); for CURATED the slices as APPROVED rows in the same transaction. The retry site carries the window too. Writes `Community.chatEnabled` / `gated`. Recovery: `POST …/pre-launch/register { hashtag }` registers a campaign for an on-chain allocation that has none, until `claim_end`.
- **EVM record route** writes `chatEnabled`, `gated`, `communityMinHoldRaw` (18 dp) and the socials.
- **Routes accept `?hashtag=`** beside `?ticker=` (campaigns, leaderboard, proof); campaign JSON carries `hashtag`, `mode`.
- **Pre-launch dashboard routes** (creator-only — the gold-hour template: 401 / 400 `BAD_MINT` / 403 `NOT_CREATOR` / 404 / 409 `NO_CAMPAIGN`; Solana only; writes rate-limited 60 / min / user; every write 409 `WINDOW_CLOSED` from `claim_end`):
  - `GET /api/launchpad/[mint]/pre-launch` → `{ campaign: { id, mode (intent), hashtag, ticker, allocationBps, thresholdWallets, windowSeconds, launchAt, claimEnd, status, founderWallet, gate: { mode, approvedCount, version } | null, drift: null | "GATE_NOT_ON_CHAIN" | "GATE_MODE_DRIFT", thresholdMet, settled, wouldBeLeaves, curated: { publishedVersion, publishedRoot, draftRoot, unpublished } | null }, rows: [{ wallet, userId, username, avatarUrl, points, desired, onchain, sliceBps, claimedRaw, source }], pendingMemberWrites: [{ wallet, status }] }`.
  - `POST …/participants { userId? | wallet?, sliceBps? }` — OPEN → 409 `OPEN_MODE_REMOVE_ONLY` (the hashtag is the only entry); WHITELIST adds APPROVED for every Solana wallet of the user; CURATED requires `sliceBps` (`SLICE_REQUIRED`), Σ max(slice, claimed) ≤ allocation (`SLICES_EXCEED`); the founder set refused (`FOUNDER_CANNOT_PARTICIPATE`); `NO_WALLET_ON_CHAIN`.
  - `DELETE …/participants/[wallet]` → REMOVED (every wallet of that user when it has one); CURATED refuses a wallet that has claimed (`SLICE_BELOW_CLAIMED`).
  - `PATCH …/participants/[wallet] { sliceBps }` (CURATED, floor = claimed) or `{ status: "CLEARED" }` (Open undo — never APPROVED, so a public-mode undo can never become a whitelist add).
  - `PATCH …/pre-launch { mode: "OPEN" | "WHITELIST" }` → the intent (CURATED → 409 `MODE_LOCKED`). Flipping to WHITELIST on a running Open campaign seeds the current Open leaves as APPROVED rows for the founder to review; an empty list is refused (`WHITELIST_EMPTY`). The chain flip is the founder's signed `set_marketing_mode`.
  - `POST …/pre-launch/curated/record` → reads the allocation; if its root equals the tree of the APPROVED slices, writes the `MarketingSnapshot` + leaves for that version (idempotent); otherwise 409 `CURATED_ROOT_MISMATCH`. `GET` runs the same reconcile, so a closed tab never loses a publish.
- **X binding**, branch by branch: a live or unlinked link for (me, a different X account) → refuse before any write (`x_reason=bound_to_other_x`); a link for (another user, this X account) → the existing `already_linked` (replacing XAccount's revoked-move); the same pair → clear `unlinkedAt`; P2002 on either index maps to those outcomes, never to `storage`. Back-attribution: `GrindScore.userId` set for that X author where it is null or already this user. Disconnect stamps `unlinkedAt`; the grind pull keeps earned score attached (the binding is forever per X_AUTHORIZATION_SPEC §3.5). `src/app/api/grind/**` belongs to Part B.

### 3.5a The communities Pre-launch tab, converged (Part H)

`getPreLaunchProjects()` (server-only, `src/lib/grind/preLaunch.ts`) builds `GrindProjectVM` from MarketingCampaign rows with a hashtag, intent OPEN/WHITELIST, not settled, `claimEnd > now`: allocation, `tokens`, `walletsRequired` = threshold, `walletsQualified` = `planModeLeaves`' count, window and hours left from `claimEnd`, the board and total points from `GrindScore`. `live` is redefined as "the window has closed" (every real campaign trades while it farms — "pre-launch" here means the airdrop window is open). `/communities` passes it as `grindProjects`; the demo fallback stays DEMO_MODE-only and never mixes with real rows. `/c/[mint]` resolves the dock board for a real mint from the same reader. The board, the claim and Connect X are never behind the community gate; a pre-launch card whose chat is off opens the dock's trading view with the board. Copy everywhere: "Connect X to be counted — tagging alone does not register you." Curated campaigns are not listed (nothing to farm).

### 3.6 Dashboard (Managed lists)

The box leaves the DEMO_MODE band and becomes a real section (`ManagedListsSection`) under the dashboard: tabs **Pre-launch · NFTs · Pre-sales**, Pre-launch first and default. Outside DEMO_MODE the NFTs and Pre-sales tabs never render the demo sample — they list the creator's real presales and collections or the empty line, labelled "Lists here are not saved yet". One `PreLaunchCampaignSection` per launch with a campaign (a separate list per contract):
- Before any signature the client checks the connected wallet is `founderWallet` ("Connect <founder> to save on chain").
- Open ↔ Whitelist: Open → Whitelist reviews the seeded list, writes the members, then `set_marketing_mode(expected_version, 1)`; Whitelist → Open signs `set_marketing_mode(expected_version, 0)`. Drift shows a banner with the fix.
- Open: rows from the scorer; Remove (member REMOVED on chain — immediate) and Undo (CLEARED); "The hashtag is the only way in — you can remove wallets, not add them."
- Whitelist: add by @handle or pasted wallet, remove; "N changes not saved on chain" + "Save on chain" (the member writes for exactly the wallets on screen).
- Curated: a fixed "Founder-curated — direct allocation" label, no switch, no threshold; slices shown in both units ("N% of supply · M% of the allocation"); claimed floor; "Publish slices" (tree built in the browser, founder signs); "Slices total N% of supply; the rest burns at settle".
- Meter (Open/Whitelist): "{would-be leaves} of {threshold} wallets — else it burns", the warning only while the chain's `threshold_met` is false. Burn status read from chain: "Burns at <time>" / "Burned — supply is back to 1,000,000,000".
- `DashboardPanels`: a Gold Standard launch (read-back §3.1) is not offered Big Red.

### 3.7 Composer step 3 and step 4

- Step 3 "Pre-launch marketing": the toggle (locked until a contract is picked; Solana and curve only — on Robinhood "Pre-launch marketing is Solana-only for now", no 404 promise), then the three modes with the founder's lines: **Open** — anyone tagging the hashtag can register and farm ("registering means connecting X on Sigma; tagging alone does not register you"); **Whitelist** — only wallets you approve on your dashboard participate, enforced on chain ("after launch, add wallets on your dashboard and save the list on chain; nothing is paid until you do; whitelisted wallets still earn by posting"); **Founder-curated** — you assign specific wallets fixed slices of the percentage directly, no farming, no points, no threshold (a slice table: @handle or wallet + % of supply, resolved before submit, both units shown, Σ ≤ the allocation, the founder's own wallets refused, at least one slice). Under Open/Whitelist: "switchable from your dashboard at any time; in Open you can remove wallets but never add — the hashtag is the only way in; in Whitelist, adding wallets is how the list gets built." Hashtag field for Open/Whitelist (live format check + debounced availability). The percent bar and the window in every mode ("from creation", not "from launch"); P3, the derived figure, the P6 warning, P5 and the directive's sentence ("Every one percent carries a five-wallet minimum threshold that must be met, or that allocation burns and supply reverts to one billion.", built from the constants) only outside Curated; Curated defaults the window to 21 days. P7 in every mode. The founder's P2–P7 stay verbatim, P6 included.
- Step 4 "Liquidity pair": `PairPicker({ value, onChange, availabilityFor, chain })` with SOL/ETH pinned and class tabs (Stocks · Cryptos · Stables · Other); `availabilityForPair(p, ctx?: { holdersShare: boolean })` adds the one shared O6 sentence for Gold Standard; reasons made true about the deployed program; nothing becomes selectable that the program refuses.

### 3.8 Retitle

User-facing "Marketing Allocation" / "marketing allocation" → **Pre-launch marketing** (the mechanic) and **pre-launch marketing allocation** (the pot). Code identifiers, DB names, routes, error codes, env names and file names keep `marketing`. P2–P7 stay verbatim; "airdrop" stays where the founder put it. The badge label moves with its two string-keyed consumers (keyed by `MARKETING_GLYPH.label`) and `verify-badges`' pin. Copy that contradicts O11 is fixed ("returned to the founder" / "returns to your wallet" → it burns). Docs get a retitle note, not rewritten history; stale "not applied" banners on the grind SQL are corrected (verified applied 2026-10-17 by a read-only catalog query); CLAUDE.md's launchpad error range moves to 6062–6101.

### 3.9 Who builds what (file ownership)

| Part | Wave | Owns |
|---|---|---|
| A — program + Solana client | 1 | `programs/sigma-launchpad/**`, `tests/marketing-bolt-on.ts`, `src/lib/solana/{programs,launchSplit,launchPipeline,useSigma,describeTxError}.ts`, `src/lib/marketing/{merkle,constants,types,pda,snapshotTree}.ts`, `src/lib/marketing/onchain/**`, `src/lib/marketing/client/**`; gates `verify-client-ordinals`, `verify-gold`, `verify-fee-invariants` §4c (+ the instruction roster), `verify-marketing` §6, `verify-test-constants` |
| C — composer | 1 | `LaunchCreateInline.tsx`, `MarketingAllocationConfig.tsx`, `src/lib/evm/curveCapabilities.ts` (copy); `verify-fee-invariants` §4d |
| D — pairs | 1 | `PairPicker.tsx`, `pairAvailability.ts`, `quoteAssets.ts` (copy/exports), `verify-pump-pairs`, pair docs |
| E — retitle | 1 | badges, terminal/token views, console, contract families, grind/pre-launch tab copy, leaderboard/X copy, docs notes, schema comments, grind SQL banner, CLAUDE.md lines; `verify-badges` |
| F — chat & gate | 1 | rooms API, `/c/[mint]`, `src/lib/communities/**`, `src/components/communities/**`, chat links; `verify-community-gate`, `verify-robinhood-network` §4 |
| B — server | 2 | `prisma/**`, `src/lib/marketing/{campaigns,poll,leaderboard,scoring}.ts`, `src/app/api/marketing/**`, `src/app/api/grind/**`, `src/app/api/launchpad/{metadata,evm/record}/**`, `src/app/api/launchpad/[mint]/pre-launch/**`, X callback/disconnect; `verify-marketing` §9–§11 |
| G — dashboard | 2 | `src/components/dashboard/**`, `src/app/(app)/dashboard/**`, portfolio mounts, `src/lib/dashboard/**`; `verify-usd-surfaces` FEE_SURFACES |
| H — Pre-launch tab | 3 | `src/lib/grind/preLaunch.ts`, `src/app/(app)/communities/**`, `src/components/grind/**` (data), the `/c/[mint]` dock board |

Then integration, an adversarial review of the diff, the localnet suite on an idle machine, commits.

### 3.10 Interpretations built — confirm or correct

1. Step numbering: Contract 1 · Coin 2 · Pre-launch marketing 3 (toggle, then modes) · Pair 4 — the directive's numbering; the handoff's "step two/three" are read as the toggle and the modes inside step 3 (§1a governs everywhere else).
2. A fixed-raise presale is exempt from "exactly one contract" (it charges no trade fee).
3. Bagwork is shown, disabled, as the third option.
4. "Pre-launch" in sentence case, matching the existing /communities tab.
5. "Each contract the creator owns" = each launch with a campaign, one list each.
6. The open-versus-private toggle *is* the Open ↔ Whitelist pair, not a separate axis.
7. The threshold is all-or-nothing (the program's rule), not per-percent tranches.
8. Curated: window defaults to 21 days; the 5 % per-wallet cap is lifted; slices are % of supply; recipients still pay the paper-hands tax.
9. The pick is mandatory, so a plain "whole leg to the dev, no Big Red, no holders" launch is no longer offered.
10. Whitelisted wallets still earn by posting the hashtag (Whitelist filters who can be paid; it does not assign shares).
11. Membership is checked on every claim but frozen from `claim_end`.
12. More than 2,048 earners → the top 2,048 by points are paid (the transaction-size limit).
13. Curated campaigns are not listed on the /communities Pre-launch tab.
14. "Backend chat" is labelled "Community chat".
15. An Open-mode removal takes effect on chain immediately.
16. A Sigma account can no longer switch X accounts (X_AUTHORIZATION_SPEC §3.5).
17. The server sends the settle (burn) transaction.

## 4. Deliberately not done

- **Pair assets other than SOL stay unselectable.** The deployed program refuses USDC (6 dp) and STRCx (8 dp, transfer hook) and the client cannot trade a pair pool (F216) or account for one (F217). Only the program's scale round plus the F216/F217 client work changes that — a founder redeploy (§5).
- **The ticker unique index stays.** A ticker that ever had a campaign cannot register again; the availability check refuses it by name in every mode.
- **No SQL is run and no program is redeployed** by this build; §5 lists what needs the founder's go.
- **The console's coin/presale tabs stay display-only** (audit §10.1, closed as-is).

## 5. Founder-only questions (defaults built if unanswered)

1. Apply `prisma/sql/2026-10-17-pre-launch-marketing.sql` (every statement shown in the report) — required before this branch can deploy.
2. Redeploy the launchpad, `--record`, then merge — in that order.
3. Ticker index: keep it and refuse taken tickers by name (built), or authorise one `DROP INDEX "MarketingCampaign_ticker_key"`.
4. X binding: OAuth now writes `XAccountLink`, so an account can never switch X accounts (built, per the spec). Existing `XAccount` rows get no link until the user re-links; a backfill is a data write the founder would approve as a statement.
5. Curated slices: set at creation and editable from the dashboard until the window closes, never below what a wallet has claimed (built) — or frozen at creation.
6. P6 ("Add a marketing allocation. …") and "airdrop" stay verbatim under the new title (built), or the founder re-says them.
7. Pairs: authorise the scale round as the next program round (the only path to USDC); decide STRCx's transfer-hook tolerance and price pusher.
8. Confirm or correct §3.10's seventeen interpretations.

## 6. Design review, revision 1 → 2

Three reviewers (program/wire, server consistency, spec fidelity) read revision 1 against the code: 44 findings — 3 blockers, 18 high. Every blocker and high is resolved in revision 2 above; the record is the review output kept with the session. The ones that changed the contract: the whitelist moved from a root + proof to founder-signed member accounts (transaction size, blind signing, immediate prunes, no commit protocol); Curated is founder-published, set in the composer, insolvency-safe; the ticker check runs in every mode; the shared create body sits outside the program mod; the live claim path (`encode.ts` / `client/claim.ts`) is named; the gate has compare-and-swap and freezes at `claim_end`; intent and enforced mode are distinct; a settle keeper exists; the Pre-launch tab is converged; Robinhood resets and carries chat/gate; the double mount is gone.
