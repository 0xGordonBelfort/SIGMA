# MAXX AI: the one subscription

The founder's decision of 2026-12-20, recorded for the backend migration. The
plan page and its waitlist are built. Checkout is not live yet.

## The plan

MAXX AI, at $49 a month, becomes Sigma's one subscription. It includes:

- a custom harness for ChatGPT or Grok agentic trading;
- MAXX AI signals on perpetuals, with proprietary confidence scores from
  real-time market data;
- a copilot for live rooms;
- the organizational gold checkmark;
- three free Delta badges for team members, with more at $20 each from the
  dashboard.

## What it replaces

- The Matrix badge is retired.
- The old $18 (Matrix) and $99 (organization gold check) tiers are replaced.
- The vault scan discount is retargeted to the gold checkmark.

## The migration

- 482 surfaces are flagged for the migration pass. The itemised list is kept
  privately.
- Checkout (Stripe) goes live when that migration lands. Until then, the
  current tiers are sold as before.

## Until checkout is live: the waitlist

- `/subscribe?plan=maxx` shows the plan, "Checkout opens soon" and a "Join the
  waitlist" button. Signed-out visitors get a sign-in link that brings them
  back to the page. The tour's MAXX AI slide links here.
- Joining sends `POST /api/subscribe/waitlist` with `{ plan: "maxx", from }`.
  The intent is recorded on the account, with no schema change: the Supabase
  account's `app_metadata.sigma_waitlist.maxx = { at, from }`, written once.
  `GET /api/subscribe/waitlist?plan=maxx` returns `{ joined }`.
- A first join logs one line, `waitlist maxx <userId> <from>` (the app's user
  id), so intent can be counted from the logs. `from` is the entry point:
  `tour` from the tour slide, `direct` when none is given.
- When checkout goes live, the waitlist button becomes the $49 Stripe
  checkout.
