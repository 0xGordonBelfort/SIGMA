"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { Avatar } from "@/components/ui/Avatar";
import { CreatorSubscribeModal } from "@/components/profile/CreatorSubscribeModal";
import {
  ProfileCommunities,
  type ProfileCommunity,
} from "@/components/profile/ProfileCommunities";
import {
  ProfilePortfolioBox,
  type ProfilePortfolio,
} from "@/components/profile/ProfilePortfolioBox";
import {
  CalendarDays,
  Clock,
  MessageCircle,
  Loader2,
  Link as LinkIcon,
  Bell,
  BellOff,
  Check,
  Plus,
  Repeat,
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
import { FollowListModal, type FollowListKind } from "@/components/profile/FollowListModal";
import { WithdrawModal } from "@/components/wallet/WithdrawModal";
import {
  EditProfileModal,
  type EditableProfile,
} from "@/components/profile/EditProfileModal";
import { XConnectButton } from "@/components/marketing/XConnectButton";
import { useStripScale, stripStyle } from "./ProfileTabs";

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
  badges?: UserBadge[];
  followersCount: number;
  followingCount: number;
  viewerFollows: boolean;
  notifyOn: NotifyOn;
  mutualFollowers: MutualFollower[];
  mutualCount: number;
  /** Engagement points — earned across posts, likes, reposts, etc. */
  points: number;
  /** Communities this user pinned to their profile (x.com style, shown
   *  under the bio) — max two pinned communities, read from
   *  ProfilePinnedCommunity; demo-seeded only behind the viewer's switch. */
  communities: ProfileCommunity[];
  /** Linked X handle (no `@`), null when none or revoked. Drives the X tile
   *  in the action row; visitors only see it when a handle exists. */
  xHandle: string | null;
  /** The book: headline value, the day's dollar move, cash ⇄ invested and a
   *  24h series. NULL when there is nothing to show — the box then doesn't
   *  render at all, rather than drawing a flat line over $0.00. */
  portfolio: ProfilePortfolio | null;
  /** The two FOMO-style figures on the join line. NULL hides both; neither
   *  is ever rendered as a zero. */
  trading: { avgHoldSeconds: number; tradeCount: number } | null;
}

/* ── THE ACTION ROW'S GEOMETRY, IN ONE PLACE ─────────────────────────────
 *
 * Every control on the banner row — the icon tiles, Send, and all five faces
 * of the primary — is built from these, so the row cannot drift out of
 * alignment as its STATE changes. It used to take its height from five
 * separate places, including the shared Button component's own size scale
 * (`sm: h-8 px-3 text-sm rounded-full`), which meant a face that only
 * appears in one state (Subscribe, Subscribed, Follow, Edit profile) could
 * differ from its neighbours and nobody would see it until that state showed
 * up on a real account.
 *
 * EVERY control carries `border` — transparent where the design has no
 * visible edge. Tailwind's border-box keeps a bordered and an unbordered
 * button the same 32px either way, but spelling it out means the box model
 * is identical rather than coincidentally equal.
 */
/** Height, radius, border box and centring — on every control in the row. */
const ROW_CONTROL =
  "h-8 rounded-lg border inline-flex items-center justify-center transition";
/** The square icon tiles. */
const ROW_ICON = `${ROW_CONTROL} w-8`;
/** The text controls (Send and the primary): one padding, one type size. */
const ROW_TEXT = `${ROW_CONTROL} px-3.5 gap-1.5 text-[13px] font-extrabold`;

/** "3d 23h" / "7h 20m" / "14m" — two units, biggest first, the way a hold
 *  time reads on a trading surface. */
function formatHold(seconds: number): string {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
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

/**
 * One scale factor for the action row (the app-wide responsive rule: same
 * design smaller, never a wrap or a breakpoint hop). The row keeps its
 * natural single-line width; when the space beside the avatar is narrower
 * than that, the whole row is zoomed by available / natural, so every
 * control, gap and glyph shrinks together and the stagger band (and the
 * avatar's half-over-the-banner position) stays exactly as designed.
 * `zoom` rather than `transform` so the row's layout box shrinks with it and
 * the bell menu's fixed backdrop is not trapped in a transformed ancestor.
 *
 * `zoom` compounds down the tree, so the menus that hang off the row (the
 * Following/Subscribed bubble and the bell menu) would shrink with the
 * buttons — to unreadable at 320. `unzoom` is the reciprocal style those
 * menus wear so they render at their normal size; only the buttons scale.
 */
function useFitRowScale() {
  const boxRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const row = rowRef.current;
    if (!box || !row) return;
    const fit = () => {
      // Measure at natural size, then apply — synchronously, so no frame is
      // ever painted unscaled.
      // offsetWidth of the w-max row = its in-flow controls only; the
      // absolutely placed menus and the X notice never count.
      row.style.zoom = "";
      const natural = row.offsetWidth;
      const available = box.clientWidth;
      const f = natural > 0 && available > 0 ? Math.min(1, available / natural) : 1;
      const z = f < 1 ? Math.floor(f * 1000) / 1000 : 1;
      row.style.zoom = z < 1 ? String(z) : "";
      setScale(z);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    ro.observe(row);
    return () => ro.disconnect();
  }, []);
  const unzoom: CSSProperties | undefined =
    scale < 1 ? { zoom: 1 / scale } : undefined;
  return { boxRef, rowRef, unzoom };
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
  const actionFit = useFitRowScale();
  // The 5-tile stat strip: one k from its own width (design × k), the same
  // design width as the content tabs below, so the two strips match.
  const [statRef, statK] = useStripScale();
  const statStyle = stripStyle(statK);
  const [pinCommunitiesOpen, setPinCommunitiesOpen] = useState(false);
  // Followers / Following open as a searchable modal (beta item 3); the
  // tiles keep their hrefs so a middle-click or a new tab still lands on
  // the full page.
  const [followList, setFollowList] = useState<FollowListKind | null>(null);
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
  const [sendOpen, setSendOpen] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  /** The hover bubble on the primary (Unfollow / Unsubscribe). */
  const [primaryMenuOpen, setPrimaryMenuOpen] = useState(false);
  /** The status fetch FAILED, as distinct from "this account sells
   *  nothing". Collapsing the two is what hid the cancel control. */
  const [subsError, setSubsError] = useState(false);
  const [points, setPoints] = useState(user.points);
  const router = useRouter();
  // Wallet addresses are the shell header's widget now — this header shows
  // none (founder 2026-10-06). The `*Address` fields below stay on the
  // summary because EditProfileModal still writes them.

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

  /** The green matrix check — the platform's own verification seal
   *  (BadgeIcon's GREEN_MATRIX kind). */
  const matrixVerified = !!user.badges?.some((b) => b.kind === "GREEN_MATRIX");

  /** Does the primary ADVERTISE the subscription instead of saying
   *  "Following"? (founder 2026-10-06.) Three things have to be true at
   *  once: you already follow, the creator genuinely sells a subscription
   *  at a quoted price, and they carry the green matrix check. A creator
   *  without the seal keeps the plain Following pill — the advert is a
   *  verified-account privilege, not a default. */
  const advertiseSubscribe =
    !isOwner && following && subsSellable && matrixVerified;

  /** Does the subscription chip own the primary slot at all? Either there
   *  is a live sub to MANAGE (always — this header owns the app's only
   *  cancel path, see above) or the advert above is on. */
  const subChipPrimary = !isOwner && (hasSubscription || advertiseSubscribe);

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
              (pin communities) only means something to the owner, so
              neither is rendered as a dead control on the other side. */}
          <div ref={actionFit.boxRef} className="pt-3 flex min-w-0 flex-1 justify-end">
          <div ref={actionFit.rowRef} className="flex w-max shrink-0 items-center gap-2">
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
                  ROW_ICON,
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
                  ROW_ICON,
                "disabled:opacity-60",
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

            {/* ＋ — pin communities as bubbles under the bio (max two
                pinned communities). Owner only: a visitor has nothing to
                configure here. Engaged = the picker it opens is open. */}
            {isOwner && (
              <button
                type="button"
                onClick={() => setPinCommunitiesOpen(true)}
                aria-label="Pin communities to your profile"
                title="Pin communities"
                aria-haspopup="dialog"
                aria-expanded={pinCommunitiesOpen}
                className={cn(
                  ROW_ICON,
                  "active:scale-95",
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
                menuStyle={actionFit.unzoom}
              />
            )}

            {/* SEND — the WORD, not an arrow (founder 2026-10-06), green,
                immediately left of the primary, and on EVERY profile
                including your own (it was gated to visitors and went missing
                on the owner view, which is the one the founder was looking
                at). Opens the REAL withdraw flow — on someone else's profile
                pre-addressed to their Solana wallet: same signer,
                same validation, same review step, with the recipient filled
                in. An account with no published Solana address has nothing
                to send to, so the button says so in the row's own error slot
                instead of opening a form that cannot be completed. */}
            <button
              type="button"
              onClick={() => {
                // Your OWN profile has no recipient to pre-fill — the send
                // flow opens unaddressed, which is the plain "send money"
                // it already is everywhere else in the app. Pre-filling it
                // would hand WithdrawModal your own wallet, which it
                // refuses by design ("that's this wallet's own address").
                if (isOwner) {
                  setSendError(null);
                  setSendOpen(true);
                  return;
                }
                if (!user.walletAddress) {
                  setSendError(
                    `@${user.username} hasn't published a Solana address to send to.`
                  );
                  return;
                }
                setSendError(null);
                setSendOpen(true);
              }}
              title="Send this user money."
              aria-label={
                isOwner ? "Send money" : `Send money to @${user.username}`
              }
              className={cn(
                ROW_TEXT,
                "border-transparent bg-green-500 text-black hover:bg-green-400 active:scale-[0.97]"
              )}
            >
              Send
            </button>

            {/* PRIMARY — one button, three faces:
                  owner                       → Edit profile
                  not following               → Follow
                  following                   → Following
                  following + sellable + ✓    → Subscribe · $x/mo (the advert)
                  subscribed                  → Subscribed ✓
                There is no separate unfollow control any more (founder
                2026-10-06): HOVERING the button opens a small bubble with
                Unfollow, plus Unsubscribe when money is actually moving.
                The bubble is on the WRAPPER, not the button, so the pointer
                can travel into it without it closing; clicking the button
                also toggles it, which is the touch path to the same menu. */}
            {isOwner ? (
              // A plain button on the row's own geometry, wearing the
              // secondary variant's colours. It used to be <Button size="sm">,
              // whose scale (h-8 px-3 text-sm rounded-full) is the shared
              // component's business and not this row's.
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className={cn(
                  ROW_TEXT,
                  "border-ink-600 bg-ink-700 text-white hover:bg-ink-600"
                )}
              >
                Edit profile
              </button>
            ) : !following && !hasSubscription ? (
              <button
                onClick={toggleFollow}
                disabled={followLoading}
                className={cn(
                  ROW_TEXT,
                  "border-transparent bg-green-400 text-black hover:bg-green-300 disabled:opacity-60"
                )}
                style={{ minWidth: 96 }}
              >
                {followLoading ? "…" : "Follow"}
              </button>
            ) : (
              <div
                className="relative"
                onMouseEnter={() => setPrimaryMenuOpen(true)}
                onMouseLeave={() => setPrimaryMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => {
                    // The chip's own job is the sheet (buy, or manage and
                    // cancel). The plain Following pill has no sheet, so a
                    // click there just opens the bubble — the touch path to
                    // Unfollow.
                    if (subChipPrimary) setSubsOpen(true);
                    else setPrimaryMenuOpen((v) => !v);
                  }}
                  aria-haspopup={subChipPrimary ? "dialog" : "menu"}
                  aria-expanded={subChipPrimary ? subsOpen : primaryMenuOpen}
                  disabled={followLoading}
                  title={
                    hasSubscription
                      ? "Manage or cancel your subscription"
                      : advertiseSubscribe
                        ? `Subscribe to @${user.username}`
                        : `Following @${user.username}`
                  }
                  className={cn(
                    ROW_TEXT,
                    "active:scale-[0.97] disabled:opacity-60",
                    hasSubscription
                      ? "border-green-400/60 bg-green-400/10 text-green-300 hover:bg-green-400/20"
                      : advertiseSubscribe
                        ? "border-transparent bg-green-500 text-black hover:bg-green-400"
                        : "border-ink-400 bg-transparent text-white hover:bg-ink-700"
                  )}
                  style={{ minWidth: 96 }}
                >
                  {hasSubscription ? (
                    <>
                      <Check size={12} strokeWidth={3} />
                      Subscribed
                    </>
                  ) : advertiseSubscribe ? (
                    <>
                      <Lock size={12} strokeWidth={2.5} />
                      {subs?.priceUsd != null
                        ? `Subscribe · $${subs.priceUsd}/mo`
                        : "Subscribe"}
                    </>
                  ) : (
                    "Following"
                  )}
                </button>

                {primaryMenuOpen && (following || hasSubscription) && (
                  <div
                    role="menu"
                    // pt-1.5 keeps a hoverable bridge between the button and
                    // the bubble, so the pointer can cross the gap.
                    className="absolute right-0 top-full z-[60] pt-1.5"
                    // Reciprocal of the row's fit zoom: the bubble keeps its
                    // normal size while the buttons scale.
                    style={actionFit.unzoom}
                  >
                    <div className="min-w-[168px] overflow-hidden rounded-xl border border-ink-700 bg-ink-900 shadow-2xl">
                      {hasSubscription && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setPrimaryMenuOpen(false);
                            // The sheet is the only cancel path — it opens on
                            // its manage/cancel view for a live subscriber.
                            setSubsOpen(true);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] font-bold text-ink-200 transition-colors hover:bg-white/[0.06] hover:text-white"
                        >
                          <Lock size={12} strokeWidth={2.5} />
                          Unsubscribe
                        </button>
                      )}
                      {following && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setPrimaryMenuOpen(false);
                            void toggleFollow();
                          }}
                          disabled={followLoading}
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] font-bold text-rose-300 transition-colors hover:bg-rose-500/10 hover:text-rose-200 disabled:opacity-60"
                        >
                          <UserMinus size={12} strokeWidth={2.5} />
                          Unfollow
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Name + handle — beneath the staggered avatar (X order). */}
        <div className="mt-3">
          <h1 className="text-xl font-bold flex items-center gap-1.5 flex-wrap">
            <span className="truncate">
              {profile.displayName || user.username}
            </span>
            {user.badges && user.badges.length > 0 && (
              // ONE EM of the name beside it (founder 2026-10-06, X's
              // proportions): text-xl is 20px, and the check glyphs carry
              // their own padding, so the drawn mark lands on the name's cap
              // height. It was 24 — a fifth taller than the text it verified.
              <BadgeRow badges={user.badges} size={20} />
            )}
          </h1>
          <p className="text-ink-400 mt-0.5">@{user.username}</p>
        </div>

        {profile.bio && (
          <p className="mt-3 text-white whitespace-pre-wrap">{profile.bio}</p>
        )}

        {/* The book — value, the window's move, the chart, total cash, and
            the 24H/7D/30D tabs. A 1:1 copy of the FOMO widget (founder,
            2026-10-06): freestanding, no border. Absent portfolio ⇒ absent
            widget; it never draws a flat line over $0.00. */}
        {user.portfolio && <ProfilePortfolioBox portfolio={user.portfolio} />}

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
          {/* How this account trades, beside when it joined (founder, FOMO
              reference): average holding period and lifetime fills. These
              replaced the lifetime post total — on a trading profile the
              number that sizes someone up is how long they hold, not how
              much they post. The post total still lives on the Posts tab.
              Null trading ⇒ neither renders; no zeros. */}
          {user.trading && (
            <>
              <span
                className="inline-flex items-center gap-1 tabular-nums"
                title="Average time a position is held"
              >
                <Clock size={14} />
                {formatHold(user.trading.avgHoldSeconds)} avg. hold
              </span>
              <span
                className="inline-flex items-center gap-1 tabular-nums"
                title={`${user.trading.tradeCount.toLocaleString()} lifetime trades`}
              >
                <Repeat size={14} />
                {user.trading.tradeCount.toLocaleString()} trades
              </span>
            </>
          )}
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

          {/* RIGHT — the parachute + glowing green points (links to
              /leaderboard), and nothing else.

              GONE from this cluster, both on 2026-10-06: the hearts total
              (a lifetime reaction count is a social vanity figure on a
              surface that now leads with the book) and the WALLET dropdown
              (the shell header already carries the wallet widget, so the
              chain-logo trigger here was a second door to the same room).

              The bell, the chat button and ＋ used to live here. They have
              moved UP to the action row beside the primary button (one
              eye-line) — they are rendered exactly ONCE, up there. Do not
              re-add copies here. */}
          <div className="ml-auto inline-flex items-center gap-2">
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
        {/* Send refused before it opened — same slot, same grammar. */}
        {sendError && (
          <p role="alert" className="mt-3 text-[12.5px] text-red-400">
            {sendError}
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
            onClick={(e) => {
              // Like StatTile: a modifier / middle click keeps the full page.
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              setFollowList("followers");
            }}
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
        <div ref={statRef} className="mt-4 grid grid-cols-5" style={statStyle.grid}>
          <StatTile
            k={statK}
            href={`/profile/${user.username}/following`}
            value={user.followingCount}
            label="Following"
            onOpen={() => setFollowList("following")}
          />
          <StatTile
            k={statK}
            href={`/profile/${user.username}/followers`}
            value={followersCount}
            label="Followers"
            onOpen={() => setFollowList("followers")}
          />
          {/* Subscribers replaces the old Posts tile. The lifetime post total
              moved up to the join-date line as muted text — a tile is a
              destination, and "how many people pay for this creator" earns
              that slot far more than a number that never changes what you do. */}
          <StatTile
            k={statK}
            href={`/profile/${user.username}/subscribers`}
            value={user.subscriberCount}
            label="Subscribers"
          />
          <StatTile
            k={statK}
            href={`/profile/${user.username}/streams`}
            value={user.streamCount}
            label="Streams"
          />
          <StatTile
            k={statK}
            href={`/profile/${user.username}/referrals`}
            value={user.referralCount}
            label="Referrals"
          />
        </div>
      </div>

      {followList && (
        <FollowListModal
          username={user.username}
          kind={followList}
          count={followList === "followers" ? followersCount : user.followingCount}
          onClose={() => setFollowList(null)}
        />
      )}

      {isOwner && (
        <PinCommunitiesModal
          open={pinCommunitiesOpen}
          onClose={() => setPinCommunitiesOpen(false)}
          // The chips under the bio are server-rendered from the saved pins.
          onSaved={() => router.refresh()}
        />
      )}


      {/* Send money to this profile — the REAL withdraw flow (same signer,
          same validation, same review step), pre-addressed to their wallet.
          Mounted only while open: it opens RPC connections and a balance
          read of its own. */}
      {sendOpen && (isOwner || user.walletAddress) && (
        <WithdrawModal
          onClose={() => setSendOpen(false)}
          // Unaddressed on your own profile; pre-addressed on anybody
          // else's. Both are the same real flow.
          recipient={isOwner ? null : user.walletAddress}
          recipientLabel={isOwner ? null : user.username}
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
  menuStyle,
}: {
  level: NotifyLevel;
  following: boolean;
  onSet: (level: NotifyLevel) => void;
  /** The action row's reciprocal zoom, so the menu keeps its normal size. */
  menuStyle?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const isOn = level !== "NONE";
  // Engaged = reminders are on, or the menu this button owns is open.
  const engaged = following && (isOn || open);
  const menuRef = useRef<HTMLDivElement>(null);

  // The menu hangs right-0 off the bell, and on a narrow phone the bell sits
  // left of centre, so the 256px menu would run off the left edge. Once it
  // mounts, nudge it horizontally so it stays 8px inside the viewport. The
  // menu's net zoom is 1 (menuStyle cancels the row's), so the measured
  // overflow in viewport px is the right offset to apply.
  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;
    const place = () => {
      menu.style.right = "";
      const r = menu.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const pad = 8;
      let shift = 0;
      if (r.left < pad) shift = pad - r.left;
      else if (r.right > vw - pad) shift = vw - pad - r.right;
      if (shift !== 0) menu.style.right = `${-shift}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, following, menuStyle]);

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
          ROW_ICON,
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
            ref={menuRef}
            role="menu"
            style={menuStyle}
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
  k,
  href,
  value,
  label,
  onOpen,
}: {
  /** The strip's scale (useStripScale): every size is design × k. */
  k: number;
  href: string;
  value: number;
  label: string;
  /** Open in place (a modal) on a plain click; the href stays for
   *  middle-click, cmd-click and new tabs. */
  onOpen?: () => void;
}) {
  const st = stripStyle(k);
  return (
    <Link
      href={href}
      onClick={
        onOpen
          ? (e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onOpen();
            }
          : undefined
      }
      data-testid={onOpen ? `profile-stat-${label.toLowerCase()}` : undefined}
      title={`${value.toLocaleString()} ${label.toLowerCase()}`}
      style={st.tile}
      className="group flex flex-col items-center justify-center border border-ink-700/70 bg-ink-950 text-center transition-all duration-150 ease-out hover:border-green-400/40 hover:bg-ink-800 hover:-translate-y-px active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
    >
      <span
        className="font-extrabold tabular-nums leading-tight text-white"
        style={st.value}
      >
        {formatCount(value)}
      </span>
      <span
        className="w-full truncate font-semibold uppercase tracking-wider text-ink-400 transition-colors group-hover:text-green-300"
        style={st.label}
      >
        {label}
      </span>
    </Link>
  );
}
