# DevNet Beta SOP — handoff runbook

Written 2026-07-05 at main `5d25ec7` by the outgoing principal-engineer agent.
Audience: the next engineering agent (Opus 4.8). Everything below is verified
against the codebase at that commit — re-verify anything time-sensitive before
acting on it.

---

## 0. Orientation (read first, ~5 min)

- **Repo:** `~/Documents/Claude/Projects/sigma app 1`. Canonical branch: `main`
  (everything merges there via `--no-ff` merge commits; the USER commands each
  merge — build on a `beta/*` branch, verify, report, wait for "merge it").
- **Stack:** Next.js 15 App Router · Prisma + Supabase Postgres · Solana devnet
  (Anchor) · Privy embedded wallets · Stripe (⚠ LIVE key) · LiveKit.
- **Deployed devnet programs (verified, do not redeploy casually):**
  launchpad `FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE`,
  dex `3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg`,
  escrow `5a18DpSiLiHcKUUQYmhau8uGrjLNukeg9dAemK5b7Gtz`.
  Treasury `3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa`. Deploy runbook:
  `DEPLOY_DEVNET.md`. Solana CLI is off-PATH at
  `~/.local/share/solana/install/active_release/bin`.
- **Ground truth for "what's left":** the 210-finding recheck JSON at
  `/private/tmp/claude-501/-Users-maxgains/4db88a8a-4ffa-4d22-adbe-1ac9cfb5db0a/tasks/wxgz2l7fe.output`
  (per-finding evidence; 33 resolved / 31 partial / 146 remaining as of
  `109ba13`; the 11 beta-blockers extracted from it are tracked below —
  7 already cleared). Agent memory dir:
  `~/.claude/projects/-Users-maxgains/memory/` (see `MEMORY.md` index,
  esp. `project_sigma_beta_recheck_2026_07_04.md`).

### Hard house rules (violating these has burned sessions before)
1. **No fake data, ever.** Honest empty/error states. `NEXT_PUBLIC_DEMO_MODE=0`
   is the beta environment; demo fixtures exist but must stay flag-gated.
2. **Frozen nav:** `LeftSidebar.tsx` + `AccountSwitcherFooter.tsx` — no visual/
   layout/behavior changes without an explicit user-directed exception.
3. **Reuse live components/hooks; never re-implement simplified versions.**
   Trades go through `useTokenTrade`/`useSigma`/`useSigmaDex` only.
4. **Serialize `prisma db push`** — never two concurrent pushes; restart the
   dev server after any schema change (stale global Prisma client otherwise).
5. tsc must be green before any commit (`npx tsc --noEmit`; tests/ excluded by
   tsconfig).

### Services that must be running (and how to revive them)
| Service | Check | Revive |
|---|---|---|
| Dev server :3000 | `curl -s localhost:3000` → 200 | `npm run dev` (repo root) |
| Indexer (launchpad + DEX legs) | `ps aux \| grep sigma-indexer` | `NEXT_PUBLIC_SIGMA_PROGRAM_ID=FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID=3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg SOLANA_RPC_URL="https://devnet.helius-rpc.com/?api-key=__HELIUS_API_KEY__" SOLANA_WS_URL="wss://devnet.helius-rpc.com/?api-key=__HELIUS_API_KEY__" npm run indexer` — env MUST be passed explicitly (read at import, before .env loads). `__HELIUS_API_KEY__` is a PLACEHOLDER: take the real value from the untracked `.env` (`SOLANA_RPC_URL`). A live key was committed on this line until 2026-09-29; it is scrubbed forward but remains in git history, so it must be treated as disclosed and rotated at Helius rather than reused. |
| Grinded-mint pool | `GrindedMint` unclaimed count ≥ ~5 | `npx tsx --env-file=.env scripts/grind-sigma-mints.ts --target=10` (run several in parallel; case-insensitive match ≈ minutes per hit) |

---

## 1. P0 — remaining beta blockers (3 of 11 left, in this order)

### 1.1 ✅ DONE (branch beta/wave3-max-truth, 2026-07-05) — Max AI fixtures
Shipped: src/lib/max/platform-data.ts (3 real fetchers, 45s promise-cache,
per-host dedupe) + shared src/lib/points-leaderboard.ts; MOCK_ constants
deleted; degraded-DB state says "can't see the board" (never false-empty).
Follow-ups noted, not blocking: matchFallback's "once I'm wired…" copy is
stale; per-$TICKER lookup is an easy add; matchHowDoI copy unaudited.

### ~~1.1~~ (original) Max AI must stop answering from fixtures
`src/lib/max/router.ts:53/59/65` — `MOCK_LIVE_SPACES`, `MOCK_TRENDING_PRESALES`,
`MOCK_TOP_LEADERBOARD` still feed answers (used ~:219/:239+). All three now have
real sources: live rooms (`prisma.stream` LIVE rows / the streams list route),
trending launches (`/api/terminal/board` or `tokenLaunch` by volume), points
leaderboard (`computePointsForUsers` — see `/leaderboard` page for the cached
pattern). Replace each mock with the real query **or** make Max decline the
topic honestly. Do NOT touch the speech/orb work (that's a later phase, see
`project_sigma_max_vision` memory). Est: 0.5–1 day.

### 1.2 ✅ DONE (branch beta/wave3-pm-gating, 2026-07-05) — prediction-market honesty
Shipped: all 20 markets are paper AMM (0 escrow) so escrow-only gating was
impossible → paper markets now labeled everywhere (isPaperMarket + PaperBadge),
paper bet route returns mode:PAPER + rate-limited + rejects escrow markets. Also
CLOSED real escrow-mirror vulns (client-trusted signature/userWallet/amount →
all chain-derived + verified; betPda-unique dropped, migration APPLIED + client
regenerated). This also satisfies the prediction-market slice of §1.3.

### ~~1.2~~ (original) Prediction-market AMM path takes fake money silently
`/api/prediction-markets/bet` moves no funds and records fabricated USDC volume,
unlabeled; the REAL parimutuel escrow path (`ParimutuelBetSheet`, markets with
`escrowAddress`) runs in parallel. For beta, either (a) gate betting to
escrow-backed markets only, or (b) label AMM markets "paper trading" everywhere
volume/positions render. (a) is cleaner; check how many AMM-only markets exist
before choosing. Also: the escrow mirror still accepts a client-supplied field
it should read on-chain (see recheck money-paths notes). Est: 1 day.

### 1.3 ✅ DONE (branch beta/wave3-rate-limits, 2026-07-05) — social write rate limiting
Shipped: src/lib/rateLimit.ts shared in-memory sliding-window limiter + house
429 helper, applied to posts(create/edit)/comments/like/repost/bookmark/follow/
block (toggles share one action bucket; reads untouched). Prediction bet was
already limited in §1.2. Single-process caveat documented; swap to Redis for
multi-instance deploy.

### ~~1.3~~ (original) Rate limiting on social writes
Zero throttling on posts/comments/likes/reposts/bookmarks. House pattern
already exists in `/api/clips` (20/hr/author). Extract it into a shared helper
(`src/lib/rateLimit.ts` if none exists) and apply to every write route under
`/api/posts/**` + bookmarks. Keep limits generous (this is beta, not prod).
Est: 0.5 day.

### 1.4 ✅ DONE (branch beta/wave3-sidecar-keepalive, 2026-07-05) — sidecar keep-alive
Shipped: scripts/ops/run-sidecars.sh supervisor (npm run sidecars — backoff
restarts, double-start guards, orphan-free teardown) + launchd templates with
npm run sidecars:install for reboot survival (real plists rendered outside the
repo; no secrets in git) + OPS.md. Live-proven: found the indexer already
silently dead and revived both sidecars with slot-cursor catch-up. The
supervisor is RUNNING now; for reboot-proofing run: npm run sidecars:install.

### ~~1.4~~ (original) Sidecar keep-alive
The indexer + Express realtime server die with the terminal. Minimum viable:
pm2 (or launchd plists) for both + a `README-OPS` section; nice-to-have:
Dockerfiles. Without this, trades/graduations silently stop indexing after any
reboot — it WILL bite the beta. Est: 0.5 day.

## 2. P0 — ops items (need the USER; agent cannot complete alone)

### 2.1 Stripe webhook secret (badge purchases currently charge but never activate)
`STRIPE_WEBHOOK_SECRET` in `.env` is a placeholder. The key in use is **sk_live**
— real money. Strongly recommend switching to TEST keys for beta
(`sk_test_...` + re-run `npx tsx --env-file=.env scripts/stripe-setup-badges.ts`
to create test-mode prices, update the three `STRIPE_PRICE_ID_*` lines).
Then either point a Stripe dashboard webhook at
`<public-url>/api/webhooks/stripe` or run `stripe listen --forward-to
localhost:3000/api/webhooks/stripe` and paste the whsec it prints.

### 2.2 Beta environment decision
Currently the "beta" runs on the user's Mac (dev server + sidecars + Supabase
cloud + devnet). If outside testers are invited, decide: keep local + tunnel,
or deploy (Vercel app + a small VM for the two sidecars). `next build` is
compile/type-clean; static generation needs the deploy env vars.

## 3. P1 — should-fix before inviting strangers (not blocking a friendly beta)

1. **Drafts is a silent no-op** — `CreatePostModal.saveDraft()` fakes latency and
   discards content. Build a minimal `PostDraft` model + list, or disable the
   button with honest copy. (Was blocker #6; downgraded — it lies, but nobody
   loses funds.)
2. **Bookmarks + Trending never hydrate Q-cards** (pre-existing; task chip
   already spawned): route both through `shapePosts` instead of hand-shaping.
3. **Notification gaps:** `NotificationType` lacks SUPER_CHAT / TOKEN_BUY /
   MARKET_RESOLVED / POINTS_EARNED / MENTION. TOKEN_BUY is now UNBLOCKED (the
   `DexSwap` table + indexer leg exist — emit on indexed swaps). Enum additions
   need a migration + db push (serialize!).
4. **DecksDrawer (desktop live room):** trade EXECUTION is real but the browse
   list is still `FAKE_PUMPFUN_TOKENS` and it passes no referrer — mirror the
   mobile fix (`fetchSigmaTradableTokens` pattern now exists in
   `MobileLiveLayout.tsx`).
5. **`loadStreamRoomData` pin bridge** still resolves pinned tokens against
   `FAKE_SIGMA_LAUNCHES` — swap to the real by-mint lookup
   (`/api/launchpad/[mint]` route or direct prisma + `serializeForCard`).
6. **KickStyleChat fake chat** is ungated by DEMO_MODE — gate or remove.
7. **Plaintext Supabase refresh tokens** (`LinkedAccount.refreshToken`) —
   encrypt-at-rest or scope down.
8. **Notification fanout** uses unbounded `Promise.all` per follower — chunk it.

## 4. P2 — post-beta tail
The remaining ~130 MEDIUM/LOW recheck items: ESLint config, stale README ($18
sub copy), Float money fields, missing FKs (`Post.streamId`), branch/worktree
pruning, seed-script coverage, `noUncheckedIndexedAccess`, duplicate indexes.
Work from the recheck JSON; don't trust its line numbers blindly — re-grep.

## 5. Working agreements with the user (Max)
- Action-oriented; hates pausing. Build → verify → report → he says "merge".
- Wants REAL data everywhere; flags fake data on sight.
- Big builds: adversarial review before commit (build → tsc gate → review
  lenses → verify findings → fix). He expects the findings count in reports.
- Report style: lead with what shipped, then evidence, then what's left.
- Revenue model (settled): $99 org gold / $9 delta seat / $18 matrix green,
  all with 2× Diamond Points (`src/lib/subscriptionPerks.ts`). The old $18
  ACCESS gate is dead; do not resurrect it.

## 6. Definition of "functional DevNet beta" (acceptance checklist)
- [ ] Signup → Privy wallet → fund (devnet airdrop/faucet) works
- [ ] Create launch (grinded mint claimed) → appears on board via indexer
- [ ] Buy/sell on curve from desktop AND mobile live-room → trades indexed
- [ ] 5-SOL-threshold graduation path proven once more end-to-end (config
      threshold is currently PRODUCTION 85 SOL — lower temporarily via
      update_config exactly like the 2026-07-03 e2e, then restore)
- [ ] Feed: post, quote a real launch (Q-card renders), like/reply/repost
- [ ] DMs incl. group; notifications ring for likes/replies/DMs
- [ ] Streams: go live (audio+video), raise-hand cycle, HLS egress if env set
- [ ] Diamonds: vault scan pays a real devnet cNFT (DIAMONDS_DAS_RPC_URL must
      be a full RPC; CRON_SECRET set for the sweeper)
- [ ] Badges: checkout completes AND badge activates (needs §2.1 first)
- [ ] No fixture data visible anywhere with DEMO_MODE=0
