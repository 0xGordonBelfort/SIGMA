// Handles users cannot claim — protects app routes, brand names, common
// system identities, and obvious squatting targets.
//
// Match is exact (case-insensitive). For pattern blocks, use HANDLE_PATTERNS.

export const RESERVED_HANDLES = new Set<string>([
  // Sigma brand
  "sigma", "sigmaapp", "sigmaofficial", "sigma_team", "sigmateam",
  "founder", "founders", "official", "team", "support", "staff",

  // App routes (must not collide with Next.js paths)
  "admin", "administrator", "api", "auth", "login", "signup", "signin",
  "logout", "feed", "home", "explore", "search", "settings", "messages",
  "message", "dm", "dms", "notifications", "notification",
  "bookmarks", "bookmark", "lists", "list", "communities", "community",
  "streams", "stream", "live", "video", "videos", "studio",
  "orgs", "org", "organization", "organizations", "profile", "profiles",
  "post", "posts", "trending", "foryou", "for-you", "discover",

  // System / generic / privileged
  "root", "superuser", "su", "sys", "system", "moderator", "mod",
  "owner", "creator", "host", "verified", "official_sigma",
  "help", "helpdesk", "abuse", "security", "privacy", "tos", "terms",
  "ads", "advertising", "billing", "payments", "pay", "wallet", "wallets",
  "treasury", "deposit", "withdraw", "swap",

  // Common impersonation targets
  "anthropic", "claude", "openai", "gpt", "google", "apple", "meta",
  "facebook", "twitter", "x", "elonmusk", "elon", "vitalik", "satoshi",
  "satoshinakamoto",

  // Maxx AI, however it is spelled
  "maxx", "maxxai", "maxx_ai", "maxai", "max_ai",

  // Obvious cyber/spam
  "test", "test1", "test123", "demo", "sample", "example", "default",
  "guest", "anonymous", "anon", "user", "username", "someone", "nobody",
  "null", "undefined", "none", "delete", "deleted",
]);

// Pattern checks (regex). Reject if any matches.
const HANDLE_PATTERNS: RegExp[] = [
  /^sigma[_-]?/i,         // anything starting with "sigma"
  /^official[_-]?/i,      // "official_*"
  /^admin[_-]?/i,         // "admin_*"
  /^team[_-]?/i,          // "team_*"
];

export function isReservedHandle(handle: string): boolean {
  const h = handle.trim().toLowerCase();
  if (!h) return true;
  if (RESERVED_HANDLES.has(h)) return true;
  for (const re of HANDLE_PATTERNS) {
    if (re.test(h)) return true;
  }
  return false;
}

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

export function isValidHandleFormat(handle: string): boolean {
  return HANDLE_REGEX.test(handle);
}

/**
 * Returns a human-readable reason if the handle isn't acceptable, or null if it is.
 * (Does not check uniqueness — that requires a DB lookup.)
 */
export function describeHandleProblem(handle: string): string | null {
  const h = handle.trim().toLowerCase();
  if (!h) return "Handle is required.";
  if (h.length < 3) return "Handle must be at least 3 characters.";
  if (h.length > 20) return "Handle must be 20 characters or fewer.";
  if (!/^[a-z0-9_]+$/.test(h))
    return "Handles can only use lowercase letters, numbers, and underscores.";
  if (isReservedHandle(h)) return "That handle is reserved.";
  return null;
}
