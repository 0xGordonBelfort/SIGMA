# Max AI — 03 · Merge plan

Branch `design/max-ai-standalone`, cut from main at `b24769cc`. Nothing is merged and no PR
is open. This is what the branch touches and how to bring it in after review.

## What touches Sigma

Three existing files, 60-odd added lines, all inert with the flags off:

| File | Change | With flags off |
|---|---|---|
| `src/components/nav/LeftSidebar.tsx` | import `MAX_AI_CHART_VIEW`, `CandlestickChart`; one flagged `<Link>` row after the MAXX AI button | row not rendered |
| `src/components/launchpad/tradeViewV2/Tv2Chart.tsx` | optional prop `onChartHandle` + exported `Tv2ChartHandle` type; called after the chart is built and with `null` on teardown | prop unset on every existing mount — a no-op ref call |
| `src/components/launchpad/tradeViewV2/TradeViewV2.tsx` | import `MAX_AI_EMBED`; lazy `MaxAiTv2Embed`; `ChartPanel` picks the embed or the original `<Tv2Chart …/>` line | original line renders |

Everything else is new and isolated:

- `src/features/max-ai/**` — the module.
- `src/app/max-ai/page.tsx`, `src/app/max-ai/site/page.tsx` — 404 unless
  `NEXT_PUBLIC_MAX_AI_CHART_VIEW=1` or `next dev`.
- `src/app/max-ai-preview/page.tsx` — dev only.
- `docs/max-ai/**`.

Not touched: `programs/`, `contracts/`, `prisma/`, env files, deploy config, `globals.css`,
`tailwind.config.ts`, `src/components/max/**`, `src/components/dock/MaxDockView.tsx`,
`src/app/api/max/**`, anything under live spaces. No global CSS, no new dependency
(lightweight-charts and lucide-react were already installed).

Added on 2026-11-18 (perps and automation):

| File | Change | With flags off |
|---|---|---|
| `src/components/launchpad/LaunchpadPageLayout.tsx` | import `SIGMA_PERPS` + lazy `PerpsTab`; the `perps` branch renders it, and the tab's strike-through and "coming soon" note are skipped | placeholder, strike-through and note render as before |

New and isolated: `src/features/perps/**`, `src/features/automation/**`,
`src/app/perps-preview/**` (dev only). `.env.example` gains the variable names only.
See `04-perps-plan.md`.

## Flags

| Flag | Effect |
|---|---|
| `NEXT_PUBLIC_MAX_AI_CHART_VIEW=1` | `/max-ai` and `/max-ai/site` reachable outside dev; nav row shown |
| `NEXT_PUBLIC_MAX_AI_EMBED=1` | widget on the expanded trading view |

| `NEXT_PUBLIC_SIGMA_PERPS=1` | Perps tab filled with read-only Hyperliquid testnet markets |

All unset in every environment today. Setting them is a deploy-config step for the founder.

## Checks run on this branch

- `tsc --noEmit`: no errors in the module, the three routes or the three touched files.
- `eslint` on the module and routes: clean.
- Browser, 1440×900, flags on locally: standalone view, all five forced states, prefill →
  review → confirm → order row, toggle off / on, widget on a candle chart and on a plain SVG
  line, widget on `/trade-view-v2` with bubbles hidden on and restored off. Fresh-tab console:
  no errors from Max AI.
- Not run: the repo's test suites and gates (nothing they cover was changed), a production
  build, any phone-size pass, and a flags-off visual diff of `/trade-view-v2` and the sidebar
  (the flags-off paths are the original JSX, by reading).

## Before merging

1. Answer the open questions in `01-design-spec.md` §9 — 1 (replace or add) and 2–4
   (NO TRADE wording, blocking, prefill) change the design.
2. Iterate with Grok Bot Empire on the bot protocol; the bot panel is UI only.
3. Replace `core/detect.ts` and `mock/*` with real sources. The types in `types.ts` are the
   contract; the UI does not change.
4. Decide where `/max-ai` lives: public (as now) or under `(app)` behind sign-in. Under
   `(app)` it gets AppShell and TwoToneTheme; the literal-hex styling renders the same there.
5. Extend the embed to `charts/TradingViewCandles.tsx` (same optional handle) once the
   live-room behaviour is agreed.
6. Rebase onto main, re-run the three required checks, open a PR. The three touched files are
   busy ones; the hunks are small and self-contained, so conflicts should be mechanical.

## Rolling back

Unset the flags. To remove the code: delete `src/features/max-ai`, the three routes and the
docs, and revert the three hunks above.
