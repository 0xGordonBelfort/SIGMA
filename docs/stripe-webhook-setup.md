# Stripe webhook setup (ops)

The app's Stripe money-to-database bridge is a single webhook route:

```
POST https://<your-app-domain>/api/webhooks/stripe
```

Until the signing secret is configured, that route answers every delivery
with `503 { "error": "WEBHOOK_SECRET_NOT_CONFIGURED" }` and logs one
`[stripe-webhook]` error per server process. **No Stripe-paid subscription
or organization can activate while it's in this state** — checkout still
takes the money, but the database never hears about it.

## 1. Create the endpoint in the Stripe dashboard

1. Stripe Dashboard → **Developers → Webhooks → Add endpoint**
   (make sure you're in the right mode — Test vs Live — matching the
   `STRIPE_SECRET_KEY` the app uses).
2. **Endpoint URL**: `https://<your-app-domain>/api/webhooks/stripe`
3. **Events to send** — select exactly these four (they are what
   `src/lib/stripe-webhook.ts` handles; extra events are ignored but add
   noise and retries):
   - `checkout.session.completed` — binds a fresh subscription
     (org activation, GREEN_MATRIX badge row)
   - `invoice.paid` — records Payment + affiliate payout, rolls the
     billing window forward (this is what keeps badges alive monthly)
   - `customer.subscription.updated` — status downgrades (past_due etc.)
   - `customer.subscription.deleted` — cancellations
4. Click **Add endpoint**.

## 2. Set the signing secret

1. On the new endpoint's page, reveal the **Signing secret**
   (`whsec_…`).
2. Set it as `STRIPE_WEBHOOK_SECRET` wherever the app runs:
   - **Vercel**: Project → Settings → Environment Variables →
     `STRIPE_WEBHOOK_SECRET` = `whsec_…` (Production; add Preview if you
     want test-mode deliveries there too) → **redeploy**.
   - **Local .env**: replace the `whsec_xxxxxxxxxxxx` placeholder.
     Anything containing `xxx` is treated as unconfigured by the route.

## 3. Verify

1. Send a test event from the endpoint's page (**Send test event** →
   `checkout.session.completed`). A `200 { "received": true }` means
   signature verification works. A `503` means the env var didn't reach
   the runtime (wrong environment, or no redeploy).
2. For a local loop, use the Stripe CLI:
   ```sh
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   # prints a whsec_… — put it in .env as STRIPE_WEBHOOK_SECRET, restart dev
   stripe trigger invoice.paid
   ```
3. End-to-end: buy the $18 Matrix tier through the Badges modal with a
   test card (`4242 4242 4242 4242`) and confirm a `Subscription` row
   with `kind: GREEN_MATRIX`, `status: ACTIVE` appears and the badge
   renders next to the username.

## Notes

- Deliveries that failed while the secret was missing can be re-sent
  from the endpoint's **Event deliveries** tab once the secret is set
  (Stripe also auto-retries for up to ~3 days).
- The route only *verifies* here; all event handling lives in
  `src/lib/stripe-webhook.ts` (`processStripeEvent`), which is also
  callable from harnesses with synthetic events — no signature needed
  outside the route.
