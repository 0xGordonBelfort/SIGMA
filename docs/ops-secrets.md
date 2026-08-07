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
| `CRON_SECRET` | 12 sites under `src/app/api/**/cron/**` plus `hls-ready` | guard falls through to an **admin-user** check — never open |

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

## Deploy-environment checklist

Presence in local `.env` says nothing about the deploy env. Confirm in Vercel:

- [ ] `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL`, `NEXT_PUBLIC_LIVEKIT_URL`
- [ ] LiveKit webhook endpoint registered → `/api/livekit/webhook`
- [ ] `EGRESS_S3_*` set (bucket, region, access key, secret, HLS public base) — egress silently no-ops without the full set
- [ ] `STRIPE_WEBHOOK_SECRET` = a `whsec_…` value
- [ ] `CRON_SECRET` set, and `vercel.json` cron entries send it as `Authorization: Bearer`
