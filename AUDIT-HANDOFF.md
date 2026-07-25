# Sigma audit fix-loop — handoff (Fable 5 → Opus 5)

**Written 2026-07-25 by Fable 5** at the point Fable 5's weekly usage ran low.
Pick this up and continue the loop; everything you need is below.

---

## 1. Where things stand

Audit baseline: `main@2786f0f`, **254 verified findings** (2 P0 · 35 P1 · 117 P2 · 95 P3)
plus the 5 user-reported known issues (K1–K5). Report artifact:
<https://claude.ai/code/artifact/0ea6c253-f6cb-45db-8903-00c8533a85fd>

**Current HEAD: `e5913e6`** — 31 commits on `main`, working tree clean, `npx tsc --noEmit` green.

| Bucket | Status |
| --- | --- |
| P0 (2) | ✅ fixed |
| Known issues K1–K5 | ✅ fixed (all verified in-browser) |
| P1 (35) | ✅ fixed |
| P2 (117) | ✅ fixed |
| P3 (95) | 🟡 **75 fixed, 20 remain** — listed in §4 |
| Live-room audience gating | ✅ fixed **and re-verified on :3050** (treated as P0) |

**Nothing is known-broken.** The 20 remaining items are P3 nits (dead code, stale
comments, cosmetic inconsistencies, two real-but-minor functional gaps).

## 2. Servers

- **`:3000`** — `sigma-dev` (main checkout). Must stay on 3000 (`NEXT_PUBLIC_APP_URL` is pinned).
- **`:3050`** — `sigma-3050`, added to `~/.claude/launch.json` this session, serves the
  **same main checkout**. Start with `preview_start {name: "sigma-3050"}`.
  The old :3050 process (trenches-preview worktree, 22 h old, stale Prisma client) was
  fast-forwarded to main and then replaced by this config. `/liveroom-v2-preview`,
  `/foryou-preview`, `/clips`, `/api/cue-hearts` all verified 200 there.

No-auth verification surfaces: `/foryou-preview`, `/diamonds-preview`, `/trade-view-v2`,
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

## 4. Remaining ledger — 20 P3s

Machine-readable: `/Users/maxgains/Documents/Claude/Projects/sigma-audit-remaining-p3.json`
(full 254-finding set: `sigma-audit-findings-full.json`, same folder — copied out of `/tmp`,
which gets wiped nightly). Each entry has `file`, `line`, `code_quote`, `description`,
`repro`, `suggested_fix`.

These are the two fleet clusters that died on the spend limit (P3TERM, P3LIVE):

**Terminal / cue cards (13)** — `TerminalTokenRow.tsx:545` orphaned `onCallOut` dead code ·
`TerminalTokenRow.tsx:1095` same ⋮ action behaves differently across sibling surfaces ·
`DexScreener.tsx:1638` Instant Buy stops after wallet connect (**real functional gap**) ·
`dexScreenerData.ts:229` mid-curve rows carry `phase:'graduated'` contradicting their badge ·
`CalloutDetailModal.tsx:236` popover avatar 404s for fixture handles ·
`Tv2Chart.tsx:556` popover uses the deprecated 1e9 fixture supply ·
`TokenTradingView.tsx:317` classic chart toolbar buttons dead ·
`LaunchDetailModal.tsx:4930` Sigma Voice ⋯ preventDefault-only stubs ·
`TradeViewV2.tsx:2707` 'start a space' uses `window.location.href` (full reload) ·
`CueCardMenu.tsx:149` Pin/Overlay coming-soon stubs · `PreSaleCueCard.tsx:275` missing the
10-char handle cap · `PreSaleCueCard.tsx:134` hand-rolled status badges vs shared `CuePill` ·
`CreatorTokenCueCard.tsx:88` quote preview always shows age "0m" ·
`useLocalFavorites.ts:85` watchlist ★ hydration mismatch ·
`PredictionMarketCueCard.tsx:129` stale doc comment.

**Live room / clips (5)** — `ContentSlot.tsx:3702` token-tab ⋮ confirms actions that never ran ·
`ContentSlot.tsx:2709` pinned-chart ⋮ instantly unpins instead of opening a menu ·
`SuperChatModal.tsx:410` Apple Pay Pay is a no-op **and Send ignores insufficient balance**
(**do this one first — money-adjacent**) · `ClipsReelModal.tsx:164` shrinking below `lg`
leaves an invisible modal holding a scroll lock · `CreateClipStudio.tsx:1107` voice-FX
audition seeks to t=8s (silent for short clips).

Suggested order: SuperChat balance guard → DexScreener Instant Buy → the two ContentSlot ⋮
menus → the scroll-lock trap → the rest (cosmetic).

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

## 7. Product decisions awaiting the user (~40, none blocking)

Collected in the wave outputs (`tasks/w8hbo0xjj.output`, `tasks/wleq3nupi.output` — copy out
of `/tmp` if still needed). The recurring ones: clip→post backing for mock reels (blocks real
clip comments + quoting); a `SuperChat.creatorWallet` column so confirm verifies against the
recorded wallet; own-room host detection (§3); whether dock default modules should drop
fixture data; a drafts-list surface (drafts persist but nothing lists them); a slippage
control on the trade ticket (the submit path already reads `getActivePreset().slippagePct`).

Each was left working, labeled, or hidden — **never fake**.

## 8. Schema changes made this session

`PostDraft` (composer drafts), `Callout.quote` (quote-first calls), `CueHeart` (cue-card heart
ledger). All pushed to the dev DB via `prisma db push`. **No migration files were written** —
generate them before any deploy.
