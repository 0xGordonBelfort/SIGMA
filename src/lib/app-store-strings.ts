// Canonical App Store + native iOS strings for Sigma.
//
// Centralizing them here gives the iOS shipping engineer (or any
// future cross-platform wrapper) a single source of truth for:
//   • Info.plist usage descriptions (mic, camera, push)
//   • App Store Connect "How we handle your data" / privacy blurb
//
// ⚠️ MOSTLY REFERENCE MATERIAL. Since 2026-12-20 the public /privacy page
// imports PRIVACY_POLICY_TEXT from here; nothing else does (verified 2026-08-29
// across src/, server/ and scripts/). That is partly by design: half of it is
// for the iOS shipping engineer, who cannot import TypeScript from the web
// app. But it means there is NO lift-and-sync mechanism — /settings/privacy
// renders its policy as inline JSX and never reads APP_STORE_PRIVACY_BLURB or
// PRIVACY_POLICY_TEXT below.
//
// IMPORTANT — the copy therefore lives in THREE hand-maintained places and can
// silently drift: the constants below; the Info.plist / App Store Connect
// fields you paste them into; and the JSX in
// src/app/(app)/settings/privacy/page.tsx. If you change one, change all of
// them in the same commit so the App Store, the iOS prompt, and the in-app
// policy never disagree.

/**
 * iOS Info.plist usage descriptions.
 *
 * Wire each value into the Xcode project under:
 *   - NSMicrophoneUsageDescription      → MIC
 *   - NSCameraUsageDescription          → CAMERA
 *   - For Push, the Info.plist key is implicit (UIBackgroundModes /
 *     aps-environment in entitlements); the user-facing prompt copy
 *     here belongs in the system-prompt request screen / onboarding.
 *
 * Apple's review team will reject builds whose strings don't clearly
 * explain what the permission is used for in human language, so the
 * wording is deliberately concrete and benefit-led.
 */
export const APP_STORE_PERMISSION_STRINGS = {
  /** NSMicrophoneUsageDescription — shown in the OS permission prompt
   *  the first time Sigma asks for the mic. */
  MICROPHONE:
    "Sigma needs access to your microphone so you can speak in live audio and video spaces.",
  /** NSCameraUsageDescription — shown in the OS permission prompt the
   *  first time Sigma asks for the camera. */
  CAMERA:
    "Sigma needs access to your camera so you can turn on your video when speaking in live spaces.",
  /** Push notification request copy — surfaced inside Sigma's own
   *  pre-prompt before the system-level notifications request, and
   *  in the App Store listing's privacy section. */
  PUSH_NOTIFICATIONS:
    "Sigma uses push notifications to let you know when someone you follow goes live or when you receive a request to speak.",
} as const;

/**
 * App Store listing — short "How we handle your data" blurb.
 *
 * Drop this into App Store Connect's Privacy section / app
 * description as a single block.
 */
export const APP_STORE_PRIVACY_BLURB = `How we handle your data

Sigma only accesses your microphone and camera while you are actively inside a live space. Nothing is recorded unless the host chooses to record.

We may collect anonymized, aggregated usage data to improve the app. This data cannot be used to identify you personally.

You can delete your account and all associated data at any time.`;

// NOTE: PRIVACY_POLICY_TEXT and APP_STORE_PRIVACY_BLURB intentionally
// share the same three core sentences. The privacy page renders the
// same wording inside the in-app settings (/settings/privacy). When
// updating the policy, update both constants and the JSX in
// `src/app/(app)/settings/privacy/page.tsx` together so the App
// Store, the iOS prompts, and the in-app policy never disagree.

/**
 * Long-form privacy policy — the same text that renders inside
 * /settings/privacy. Kept here so any future static legal page
 * (e.g. /privacy on the marketing site) can import it without
 * duplicating the wording.
 */
export const PRIVACY_POLICY_TEXT = `Sigma only accesses your microphone and camera while you are actively inside a live space. Nothing is recorded unless the host chooses to record.

We may collect anonymized, aggregated usage data to improve the app. This data cannot be used to identify you personally.

You can delete your account and all associated data at any time.`;
