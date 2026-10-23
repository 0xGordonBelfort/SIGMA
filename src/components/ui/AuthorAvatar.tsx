// Author-aware avatar — the canonical avatar component for any
// place we render "the author of X" (chat messages, post cards,
// participant lists, host info panels, mention chips, profile
// sheets, anywhere a user's face goes next to their name).
//
// Branches on `isSystemAI`:
//   • true  → renders the glowing particle <MaxOrb /> (via
//             <MaxAvatar />) at the requested size. The orb is
//             Max AI's identity across the entire app — same
//             visual used in the cohost tile, the chat modal,
//             and (soon) the live-chat handle row.
//   • false → renders the standard <Avatar /> (square rounded
//             tile with the user's photo or first-letter
//             placeholder). Unchanged from existing surfaces.
//
// Goal: callers stop writing `if (user.id === "max-ai") <Orb />`
// inline. They pass the user object (or the relevant subset of
// fields) and the avatar layer handles the substitution. As more
// surfaces switch from `<Avatar />` to `<AuthorAvatar />`, Max's
// orb propagates automatically — no per-surface edits required.

import { Avatar } from "@/components/ui/Avatar";
import { MaxAvatar } from "@/components/max/MaxAvatar";
import { isMaxAI } from "@/lib/max/identity";

/** The minimum user shape AuthorAvatar needs. Designed so existing
 *  Prisma `User` rows fit without any massaging — every field is
 *  optional except whatever the caller can provide. Callers can
 *  hand over a `User` row, a hand-rolled DTO with a subset, or
 *  even a partial without `isSystemAI` (in which case the
 *  fallback is `isMaxAI` via the id check). */
export interface AuthorAvatarUser {
  id?: string | null;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  isSystemAI?: boolean | null;
}

interface AuthorAvatarProps {
  /** The user whose avatar we're rendering. */
  user: AuthorAvatarUser;
  /** Pixel size — drives both the standard avatar size and the
   *  orb's outer dimension when Max is the author. Default 40
   *  to match Avatar's default and most existing call sites. */
  size?: number;
  /** Extra classes applied to the outer wrapper. Forwarded to
   *  whichever underlying renderer we land on. */
  className?: string;
  /** When true, the orb (Max-only path) gets a brighter halo —
   *  used in hero placements (e.g. the cohost tile, profile
   *  header). No effect on the standard Avatar path. */
  glow?: boolean;
  /** When true, the orb (Max-only path) plays the subtle 4s
   *  breathing pulse. No effect on the standard Avatar path. */
  breathing?: boolean;
  /** Link the graphic to /profile/<username> (beta item 7). Human
   *  avatars only — Max's orb opens Max, not a profile. Off by default so
   *  no avatar already sitting inside a link grows a nested anchor. */
  linkToProfile?: boolean;
}

export function AuthorAvatar({
  user,
  size = 40,
  className,
  glow = false,
  breathing = false,
  linkToProfile = false,
}: AuthorAvatarProps) {
  if (isMaxAI(user)) {
    // Max AI path — render the glowing particle orb. We DON'T
    // forward `alt` / `avatarUrl` here because MaxAvatar resolves
    // its own image internally (canvas-driven particle visual).
    return (
      <MaxAvatar
        size={size}
        glow={glow}
        breathing={breathing}
        className={className}
      />
    );
  }
  // Human user path — standard Avatar. We use displayName then
  // username then "?" as the alt fallback so the placeholder
  // letter and screen-reader text always have something to read.
  const alt = user.displayName || user.username || "?";
  return (
    <Avatar
      src={user.avatarUrl ?? null}
      alt={alt}
      size={size}
      className={className}
      profileHandle={linkToProfile && user.username ? user.username : null}
    />
  );
}
