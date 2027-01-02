# Ops secrets — where they live and how they fail (P0-7)

Every secret below is read from `process.env` at its point of use. **No secret
is hardcoded anywhere in `src/`, and none has a hardcoded `||`/`??` fallback**
(verified by grep across the whole tree). `.env` is gitignored.

## Inventory

| Variable | Read at | Missing → |
|---|---|---|
| `LIVEKIT_API_KEY` | `src/lib/livekit.ts:25,57`, `src/lib/streams/egress.ts:123`, `src/app/api/livekit/webhook/route.ts:48` | token mint **throws**; room service + egress return `null`; webhook returns 503 |
| `LIVEKIT_API_SECRET` | same four sites | same |
| `LIVEKIT_URL` | `src/lib/livekit.ts:56`, `src/lib/streams/egress.ts:122` | room service + egress return `null` |
| `NEXT_PUBLIC_LIVEKIT_URL` | `src/components/liveroom/hooks/useRoomConnection.ts` | client never mints a token; room stays idle |
| `STRIPE_WEBHOOK_SECRET` | `src/app/api/webhooks/stripe/route.ts:29` | 503 `WEBHOOK_SECRET_NOT_CONFIGURED` + one-shot console error |
| `CRON_SECRET` | `src/lib/cronAuth.ts`, for every route under `src/app/api/**/cron/**` plus `hls-ready` and `ledger/reconcile` | the cron routes fall through to an **admin-user** check, the other two refuse — never open |

All six are present in `.env` on this machine. Fail-closed behavior confirmed
at each site: no code path treats an absent secret as permission.

### Cron guard shape

```ts
const tokens = [process.env.SIGMA_INTERNAL_TOKEN, process.env.CRON_SECRET]
  .filter((t): t is string => !!t);
if (tokens.some((t) => bearerTokenMatches(authHeader, t))) return true;
const me = await getCurrentUser();
return !!me && isAdminUser(me);
```

With both vars unset the token list is empty, `some()` is false, and the route
still requires an authenticated admin. Unset degrades to "admin only", not
"open" — correct.

---

## ⚠️ `STRIPE_WEBHOOK_SECRET` currently holds the wrong secret

`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in `.env` hold the **identical
value**, and it begins `sk_live_` — a live Stripe **API key**, not a webhook
**signing secret**. Signing secrets always begin `whsec_`.

Consequences before this was caught:

1. `stripe.webhooks.constructEvent()` cannot verify a signature with an API
   key, so **every** Stripe delivery threw and returned a generic
   `400 Webhook Error: …` — indistinguishable from a forged request.
2. The route's existing guard only tested for empty / `whsec_` / `xxx`, so an
   `sk_live_…` value passed it and never triggered the diagnostic 503 that
   exists precisely to make this visible.
3. Net effect: **Matrix badge purchases and org subscriptions never activate.**
   The webhook is the only thing that grants entitlement after payment.

The guard now positively requires the `whsec_` prefix, so the misconfiguration
surfaces as the intended 503 with an actionable message instead of a silent
stream of 400s.

### Required action (dashboard, not code)

1. Stripe dashboard → Developers → Webhooks → your endpoint → **Signing
   secret** → reveal, and set that `whsec_…` value as `STRIPE_WEBHOOK_SECRET`
   in `.env` and in the deploy environment. Steps: `docs/stripe-webhook-setup.md`.
2. **Rotate `STRIPE_SECRET_KEY`.** A live key was duplicated into a second
   variable; treat it as having had wider exposure than intended.
3. Redeploy, then send a test event from the dashboard and confirm a `200`.

Until step 1 is done the endpoint answers `503 WEBHOOK_SECRET_NOT_CONFIGURED`
and logs the fix once per process — which is the honest state, not a
regression.

## Rotation log — `SIGMA_INTERNAL_TOKEN`, 2026-08-30

Rotated because the value was among those exposed by `.env.bak-orgs-badges`
(committed in `b4e8700`, since purged from git history — see below). Recorded
by SHA-256 fingerprint; the values themselves are not written down anywhere.

| State | sha256 (first 16) | Length |
| --- | --- | --- |
| **REVOKED** (pre-2026-08-30) | `b9b30344432a99f9` | 49 |
| **ACTIVE** (2026-08-30) | `9f2e31d3bdba80c0` | 48 |

Holders updated in the same pass — local `.env`, plus all four Vercel entries
(`sigma` and `sigma-beta`, each Production + Preview), then both projects
redeployed so the running instances picked it up.

**Why this rotation could not strand a caller.** ⚠️ The original reasoning here
was WRONG and is corrected in place: it claimed "Vercel bakes env at build time,
so a running deployment keeps the old value until it is redeployed — updating
the variable is therefore inert, not a cutover, and the cutover is the redeploy."
That does not hold for SERVER-SIDE variables. Observed 2026-09-16: deployment
`6j0il769w`, never redeployed after `DATABASE_URL` was corrected, recovered on
its own (see docs/KEY-MIGRATION.md §9). Only `NEXT_PUBLIC_*` is build-time, being
inlined into the client bundle. So updating a server-side secret IS the cutover,
it takes effect without a redeploy, and it may land a few minutes later as warm
instances cycle — which means a rotation CAN strand a caller mid-flight and the
overlap window matters. On top of that, every cron route accepts
`SIGMA_INTERNAL_TOKEN` **or**
`CRON_SECRET` (`src/lib/cronAuth.ts`), and `CRON_SECRET` was deliberately
left untouched, so those routes stayed authenticated throughout. The one route
that accepts the internal token alone —
`src/app/api/subscriptions/usdc/payment-failed` — falls back to admin-user auth
and has no automated in-repo caller. The only script reading the variable is
`scripts/publish-hls.ts:37`, which reads local `.env` and so rotated with it.

⚠️ `CRON_SECRET` was NOT rotated in this pass. It was exposed by the same file
and is still the fallback credential on ~14 cron routes; rotating it is a
larger job because `vercel.json`'s cron entries send it as the bearer.

⚠️ The `sigma` project also carries a lowercase `cron_secret` in Production
alongside `CRON_SECRET`. Nothing in `src/` reads it (env lookups are
case-sensitive). It was left in place rather than removed — confirm it is
vestigial before deleting.

## Deploy-environment checklist

Presence in local `.env` says nothing about the deploy env. Confirm in Vercel:

- [ ] `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL`, `NEXT_PUBLIC_LIVEKIT_URL`
- [ ] LiveKit webhook endpoint registered → `/api/livekit/webhook`
- [ ] `EGRESS_S3_*` set (bucket, region, access key, secret, HLS public base) — egress silently no-ops without the full set
- [ ] `STRIPE_WEBHOOK_SECRET` = a `whsec_…` value
- [ ] `CRON_SECRET` set, and `vercel.json` cron entries send it as `Authorization: Bearer`

## On-chain authorities: config vs upgrade (verified 2026-10-06, devnet)

Two DISTINCT roles, and they are not held by the same key everywhere. Read from
chain, not from source: the config PDA's stored `authority` field versus
`solana program show <id>`'s `Authority` (the BPF upgrade authority).

| program | config authority | upgrade authority | separate? |
|---|---|---|---|
| `sigma_marketing` | `EgwwmnCSanfeM8rW1UfNNyTnx2tbnP9dpHcKEdtdNGyP` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` | **yes** |
| `sigma_launchpad` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` | no |
| `sigma_dex` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` | no |

Config PDAs (seed `b"config"`): marketing `2pSsbdPw1AXNRojbvDb465qFJdfSwwwTCbVct8cL2mst`,
launchpad `DhL76oJShmNhB5ehDt39mSFc4kUxdUPiDymnK7YNsrxo`,
dex `CiTkiTmoKZhYbpRnjAneL5ZcmoMkhWiu5UoBTqkhg57i`.
`sigma_gold` seeds its config on `b"gold"` and has no `authority` field;
`sigma_paperhands` and `sigma_bagwork` have no config authority at all — their
privileged callers are seeds-pinned PDAs, not a key.

### `sigma_marketing` is the one that is already separated

Its config authority is the SNAPSHOT key, set by `initialize_config` from
`MARKETING_AUTHORITY_SECRET_KEY`, and the deploy wallet holds no config
authority on it. ⚠️ ROTATING IT IS A COUPLED CHANGE, NOT A ONE-STEP ONE:
`set_authority` takes `AdminConfig`, which is `has_one = authority` + `authority:
Signer`, so the CURRENT authority must sign — the deploy wallet cannot authorise
it. And `PublishSnapshot` carries the SAME `has_one = authority`, so the moment
`config.authority` moves, every `publish_snapshot` fails `Unauthorized` until
`MARKETING_AUTHORITY_SECRET_KEY` is replaced with the new secret. The on-chain
rotation and the env replacement have to land together.

### ⚠️ Where the concentration actually is: launchpad and dex

On both, ONE key is both config authority and upgrade authority. That key can
change money-path config AND replace the bytecode:

- `sigma_launchpad::update_config` — `platform_treasury` (the treasury payout
  address), `graduation_fee_bps`, `paused`. `trade_fee_bps` is pinned by
  `require!(c.trade_fee_bps == TRADE_FEE_BPS)`, so that one cannot drift.
- `sigma_dex::update_config` — `treasury` (the payout address),
  `default_fee_bps`, `paused`. ~~Plus `set_pool_tier`, which flips a graduated
  pool's fee tier.~~ **Not any more (2026-11-15):** the tier is computed on
  every swap from the pool's own reserves, `set_pool_tier` refuses every call
  (`TierIsReserveDerived`, 6034), and the authority has no say in which tier
  a swap pays (`docs/fee-split-pivot-2026-10-11.md` §6.10). True of the
  source on this branch; the DEX on devnet is the older build until it is
  redeployed.

So a compromised deploy wallet could redirect both treasuries and pause both
venues. Separating these is the rotation worth doing; marketing already has the
property. Each is the same coupled shape — whoever signs today must sign the
handover, and anything that signs as that authority afterwards needs the new
secret. Nothing was rotated in this pass: it was an audit, by instruction.

### Upgrade authority rotated off the deploy wallet (2026-10-06, devnet)

The audit above found the concentration on `sigma_launchpad` and `sigma_dex`:
one key held BOTH config and upgrade authority. That is now broken — from the
UPGRADE side, not the config side, and the reason is worth recording.

| program | upgrade authority | config authority |
|---|---|---|
| `sigma_launchpad` | `78YMDpTzUHzR6XkmEM63Dj58vnJCk5bBguU1Zt29LjJo` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` |
| `sigma_dex` | `ECPSLxWhgkyZrWW9fCnwM1vTtQRYt7Z4w1kKEDJgRCVX` | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` |
| `sigma_marketing` | `2hBKiR6…G8Jp` (unchanged) | `EgwwmnCSanfeM8rW1UfNNyTnx2tbnP9dpHcKEdtdNGyP` |
| `sigma_bagwork`, `sigma_gold`, `sigma_paperhands` | `2hBKiR6…G8Jp` (unchanged) | no config authority |

Signatures: launchpad
`5JXBERBEuGQmPk8o3b45QLxCTjUqpBaV1Eow9BTqGNWq1LXoXtWtKPQJY6UZXVWtRwh3j3grnqrgbBCZNKKWk823`,
dex
`44CueNDcyB6hmac5VfACToFW52hg1YG6Xb6cVK5rFWVXNAPRfSXiLvQ4bQMG8zMUPJQYPujKFKkuua8L4aPRqU4D`.
Keys: `~/Desktop/sigma-keypairs-private/sigma-launchpad-keeper.json` and
`sigma-dex-keeper.json`. Each was passed to
`solana program set-upgrade-authority` as a KEYPAIR PATH, not a bare pubkey, so
the incoming authority had to SIGN — which proves the key works before the
handover completes rather than after.

#### ⚠️ Why the UPGRADE half moved and not the config half

NEITHER PROGRAM CAN ROTATE ITS CONFIG AUTHORITY AT ALL. The only write to
`config.authority` in either is inside `initialize_config`
(`sigma-launchpad/src/lib.rs:776`, `sigma-dex/src/lib.rs:626`), an `init`
instruction already consumed. Confirmed against the built IDLs: launchpad's 22
instructions and dex's 9 contain no authority-changing instruction, and
`update_config` takes `platform_treasury, trade_fee_bps, graduation_fee_bps,
paused` / `default_fee_bps, paused, treasury` respectively — no authority
argument. `sigma_marketing` has `set_authority`; these two never got one.
Rotating config therefore needs a NEW INSTRUCTION APPENDED TO BOTH PROGRAMS AND
BOTH REDEPLOYED. It is an append, so §B parity would stay green, and capacity is
there (launchpad 162,552 B spare, dex 198,272 B) — but it is two deploys on
money-path programs, so it was deliberately not done here.

Moving the upgrade authority breaks the same concentration and is arguably the
better half to isolate: bytecode replacement is the more dangerous power, and it
now sits on keys that can be kept offline.

#### ⚠️ Operational consequences — read before the next deploy

1. `solana program deploy` / `anchor deploy` for launchpad or dex now REQUIRES
   `--upgrade-authority <keeper keypair>`. The deploy wallet can no longer
   upgrade either program. A deploy attempt without it fails rather than doing
   something surprising.
2. IF A KEEPER KEY IS LOST, THAT PROGRAM CAN NEVER BE UPGRADED AGAIN. This is
   irreversible and has no recovery path. Both keys are currently UNENCRYPTED on
   the Desktop; `docs/KEY-MIGRATION.md` §4 wants encrypted and off-machine, and
   that now matters more than it did.
3. The deploy wallet is still a critical key: it retains CONFIG authority on
   both programs, which is what can redirect `platform_treasury` / `treasury`,
   move `graduation_fee_bps` / `default_fee_bps`, pause either venue, and flip a
   graduated pool's tier. The concentration is reduced, not eliminated.
4. ⚠️ `docs/KEY-MIGRATION.md:79` still states the upgrade authority is
   `2hBKiR6…G8Jp` "on every one". That is now FALSE for launchpad and dex. It is
   left for the next pass over that document rather than edited blind here.
5. No runtime behaviour changed. The only program code reading
   `program_data.upgrade_authority_address` is the bootstrap constraint on
   `InitializeConfig` in both programs (`sigma-launchpad/src/lib.rs:4295`,
   `sigma-dex/src/lib.rs:1934`), and both configs are already initialised, so
   that gate is spent. Verified rather than assumed.
