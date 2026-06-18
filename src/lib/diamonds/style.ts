// Shared "premium green-black" surface for the Diamond Marketplace — used by BOTH
// the regular cards and the hero's featured-diamond card so they always match.
// A soft green glow over a translucent green→black gradient, tuned to pair with
// the glowing green DiamondGlyph. Applied via style={{ background: DIAMOND_CARD_BG }}.
// The translucency lets the hero's blurred diamonds read through the featured card.
export const DIAMOND_CARD_BG =
  "radial-gradient(58% 64% at 50% 46%, rgba(74,222,128,0.20), transparent 72%)," +
  "linear-gradient(155deg, rgba(34,197,94,0.17) 0%, rgba(7,18,11,0.55) 42%, rgba(0,0,0,0.80) 100%)";
