// Inter, the sign-in design's typeface (variable: weight 100–900 and the
// optical-size axis, opsz 14–32, which `font-optical-sizing: auto` uses so a
// 33px tagline gets Inter Display's cut). Loaded from the repo with
// next/font/local: next/font/google fetches at build time and broke builds
// before. The founder approved this download on 2026-12-20; the file is
// rsms.me/inter's InterVariable.woff2, SIL Open Font License 1.1
// (Inter-LICENSE.txt beside it).
//
// Applied only to the new sign-in, onboarding, award and tour screens:
// spread `inter.className` on their root element.
import localFont from "next/font/local";

export const inter = localFont({
  src: "./InterVariable.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});
