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
//   aborts with InvalidDuration past it). Offering a duration the chain will
//   refuse means the user signs, pays the tx fee, and the create fails.
//
// AS OF 2026-08-30 THE TWO AGREE AT 7 DAYS. The redeploy this gap was waiting
// for has happened and was verified rather than assumed — see the note on
// DEPLOYED_MAX_DURATION_SEC below. The pair is kept rather than collapsed into
// one constant because the gap can reopen: the next time the policy moves
// ahead of a deployed build, min(policy, deployed) is what stops the composer
// offering something the chain rejects.
//
// The composer + API honor min(policy, deployed); the slider scale, snapping,
// presets and server clamp all follow from it.
// Import-safe from client AND server code (pure data).

export const MIN_DURATION_SEC = 300; // 5 minutes (program MIN_DURATION_SECS)

/** Product policy ceiling: 7 days (founder 2026-08-24). */
export const POLICY_MAX_DURATION_SEC = 7 * 24 * 3600; // 604_800

/** What the deployed program enforces TODAY.
 *
 *  FLIPPED TO 7 DAYS 2026-08-30, then carried through the 2026-09-13 key
 *  migration (docs/KEY-MIGRATION.md). The original on-chain evidence — a devnet
 *  redeploy at slot 490287432 with ProgramData sha256 588952df16de6274 —
 *  belongs to the OLD prediction-escrow id, which is now stranded. The new id
 *  5a18DpSiLiHcKUUQYmhau8uGrjLNukeg9dAemK5b7Gtz was DEPLOYED to devnet
 *  2026-09-13 at slot 497857450 from this same HEAD build, so the ceiling below
 *  again matches what the chain enforces. What holds independently of any
 *  deploy is the source itself:
 *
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
