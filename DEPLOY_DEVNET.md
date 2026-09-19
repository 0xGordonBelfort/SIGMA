# DevNet Beta — deploy runbook (Wave 1: on-chain spine)

The one-shot sequence to bring the on-chain spine up on devnet. Everything the
app code needs is already in the repo (Big Red client seam, graduation keeper,
catch-up migration, env template, verification script); this doc is the order
to run it in. Steps 1–6 are the spine; step 7 is the acceptance test.

Prereqs: `solana` CLI, `anchor`, node/npm, a funded devnet wallet, and the
deploy keypairs (backed up at `~/Documents/sigma-deploy-keypairs-backup-*`).

> **⚠️ SUPERSEDED IN PART — key migration 2026-09-13.** Every program id and
> deploy signature in this document belongs to the ORIGINAL programs. The
> upgrade authority (`Hmvhvx…`) and all six deploy keypairs were lost in the
> 2026-09-12 local-state wipe and could not be recovered, so the programs were
> redeployed under NEW ids. This file is deliberately left unedited: it is the
> record of what actually happened on 2026-08-30, and rewriting its ids would
> falsify it. For the current ids, the new key locations and the full old→new
> mapping, see [KEY-MIGRATION.md](docs/KEY-MIGRATION.md). Note also that the
> keypair backup path named above is gone — it synced to iCloud as an empty
> folder.

---

## Market layout — shared between the two launchpads

`sigma-launchpad` and `sigma-launchpad-bigred` both carry a 190-byte `Market`
(`MARKET_LAYOUT_VERSION` 1 in both), so a market written by either reads in the
other and the fork can take the launchpad id without stranding the devnet markets
recorded in §0.

That is a property the build enforces, not a coincidence: the fork's Big Red
config and latch live in a sibling `["bigred_state", mint]` PDA rather than as
fields on `Market`, and `verify-fork-parity` §4e fails if either struct's size
moves. Background, and the option that was rejected, in
**docs/market-layout-migration.md**.

## 0. Deploy log — DEVNET ONLY

### 2026-08-30 — the four audit Anchor fixes went live on devnet

Status: **deployed on devnet** (was "source-only"). Mainnet: still nothing —
no program in this table has ever been deployed to mainnet-beta.

| program | program id | deploy tx | slot | sha256 (first 16) |
|---|---|---|---|---|
| prediction-escrow | `HFdqwhtv6f4wFqWVyjS6Vx933TCvz1y3MXCZPQrLeLq1` | `2roqHwKCBh1LWnpsYwTFAwERunRKZmLogpsavMLJhooB621mEXwvRG1NQnakqjpdBqJTs6aesi4qYgPFpAqCuPFy` | 490287432 | `588952df16de6274` |
| sigma-dex | `yF5dQ4Jh6zYZJG7Nfi6tfQJ1ohvSAqMzG4nXqdfvLfb` | `3tNagVk3frQLos1mqNXt9bmUg1ssR3U7gWcbR9JPJ9WrugGmefs8pQgPhqfdhsd3nGLA5yXwTB3iLgbTsAnFbKqQ` | 490287796 | `6d17273eefe81921` |
| sigma-launchpad | `3oh7iNomCCoDbWnu9HxQxxKFhLduPihVKYnE2PT7C6jN` | `2wGyb5GxwDQCto19qSQ7SaNu8hLK7QRovwFUDCpKG8bpjJMxpcXjuoFFVVXxqZ9YFShYZivCB9Mo3KbGFgAPqz8g` | 490288123 | `0e1028c3f3d2c9f8` |

Upgrade authority on all three: `HmvhvxnusrwAuFUu3CDL2cZfbFedsVWC8v5Y3ta8prbp`
(unchanged by the deploy).

**The unit of deployment is the PROGRAM, not the commit** — three deploys carry
four fixes, and two fixes cannot be shipped separately:

| fix | rides on |
|---|---|
| `72c04d2` escrow USDC fee recipient | prediction-escrow |
| `475c2c1` escrow settle price | prediction-escrow — **cannot** be deployed apart from `72c04d2` |
| `4d2fa8b` `initialize_config` authority | sigma-dex **and** sigma-launchpad (both halves) |
| `a24b2e8` `buy()` clamped-fill price | sigma-launchpad — rides with `4d2fa8b`'s launchpad half |

**Two programs needed `solana program extend` first.** The HEAD binaries
outgrew their allocations (dex 390,744 → needs 451,576; launchpad 439,808 →
needs 495,736); the deploy fails outright without it. Both were extended by
150,000 bytes (additive — it grows the ProgramData account, ~1.04 SOL rent
each). New allocations: dex 540,744, launchpad 589,808.

Verification, all green:
- Dump-and-hash, twice and independently — by hand and via
  `SKIP_BUILD=1 ./scripts/verify-deployed-programs.sh`. All three report
  `✓ MATCHES local build`.
- `scripts/escrow-e2e.ts` on devnet, exit 0 — full lifecycle: create_market →
  YES/NO bets → resolve → claim. `fee_total` 0.004 SOL is exactly 400bps
  platform + 100bps creator on the 0.08 SOL pool.
- `scripts/devnet-smoke.ts` on devnet, exit 0 — create_launch → buy 0.5 SOL
  (treasury took exactly the 130bps fee, 0.0065 SOL) → sell half.

⚠️ **`initialize_config` is NOT covered by either e2e script, and cannot be.**
All three config PDAs already exist and the instruction is `#[account(init)]`,
so it can never succeed again on these deployments — both scripts skip it by
design. It was verified instead by simulating both client shapes against the
newly deployed program:
- old 3-account form → `AccountOwnedByWrongProgram (3007)`, `caused by account:
  program_data` (system_program binds positionally onto the program_data slot);
- fixed 4-account form → clears all account validation and reaches
  `Allocate: account 9dwqCz… already in use`.

That "already in use" is the pass condition here, and it is also why the
`4d2fa8b` authority fix protects only a FRESH deploy: on devnet the configs
were initialized long ago, so there is nothing left to front-run.

⚠️ Not in this deploy: `61YCj5j4wqKVjCxDxtLoDBm6odBjLxawSe12N5iATUzW`
(Big Red V2, own keypair id) matches none of the HEAD builds. It is a separate
program and a separate decision — see the Big Red V2 notes. `3oh7…` is still
running the ORIGINAL launchpad, not the fork.

---

## 1. Verify what's actually deployed (dump-and-hash) — do this FIRST

The assumption about what's live is stale. Find out before touching anything:

```bash
RPC=https://api.devnet.solana.com ./scripts/verify-deployed-programs.sh
```

It dumps the bytecode at each program id, compares to a fresh `anchor build`,
and prints the deploy authority + last-deployed slot. Read its "Next" notes —
they tell you, per program, whether to deploy fresh, upgrade, or leave alone,
and specifically whether `3oh7…` is running the original launchpad or the fork.

---

## 2. Build + deploy the programs from HEAD

```bash
anchor build      # regenerates target/deploy/*.so + target/idl/*.json
```

Deploy each program the verify step flagged as missing/stale, using its backed-up
program keypair so it lands at the expected id. New deploy:

```bash
solana program deploy target/deploy/sigma_dex.so \
  --program-id target/deploy/<sigma_dex-keypair>.json --url devnet
# repeat for sigma_launchpad and prediction_escrow as needed
```

Upgrade in place (same id, requires you hold the upgrade authority):

```bash
solana program deploy target/deploy/<name>.so --program-id <ID> --url devnet
```

**Big Red decision (the in-place V2 upgrade):** deploy `sigma_launchpad_bigred.so`
at the ORIGINAL launchpad id (`3oh7…`) so the DEX's hardcoded launchpad id still
resolves. Do this only when you intend Big Red live — and pair it with the env
flag in step 3. If you're not enabling Big Red yet, deploy the original
`sigma_launchpad.so` and leave the flag unset. Record every resulting id.

---

## 3. Set the environment

All required keys are in `.env.example` (the new "DEVNET BETA" section groups
them by feature with `[REQUIRED]` / `[optional]` flags). The beta-critical set:

| Group | Keys | Why |
|---|---|---|
| Programs | `NEXT_PUBLIC_SIGMA_PROGRAM_ID`, `NEXT_PUBLIC_SIGMA_DEX_PROGRAM_ID`, `NEXT_PUBLIC_PREDICTION_ESCROW_PROGRAM_ID`, `NEXT_PUBLIC_PLATFORM_TREASURY` | must match the ids from step 2 + the on-chain Config |
| RPC | `SOLANA_RPC_URL`, `SOLANA_WS_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL`, `NEXT_PUBLIC_SOLANA_WS_URL`, `NEXT_PUBLIC_SOLANA_NETWORK=devnet` | point everything at devnet (indexer default is **mainnet** — override it) |
| Auth | `NEXT_PUBLIC_PRIVY_APP_ID` | the app is auth-gated; unset = broken login |
| Max AI | `ANTHROPIC_API_KEY` (+ optional `ELEVENLABS_API_KEY`) | unset = canned router shell, not a real co-host |
| Internal | `INTERNAL_API_KEY`, `ALLOWED_ORIGIN`, `CRON_SECRET`, `SIGMA_INTERNAL_TOKEN` | sidecar auth (now fails **closed**) + cron auth |
| Diamonds | `NEXT_PUBLIC_DIAMONDS_*` + `DIAMONDS_DISPENSER_SECRET_KEY` + a **full-RPC** DAS url | real vault + marketplace buy |
| Keeper | `GRADUATION_KEEPER_SECRET_KEY` (funded) | graduate → migrate |
| Big Red | `NEXT_PUBLIC_LAUNCHPAD_BIGRED=1` | **only** if step 2 deployed the fork — flip in lockstep |
| Merch | leave `MERCH_CHECKOUT_ENABLED` unset | checkout stays money-safe (503) |

Also set: `NEXT_PUBLIC_DEMO_MODE=0`, and unset `LAUNCHPAD_FALLBACK_FAKE`,
`SIGMA_DEV_BRIDGE_ROOMS`, `NEXT_PUBLIC_TERMINAL_DATA_SOURCE=mock` (→ `live`).

---

## 4. Database — apply the catch-up migration

Community / CommunityMembership / `Post.feedScore` / `Stream.showTradingViewDefault`
existed only via `db push`; the new migration
`20260703000000_add_communities_and_feed_score` captures them.

- **Existing dev DB** (already `db push`ed — do NOT re-run the SQL): mark it applied.
  ```bash
  npx prisma migrate resolve --applied 20260703000000_add_communities_and_feed_score
  ```
- **Fresh beta DB**: apply the whole history.
  ```bash
  npx prisma migrate deploy
  ```
- **Verify the drift is closed** (with a shadow DB available it prints nothing):
  ```bash
  npx prisma migrate diff --from-migrations ./prisma/migrations \
    --to-schema-datamodel ./prisma/schema.prisma \
    --shadow-database-url "$SHADOW_DATABASE_URL" --script
  ```
  If it prints SQL, replace the migration body with that output (it's authoritative) and re-verify.

---

## 5. Run the sidecars (Vercel can't; they need a persistent host + a signer)

> **Keep them alive across crashes AND reboots:** see **[OPS.md](./OPS.md)** for
> the supervisor (`npm run sidecars`) and the launchd agents
> (`npm run sidecars:install`, survives reboot). The manual commands below are
> the underlying one-shots.

- **Indexer** — writes trades/prices/graduation state; without it the board,
  charts, and portfolio show `$0`. Point it at **devnet** RPC/WS.
  ```bash
  SOLANA_RPC_URL=… SOLANA_WS_URL=… tsx scripts/sigma-indexer.ts
  ```
- **Realtime server** (Max voice + publish tokens) — set `INTERNAL_API_KEY` +
  `ALLOWED_ORIGIN` on both sides (it now fails closed without the key).
  ```bash
  cd server && npm install && npm start
  ```
- **Graduation keeper** — on a schedule (or one-shot). Dry-run first:
  ```bash
  npm run graduate:keeper                 # dry-run: who's eligible
  npm run graduate:keeper -- --execute    # graduate + migrate eligible curves
  ```

---

## 6. Crons

Set `CRON_SECRET`; confirm the platform allows the sub-daily schedules in
`vercel.json` (capture-peaks, callouts/resolve, degen, feed/score,
launchpad/graduate, reconcile-vault). All gate on the bearer secret.

---

## 7. Acceptance smoke test (the whole loop, on devnet)

Create launch → buy up the curve past 85 SOL → keeper graduates + migrates →
pool appears on the DEX → trade on the DEX → community gate admits a holder →
open the live room → run a Vault scan and receive a cNFT. Fix whatever this
surfaces — it's the real Wave 1 exit criteria.

---

## 8. Reference — what shipped for this

| Piece | Where |
|---|---|
| Big Red client seam (optional `big_red_vault`) | `src/lib/solana/programs.ts` (`LAUNCHPAD_BIGRED`, `bigRedVaultKeys`, `deriveBigRedVault`) |
| Graduation keeper | `scripts/graduation-keeper.ts` (`npm run graduate:keeper`) |
| Catch-up migration | `prisma/migrations/20260703000000_add_communities_and_feed_score/` |
| Env template | `.env.example` (DEVNET BETA section) |
| Dump-and-hash verifier | `scripts/verify-deployed-programs.sh` |
