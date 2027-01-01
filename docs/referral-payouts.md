# Referral payout claims (ops)

`POST /api/affiliates/claim` batches a user's `pending` AffiliatePayout
rows into ONE USDC transfer from a dedicated **referral-payouts hot
wallet** and marks the rows `paid` (with `paidAt` + `externalId` = the
tx signature). The same transfer pays their shares of the trades their
people made: 25% of Sigma's fee on coins that did not launch here, kept on
each order (`CrossChainIntent.quote.referral`, `src/lib/referralTrades.ts`)
with the same three states, `owed → processing → paid`. Those are offered
only where Sigma's own programs run on mainnet; until then they add up and
wait. Minimum claim $10 for the two together; 3 attempts/hour per user. Until the
keypair below is configured, the endpoint answers
`503 { "error": "CLAIMS_NOT_CONFIGURED" }` and the Referrals screen
shows "claims opening soon" — pending balances keep accruing safely.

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

## 2. The row lifecycle (and the one manual recovery)

`pending → processing → paid` — the `processing` flip happens in a DB
transaction BEFORE the transfer broadcasts, which is the double-send
guard (a racing claim 409s).

- **Confirmed** → rows `paid`, `externalId` = signature. Done.
- **Provably dead** (blockhash expired / failed on-chain) → rows revert
  to `pending` automatically. User can retry.
- **UNKNOWN outcome** (confirm timeout / RPC drop after broadcast) →
  rows STAY `processing` and the server logs
  `[affiliates/claim] UNKNOWN OUTCOME … verify sig <sig>`. This is
  deliberate: the signed transfer may still land, so an auto-retry could
  pay twice. **Manual recovery:** look the signature up on the explorer.
  - Landed & succeeded →
    `UPDATE "AffiliatePayout" SET status='paid', "paidAt"=now(), "externalId"='<sig>' WHERE status='processing' AND "payeeId"='<user>';`
    `UPDATE "CrossChainIntent" SET quote=jsonb_set(quote,'{referral}',(quote->'referral')||'{"state":"paid","tx":"<sig>"}') WHERE quote->'referral'->>'state'='processing' AND quote->'referral'->>'userId'='<user>';`
  - Dead →
    `UPDATE "AffiliatePayout" SET status='pending' WHERE status='processing' AND "payeeId"='<user>';`
    `UPDATE "CrossChainIntent" SET quote=jsonb_set(quote,'{referral,state}','"owed"') WHERE quote->'referral'->>'state'='processing' AND quote->'referral'->>'userId'='<user>';`

  Both statements, each time: one transfer paid (or did not pay) both kinds.

## 3. Notes

- Destination is resolved server-side via `payoutWallet()` — embedded
  Sigma Wallet first, legacy external wallet fallback; users without a
  Solana wallet get `400 NO_PAYOUT_WALLET`.
- Amounts are USD cents paid 1:1 in USDC (cents × 10⁴ atomic units).
- No new tables (schema rule): a future `AffiliateClaim` model can be
  backfilled by grouping paid rows on `externalId`.
