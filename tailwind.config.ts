import type { Config } from "tailwindcss";
import containerQueries from "@tailwindcss/container-queries";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // ── Two-tone charcoal dark system (balanced mid-ground) ────────
        // The app reads as a BALANCED dark theme — darker than the prior
        // light pass, but well above the old near-black — by splitting two
        // charcoals:
        //   • BACKGROUND tone — #18181B (the page base / recessed wells AND
        //     the left/mobile nav rail, so the nav blends seamlessly into
        //     the page instead of standing out). Tokens: ink-950, ink-900,
        //     ink-850 (nav rail).
        //   • SURFACE tone — #242429, a step lighter for every floating
        //     surface: cards, Q-cards, modals, drawers, popovers,
        //     dropdowns, top bar, panels. Token: ink-800.
        // Structural steps stay distinct (these are BORDERS / hover, not
        // surface fills) and read cleanly on the mid-ground surface:
        //   • ink-700 (#34343C) — hover / active surface + border on surface.
        //   • ink-600 (#43434B) — brightest hairline border.
        ink: {
          DEFAULT: "#242429",
          50: "#FFFFFF",
          100: "#F7F9F9",
          200: "#EFF3F4",
          300: "#CFD9DE",
          400: "#8B98A5",
          500: "#536471",
          600: "#43434B", // brightest hairline border
          700: "#34343C", // hover/active surface + border on surface
          800: "#242429", // ★ SURFACE — cards / modals / top nav / panels / Q-cards
          850: "#18181B", // ★ BACKGROUND — left/mobile nav rail (blends with page)
          900: "#18181B", // ★ BACKGROUND — app background
          950: "#18181B", // ★ BACKGROUND — recessed insets / wells
        },
      },
      borderRadius: {
        // ── THE CORNER SCALE (founder 2026-10-08) ─────────────────────
        // Sigma's square graphics — profile pictures, token logos, NFT
        // cards, pool and reference images — read TOO ROUNDED against the
        // reference art. Every step below is Tailwind's default at ~0.65,
        // which sharpens the whole app from ONE place instead of from
        // ~2,950 call sites:
        //
        //   sm 2→2 (already minimal)   lg  8→5    2xl 16→10
        //   DEFAULT 4→3                xl 12→8    3xl 24→16
        //   md 6→4                     avatar 12→8
        //
        // `full` is deliberately NOT here: pills and the few genuinely
        // circular things are circles, not a radius on a scale.
        //
        // The same 0.65 is applied to the handful of places a radius is
        // computed rather than classed — Avatar/glyphRadius (0.18→0.12),
        // tileRadius/MaxAvatar/DiamondCube (0.26→0.17), SquareAvatar
        // (7→5 on 30) — and to every `rounded-[Npx]` literal, so nothing
        // is left behind at the old proportion.
        sm: "2px",
        DEFAULT: "3px",
        md: "4px",
        lg: "5px",
        xl: "8px",
        "2xl": "10px",
        "3xl": "16px",
        // Square-ish rounded corners for avatars/cards
        avatar: "8px",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  // container-queries was in package.json but never registered, so every
  // `@container` / `@[...px]:` class in the tree (AppShell's main column,
  // TokenTradingView's wide tiers, the cue-grid column tiers) was silently
  // inert. The cue grids' column counts depend on it.
  plugins: [containerQueries],
};

export default config;
