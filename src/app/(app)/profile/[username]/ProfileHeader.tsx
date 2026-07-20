"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { WalletMenu } from "@/components/profile/WalletMenu";
import { PrimaryWalletCard } from "@/components/wallet/PrimaryWalletCard";
import { CreatorSubscribeButton } from "@/components/creator-subs/CreatorSubscribeButton";
import {
  ProfileCommunities,
  type ProfileCommunity,
} from "@/components/profile/ProfileCommunities";
import {
  CalendarDays,
  MessageCircle,
  Loader2,
  Link as LinkIcon,
  Bell,
  BellOff,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPoints } from "@/lib/points";
import { formatCount } from "@/lib/streams/format";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import {
  EditProfileModal,
  type EditableProfile,
} from "@/components/profile/EditProfileModal";

type NotifyOn = "NONE" | "POSTS" | "POSTS_AND_REPLIES";

interface MutualFollower {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

interface UserSummary {
  id: string;
  username: string;
  displayName: string | null;
  bio: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  /** Privy-managed embedded wallet — the user's primary "Sigma Wallet".
   *  Surfaced as a prominent card on the profile, separate from any
   *  manually-added secondary wallets below. */
  embeddedWalletAddress?: string | null;
  /** Legacy external Solana wallet — a manually-added display wallet
   *  for users who joined before the Privy migration. Rolled into the
   *  WalletMenu dropdown as a secondary entry. */
  walletAddress: string | null;
  /** Optional secondary wallets — surfaced in the wallet dropdown when
   *  the user has saved them in /settings. */
  bitcoinAddress?: string | null;
  ethereumAddress?: string | null;
  dogecoinAddress?: string | null;
  createdAt: string;
  referralCount: number;
  streamCount: number;
  postCount: number;
  badges?: UserBadge[];
  followersCount: number;
  followingCount: number;
  viewerFollows: boolean;
  notifyOn: NotifyOn;
  mutualFollowers: MutualFollower[];
  mutualCount: number;
  /** Engagement points — earned across posts, likes, reposts, etc. */
  points: number;
  /** Token-gated communities this user promotes on their profile (x.com
   *  style, shown under the bio). Empty until the communities workstream
   *  wires the real source; demo-seeded for design review. */
  communities: ProfileCommunity[];
}

export function ProfileHeader({
  user,
  isOwner,
  railSlot,
}: {
  user: UserSummary;
  isOwner: boolean;
  /** Round 32 (items 3-4, amended): the page's trending-carousel mount
   *  (wrapped in FullMainBleed for the For You flush-edge treatment).
   *  Rendered FIRST — directly under the fixed shell header, like For
   *  You — with the banner + X-stagger identity block below it. */
  railSlot?: React.ReactNode;
}) {
  const [bannerUrl, setBannerUrl] = useState(user.bannerUrl);
  // Editable identity fields — local copies so an Edit Profile save
  // reflects instantly without waiting for the RSC refresh (useState
  // initial values won't re-sync from props after router.refresh()).
  const [profile, setProfile] = useState({
    displayName: user.displayName,
    bio: user.bio,
    websiteUrl: user.websiteUrl,
    avatarUrl: user.avatarUrl,
  });
  const [editOpen, setEditOpen] = useState(false);
  const [startingDm, setStartingDm] = useState(false);
  const [following, setFollowing] = useState(user.viewerFollows);
  const [followersCount, setFollowersCount] = useState(user.followersCount);
  const [hoveringFollowing, setHoveringFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(user.notifyOn);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [points, setPoints] = useState(user.points);
  const router = useRouter();
  // Wallet copy is now handled inline by <WalletMenu> per-chain.

  // Live points refresh — poll the user's own points every 60s when they're
  // looking at their own profile so the badge updates after activity.
  useEffect(() => {
    if (!isOwner) return;
    let cancelled = false;
    async function tick() {
      try {
        const res = await fetch(`/api/points/me`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.points === "number") {
          setPoints(data.points);
        }
      } catch {
        /* swallow — next tick will retry */
      }
    }
    const id = setInterval(tick, 60_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isOwner]);

  async function handleMessage() {
    setStartingDm(true);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const { conversation } = await res.json();
      if (conversation?.id) router.push(`/messages/${conversation.id}`);
    } finally {
      setStartingDm(false);
    }
  }

  async function toggleFollow() {
    if (followLoading) return;
    const next = !following;
    setFollowing(next);
    setFollowersCount((c) => c + (next ? 1 : -1));
    setFollowLoading(true);
    try {
      const res = await fetch(`/api/users/${user.username}/follow`, {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) throw new Error();
      if (!next) setNotifyOn("NONE");
    } catch {
      setFollowing(!next);
      setFollowersCount((c) => c - (next ? 1 : -1));
    } finally {
      setFollowLoading(false);
    }
  }

  async function setNotificationPref(pref: NotifyOn) {
    const prev = notifyOn;
    setNotifyOn(pref);
    setNotifMenuOpen(false);
    try {
      const res = await fetch(`/api/users/${user.username}/follow`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notifyOn: pref }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setNotifyOn(prev);
    }
  }

  const joined = new Date(user.createdAt).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  // Render the website with a tidy display label
  const websiteDisplay = profile.websiteUrl
    ? profile.websiteUrl.replace(/^https?:\/\//i, "").replace(/\/$/, "")
    : null;

  return (
    <div>
      {/* Round 32 (items 3-4, amended): EVERYTHING sits below the carousel.
          Order: (fixed shell header above) → trending carousel, directly
          under the header exactly like For You → banner plate (rounded +
          faint hairline) → the identity block in the classic X stagger —
          the PFP straddles the banner's bottom edge (half over, half
          below), the action cluster right-aligned on the same band, and
          handle/bio/stat tiles flowing beneath. */}
      {railSlot && <div>{railSlot}</div>}

      <div className="px-4 mt-4">
        {/* Banner — rounded plate with a faint border. Still driven by the
            same bannerUrl state the Edit Profile modal updates. */}
        <div className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-ink-800 aspect-[3/1]">
          {bannerUrl ? (
            <Image
              src={bannerUrl}
              alt={`${user.username}'s banner`}
              fill
              sizes="(max-width: 768px) 100vw, 768px"
              className="object-cover"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-ink-700 to-ink-900" />
          )}
        </div>

        {/* Stagger band — avatar overlapping the banner edge (h-24 avatar,
            -mt-12 = exactly half over), actions right on the same band. */}
        <div className="flex items-end justify-between gap-3">
          <div className="relative -mt-12 ml-2 shrink-0">
            <div className="rounded-2xl ring-4 ring-ink-900">
              <Avatar
                src={profile.avatarUrl}
                alt={user.username}
                size={96}
                className="!rounded-2xl"
              />
            </div>
          </div>

          <div className="pt-3">
          {isOwner ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditOpen(true)}
              // Round 32 (item 1): rounded-square (house tile idiom) — not
              // the Button default pill.
              className="rounded-lg"
            >
              Edit profile
            </Button>
          ) : (
            <div className="flex items-center gap-2">
              {/* Creator subscription — renders only when this creator
                  has subs enabled (self-fetching; phase 3). */}
              <CreatorSubscribeButton
                username={user.username}
                displayName={profile.displayName}
              />
              {/* Notification bell — only meaningful when following */}
              {following && (
                <div className="relative">
                  <button
                    onClick={() => setNotifMenuOpen((v) => !v)}
                    className={cn(
                      // Round 32 (item 2): ghost-tile treatment — rounded
                      // square + translucent gray, matching the house tiles.
                      "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition",
                      notifyOn === "NONE"
                        ? "border-white/10 bg-white/[0.06] text-white hover:bg-white/10"
                        : "bg-white text-black border-white"
                    )}
                    aria-label="Notification preferences"
                  >
                    {notifyOn === "NONE" ? (
                      <BellOff size={14} />
                    ) : (
                      <Bell size={14} />
                    )}
                  </button>
                  {notifMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setNotifMenuOpen(false)}
                      />
                      <div className="absolute z-40 mt-1 right-0 w-56 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1">
                        <NotifChoice
                          active={notifyOn === "NONE"}
                          onClick={() => setNotificationPref("NONE")}
                          title="Off"
                          subtitle="No notifications"
                        />
                        <NotifChoice
                          active={notifyOn === "POSTS"}
                          onClick={() => setNotificationPref("POSTS")}
                          title="Posts only"
                          subtitle="Notify me about new posts"
                        />
                        <NotifChoice
                          active={notifyOn === "POSTS_AND_REPLIES"}
                          onClick={() =>
                            setNotificationPref("POSTS_AND_REPLIES")
                          }
                          title="Posts and replies"
                          subtitle="Notify me about both"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
              <Button
                variant="secondary"
                size="sm"
                onClick={handleMessage}
                disabled={startingDm}
                aria-label="Message"
                // Round 32 (item 2): ghost-tile treatment — rounded square,
                // translucent gray fill (not the solid secondary plate).
                className="rounded-lg border-white/10 bg-white/[0.06] hover:bg-white/10"
              >
                {startingDm ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <MessageCircle size={14} />
                )}
              </Button>
              {following ? (
                <button
                  onClick={toggleFollow}
                  onMouseEnter={() => setHoveringFollowing(true)}
                  onMouseLeave={() => setHoveringFollowing(false)}
                  disabled={followLoading}
                  className={cn(
                    "h-8 px-4 rounded-full text-sm font-semibold transition border",
                    hoveringFollowing
                      ? "bg-red-500/10 text-red-400 border-red-500/40"
                      : "bg-transparent text-white border-ink-400 hover:bg-ink-700"
                  )}
                  style={{ minWidth: 96 }}
                >
                  {hoveringFollowing ? "Unfollow" : "Following"}
                </button>
              ) : (
                <button
                  onClick={toggleFollow}
                  disabled={followLoading}
                  className="h-8 px-4 rounded-full text-sm font-semibold bg-white text-black hover:bg-ink-200 transition disabled:opacity-60"
                  style={{ minWidth: 96 }}
                >
                  {followLoading ? "…" : "Follow"}
                </button>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Name + handle — beneath the staggered avatar (X order). */}
        <div className="mt-3">
          <h1 className="text-xl font-bold flex items-center gap-2 flex-wrap">
            <span className="truncate">
              {profile.displayName || user.username}
            </span>
            {user.badges && user.badges.length > 0 && (
              <BadgeRow badges={user.badges} size={24} />
            )}
          </h1>
          <p className="text-ink-400 mt-0.5">@{user.username}</p>
        </div>

        {profile.bio && (
          <p className="mt-3 text-white whitespace-pre-wrap">{profile.bio}</p>
        )}

        {/* Promoted communities — x.com-style chips the user features on
            their profile, directly under the bio and above the wallet
            identity card. */}
        <ProfileCommunities communities={user.communities} isOwner={isOwner} />

        {/* Sigma Wallet — the primary, prominently-placed wallet on
            every profile. Sits right after the bio and *above* the
            metric row + the secondary "Other Wallets" dropdown so
            it reads as the user's canonical on-chain identity.
            Owner sees their own balances + actions; visitors see a
            read-only address chip. Hidden entirely when the user
            has no embedded wallet (legacy accounts pre-Privy). */}
        {user.embeddedWalletAddress && (
          <div className="mt-4">
            <PrimaryWalletCard
              variant="profile"
              addressOverride={user.embeddedWalletAddress}
              readOnly={!isOwner}
            />
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-400">
          {/* LEFT — Joined date and (optional) website. The wallet address
              has moved into the right-side cluster so the copy icon can sit
              next to it per the spec. */}
          <span className="inline-flex items-center gap-1">
            <CalendarDays size={14} /> Joined {joined}
          </span>
          {profile.websiteUrl && websiteDisplay && (
            <a
              href={profile.websiteUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex items-center gap-1 text-blue-400 hover:underline"
            >
              <LinkIcon size={14} />
              {websiteDisplay}
            </a>
          )}

          {/* RIGHT — exact order, left to right:
              1. Notification bell (toggle POSTS / POSTS_AND_REPLIES)
              2. Direct message envelope (links to DM conversation)
              3. Copy-to-clipboard icon next to the Solana wallet address
              4. Parachute + glowing green points (links to /leaderboard) */}
          <div className="ml-auto inline-flex items-center gap-2">
            {!isOwner && (
              <>
                <InlineBellMenu
                  notifyOn={notifyOn}
                  following={following}
                  onSet={setNotificationPref}
                />
                <button
                  type="button"
                  onClick={handleMessage}
                  disabled={startingDm}
                  title="Direct message"
                  aria-label="Direct message"
                  // Round 32 (item 2): ghost tile — translucent gray, not
                  // a bare border reading as solid black.
                  className="h-7 w-7 rounded-lg border border-white/10 bg-white/[0.06] text-white inline-flex items-center justify-center hover:bg-white/10 transition disabled:opacity-60"
                >
                  {startingDm ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    // MessageCircle (chat symbol) instead of Mail
                    // — consistent with the DM affordances in the
                    // top header + left nav across the app.
                    <MessageCircle size={12} />
                  )}
                </button>
              </>
            )}
            {/* Owner-only chat shortcut — visitors already see the
                DM button above. The owner pseudo-DM-button links to
                /messages so users can jump to their inbox from
                their own profile, on the same eye line as the
                wallet menu + PTS pill. */}
            {isOwner && (
              <Link
                href="/messages"
                title="Direct messages"
                aria-label="Direct messages"
                // Round 32 (item 2): ghost tile — matches the visitor DM
                // button's translucent treatment.
                className="h-7 w-7 rounded-lg border border-white/10 bg-white/[0.06] text-white inline-flex items-center justify-center hover:bg-white/10 transition"
              >
                <MessageCircle size={12} />
              </Link>
            )}
            {user.walletAddress && (
              // Wallet dropdown — chain logo trigger that opens a menu
              // listing every wallet the user has saved. Solana is
              // always present; BTC / ETH / DOGE rows only appear when
              // populated. Each row is one tap away from copying that
              // chain's address to the clipboard.
              <WalletMenu
                walletAddress={user.walletAddress}
                bitcoinAddress={user.bitcoinAddress}
                ethereumAddress={user.ethereumAddress}
                dogecoinAddress={user.dogecoinAddress}
              />
            )}
            <Link
              href="/leaderboard"
              title={`${points.toLocaleString()} PTS`}
              aria-label={`${points.toLocaleString()} PTS`}
              className="inline-flex items-center gap-1.5 hover:opacity-90 transition"
            >
              {/* Stencil-style green diamond — the canonical PTS
                  glyph. Replaces the old 💎 emoji for a clean
                  matrix/tech aesthetic that scales crisply at any
                  size and inherits the green glow from currentColor. */}
              <DiamondGlyph
                size={16}
                className="text-green-400"
                glow
              />
              <span
                className="font-extrabold tabular-nums text-green-400 inline-flex items-baseline gap-1"
                style={{
                  textShadow:
                    "0 0 6px rgba(74, 222, 128, 0.85), 0 0 12px rgba(74, 222, 128, 0.5)",
                }}
              >
                {formatPoints(points)}
                <span className="text-[11px] uppercase tracking-widest text-green-300/80">
                  PTS
                </span>
              </span>
            </Link>
          </div>
        </div>

        {/* Mutual followers row — only when viewer is signed in and not the owner */}
        {!isOwner && user.mutualCount > 0 && (
          <Link
            href={`/profile/${user.username}/followers`}
            className="mt-3 flex items-center gap-2 text-xs text-ink-300 hover:underline"
          >
            <div className="flex -space-x-2">
              {user.mutualFollowers.slice(0, 3).map((m) => (
                <Avatar
                  key={m.id}
                  src={m.avatarUrl}
                  alt={m.username}
                  size={22}
                  className="ring-2 ring-black"
                />
              ))}
            </div>
            <span className="truncate">
              Followed by{" "}
              {user.mutualFollowers.slice(0, 2).map((m, i, a) => (
                <span key={m.id}>
                  <span className="text-white font-semibold">
                    {m.displayName ?? m.username}
                  </span>
                  {i < a.length - 1 ? ", " : ""}
                </span>
              ))}
              {user.mutualCount > 2 &&
                `, and ${user.mutualCount - 2} other${
                  user.mutualCount - 2 === 1 ? "" : "s"
                } you follow`}
            </span>
          </Link>
        )}

        {/* All five profile stats — uniform rounded tiles in the wallet
            panel's quick-action language (recessed ink-950 face, hairline
            border, green-tinted hover), all clickable. */}
        <div className="mt-4 grid grid-cols-5 gap-1.5 sm:gap-2">
          <StatTile
            href={`/profile/${user.username}/following`}
            value={user.followingCount}
            label="Following"
          />
          <StatTile
            href={`/profile/${user.username}/followers`}
            value={followersCount}
            label="Followers"
          />
          <StatTile
            href={`/profile/${user.username}#posts`}
            value={user.postCount}
            label="Posts"
          />
          <StatTile
            href={`/profile/${user.username}/streams`}
            value={user.streamCount}
            label="Streams"
          />
          <StatTile
            href={`/profile/${user.username}/referrals`}
            value={user.referralCount}
            label="Referrals"
          />
        </div>
      </div>

      {isOwner && editOpen && (
        <EditProfileModal
          username={user.username}
          initial={{
            displayName: profile.displayName,
            bio: profile.bio,
            websiteUrl: profile.websiteUrl,
            avatarUrl: profile.avatarUrl,
            bannerUrl,
          }}
          onClose={() => setEditOpen(false)}
          onSaved={(next: EditableProfile) => {
            setProfile({
              displayName: next.displayName,
              bio: next.bio,
              websiteUrl: next.websiteUrl,
              avatarUrl: next.avatarUrl,
            });
            setBannerUrl(next.bannerUrl);
            setEditOpen(false);
            // Re-render the RSC tree so the rest of the page (post bylines,
            // avatars in the timeline) picks up the new identity too.
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function NotifChoice({
  active,
  onClick,
  title,
  subtitle,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  subtitle: string;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left px-3 py-2 hover:bg-ink-800 flex items-start gap-2"
    >
      <span className="w-4 h-4 mt-0.5 inline-flex items-center justify-center">
        {active && <Check size={14} className="text-white" />}
      </span>
      <span className="flex-1">
        <span className="block text-sm font-semibold text-white">{title}</span>
        <span className="block text-[11px] text-ink-400">{subtitle}</span>
      </span>
    </button>
  );
}

/**
 * Compact bell shown next to the chat icon in the profile meta row. Same
 * underlying Follow.notifyOn enum as the larger bell at the top, but the
 * dropdown emphasizes the two "on" options the spec called for (POSTS and
 * POSTS_AND_REPLIES) plus a small Off row so users can disable.
 */
function InlineBellMenu({
  notifyOn,
  following,
  onSet,
}: {
  notifyOn: NotifyOn;
  following: boolean;
  onSet: (pref: NotifyOn) => void;
}) {
  const [open, setOpen] = useState(false);
  const isOn = notifyOn !== "NONE";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          following
            ? `Notification preferences for this account`
            : "Follow first to enable reminders"
        }
        aria-label="Notification preferences"
        disabled={!following}
        className={cn(
          // Round 32 (item 2): ghost tile — same translucent rounded-square
          // treatment as the DM + wallet buttons on this eye line.
          "h-7 w-7 rounded-lg border inline-flex items-center justify-center transition",
          !following
            ? "border-white/10 bg-white/[0.03] text-ink-500 cursor-not-allowed opacity-60"
            : isOn
              ? "border-white bg-white text-black"
              : "border-white/10 bg-white/[0.06] text-white hover:bg-white/10"
        )}
      >
        {isOn ? <Bell size={12} /> : <BellOff size={12} />}
      </button>

      {open && following && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => setOpen(false)}
          />
          <div className="absolute z-40 mt-1 right-0 w-60 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1">
            <NotifChoice
              active={notifyOn === "POSTS"}
              onClick={() => {
                onSet("POSTS");
                setOpen(false);
              }}
              title="Notify on all posts"
              subtitle="A bell when this account posts."
            />
            <NotifChoice
              active={notifyOn === "POSTS_AND_REPLIES"}
              onClick={() => {
                onSet("POSTS_AND_REPLIES");
                setOpen(false);
              }}
              title="Notify on all posts and replies"
              subtitle="Also pings on every reply they make."
            />
            <div className="border-t border-ink-700 my-1" />
            <button
              type="button"
              onClick={() => {
                onSet("NONE");
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 hover:bg-ink-800 text-[12px] text-ink-300 inline-flex items-center gap-2"
            >
              <BellOff size={12} /> Turn off reminders
            </button>
            <Link
              href="/settings#reminders"
              onClick={() => setOpen(false)}
              className="w-full text-left px-3 py-2 hover:bg-ink-800 text-[12px] text-ink-300 inline-flex items-center gap-2"
            >
              <Bell size={12} /> Manage all notification settings
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * One profile stat as a wallet-portfolio-style tile — the same recessed
 * rounded-rectangle recipe as PortfolioPanel's quick-action grid
 * (rounded-xl bg-ink-950 border-ink-700/70 → green-tinted border on
 * hover), with the value stacked over an uppercase label.
 */
function StatTile({
  href,
  value,
  label,
}: {
  href: string;
  value: number;
  label: string;
}) {
  return (
    <Link
      href={href}
      title={`${value.toLocaleString()} ${label.toLowerCase()}`}
      className="group flex flex-col items-center justify-center gap-0.5 rounded-xl border border-ink-700/70 bg-ink-950 px-1 py-2.5 sm:py-3 text-center transition-all duration-150 ease-out hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
    >
      <span className="text-base sm:text-lg font-extrabold tabular-nums leading-tight text-white">
        {formatCount(value)}
      </span>
      <span className="w-full truncate text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide sm:tracking-wider text-ink-400 transition-colors group-hover:text-green-300">
        {label}
      </span>
    </Link>
  );
}
