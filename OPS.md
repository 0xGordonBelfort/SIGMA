# OPS — Sidecar keep-alive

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

Secrets never live in git: committed files use `__PLACEHOLDER__` tokens or
source the untracked `.env` at runtime. Rendered plists (with real values) are
written to `~/Library/LaunchAgents/` — **outside** the repo — and `logs/` +
`ops/launchd/*.plist` are gitignored.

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
