# Referral payout claims (ops)

`POST /api/affiliates/claim` pays a user's `pending` AffiliatePayout
rows in ONE USDC transfer from a dedicated **referral-payouts hot
wallet** and marks the rows `paid` (with `paidAt` + `externalId` = the
tx signature). The same transfer pays their shares of the trades their
people made (those who joined with their code, not somebody who only paid a
subscription with it): 25% of Sigma's fee on coins that did not launch here, kept on
each order (`CrossChainIntent.quote.referral`, `src/lib/referralTrades.ts`)
with the same three states, `owed → processing → paid`. Those are offered
only where Sigma's own programs run on mainnet; until then they add up and
wait. Minimum claim $10 for the two together; 3 attempts/hour per user. Until the
keypair below is configured, the endpoint answers
`503 { "error": "CLAIMS_NOT_CONFIGURED" }`, and pending balances keep
accruing safely.

## 1. Create + fund the hot wallet

This is a SEPARATE keypair — not the treasury, not the diamonds
dispenser. Blast radius = its float only.

```sh
solana-keygen new --no-bip39-passphrase -o referral-payouts.json
# fund it:
#   • a little SOL for tx fees + claimant-ATA rent (~0.01 is plenty to start)
#   • USDC float ≈ the outstanding pending-payout total (check both:
#     SELECT SUM("amountUsdCents")/100 FROM "AffiliatePayout" WHERE status='pending';
#     SELECT SUM((quote->'referral'->>'microUsd')::bigint)/1000000.0 FROM "CrossChainIntent"
#       WHERE state IN ('FILLED','PARTIAL') AND quote->'referral'->>'state'='owed';)
```

Set the env var (server only, same shape as DIAMONDS_DISPENSER_SECRET_KEY):

```
REFERRAL_PAYOUTS_SECRET_KEY=[12,34,…]   # the JSON byte array from referral-payouts.json
```

⚠️ **Verify the value actually landed** (a 2026-07-19 check found the
key present with an EMPTY value — dotenv also reads only ONE line, so
a multi-line paste silently truncates to nothing). Without printing
the secret:

```sh
grep -c '^REFERRAL_PAYOUTS_SECRET_KEY=\[' .env   # expect 1 — value starts with the JSON array
```

An empty/malformed value makes claims answer `503 CLAIMS_NOT_CONFIGURED`.

Vercel: Settings → Environment Variables → add for Production →
redeploy. Keep the float topped up — an underfunded wallet makes claims
answer `503 PAYOUTS_UNDERFUNDED` (rows stay pending, nothing is lost).

## 2. What a reward goes through

`pending → processing → paid`. The transfer is signed and tried out first, and sent
last. In between, one database transaction takes its rewards and writes the transfer
on each of them (`src/lib/referralClaim.ts`):

- `AffiliatePayout.externalId` = `<signature>@<last block it can be in>` while it is
  `processing`, the signature alone once it is `paid`;
- on a trade, `quote.referral` = `{ …, state: 'processing', tx, till }`, then
  `{ …, state: 'paid', tx, at }`.

Then:

- **Seen on chain** → `paid`.
- **Failed there, or too late to get there** → `pending` again. They can claim
  again at once.
- **Nobody can say yet** (a node that does not answer, a function that was cut
  off) → it stays `processing`. The person's next claim ends it, and so does the
  hourly `/api/subscriptions/cron/renewals` for everybody; `referralClaimsOpen` in
  its answer is how many are left. Neither sends anything.

"Too late" is believed only from a node that is up to date and knows other
transactions of that same minute (`src/lib/solana/askLater.ts`). So a claim that stays
open for hours says something about the node in `NEXT_PUBLIC_SOLANA_RPC_URL`, not about
the claim: it has to keep blocks and transaction history.

**Never set a whole person's `processing` rewards back by hand.** Each belongs to
one transfer, and two claims can be under way at once. There is one kind of row
nothing above can end: an `AffiliatePayout` that is `processing` with an EMPTY
`externalId`, from before transfers were written down (until 2027-01-01). The hourly
job's log says how many there are. Find its transfer among those of the payouts wallet
by the payee's address and the sum of the rows of that claim, and then, for those ids
only:

- it is there →
  `UPDATE "AffiliatePayout" SET status='paid', "paidAt"=now(), "externalId"='<sig>' WHERE id IN (…) AND status='processing' AND "externalId" IS NULL;`
- it is not, more than an hour later →
  `UPDATE "AffiliatePayout" SET status='pending' WHERE id IN (…) AND status='processing' AND "externalId" IS NULL;`

## 3. Notes

- Destination is resolved server-side via `payoutWallet()` — embedded
  Sigma Wallet first, legacy external wallet fallback; users without a
  Solana wallet get `400 NO_PAYOUT_WALLET`.
- Amounts are USD cents paid 1:1 in USDC (cents × 10⁴ atomic units).
- No new tables (schema rule): a future `AffiliateClaim` model can be
  backfilled by grouping paid rows on `externalId`.
