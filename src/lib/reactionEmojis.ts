// The reaction picker's emoji, as a plain module. ReactionButton.tsx is a
// "use client" component, and a route handler that imports a client module
// gets client REFERENCES, not values — `REACTION_EMOJIS is not iterable` at
// request time (hit 2026-10-23 wiring DM reactions). Server code reads the
// list from here; the component re-exports it, so its consumers are unmoved.
//
// Order is "popular first" — ❤️ stays the lead because it's the
// short-tap default, then the other big-usage reactions (laugh,
// fire, 100, clap), then the lower-frequency long-tail.
export const REACTION_EMOJIS = [
  "❤️",
  "😂",
  "🔥",
  "💯",
  "👏",
  "😢",
  "😡",
  "💀",
  "👍",
  "👎",
  "⭕",
] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];
