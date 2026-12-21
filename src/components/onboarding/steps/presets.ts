// The profile steps' fixed choices: the venue tiles, the banner and picture
// presets, and where each preset's hosted image lives. No "use client" and no
// server-only imports, so the /onboarding page, the client steps and
// POST /api/me/onboarded all read the same list.
//
// The swatches and the card preview draw the presets in CSS, exactly as the
// approved canvas does (gen.py BANNERS / AVATARS). What gets SAVED is the
// hosted twin in public/presets/ (PATCH /api/me only takes absolute URLs),
// built from the app's public origin.
import type { CSSProperties } from "react";

/* ── Platforms (step 1) ──────────────────────────────────────────────── */

// Founder, 2026-12-20: Polymarket and Kalshi stay; ChatGPT, Grok and Claude
// take the place of Opinion, Limitless, Myriad and Predict. The three AI marks
// are the makers' own (Wikimedia Commons: ChatGPT-Logo.svg,
// Claude_AI_symbol.svg, Grok-feb-2025-logo.svg's mark), ChatGPT and Grok in
// their white form for the dark tiles, rendered at 3x the 22px they show at.
export const PLATFORMS = [
  { id: "polymarket", label: "Polymarket", logo: "/signin/platforms/polymarket.png", w: 47, h: 56 },
  { id: "kalshi", label: "Kalshi", logo: "/signin/platforms/kalshi.png", w: 41, h: 44 },
  { id: "chatgpt", label: "ChatGPT", logo: "/signin/platforms/chatgpt.png", w: 66, h: 66 },
  { id: "grok", label: "Grok", logo: "/signin/platforms/grok.png", w: 68, h: 66 },
  { id: "claude", label: "Claude", logo: "/signin/platforms/claude.png", w: 66, h: 66 },
  { id: "other", label: "Other", logo: null, w: 0, h: 0 },
] as const;

export type PlatformId = (typeof PLATFORMS)[number]["id"];

/** user_metadata key the picks are saved under (client-side, best effort). */
export const PLATFORMS_META_KEY = "platforms";

const PLATFORM_IDS: ReadonlySet<string> = new Set(PLATFORMS.map((p) => p.id));

/** The known ids in `raw`, de-duplicated, in tile order. Anything else is
 *  dropped, so a hand-edited user_metadata value cannot reach the UI. */
export function cleanPlatformIds(raw: unknown): PlatformId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(raw.filter((v): v is string => typeof v === "string" && PLATFORM_IDS.has(v)));
  return PLATFORMS.filter((p) => seen.has(p.id)).map((p) => p.id);
}

/* ── Banner and picture presets (step 4) ─────────────────────────────── */

export type BannerPresetId = "ripple" | "charcoal" | "graphite" | "silver";
export type AvatarPresetId = "graphite" | "rose" | "amber";

export const BANNER_PRESETS: ReadonlyArray<{
  id: BannerPresetId;
  label: string;
  style: CSSProperties;
}> = [
  {
    id: "ripple",
    label: "Ripple",
    style: {
      backgroundColor: "#0a0a0b",
      backgroundImage:
        "radial-gradient(rgba(255,255,255,0.42) 1.1px, transparent 1.5px), radial-gradient(110% 95% at 30% 35%, rgba(255,255,255,0.10), transparent 70%)",
      backgroundSize: "9px 9px, 100% 100%",
    },
  },
  { id: "charcoal", label: "Charcoal", style: { backgroundImage: "linear-gradient(135deg, #0d0d10, #2a2a31)" } },
  { id: "graphite", label: "Graphite", style: { backgroundColor: "#26262b" } },
  { id: "silver", label: "Silver", style: { backgroundImage: "linear-gradient(135deg, #7c7c84, #d4d4da)" } },
];

export const AVATAR_PRESETS: ReadonlyArray<{ id: AvatarPresetId; label: string; fill: string }> = [
  { id: "graphite", label: "Graphite", fill: "#3f3f46" },
  { id: "rose", label: "Rose", fill: "#9f1239" },
  { id: "amber", label: "Amber", fill: "#b45309" },
];

/** What a skipped banner or picture gets (founder, 2026-12-20). */
export const DEFAULT_BANNER: BannerPresetId = "ripple";
export const DEFAULT_AVATAR: AvatarPresetId = "graphite";

/** Preset images are stored as absolute URLs on the real site, whatever the
 *  origin that saves them: previews and local runs share the live database, so
 *  an address on their own temporary host would break on beta. next.config.ts
 *  allows exactly https://sigmadex.io/presets/** for next/image. */
export const PRESETS_ORIGIN = "https://sigmadex.io";

export const bannerPresetPath = (id: BannerPresetId) => `/presets/banner-${id}.webp`;
export const avatarPresetPath = (id: AvatarPresetId) => `/presets/avatar-${id}.webp`;

/** The preset an image URL points at (any origin), or null. Lets a returning
 *  account see its saved preset selected instead of as an upload. */
export function bannerPresetOf(url: string | null | undefined): BannerPresetId | null {
  const m = /\/presets\/banner-(ripple|charcoal|graphite|silver)\.webp$/.exec(pathOf(url));
  return m ? (m[1] as BannerPresetId) : null;
}

export function avatarPresetOf(url: string | null | undefined): AvatarPresetId | null {
  const m = /\/presets\/avatar-(graphite|rose|amber)\.webp$/.exec(pathOf(url));
  return m ? (m[1] as AvatarPresetId) : null;
}

function pathOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url, "http://sigma.invalid").pathname;
  } catch {
    return "";
  }
}

/* ── What the user has picked on the picture step ───────────────────── */

export type BannerChoice =
  | { kind: "preset"; id: BannerPresetId }
  | { kind: "custom"; url: string };

export type AvatarChoice =
  | { kind: "preset"; id: AvatarPresetId }
  | { kind: "custom"; url: string }
  /** The X profile picture, already copied into Sigma's storage. */
  | { kind: "x"; url: string };

export function bannerChoiceFrom(url: string | null | undefined): BannerChoice {
  if (!url) return { kind: "preset", id: DEFAULT_BANNER };
  const id = bannerPresetOf(url);
  return id ? { kind: "preset", id } : { kind: "custom", url };
}

export function avatarChoiceFrom(url: string | null | undefined): AvatarChoice {
  if (!url) return { kind: "preset", id: DEFAULT_AVATAR };
  const id = avatarPresetOf(url);
  return id ? { kind: "preset", id } : { kind: "custom", url };
}

/** The absolute URL to save for a choice. */
export function bannerUrlFor(choice: BannerChoice): string {
  return choice.kind === "preset" ? `${PRESETS_ORIGIN}${bannerPresetPath(choice.id)}` : choice.url;
}

export function avatarUrlFor(choice: AvatarChoice): string {
  return choice.kind === "preset" ? `${PRESETS_ORIGIN}${avatarPresetPath(choice.id)}` : choice.url;
}
