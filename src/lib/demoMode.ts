// Single kill-switch for demo/mock content in production paths.
//
// When NEXT_PUBLIC_DEMO_MODE=1, the app seeds fixture content (mock feed
// posts, fake live spaces, demo notifications, seeded engagement, the
// simulated callout price curve, etc.) alongside real data — useful for
// investor demos and design review on an empty database.
//
// When unset/0, every mock injection gated on this flag is skipped and the
// app renders only real data. Real-data code paths (pagination, cursors,
// payments, on-chain calls) must never depend on this flag.
//
// NEXT_PUBLIC_* is inlined at build time, so the flag is safe to read in
// both server and client modules.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
