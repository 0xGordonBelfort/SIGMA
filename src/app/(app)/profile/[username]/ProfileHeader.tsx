"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { WalletMenu } from "@/components/profile/WalletMenu";
import { CreatorSubscribeModal } from "@/components/profile/CreatorSubscribeModal";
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
  Heart,
  Plus,
  Lock,
  UserCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPoints } from "@/lib/points";
import { formatCount } from "@/lib/streams/format";
import { DiamondGlyph } from "@/components/ui/DiamondGlyph";
import { PinCommunitiesModal } from "@/components/profile/PinCommunitiesModal";
import {
  EditProfileModal,
  type EditableProfile,
} from "@/components/profile/EditProfileModal";
import { XConnectButton } from "@/components/marketing/XConnectButton";

/** The PERSISTED enum — mirrors `FollowNotify` in prisma/schema.prisma
 *  exactly. Anything the bell writes has to be one of these. */
type NotifyOn = "NONE" | "POSTS" | "POSTS_AND_REPLIES";

/** What the bell menu OFFERS. The third level ("posts, replies and calls")
 *  has NO server representation — `FollowNotify` stops at
 *  POSTS_AND_REPLIES and the database is frozen this round — so it is a
 *  UI-only level held in component state. It is labelled "Not saved yet"
 *  in the menu precisely so it never implies persistence it doesn't have.
 *  See the note above CALLS_NOT_PERSISTED. */
type NotifyLevel = NotifyOn | "POSTS_REPLIES_AND_CALLS";

/** Selecting "posts, replies and calls" still persists the part the server
 *  CAN store (POSTS_AND_REPLIES); only the call alerts are unsaved. Adding
 *  POSTS_REPLIES_AND_CALLS to the FollowNotify enum + reading it back in
 *  /api/users/[username]/profile is all that's needed to make it real. */
const CALLS_NOT_PERSISTED = "Not saved yet";

/** Shape of GET /api/creator-subs/[username] — the only source of a
 *  price or a subscription state in this header. Nothing here is
 *  invented client-side. */
interface SubsStatus {
  enabled: boolean;
  priceUsd: number | null;
  subscribed: boolean;
  subStatus: string | null;
}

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
  /** Lifetime non-reply posts. Rendered as muted text on the join-date line
   *  rather than as a metric tile. */
  postCount: number;
  /** ACTIVE creator subscriptions to this account — the Subscribers tile. */
  subscriberCount: number;
  /** Lifetime reactions received across every post this account has authored. */
  heartsCount: number;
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
  /** Linked X handle (no `@`), null when none or revoked. Drives the X tile
   *  in the action row; visitors only see it when a handle exists. */
  xHandle: string | null;
}

/** Why a follow / bell write was refused, in the user's terms. Mirrors the
 *  branches of /api/users/[username]/follow (POST, DELETE and PATCH). */
function followFailureMessage(status: number, code?: string): string {
  if (status === 429) return "Slow down — try again in a moment.";
  // No approval queue exists anywhere in the product: there is no
  // FollowRequest model, no pending state, and no approve endpoint — the
  // follow route simply refuses every NEW follow row against a private
  // account. "They have to approve new followers" promised a flow that never
  // arrives and left the user waiting for a notification nothing sends.
  if (code === "PROFILE_PRIVATE")
    return "This account is private and isn't accepting new followers.";
  if (code === "BLOCKED") return "You can't follow this account.";
  if (code === "NOT_FOLLOWING")
    return "Follow this account first to set up reminders.";
  // A DEMO_MODE persona has no User row, so every write against it 404s.
  if (status === 404)
    return "This is a demo profile — following isn't available.";
  if (status === 401) return "You're signed out. Reload and sign in first.";
  return "That didn't save. Try again.";
}

export function ProfileHeader({
  user,
  isOwner,
}: {
  user: UserSummary;
  isOwner: boolean;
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
  const [pinCommunitiesOpen, setPinCommunitiesOpen] = useState(false);
  const [startingDm, setStartingDm] = useState(false);
  // DM-start failure (blocked either direction, signed out, network) —
  // surfaced inline with the NewMessageModal.openDM / UserSearch.startDm
  // error grammar instead of a silent spinner-stop.
  const [dmError, setDmError] = useState<string | null>(null);
  // Follow / bell refusal (private, blocked, rate-limited, demo persona with
  // no User row). Both writers used to revert inside a bare catch {} with no
  // message, so the pill flipped to "Following", the count ticked up and both
  // snapped back — indistinguishable from a broken button. Rendered in the
  // SAME inline role="alert" slot as dmError below.
  const [followError, setFollowError] = useState<string | null>(null);
  const [following, setFollowing] = useState(user.viewerFollows);
  const [followersCount, setFollowersCount] = useState(user.followersCount);
  const [hoveringFollowing, setHoveringFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(user.notifyOn);
  // UI-only half of the third bell level. Starts false on EVERY mount
  // because nothing persists it — the menu says so on the row itself.
  const [callAlerts, setCallAlerts] = useState(false);
  // Held-green "engaged" state for the owner's chat shortcut (the visitor
  // side uses startingDm, which is already a real in-flight state).
  const [chatEngaged, setChatEngaged] = useState(false);
  // Server-owned creator-subscription status. Decides whether the
  // primary slot can become Subscribe once you follow, and whether it
  // says Subscribe or Subscribed. `null` = not resolved yet; every
  // figure in it (price, status) comes from the server, never from here.
  const [subs, setSubs] = useState<SubsStatus | null>(null);
  const [subsOpen, setSubsOpen] = useState(false);
  /** The status fetch FAILED, as distinct from "this account sells
   *  nothing". Collapsing the two is what hid the cancel control. */
  const [subsError, setSubsError] = useState(false);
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

  // Creator-sub status for the contextual primary button. The SAME
  // public endpoint CreatorSubscribeModal reads, so the button and the
  // sheet it opens can never disagree; refetched through onChanged after
  // a subscribe or a cancel.
  const loadSubs = useCallback(async () => {
    const NONE: SubsStatus = {
      enabled: false,
      priceUsd: null,
      subscribed: false,
      subStatus: null,
    };
    setSubsError(false);
    try {
      const res = await fetch(`/api/creator-subs/${user.username}`);
      if (res.ok) {
        setSubs((await res.json()) as SubsStatus);
        return;
      }
      // 404 is this route's honest "no subscription product here" and is
      // NOT a failure. Every other status is — and must not be laundered
      // into a clean "you're not subscribed", because that state renders
      // an ordinary Follow profile and takes the manage/cancel chip with
      // it. This header owns the app's only cancel path; a 500 must never
      // be able to hide it from someone who is actually paying.
      if (res.status === 404) {
        setSubs(NONE);
        return;
      }
      setSubs(null);
      setSubsError(true);
    } catch {
      setSubs(null);
      setSubsError(true);
    }
  }, [user.username]);

  useEffect(() => {
    if (isOwner) return;
    void loadSubs();
  }, [isOwner, loadSubs]);

  // Mirrors UserSearch.startDm / NewMessageModal.openDM: check res.ok +
  // the conversation id, and fall through to a shared inline error on
  // refusal (403 BLOCKED, 404, 401) or a network rejection.
  async function handleMessage() {
    setStartingDm(true);
    setDmError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const data = await res.json().catch(() => null);
      const id: string | undefined = data?.conversation?.id;
      if (res.ok && id) {
        router.push(`/messages/${id}`);
        return;
      }
    } catch {
      /* fall through to the shared error state */
    }
    setDmError(
      `Couldn't start a conversation with @${user.username}. Try again.`
    );
    setStartingDm(false);
  }

  async function toggleFollow() {
    if (followLoading) return;
    const next = !following;
    setFollowing(next);
    setFollowersCount((c) => c + (next ? 1 : -1));
    setFollowLoading(true);
    setFollowError(null);
    const revert = (reason: string) => {
      setFollowing(!next);
      setFollowersCount((c) => c - (next ? 1 : -1));
      setFollowError(reason);
    };
    try {
      const res = await fetch(`/api/users/${user.username}/follow`, {
        method: next ? "POST" : "DELETE",
      });
      if (!res.ok) {
        const code = (
          (await res.json().catch(() => null)) as { error?: string } | null
        )?.error;
        revert(followFailureMessage(res.status, code));
        return;
      }
      if (!next) {
        setNotifyOn("NONE");
        setCallAlerts(false);
      }
    } catch {
      revert("Couldn't reach Sigma. Check your connection and try again.");
    } finally {
      setFollowLoading(false);
    }
  }

  /**
   * Writes whichever part of the chosen level the server can actually
   * store. "Posts, replies and calls" degrades to the POSTS_AND_REPLIES
   * row that DOES exist, and the extra call-alert bit stays in local
   * state — the menu row carries a "Not saved yet" tag so the user is
   * told, rather than being shown a preference that quietly evaporates.
   */
  async function setNotificationPref(level: NotifyLevel) {
    const prevNotifyOn = notifyOn;
    const prevCallAlerts = callAlerts;
    const wantsCalls = level === "POSTS_REPLIES_AND_CALLS";
    const pref: NotifyOn = wantsCalls ? "POSTS_AND_REPLIES" : level;
    setNotifyOn(pref);
    setCallAlerts(wantsCalls);
    setFollowError(null);
    const revert = (reason: string) => {
      setNotifyOn(prevNotifyOn);
      setCallAlerts(prevCallAlerts);
      setFollowError(reason);
    };
    try {
      const res = await fetch(`/api/users/${user.username}/follow`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ notifyOn: pref }),
      });
      if (!res.ok) {
        const code = (
          (await res.json().catch(() => null)) as { error?: string } | null
        )?.error;
        revert(followFailureMessage(res.status, code));
        return;
      }
    } catch {
      revert("Couldn't reach Sigma. Check your connection and try again.");
    }
  }

  /** Can a subscription be BOUGHT here? Requires the creator to have
   *  subs on, the viewer not to be the creator, AND a server-quoted
   *  price — with no price there is nothing honest to put on the button,
   *  so the primary stays the Following pill. Sellability gates the
   *  purchase CTA and nothing else. */
  const subsSellable =
    !!subs && subs.enabled && subs.subStatus !== "SELF" && subs.priceUsd != null;

  /** Is the viewer currently PAYING this creator? Straight off the
   *  server's own `subscribed` flag (true for ACTIVE and GRACE_PERIOD).
   *
   *  Deliberately independent of BOTH `following` and `enabled`, because
   *  this header owns the app's only cancel path (it opens the sheet
   *  that POSTs /api/creator-subs/[username]/cancel — the old
   *  CreatorSubscribeButton that used to carry it is orphaned). Gating
   *  it on follow state stranded anyone who unfollowed, and gating it on
   *  `enabled` stranded anyone whose creator switched subs off — GET
   *  /api/creator-subs/[username] nulls priceUsd when !enabled, so
   *  subsSellable goes false while the recurring charge keeps running.
   *  You must always be able to stop paying. */
  const hasSubscription =
    !!subs && subs.subscribed && subs.subStatus !== "SELF";

  /** Does the subscription chip own the primary slot? Two reasons it
   *  can: there is a live sub to MANAGE (always, per above), or there is
   *  one to BUY.
   *
   *  The BUY half is still follow-gated on purpose — a stranger's primary
   *  slot stays Follow, because that is the header's measured funnel and
   *  the profile isn't the only till: GatedContentWall in PostCard and the
   *  gated-room wall in LiveKitAudioWrapper both open the same checkout
   *  for a non-follower who actually hit locked content. If we ever want
   *  the profile to sell cold, the change is to drop `following &&` here
   *  and let sellability alone decide — deliberately NOT done in the same
   *  pass as the cancel fix. */
  const subChipPrimary =
    !isOwner && (hasSubscription || (following && subsSellable));

  // What the bell menu shows as checked: the persisted enum, promoted to
  // the UI-only third level while the unsaved call bit is on.
  const notifyLevel: NotifyLevel =
    callAlerts && notifyOn === "POSTS_AND_REPLIES"
      ? "POSTS_REPLIES_AND_CALLS"
      : notifyOn;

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
          handle/bio/stat tiles flowing beneath.
          Round 33 (item 1): the carousel mount (the old railSlot prop)
          moved UP to the page level — it's PINNED there while this whole
          header scrolls inside the page's internal region. */}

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

          {/* ── THE ACTION ROW ──────────────────────────────────────────
              One eye-line: chat, ＋ and the bell now sit BESIDE the
              primary button instead of 290px lower in the meta row. Every
              control in here is h-8 so tops and heights match exactly
              (items-center then costs nothing, but keeps the row honest
              if a control ever grows).

              The primary slot is contextual:
                owner            → Edit profile
                not following    → Follow
                following        → Subscribe  (creator sells subs)
                                 → Following  (creator doesn't)
                subscribed       → Subscribed ✓, which opens the SAME
                                   sheet on its manage/cancel view — a
                                   live subscriber is never invited to
                                   buy a second subscription. This one
                                   OUTRANKS follow state and the
                                   creator's own subs switch: cancelling
                                   must never become unreachable while
                                   money is still moving.
              Chat / ＋ / bell keep the audiences they already had: the
              bell only means something to someone who can follow, and ＋
              (feature communities) only means something to the owner, so
              neither is rendered as a dead control on the other side. */}
          <div className="pt-3 flex items-center gap-2">
            {/* Follow ⇄ Following ⇄ Unfollow, compacted to a tile. Whenever
                the subscription chip takes the PRIMARY slot — to buy OR to
                manage/cancel — the follow relationship still has to be
                reachable in BOTH directions, so it keeps the same real
                endpoint (toggleFollow → /api/users/[username]/follow)
                rather than disappearing. A subscriber who unfollowed keeps
                a live Follow control here instead of a dead end; the
                unsubscribed cases never render this tile, because for them
                the primary IS the Follow / Following pill. */}
            {subChipPrimary && (
              <button
                type="button"
                onClick={toggleFollow}
                onMouseEnter={() => setHoveringFollowing(true)}
                onMouseLeave={() => setHoveringFollowing(false)}
                disabled={followLoading}
                title={
                  !following
                    ? `Follow @${user.username}`
                    : hoveringFollowing
                      ? "Unfollow"
                      : "Following"
                }
                aria-label={
                  !following
                    ? `Follow @${user.username}`
                    : hoveringFollowing
                      ? "Unfollow"
                      : "Following"
                }
                aria-pressed={following}
                className={cn(
                  "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition disabled:opacity-60",
                  !following
                    ? "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
                        "active:border-green-300 active:bg-green-400/20 active:text-green-300"
                    : hoveringFollowing
                      ? "border-red-500/40 bg-red-500/10 text-red-400"
                      : // Held green — following is an ON state.
                        "border-green-300 bg-green-400/20 text-green-300"
                )}
              >
                {!following ? (
                  <UserPlus size={14} />
                ) : hoveringFollowing ? (
                  <UserMinus size={14} />
                ) : (
                  <UserCheck size={14} />
                )}
              </button>
            )}

            {/* X — link / show the X account. The component carries the
                tile classes and decides its own four states (owner vs
                visitor × linked vs not), so this row only mounts it. */}
            <XConnectButton
              isOwner={isOwner}
              username={user.username}
              xHandle={user.xHandle}
            />

            {/* CHAT — moved up from the meta row. Engaged = a conversation
                is being opened (held green from click until the route
                changes), not merely :active while the mouse is down. */}
            {isOwner ? (
              <Link
                href="/messages"
                onClick={() => setChatEngaged(true)}
                title="Direct messages"
                aria-label="Direct messages"
                className={cn(
                  "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition",
                  chatEngaged
                    ? "border-green-300 bg-green-400/20 text-green-300"
                    : "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
                      "active:border-green-300 active:bg-green-400/20 active:text-green-300"
                )}
              >
                <MessageCircle size={14} />
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleMessage}
                disabled={startingDm}
                title="Direct message"
                aria-label="Direct message"
                className={cn(
                  "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition disabled:opacity-60",
                  startingDm
                    ? "border-green-300 bg-green-400/20 text-green-300"
                    : "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
                      "active:border-green-300 active:bg-green-400/20 active:text-green-300"
                )}
              >
                {startingDm ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  // MessageCircle (chat symbol) instead of Mail —
                  // consistent with the DM affordances in the top header
                  // + left nav across the app.
                  <MessageCircle size={14} />
                )}
              </button>
            )}

            {/* ＋ — feature up to two communities as bubbles under the bio.
                Owner only: a visitor has nothing to configure here.
                Engaged = the picker it opens is open. */}
            {isOwner && (
              <button
                type="button"
                onClick={() => setPinCommunitiesOpen(true)}
                aria-label="Feature communities on your profile"
                title="Feature communities"
                aria-haspopup="dialog"
                aria-expanded={pinCommunitiesOpen}
                className={cn(
                  "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition active:scale-95",
                  pinCommunitiesOpen
                    ? // Held green for as long as the picker is open, so the
                      // control that opened it stays visibly the active one.
                      "border-green-300 bg-green-400/20 text-green-300"
                    : "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
                      "active:border-green-300 active:bg-green-400/20 active:text-green-300"
                )}
              >
                <Plus size={15} />
              </button>
            )}

            {/* BELL — three mutually-exclusive levels. Visitor only: on
                your own profile there is no Follow row to attach a
                preference to, and a bell that writes nothing is a dead
                control. Engaged = reminders are on (persisted), or its
                menu is open. */}
            {!isOwner && (
              <InlineBellMenu
                level={notifyLevel}
                following={following}
                onSet={setNotificationPref}
              />
            )}

            {/* PRIMARY */}
            {isOwner ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setEditOpen(true)}
                // Round 32 (item 1): rounded-square (house tile idiom) —
                // not the Button default pill.
                className="rounded-lg"
              >
                Edit profile
              </Button>
            ) : subChipPrimary ? (
              /* Creator subscription. The price is whatever the server
                 quoted (subs.priceUsd) — this header never invents a
                 price, a period or a fee, and the modal it opens owns
                 the whole recurring-USDC flow. Already subscribed → the
                 chip says so and opens the manage/cancel view of the
                 SAME sheet, never a second purchase; that branch renders
                 whether or not you follow and whether or not the creator
                 still sells subs, because it is the only door to Cancel. */
              <button
                type="button"
                onClick={() => setSubsOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={subsOpen}
                title={
                  hasSubscription
                    ? "Manage or cancel your subscription"
                    : `Subscribe to @${user.username}`
                }
                className={cn(
                  "h-8 px-3 rounded-full text-[12px] font-extrabold inline-flex items-center gap-1.5 transition active:scale-[0.97]",
                  hasSubscription
                    ? "border border-green-400/60 bg-green-400/10 text-green-300 hover:bg-green-400/20"
                    : "bg-green-500 hover:bg-green-400 text-black"
                )}
              >
                {hasSubscription ? (
                  <>
                    <Check size={12} strokeWidth={3} />
                    Subscribed
                  </>
                ) : (
                  <>
                    <Lock size={12} strokeWidth={2.5} />
                    Subscribe · ${subs?.priceUsd}/mo
                  </>
                )}
              </button>
            ) : following ? (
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
        <ProfileCommunities communities={user.communities} />

        {/* The "Sigma Wallet / PRIMARY WALLET" card that used to sit here —
            address chip plus clipboard-copy button — has been removed. The
            wallet dropdown on the meta row below already owns every address
            the user has saved, each one tap from copying, so the card was a
            second copy affordance for the same data taking a full panel of
            vertical space above the metrics. */}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-400">
          {/* LEFT — Joined date and (optional) website. The wallet address
              has moved into the right-side cluster so the copy icon can sit
              next to it per the spec. */}
          <span className="inline-flex items-center gap-1">
            <CalendarDays size={14} /> Joined {joined}
          </span>
          {/* Cumulative posts — moved off the metric tile (its slot is now
              Subscribers) and onto this line as muted text. It reads as a
              biographical fact next to the join date rather than a call to
              action, which is what a lifetime total is. */}
          <span className="text-ink-500 tabular-nums">
            {user.postCount.toLocaleString()}{" "}
            {user.postCount === 1 ? "post" : "posts"} fired off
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
              1. Wallet dropdown
              2. Hearts (lifetime reactions received)
              3. Parachute + glowing green points (links to /leaderboard)

              The bell, the chat button and ＋ used to live here. They have
              moved UP to the action row beside the primary button (one
              eye-line) — they are rendered exactly ONCE, up there. Do not
              re-add copies here. */}
          <div className="ml-auto inline-flex items-center gap-2">
            {(user.walletAddress ||
              user.bitcoinAddress ||
              user.ethereumAddress ||
              user.dogecoinAddress) && (
              // Wallet dropdown — chain logo trigger that opens a menu
              // listing every wallet the user has saved. Every row (legacy
              // Solana, BTC / ETH / DOGE) only appears when populated, so
              // the gate has to check ALL of them: post-Privy accounts have
              // walletAddress = null and would otherwise never surface the
              // BTC/ETH/DOGE addresses they saved in /settings. Each row is
              // one tap away from copying that chain's address.
              <WalletMenu
                walletAddress={user.walletAddress}
                bitcoinAddress={user.bitcoinAddress}
                ethereumAddress={user.ethereumAddress}
                dogecoinAddress={user.dogecoinAddress}
              />
            )}
            {/* Hearts — total reactions this account's posts have received.
                Sits immediately left of the PTS diamond so the two lifetime
                engagement totals read as one pair, matching the app-wide
                ◆ diamonds / ♥ hearts grammar. Static text, not a control:
                there is nothing to open for a lifetime total. */}
            <span
              title={`${user.heartsCount.toLocaleString()} hearts received`}
              aria-label={`${user.heartsCount.toLocaleString()} hearts received`}
              className="inline-flex items-center gap-1.5"
            >
              <Heart
                size={15}
                className="text-rose-400 fill-rose-400/80"
                aria-hidden
              />
              <span className="font-extrabold tabular-nums text-rose-300">
                {formatCount(user.heartsCount)}
              </span>
            </span>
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

        {/* DM-start failure — the UserSearch / NewMessageModal inline-error
            recipe, so a blocked (or signed-out) visitor gets a reason
            instead of a dead Message button. */}
        {dmError && (
          <p role="alert" className="mt-3 text-[12.5px] text-red-400">
            {dmError}
          </p>
        )}
        {/* Follow / bell refusal — same slot, same grammar, so a private,
            blocked, rate-limited or demo-persona profile gives a reason
            instead of a pill that flips back on its own. */}
        {followError && (
          <p role="alert" className="mt-3 text-[12.5px] text-red-400">
            {followError}
          </p>
        )}
        {/* Subscription status couldn't be read. Say so and offer a retry
            rather than rendering a confident "not subscribed" — the same
            error+Retry shape CreatorSubsCard and PanelMembershipTab use.
            Without this the manage/cancel chip just silently vanishes. */}
        {subsError && !isOwner && (
          <p role="alert" className="mt-3 text-[12.5px] text-red-400">
            Couldn&apos;t load subscription status — if you subscribe to
            @{user.username}, your manage and cancel controls are hidden
            until this loads.{" "}
            <button
              type="button"
              onClick={() => void loadSubs()}
              className="font-bold text-white hover:text-green-300"
            >
              Retry
            </button>
          </p>
        )}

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
          {/* Subscribers replaces the old Posts tile. The lifetime post total
              moved up to the join-date line as muted text — a tile is a
              destination, and "how many people pay for this creator" earns
              that slot far more than a number that never changes what you do. */}
          <StatTile
            href={`/profile/${user.username}/subscribers`}
            value={user.subscriberCount}
            label="Subscribers"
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

      {isOwner && (
        <PinCommunitiesModal
          open={pinCommunitiesOpen}
          onClose={() => setPinCommunitiesOpen(false)}
        />
      )}

      {/* The monthly-USDC creator-subscription sheet for this creator's
          gatekept content — the shared implementation, not a copy. It
          re-quotes from the server on open and owns subscribe, renew and
          cancel; we just refetch our own chip when it reports a change. */}
      {!isOwner && (
        <CreatorSubscribeModal
          username={user.username}
          displayName={profile.displayName}
          avatarUrl={profile.avatarUrl}
          open={subsOpen}
          onClose={() => setSubsOpen(false)}
          onChanged={() => void loadSubs()}
        />
      )}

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
  unsaved = false,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  subtitle: string;
  /** Marks a level the server cannot store yet — rendered as a visible
   *  tag so choosing it never reads as a saved preference. */
  unsaved?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      // Hover must contrast with the menu's own bg-ink-800 surface —
      // ink-700 is the house "hover / active surface" token.
      className="w-full text-left px-3 py-2 hover:bg-ink-700 flex items-start gap-2"
    >
      <span className="w-4 h-4 mt-0.5 inline-flex items-center justify-center">
        {active && <Check size={14} className="text-white" />}
      </span>
      <span className="flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-sm font-semibold text-white">{title}</span>
          {unsaved && (
            <span className="shrink-0 rounded border border-amber-400/40 bg-amber-400/10 px-1 py-px text-[9px] font-bold uppercase tracking-wide text-amber-300">
              {CALLS_NOT_PERSISTED}
            </span>
          )}
        </span>
        <span className="block text-[11px] text-ink-400">{subtitle}</span>
      </span>
    </button>
  );
}

/**
 * The profile's notifications bell — now on the action row, on the same
 * eye-line as the primary button. THE ONLY BELL in this header (the meta
 * row no longer renders one).
 *
 * Three mutually-exclusive levels: posts / posts and replies / posts,
 * replies and calls. The first two write the real Follow.notifyOn enum
 * through PATCH /api/users/[username]/follow. The third has no server
 * representation yet, so it is tagged "Not saved yet" in the menu — see
 * the note on CALLS_NOT_PERSISTED. Plus an Off row so users can disable.
 */
function InlineBellMenu({
  level,
  following,
  onSet,
}: {
  level: NotifyLevel;
  following: boolean;
  onSet: (level: NotifyLevel) => void;
}) {
  const [open, setOpen] = useState(false);
  const isOn = level !== "NONE";
  // Engaged = reminders are on, or the menu this button owns is open.
  const engaged = following && (isOn || open);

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
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!following}
        className={cn(
          // Ghost tile — same translucent rounded-square treatment as the
          // chat + ＋ buttons it now sits beside, sized h-8 to share the
          // primary button's eye-line.
          "h-8 w-8 rounded-lg border inline-flex items-center justify-center transition",
          !following
            ? "border-white/10 bg-white/[0.03] text-ink-500 cursor-not-allowed opacity-60"
            : engaged
              // The house held-green ON state — the same tint the chat and
              // ＋ tiles use when engaged, instead of the old solid green
              // fill that made the bell the loudest chrome on the profile.
              ? "border-green-300 bg-green-400/20 text-green-300"
              : "border-white/10 bg-white/[0.06] text-white hover:bg-white/10 " +
                "active:border-green-300 active:bg-green-400/20 active:text-green-300"
        )}
      >
        {isOn ? <Bell size={14} /> : <BellOff size={14} />}
      </button>

      {open && following && (
        <>
          <div
            className="fixed inset-0 z-30"
            onClick={() => setOpen(false)}
          />
          <div
            role="menu"
            className="absolute z-40 mt-1 right-0 w-64 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1"
          >
            <NotifChoice
              active={level === "POSTS"}
              onClick={() => {
                onSet("POSTS");
                setOpen(false);
              }}
              title="Posts"
              subtitle="A bell when this account posts."
            />
            <NotifChoice
              active={level === "POSTS_AND_REPLIES"}
              onClick={() => {
                onSet("POSTS_AND_REPLIES");
                setOpen(false);
              }}
              title="Posts and replies"
              subtitle="Also pings on every reply they make."
            />
            <NotifChoice
              active={level === "POSTS_REPLIES_AND_CALLS"}
              onClick={() => {
                onSet("POSTS_REPLIES_AND_CALLS");
                setOpen(false);
              }}
              unsaved
              title="Posts, replies and calls"
              subtitle="Also pings when they go live. The posts-and-replies part saves; the calls part resets when you reload."
            />
            <div className="border-t border-ink-700 my-1" />
            <button
              type="button"
              onClick={() => {
                onSet("NONE");
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 hover:bg-ink-700 text-[12px] text-ink-300 inline-flex items-center gap-2"
            >
              <BellOff size={12} /> Turn off reminders
            </button>
            <Link
              href="/settings#reminders"
              onClick={() => setOpen(false)}
              className="w-full text-left px-3 py-2 hover:bg-ink-700 text-[12px] text-ink-300 inline-flex items-center gap-2"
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
