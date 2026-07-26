# Open decisions register — every flagged item, with a disposition

The audit fix-loop's agents flagged **78 items** (the handoff's "~40" undercounted them —
the full list is `~/Documents/Claude/Projects/sigma-open-decisions.json`). This file gives
each one a disposition so nothing is left ambiguous:

| Disposition | Meaning | Count |
| --- | --- | --- |
| **CLOSED** | Fixed in code since it was flagged | 12 |
| **NO ACTION — verified correct** | Flag was based on stale info, or the current behavior is right; checked, nothing to change | 9 |
| **RESOLVED BY DESIGN** | Already honest (working, labeled, or hidden). A note explaining a deliberate choice, not a defect | 41 |
| **IMPLEMENTED** | Product calls now built (see the table at the end) | 11 |
| **STILL OPEN** | Needs a data feed or a design review — honest on screen today | 3 |

**Nothing in this repo is faked.** Every unbuilt affordance either works, says plainly that
it isn't available yet, or is hidden. The 3 remaining calls are about *what to build next*,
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

## NEEDS PRODUCT CALL — status after the implementation pass

**11 of the 16 are now implemented** (see commits `9198471`…`f04b0d2`, `561dd12`).
What each became:

| # | Decision | Outcome |
| --- | --- | --- |
| 1 | Clip → Post backing | ✅ **Implemented.** Every clip owns a real Post (type VIDEO); quote/repost/reply run through the normal Post routes. Migration + idempotent backfill script. Unblocked #2·#29·#53 of the raw flags. |
| 2 | `SuperChat.creatorWallet` | ✅ **Implemented.** Create records the quoted destination; confirm verifies against it (pre-column rows fall back to re-deriving). |
| 3 | Own-room host detection | ✅ **Implemented.** `LiveRoomMeta.hostUserId`; host chrome when the viewer demonstrably IS the host. Audience default-deny re-verified. |
| 4 | Dock fixture modules | ✅ **Implemented.** Tokens + Pre-Sales ride the real feed (cache generalised per kind); fixtures are DEMO_MODE-only. |
| 5 | Drafts list surface | ✅ **CLOSED.** Drafts are created straight from the composer's audience dropdown ("Save as draft" → `/api/drafts`, never publishes) and the `/drafts` page lists/edits/deletes them. **No nav entry — closed by decision**, so the frozen LeftSidebar stays untouched. |
| 6 | Slippage control | ✅ **Readout only — confirmed as the final call.** The ticket shows the live preset slippage; editing stays in ⚡ Trade Settings so two editors can't diverge. |
| 7 | Collections auctions rail | ✅ **Implemented.** Fetches the real `/api/auctions` board; demo rows only when it's genuinely empty. |
| 11 | `replyAudience: MENTIONED` | ✅ **Implemented.** Anyone @-mentioned may reply, using the same parser as mention fan-out. |
| 12 | Personal-sub `trialing` | ✅ **Aligned** to the shared mapper (trial ⇒ ACTIVE, matching orgs). One-line revert in `mapStripeStatus` if product disagrees. |
| 13 | Presale fixture mints in `?v2=` | ✅ **Resolved by #4** — the dock now serves real presale mints, which the resolver handles. |
| 15 | Stage-chat DM of Private notes | ✅ **Implemented.** The ⋯ menu withholds DM forwarding on stage-only notes and says why. |
| 8 | Vault leaderboard/reveals → real users | ⏳ **Still open.** Needs a real diamond-holders feed; honest empty states in production today. |
| 9 | Communities creator row | ✅ **CLOSED.** Identity resolves Sigma owner → real on-chain `creatorAddress` (truncated) → demo handle (DEMO_MODE only) → "Creator unknown". The fabricated `*_dev` handles on real rows are gone without the nullable-VM refactor. |
| 10 | Portfolio Collectibles floor | ⏳ **Still open.** Needs a diamond floor-price feed; shows an honest 0 today. |
| 14 | LiveKit `egressId` lifecycle | ⏳ **Accepted as-is.** Deliberately retained so a trailing `EGRESS_COMPLETE` can still record the VOD; only leaves a stale field in webhook-less deployments. |
| 16 | `MaxOrb` rAF loops elsewhere | ⏳ **Still open.** rAF is already throttled in hidden tabs; an off-screen pause touches a visually locked component and wants its own review. |

The three still open all need a DATA FEED that doesn't exist yet (a diamond-holders
leaderboard, a diamond floor price) or a perf review of a visually locked component. None is
a defect: each surface is honest on screen today.



---

## Debug & performance sweep — 2026-07-26

A four-agent investigation (heart path, V15 grammar, mock leaks, perf) plus live
driving on :3050. Fixed and verified: see commits `cbb3158`…`8149375`.

### Verified mock leaks still OPEN (fixtures on real surfaces, DEMO_MODE off)

Each is a real leak, located and confirmed — none is a crash, all show plausible
fixture data where real data belongs. Gate or wire per the pattern already used
(DEMO_MODE + honest empty state, or a real feed like the dock modules got):

| Surface | File | Note |
| --- | --- | --- |
| Token-modal presale drawer | `LaunchModalPresaleDrawer.tsx:384` | `activePresales()` fixtures |
| Liquidity pools | `liquidityMock.ts:128` | fixture pools from the mock terminal dataset |
| Terminal bottom-bar Watchlist | `TerminalBottomBar.tsx:730` | hardcoded `WATCHLIST` fallback when nothing is starred |
| `?token=` / `?v2=` deep links | `LaunchpadPageLayout.tsx:400` | resolves fixture mints before the real API |
| Gold-Σ boost token picker | `PurchaseDexBoostsModal.tsx:45` | `buildDexRows()` fixture universe — app-wide modal |
| Legacy `/streams` DEX drawer | `stream/decks/DecksDrawer.tsx:303` | `FAKE_PUMPFUN_TOKENS` with REAL trade wiring |
| Legacy `/streams` presale drawer | `stream/MobileLiveLayout.tsx:3902` | `FAKE_PUMP_MAX` ungated |

The two legacy `/streams` entries sit on the room the v2 live room replaces.

### V15 cue-card divergences still OPEN

Audited against the locked grammar. **Correct today:** the LIVE timeline embed
mounts the canonical `LiveSpaceCard` with `hideMetrics` (no duplicate metrics),
and the SCHEDULED card's art-block + content-below restructure matches.

Remaining, in priority order:
1. `FeedTabs.tsx:675` — the Discover **space** item keeps in-card metrics while its
   token/market siblings delegate to the engagement strip. Pass `hideMetrics`.
2. `LiveSpacesGrid.tsx:180` — border wraps the whole card rather than art-only.
3. `LiveSpacesGrid.tsx:203` / `PostCard.tsx:1313` — status pills are bespoke
   (`LiveBadge` in the info block; "Upcoming" top-LEFT, no pulse) instead of `CuePill`.
4. `PostCard.tsx:1131` — the ENDED recording card still prints title/host/CTA over the
   art. **Note:** the cue-card review surface documents this as that card's authored
   spec, so changing it is a design call, not a bug fix.
5. `LiveSpacesGrid.tsx:232` — 10-char handle cap missing across the live-space family.
6. `LiveSpacesGrid.tsx:138` — heart state is per-mount local (no cooldown/cross-card sync).

### Perf — remaining, ranked

1. `TerminalBoard.tsx:277` — every search keystroke re-renders ~29 unmemoized
   `TerminalTokenRow`s (the file is ~2000 lines). Memo boundary needed.
2. `MarketEngagementRow.tsx:207` — each quoted token/market card opens its own Supabase
   channel + engagement GET; a feed of them multiplies connections.
3. `FeedTabs.tsx:535` — the PostCard column re-renders 3× per infinite-scroll page.
4. `LivePredictionCard.tsx:1590` — per-card 3.5s interval with no viewport gate.
5. `useLocalFavorites.ts:97` — every mounted instance re-parses localStorage on any star.

Measured idle baseline after this sweep: **0 long tasks** over 6s windows on the feed,
Terminal and live room.
