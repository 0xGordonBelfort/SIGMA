# Bounty Escrow — program spec (`programs/bounty-escrow`)

Status: **FIRST DRAFT BUILT (2026-07-11)** — `programs/bounty-escrow` compiles
clean (Anchor 0.31.1 / Agave 4.0.3, program id
`Darz1GtwmhviyFZ1d6iDn97Yj3QhdFmdC4jBu1GtEyK2`), one adversarial audit done +
fixes applied. NOT deployed; the app still gates on
`NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID` (unset). Approval model **(b) on-chain
`approve_claim`** was chosen (redeem is claimer-initiated in the app, so the
chain must record who's approved). Trust model: every bounty carries a
REQUIRED `refund_after` deadline (≤ 1yr) — before it the poster alone controls
approvals; after it `refund` is permissionless (poster-only destination) and
the Squads authority may arbitrate for vanished posters. Added beyond the
original table: `revoke_claim` (unblock a stuck ticket after a 7-day grace),
`close_bounty` (reclaim dust/rent), `initialize_config` gated to the program
upgrade authority. Next: localnet tests for the Option-mint account sets, then
regenerate `src/lib/bagwork/escrow.ts` from the IDL (see the audit's seam list).

Original interface spec below (the account table is now superseded by the
built IDL at `target/idl/bounty_escrow.json`).

## Why a new program

The existing `programs/prediction-escrow` is parimutuel: `place_bet` credits the
depositor's own `Position`; `claim` is `#[account(has_one = user)]` with `user`
as the signer, so it can **only ever pay the depositor back**; `claim_refund`
only fires on a market-wide void. A bounty needs the opposite: a poster funds a
fixed reward, and a **different** worker receives it — or the poster is refunded
on cancel/expire. None of that is expressible on the prediction program, so it
must not be reused or edited. Build a separate program, mirroring the prediction
escrow's PDA + dual-currency + hand-rolled-borsh conventions.

## Instructions

| Instruction | Signer | Effect |
| --- | --- | --- |
| `create_bounty(amount: u64)` | poster | Init the bounty PDA; move `amount` base units from poster into the vault. The reward mint is passed as an ACCOUNT, not ix data: no mint account → native SOL onto the PDA; any SPL mint (USDC or a platform meme coin) → into the `["vault", bounty]` token account. Store `poster`, `amount`, `mint (Option<Pubkey>)`, `state = Funded`. |
| `redeem()` | poster **or** `Config.authority` | Requires `state = Approved`. Pay `amount / winners` to the `claimer` account and increment `winners_paid`; when `winners_paid == winners`, `state = Released`. (`winners` is set at `create_bounty`; the common case is 1, which pays the full reward and releases immediately.) The `claimer` is a distinct account (not the signer) — this is the capability the prediction program lacks. **SPL note:** the instruction must `init_if_needed` the claimer's ATA (mint + system + associated-token programs passed; the SIGNER is writable and pays rent) — first-time holders of a meme-coin reward have no token account yet. |
| `refund()` | poster (or permissionless after an on-chain `deadline`) | Requires `state ∈ {Funded}` and no active claim. Return the full reward to the poster; `state = Refunded`. |

Approval model options to finalize during the build (surface to the user):
- **(a) Off-chain approve + poster/authority-signed redeem** (matches the current
  app: DB holds `APPROVED`; the redeem tx is signed by the poster or a Squads
  `Config.authority`). Simplest; app is already shaped for it.
- **(b) On-chain `approve()`** by the poster that flips an on-chain flag, then a
  permissionless `redeem()` the worker can call themselves.

## Accounts / PDAs

- `Config` PDA `["config"]` — global singleton; `authority` (Squads multisig),
  fee params, pause flag. Authority can never move a specific bounty's funds
  except via `redeem`/`refund` rules.
- `Bounty` PDA `["bounty", bounty_id]` — holds SOL lamports directly (rent
  reserve carved out), stores state. `bounty_id` seed = the app's bounty id.
- Vault SPL token account PDA `["vault", bounty]` (authority = Bounty PDA) — USDC
  only.
- Any-mint rewards: native SOL (no mint account) or ANY SPL mint — USDC and
  platform meme coins alike (6-decimal launches). Amounts are `u64` base units
  (lamports / 1e6), little-endian in ix data — identical to prediction escrow.

## App integration (already wired)

`src/lib/bagwork/escrow.ts` implements the client seam:
- `ixCreateBounty` / `ixRedeem` / `ixRefund` — instruction encoders (⚠️
  **discriminators + account layouts are PROVISIONAL** — regenerate from the
  real IDL after `anchor build`).
- `sendBountyTx` — build → sign via `window.__sigmaWalletSigner__` → send →
  confirm (copied from `escrow/useEscrow.sendInstructions`).
- `verifyBountyDeposit` / `verifyBountyProgramTx` — server verify of a confirmed
  signature (tx landed, references the program, poster signed the deposit).

Two-step create, mirroring the prediction bets flow:
1. `POST /api/bagwork/bounties` → row `UNFUNDED`, returns `{ bountyId, escrow }`.
2. Client funds the vault (`ixCreateBounty` + `sendBountyTx`) →
   `POST /api/bagwork/escrow/confirm { bountyId, signature }` → server
   `verifyBountyDeposit` → row `FUNDED` (listed). `depositTxSig` is `@unique`.

Redeem/refund pass their confirmed signature to `[id]/redeem` / `[id]/cancel`,
which call `verifyBountyProgramTx` and store `releaseTxSig`/`refundTxSig`
`@unique` (fail-closed, no double-settle).

## Post-build checklist

1. `anchor build` → copy the IDL to `src/lib/bagwork/bounty_escrow.json`;
   regenerate `IX_DISC` + account metas in `escrow.ts` from it.
2. Deploy to devnet; set `NEXT_PUBLIC_BAGWORK_ESCROW_PROGRAM_ID`.
3. Decide approval model (a) vs (b) above; wire the redeem signer accordingly.
4. Threat-model + external audit before mainnet (real funds).
5. Authority = Squads multisig; USDC vault drain paths covered.
