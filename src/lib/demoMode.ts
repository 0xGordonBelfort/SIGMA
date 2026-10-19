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
// ⚠️ THE LIVE-SPACES DOMAIN IS PER VIEWER (beta header toggle, 2026-10-19).
// Demo live spaces, demo rosters and demo speak requests no longer follow
// this constant directly: they follow the viewer's `sigma_demo` cookie, read
// ONLY through getDemoMode() (server, src/lib/demoModeServer.ts) or
// useDemoMode() (client, src/components/beta/DemoModeContext.tsx). The
// runtime value is `DEMO_MODE && cookie === "1"`, so a build without the
// flag can never show demo content and the cookie is ignored there. No
// cookie means OFF: real data only. The rest of the app still reads
// DEMO_MODE directly.
//
// NEXT_PUBLIC_* is inlined at build time, so the flag is safe to read in
// both server and client modules.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";

/** The per-viewer demo switch (beta header toggle). "1" = demo content ON. */
export const DEMO_COOKIE = "sigma_demo";
/** 12 hours: a demo session, not a standing preference. */
export const DEMO_COOKIE_MAX_AGE_S = 43_200;
