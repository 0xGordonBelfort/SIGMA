# Claude Code task: merge our corrected SIGMA Solana work INTO your `sigma-beta` branch

Paste this whole file into Claude Code, run from inside **your local clone** of https://github.com/0xGordonBelfort/SIGMA, on your **`sigma-beta`** branch. (`sigma-beta` is local to your clone; it isn't on GitHub.)

## ⚠️ Age warning: our copy is a FEW DAYS OLD

The incoming copy (the bundle) was cloned from your repo a few days ago. Since then you've committed new work on `sigma-beta`, and **all of it must stay**. Bring in **only our fixes**, the items under "What we did" and the reviewed fixes under them. Our copy may still contain older code that you've **already fixed differently** on your side. Never overwrite your version with ours just because ours is in the bundle. Who wins an overlap depends on the layer, as set out in the next section. Diff both sides, find every overlap, and for each one state which version you kept and why.

## Division of work: two layers, each owned by one side

| Layer | Owner (wins on overlap) | What it covers |
|---|---|---|
| **UI/UX** | **YOU (`sigma-beta`)**. You did a lot of UI/UX fixes on your side. | `src/components/**`, `src/app/**` and pages, styles and Tailwind, layout, copy, modals, forms, UI-only hooks and state. |
| **Launchpad / program** | **US (the bundle, `452ce49`)**. This is where our deep-dive fixes are. | `programs/**` (sigma-launchpad, sigma-gold and the rest), `target/deploy/*.so`, `target/idl/*.json`, and the on-chain client layer: `src/lib/solana/programs.ts`, `src/lib/solana/useSigma.ts` (`createSplitLaunch`, `sendInstructions` and transaction building), `src/lib/solana/SigmaWalletBridge.tsx`, `src/lib/solana/launchPipeline.ts`, `src/lib/solana/sharedAlt.ts`, `src/lib/solana/txSize.ts`, `scripts/create-shared-alt.ts`, `scripts/verify-client-ordinals.ts`, `scripts/verify-fee-invariants.ts`. |
| **Config / environment** | **YOU, always.** | `.env*`, keypairs, `Anchor.toml` cluster and wallet settings, `src/lib/solanaConfig*`, RPC, deploy settings. From ours, take only the two additive `NEXT_PUBLIC_SIGMA_SHARED_ALT` keys in `.env.example`. |

How to merge by layer:
- **Keep your UI/UX work intact.** Don't touch it unless a file was changed by both sides.
- **Bring in our launchpad and program fixes in full.**
- **Resolve conflicts only where the same file was touched by both sides:**
  - In a **UI/UX file**, your newer version wins. Our changes to `src/components/launchpad/FirstBuyModal.tsx` and `LaunchCreateInline.tsx` are comment-only, so keep your UI and add our comment lines only where they still describe your code.
  - In a **launchpad or program file**, our version wins. If you also fixed something real there since our copy was taken, keep that fix on top of ours, provided it doesn't undo ours; flag anything you can't combine.
  - In a file that spans both layers, such as `useSigma.ts`, which holds both transaction logic and UI-facing state, decide **hunk by hunk**: ours for transaction building, signing and sending, yours for everything else.
- **Read before resolving. Never auto-pick a side.** For **every file touched by both sides** (for example `useSigma.ts`), read the **whole file** on both sides, yours and ours, before resolving anything. Don't use `git checkout --ours` or `--theirs`, `-X ours` or `-X theirs`, or any whole-file pick. Resolve **hunk by hunk**: apply the layer rule to each hunk, update your UI call sites so they work with our changed functions (signatures, return shapes, error codes), and keep your UI behavior exactly as it was. After resolving, re-read the merged file top to bottom to confirm both sides' intent survived, and list each hunk's decision in the overlap table.
- **UI that calls the program layer:** if your UI calls something our side changed, update the call site so it works with our layer, and keep your UI behavior. Examples: `createSplitLaunch` now returns `firstBuy: { signature }` from the same transaction, plus the new error codes `ATOMIC_NEEDS_SHARED_ALT`, `V0_UNSUPPORTED_WALLET` and `TX_TOO_LARGE`.

## Hard constraints (read first, follow throughout)

- **Local commits only.** Never `git push`, never open a PR, never force-push, never amend, rebase or rewrite existing commits. No `git reset --hard`, no `git stash drop`, no checkout that discards work.
- **Never commit keypair files:** `target/deploy/*-keypair.json`, any `*keypair*.json`, `id.json`, or any `.env*` file other than `.env.example`. Check `git diff --cached --name-only` before every commit.
- **DevNet reads only.** No `solana program deploy`, no upgrades, no `anchor deploy`, no transactions of any kind. `solana program show`, `solana program dump` and account fetches are fine.
- **Don't change program logic, fee levels or fee splits** beyond what the merge brings in. Fees are intentionally about 0.05% above pump.fun (130 bps on Solana, split creator 50 / LP 20 / treasury 60).
- Don't regress partial fills: clamp, then recompute cost, fee and snipe fee, then check `min_tokens_out`. `MinTokensOutZero` (6114) must stay.

## Direction of the merge: ONE-WAY, ours INTO yours

**This is NOT a migration.** Your `sigma-beta` branch is the **base**, and the result lives there. Your env vars, `.env` files, keypairs, wallet and deploy config, cluster settings and anything else environment-specific **stay exactly as they are**. Don't redo, regenerate or replace any of it.

| Role | What it is |
|---|---|
| **BASE / TARGET** | Your branch **`sigma-beta`**, in your local clone. It keeps all its own commits, including the ones you made after our copy was taken, plus all its config. |
| **INCOMING (code + build only)** | Our clone's `main`, delivered as the git bundle `sigma-local.bundle`. Its HEAD is `452ce498f3cf9eace489b877fddaeec0704f6f24`: 11 local commits on `origin/main` `ea0962931fcce98b8073e08a818f4acd6c01809b`, none pushed. |

What the incoming side contributes is **only the code and build changes** listed under "What we did": the v3 create instruction, the atomic create-and-buy transaction packing, the Gold `on_outflow` refactor, the v0 transaction path, shared lookup table support, and the `.so`/IDL artifacts from `452ce49`. The other 10 commits under it are earlier reviewed fixes (launchpad fee vaults, presale deadline and refund, sellout graduation, DEX fixes, the creator snipe-fee exemption and `MinTokensOutZero`, app sync, tests, the first-buy modal, and EVM parity fixes). Bring in only the fixes from those that `sigma-beta` doesn't already have. Where you've fixed the same thing since our copy was taken, follow the layer rule: yours wins for UI/UX, and ours wins for launchpad and program code, with any real fix of yours there kept on top.

Rules for the merge:
- **Your fixes are kept.** Any fix that's only on `sigma-beta` stays. **Where both sides touched the same file, the layer owner wins** (see "Division of work"): yours for UI/UX and config, ours for launchpad and program code. Never drop either side silently.
- **Your config wins.** For `.env*`, `Anchor.toml` cluster, wallet and provider settings, keypair paths, `declare_id!` values tied to your keypairs, and app config such as `src/lib/solanaConfig*` and RPC URLs, keep `sigma-beta`'s version. Take only code-level additions from ours, such as the new `NEXT_PUBLIC_SIGMA_SHARED_ALT` keys appended to `.env.example`.
- **Never touch keypairs.** Don't read them into output, copy them, regenerate them or commit them.
- If a conflict can't be resolved without choosing between two real fixes, stop and explain it rather than guessing.

## STEP 0 (FIRST, before anything else): DevNet program ID check

Before loading, diffing or merging anything, check all 9 program IDs from the new build artifacts in commit `452ce49` against DevNet. They are listed in the table in section C, and match `declare_id!`, `Anchor.toml` and the `"address"` field in `target/idl/*.json`.

```bash
solana config set --url https://api.devnet.solana.com
for id in NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma \
  9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz 6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm \
  Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2 \
  EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma \
  j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma; do
  echo "== $id"; solana program show "$id" || echo "NOT FOUND ON DEVNET"
done
```
For each ID, report:
- whether it exists on DevNet and is executable
- its upgrade authority
- its last-deployed slot
- its data length, compared with the local `.so` size

Also compare each ID with the one your `sigma-beta` uses: `declare_id!`, `Anchor.toml`, and the app/env program-ID config. **If any ID is missing on DevNet or differs from yours, report it and STOP before merging.** Wait for confirmation. Don't change any ID. Reads only: no deploy, no extend, no transactions.

## 0b. Deep dive (after STEP 0 passes, before any merge)

Before merging, study **both** sides fully and write up what you find:
1. `git log --oneline` on each side since the merge base. List the commits that are **only on `sigma-beta`** and the commits that are **only in the bundle**.
2. `git diff <merge-base>..sigma-beta --stat` and `git diff <merge-base>..sigma-local --stat`. For every file touched on **both** sides, read both versions in full and explain how they overlap. Make an **overlap table** with one row per fix both sides touched: what it is, its **layer (UI/UX, program or config)**, your version, our version, and **which wins under the layer rule**.
3. Summarize in plain words what each of your post-copy commits does, and whether it touches the launchpad, the Gold program, `useSigma.ts`, `programs.ts`, the wallet bridge, or any file listed under "What we did".
4. List anything on `sigma-beta` that the incoming code could break. For example, your commits might call the old two-transaction `createSplitLaunch`, the removed `create_launch_split_impl` signature, or `buildCreateLaunchSplitInstruction` from `createSplitLaunch`.

Include this write-up in your final report.

## 1. Why this work exists

We compared SIGMA's Solana launchpad against the open-source pump.fun reconstruction at https://github.com/lalalune/pumpfun-source. (Upstream now returns 404; use a mirror or a local copy if you have one.) pump.fun creates a coin and the creator's first buy in **one transaction**: `create_v2`, then the creator's token account (ATA), then `buy`, against one shared address lookup table. The comparison showed three flaws in SIGMA's create flow:

1. **Three client-side setup instructions before create.** v1/v2 relied on the app to send `createAccount`, `initializeTransferHook` and `initializeMint2` for the Token-2022 mint before `create_launch_split`. The program then checked what the client had built. pump.fun's program creates the mint itself.
2. **The mint and hook authority setup depended on the client.** Whether the hook authority was None and who held mint authority were set by client instructions, not fixed by the program. The program now creates the mint, so this holds by construction.
3. **The creator's first buy was a separate, second transaction.** With the Gold hook, create plus buy exceeded 1,232 bytes, so the buy went out separately. That left a gap for snipers between create and the creator's buy.

## 2. What we did (all in the bundle)

### Launchpad program: `programs/sigma-launchpad/src/lib.rs`
- **New `create_launch_split_v3`** (around line 1744). It takes the same 11 arguments as v2, and its data is still 91 bytes. Its ID bytes are `[78,146,57,173,178,67,64,195]`. The **program creates the Token-2022 mint itself**, the way pump.fun's `create_v2` does:
  - Exactly one extension: TransferHook pointing at `sigma_gold`, with authority **None**, so nobody can ever point it elsewhere.
  - Decimals: `TOKEN_DECIMALS`.
  - **Mint authority = the market PDA**, revoked after the supply is minted. **No freeze authority.**
- **`CreateLaunchSplitV3` accounts** (around line 5830). It has **16 accounts**: v2's list minus the Rent sysvar. The **mint keypair signs**, because it's Anchor `init`.
- **Shared create logic:** the old `create_launch_split_impl` body moved word for word into the macro **`create_launch_split_body!`**. v1, v2 and v3 all expand it, so they can't drift apart.
- 3 new tests pin v3's ID bytes, its 91 bytes of data, and its 16 accounts with the mint signing and no Rent.
- The `buy` instruction itself is unchanged in this commit. The earlier buy fixes, the creator snipe-fee exemption and `MinTokensOutZero`, are in commit `a85c7853`.

### Gold program: `programs/sigma-gold/src/{lib.rs,paperhands.rs,math.rs}`
- **The paper-hands check moved out of `execute` into `paperhands::on_outflow`**, in the same order with no behavior change:
  1. The 7-day period is over, so the transfer passes.
  2. A self-move into an ImmutableOwner account passes.
  3. A read-only row fails with `BadRow`.
  4. Otherwise, 20% of the claim per 24 hours is free; anything beyond that needs the 33% tax prepaid, else `PaperHandsTaxDue`.
- 6 paper-hands tests, including claimer-to-fresh-wallet, and 2 fair-share tests showing the creator's first buy doesn't change the books.
- There's no Gold fee change: Gold fees were already collected inside buy and sell.

### App
- **`src/lib/solana/useSigma.ts`, `createSplitLaunch`**, now sends **ONE transaction**:
  1. Compute budget
  2. `create_launch_split_v3`
  3. The creator's ATA (idempotent, Token-2022)
  4. `buy`, with **`min_tokens_out` = the exact quote minus 1** (never 0)

  Skipping the first buy sends only steps 1 and 2. With no shared table configured, it sends a legacy transaction if that fits; otherwise it refuses with `ATOMIC_NEEDS_SHARED_ALT`. It **never splits** the launch into two transactions.
- **`sendInstructions`** gained a **v0 transaction path** and a **1,232-byte size check before the wallet prompt** (`TX_TOO_LARGE`). It refuses a wallet that changes the message.
- **`src/lib/solana/programs.ts`:** new `buildCreateLaunchSplitV3Instruction`.
- **`src/lib/solana/SigmaWalletBridge.tsx`:** v0 signing through Privy raw bytes, for embedded and imported wallets.
- **New files:**
  - `src/lib/solana/sharedAlt.ts`: the shared lookup table. It holds the global addresses, reads `NEXT_PUBLIC_SIGMA_SHARED_ALT` and `_MAINNET`, and rejects a table that's missing, deactivated, or doesn't have the required addresses.
  - `src/lib/solana/txSize.ts`: calculates the size limit.
  - `scripts/create-shared-alt.ts`: does a dry run by default. It has **never been run** on any network.
- Updated: `FirstBuyModal.tsx`, `LaunchCreateInline.tsx` and `launchPipeline.ts` (comments only), `.env.example`, `scripts/verify-client-ordinals.ts` and `scripts/verify-fee-invariants.ts`.

### Build artifacts (first real `anchor build`, committed in the bundle)
- `target/deploy/*.so`: 9 programs, `bounty_escrow`, `prediction_escrow`, `sigma_bagwork`, `sigma_dex`, `sigma_gold`, `sigma_launchpad`, `sigma_marketing`, `sigma_nft_royalty` and `sigma_paperhands`. They were force-added past `.gitignore`.
- `target/idl/*.json`: the 9 matching IDLs, generated by the build.
- The `target/deploy/*-keypair.json` files were **deliberately not committed**. Never add them.

## 3. Steps

**A. Load the incoming work (on `sigma-beta`)**
```bash
git status   # must be clean; if not, stop and report
git checkout sigma-beta
git branch sigma-beta-premerge   # safety pointer, local only
git bundle verify <PATH_TO>/sigma-local.bundle
git fetch <PATH_TO>/sigma-local.bundle main:sigma-local
git rev-parse sigma-local   # must be 452ce498f3cf9eace489b877fddaeec0704f6f24
git merge-base sigma-beta sigma-local
```
(STEP 0 must already have passed.) Then do the **deep dive in section 0b** before going on.

**B. Merge INTO `sigma-beta`**
- While on `sigma-beta`, run `git merge --no-ff sigma-local`. If the histories don't share an ancestor, cherry-pick the bundle's commits in order instead; say which you used.
- Resolve conflicts by the rules above: **both sides' fixes kept, and your config intact.** List every conflicted file and how you resolved it.
- **Your config was not touched:** `git diff sigma-beta-premerge..HEAD -- '.env*' Anchor.toml 'src/lib/solanaConfig*'` should show only the additive keys from ours, or nothing. Explain anything else in that diff.
- **Nothing from your side was lost:** every commit that's only on `sigma-beta` must be an ancestor of the result, `git merge-base --is-ancestor <sha> HEAD`. Re-read your fixes in the merged files and confirm each is still present.
- **Nothing from ours was lost:**
  - `create_launch_split_v3` and `CreateLaunchSplitV3` exist.
  - `create_launch_split_body!` is used by v1, v2 and v3.
  - `paperhands::on_outflow` exists and `execute` calls it.
  - `createSplitLaunch` builds one transaction.
  - `sharedAlt.ts`, `txSize.ts` and `scripts/create-shared-alt.ts` exist.
  - `target/deploy/*.so` and `target/idl/*.json` are present.
- No `*-keypair.json` is tracked: `git ls-files | grep -i keypair` must be empty.
- **The build artifacts may be stale.** A `.so` has its program ID compiled in from `declare_id!`. Our `.so` files were built with the IDs in section C and our sources. If `sigma-beta` uses **different program IDs** (its own keypairs) or changed **any program source**, the incoming `.so` and IDL files don't match your branch. Say so clearly, and if the Solana and Anchor toolchain is available (pinned: Anchor 0.31.1), rebuild with `anchor build` on the merged code against **your** keypairs and commit the fresh `.so` and IDL files, never the keypairs. If you can't rebuild, flag the artifacts as stale.

**C. Program IDs must match DevNet (read-only)**

Our incoming side declares these IDs in `declare_id!` and in `Anchor.toml` `[programs.localnet]`. Compare them with `sigma-beta`'s. **Your IDs and keypairs are authoritative**, so report any difference rather than overwriting yours:

| Program | ID |
|---|---|
| sigma_launchpad | `NLLtPSqZ5Tc1PJ3uZmATojJuDj74GetdkkYbioSigma` |
| sigma_dex | `dwxaow2gx8FP9XyYtqviqGiF3HpWdpcbvrKZcESigma` |
| sigma_gold | `9evqbGZ8hFJom8gjZR4yacEg6pSXZDkUBhzuEpZqpeaz` (comments say not yet deployed) |
| sigma_bagwork | `6ujwEeTEEXZndMzsQiahcoDm35Gv7CXyAtEs8YuRANTm` |
| sigma_marketing | `Aj6URzsSQHM5HtYfQBSBphPHs1SD4UphTgJzKdFEa7mQ` |
| sigma_paperhands | `NJYbRMyadkjMGdns2kpKqub7eUdkT3xw3Jc74uT7Fi2` |
| sigma_nft_royalty | `EytkXB53nia6bqRTyEXAa8XpZENeR8BPYdQCkJKqUP3V` |
| bounty_escrow | `j52Cv4TV9CYrimRSts4t85zZ79Ba1d4YHZUZkvSigma` |
| prediction_escrow | `j5SSaPBrTtA7CCpAhCqYpVUBFL31AddBb1TE44Sigma` |

For each program:
1. Compare the ID in `declare_id!`, `Anchor.toml` (all `[programs.*]` sections), the `"address"` field of `target/idl/<name>.json`, `src/lib/solana/programs.ts` / `dexPrograms.ts` / `src/lib/gold/pda.ts`, `sharedAlt.ts`'s address list, `.env.example` `NEXT_PUBLIC_*_PROGRAM_ID` entries, and `src/lib/solanaConfig*`.
2. Run `solana program show <ID> --url https://api.devnet.solana.com`. Record whether it exists and is executable, its upgrade authority, its last-deployed slot, and its data length versus the local `.so` size.
3. Where possible, run `solana program dump <ID> /tmp/<name>-devnet.so --url devnet` and compare its sha256 to the local `.so`. A mismatch is expected where the local build has new code, for example `create_launch_split_v3` not yet on DevNet. Say which programs need an upgrade.
4. Run `npx tsx scripts/verify-launchpad-id-parity.ts` if it exists.

Known size problem: our `sigma_launchpad.so` is 1,675,504 bytes, but its DevNet program account holds 1,612,928 bytes (per `scripts/verify-deployed-idl-parity.ts`), so it's 62,576 bytes too big. `sigma_bagwork.so` is 363,744 bytes against 363,144 deployed, 600 bytes over. Confirm with `solana program show`, and report the `solana program extend` each program would need. **Don't run it.** Also note: our build machine didn't have the real program keypairs, so the keypairs it generated don't match these IDs. Use only your own keypairs, and **never run `anchor keys sync`** against ours.

Don't change an ID to "fix" a mismatch without stating which source is authoritative. If it's unclear, flag it and leave it unchanged.

**D. Code review: flag and assess each item**

Review the merged code against the pump.fun reconstruction (`create_v2`, `buy`, fee ordering, rounding, partial fills, PDA init patterns) and report on these **6 known open items** at minimum:
1. **Wallets that can't sign v0 are blocked once the shared table is configured.** With `NEXT_PUBLIC_SIGMA_SHARED_ALT` set, every launch, including create-only, goes out as v0, and a wallet without `signVersionedTransaction` gets `V0_UNSUPPORTED_WALLET`. The `WindowSigner` comment in `useSigma.ts` says it falls back to legacy when that fits, but the code doesn't. Propose a fix: fall back to legacy when the transaction fits, or correct the comment.
2. **The 900,000 compute limit** (`ATOMIC_CREATE_BUY_COMPUTE_UNITS`) **is a guess.** Say how to measure it (simulate on DevNet or a local validator) and what margin to use.
3. **The shared lookup table doesn't exist on any network yet.** `scripts/create-shared-alt.ts` has never been run, and `NEXT_PUBLIC_SIGMA_SHARED_ALT` is unset. Describe the creation steps and who holds the table's authority key. **Do not run it.**
4. **v3's client layout was checked against a hand-written IDL.** Re-check `buildCreateLaunchSplitV3Instruction` against the **real generated** `target/idl/sigma_launchpad.json`: account order, signer and writable flags, the 91 bytes of data and the ID bytes. Run `npx tsx scripts/verify-client-ordinals.ts` and `npx tsx scripts/verify-fee-invariants.ts`.
5. **Leftovers from the two-transaction flow:** the `firstBuy` error branch in the result type in `LaunchCreateInline.tsx`, and the first-buy modal still reserving priority fees for two transactions. Propose removing or fixing them.
6. **Pending product decision:** a delayed launch with a first buy is still refused (`DELAY_WITH_FIRST_BUY`). EVM allows the creator's buy at create; Solana refuses any buy before the open. List the options. **Don't change it.**

Also flag anything else you find, with file and line.

**E. Verify, commit locally, report**
- Run: `cargo test` for `sigma-launchpad`, `sigma-dex` and `sigma-gold` (expect about 94, 74 and 47 passing at the source). Run the two verify scripts above and `npx tsc --noEmit` on the touched files. Report pass and fail counts.
- Make **one local merge commit** on `sigma-beta`, plus a separate rebuild commit if you rebuilt the artifacts, with a clear message, after checking `git diff --cached --name-only` shows no keypairs and no `.env`.
- **Do not push.**
- Report back:
  1. The deep-dive write-up: commits unique to each side, the overlapping files, and how the merge was done, with each conflicted file and how it was resolved.
  1b. Confirmation that your config, env and keypairs are unchanged, and that every one of your unique commits and fixes survived.
  2. A checklist confirming each "What we did" item is on `sigma-beta`.
  3. A per-program table: IDs from each place, DevNet status, and whether the local `.so` matches DevNet.
  4. Your findings on the 6 open items, plus any new issues, with file and line.
  5. Test and verifier results.
  6. The new local commit hash (full and short) on `sigma-beta`, plus confirmation that nothing was pushed and no keypair or `.env` files were committed.
