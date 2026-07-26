# Open decisions register — every flagged item, with a disposition

The audit fix-loop's agents flagged **78 items** (the handoff's "~40" undercounted them —
the full list is `~/Documents/Claude/Projects/sigma-open-decisions.json`). This file gives
each one a disposition so nothing is left ambiguous:

| Disposition | Meaning | Count |
| --- | --- | --- |
| **CLOSED** | Fixed in code since it was flagged | 12 |
| **NO ACTION — verified correct** | Flag was based on stale info, or the current behavior is right; checked, nothing to change | 9 |
| **RESOLVED BY DESIGN** | Already honest (working, labeled, or hidden). A note explaining a deliberate choice, not a defect | 41 |
| **NEEDS PRODUCT CALL** | Genuinely yours to decide — the surface is honest today either way | 16 |

**Nothing in this repo is faked.** Every unbuilt affordance either works, says plainly that
it isn't available yet, or is hidden. The 16 product calls are about *what to build next*,
not about anything currently lying to a user.

---

## CLOSED — fixed since flagging (12)

| # | Item | Where |
| --- | --- | --- |
| 56 | DM thread's initial fetch had no `.catch` — skeleton spun forever on failure | `ConversationThread.tsx` → error state + Try again |
| 60 | `ExpandedMarketModal` + `ClipQuoteComposer` scroll-lock outlived their lg-gated shells | both → below-`lg` auto-close guard |
| 75 | `setMonth` month-end overflow at 4 more call sites (Jan 31 → Mar 3) | `addOneMonth` promoted to `@/lib/utils`, adopted everywhere |
| 61 | `MarketEngagement` had no DB-level uniqueness for toggle kinds | **partial** unique index (toggles only — a blanket one would break repeat replies) |
| 62 | `CalloutReward` had no idempotency backstop | `@@unique([calloutId, multiple])` |
| 30 | Legacy `CreateClipModal` is dead code that must not be re-wired | deprecation header (deletion left to the repo owner) |
| 31 | `ClipRecorder` pointed at that dead file as "the REAL old editor" | now points at `CreateClipStudio` |
| 3 | ENDED-recording card's href for cmd/middle-click | href is the room page; plain click opens the in-app replay |
| 49 | Clip `renderStatus` unsurfaced | "Rendering…" badge shipped |
| 78 | `PriorityFeeModal` accepted a 0 Max Cap | lib fix made 0 honest (≈0 fee, matching the $0.00 readout) |
| 8/10 | Auction listing-confirm retry/discard traps | terminal failures drop the pending signature |
| 16 | Clip duration edge when metadata is missing | measured duration + clamped voice-FX seek |

## NO ACTION — verified correct, flag was stale or wrong (9)

- **#73 — "SubscriptionCard still sells the dead $18 membership."** ❗ **Verified false.**
  `$18` is the **current Green Matrix** price, live in `BadgesModal` (`MATRIX_USD`), the
  `/subscribe` page and Bag Work entitlement. The agent conflated the June 2026 pivot note
  ("$18 sub is DEAD") with the later badge-billing work that re-established Matrix at $18.
  Hiding this card would have broken a live billing surface. **Left as-is.**
- **#74** — the `auth.ts` email-resync bug was already fixed at that worktree's HEAD.
- **#22, #35, #36, #38, #39, #54, #76** — deliberate implementation choices the agent
  documented while fixing something else (bonding-bar value source, hidden website icon when
  absent, bundled-filter threshold, ⋮ acting on the token, unconditional profile links,
  MENTION fan-out excluding double-notified authors, `unpaid` → `PAST_DUE`). Each was checked
  and is consistent with the surrounding code.

## RESOLVED BY DESIGN — honest today, no defect (41)

These are notes explaining a deliberate honest state. Representative examples:

- Unbuilt actions that now **say so** instead of faking success: Decks Swap / Add Liquidity /
  Create, live-room chat ⋮ items, Exit strategy, Sound alerts, price-alert evaluation,
  super-chat Report, MintingCueCard "Notify me", vault Repost.
- Surfaces **hidden** rather than faked: composer Clips/Communities destinations, "Pin to
  Live Space", live-room Edit Title, landing OAuth buttons, Trading-View Buy/Sell overlay,
  terminal bottom-bar Repost/Share.
- Demo data **gated behind `DEMO_MODE`** with honest empty states in production: vault
  leaderboard/reveals, collections landing, dock fixture modules, live spaces, market
  creators/hearts/rewards, swap candles (now labeled "Simulated").
- Deliberate scope notes: z-index bump, MULTI_OUTCOME lead display, quote-post shape,
  escrow trader currency conversion, transitional super-chat rows, etc.

## NEEDS PRODUCT CALL — yours to decide (16)

Ranked by how much they unlock. Each is honest today; none blocks beta.

1. **Clip → Post backing.** Clip-table reels aren't Posts, so quoting/reposting/commenting on
   them can't persist. Either give `Clip` a backing `Post` or add `ClipComment`. Unblocks
   #1, #2, #29, #53 together — the single highest-value decision here.
2. **`SuperChat.creatorWallet` column.** Create and confirm re-derive the payout wallet
   independently, so a creator who links a wallet mid-flight fails verification (#18, #20).
3. **Own-room host detection.** `LiveRoomMeta` carries no creator id, so a host opening their
   own room from a card gets audience chrome (#11, #12). Needs either the creator id at
   `openRoom` call sites or a Go-Live path passing `viewerIsHost`.
4. **Dock default modules** still render fixtures — drive from the real feed or drop from
   `DEFAULT_DOCK_MODULES` (#14, #15).
5. **Drafts list surface.** Drafts persist and restore, but nothing lists them (#—, §8).
6. **Slippage control on the trade ticket.** The submit path already reads
   `getActivePreset().slippagePct`; only the editor is missing (#33).
7. **Collections auctions rail** → real auction feed (#40).
8. **Vault leaderboard/reveals** → real users (#42, #43).
9. **Communities creator row** nullability (#21).
10. **Portfolio Collectibles floor** feed (#24).
11. **`replyAudience: MENTIONED`** currently means author-only (#55).
12. **Personal-sub `trialing` mapping** — org branch maps it ACTIVE, personal leaves it
    untouched; aligning them is monetization-visible (#77).
13. **Presale fixture mints** aren't in the `?v2=` resolver chain (#15).
14. **LiveKit `egressId` lifecycle** when webhooks aren't configured (#67).
15. **Stage-chat DM forwarding** of Private messages (#47).
16. **`MaxOrb` rAF loops** in other per-row surfaces (#66).

---

*Generated 2026-07-25 at the close of the audit fix-loop. Source of truth for the raw
flags: `~/Documents/Claude/Projects/sigma-open-decisions.json`.*
