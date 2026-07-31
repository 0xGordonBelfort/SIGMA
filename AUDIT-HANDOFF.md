# Sigma audit fix-loop — COMPLETE

**Written 2026-07-25. Updated when the last finding closed — the audit is CLEAR.**
Kept as the record of what was fixed, how it was verified, and what still needs
a product decision.

---

## 1. Where things stand

Audit baseline: `main@2786f0f`, **254 verified findings** (2 P0 · 35 P1 · 117 P2 · 95 P3)
plus the 5 user-reported known issues (K1–K5). Report artifact:
<https://claude.ai/code/artifact/0ea6c253-f6cb-45db-8903-00c8533a85fd>

**Current HEAD: `f3aa19e`** — 36 commits on `main`, working tree clean, `npx tsc --noEmit` green.

| Bucket | Status |
| --- | --- |
| P0 (2) | ✅ fixed |
| Known issues K1–K5 | ✅ fixed (all verified in-browser) |
| P1 (35) | ✅ fixed |
| P2 (117) | ✅ fixed |
| P3 (95) | ✅ fixed |
| Live-room audience gating | ✅ fixed **and re-verified on :3050** (treated as P0) |

**All 254 findings + K1–K5 are closed. Nothing is known-broken.**
What remains is the product-decision list in §7 — deliberate open questions, not defects.
Every fix was verified against the running app on **:3050**.

## 2. Servers

- **`:3000`** — `sigma-dev` (main checkout). Must stay on 3000 (`NEXT_PUBLIC_APP_URL` is pinned).
- **`:3050`** — `sigma-3050`, added to `~/.claude/launch.json` this session, serves the
  **same main checkout**. Start with `preview_start {name: "sigma-3050"}`.
  The old :3050 process (trenches-preview worktree, 22 h old, stale Prisma client) was
  fast-forwarded to main and then replaced by this config. `/liveroom-v2-preview`,
  `/preview?view=foryou`, `/clips`, `/api/cue-hearts` all verified 200 there.

No-auth verification surfaces: `/preview?view=foryou`, `/diamonds-preview`, `/trade-view-v2`,
`/liveroom-v2-preview`, `/cue-card-review` (⚠️ the shell top bar is `hidden lg:block` — use a
**≥1400 px viewport** or you will chase phantom failures).

## 3. Live-room audience gating (the P0 the user re-flagged)

Two layers, both landed:

1. **Role** — `NewLiveRoomPreview.tsx:300`
   `viewerIsRoomHost = !embedded || Boolean(roomMeta?.viewerIsHost)`.
   Embedded rooms (opened via `LiveRoomController.openRoom`) are **audience by default**;
   the Host/Audience toggle only renders on the standalone preview. No call site passes
   `viewerIsHost` today, so every joined room is audience — deliberate deny-by-default.
2. **Controls** — `canToggleFastChat={isHost}` and the new **`canPin={isHost}`** on
   `ContentSlot`, plus `canBroadcast` on `CardActionSheet` (`f50747c`). Gates the chart-pin
   dot, the drawer unpin, and the pinned-item ⋮ **Overlay + Unpin** items. "Send via DM"
   stays for everyone (personal action).

**Verified live on :3050** by probing the DOM in both roles:
host → pin 1 / fast-chat 1 / overlay 1 / unpin 1; audience → **0 / 0 / 0 / 0**.

> **Rule for any new room control:** if it changes what *other* viewers see, gate it on
> `isHost` and re-run the probe. Default DENY.

**Open item (needs a product call, not a bug):** a host who opens *their own* room from a
feed card gets audience chrome, because `LiveRoomMeta` carries no creator user-id to compare
against `currentUser.id`. Either add the creator id at the `openRoom` call sites or give
Go Live a path that passes `viewerIsHost: true`. Today Go Live routes to legacy
`/streams/new`, so nobody is locked out of a room they host.

## 4. Remaining ledger — EMPTY

All 95 P3s are fixed. The final 20 (the two fleet clusters that died on the spend
limit) were completed by hand in four verified batches:

- **SuperChat balance guard** — Send disabled + relabeled while the wallet can't cover the
  tip, guard inside `submit()`, Apple-Pay button opens the real Privy on-ramp.
- **DexScreener instant buy** — continues into quote+buy after connecting (it used to
  consume the click and silently never buy); failures surface as toasts.
- **Invisible-modal trap** — both clip modals close when the viewport drops below `lg`
  instead of leaving the page scroll-locked behind hidden UI.
- **Room drawer honesty** — row menus no longer confirm actions that never ran; the
  pinned-chart ⋮ became an × to match its instant-unpin behavior.
- **Hydration** — `useLocalFavorites` starts empty and loads storage on mount (starred
  mints no longer mismatch between server HTML and first client render).
- **Data agreement** — DEX mid-curve rows carry `phase: "live"` so the row badge and the
  BondingBar stop contradicting each other; Tv2Chart's popover prices off real supply.
- **No 404 links** — `ChartCallout.isReal` gates profile navigation; procedural callers
  render inert instead of navigating to a not-found page.
- **Pin consistency** — `PinnedItemsApi.available` (stamped by the provider) makes board
  rows, screener rows and cue-card menus all do the REAL pin where a pinned area exists
  and show the same honest message where it doesn't.
- Plus: dead `onCallOut` removed, SPA navigation for 'start a space', 10-char handle cap
  on presale cards, real launch age in the quote preview, voice-FX seek clamped, and four
  stale doc comments corrected.

Historical data (kept for reference):
`~/Documents/Claude/Projects/sigma-audit-findings-full.json` — all 254 findings.

## 5. How to run the loop (this worked; reuse it)

Subagent fleets are the fast path **when budget allows** — they died twice on the account
spend limit, so check budget before fanning out.

```
1. Build clusters from the findings JSON, grouped by directory (avoid two agents in one file).
2. Pre-create detached worktrees — agents inherit the session cwd (~), so
   isolation:'worktree' FAILS ("not in a git repository"):
     git worktree add -d <scratch>/fixwt-<K> HEAD
   and pass each agent its absolute worktree path in the prompt.
3. Pass big inputs by generating the script file and invoking Workflow{scriptPath},
   never via `args` (there is no @file: mechanism).
4. Integrate: git apply --3way <patch> per cluster.
     ⚠️ --3way PRE-STAGES files → `git reset` before per-cluster commits.
     ⚠️ Resolve conflicts by COMPOSING both sides — two clusters independently
        rewrote the same UserList fetch (one added error handling, one pagination);
        the correct result keeps both.
5. Gate every integration on `npx tsc --noEmit`, then verify in the browser, then commit.
6. If a fleet dies mid-run, SALVAGE: `git -C <worktree> add -A && git diff --cached`
   often contains complete work (rescued 3 clusters in wave 2, 6 in wave 4 this way).
```

Agent prompt rules that produced good patches: fix only the listed findings; no design
changes (match sibling grammar, cite the sibling); reuse live components/hooks; no new deps;
no schema changes without flagging; if a product decision is needed, implement the minimal
**honest** behavior (never fake data, never dead UI) and add it to `flagged`.

## 6. Environment gotchas (cost real time this session)

- **Prisma from a worktree poisons the shared client's embedded `.env` path.** After any
  `prisma generate` in a worktree, re-run it in the real checkout. A running dev server also
  keeps the OLD client in memory — restart it after schema changes.
- **`/tmp` scratchpads are wiped nightly.** Durable audit data now lives in
  `~/Documents/Claude/Projects/sigma-audit-*.json`.
- **The repo is multi-session.** Check `git worktree list` and the current branch before
  creating branches; land cross-tree work via cherry-picks, not full merges.
- `npm run dev` on a fresh server needs ~10–60 s to compile a heavy route; a `000`/timeout is
  usually "still compiling", not "hung" (I nearly killed a healthy server over this).

## 7. Product decisions — see OPEN-DECISIONS.md

The agents flagged **78** items (this section previously said "~40" — an undercount).
Every one now has an explicit disposition in **`OPEN-DECISIONS.md`**:
12 CLOSED (fixed since flagging), 9 NO ACTION (verified — including one flag that was
based on stale memory and would have broken a live billing surface), 41 RESOLVED BY
DESIGN (already honest), and **16 genuine product calls** ranked by what they unlock.

Nothing is faked: every unbuilt affordance works, says it isn't available yet, or is hidden.

## 8. Schema changes made this session

`PostDraft` (composer drafts), `Callout.quote` (quote-first calls), `CueHeart` (cue-card heart
ledger), plus `CalloutReward @@unique([calloutId, multiple])` and a partial unique index on
`MarketEngagement` toggle kinds.

**Migration files are written and verified** — see `prisma/migrations/README.md`, which also
documents a PRE-EXISTING deploy blocker: the migration history was never baselined (this repo
was developed with `db push`), and one row is stuck unfinished, so `migrate deploy` needs a
one-time `migrate resolve` pass on the existing database. A fresh database deploys cleanly
today.
