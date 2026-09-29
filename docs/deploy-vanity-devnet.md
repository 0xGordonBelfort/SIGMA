# Vanity program ids — devnet deploy record

**Deployed 2026-09-29.** Four pre-mined `…Sigma` program ids, fresh deploys, all
four configs initialized and exercised end to end. Upgrade authority on all four:
`2hBKiR6RxwH7vXhMpWS6Ln1NT4HTVGUdqjCY35n7G8Jp`.

| program | id | slot | .so bytes | programdata |
|---|---|---|---|---|
| `sigma_launchpad` | `NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma` | 505688204 | 850,784 | 1,100,784 |
| `sigma_dex` | `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma` | 505688256 | 509,344 | 759,344 |
| `bounty_escrow` | `j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma` | 505688313 | 423,896 | 673,896 |
| `prediction_escrow` | `j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma` | 505688369 | 429,032 | 679,032 |

`diamonds_settlement` is NOT part of this: it is the only program in a separate
Anchor workspace and the grind produced four keys. It stays at
`7A5wqw7CV9frYKP6C9BY3xDKjJ33qv5w49TE4yT18o9J`.

Deploy signatures:

```
sigma_launchpad     554k6kDX7zXQK3EjdWoDzKbHvRPsbznaW7AH7FoPFgZWADoyKCEZ9VGqBF1eM16N82HWxqBArb1UtmwX9zkF6d6A
sigma_dex           3rtrsoBWop4VQHDMkfpHAiw4vjrZSurdndZnYA3iST1ENMkQ6VXiYXeGqyzzitYsWBpjGgumKaNBak6NL1XeV8Ef
bounty_escrow       39HyYkQ36JXnHKCgCdqChzj66sSyx5V5vsUpGUW9ScuZvtr7q5cPKGmkFoxstcosuqxqxpdUQLg6F8PmDD3DBc7v
prediction_escrow   5DaoVjhmSMzHS6dNY9r5VyTXdW5SfeZwyqfMJfJ9FnxBaxjXoZjUWoKcvQh99BtdcgSw5YWWAgzGdfbiKBkho3Cu
```

## Verified, not assumed

Every deployed bytecode was dumped back and compared to the local build after
stripping loader zero-padding — all four **byte-identical**:

```
sigma_launchpad     11e152bfcd869db0…   850,769 bytes
sigma_dex           1b535e53bc746b7d…   509,329
bounty_escrow       5ca8f84b6afd7cbb…   423,881
prediction_escrow   a997560b01026eee…   429,017
```

## ⚠️ `--max-len` WAS USED, AND THE REASON COST 1.27 SOL TO LEARN

Each program was deployed with `--max-len = .so + 250,000` bytes. The previous
devnet launchpad was sized to its exact payload, so the first upgrade that grew
the binary could not land at all and needed `solana program extend` — 1.2700 SOL
and a stalled deploy, exactly as `src/lib/tokens/contractRegistry.ts` had warned.
Sizing to the payload again would just defer the same stall to the next commit.

Note `--max-len` is honoured on a DIRECT deploy. It is NOT honoured on the
write-buffer → `deploy --buffer` path, which is why `scripts/mainnet-deploy.sh`
removed it and gates funding at 1x — see its step 3 note.

## Configs initialized and exercised

| program | init path | end-to-end |
|---|---|---|
| `sigma_launchpad` | `scripts/devnet-smoke.ts` step 1 | create → gate refuses → taxed buy → decay → untaxed buy → fee split → sell |
| `sigma_dex` | `scripts/devnet-smoke.ts` step 1 | config only (graduation not exercised) |
| `bounty_escrow` | `scripts/init-bounty-escrow-config.mjs` | config verified on chain (42 bytes, authority, bump) |
| `prediction_escrow` | `scripts/escrow-e2e.ts` | create_market → 2 bets → resolve → claim |

The snipe fee was observed firing on the fresh launchpad: `lp_fee_reserve
+0.099202 SOL` on a 0.2 SOL opening buy, the 4,950 bps tier, against an untaxed
LP leg of 0.000400.

⚠️ `scripts/init-bounty-escrow-config.mjs` documents `node scripts/…mjs` and that
invocation is BROKEN — `rpc-websockets` hits `ERR_REQUIRE_ESM` under plain node.
Use `npx tsx`. Pre-existing, unrelated to this deploy.

## What this does NOT change

- **The v1 launchpad `Fzxqunrgot…` is untouched** and still owns the live devnet
  markets. `NEXT_PUBLIC_SIGMA_PROGRAM_ID` in Vercel is a founder-side value; this
  deploy does not flip it. The repo-root `.env` now names the vanity ids, so LOCAL
  runs address the new programs.
- **`G9EfRXpp8…` (v2) is untouched** and is now a recorded prior id in
  `scripts/verify-launchpad-id-parity.ts`, which is what lets §F catch a
  superseded deploy keypair.
- **Mainnet is unchanged and is a funding decision.** The same four keypairs serve
  both clusters — a program address is per-cluster, so deploying on devnet
  consumes nothing on mainnet. `~/.sigma-keys/mainnet` is still empty and
  `scripts/mainnet-deploy.sh` step 4 refuses to invent a key.

## ⛔ Still open before mainnet

Nothing consumes `openUnverified`. See the OPEN INFRA ITEM in `OPS.md`: with
`NEXT_PUBLIC_SIGMA_PROGRAM_ID` unset or wrong the launch timer is silently
unenforced on every UI surface, and that flag is the only trace. Run
`npm run verify:env` against the pulled production env before any flag flip.
