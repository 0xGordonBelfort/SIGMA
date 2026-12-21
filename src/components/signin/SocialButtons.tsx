// Apple, Google and X on the front screen: three icon-only buttons, always
// shown (founder, 2026-12-20), plus the check that a provider is actually
// switched on before the browser is sent to it.
//
// Why the check: signInWithOAuth leaves the page for Supabase's /authorize,
// and a provider that is not enabled there answers with a raw JSON error page
// the visitor cannot get back from. So before opening the consent sheet for a
// provider, the front screen reads the project's public auth settings
// (GET /auth/v1/settings, the anon key as apikey) and, if that provider is
// off, says so in place instead.
import { AppleGlyph, GoogleGlyph, XGlyph } from "./icons";
import s from "./front.module.css";

export type SocialProvider = "apple" | "google" | "x";

/** Supabase provider ids. X is "x" (OAuth 2.0), or "twitter" (OAuth 1.0a)
 *  where only that one is switched on. */
export type OAuthProviderId = "apple" | "google" | "x" | "twitter";

export const PROVIDER_NAME: Record<SocialProvider, string> = {
  apple: "Apple",
  google: "Google",
  x: "X",
};

const ORDER: SocialProvider[] = ["apple", "google", "x"];

function Glyph({ provider }: { provider: SocialProvider }) {
  if (provider === "apple") return <AppleGlyph className={s.glyphApple} />;
  if (provider === "google") return <GoogleGlyph className={s.glyphGoogle} />;
  return <XGlyph className={s.glyphX} />;
}

interface SocialButtonsProps {
  onSelect?: (provider: SocialProvider) => void;
  /** The provider being checked or opened (its button dims). */
  busy?: SocialProvider | null;
  disabled?: boolean;
}

export function SocialButtons({ onSelect, busy = null, disabled = false }: SocialButtonsProps) {
  return (
    <div className={s.iconRow}>
      {ORDER.map((p) => (
        <button
          key={p}
          type="button"
          aria-label={`Continue with ${PROVIDER_NAME[p]}`}
          aria-busy={busy === p ? true : undefined}
          disabled={disabled}
          onClick={onSelect ? () => onSelect(p) : undefined}
          className={s.iconBtn}
        >
          <Glyph provider={p} />
        </button>
      ))}
    </div>
  );
}

/* ── Which providers are switched on ─────────────────────────────────── */

export interface ProviderAvailability {
  apple: boolean;
  google: boolean;
  /** The id to sign in with X, or null when neither X nor Twitter is on. */
  x: "x" | "twitter" | null;
}

const SETTINGS_TIMEOUT_MS = 8000;

async function fetchAvailability(): Promise<ProviderAvailability | null> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SETTINGS_TIMEOUT_MS);
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/auth/v1/settings`, {
      headers: { apikey: key },
      cache: "no-store",
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const ext =
      body && typeof body === "object" && "external" in body
        ? ((body as { external?: Record<string, unknown> }).external ?? {})
        : {};
    return {
      apple: ext.apple === true,
      google: ext.google === true,
      x: ext.x === true ? "x" : ext.twitter === true ? "twitter" : null,
    };
  } catch {
    // Offline, blocked or timed out: the caller says it could not check.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

let cached: Promise<ProviderAvailability | null> | null = null;

/** The project's switched-on providers, fetched once per page load (the
 *  front screen starts it on mount, so a tap rarely waits). A failed read is
 *  retried on the next call. null when the settings could not be read. */
export function loadProviderAvailability(): Promise<ProviderAvailability | null> {
  if (!cached) {
    const attempt = fetchAvailability();
    cached = attempt;
    void attempt.then((result) => {
      if (!result && cached === attempt) cached = null;
    });
  }
  return cached;
}

/** The Supabase provider to use for a button, or null when it is off. */
export function oauthIdFor(
  provider: SocialProvider,
  availability: ProviderAvailability
): OAuthProviderId | null {
  if (provider === "x") return availability.x;
  return availability[provider] ? provider : null;
}
