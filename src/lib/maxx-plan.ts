// The MAXX AI plan as the tour slide and /subscribe?plan=maxx both describe it,
// so the two can never drift. Founder, 2026-12-20: "Full benefits list above the
// subscribe button: harness for ChatGPT or Grok agentic trading, Max AI signals
// on perpetuals with proprietary confidence scores from real-time market data,
// copilot for live rooms, organizational gold checkmark, three free delta
// badges for team members with a twenty-dollar purchase flow for more inside
// the dashboard. Price reads forty-nine a month." No data source is named.
// Icons stay with each screen; the words live here.
//
// The gold checkmark left this plan on 2026-12-25, in the founder's words: "18$
// matrix badge. 49$ Maxx ai … we give them black check white outline, white
// check. And make the gold [tier] a VC round affiliate badge. Something we can
// expand later." So its badge is the black one (verification/BlackCheck).

export const MAXX_USD = 49;
export const MAXX_PRICE = `$${MAXX_USD} a month`;

/** The team's Delta badges: how many come with the plan, and what each one
 *  after them costs a month (founder, 2026-12-25: "the 20$ a month per extra
 *  (after 3) delta badges"). Nothing bills them yet: MAXX AI has no checkout
 *  (docs/maxx-ai-one-subscription.md). */
export const MAXX_DELTA = { free: 3, eachUsd: 20 } as const;

export const MAXX_BENEFITS = {
  harness: {
    title: "Bring your own AI",
    body: "A custom harness lets you pipe in your existing ChatGPT or Grok subscription for agentic trading on Sigma.",
  },
  signals: {
    title: "Signals on perpetuals",
    body: "Proprietary confidence scores on every trade setup, from real-time market data.",
  },
  copilot: {
    title: "Live room copilot",
    body: "Unlocks the copilot for managing your live rooms with Grok and ChatGPT.",
  },
  blackCheck: {
    title: "Black checkmark",
    body: "The black check beside your name.",
  },
  delta: {
    title: "Three Delta badges, free",
    body: "Give three team members a Delta badge. Add more for $20 a month each from your dashboard.",
  },
} as const;
