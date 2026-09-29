# Self-contained prompt for a fresh session

Copy everything below the line into a new session. It assumes no prior context.

---

You are working on the **Sigma app**, a Next.js 15 crypto social launchpad at
`~/SIGMA`. Branch `feat/robinhood-parity`, HEAD **`488531b2`** plus uncommitted
key-migration work.

> ## ⚠️ READ FIRST — key migration completed 2026-09-13
>
> The 2026-09-12 wipe destroyed the upgrade-authority keypair, all six program
> deploy keypairs, the diamonds treasury/dispenser keys and every `.env`. None
> were recoverable. **All six Solana programs were redeployed to devnet under
> NEW program IDs**, and ~40 files were updated to match.
>
> **Read [`docs/KEY-MIGRATION.md`](docs/KEY-MIGRATION.md) before touching
> anything on-chain or in the database.** It carries the old→new ID map, deploy
> signatures, verified bytecode hashes, and the recovery procedure.
>
> Six things that will bite you if you skip it:
>
> 1. **`prisma db push` is RETIRED on this database.** It wants to drop four
>    hand-managed objects Prisma cannot express. Schema changes go through new
>    files in `prisma/sql/` applied with `prisma db execute`.
> 2. **Every `anchor build` clobbers `target/idl/sigma_dex.json`** with the
>    test-only twin's IDL. Regenerate with `anchor idl build -p sigma_dex`.
> 3. **`~/.sigma-keys/` is the only copy** of the upgrade authority for all six
>    live programs. It is not backed up off-machine yet.
> 4. **Vercel still points at the OLD program IDs.** Production is stale.
> 5. **A fresh checkout or worktree must build the diamonds program too, or
>    `verify:all` hard-fails.** `verify:client-ordinals` reads
>    `src/lib/diamonds/onchain/program/target/idl/diamonds_settlement.json`,
>    and that program is its OWN Anchor workspace — the root `anchor build`
>    never produces it. Before the first `verify:all` in a new tree:
>    `cd src/lib/diamonds/onchain/program && anchor build`. (Measured 2026-09-28
>    in a `.claude/worktrees/…` worktree: every other gate green, that one red,
>    the freshly built IDL byte-identical to the main checkout's.) While there:
>    a worktree that runs the localnet suite beside the main checkout must set
>    `LOCALNET_PORT=18899` (see `scripts/test-localnet.sh`), or it fights the
>    8899 validator for the same port and lock.
> 6. **Under this repo's `via_ir` build, `block.timestamp` is hoisted out of
>    loops.** `foundry.toml` sets `via_ir = true`, and the IR optimizer treats
>    `block.timestamp` as invariant within one call — which it is on a real
>    chain — so in a Foundry test every `vm.warp(block.timestamp + WINDOW)`
>    after the first lands on the SAME second. Measured 2026-09-28 in
>    `test/evm/BagworkSpec.t.sol`: the second 24-hour window never opened, a
>    sell-down helper reverted on its second sell, and the trace showed two
>    `VM::warp(86401)` calls — it read as a contract bug, not a test bug. All
>    looped warps must use `vm.warp(vm.getBlockTimestamp() + …)`. A
>    straight-line test with one or two warps can pass by luck of optimizer
>    decisions, so a green two-warp test is not evidence the pattern is safe.
>
> The old project path in this document's history
> (`~/Documents/Claude/Projects/sigma app 1`) **no longer exists** — only a stale
> June-era copy in iCloud.

Start the dev server with the preview tool (`sigma-3050` in
`.claude/launch.json`) — **never `npm run dev` via Bash**. It serves
http://localhost:3050. Verify against that, not a cached browser preview.

## Hard constraints — read before writing code

1. **NO DATABASE WRITES without asking the founder first.** Show the exact
   command and wait. A previous session destroyed the dev database by passing
   the real `DIRECT_URL` as `--shadow-database-url` to `prisma migrate diff`
   (Prisma wipes whatever it's given as a shadow). Never do that. **Also never
   `prisma db push`** — see `docs/KEY-MIGRATION.md` §7. As of 2026-09-13 the DB
   has **96 base tables + 3 views** and very few rows: 3 users, 5 posts, 4
   streams, 6 prediction markets, 6 ledger accounts, 70 ledger entries, 0 token
   launches, 0 bounties.
2. **No ungated fixtures.** Anything on a real surface must sit behind
   `DEMO_MODE` (`NEXT_PUBLIC_DEMO_MODE`, currently `0`) with an honest empty
   state. 68 audit findings were closed removing fake data — do not
   reintroduce it. Gates are LIVE in dev, so production behaviour is directly
   observable on :3050.
3. **`LeftSidebar` / `AccountSwitcherFooter` are frozen designs.** The backlog
   below IS the founder's explicit go-ahead, but only for the listed changes.
4. **Never fork `SimpleSwapPanel`** (`src/components/launchpad/`). It is the
   LIVE money path (`trade.buy`/`trade.sell`, returns a signature). The
   Terminal's `SwapPanel` was a fake fork and is now gated off.
5. **Badge geometry is settled.** Δ sits at 0.912 of the gold shield's height
   (`BadgeIcon.tsx`, path `M12 3.68 20.78 20.33 H3.23 Z`). Do not re-tune it.
6. **Verify each claim against the source before changing it.** Findings in
   this repo's audit docs have repeatedly been wrong or mis-tiered.

### Traps that have cost real time

- **Inserting an import with a naive script breaks multi-line `import {`
  blocks** (hit 4×). Put a new import on its own line BEFORE the block.
- **A route sweep returning `000` means the dev server died**, not that routes
  fail. Confirm the listener (`lsof -nP -iTCP:3050 -sTCP:LISTEN`) before
  writing any "verified" claim into a commit message.
- **`NEXT_PUBLIC_*` is inlined at build time** — restart the server after
  changing it; it does not hot-reload.
- **`getTerminalEntryByMint` must never be gated** — it is the mock DETECTOR
  for Fast Buy (`isMockEntry`). Gating it makes fixtures look real to the
  on-chain buy path.

## Work remaining, in execution order

### Group A — mechanical

**Item 2 — DONE** at `0718037` (Bag Work icon is filled, size 22, `$` masked
out of the fill). Skip.

**Item 6 — carousel mock data, DEMO_MODE-gated only.** Make the carousel below
the header visible so it can be iterated on. Fixtures must be gated; outside
demo it shows its honest empty state.

**Item 3 — bottom-left nav: swap search for a diamond counter.** Remove the
redundant search bar below Create. Replace with a bar showing diamond icon +
count + rank. Clicking opens a redesigned diamond leaderboard.
Files: `src/components/nav/AccountSwitcherFooter.tsx`, `LeftSidebar.tsx`.
(Item 5 — the 4-way icon grid + Callout leaderboard — shares this layout;
group them if doing both.)

**Item 7 — Communities two-sided carousel.** Replace the Communities trending
carousel with the two-sided trending↔DEX-Boost carousel from the main app
header, then adopt app-wide. Check `TerminalRailAlternator` /
`PageRailAlternator` — one is likely already the two-sided component. Reuse
it; do not re-implement.

### Group B — profile page (items 8, 9, 10) — ONE batch, same stat rows

- **8** Heart counter below the bio, beside the join date + DM icon: total
  accumulated hearts across all post engagements.
- **9** Restore the `+` icon beside hearts/diamonds to add up to TWO
  communities with their design bubbles.
- **10** Remove the Posts bubble from the lower row of five hover icons;
  replace with **Subscriptions** (subscriber count; click → modal listing
  subscribers). Move the Posts count UP to the hearts/diamonds line as
  greyed-out cumulative text.

### Item 11 — wallet dropdown (founder CONFIRMED the reference)

In `src/components/chrome/SigmaTopBar.tsx`'s wallet dropdown, add at the top:
the user's **banner + profile avatar**, plus **following and followers counts**
and other metrics. **Style it after the existing account hover bubbles** —
that is the confirmed reference, no mockup needed.

### Item 1 + Item 16 — Delta badge default & founder whitelist

Both need the **platform Organization to exist** (currently none). Ask the
founder to create it, or ask approval to seed it.

- **1** The Δ badge default should be the GREEN Σ-Δ from the landing
  `ActivityBubbles`, handed out via dashboard whitelisting. Half done:
  `BadgeIcon.tsx` already renders `<SigmaMark>` for `PLATFORM_ORG_SLUGS`
  (`"sigma"`, `"_founder"`). Remaining: the green Σ-Δ variant, and resolving a
  whitelisted user to a visible Δ (today the Δ requires an
  `OrganizationMember` row so it can carry a real org's slug/name/badgeUrl —
  do NOT fork a hardcoded Δ; the per-org badge contract forbids it).
- **16** Founder-only whitelist section in the dashboard granting Δ access
  with **no payment and no gold check**. Most of this exists:
  `/api/admin/org-whitelist` (+`[id]`) and `OrgWhitelistManager.tsx`, mounted
  in `/admin` → Tools drawer. `canPostBounty()` already returns
  `via: "WHITELIST"`. What's missing is the visible Δ (see item 1).

### Item 12 — Go Live conditional logic

**Verified broken.** `onGoLive` has two providers:
`LaunchpadPageLayout:1099` → `startLiveSpace`, and the default in
`TopBarContext:287` → `router.push("/streams/new")`. So everywhere except the
Terminal, Go Live is a full page NAVIGATION. Even `startLiveSpace` navigates
(falls back to `/streams/new` with no anchor launch, else builds
URLSearchParams). **There is no instant Start Space modal on any surface.**

Founder's rule: **navigate if the orb is absent, populate the docking station
if present.** Implement that conditional. The dock-population half is
untestable until a live space exists.

### Item 4 — Badges modal, FIRST tier-cards section only

**Founder clarification:** redesign ONLY the first tier-cards section that
pops on click. **Leave the full billing and checkout flow untouched.**
File: `src/components/org/BadgesModal.tsx` (1,173 lines — it also owns the
`MATRIX_USD` wallet-balance guard at ~:329 and the checkout hand-off at ~:443;
do not touch those).

**Reference — the Grok subscription modal, 3-tier layout:**
- Three cards side by side on a dark backdrop, equal width, generous padding,
  rounded ~16px, subtle 1px border; the middle/right card is emphasised with a
  **white** CTA button while others use a muted grey CTA.
- Each card, top to bottom: **tier name** (small, semibold) · optional offer
  chip top-right (e.g. "67% off 3 months", rounded pill, red/amber tint) ·
  **price** very large and bold with a small muted `USD/month` beside it ·
  one-line value subtitle ("Keep chatting with basic access") · optional
  fine-print line ("67% off for 3 months, then $300.00/month") · full-width
  **CTA button** · then a vertical **feature list**: small circular
  outline-icon on the left, label in white, optional grey sub-label beneath.
- Above the cards, centred: a **"Save with yearly billing"** toggle.
- Sigma's tiers map to: **Matrix $18/mo**, **Gold org $99/mo**, **Δ team seat
  $9/seat/mo**. Keep those real prices and the real entitlement copy.

### Heavy iteration items — do these LAST, one per session

**Item 15 — partial trade modal.** Keep the extended `FullSwapModal` **as-is**.
Redesign ONLY the **semi-extended partial view**, and make it populate inside
the docking station. Cue cards in Creators / Prediction Markets / Pre-sales
route through `LaunchDetailModal`. Other surfaces: `LaunchDexDrawer.tsx`,
`ModalRightColumn.tsx`. The in-dock trade-ticket grammar is recorded LOCKED.
**Do not fork `SimpleSwapPanel`.**

**Item 14 — Max AI.** **Complete redesign** of the window and experience.
**Discard the green particle face entirely** — this supersedes the older
`project_sigma_max_vision` direction. Clicking it should populate the docking
station for review/iteration. Files: `src/components/max/MaxAIModal.tsx`,
`MaxCoPilotDrawer.tsx`, `MaxAvatar.tsx`, `MaxCoHostTile.tsx`.
⚠️ `MaxChatModal`'s canned replies are DEMO_MODE-only because they were
fabricated market commentary next to a live Buy control — do not re-enable
them.

**Item 13 — Live Spaces bubbles + dock.** Redesign the bubbles and fine-tune
the docking station (approve / iterate / add). Create a dedicated design-mode
URL following the existing dev-route pattern (`/liveroom-v2-preview`, with
`notFound()` outside development). Surfaces:
`src/components/launchpad/LiveSpacesDrawer.tsx`,
`src/components/dock/modules/LiveSpacesModule.tsx`, and
`src/components/communities/CommunitiesTopBar.tsx` (three call sites — keep
them in lockstep).

## Also outstanding (not from the 16-item list)

- **LiveKit audio smoke test** has never been run. The v2 room is wired
  (`171f5d8`) and the cloud instance is reachable, but no packet has flowed.
  It needs **two authenticated users, a live stream, and a microphone** — an
  agent cannot do it, and must not mint sessions to fake it. Relay is
  currently pointed at **testnet** while the app RPC is on **devnet**, and the
  hardcoded `JITO_TIP_ACCOUNTS` are mainnet-only — both must be fixed before a
  testnet rehearsal can succeed.
- `FeedTabs` does not yet consume `PostActionsMenu`'s new `onChanged` callback
  (feed still won't reflect ⋮ moderation changes).
- Drafts cannot hold media (no column); the dead-end retry is fixed, but
  persisting media is a schema change.

## Working agreement

Commit clean after each batch with a message explaining the reasoning. Verify
on :3050 before claiming anything. If a founder instruction would produce a
misleading UI (a toggle that does nothing, invented data on a real surface),
say so and propose the honest alternative rather than shipping it.
