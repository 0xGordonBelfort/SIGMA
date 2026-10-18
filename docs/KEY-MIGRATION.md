# Key migration — 2026-09-13

Record of the Solana key migration forced by the 2026-09-12 local-state wipe.
This file is the single source of truth for what was lost, what replaced it, and
where every key now lives. It contains **public keys, signatures and file paths
only** — no secret material.

Status: **COMPLETE.** All eleven steps done. Six programs redeployed to devnet
under new IDs, bytecode verified on-chain against local builds.

---

## 1. What was lost

The wipe destroyed local-only files that were never in git (`.gitignore` excludes
`.env*`, `.secrets/`, `target/`). Confirmed unrecoverable after an exhaustive
search of git (all 63 branches, 1,819 commits, 0 unreachable objects), the local
disk (Spotlight), and iCloud Drive:

| Lost | Was at | Consequence |
|---|---|---|
| Upgrade authority `HmvhvxnusrwAuFUu3CDL2cZfbFedsVWC8v5Y3ta8prbp` | `~/.config/solana/id.json` | **Terminal.** The six ORIGINAL devnet programs can never be upgraded. Holds 207.53 devnet SOL, permanently inaccessible. Last signed 2026-09-06. |
| Six program deploy keypairs | `target/deploy/*-keypair.json` | Cannot redeploy at the original program IDs. |
| Diamonds treasury + dispenser | `<old repo>/.secrets/diamonds-*-devnet.json` | Referenced by **8** scripts via a hardcoded absolute path (fixed in Step 4). |

**Why it could not be recovered.** The repo never stored secrets: `.gitignore`
has excluded `.env`, `.env.*`, `*.env`, `.secrets/` and `target/` since line 11,
and an all-refs blob scan found zero real secret files in any commit. The one
historical leak (`.env.bak-orgs-badges`, commit `b4e8700`) was purged from
history and its `SIGMA_INTERNAL_TOKEN` rotated — see `docs/ops-secrets.md`.

The old project tree survived in iCloud at
`~/Library/Mobile Documents/com~apple~CloudDocs/Documents/Claude/Projects/sigma app 1/`,
but its `.secrets/` and `sigma-deploy-keypairs-backup-2026-07-01/` folders synced
as **empty shells**. Only `.env` and `server/.env` were recovered there, and both
are stale (June-era, 30 vars, no Privy/Anthropic/keeper/program-ID values).

Vercel could not supply them either: every variable in both projects is type
`Secret` / value `Hidden`, which is **write-only by design** — not readable by
the CLI or the dashboard.

**Cost of the migration:** every program's state lives in PDAs derived from its
program ID, so all prior on-chain state is stranded — **31 accounts holding
8.73 SOL** across the six original programs.

---

## 2. What replaced it

### Deployer / fee payer / upgrade authority

| | |
|---|---|
| Address | `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` |
| File | `~/.config/solana/id.json` (mode `600`), backed up to `~/.sigma-keys/deploy-wallet-id.json` |
| Origin | Recovered by the operator from a Phantom wallet, 2026-09-13 |
| Role | Deploy signer, fee payer, and **upgrade authority for all six live programs** |

### Generated keys — `~/.sigma-keys/` (dir `700`, files `600`)

Generated 2026-09-13 with `solana-keygen new --no-bip39-passphrase --silent`.

| File | Purpose |
|---|---|
| `deploy-wallet-id.json` | Backup copy of `~/.config/solana/id.json` — the upgrade authority |
| `prediction_escrow-keypair.json` | Deploy keypair — prediction markets escrow |
| `bounty_escrow-keypair.json` | Deploy keypair — Bag Work bounty escrow |
| `sigma_dex-keypair.json` | Deploy keypair — Sigma DEX (AMM, graduation target) |
| `sigma_dex_testonly-keypair.json` | **Byte-identical copy of `sigma_dex-keypair.json`** — same sha256, same pubkey `3bEepHPctbuJ…`. ⚠️ **ORPHANED 2026-09-21:** the crate it belonged to was deleted in Phase C. No key material is at stake (the file it copies remains), but a keypair whose name says "testonly" and whose bytes load at the LIVE DEX address is a foot-gun with no remaining purpose. Delete it from `~/.sigma-keys/` at your convenience; the repo's copy under `target/deploy/` is already gone. |
| `sigma_launchpad-keypair.json` | Deploy keypair — bonding-curve launchpad |
| `sigma_launchpad_bigred-keypair.json` | Deploy keypair — Big Red V2 launchpad fork. ⚠️ **ORPHANED 2026-09-21:** the fork crate was deleted in Phase C and Big Red now ships inside `sigma_launchpad`. Unlike the testonly copy above this is a UNIQUE key (`Ax1eYH4pVkvv…`). ⚠️ **CORRECTED 2026-09-22: it IS deployed — on DEVNET.** This row previously said "never deployed to any cluster"; that is true of mainnet only. `solana program show` returns 644,376 bytes at slot 497860224, upgrade authority `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp`, holding ~3.27 devnet SOL of rent — the deploy recorded in the §Program ID map above, which this row contradicted. It is an ORPHAN running retired fork bytecode: nothing addresses that id, since the client and every gate use `Fzxqunrgot…`. **Keep the key backed up, do not delete it** — it is the only key that can upgrade or `solana program close` that deployment, and closing it is the only way to reclaim the 3.27 SOL. Closing is irreversible and has not been done. |
| `diamonds_settlement-keypair.json` | Deploy keypair — diamonds settlement (separate Anchor workspace) |
| `diamonds-treasury-devnet.json` | Diamonds fee/proceeds recipient |
| `diamonds-dispenser-devnet.json` | Server-side hot wallet delivering won cNFTs |

### Program ID map — old → new, with deploy proof

All six deployed to **devnet** on 2026-09-13, upgrade authority
`2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp` on every one.

> ⚠️ **"ON EVERY ONE" IS A STATEMENT ABOUT THIS 2026-09-13 DEPLOY, NOT ABOUT
> CURRENT STATE, AND IT IS NO LONGER TRUE OF THE LIVE PROGRAMS.** On 2026-10-06
> the upgrade authority was rotated off the deploy wallet for two of them:
>
> | program | upgrade authority (now) | config authority (now) |
> |---|---|---|
> | `sigma_launchpad` `NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma` | `78YMDpTzUHzR6XkmEM63Dj58vnJCk5bBguU1Zt29LjJo` | `2hBKiR6…G8Jp` |
> | `sigma_dex` `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma` | `ECPSLxWhgkyZrWW9fCnwM1vTtQRYt7Z4w1kKEDJgRCVX` | `2hBKiR6…G8Jp` |
>
> `sigma_marketing`, `sigma_bagwork`, `sigma_gold` and `sigma_paperhands` keep
> `2hBKiR6…G8Jp` as upgrade authority. Config authority is unchanged everywhere —
> `2hBKiR6…G8Jp` on launchpad and dex, `EgwwmnCSanfeM8rW1UfNNyTnx2tbnP9dpHcKEdtdNGyP`
> on marketing. **Deploying launchpad or dex now requires
> `--upgrade-authority <keeper keypair>`**; the deploy wallet can no longer
> upgrade either. See `docs/ops-secrets.md` for the signatures, the key paths,
> and why the upgrade half moved rather than the config half.
>
> ⚠️ AND NOTE WHICH PROGRAMS THIS TABLE IS ABOUT. The IDs below are the
> 2026-09-13 set, since superseded by the vanity-id switch: its `sigma_launchpad`
> row is `Fzxqunrgot…`, which is the key now filed as
> `sigma_launchpad_v1-keypair.json`, and its `sigma_dex` row is `3bEepHPctbuJ…`,
> which is the TEST-ONLY twin today. Neither current id appears anywhere in this
> document. Read the table as a migration record, not as a map of what is live.

| Program | Old ID (stranded) | New ID | Slot | sha256 (on-chain == local) |
|---|---|---|---|---|
| `diamonds_settlement` | `6Af1mEmPca8H9btArdYHhqsnaQSpbLVkLSX37h9g5xRT` | `7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J` | 497853560 | `ea181414987dc4a5…` |
| `sigma_dex` | `yF5dQ4Jh6zYZJG7Nfi6tfQJ1ohvSAqMzG4nXqdfvLfb` | `3bEepHPctbuJzytTwpj9HMdzNKcLrxTLneQ9BWfH2aMg` | 497855189 | `6bbb8f70b3ba302f…` |
| `bounty_escrow` | `Darz1GtwmhviyFZ1d6iDn97Yj3QhdFmdC4jBu1GtEyK2` | `4vfxMzoTuaADDZB7yzVVNWh9ZdF5EJB1QNWJS4itD4BD` | 497856274 | `3e1af1b6e02c508c…` |
| `prediction_escrow` | `HFdqwhtv6f4wFqWVyjS6Vx933TCvz1y3MXCZPQrLeLq1` | `5a18DpSiLiHcKUUQYmhau8uGrjLNukeg9dAemK5b7Gtz` | 497857450 | `aad1fe0bc9f24e25…` |
| `sigma_launchpad` | `3oh7iNomCCoDbWnu9HxQxxKFhLduPihVKYnE2PT7C6jN` | `FzxqunrgotJxH1dwi61Kxnv6eg89ZARyM1TYjiVa52dE` | 497858572 | `1f5ff76252a386cf…` |
| `sigma_launchpad_bigred` | `61YCj5j4wqKVjCxDxtLoDBm6odBjLxawSe12N5iATUzW` | `Ax1eYH4pVkvv27wVWJd3UWvHZ1Bazd35QoGmrd7UDxYC` | 497860224 | `6407b067453a7c21…` |
| `sigma_dex_testonly` | `yF5dQ4Jh…` (shared) | `3bEepHPctbuJ…` (shared) | — | never deployed, by design |

### Deploy signatures

```
diamonds_settlement     628AY1ken9q891VRS2NXJ6yL1zmvBN7KjFygZXyTJRThRD6GHVQZF2AU9Kzbeq42ff5mfWHrt5z62mirf266T4ke
sigma_dex               4DUZkkfNUhCGCWiEiA82SGi2XcPExB76qHbCmRZuE2etzYrA8m7t4oJZ18pq2Tk6Z6uo1e6bQmS32YUZwdjU8NJv
bounty_escrow           5CYoEzXHCEikaF7sVpKNaY9fTM4vPf6wQSGXCuEnoZEAtA2wy9jKi97p8p5CsKswhpZ6QrPG7FHcSGfHtsaz5RuB
prediction_escrow       AdnLWLpiwksPME9BqUKQ5fc8x18Y5aLwkki8pt5NrFPAS7G87M9kHs8dasuK2Z88vdzFBHzZcbbRjuiDBqDgd3n
sigma_launchpad         2JwtQWybN3RRi3tdxt6NcNq88gQf4TJdG2ChmUnvo136V8ZSw9bvyEDwPtr6Xsm2UMj366iKAXhpM8dcmfDh3Kxy
sigma_launchpad_bigred  3xhR8N2FKQKzJK4h64nqdqikRB3tPiSsxeqMP4nByCnrnMYt7B1btF225nW5csvbvF49FxfZm6ggLQC76C3aKuLE
```

### Support addresses

| Role | Old | New |
|---|---|---|
| Diamonds treasury | `62A2G4cXpUvoTPaxSyPNnNouMGuR3T7mDVz5tu1uGPEf` | `3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa` |
| Diamonds dispenser | (key lost, address unrecorded) | `BGuoTuhxZ3rJS4S8UpApAKTnfKh4chodMex5BuoFBtLD` |

**Cost:** 27.423562899 → 15.279421685 SOL = **12.144 SOL** spent on rent for six
programs (~1.55 SOL under the 13.698 estimate, because the diamonds rent came
from a recovered buffer).

---

## 3. ⚠️ `--max-len` did not take effect — first upgrade needs `extend`

Every deploy passed `--max-len` at the `.so` size **+10% headroom**. The loader
ignored it: on-chain programdata capacity equals the payload **exactly** on all
six (e.g. `sigma_launchpad_bigred` 644,376 B allocated for a 644,376 B binary).

**Consequence:** the first upgrade of any program whose binary grows by even one
byte will fail. Run `solana program extend <PROGRAM_ID> <ADDITIONAL_BYTES>`
first. This is recorded in each `contractRegistry.ts` note as well.

---

## 4. ⚠️ Back these up off-machine

The keys were generated with `--no-bip39-passphrase --silent`, so **no seed
phrase exists for any of them**. The JSON files in `~/.sigma-keys/` are the only
copies, and that directory is outside the repo and outside iCloud — nothing backs
it up automatically.

`~/.sigma-keys/deploy-wallet-id.json` is a copy of the upgrade authority for all
six live programs. **If `~/.sigma-keys/` is lost, this migration repeats.**

Copy the whole directory to durable, encrypted, off-machine storage before any
production repoint.

---

## 5. Files changed (51 tracked + 2 new)

`git diff --stat` at completion: **51 files, +243 / −146**, plus two untracked
additions (`docs/KEY-MIGRATION.md`, `prisma/sql/2026-09-13-tester-programme-tables.sql`).

**Rust — `declare_id!` and cross-program pins (9):**
`programs/{bounty-escrow,prediction-escrow,sigma-dex,sigma-dex-testonly,sigma-launchpad,sigma-launchpad-bigred}/src/lib.rs`,
`programs/sigma-dex/src/constants.rs` (LAUNCHPAD_PROGRAM_ID → new launchpad),
`programs/sigma-dex-testonly/src/constants.rs` (→ new bigred),
`src/lib/diamonds/onchain/program/programs/diamonds-settlement/src/lib.rs`.

**Anchor / Cargo config (4):** both `Anchor.toml` (program IDs +
`[toolchain] solana_version = "4.0.0"`), both `Cargo.toml`
(`[workspace.metadata.solana] tools-version = "v1.57"`).

**Client (9):** `src/lib/escrow/programs.ts`, `src/lib/diamonds/onchain/settlement.ts`,
`src/lib/tokens/contractRegistry.ts`, `src/lib/solana/programIds.ts`,
`src/lib/bagwork/escrow.ts`, `src/lib/predictions/duration.ts`,
`src/components/feed/creators/panelLayout.ts`, plus committed IDLs
`src/lib/bagwork/bounty_escrow.json` and `src/lib/escrow/prediction_escrow.json`.

**Scripts (17):** the 8 diamonds scripts repointed from `.secrets/` to
`~/.sigma-keys/`, `mintTestCollection.ts`, the sidecar/ops defaults, smoke and
verify scripts.

**Docs (6):** this file, `DEPLOY_DEVNET.md` (superseded banner),
`DEVNET_BETA_SOP.md`, `BOUNTY_ESCROW_SPEC.md`, `THREAT_MODEL.md`,
diamonds `README.md`.

**Database (2):** `prisma/schema.prisma` (9 additive edits — see §7),
`prisma/sql/2026-09-13-tester-programme-tables.sql`.

### Deliberately NOT changed

- **`DEPLOY_DEVNET.md`, `docs/closeout/*.json`, `src/app/audit/findings.ts`** —
  historical/audit records of what happened on 2026-08-30. Rewriting their IDs
  would falsify the record. `DEPLOY_DEVNET.md` carries a superseded banner
  pointing here instead.
- **The four hand-managed DB objects** (§7).

---

## 6. The IDL trap — `sigma_dex.json` — **CLOSED 2026-09-21 (Phase C)**

> ⚠️ This section described a live hazard from 2026-09-13 to 2026-09-21. The
> hazard is gone, and the workaround below it is no longer needed. It is kept
> because the trap is easy to recreate and this is the only record of its shape.

**What it was.** `sigma-dex-testonly` declared `#[program] pub mod sigma_dex` —
the same module name as the real crate. Anchor names the IDL after the MODULE,
not the crate, so **every `anchor build` overwrote `target/idl/sigma_dex.json`
with the test-only twin's IDL**, which was missing `initialize_config`'s
`program_data` account (the upgrade-authority gate) and embedded bigred's ID as
a PDA seed. `scripts/devnet-smoke.ts:84` and `scripts/launchpad-e2e.ts:66` read
that file against the **real** DEX, so a routine build silently swapped the
interface they validated against.

**Why it is closed.** Phase C merged Big Red into `sigma-launchpad` and deleted
both `programs/sigma-launchpad-bigred` and `programs/sigma-dex-testonly`. Only
one crate now declares `pub mod sigma_dex`, so `anchor build` emits the real
IDL and there is nothing to regenerate afterwards. The on-disk file was verified
correct at closure: description "Sigma DEX — own constant-product AMM", and
`initialize_config` listing `config, payer, program_data, system_program`.

**The generalisation, which still applies.** Two crates that share a `#[program]`
module name share one IDL path, and the last build wins. If a duplicate crate is
ever reintroduced — for any reason — give it a distinct module name, or it will
quietly overwrite its twin's IDL again. `scripts/mainnet-deploy.sh` keeps both
dead crate names in `FORBIDDEN` as a guard against exactly that recreation.

If you ever need the manual regeneration again:

```bash
anchor idl build -p sigma_dex --skip-lint -o target/idl/sigma_dex.json -t target/types/sigma_dex.ts
```

Still true, unrelated to the trap: **workspace-root `cargo build-sbf` produces an empty 896-byte
`sigma_dex.so`** because the launchpads depend on sigma-dex with the `cpi`
feature, which implies `no-entrypoint`. Always build via `anchor build`, which
builds each program separately.

---

## 7. Database — `prisma db push` is RETIRED on this database

`_prisma_migrations` does not exist, so `prisma migrate deploy` would replay 36
migrations against a database that already has 96 tables. And `db push` is
permanently unsafe here: four objects are invisible to Prisma and it wants to
**drop** all four on every diff.

| Object | Where it lives | Why Prisma can't express it |
|---|---|---|
| `LedgerEntry_drift_covering_idx` | `prisma/sql/2026-08-30-indexes.sql:77` | `INCLUDE (direction, amountMicroUsd)` — covering indexes |
| `TokenLaunch_board_trending_idx` | `prisma/sql/2026-08-30-indexes.sql:42` | `NULLS LAST` placement |
| `GeneratedItem_collectionId_index_idx` | `prisma/sql/2026-08-31-render-jobs.sql` | hand-managed |
| `Withdrawal_userId_fkey` | `prisma/sql/006-withdrawals.sql:135` | `ON DELETE RESTRICT`, deliberately undeclared |

**All schema changes go through new files in `prisma/sql/`, applied with
`prisma db execute`.** Never `prisma db push`, never `--accept-data-loss`.

Step 6 added three tables this way
(`prisma/sql/2026-09-13-tester-programme-tables.sql`: `TesterWhitelist`,
`TesterFunding`, `TesterReport` + 7 indexes, 5 FKs, 2 enums), taking the database
from 93 to **96 base tables + 3 views**.

Step 6 also reconciled `schema.prisma` to reality with 9 additive edits: three
`PredictionMarket` columns (`challengeEndsAt`, `proposerAddress`,
`disputerAddress`), two `PredictionStatus` enum values (`PROPOSED`, `DISPUTED` —
live in the DB but recorded in no migration), one `@@index`, and five
`@default(now())`. That took `migrate diff` from **9 destructive statements to
4** — the irreducible four above.

---

## 8. Recovery procedure

If this machine is lost again:

1. **Clone the repo.** It contains no secrets — by design.
2. **Restore `~/.sigma-keys/`** from the off-machine backup (§4). Without it,
   the six programs are permanently un-upgradeable and the migration repeats.
3. `cp ~/.sigma-keys/deploy-wallet-id.json ~/.config/solana/id.json && chmod 600 ~/.config/solana/id.json`
4. **Restore `.env`** — `DATABASE_URL` and `DIRECT_URL` from the Supabase
   dashboard (Project Settings → Database). **`DIRECT_URL` must be the session
   pooler** `aws-1-us-east-1.pooler.supabase.com:5432` with user
   `postgres.<ref>` — the direct host `db.<ref>.supabase.co` is **IPv6-only** and
   unreachable on IPv4. Everything else comes from the provider dashboards;
   Vercel's copies are write-only `Secret` type and cannot be read back.
5. **Toolchain**: Anchor 0.31.1 via avm, Solana 4.0.0
   (`agave-install init 4.0.0`), platform-tools v1.57 (pinned in `Cargo.toml`).
   Note `cargo-build-sbf --version` reports its *bundled* v1.53 — that is
   expected; the `Cargo.toml` pin is what selects v1.57.
6. `anchor build`, then regenerate the DEX IDL (§6).
7. Verify: `SKIP_BUILD=1 RPC=<devnet> ./scripts/verify-deployed-programs.sh`

### Toolchain trap worth knowing

`anchor` on PATH is **avm's proxy**. With no project pin it maps anchor-lang
0.31.1 → Solana 2.1.0 and switches the global active release mid-build, which
breaks the edition2024 dep tree. Both `Anchor.toml` files now pin
`[toolchain] solana_version = "4.0.0"` to prevent it.

### Deploy trap worth knowing

`solana program deploy` uploads in hundreds of chunked writes. If it fails
partway it leaves a **buffer account** holding ~1.7 SOL and prints a 12-word
recovery phrase. That buffer is resumable:

```bash
solana program write-buffer <so> --buffer <buffer-keypair> --use-rpc --max-sign-attempts 100
solana program deploy --buffer <buffer-keypair> --program-id <program-keypair> --use-rpc
```

The CLI derives buffer keypairs from the **raw BIP39 seed, no derivation path**
(not `m/44'/501'/0'/0'`). `solana-keygen recover` needs a TTY and will fail in a
non-interactive shell. Recover in-process instead:
`pbkdf2Sync(phrase, "mnemonic", 2048, 64, "sha512")` → first 32 bytes →
`nacl.sign.keyPair.fromSeed`.

---

## 9. Still outstanding

### ✅ Resolved 2026-09-13 — configs initialized, programs proven to execute

**The finding.** After the Vercel cutover, every `Config` PDA
(`seeds = [b"config"]`) on the six NEW program ids returned `AccountNotFound`.
`initialize_config` had never been run against them. Until it was, every
instruction taking `config` — the launchpad's `create_launch` / `buy` / `sell`,
the DEX, both escrows, diamonds settlement — would fail its
`seeds = [CONFIG_SEED], bump = config.bump` constraint, and `requireTreasury()`
would throw. This was NOT caused by the cutover; it had been true since deploy.

It was verified rather than assumed: the same CLI, RPC and seed against the OLD
ids returned an initialized config for all five (launchpad `EvQYaB5ewTTKe4…` 134
bytes, prediction `9dwqCzG8Djcswh…` 142, dex `BMNGhKvX1FU3zG…` 84, diamonds
`AksbHvdUJwFge1…` 84, bagwork `CnnYFLDMZaPHri…` 42), ruling out a bad
derivation. Seed confirmed at source: `pub const CONFIG_SEED: &[u8] = b"config"`
in `programs/sigma-launchpad/src/constants.rs:6` and
`programs/sigma-dex/src/constants.rs:5`, matching the four TS clients
(`bagwork/escrow.ts:113`, `escrow/programs.ts:82`,
`diamonds/onchain/settlement.ts:62`, `solana/programs.ts:228`).

**The fix.** Founder decision 2026-09-13: `3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa`
as platform treasury across launchpad / DEX / diamonds (the old `62A2G4cX…` has
no surviving key, so fees there would be unspendable), the deploy wallet as
prediction-escrow's `platform_wallet`, and the full smoke runs for functional
proof. All signed by the upgrade authority `2hBKiR6R…` (`~/.config/solana/id.json`).

| Program | Config PDA | State | Init via |
|---|---|---|---|
| `sigma_launchpad` | `93XVTNoTUR491H…` | ✅ init | `scripts/devnet-smoke.ts` |
| `sigma_dex` | `BWCdh7HaEkeozE…` | ✅ init | `scripts/devnet-smoke.ts` |
| `bounty_escrow` | `2a3S52FdYCCd2X…` | ✅ init | `scripts/init-bounty-escrow-config.mjs` (NEW) |
| `prediction_escrow` | `5NTketh8tzxUn4…` | ✅ init | `scripts/escrow-e2e.ts` |
| `diamonds_settlement` | `AxZjRGcaLJ6xMX…` | ✅ init | `…/program/scripts/init-config.mjs` |
| `launchpad_bigred` | `ABF7YZSEZQS7D3…` | ∅ skipped | deliberate — `NEXT_PUBLIC_LAUNCHPAD_BIGRED` stays unset |

Init signatures (launchpad + dex were initialized inside devnet-smoke, which does
not print their signatures):

- diamonds `4KmCxCfBxcV4xiVaaVXBDqnGhhH9qPnjM6dsZwLRv669Y6pCTCXahCDbLPXi3ciAUenKUebJ9DoALnD9pXmQn5xD`
- bounty `4pEQBxw8o75xREdYjNGMB5pfMEsUcj7pp953zXwnkQfEDEQuvECrrNxpg1h6i6ccMbDoGQ9dfxFkU1WYddzgMrqS`
- prediction `4ZdYAwrNNF4s6jVcHN3QTX599zHyUenffacQy8VxCkQrrW99qt1Wm5ky2tTZDy1piahTpsSkUKffJok2SFDqVvMq`

**Verified on-chain after init.** Launchpad: authority `2hBKiR6R…`, treasury
`3ZjdGtX…`, trade 130 / grad 0, `graduation_sol_threshold` 85000000000 —
identical to the old production config, so the curve was reproduced, not
silently changed. DEX: same authority/treasury, `default_fee_bps` 100.
Prediction-escrow matched the old baseline on EVERY field: 400 / 100,
create_fee 100000000, min_bet 10000000, min_bet_usdc 5000000, usdc_mint
`4zMMC9srt…` (devnet). Bounty: authority only, 42 bytes. Diamonds: treasury
`3ZjdGtX…`, fee 1000.

**Functional proof, not just configuration.** Launchpad ran
create_launch → buy 0.5 SOL → sell half (market
`BoYXMDH8HsN2phthW7EqvnUjVskb732cpdz7Nc6qWvJv`). Prediction-escrow ran
create_market → 0.05 YES / 0.03 NO → resolve YES → winner claim (market
`4XKPw6PtcMyxctPuLtjZNA5aCyDzadTZaEX95sTXfMGf`); `fee_total` 4000000 lamports is
exactly 500 bps of the 0.08 SOL pool. Cost: 15.279421685 → 13.675569299 SOL
(**1.604 SOL**), plus disposable devnet test state (`launch_count` 1,
`market_count` 1).

> ⚠️ **`scripts/devnet-smoke.ts:184` carries a FALSE assertion.** It checks
> `treasury received the 130bps fee` via a balance delta on the treasury wallet
> and reports `✗ FAIL`. The program is right and the assertion is wrong: only the
> creator's leg is paid in real time; the referral + treasury legs accrue in
> `Market.protocol_fee_reserve` and are released at graduation (`lib.rs:152-154`,
> and the split is `TRADE_FEE_BPS 130 = creator 50 + referral 10 + LP 20 +
> treasury 50`). Also note **devnet-smoke exits 0 even when it prints `✗ FAIL`** —
> its `ok()` helper never sets `exitCode`, so the exit status is NOT a safe
> success signal. Read the output.

**`scripts/init-bounty-escrow-config.mjs` is new** because bounty-escrow was the
only program with no init path (its client exports create/approve/redeem/refund/
close but no init builder). Its `InitializeConfig` takes FIVE accounts —
`config, payer, program, program_data, system_program` — one more than the
launchpad and DEX, because it proves the programdata address via the `program`
account. The script reads the account order and discriminator out of
`target/idl/bounty_escrow.json` and asserts them, checks the payer really is the
upgrade authority, is idempotent, and simulates before sending (`DRY_RUN=1`
stops after simulation).

### Done 2026-09-13 — `sigma-beta` production cut over

`NEXT_PUBLIC_SIGMA_PROGRAM_ID`, `…SIGMA_DEX…`, `…BAGWORK_ESCROW…` and
`…PREDICTION_ESCROW…` were removed and re-added at the new ids;
`NEXT_PUBLIC_DIAMONDS_SETTLEMENT_PROGRAM_ID` was added (it had never been set).
Re-pull confirmed all five byte-exact — 1 added, 5 changed, 67 unchanged, nothing
removed. Redeployed as `sigma-beta-k4djvp4c9`, now holding the
`sigma-beta-orcin.vercel.app` alias. `vercel redeploy` was used rather than
`vercel --prod` so the existing source snapshot was rebuilt against the new env
and no uncommitted work shipped.

> ## ⛔ THAT DEPLOYMENT IS BROKEN — and this section used to imply otherwise
>
> **`sigma-beta-k4djvp4c9` has been unable to authenticate to its database since
> the moment it was created, and is still the live production deployment.**
> Verified from Vercel runtime logs 2026-09-15: `Authentication failed against
> database server at aws-1-us-east-1.pooler.supabase.com, the provided database
> credentials for postgres are not valid`, across `/api/auctions/cron/close`,
> `/api/alerts/cron/evaluate`, `/api/feed/cron/score` and
> `/api/market-tokens/cron/sync`. Supabase's breaker is also open:
> `FATAL: (ECIRCUITBREAKER) too many authentication failures, new connections
> are temporarily blocked`. It tripped on RATE, not duration — first auth
> failure 07:41:09.363Z, first ECIRCUITBREAKER 07:45:35.229Z — 266s later, on
> day one — and it has been opening and closing ever since. There is NO
> accumulated multi-day penalty to wait out.
>
> Reproduce it yourself; `vercel logs` reaches back days, and `--follow` is what
> pins you to a live tail:
>
> ```
> npx vercel logs --project sigma-beta --scope sigmasocial \
>   --since 2026-09-13T07:38:00Z --until 2026-09-13T07:48:00Z --limit 3000 --json
> ```
>
> Sort the records by timestamp before reading them — the stream is not
> chronological, and taking the first record in the file rather than the
> earliest by time yields a breaker that precedes its own cause.
>
> **Scope, precisely:** public pages still render (`/` and `/login` 200,
> `/leaderboard` 307 to login). The outage is API routes and DB-backed crons.
> Eleven distinct cron routes are failing, not the handful first recorded here:
> `alerts/evaluate`, `auctions/close`, `bagwork/reopen`, `callouts/resolve`,
> `diamonds/reconcile-vault`, `feed/score`, `launchpad/degen`,
> `market-tokens/sync`, `streams/capture-peaks`,
> `subscriptions/freeze-overdue`, and `creator-subs/renewals`.
>
> **Some of those crons report SUCCESS while failing — and HTTP status is
> decoupled from log level, so no single alerting strategy catches them all.**
> Three distinct shapes, measured:
>
> | route | HTTP | level | caught by |
> |---|---|---|---|
> | `market-tokens/cron/sync` | **200** | `error` | log-level alerting only |
> | `creator-subs/cron/renewals` | (not observed) | **`info`** | neither, if its status is also 2xx |
> | the other nine | 500 | `error` | both — these are the honest ones |
>
> `market-tokens/cron/sync` is fully verified: 235 records at HTTP 200 with a DB
> auth failure in the payload. `creator-subs/cron/renewals` was observed logging
> at `info` with a DB failure 60 times in a separate window where it did not
> also expose a status code, so its 2xx is reported by a peer session and not
> reproduced here.
>
> This is why a two-day outage produced no alert. Worth fixing independently of
> the credential: a cron that cannot reach the database must not return 2xx, and
> must not log at `info`. Do not read anything into the occasional `status 0`
> records — those are incomplete request rows, not a fourth failure mode.
>
> **Cause is NOT the program-id cutover.** Failures begin 2026-09-13T07:41:09Z;
> sampled requests before that returned 200. The program-id swap happened later
> the same day and is unrelated — it only inherited an already-broken credential.
>
> An earlier revision asserted `DATABASE_URL` "was changed at 07:34Z" and that
> the 07:35 redeploy picked up the new value. That was inference from the failure
> onset, not evidence of a write, and it is not supported: no reachable source
> records when the value actually changed. What IS established is the onset time
> and the fact that the credential in Vercel stopped matching the database.
>
> **Why this section did not say so.** The cutover was verified by scanning the
> shipped bundle for inlined program ids and confirming the network constant.
> That check passed and is still accurate. It simply never asked whether the
> resulting deployment was HEALTHY. Bundle green, runtime down. A cutover is not
> verified by proving the right bytes shipped; it is verified by proving the
> thing still works.
>
> **ROOT CAUSE: the PASSWORD, not the username.** An earlier revision of this
> section claimed the stored credential used a bare `postgres` username against
> the pooler host. **That was wrong, and the reasoning behind it was wrong.** It
> was inferred from the error text `credentials for \`postgres\` are not valid`.
>
> That inference does not hold. Supabase pooler usernames are
> `postgres.<project-ref>`, but the underlying Postgres ROLE is plain `postgres`
> — the `.<ref>` suffix is routing metadata the pooler consumes. Postgres
> reports the ROLE in the error. Disproved by direct experiment: connecting with
> a KNOWN-CORRECT `postgres.<ref>` username and a deliberately wrong password
> returns that identical message. So the error text says NOTHING about the
> username, and every "bare postgres" count taken from it was an artifact.
>
> What the error does mean, once the username is excluded, is that the password
> did not match. The `.env` on the founder's machine authenticates and executes
> against the same host; the copy in Vercel did not.
>
> A second wrong turn worth recording: `vercel env ls`'s age column is
> **created**, not **updated**. It read "38d" for `DATABASE_URL` while the
> dashboard correctly showed "Updated Sep 13". The column was calibrated against
> five variables that had been `rm`+`add`-ed — which creates a new record and
> resets `created` — and that calibration was then wrongly generalised to
> in-place dashboard edits, which do not. Trust the dashboard's Updated column,
> or `rm`+`add` if you need the CLI to reflect a write.
>
> **The fix, applied 2026-09-16.** The working value was not hiding in the
> Supabase dashboard — it was already on the founder's machine in `~/SIGMA/.env`,
> proven live by a read-only `SELECT 1` through `DIRECT_URL` that connected and
> executed. `DATABASE_URL` and `DIRECT_URL` in **sigma-beta → Production** were
> re-synced from that file with the founder's explicit go-ahead (`rm` + `add`,
> piped, never displayed). Production was then redeployed — **which turned out
> to be unnecessary.**
>
> ⚠️ **A SERVER-SIDE ENV CHANGE DOES NOT REQUIRE A REDEPLOY.** An earlier
> revision of this section claimed Vercel bakes env vars at BUILD time and a
> value change is "inert until a new build". That is wrong for server-side
> variables, and it cost four pointless redeploys during this outage.
>
> Observed directly: deployment `6j0il769w`, which was NEVER redeployed after the
> credential was corrected, went from DB-auth failures to clean 200s on its own
> at 21:05:35Z. A build that is never rebuilt cannot pick up a new value if
> values are baked at build time.
>
> What IS build-time is `NEXT_PUBLIC_*`, which Next.js inlines into the client
> bundle — that is why the program-id cutover genuinely did need a redeploy.
> `DATABASE_URL` is server-side and does not. The exact mechanism (runtime
> injection vs. propagation to lambdas on cold start) is NOT verified here; what
> is established is that no redeploy was required, and that a change can take a
> few minutes to appear as warm instances cycle.
>
> Four earlier redeploys failed for a different reason: each faithfully rebuilt
> with the same non-matching password. A redeploy fixes nothing until the value
> itself changes — and once it changes, no redeploy is needed.
>
> ⚠️ **A passing probe can mislead.** Testing `DATABASE_URL` (port 6543) with
> Prisma returns `prepared statement "s0" already exists`. That is NOT an auth
> failure — it means the connection AUTHENTICATED and reached the database, and
> is the normal PgBouncer transaction-pooler behaviour without `pgbouncer=true`.
> Test credentials through `DIRECT_URL` (5432) instead, where a clean
> `SELECT 1` is unambiguous.

Confirmed in the shipped bundle: the launchpad id inlines as the devnet argument
to `pickProgramId`, the old `3oh7…` is gone, and the network constant folds to
`let s="devnet",r="mainnet-beta"===s`. That last one matters — `pickProgramId`
reads ONLY `*_MAINNET` on mainnet and no `_MAINNET` var is set, so a mainnet
build would have switched every program OFF. The other four ids were NOT observed
directly: 69 of 73 routes are auth-gated (`307 → /login`) and the `*-preview`
routes are dev-only, so their chunks are unreachable anonymously.

`NEXT_PUBLIC_SIGMA_PREDICTIONS_PROGRAM_ID` is deliberately still unset — it maps
to no deployed program, and `isPredictionsConfigured()` also requires
`NEXT_PUBLIC_PREDICTION_ADMIN`, which is likewise unset. A two-variable item, not
one.

The five re-added vars are Vercel type **Config** (readable) where the originals
were **Secret** (write-only). Founder decision 2026-09-13: leave it — program ids
are public by construction, since `NEXT_PUBLIC_*` is inlined into client JS.

### Still open

- **`~/.sigma-keys/` → off-machine backup.** Not done. Blocks any production repoint.
- **The `sigma` project is NOT a mirror of `sigma-beta`.** Its production env has
  ~16 real vars against beta's 52, **zero** program ids, and essentially no
  `NEXT_PUBLIC_` surface. Provisioning it is not a swap — establish what it
  actually serves first.
- **On-chain treasury: DECIDED.** `config.platform_treasury` is
  `3ZjdGtXAhygDtqgkK21bbbScjV7QRGsEGJifM298ukDa` on the launchpad, the DEX and
  diamonds as of 2026-09-13. Reversible via each program's `update_config` if the
  platform and diamonds treasuries should later be split apart — `3ZjdGtX…` is
  `diamonds-treasury-devnet.json`, so the two roles currently share one wallet.
- **`NEXT_PUBLIC_PLATFORM_TREASURY` still holds the old `62A2G4cX…` in Vercel**,
  now diverging from what the chain says. VERIFIED — it is inlined verbatim in the
  shipped `sigma-beta` bundle. Low blast radius: it feeds only the
  `isSigmaConfigured()` gate (a non-null check, so a stale-but-valid pubkey still
  passes) and `src/lib/treasury/report.ts:415`, which means **the treasury report
  reports against a wallet the platform no longer uses**. Trade fees are unaffected
  — `requireTreasury()` reads `config.platform_treasury` off the chain.
- **⚠️ `SOLANA_TREASURY_ADDRESS` is a LIVE PAYMENT DESTINATION and its value is
  unverified.** Unlike the above it is server-side, never inlined, and Vercel
  returns it as `[SENSITIVE]` — so its current value could not be read, and the
  earlier claim that it "holds the old treasury" is inherited, not confirmed. It is
  read as a real destination in three routes:
  `api/orgs/[slug]/checkout/usdc/route.ts:80`,
  `api/subscriptions/solana/create/route.ts:102`, and the super-chats confirm
  route. If it does hold `62A2G4cX…`, org checkouts and Solana subscription
  payments are being sent to an address whose key was lost — i.e. unspendable on
  arrival. **Check this value in the Vercel dashboard before taking any payment.**
- **The Helius RPC api-key is public.** `NEXT_PUBLIC_SOLANA_RPC_URL` is inlined
  into client JS, so the key ships to every visitor. Inherent to the
  `NEXT_PUBLIC_` prefix and not new, but it wants a server-side proxy and a
  rotation.
- **`scripts/verify-deployed-programs.sh`** covers only 4 of the 6 programs
  (`bounty_escrow` and `diamonds_settlement` are absent from its `PROGRAMS`
  array) and its closing guidance still references the old `3oh7…` id.
- **`scripts/dex-localnet-e2e.sh:20`** auto-detects `releases/stable-*`, which
  does not match this machine's `4.0.0` layout — needs `SOLANA_BIN` set.
- **`NEXT_PUBLIC_LAUNCHPAD_BIGRED` must stay unset.** Verified on-chain: the
  launchpad id runs `sigma_launchpad.so`, not the fork.

---

## Addendum 2026-10-18 — sigma_nft_royalty's program keypair

Public key **`EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V`**. Kept, like the others, in `~/.sigma-keys/sigma_nft_royalty-keypair.json` and `~/Desktop/sigma-keypairs-private/sigma_nft_royalty-keypair.json`, with the working copy in `target/deploy/` (git-ignored — the build reads it there and would generate a new random key if it were missing). The three copies are byte-identical. **Not in git.**

How it came to exist: a full `anchor build` on 2026-10-17 found no royalty keypair in `target/deploy/` and generated this one as a side effect. The program had declared `EsTt8fNzfobd9cW79G7zEi9UiRoCMCygZ4dY8GNwx7Wg` since it was written (cd9f50e8), but no keypair for that id exists anywhere — not in either key folder, not in any checkout — so the program could never have been deployed there. On the founder's instruction (2026-10-18) the generated key was adopted: `Anchor.toml` and `declare_id!` now carry `EytkXB53…`, the localnet runner loads the program, and `tests/sigma-nft-royalty.test.ts` passes 9/9.

**Deployed to devnet 2026-10-18** on the founder's go, after a dry run: programdata `A4fhc82aeWZdkYpYXU2oekcq3ejTHVeai1adRVu6UJwW`, 208,208 B — exactly the binary, zero headroom (§3), so `solana program extend` before the first upgrade. Upgrade authority: the deploy wallet `2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp`, as for gold, bagwork and both escrows (the launchpad and DEX use keeper keys — `docs/ops-secrets.md`; moving this one to a keeper is a `set-upgrade-authority` away). The chain dump hashes to the build (sha256 `0cc40a19…`), and `verify-deployed-idl-parity` now holds the program to its wire and its fingerprint. Not on mainnet-beta; the program keypair has done its one job (signing the first deploy) and grants no upgrade power.

Back this key up off-machine with the rest of `~/.sigma-keys/` (§4).

