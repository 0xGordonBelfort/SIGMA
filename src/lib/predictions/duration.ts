// Prediction-market duration policy — ONE place for the bounds the
// create composer offers and the mirror API accepts.
//
// Two ceilings exist on purpose:
//
// • POLICY_MAX_DURATION_SEC — the product policy (founder 2026-08-24):
//   markets may run up to 7 DAYS (extended from the original 24h cap).
//
// • DEPLOYED_MAX_DURATION_SEC — what the DEPLOYED prediction-escrow
//   program actually enforces (constants.rs MAX_DURATION_SECS; create
//   aborts with InvalidDuration past it). The program source already
//   carries the 7-day bound, but until that build is REDEPLOYED the
//   chain still refuses anything over 24h — and offering a duration the
//   chain will refuse means the user signs, pays the tx fee, and the
//   create fails.
//
// The composer + API therefore honor min(policy, deployed). After the
// program redeploy, flip DEPLOYED_MAX_DURATION_SEC to 604_800 — the
// slider scale, snapping, presets and server clamp all follow from it.
// Import-safe from client AND server code (pure data).

export const MIN_DURATION_SEC = 300; // 5 minutes (program MIN_DURATION_SECS)

/** Product policy ceiling: 7 days (founder 2026-08-24). */
export const POLICY_MAX_DURATION_SEC = 7 * 24 * 3600; // 604_800

/** What the deployed program enforces TODAY.
 *
 *  FLIPPED TO 7 DAYS 2026-08-30 — the redeploy this constant was waiting for
 *  has happened, and it was verified rather than assumed:
 *
 *    • prediction-escrow HFdqwhtv6f4wFqWVyjS6Vx933TCvz1y3MXCZPQrLeLq1 was
 *      redeployed on devnet at slot 490287432 (DEPLOY_DEVNET.md section 0).
 *    • Its ProgramData bytecode was hashed over RPC and matches the HEAD
 *      build exactly (sha256 588952df16de6274).
 *    • That HEAD build's constants.rs:15 carries
 *      `MAX_DURATION_SECS: i64 = 604_800`.
 *
 *  So the chain now accepts up to 7 days, and offering it no longer means the
 *  user signs, pays a fee and watches the create abort with InvalidDuration —
 *  which is the failure this ceiling existed to prevent. */
export const DEPLOYED_MAX_DURATION_SEC = 604_800; // 7 days

/** The bound every duration input actually uses. */
export const MAX_DURATION_SEC = Math.min(
  POLICY_MAX_DURATION_SEC,
  DEPLOYED_MAX_DURATION_SEC
);
