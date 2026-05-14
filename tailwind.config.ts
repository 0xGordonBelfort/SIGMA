import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Minimalist B&W palette inspired by X
        ink: {
          DEFAULT: "#000000",
          50: "#FFFFFF",
          100: "#F7F9F9",
          200: "#EFF3F4",
          300: "#CFD9DE",
          400: "#8B98A5",
          500: "#536471",
          600: "#2F3336",
          700: "#16181C",
          800: "#0A0A0A",
          900: "#000000",
        },
      },
      borderRadius: {
        // Square-ish rounded corners for avatars/cards
        avatar: "12px",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
