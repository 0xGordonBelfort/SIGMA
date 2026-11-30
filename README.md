# Σ Sigma

A creator-focused live audio + video platform for the startup, crypto, and tech communities. Up to 4 equal hosts. Live chat. Always on. Black and white.

> **Stack:** Next.js 15 (App Router) · TypeScript · Tailwind · Prisma · PostgreSQL · Supabase Auth + Realtime · LiveKit · AWS S3 · Stripe · Solana · Express (realtime/LiveKit token server)

---

## Project layout

```
.
├── prisma/schema.prisma        # Postgres schema (Users, Streams, Chat, Subs, Affiliates)
├── middleware.ts               # Supabase session refresh + route gating
├── src/
│   ├── app/                    # Next.js 15 App Router
│   │   ├── (auth)/             # /login, /signup
│   │   ├── (app)/              # Authenticated app: feed, streams, profile, settings
│   │   ├── api/                # Route handlers (streams, chat, subs, webhooks…)
│   │   └── auth/callback/      # Supabase OAuth/email callback
│   ├── components/
│   │   ├── ui/                 # Button, Input, Avatar, Card
│   │   ├── stream/             # StreamRoom, HostsGrid, ChatPanel, ModeToggle, ControlBar
│   │   ├── wallet/             # Solana wallet provider + connect button
│   │   ├── nav/                # TopNav
│   │   └── profile/            # AvatarUpload
│   └── lib/                    # prisma, supabase, livekit, s3, stripe, solana, auth, utils
└── server/                     # Standalone Express server for LiveKit tokens + presence
    └── src/
        ├── index.ts
        ├── routes/{livekit,realtime}.ts
        └── middleware/auth.ts
```

## Quick start

```bash
# 1. Install
npm install
cd server && npm install && cd ..

# 2. Configure
cp .env.example .env
cp server/.env.example server/.env
# Fill in Supabase, LiveKit, AWS, Stripe, Solana values

# 3. Database
npx prisma db push          # or: npx prisma migrate dev

# 4. Run
npm run dev:all             # Next.js on :3000, Express on :4000
# (or run them separately: `npm run dev` and `cd server && npm run dev`)
```

## Environment variables

See `.env.example` and `server/.env.example` for the full list. The essentials:

- **`DATABASE_URL`** — Postgres connection string (Supabase / Neon / Railway / local)
- **`NEXT_PUBLIC_SUPABASE_URL`** + **`NEXT_PUBLIC_SUPABASE_ANON_KEY`** + **`SUPABASE_SERVICE_ROLE_KEY`** — Auth + Realtime
- **`LIVEKIT_API_KEY`** / **`LIVEKIT_API_SECRET`** / **`NEXT_PUBLIC_LIVEKIT_URL`** — Live A/V infrastructure
- **`AWS_*`** + **`AWS_S3_BUCKET`** — Profile pictures and media uploads
- **`STRIPE_SECRET_KEY`** / **`STRIPE_PRICE_ID_MONTHLY`** / **`STRIPE_WEBHOOK_SECRET`** — $18/mo card subscriptions
- **`SOLANA_TREASURY_ADDRESS`** + **`NEXT_PUBLIC_USDC_MINT`** — On-chain USDC subscriptions

## How the pieces fit

### Auth

Supabase Auth (cookie sessions via `@supabase/ssr`). On signup, the client calls `/api/me/bootstrap` to set the username and register the affiliate relationship in Postgres.

### Streams + LiveKit

1. User clicks **Go live** → `POST /api/streams { title, mode, goLive: true }` creates a `Stream` row + `StreamHost` slot 0.
2. The room mounts `<StreamRoom>` → `POST /api/streams/[id]/token` mints a LiveKit JWT.
3. Token issuance proxies to the standalone Express server (`server/src/routes/livekit.ts`) when `NEXT_PUBLIC_REALTIME_SERVER_URL` is set, otherwise issues locally.
4. **Hosts** can publish (mic + camera). **Viewers** can only subscribe.
5. Up to **4 equal hosts** in a 2×2 grid (`HostsGrid.tsx`). Slots stay even when empty.
6. Toggle between **video** and **audio** mode at any time (`ModeToggle.tsx`).

### Chat

Backed by Postgres + broadcast over Supabase Realtime channels (`chat:{streamId}`). The Next.js `/api/streams/[id]/chat` endpoint inserts and broadcasts. The client subscribes via `supabase.channel(...).on('broadcast', ...)`.

### Subscriptions ($18/month)

**Stripe path:**
- `POST /api/subscriptions/stripe/checkout` → 303 redirect to Stripe Checkout
- Webhook at `/api/webhooks/stripe` handles `checkout.session.completed`, `invoice.paid`, `customer.subscription.deleted`
- On every `invoice.paid`, an `AffiliatePayout` row is upserted (39% of the invoice amount — net $7 per $18 sub) for the referrer

**Solana path:**
- Frontend uses the wallet adapter to send a USDC transfer of `$18` to `SOLANA_TREASURY_ADDRESS`
- `POST /api/subscriptions/solana/create { signature, walletAddress }` verifies the on-chain transfer (via `verifyUsdcPayment`) and creates a 1-month `Subscription` + `Payment` + `AffiliatePayout`

### Affiliate program (39% revenue share)

- Every user gets a unique `referralCode` on creation
- Signups with `?ref=<code>` register an `Affiliate` row linking referrer ↔ referred
- On every successful subscription payment, an `AffiliatePayout` (39%) is queued in `pending` status
- Run a payout job (off-platform, your choice — Stripe Transfers or a Solana batch payment script) to mark them `paid`

### S3 uploads

`POST /api/upload/avatar { contentType, ext }` → returns a presigned `PUT` URL. The client uploads directly to S3 (no server bandwidth used).

## Deployment

### ⚠️ Two Vercel projects build from this repo — one of them is dead

`sigmasocial/sigma-beta` is the live site, at **https://sigmadex.io** (founder,
2026-11-30; `/api/build-info` there names the commit that is live). Its older
Vercel aliases, `sigma-beta-orcin.vercel.app` and
`sigma-beta-sigmasocial.vercel.app`, serve the same deployment.

`sigmasocial/sigma` is a **known-broken empty shell**. It is still wired to this
repo's `main`, so every push triggers a Production build there and every one of
them fails — the visible history is 100% Error, going back well past
2026-09-23. The cause is that the project has essentially no environment
configured: no Supabase URL/anon key, so the build dies prerendering `/login`
with *"@supabase/ssr: Your project's URL and API key are required"*, plus unset
`NEXT_PUBLIC_SIGMA_PROGRAM_ID`, `NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID`,
`NEXT_PUBLIC_PLATFORM_TREASURY` and `NEXT_PUBLIC_PREDICTION_ADMIN`.

**Nothing is broken in this repo when that project goes red.** Read failures
there as noise, and judge a push by `sigma-beta`.

That is exactly why it is worth fixing rather than tolerating: a channel that
always fails cannot warn you when something real breaks, which is the same
failure mode as an API returning `DB_UNAVAILABLE` at HTTP 200. The permanent
fix is one of two things, and both are Vercel dashboard changes rather than
code — disconnect `sigmasocial/sigma`'s git integration so it stops building,
or configure it properly if it is meant to be a second environment.

### Next.js → Vercel
- Connect repo → set env vars from `.env.example`
- Add `STRIPE_WEBHOOK_SECRET` and configure the Stripe webhook endpoint to `https://your-domain/api/webhooks/stripe`
- Run `prisma generate` is included via the `postinstall` script

### Express realtime server → Railway / Fly / Render
- Long-running process, can't go on Vercel functions
- Deploy the `server/` folder as its own service
- Set `INTERNAL_API_KEY` to a **dedicated random secret** (`openssl rand -hex 32`) — must match the value the Next.js app sends in the `x-internal-key` header. **Do not reuse `SUPABASE_SERVICE_ROLE_KEY`**: it bypasses every row-level-security policy in the database, so using it as a plain HTTP bearer means any proxy log or sidecar compromise yields full database access. The sidecar no longer accepts it as a fallback and logs a loud warning if the two values match.
- Point `NEXT_PUBLIC_REALTIME_SERVER_URL` at the deployed URL

### Database
- Recommended: Supabase Postgres (since you're already using Supabase Auth) or Neon
- Run `npx prisma db push` to apply the schema

### LiveKit
- Sign up at livekit.io, create a project, copy API key + secret + URL
- Or self-host with `livekit-server`

## Roadmap (what's stubbed, ready to extend)

- `/api/webhooks/solana/route.ts` — wire to Helius / QuickNode for indexed payment notifications
- Affiliate payout *execution* — currently records `pending` payouts; add a worker that actually sends Stripe Transfers or Solana USDC transfers
- "Request to join" flow for viewers asking to be promoted to a host slot
- Token gating: NFT-holder verified rooms via Solana

---

Built for the longevity mindset. Always on.
