// Demo content: the BUILD CEILING, and the per-viewer switch on top of it.
//
// DEMO_MODE (below) is the build-time ceiling: when NEXT_PUBLIC_DEMO_MODE=1
// the build is allowed to show fixture content (mock feed posts, fake live
// spaces, demo notifications, seeded engagement, the simulated callout price
// curve, etc.) — useful for investor demos and design review on an empty
// database. When unset/0, every mock injection gated on this flag is skipped
// and the app renders only real data. Real-data code paths (pagination,
// cursors, payments, on-chain calls) must never depend on this flag.
//
// ⚠️ DEMO CONTENT IS PER VIEWER (beta header toggle, 2026-10-19; app-wide
// since the same day). Fixture content — DMs, notifications, posts, profiles,
// leaderboards, tokens, live spaces, every surface — no longer follows this
// constant directly: it follows the viewer's `sigma_demo` cookie, read ONLY
// through getDemoMode() (server, src/lib/demoModeServer.ts) or useDemoMode()
// (client, src/components/beta/DemoModeContext.tsx), passed down as a
// REQUIRED `demo` argument. The runtime value is `DEMO_MODE && cookie ===
// "1"` (admins only), so a build without the flag can never show demo content
// and the cookie is ignored there. No cookie means OFF: real data only.
// DEMO_MODE itself is read directly only by authority / money paths, which
// must never follow a cookie, and by dev previews — scripts/verify-demo-gate.ts
// pins that list.
//
// NEXT_PUBLIC_* is inlined at build time, so the flag is safe to read in
// both server and client modules.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";

/** The per-viewer demo switch (beta header toggle). "1" = demo content ON. */
export const DEMO_COOKIE = "sigma_demo";
/** 12 hours: a demo session, not a standing preference. */
export const DEMO_COOKIE_MAX_AGE_S = 43_200;
