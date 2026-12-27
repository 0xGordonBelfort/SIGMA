# MAXX AI and Matrix: the two plans

The founder's decision of 2026-12-20, as changed on 2026-12-25 and 2026-12-27,
recorded for the backend migration. The plan page and its waitlist are built. MAXX AI's checkout
is not live yet; Matrix's is.

## What changed on 2026-12-25

- **Matrix stays, at $18 a month.** It is the personal plan: the green
  checkmark, and the member's own paid subscription on their profile (which is
  what the server already gives it, `canEnableCreatorSubs`).
- **MAXX AI is $49 a month** and has everything Matrix has.
- **Delta badges come with MAXX AI only:** three free, then $20 a month for each
  one after them. They are greyed out for an account without it.
- **Each plan has its own badge.** Matrix has the green checkmark. MAXX AI has a
  black one with a white outline and a white check
  (`src/components/verification/BlackCheck.tsx`), which an account with that
  plan wears in place of the green one.
- **The gold check leaves the plans.** It is kept for "a VC round affiliate
  badge", which the founder means to expand later. Nothing about it is decided
  or built, and an account that has the gold check today keeps it until the
  migration.
- The $99 organization plan and its $9 seats are the two that go.

## What changed on 2026-12-27

A scan in the Vault costs 2,000 Green Diamonds, 1,500 with the Matrix badge and
1,000 with MAXX AI. An account that still has the gold check pays the MAXX AI
price. A Delta badge was not named: it pays what Matrix does, as it did before,
from a figure of its own (`VAULT_COST_BY_TIER` in `src/lib/diamonds/vault.ts`).

The phone's dashboard shows the plans this way (`src/components/rewards/phone/Plans.tsx`
and `Matrix.tsx`). The desktop's storefront, Settings and `/renew` still sell the
older three tiers.

## The plan

MAXX AI, at $49 a month, includes:

- a custom harness for ChatGPT or Grok agentic trading;
- MAXX AI signals on perpetuals, with proprietary confidence scores from
  real-time market data;
- a copilot for live rooms;
- the black checkmark;
- three free Delta badges for team members, with more at $20 a month each from
  the dashboard;
- everything in Matrix.

## What it replaces

- The old $99 organization tier (its gold check) and its $9 Delta seats are
  replaced.
- The lowest price for a scan in the Vault, once the gold check's, is MAXX AI's.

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
