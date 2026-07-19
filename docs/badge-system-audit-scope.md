# Badge system — external audit scope (P1–P4)

Prepared for an external security review of the badge/subscription
billing system built on `feat/badge-billing-phase1` (phases 1–4).
Money moves here; read this before the code.

## 1. System invariants (verify these hold, break them if you can)

**Money math**
- `creatorSubSplit(gross)`: `platformFeeCents + creatorNetCents === gross`
  for every gross; fee = floor(gross × 700 / 10000) — rounding dust
  always favors the creator. No surface hardcodes 7%/93%
  (`CREATOR_SUB_PLATFORM_FEE_BPS` in `src/lib/pricing.ts` is the only
  authority).
- Creator-sub checkout legs are quoted server-side and verified
  server-side against the SAME split — a client cannot choose amounts
  or destinations.
- Org quotes: `$99 + $9 × ACTIVE seats` — seats always a
  `status: "ACTIVE"` count (never the unfiltered relation count).
- USD cents → USDC atomic is always `× 10_000` (6 decimals).

**One-of invariants**
- ≤ 1 live (ACTIVE|GRACE_PERIOD) GREEN_MATRIX Subscription per user —
  guarded at checkout (409), enforced at money-bind time
  (`enforceSingleLiveMatrixSub`, oldest row wins).
- ≤ 1 CreatorSubscription row per (subscriber, creator) —
  `@@unique`, renewals EXTEND (never duplicate).
- ONE on-chain USDC signature redeems on EXACTLY ONE surface, ever —
  own-ledger dupe check first (idempotent no-op), then the
  cross-surface probe `usdcSignatureAlreadyUsed`
  (`src/lib/usdcReplay.ts`: Payment.externalId, PAID
  SuperChat.txHash, CreatorSubPayment.txSignature). ⚠️ Known TOCTOU:
  two DIFFERENT surfaces confirming the same signature concurrently
  can both pass the probe (disjoint tables, no cross-table unique) —
  window is milliseconds and requires an over-paying tx valid on both;
  flagged, not fixed (needs a shared signature table).
- Idempotency keys elsewhere: `Payment.externalId` (Stripe invoice id /
  Solana signature), AffiliatePayout deterministic id
  `${paymentId}-affiliate`, BountyHeart `(bountyId,userId,hourBucket)`
  unique.

**Entitlement mirrors (must never diverge)**
- Badges: `src/lib/badges.ts` (GREEN_MATRIX ∨ ACTIVE-org owner ∨
  ACTIVE seat in ACTIVE org).
- 2× Diamond multiplier: `src/lib/subscriptionPerks.ts` — ORG TIERS
  ONLY (Matrix explicitly excluded; locked product decision).
- Bounty posting: `src/lib/bagwork/entitlement.ts` (all three tiers).
- Creator-sub enabling: `canEnableCreatorSubs` (Matrix ∨ Gold; Delta
  excluded).
- Gated-content read: `isSubscriber` (author ∨ ACTIVE|GRACE sub).
- Lapse is PERK-ONLY everywhere: statuses move, `User.frozenAt` is
  never written by billing (admin moderation is its only setter).

**Content gating**
- Every post read path resolves `resolvePostGates`; locked = body
  null + media urls stripped + counts intact. Paths: shapePosts (the
  choke point) + bespoke: trending, bookmarks route AND page, video
  page, users/[username]/profile, posts/[id], posts/[id]/comments,
  notification previews (route + page). Grep marker:
  `resolvePostGates`.
- Live rooms: single enforcement point `POST /api/streams/[id]/token`
  (403 SUBSCRIBER_ONLY; hosts bypass; wallet gates resolve
  embedded+legacy wallets).

## 2. Trust boundaries

- **Client-signed transactions**: the client builds+signs USDC
  transfers from SERVER-quoted params; the server re-derives expected
  amounts at confirm and verifies on-chain (recipient deltas + payer
  signature + payer ∈ the AUTHENTICATED user's registered wallets).
  Nothing client-claimed is trusted beyond the signature string.
- **Hot wallets**: referral payouts (`REFERRAL_PAYOUTS_SECRET_KEY`) —
  blast radius = its USDC float (keep ≈ outstanding pending payouts);
  diamonds dispenser (separate, pre-existing). The treasury key is
  never server-side.
- **Stripe webhook**: `STRIPE_WEBHOOK_SECRET` signature verification;
  unconfigured → hard 503 (never silent). Event ordering/redelivery
  handled by status mapping from live retrieves — never hardcoded
  ACTIVE.
- **Cron auth**: `timingSafeEqual` bearer (SIGMA_INTERNAL_TOKEN /
  CRON_SECRET) + admin fallback.
- **Raw-SQL bridge**: all P1/P3/P4 new-column access is parameterized
  `$queryRawUnsafe` behind information_schema probes
  (`src/lib/pgProbe.ts`) — verify no string interpolation of user
  input (there is none today).

## 3. Known accepted risks / design decisions

1. **Prompted-renewal model** (no auto-renew): USDC subs lapse into a
   24h GRACE (perk kept) → PAST_DUE. Revenue risk, not a security
   risk. See `docs/auto-renew-options.md` for the paths forward.
2. **Migration bridge — RETIRED 2026-07-19**: the coordinated migration
   landed and the raw-SQL bridge was replaced with native Prisma
   access. What remains: one cached table probe (`pgTableExists` →
   `creatorSubsMigrated()`) keeping creator-subs writes at an honest
   503 on fresh un-pushed environments, plus graceful try/catch
   degradation on feed-facing reads.
3. In-memory rate limiters (claims 3/hr, hearts, posts) are
   per-process — a multi-instance deployment weakens them. Move to a
   shared store before scale-out.
4. Claim rows stuck `processing` after an UNKNOWN send outcome need
   the documented manual recovery (`docs/referral-payouts.md`).
5. Org seat Stripe-quantity sync recounts after each write; concurrent
   add/remove can set a transiently stale quantity (self-corrects on
   the next write).
6. Org USDC discount-code leniency at confirm (documented in-route):
   a lapsed code still verifies at its quoted price — deliberate.
7. AffiliatePayout.affiliateId anchors on the buyer's Affiliate row —
   group payout reporting by `payeeId`, never by affiliate row.
8. Admin diamond grants bypass the 2× earn multiplier (explicit
   operator amounts — product exemption, flagged).
9. `GET /api/orgs/[slug]/members` is unauthenticated (member badges
   are public anyway) — pre-existing, review whether to keep.
10. Retroactive 2× on COMPUTED points (points.ts) is documented and
    closed at the redemption boundary (`applyMultiplier: false`);
    STORED diamonds are earn-time only (`src/lib/diamonds/credit.ts`).

## 4. File map for auditors

| Area | Files |
|---|---|
| Pricing / fee math | `src/lib/pricing.ts`, `src/lib/stripe.ts` |
| Stripe rail | `src/app/api/subscriptions/matrix/checkout`, `src/app/api/subscriptions/stripe/checkout`, `src/app/api/webhooks/stripe/route.ts`, `src/lib/stripe-webhook.ts` |
| USDC rails | `src/app/api/subscriptions/solana/create`, `src/app/api/orgs/[slug]/checkout{,/usdc}`, `src/app/api/creator-subs/[username]/checkout`, `src/lib/solana.ts` (verifyUsdcPayment/Transfers), `src/lib/usdcReplay.ts` |
| Lifecycle crons | `src/app/api/subscriptions/cron/{renewals,freeze-overdue}`, `runCreatorSubLifecycle` in `src/lib/creatorSubs.ts`, `vercel.json` |
| Referrals | `src/lib/referral.ts`, `src/lib/referralCore.ts`, `src/lib/purchaseReferral.ts`, `src/app/api/referrals/validate`, `src/app/api/affiliates/claim`, `src/lib/referralPayouts.ts` |
| Entitlements | `src/lib/badges.ts`, `src/lib/subscriptionPerks.ts`, `src/lib/bagwork/entitlement.ts`, `src/lib/creatorSubs.ts` |
| Content gating | `src/lib/posts.ts` + every `resolvePostGates` caller, `src/app/api/streams/[id]/token/route.ts` |
| Stored diamonds | `src/lib/diamonds/credit.ts`, bounty heart route, vault scan, auctions bid/settle |
| Bridge / migration | `src/lib/pgProbe.ts`, `docs/badge-system-migration.md` |

## 5. Pre-mainnet checklist

- [ ] Run the coordinated migration + verify steps; remove the raw-SQL
      bridges (grep `TODO(referral-migration)`, `TODO(badge-migration)`).
- [ ] Configure `STRIPE_WEBHOOK_SECRET` (docs/stripe-webhook-setup.md)
      and test-event verify.
- [ ] Set `CRON_SECRET` in Vercel; observe one full renewals cron run.
- [ ] Create + fund `REFERRAL_PAYOUTS_SECRET_KEY`
      (docs/referral-payouts.md); float ≈ pending payouts; test a
      claim end-to-end on devnet.
- [ ] Confirm `SOLANA_TREASURY_ADDRESS` + `NEXT_PUBLIC_USDC_MINT`
      point at mainnet values; re-run one paid flow per rail (matrix
      USDC, org USDC renew, creator sub, super chat) and verify the
      cross-surface replay guard rejects reuse.
- [ ] Move rate limits to a shared store if deploying multi-instance.
- [ ] Decide the admin-grant multiplier exemption + Delta-seat
      creator-sub question (product).
- [ ] External auditor pass over §1 invariants + the TOCTOU note.
