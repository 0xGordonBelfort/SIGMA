# Auto-renew for USDC subscriptions — decision memo (no build)

**Status quo (shipped, staying):** prompted renewal. USDC subs (Matrix,
org, creator) have no auto-charge — the renewals cron nudges at T-24h,
a lapse gives a 24h GRACE (perk kept), then PAST_DUE (perk pauses).
Every renewal is a fresh client-signed transaction. Zero custody, zero
standing authority, smallest possible audit surface — at the cost of
churn from forgetful subscribers.

Two credible paths to real auto-renew:

## Option A — Privy server session signers

Privy's embedded wallets support **session signers**: the user grants a
server-held session key scoped authority to sign on their behalf; a
renewals worker then builds the same USDC transfer the client would
have signed and signs it server-side each month.

**Pros**
- Smallest build: reuses every existing transfer/verify path unchanged
  (the tx looks identical to a manual renewal; same ledgers, same
  cross-surface replay guard).
- No on-chain program: nothing new to audit on-chain, no deploy.
- Scoping/revocation managed in Privy's dashboard/API; the user can
  revoke from settings.

**Cons**
- **Custody shift**: the server (via Privy) can now move user funds —
  a server compromise can drain beyond the subscription amount unless
  Privy policy limits are configured tightly (per-tx caps, allowlisted
  destinations). The blast-radius story degrades from "nothing" to
  "whatever the session policy allows".
- Trust concentrates in Privy (their policy engine IS the cap).
- Off-chain authority is invisible on-chain — harder for users to
  verify what they granted.
- Only covers Privy embedded wallets; linked external wallets stay
  prompted.

**Effort**: ~1–2 weeks (session-signer enrollment UI + consent copy,
policy configuration, a renewals worker pass, revocation surface,
failure → fall back to the prompted path).

## Option B — SPL delegate + billing program (monthly pull)

An on-chain subscriptions program: the user runs `approve` once,
delegating a bounded USDC allowance (e.g. 12 × price) to a
subscription PDA; a permissionless/keeper-cranked `pull` instruction
transfers exactly `price` to the creator/treasury split when
`now >= nextChargeAt`, advancing the schedule on-chain.

**Pros**
- **Non-custodial in the meaningful sense**: authority is a bounded,
  on-chain, user-revocable SPL delegation; the program enforces
  amount + cadence + destinations. Server compromise can trigger at
  most the scheduled charge.
- Transparent: users (and auditors) can read the exact standing
  authority on-chain; `revoke` is one instruction from any wallet UI.
- Works for ANY wallet (embedded or external).
- The split (93/7) can be enforced by the program itself — the
  strongest possible legs-sum invariant.

**Cons**
- **Largest build + audit surface**: a new on-chain program (Rust,
  deploy, upgrade authority policy, external audit — the team's own
  pre-mainnet bar), a keeper/cranker, delegate-consumed accounting
  (SPL `approve` overwrites rather than stacks — one delegation per
  mint per wallet, so this program must OWN the user's USDC delegate
  slot or use a dedicated deposit ATA).
- Schedule drift/eviction edge cases (missed cranks, empty balances)
  need on-chain state design.
- Slower to ship; the DEX/escrow audit queue is already deep.

**Effort**: ~4–8 weeks including audit; plus the standing rule that
in-place upgrade paths must be planned up front (Big Red V2 lesson).

## Recommendation

**Stay on prompted renewal now; when auto-renew is prioritized, build
Option B for creator subs first, and treat Option A as a stopgap only
if speed matters more than the custody story.**

Rationale: this codebase's differentiator is that the platform never
custodies user funds and creator money splits at the source — Option B
extends that story (bounded on-chain authority, program-enforced
split); Option A quietly reverses it (server-side signing authority
over user wallets) for a modest build saving, and its blast radius
depends entirely on correctly-configured third-party policy. The
$18/$99 badge tiers renew fine on Stripe for card users — the marginal
value of USDC auto-renew is highest for creator subs, which is exactly
where the program-enforced split pays for its audit.

Interim churn mitigations that need NO new authority (cheap, optional):
multi-month prepay (extend-not-duplicate already stacks periods),
renewal reminders via DM in addition to the bell, and a "renew early"
one-tap from the Membership tab (already shipped).
