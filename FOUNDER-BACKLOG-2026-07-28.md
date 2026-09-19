# Founder backlog — 15 items, grouped for execution

Captured at `4a33583`. Grouped so each batch is one coherent change with one
verification pass, rather than 15 separate edits to the same files.

## A — Mechanical, no design input needed

| # | Item | Notes |
| --- | --- | --- |
| 2 | Bagwork icon: larger, filled, fuller inner border | `LeftSidebar` nav item. Small, contained. |
| 6 | Top carousel mock data so it's visible | **MUST be DEMO_MODE-gated.** Ungated fixtures are the exact class removed across 68 audit findings; an ungated carousel would put invented tokens on a real surface again. |
| 12 | Go Live → Start Space modal opens instantly | **Verification only, no code.** Also verify join/start auto-populates the dock with Go Live info, advanced menu, graphic upload. |
| 1 | Delta badge default + whitelist hand-out | Half done in `4a33583`: `SigmaMark` already renders for `PLATFORM_ORG_SLUGS`. Remaining: the GREEN Σ-Δ variant from ActivityBubbles, and making it the default handed out via dashboard whitelisting (needs the whitelist→Δ resolution, which needs the platform org to exist). |

## B — Left-nav restructure (items 3 + 5), ONE batch

- Remove the redundant search bar below Create.
- Replace it with a diamond counter bar: icon + count + rank; click opens a
  redesigned diamond leaderboard.
- Replace the bottom row of three icons with a 4-way grid on the right.
- Add a Callout icon opening a leaderboard of returns/multiples.

Grouped because they share the same footer layout — doing them separately
means touching the frozen `LeftSidebar` / `AccountSwitcherFooter` twice.

⚠️ `feedback_never_touch_left_nav`: these files are frozen without explicit
go. The 2026-07-28 backlog IS that go, for these four changes only.

## C — Profile page (items 8, 9, 10), ONE batch

- **8** Heart counter below bio, beside join date + DM icon: total accumulated
  hearts across all post engagements.
- **9** Restore the `+` icon beside hearts/diamonds to add up to TWO
  communities with their design bubbles.
- **10** Remove the Posts bubble from the lower row of five hover icons;
  replace with Subscriptions (subscriber count, click → modal listing
  subscribers). Move the Posts count up to the hearts/diamonds line as
  greyed-out cumulative text.

All three live in the same two stat rows — one pass, one verification.

## D — Carousel unification (item 7)

Replace the Communities trending carousel with the two-sided
trending↔DEX-Boost carousel from the main app header, then adopt app-wide.
Reuses the live component; no new design. Check `TerminalRailAlternator` /
`PageRailAlternator` — one of them is likely already the two-sided component.

## E — BLOCKED: needs a design reference

These are *redesigns*. Inventing them violates
`feedback_reuse_live_components` ("reuse the EXACT live components + match
reference screenshots; never ship a simplified re-implementation").

| # | Item | What's needed |
| --- | --- | --- |
| 4 | Badges & Subscriptions modal redesign | Mockup, or "match X surface" |
| 13 | Live Spaces design-mode URL + dock fine-tuning | Confirm it follows the `/liveroom-v2-preview` dev-route pattern |
| 14 | Max AI window redesign + dock population | Mockup. Note `project_sigma_max_vision`: particle FACE replaces the orb |
| 15 | Partial trade modal → dock, redesign swap + chart | Mockup. Note the locked in-dock trade-ticket grammar in `project_sigma_docking_station` |
| 11 | Wallet dropdown: add banner + avatar | Borderline — can style after the existing account hover bubbles if confirmed |

## Cross-cutting constraints

1. **No ungated fixtures.** Anything visible pre-auth or on a real surface
   must sit behind `DEMO_MODE` with an honest empty state.
2. **No DB writes without founder approval** (standing commitment after the
   2026-07-28 wipe).
3. **Several items need the platform ACTIVE org**, which does not exist yet:
   item 1's whitelist hand-out, and any badge-row verification.
4. **Delta/gold badge geometry is settled** at `4a33583` (Δ at 0.912 of the
   shield). Don't re-tune it while changing the Δ's colour/variant for item 1.


---

# E — DESIGN ITEMS: TEED UP (do not start without a reference)

Component inventory done 2026-07-28 so the next session can begin the moment
the founder supplies references. Nothing here has been redesigned.

## Item 4 — Badges & Subscriptions modal

**Surface:** `src/components/org/BadgesModal.tsx` — **1,173 lines**. Not a
small modal: it owns the Matrix / Gold-org / Δ tier cards, the USDC balance
check (`MATRIX_USD`, wallet balance guard at :329) and the checkout hand-off
(:443). Opened from the bottom-left nav icon.

**Needed from founder:** a mockup or "match surface X". Critically — which
parts are *presentation* vs *flow*? A redesign that also moves the checkout
hand-off risks the live billing rails (Stripe + USDC). Safer instruction:
"restyle the tier cards, leave the purchase flow untouched."

## Item 13 — Live Spaces dropdown + dock fine-tuning

**Surfaces:** `src/components/launchpad/LiveSpacesDrawer.tsx` (the dropdown)
and `src/components/dock/modules/LiveSpacesModule.tsx` (its dock counterpart).
`src/components/communities/CommunitiesTopBar.tsx` also renders a Live Spaces
cluster — three call sites to keep in lockstep.

**Needed:** confirm the design-mode route should follow the existing dev-route
pattern (`/liveroom-v2-preview`, `notFound()` outside development) — if yes
this needs no design input to scaffold, only for the bubble redesign itself.
Plus: what do approve / iterate / add actually persist to?

## Item 14 — Max AI window

**Surfaces:** `src/components/max/MaxAIModal.tsx` (the window),
`MaxCoPilotDrawer.tsx`, `MaxAvatar.tsx`, `MaxCoHostTile.tsx`.

**Needed:** a mockup. ⚠️ `project_sigma_max_vision` records an existing
direction — a matrix-green particle FACE replacing the orb, plus
speech-to-speech. Confirm whether item 14 supersedes that or implements it,
because they may conflict. Also note `MaxChatModal` replies were made
DEMO_MODE-only (they were fabricated market commentary) — a redesign must not
quietly re-enable them.

## Item 15 — Partial trade modal → dock

**Surfaces:** there is no `PartialTrade` component; the real trade surfaces
are `SimpleSwapPanel.tsx` (the REAL executing swap — `trade.buy`/`trade.sell`,
returns a signature), `FullSwapModal.tsx`, `LaunchDexDrawer.tsx` and
`ModalRightColumn.tsx`. Cue cards in Creators / Prediction Markets / Pre-sales
route through `LaunchDetailModal`.

**Needed:** a mockup for the swap + chart area. ⚠️ Two hard constraints:
`project_sigma_docking_station` records the in-dock trade-ticket grammar as
LOCKED, and `SimpleSwapPanel` is the live money path — restyling must not
fork it (the Terminal's `SwapPanel` was a fake fork and is now gated off).

## Item 11 — wallet dropdown banner + avatar (borderline)

**Surface:** `src/components/chrome/SigmaTopBar.tsx` wallet dropdown.
**Needed:** one word of confirmation — "style after the existing account hover
bubbles" is enough of a reference for me to build it without a mockup.


---

# FOUNDER CLARIFICATIONS — 2026-07-28

Recorded verbatim so the next session doesn't re-ask.

- **Item 4** — redesign ONLY the first tier-cards section that pops on click.
  Mimic the **Grok subscription modal** three-tier layout. Leave the full
  billing and checkout flow UNTOUCHED. (Layout spec transcribed from the
  founder's screenshot in `NEXT-SESSION-PROMPT.md`.)
- **Items 15, 14, 13** — heavy iteration; save for LAST, one per session.
- **Item 15** — keep the extended `FullSwapModal` AS-IS. Redesign only the
  **semi-extended partial view**.
- **Item 14** — complete redesign of the window and experience. **Discard the
  green particle face entirely** — this SUPERSEDES `project_sigma_max_vision`.
- **Item 13** — redesign the bubbles and fine-tune the docking station.
- **Item 11** — CONFIRMED: match the account hover bubbles style. Add banner +
  profile avatar at the top, plus following/followers counts and other metrics.
  No mockup needed.
- **Item 12** — navigate if the orb is absent; populate the docking station if
  present.

Item 2 is DONE (`0718037`). Everything else remains.
