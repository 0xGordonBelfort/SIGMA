# Remediation branch: what was built and where it departs from the plan (2026-12-19)

Branch `audit-remediation-dec13`, cut from `main` at `bf805bfe`. It merges `remed/A-db` and `remed/B-chain`, then three tracks built on top of both (`remed/final-m1`, `remed/final-m3`, `remed/final-m2m4`), then a few integration commits.

The plan for this work was written against `bf805bfe` without a checkout to run it on. It asks that anything in it that is ambiguous, contradictory or out of date be corrected before it is carried out, and that the corrections be written down on the branch. This is that record, for the items this branch covers. Items not listed here are not part of this change.

**No database statement was run and nothing was deployed by this work.** No program, contract or CI workflow file is changed.

---

## 1. What is on the branch

| Id | What changed | Where |
|---|---|---|
| H5 | The rate limiter counts in a shared store when one is configured, and every route awaits it. With no store configured it counts in memory per instance, exactly as before. | `src/lib/rateLimit.ts` and every route that calls it |
| M6 | A reference SQL snapshot of the Prisma schema. Never applied. | `prisma/sql/baseline/` |
| C2 | Hosting files for the intent watcher and the deposit watcher: systemd units, an image, a Fly config, env examples that list names only. Nothing is deployed. | `deploy/intent-watcher/` |
| H4 | The mainnet deploy script names every program: a deploy step, or an `EXCLUDED` line with its reason. The script was not run. | `scripts/mainnet-deploy.sh` |
| M1 | The creator drawer reads a launch creator's holdings and LP positions from a public route that is scoped to the launch row. Unknown figures read as a dash. | `src/app/api/launchpad/[mint]/creator-holdings/`, `src/lib/portfolio/lpPositions.ts`, the dock drawer |
| M5 | The diamonds program's `initialize_config` rule is documented and pinned by a test. The program already restricts it to the upgrade authority; no program source changed. | `src/lib/diamonds/onchain/` |
| M2 | Hearts on the cue surfaces and the callout popover are saved, by the rules the app already has for each kind of heart. | `src/lib/hearts/`, five components |
| M3 | Every token of an EVM mint transaction is recorded, not only a single-token one. | `src/app/api/collections/[id]/evm/mints/route.ts` |
| M4 | Presses that failed in silence now say so; background work that swallows a failure says why. | about 40 components, `src/lib/auctions/getAuctions.ts`, `src/app/api/auctions/route.ts` |

## 2. Where the build departs from the plan

| Item | The plan | What is built | Why |
|---|---|---|---|
| H5, a store that does not answer | Count in the shared store | A call to the store is given 1 s and one retry. After 3 unanswered calls the store is left alone for 10 s. Meanwhile, and whenever the store refuses, the in-memory limiter counts. | As drafted, a store outage meant no limit at all, and a malformed store address meant an error on every limited route. |
| H5, names | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Those two and no others, trimmed. `KV_REST_API_URL` and `KV_REST_API_TOKEN`, the pair a Vercel store integration sets, are not read: a store that arrives under them is used once its two values are also set under the first pair. | A space or a line break pasted with a value is not part of it. Setting the two names is the one switch that turns the shared store on, so a store connected for something else is never taken into use and one pair's token never goes to the other pair's URL. |
| M6 | A migration baseline | A snapshot under `prisma/sql/baseline/`, outside `prisma/migrations`, with a README that says it is never applied. | The shared database takes hand-applied additive SQL only. |
| M1, the LP leg | Leave it unknown, with a note to build a public read later | The public route answers the launch creator's LP positions too, in one request with the holdings. | Without it "Total holdings" is a dash on every creator drawer but the viewer's own. A total must not leave a part out, so it cannot be a figure while a part is unknown. |
| M1, which token program | (not covered) | LP is read under both token programs. | A pool's LP mint is created under the pool's own token program, which is Token-2022 for current launches. |
| M1, cost | (not covered) | 120 requests a minute per IP. One uncached request costs at most 3 database queries and 2 + P chain reads, P being the pools the creator holds LP in. Above 20 pools no pool is read and the LP leg is unknown. | The route is public and reads the chain. |
| M1, unpriced holdings | (not covered) | A holding with no indexed price reads a dash, and stays out of the tokens sum. | The placeholder zero was printed as `$0.00` and a green `+0.0%`. |
| M2, cue hearts | A new helper: undo and toast on every failure, and replace the number on screen with the server's count | The rules `useCardEngagement` already follows. A signed-out heart stands. Inside the hour the +1 comes off, the heart stays lit and the local stamp moves to the server's remaining window. Any other failure undoes the heart and says the existing sentence. The number on screen is never replaced by the raw count. | The draft's rules contradict the pattern every other card follows, and the raw count would make seeded numbers jump. |
| M2, callout popover | The cue-hearts ledger | The callout's own heart route, for a real callout row only. | That route is the one that awards the diamond the popover's animation shows. A sample callout must never post. |
| M3 | Loop over the minted tokens and write a row for each | N rows in one database transaction, all or none. The lowest token's row carries the transaction hash; the other rows hold null. | `Mint.txHash` is unique in the database. Dropping that index is not an additive change. |
| M4, how many | 138 sites | 65 matches of the pattern at this base. 11 are presses whose failure is now shown, 51 are background work that now says why it swallows, 3 are in files other work owns and are untouched. | The count in the plan was taken from another tree. |
| M4, Create Thesis search | A new line under the search bar | The house toast and the modal's existing live region. No element is added. | The modal sends its errors to the toast and has no line under the search bar, by rule. |
| M4, beyond the pattern | (not covered) | Two failures the pattern cannot see: the dock's community Join returned false without a word, and the auctions board's read turned a failed query into an empty list, so the rail that reports a failed read was never told. | Both are presses or reads whose failure looked like nothing had happened. |
| CI | (not covered) | No workflow file is changed. `npm run test:remediation` is added. | `tests/remediation` is type-checked by CI and loaded by the localnet mocha glob, but no job runs it by name. Adding one is a decision for whoever owns CI. |

## 3. Design limits worth knowing

- **M3.** Only one row of a multi-token mint links back to its transaction. In a collection's Activity feed the other rows show no transaction link, and a repeat post of the hash answers for the lowest token only. A real link needs a new column. A multi-token post that is not recorded (wrong wallet, id beyond supply, token already recorded, a write that fails) still raises `Collection.minted` to the contract's count, as every multi-token post did before. The app's button still sends `mint(1)`.
- **M1.** An EVM creator gets dashes: ERC-20 balances are not read yet. A creator with LP in a stock- or USDC-paired pool gets a dash total, because a quote-denominated pool has no dollar price on the server (the existing portfolio rule). On a creator's own drawer the figures cover the launch's creator wallet only.
- **M1.** The viewer's own `GET /api/portfolio/lp` still reads the classic token program only, as it always has. It answers exactly as before in every case but one (an address that was only sent lamports is no longer taken for a quote marker).
- **M2.** `CueHoverBubble` and `RowHeartDiamond` have no mount at present. They are wired like the live card so that neither comes back writing only localStorage.
- **Gates.** `scripts/verify-bigred.mjs` has two failing checks that predate this branch: the count of routes under a `[mint]` segment (it expects 13; there were 16 at the base and this branch adds one) and three older routes that parse the mint themselves. This branch adds no failure to it.

## 4. Outside the repository

- **The shared store for the limiter.** The names are in `.env.example`. Until they are set where the app runs, the limiter counts in memory.
- **The watchers' host.** `deploy/intent-watcher/README.md` lists what the host needs. The env examples carry names and placeholders only.

## 5. How it was checked

On the merged branch, with no network, no database and no chain:

- `npx tsc --noEmit -p tsconfig.json --incremental false`, `npm run test:anchor:types`, the sidecar type check, `npx prisma validate`
- the ten `verify:*` gates CI runs, and `scripts/verify-dex-droplet.ts`
- `npm run test:remediation`: 243 tests, 242 pass, 1 skipped (it talks to a real store and runs only when the store's names are set)
- `npm run lint`, compared with the base
- `npx next build`
- `npm run test:evm` and `cargo test -p prediction-escrow`, although no contract or program file is changed

Each track was built by one pass, reviewed by a second that did not see the first one's reasoning, and fixed by a third that had to reproduce a reported defect before changing anything. The merged branch was then read once more by six independent reviewers, and what they found was fixed the same way. New tests were run against deliberately altered copies of the code, and a test that no altered copy could fail was rewritten.
