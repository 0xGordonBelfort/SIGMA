# Hosting the money-path watchers (C2)

Two long-running scripts keep the USD ledger moving. The intent watcher
(`scripts/intent-watcher.ts`) settles cross-chain orders and withdrawals and
releases their locks. The deposit watcher (`scripts/usdc-deposit-watcher.ts`)
credits deposits. Both have run only as launchd jobs on one Mac
(`ops/launchd/com.sigma.intents.plist.template`,
`ops/launchd/com.sigma.deposits.plist.template`). The files in this folder move
them to a host that stays up.

**State of these files: nothing here has been deployed, and the image has not
been built.** Docker is not installed on the machine they were written on, so
the Dockerfile, the fly.toml and both systemd units were checked against the
repository by reading, never by running. The first start on the real host is the
proof. Follow the cutover order below and read the log before the Mac jobs are
stopped.

| File | What it is |
|---|---|
| `intent-watcher.service`, `deposit-watcher.service` | systemd units, one per watcher (the chosen host) |
| `.env.example`, `deposit-watcher.env.example` | every env name each watcher reads; placeholders only |
| `Dockerfile`, `Dockerfile.dockerignore` | intent watcher image (alternative, not built) |
| `fly.toml` | Fly.io worker config (alternative, not deployed) |

## What holds on every host

- **One instance of each watcher.** Each takes a database lease (table
  `WatcherLease`, rows `sigma-intent-watcher` and `usdc-deposit-watcher`, 90
  seconds). A second copy loses the election and exits 0. Run one anyway.
- **Restart always, never "on failure".** Losing the election is a clean exit. A
  supervisor that restarts only after a failure stops for good at the first
  loss.
- **Mainnet.** Both watchers check the Solana cluster at boot and refuse to
  start on any other.
- **The env file is the only source of configuration.** Keep every `.env` out of
  the host's checkout (the root and `prisma/`). The database client loads one if
  it is there when dependencies are installed, and values then arrive from two
  places.
- **No inbound port.** The watchers only call out: the database, the RPC
  endpoints, the two bridge APIs.

## VPS with systemd (the chosen path)

One small Linux VPS runs both watchers. The commands are for Debian or Ubuntu,
as root.

### 1. Install

Node 22 and git first. Node has to be installed system-wide, so that
`/usr/bin/node` exists: the units do not see an nvm install. Node 22.13 or later
meets every engine range the lockfile declares for a Linux host. Node 20.18,
which the watchers have run on so far, misses 31 of them, and `npm ci` only
warns about that. So the first start is the proof on Node 22 as well.

These steps are for an x86-64 host. On an ARM64 host, install build tools
before the `npm ci` below: `apt-get install -y build-essential python3`. Two
packages in the lockfile (`bufferutil` and `utf-8-validate`) ship a ready-made
binary for x86-64 Linux and none for ARM64 Linux, so on ARM64 `npm ci` has to
compile them and fails where there is no compiler. The ARM64 route has not
been tried.

```bash
useradd --system --create-home --shell /usr/sbin/nologin sigma
install -d -o sigma -g sigma /opt/sigma
sudo -H -u sigma git clone <this repository's URL> /opt/sigma
cd /opt/sigma
sudo -H -u sigma git checkout main
sudo -H -u sigma npm ci
```

Plain `npm ci`: no `--omit=dev`, and no `NODE_ENV=production` in the shell. The
watchers run through `tsx`, which is a devDependency, and `npm ci` also
generates the database client for this machine. `node_modules` measured 2.1 GB
on the Mac; size the disk for that.

### 2. Fill the env files

```bash
install -d -m 700 /etc/sigma
install -m 600 /opt/sigma/deploy/intent-watcher/.env.example /etc/sigma/intent-watcher.env
install -m 600 /opt/sigma/deploy/intent-watcher/deposit-watcher.env.example /etc/sigma/deposit-watcher.env
```

Then edit both as root. Every value comes from the repository's root `.env` on
the Mac that runs the watchers today: the launchd installer renders the jobs
from that file, and the database client loads the same file into a watcher for
any name its job does not pass. A hosted watcher has no such file behind it, so
each name it should have must be written out. On the Mac, this prints which of
the names that file sets (names only, no values):

```bash
grep -oE '^(DATABASE_URL|SOLANA_MAINNET_RPC_URL|NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL|BASE_RPC_URL|BSC_RPC_URL|ROBINHOOD_RPC_URL|ETHEREUM_RPC_URL|ETHEREUM_SEPOLIA_RPC_URL|HYPEREVM_RPC_URL|NEXT_PUBLIC_ROBINHOOD_NETWORK|NEXT_PUBLIC_ETHEREUM_NETWORK|DEBRIDGE_REFERRAL_CODE|DEBRIDGE_MAX_COST_BPS|INTENT_POLL_MS|INTENT_STUCK_AFTER_MS|RECONCILE_EVERY_MS|DEPOSIT_CHAINS|DEPOSIT_POLL_MS|SOLANA_DROP_WINDOW_SLOTS)=' .env
```

Give the hosted files the same values for the names it prints, and leave every
other line commented out. `SOLANA_RPC_URL` and `NEXT_PUBLIC_SOLANA_RPC_URL` are
left out of that list on purpose: in that file they point the app's own DEX at
devnet, and the watchers take their endpoint from `SOLANA_MAINNET_RPC_URL`.

The two rules at the top of each example file matter: no quotes, and a line
that should use the code's default stays commented out, because an empty value
is not the same as unset.

### 3. Install the units

```bash
install -m 644 /opt/sigma/deploy/intent-watcher/intent-watcher.service /etc/systemd/system/sigma-intent-watcher.service
install -m 644 /opt/sigma/deploy/intent-watcher/deposit-watcher.service /etc/systemd/system/sigma-deposit-watcher.service
systemctl daemon-reload
```

### 4. Cut over, in this order

1. **Start the hosted units while the Mac jobs are still running.** Check the
   host's clock first:

   ```bash
   timedatectl
   ```

   Go on only when it prints `System clock synchronized: yes`. If it prints
   `no`, switch time synchronisation on (`timedatectl set-ntp true`), wait a
   minute and look again. Each watcher's lease is a time stored in the
   database, and every host compares it with its own clock. A host whose clock
   is off by more than a minute can take the lease from a watcher that is
   still working, or lose its own lease while it is the one working.

   ```bash
   systemctl enable --now sigma-deposit-watcher sigma-intent-watcher
   journalctl -u sigma-deposit-watcher -u sigma-intent-watcher -f
   ```

   Expected, repeating about every ten seconds: the deposit watcher prints
   `[solana] cluster verified`, and both print `another instance holds the lease
   until ...; exiting`. That is the healthy state at this point. The database is
   reachable, the Solana endpoint is mainnet, and the hosted copies are waiting
   for the lease. Anything else (a database error, `FATAL`, a missing env file)
   is fixed now, while the Mac is still doing the work. If the log shows the
   take-over lines of step 3 instead, the Mac job was not holding the lease;
   carry on with step 2.

2. **Stop the Mac launchd jobs once the hosted ones are healthy.** On the Mac:

   ```bash
   launchctl bootout gui/$UID/com.sigma.intents
   launchctl bootout gui/$UID/com.sigma.deposits
   mkdir -p ~/Library/LaunchAgents-disabled
   mv ~/Library/LaunchAgents/com.sigma.intents.plist ~/Library/LaunchAgents/com.sigma.deposits.plist ~/Library/LaunchAgents-disabled/
   ```

   Moving the two files keeps the jobs from loading again at the next login and
   keeps them at hand for a rollback. Do not use
   `scripts/ops/uninstall-launchd.sh` for this: it also unloads the indexer and
   the realtime server. After the cutover, two commands on the Mac start the
   watchers there again: `npm run sidecars` and
   `bash scripts/ops/install-launchd.sh`.

3. **Confirm the take-over.** Within about two minutes the hosted log shows
   `[intents] watcher started (lease ...)` followed by `[solana] cluster
   verified`, and `[watcher] lease acquired (...) for: ...`. From then on
   `systemctl status sigma-intent-watcher sigma-deposit-watcher` shows both
   `active (running)` without restarts, and the intent watcher prints a
   `[reconcile]` line every five minutes (`[reconcile] ok` while the ledger's
   checks hold).

**Rolling back:** `systemctl disable --now sigma-intent-watcher
sigma-deposit-watcher` on the VPS, then on the Mac:

```bash
mv ~/Library/LaunchAgents-disabled/com.sigma.intents.plist ~/Library/LaunchAgents-disabled/com.sigma.deposits.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.sigma.intents.plist
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.sigma.deposits.plist
```

The Mac jobs hold the lease again within a few minutes.

### Updating

The hosted copy does not follow the app's deploys. Update it when a merged
change touches the watcher scripts, the modules they import (`src/lib/ledger`,
`src/lib/execution`, `src/lib/wallets`, `src/lib/solana/mainnetRpc.ts`) or
`prisma/schema.prisma`:

```bash
systemctl stop sigma-intent-watcher sigma-deposit-watcher
cd /opt/sigma
sudo -H -u sigma git pull --ff-only
sudo -H -u sigma npm ci
systemctl start sigma-deposit-watcher sigma-intent-watcher
```

Stop the units first. `npm ci` removes `node_modules` before it installs,
so a watcher left running would work from a tree that is being deleted and
rewritten, and a restart in that window would start on a half-installed one.
While the units are stopped, deposits and settlements wait for those few
minutes: the deposit watcher resumes from its stored cursor, and the intent
watcher works through the intents that are still open. Each watcher gives its
lease back when it is stopped, so nothing else has to be done. If `npm ci`
fails, run it again, and start the units only once it has finished.

### Watching it

- `journalctl -u sigma-intent-watcher -n 100` and the same for
  `sigma-deposit-watcher`.
- The lease rows: `expiresAt` moves forward while a watcher is alive. A time in
  the past means nobody holds that lease.
- `[reconcile] CRITICAL` in the intent watcher's log is the alarm. The app's
  `GET /api/ledger/reconcile` runs the same check and is the route to point an
  uptime monitor at.

## Alternatives (intent watcher only)

Kept in case the VPS is not available. They cover the intent watcher only. The
image contains the deposit watcher's script as well, so a second service with
the start command `/app/node_modules/.bin/tsx scripts/usdc-deposit-watcher.ts`
would run it, but no such service is defined here and none has been tried.

**Docker on any host** (not built):

```bash
docker build -f deploy/intent-watcher/Dockerfile -t sigma-intent-watcher .
docker run -d --name sigma-intent-watcher --restart always \
  --env-file /etc/sigma/intent-watcher.env sigma-intent-watcher
```

`--env-file` passes values through literally, quotes included.

**Fly.io** (not deployed), from the repository root:

```bash
fly apps create sigma-intent-watcher
grep -vE '^[[:space:]]*(#|$)' /path/to/intent-watcher.env | fly secrets import --app sigma-intent-watcher
fly deploy . --ha=false \
  --config deploy/intent-watcher/fly.toml \
  --dockerfile deploy/intent-watcher/Dockerfile \
  --ignorefile deploy/intent-watcher/Dockerfile.dockerignore
fly scale count 1 --process-group watcher --app sigma-intent-watcher
```

`/path/to/intent-watcher.env` is a filled copy of `.env.example`, kept outside
the repository. If the app name is taken, pick another and change `app` in
`fly.toml`.

**Railway** (not deployed): a new service from this repository, Dockerfile path
`deploy/intent-watcher/Dockerfile`, variables from the filled env file, one
replica, restart policy Always, no public domain.

On any of them the Mac job is stopped the same way and in the same order as in
the cutover above: the hosted copy first proves it can start, then the Mac job
is stopped, then the take-over is confirmed in the log.
