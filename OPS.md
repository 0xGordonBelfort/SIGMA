# OPS — Sidecar keep-alive

> **PENDING DEPLOY — CREATE2 factory, mined and verified on chain 4663, NEVER DEPLOYED.**
> Salt `0x…0ad5` → expected `0xd6bbbb600953e5778b080773912f695491ec0444`, via Arachnid
> proxy `0x4e59b448…4956C`. Run `npx tsx scripts/evm/deploy-create2-factory.ts --deploy`
> then `--verify=0xd6bbbb600953e5778b080773912f695491ec0444`. 4663 is **mainnet** and the
> deploy needs a funded key — ask the founder first, never deploy unprompted.

> **SOLANA PROGRAM IDS — mapping decided AND DEPLOYED TO DEVNET 2026-09-29.**
> Deploy record with slots, signatures and bytecode hashes: `docs/deploy-vanity-devnet.md`.
> A program address is PER-CLUSTER, so the devnet deploy consumes nothing on mainnet —
> the same four keypairs serve both. Mainnet remains a funding decision.
> Four `…Sigma` keypairs were mined (~595k keys/s, ~3h). They live at
> `~/.config/solana/sigma-vanity/` — **outside the repo, and they stay there**: a program
> keypair IS the upgrade authority. Public keys below are safe anywhere; the files are not.
>
> | program | mainnet id | key file `mainnet-deploy.sh` expects |
> |---|---|---|
> | `sigma_launchpad` | `NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma` | `$KEYS_DIR/sigma_launchpad-mainnet.json` |
> | `sigma_dex` | `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma` | `$KEYS_DIR/sigma_dex-mainnet.json` |
> | `bounty_escrow` | `j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma` | `$KEYS_DIR/bounty_escrow-mainnet.json` |
> | `prediction_escrow` | `j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma` | `$KEYS_DIR/prediction_escrow-mainnet.json` |
> | `diamonds_settlement` | **generated at deploy, NON-VANITY, by explicit choice** | — |
>
> Devnet: all four live and their Configs initialized (launchpad slot 505688204,
> dex 505688256, bounty 505688313, prediction 505688369), each deployed with
> `--max-len = .so + 250,000` so the next growing upgrade does not stall.
>
> `KEYS_DIR` defaults to `~/.sigma-keys/mainnet` (currently EMPTY — nothing is staged).
> **The filename IS the mapping**: step 4 reuses a key that is present and refuses when one
> is not. Diamonds ships in this wave on a generated id and needs the opt-in, by name:
>
> ```
> ALLOW_GENERATED_KEYS="diamonds_settlement" CONFIRM=DEPLOY-MAINNET ./scripts/mainnet-deploy.sh
> ```
>
> Five programs need ids and four were mined; `diamonds_settlement` is the odd one out
> because it is the only program in a separate Anchor workspace. That is a DECISION, not a
> shortfall — the repo puts it in this wave (mainnet-deploy.sh line 3, its own `DIAMONDS_WS`
> and `anchor build`), and deferring it would be a new decision.
>
> **Nothing is staged, funded or deployed. Ask the founder before any mainnet action.**

> **DONE — Solana S1+S3, one pass, three commits on `feat/solana-launch-guards`.**
> `ca922b15` the layout + open gate, `d9de3f2d` the decaying snipe fee, and the
> client/mirror slice on top. `Market` gained `created_at` and `trading_starts_at`
> (8+190 → 8+206); buy, sell, buy_v2 and sell_v2 all refuse before the open; the
> fee is anchored to `trading_starts_at` and re-derived on a clamped fill so it
> follows the CHARGE, not the SEND. The advisory whitelist route now MIRRORS the
> chain, `/api/launchpad/metadata` stamps `launchOpensAt` from the chain's figure,
> and the creator's timer reaches `create_launch` as `delay_seconds`.
>
> ⚠️ **A LIVE BREAK WAS FOUND AND FIXED IN THAT LAST SLICE, NOT BY A GATE.**
> `buildCreateLaunchInstruction` still emitted 41 bytes — disc(8) + mode(1) +
> root(32) — against a program wanting 45 after `delay_seconds: u32` was
> appended, so every Solana launch from the web client would have failed borsh
> deserialisation. `verify-client-ordinals` compared ACCOUNTS and never ARGS; it
> does both now (§2c, 28 builders, 23 of them exact) and was falsified against the
> pre-fix encoder. Nothing was deployed, so nothing was live-broken.
>
> **Still open on this branch:** nothing blocking. The scale round
> (`QUOTE_DECIMALS_SUPPORTED`) stays deferred and sequenced by founder decision.

Sigma has **two long-running sidecars** that index chain activity and serve
realtime. If either dies (crash *or* machine reboot), it stays dead silently and
**trades / graduations stop indexing**. This doc gives you two ways to keep them
alive.

| Sidecar | Command | What dies without it |
| --- | --- | --- |
| **indexer** | `npm run indexer` (`tsx scripts/sigma-indexer.ts`) | launchpad + DEX event indexing — trades, graduations, referral attribution stop landing in the DB |
| **realtime** | `cd server && npm run dev` (or build + `npm start`) — listens on `:${PORT:-4000}` | LiveKit rooms, Max-bot voice, realtime channels |

### Env / secrets — how they flow

- **indexer** reads `process.env` **directly (no dotenv)** and reads the program
  ids **at import time**, so env MUST exist *before* the process starts. Its
  default RPC is **mainnet**, so `SOLANA_RPC_URL` / `SOLANA_WS_URL` (Helius
  devnet) must be set or it will point at the wrong chain / fail its program-id
  guard. Required: `NEXT_PUBLIC_SIGMA_PROGRAM_ID`,
  `NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID`, `SOLANA_RPC_URL`, `SOLANA_WS_URL`
  (+ `DATABASE_URL` / `DIRECT_URL` for Prisma). Source: **repo-root `.env`**.
- **realtime** does `import "dotenv/config"` from **its own cwd**, so it loads
  **`server/.env`** (its own `PORT` / `LIVEKIT_*` / `SUPABASE_*` /
  `ELEVENLABS_*`). It does **not** need the root `.env`. Always run it with
  `cwd = server/`.

Secrets are *designed* not to live in git: committed files use
`__PLACEHOLDER__` tokens or source the untracked `.env` at runtime. Rendered
plists (with real values) are written to `~/Library/LaunchAgents/` —
**outside** the repo — and `logs/` + `ops/launchd/*.plist` are gitignored.

> ⚠️ **THIS PARAGRAPH USED TO CLAIM "Secrets never live in git", AND THAT WAS
> FALSE FOR 17 DAYS.** A live Helius API key sat in plaintext in
> `DEVNET_BETA_SOP.md:48` — inside a copy-pasteable "revive the indexer"
> command, in the file most likely to be read by someone new — from `8aeb6226`
> (2026-09-12) until it was scrubbed on 2026-09-29. A flat assurance in prose is
> what stopped anyone from looking, which is the more expensive half of the
> mistake.
>
> The design is now **enforced rather than asserted**:
> `npm run verify:secrets` (`scripts/verify-no-committed-secrets.mjs`, in
> `verify:all`) sweeps every tracked text file and fails on any credential
> literal, with findings printed redacted so the scanner cannot itself become
> the leak.
>
> **That gate keeps credentials out of FUTURE commits and nothing more.** The
> Helius key remains in git history and in every clone taken before the scrub,
> so it must be treated as disclosed and rotated at Helius. History was
> deliberately NOT rewritten — that changes every commit hash from 8aeb6226
> onward and breaks all clones and worktrees, while still not un-leaking
> anything.

---

## Path A — Supervisor (foreground, session / always-on Mac)

Zero-dependency bash supervisor. Sources root `.env`, exports the two
`NEXT_PUBLIC_SIGMA_*` ids explicitly, then runs **both** sidecars each in its own
crash-restart loop.

```bash
npm run sidecars        # foreground; Ctrl-C stops BOTH cleanly
```

- **Restart / backoff:** each sidecar restarts on exit with capped exponential
  backoff `1s → 2s → 4s → … → 30s cap`; a **healthy run > 60s resets** the delay
  back to 1s.
- **Double-start guard:** skips the indexer if `pgrep -f scripts/sigma-indexer.ts`
  finds one already running; skips realtime if `:4000` is already `LISTEN`ing.
- **Clean shutdown:** traps SIGINT/SIGTERM and kills both children (no orphans).
- **Logs:** `logs/indexer.log`, `logs/realtime.log` (timestamped).

```bash
tail -f logs/indexer.log logs/realtime.log   # watch
```

Use this for a dev session or a Mac you leave on. It does **not** survive reboot
— for that use Path B.

---

## Path B — launchd (survives reboot — the real fix)

Installs two user LaunchAgents with `RunAtLoad=true` + `KeepAlive=true`
(auto-restart on crash) + `ThrottleInterval=10` (no fork-bomb). They start at
login and restart on crash forever.

```bash
npm run sidecars:install     # fills templates from .env → ~/Library/LaunchAgents/, loads them
npm run sidecars:uninstall   # bootout + removes the plists
```

`install` is **idempotent** (re-run to refresh): it bootout-then-bootstraps.
Real plists land in `~/Library/LaunchAgents/com.sigma.{indexer,realtime}.plist`
(mode 600, outside the repo). Logs still go to `logs/`.

**Check / stop:**

```bash
launchctl print gui/$(id -u)/com.sigma.indexer  | grep -E 'state|pid'
launchctl print gui/$(id -u)/com.sigma.realtime | grep -E 'state|pid'
launchctl kickstart -k gui/$(id -u)/com.sigma.indexer   # force-restart one
```

> The launchd realtime agent runs `npm run dev` (tsx watch) as specified for
> devnet. For a production host, swap its `ProgramArguments` to build once
> (`npm run build`) then `npm start` (`node dist/index.js`) — edit the template
> and re-run `sidecars:install`.

---

## Health checks

```bash
npm run sidecars:status      # pgrep indexer + lsof :4000 + last log lines
pgrep -fl scripts/sigma-indexer.ts
lsof -nP -iTCP:4000 -sTCP:LISTEN
tail -n 40 logs/indexer.log logs/realtime.log
```

## Caveats

- **One instance each.** Run **only ONE** indexer and **ONE** realtime per host.
  Duplicate indexers double-process every event — DB upserts are idempotent so
  it's *wasteful, not corrupting* — and two realtimes fight over `:4000`. Do not
  run Path A and Path B at the same time. The supervisor's guards + launchd's
  single-label model each enforce this within their own path.
- **Linux / VM deploy.** launchd is macOS-only. On a Linux server, adapt the
  supervisor to **systemd** (a unit with `Restart=always`,
  `RestartSec`, `EnvironmentFile=/path/.env`, `WorkingDirectory`) or **pm2**
  (`pm2 start npm --name sigma-indexer -- run indexer`, `pm2 save`,
  `pm2 startup`). Same env rules: inject the indexer's env at process start;
  run realtime with `cwd=server/` so its dotenv finds `server/.env`.

## ⛔ OPEN INFRA ITEM — nothing alerts on `openUnverified`, and it is the only signal

**Status: NOT fixed in code, and deliberately not half-built.** The code side is
done and gated; the missing half is monitoring, which is infrastructure.

`NEXT_PUBLIC_SIGMA_PROGRAM_ID` is resolved at MODULE scope in
`src/lib/solana/programs.ts`. Unset or wrong, it falls back to a sentinel,
`deriveSigmaMarket` derives every PDA under `PublicKey.default`, and the chain
read in `/api/launchpad/whitelist/check` finds nothing. The route then answers
`allowed: true` with **`openUnverified: true`** — correct behaviour, because the
program is the arbiter and failing closed would disable the buy button across
every launch during any RPC blip. But it means **the creator's launch timer is
silently unenforced on every UI surface**, and that flag is the only trace.

This is measured, not theorised: the first run of `scripts/devnet-read-mirror.ts`
returned `openUnverified: true` for markets that demonstrably existed, because
the var is absent from the repo-root `.env`.

**What is already covered:**
- `verify:robinhood-nft` pins that the route emits the flag AND derives it from
  the chain read (`openUnverified: !open.verified`), so it cannot become a
  hardcoded `false`.
- `npm run verify:env` answers the "set but WRONG" half properly — it asserts the
  value is present and not a Vercel `[SENSITIVE]` redaction, that a program
  account **exists** at that id, that it is **executable**, and that the id is not
  one of the stranded 2026-09-12 ids. It needs an RPC, so it sits OUTSIDE
  `verify:all` by design. **Run it against the pulled production env before any
  flag flip**, not after.

**What is missing, and is infra:** nothing consumes `openUnverified`. There is no
counter, no log alert, no dashboard. The fix is an alert on that field appearing
`true` in responses from that route — a rate above ~0 means the program id is
misconfigured or the RPC is down, and in either case the timer is not being
enforced. Adding a bigger retry or a longer timeout would be worse than useless:
it would read as a fix while changing nothing about the silence.

Interim mitigation that needs no code: keep `NEXT_PUBLIC_SIGMA_PROGRAM_ID` set in
every Vercel environment (it is currently absent from one of the three pulled
env files) and re-run `npm run verify:env` after any change to it.

---

## ⛔ OPEN INFRA ITEM — no aggregate spend ceiling on the paid AI routes

**Status: NOT fixed in code, and deliberately not half-built.** Recorded here so
it is visible to whoever runs the platform, not just to whoever reads
`src/lib/rateLimit.ts`.

Three routes bill a third party per call:

| route | cap today | billed to |
|---|---|---|
| `/api/max/chat` | 20 / 5 min / user | Anthropic |
| `/api/streams/[id]/max-stage-chat` | 8 / 60s / user | Anthropic |
| `/api/max/speak` | 30 / 5 min / user | ElevenLabs |

Every one of those caps lives in a **per-process `Map`**. On Vercel each lambda
instance keeps its own heap, so the effective ceiling is
`cap × instance_count` — and instances multiply *precisely* under the
concurrent load an abuser generates. The caps are also **per-user**, and sign-up
is self-serve, so a pool of accounts multiplies it again. There is no
platform-wide budget gate anywhere.

**What this is not:** it is not a hole in authentication (all three require a
session) and not a data-integrity risk. It is an unbounded *cost* exposure.

**The fix is infrastructure, not code:** a shared counter (Redis/Upstash, or
Vercel KV) behind `rateLimit()`, plus a platform-wide daily spend ceiling that
fails closed when breached. Adding a bigger in-process number would be worse
than useless — it would read as a fix while changing nothing about the multiple.

Interim mitigations that need no code: set hard monthly spend caps in the
Anthropic and ElevenLabs dashboards, and alert on them.

---

## solvencyBlock aggregates the whole journal on every money request (index owed)

`solvencyBlock()` runs inline in front of **both** money exits —
`POST /api/withdrawals` and `POST /api/intents/quote` — and it reads two SQL
views, `LedgerTrialBalance` and `LedgerBalanceDrift`.

Only ONE of them grows with journal volume, and it is worth being precise
because the wrong half is the tempting one to optimise:

- `LedgerTrialBalance` scans **`LedgerAccount`**, not `LedgerEntry`
  (003-ledger.sql). Its row count is bounded by users x kinds x chains. It is
  not the problem.
- `LedgerBalanceDrift` joins each account against a `SUM` over **`LedgerEntry`**,
  the append-only journal, which only ever grows. That is the curve.

**Why it is not urgent today:** the table is small, and the check is two
queries rather than an RPC round-trip — which is exactly why the custody check
was deliberately left *out* of `solvencyBlock` (an RPC outage must not stop
payouts). Nothing here is wrong; it is a curve, not a defect.

**Why it is worth writing down:** the failure mode at scale is a *halt*, not a
slowdown. If the aggregation gets slow enough to time out, `solvencyBlock`
throws, and the two exits refuse with `LEDGER_UNHEALTHY` — the safe direction,
but a full outage of withdrawals and cross-chain buys triggered by table size
alone, with no code change to blame.

**The fix is a migration, which this pass could not apply.** Note that
`LedgerEntry (accountId, createdAt)` already exists (004-multichain-tables.sql),
so the grouping key is indexed and this is not a sequential scan — but the drift
view sums
`CASE WHEN "direction" = 'DEBIT' THEN "amountMicroUsd" ELSE -"amountMicroUsd" END`,
so an index-only scan needs **`direction` and `amountMicroUsd` in the index**,
e.g. `LedgerEntry (accountId) INCLUDE (direction, amountMicroUsd)`. The real
answer at scale is not an index at all but an incrementally-maintained drift
check — the journal is append-only, so a per-account running total can be kept
rather than re-summed on every money request.
Until then, watch the p99 of both money endpoints, and treat a rising floor on
them as this item rather than as an application regression.
