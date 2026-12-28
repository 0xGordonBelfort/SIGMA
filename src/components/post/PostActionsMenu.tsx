"use client";

// 3-dot menu rendered at the bottom-right of every post.
//
// Author-only options (edit/delete/pin/highlight/reply audience/disclosure/
// promo) only show when viewerUserId === author.id. Edit specifically
// disappears 10 minutes after creation — the server enforces the same window.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import x from "@/components/token/phone/tokenTabs.module.css";
import { apiErrorMessage, toast, type ApiErrorBody } from "@/lib/ui/toast";
import {
  MoreHorizontal,
  Pencil,
  Trash2,
  BarChart3,
  Users,
  Pin,
  Star,
  MessageSquare,
  AlertTriangle,
  DollarSign,
  X,
  Check,
  Loader2,
  Bookmark,
  BookmarkCheck,
  Ban,
} from "lucide-react";

const EDIT_WINDOW_MS = 10 * 60 * 1000;

/** /api/posts/[id] machine codes → readable copy. These used to reach a native
 *  alert() verbatim ("Couldn't delete: DELETE_BLOCKED_BY_RELATION"). */
const POST_ACTION_ERRORS: Record<string, string> = {
  UNAUTHORIZED: "You've been signed out. Sign in again, then retry.",
  FORBIDDEN: "Only the author can change this post.",
  NOT_FOUND: "This post no longer exists.",
  INVALID_BODY: "That change couldn't be saved. Try again.",
  VALUE_REQUIRED: "Pick an option first.",
  EDIT_WINDOW_CLOSED: "Posts can only be edited in the first 10 minutes.",
  BODY_REQUIRED: "A post can't be empty.",
  DELETE_BLOCKED_BY_RELATION:
    "This post can't be deleted yet because other activity still points at it. Try again later.",
  DELETE_FAILED: "Couldn't delete this post. Try again.",
  CANNOT_PIN_REPLY: "Replies can't be pinned to your profile.",
  CANNOT_HIGHLIGHT_REPLY: "Replies can't be added to your highlights.",
  // Block route (POST /api/users/[username]/block).
  USER_NOT_FOUND: "That account no longer exists.",
  CANNOT_BLOCK_SELF: "You can't block yourself.",
  RATE_LIMITED: "Too many changes at once. Wait a moment and try again.",
};

/** The post fields a PATCH can change, as the route returns them (the full
 *  Post row, dates as ISO strings). Mirrored to the card via onPostUpdated. */
export interface PostMenuPatch {
  body?: string | null;
  editedAt?: string | null;
  pinnedAt?: string | null;
  highlightedAt?: string | null;
  replyAudience?: ReplyAudience;
  contentDisclosure?: ContentDisclosure;
  promotionalLabel?: boolean;
}

/**
 * PortalDropdown — the ⋮ menu (and its two submenu panels), lifted OUT of the
 * feed's scroll container.
 *
 * WHY. All three panels used to render inline as `absolute z-50 right-0
 * bottom-full mb-2`. On /preview?view=foryou and /preview?view=profile the
 * timeline scrolls inside `[data-testid="feed-scroll-region"]`
 * (position:relative, overflow-y:auto, z-index:auto), whose clip box starts
 * BELOW the trending carousel — so an upward-opening menu on a post near the
 * top of the scroller is simply not painted. Measured on the identical defect
 * in MarketEngagementRow: 147 of the menu's 154px fell outside the clip box and
 * `document.elementFromPoint` over the menu's own rect returned the CAROUSEL's
 * art span. That is overflow clipping, NOT z-order — the carousel's z-index is
 * `auto` and the menu's was 50, so raising the number could never have helped.
 *
 * The house escape hatch (ItemActionsMenu, MarketEngagementRow): portal to
 * document.body, position:fixed, menu tier z-[210] — above page chrome, still
 * UNDER the reward flyer (z-[300]) and the modals (z-[320]). Anchor tracking
 * recomputes on resize + capture-phase scroll so the menu stays glued to its
 * trigger while the feed scrolls.
 *
 * NOTE the deliberate omission of `animate-sigma-fade-in`: that keyframe ends
 * on `transform: translate(-50%, 0)` with fill-mode forwards (globals.css), a
 * centering hack for `left-1/2` popovers that would park this right-aligned
 * menu half its own width to the left. These panels never animated, and the
 * house menu (ItemActionsMenu) doesn't either, so they stay un-animated.
 *
 * Dismissal stays with the caller's outside-mousedown effect — the portal node
 * is handed back through `menuRef` so that effect can tell "inside the menu"
 * from "outside".
 *
 * EXPORTED (2026-08-12) so PostCard's RepostMenu — an identical panel with an
 * identical overflow-clip defect, just opening DOWN-LEFT and narrower — reuses
 * this one implementation instead of growing a second copy. The `side`,
 * `align` and `widthClass` props exist ONLY to describe that second geometry;
 * their defaults reproduce the ⋮ menu's original above/right/w-64 placement
 * byte-for-byte, so this menu is unchanged.
 */

export function PortalDropdown({
  anchorRef,
  menuRef,
  ariaLabel,
  children,
  side = "above",
  align = "right",
  widthClass = "w-64",
}: {
  /** The trigger wrapper the menu hangs off. */
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Filled with the portaled menu node (outside-tap discrimination). */
  menuRef: React.RefObject<HTMLDivElement | null>;
  ariaLabel: string;
  children: ReactNode;
  /** Preferred vertical side. "above" = the ⋮ menu's `bottom-full mb-2`;
   *  "below" = the repost menu's `mt-1`. Either flips to the other when
   *  there is no room, then clamps into the viewport. */
  side?: "above" | "below";
  /** Which edge lines up with the anchor's: "right" = `right-0`,
   *  "left" = `left-0`. */
  align?: "left" | "right";
  /** Tailwind width class for the panel. */
  widthClass?: string;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const recompute = useCallback(() => {
    const anchor = anchorRef.current;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Same geometry the inline `bottom-full right-0 mb-2` / `mt-1 left-0`
    // produced, then flipped to the other side when there is no room, then
    // clamped inside the viewport.
    let top: number;
    if (side === "above") {
      top = a.top - m.height - 8;
      if (top < 8) {
        const below = a.bottom + 8;
        top =
          below + m.height <= vh - 8 ? below : Math.max(8, vh - m.height - 8);
      }
    } else {
      top = a.bottom + 4;
      if (top + m.height > vh - 8) {
        const above = a.top - m.height - 4;
        top = above >= 8 ? above : Math.max(8, vh - m.height - 8);
      }
    }
    const rawLeft = align === "right" ? a.right - m.width : a.left;
    const left = Math.max(8, Math.min(rawLeft, vw - m.width - 8));
    setPos((p) => (p && p.top === top && p.left === left ? p : { top, left }));
  }, [anchorRef, menuRef, side, align]);

  useLayoutEffect(() => {
    recompute();
  }, [recompute]);

  useEffect(() => {
    const onChange = () => recompute();
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, true);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange, true);
    };
  }, [recompute]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      style={{
        position: "fixed",
        top: pos ? pos.top : 0,
        left: pos ? pos.left : 0,
        // Never flash at (0,0) before the first measure.
        visibility: pos ? "visible" : "hidden",
      }}
      className={`z-[210] ${widthClass} rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 text-sm`}
    >
      {children}
    </div>,
    document.body
  );
}

type ReplyAudience = "PUBLIC" | "FOLLOWERS" | "MENTIONED";
type ContentDisclosure = "NONE" | "SENSITIVE" | "AI_GENERATED" | "GRAPHIC";

interface PostActionsMenuProps {
  /** The dots as the phone's row of actions has them (post/phone/PhonePost). */
  phone?: boolean;
  postId: string;
  authorId: string;
  body: string | null;
  createdAt: string;
  viewerUserId?: string | null;
  pinnedAt?: string | null;
  highlightedAt?: string | null;
  replyAudience?: ReplyAudience;
  contentDisclosure?: ContentDisclosure;
  promotionalLabel?: boolean;
  /** Whether a real Post row stands behind `postId`. FALSE on DEMO_MODE
   *  fixture posts (`p_fy_…`, `p_tr_…`, `demo-…`, `clip-post-…`, `__fake_…`),
   *  which have no row: /posts/[id]/analytics and /posts/[id]/interactions
   *  both resolve the id with prisma.post.findUnique and notFound() when it
   *  misses, so on a seeded feed BOTH items were a guaranteed 404 — and with
   *  NEXT_PUBLIC_DEMO_MODE=1 that is every post a beta tester opens. Same
   *  seam the card's Reply link already uses (replyHref = null on a fixture).
   *  Omitted → treated as true, so callers that never had fixtures are
   *  byte-identical. */
  analyticsAvailable?: boolean;
  /** BOOKMARK — moved off the engagement row into this menu (founder,
   *  2026-08-03). The parent still owns the toggle + its optimistic
   *  state and count; the menu only renders the item and calls back.
   *  Omit `onToggleBookmark` and the item disappears entirely, so
   *  surfaces that never had a bookmark affordance are unchanged. */
  bookmarked?: boolean;
  bookmarkCount?: number;
  onToggleBookmark?: () => void;
  /** Called after a successful delete so the parent can remove the row. */
  onDeleted?: () => void;
  /** Fired after a successful moderation patch (pin/unpin, highlight,
   *  audience, disclosure…). Surfaces that hold posts in CLIENT state — the
   *  feed's FeedTabs list — must use this to update their copy: patch() calls
   *  router.refresh(), which only re-runs server components and leaves those
   *  lists untouched. Server-rendered surfaces can ignore it. */
  onChanged?: (action: string) => void;
  /** The author's handle — the block route is keyed by username. Without it
   *  the Block item is not offered. */
  authorUsername?: string;
  /** True for a reply: replies cannot be pinned to a profile, so the Pin item
   *  is hidden (the server refuses it with CANNOT_PIN_REPLY too). */
  isReply?: boolean;
  /** Fired after a successful PATCH with the post's new state as the server
   *  saved it, so a card held in client state (FeedTabs) shows an edit — new
   *  body and the "edited" tag — without a reload. */
  onPostUpdated?: (patch: PostMenuPatch) => void;
  /** On a phone, to whoever is on stage in the live room they are in: the post hangs
   *  beside its video, or comes down again (liveroom/phone/pinning.ts). */
  livePin?: { on: boolean; toggle: () => void };
  /** Fired after the viewer blocks the author. Present = the Block item is
   *  offered (non-authors, signed in, real rows); the parent removes the
   *  author's cards from whatever list it holds. */
  onAuthorBlocked?: () => void;
}

export function PostActionsMenu(props: PostActionsMenuProps) {
  const isAuthor = !!props.viewerUserId && props.viewerUserId === props.authorId;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [submenu, setSubmenu] = useState<
    null | "replyAudience" | "disclosure"
  >(null);
  /** Trigger wrapper — both the anchor the portaled panel is positioned
   *  against and the "inside" half of the outside-click test. */
  const ref = useRef<HTMLDivElement>(null);
  /** The portaled panel itself. Only ONE of the three panels (main menu,
   *  reply-audience, disclosure) is mounted at a time — they are mutually
   *  exclusive on `submenu` — so a single ref covers all of them.
   *  It is REQUIRED, not optional: once the panel is portaled to
   *  document.body it is no longer inside `ref`, so a mousedown landing on a
   *  menu item would read as "outside", close the menu, and the button would
   *  unmount before the click ever reached it. */
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
      setSubmenu(null);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const ageMs = Date.now() - new Date(props.createdAt).getTime();
  const editAvailable = isAuthor && ageMs < EDIT_WINDOW_MS;
  /** Gate for the two items that navigate to a /posts/[id]/… page keyed on a
   *  real Post row (see the prop's doc comment). Default true = unchanged. */
  const analyticsAvailable = props.analyticsAvailable ?? true;

  // Locally-tracked moderation state. null = "no local change yet, trust the
  // prop"; anything else = this menu changed it during this session.
  //
  // EVERY field the menu can mutate needs an entry here, not just pin/highlight:
  // on a client-state feed the props never refresh, so reading the current
  // value straight off props left the submenus checking the OLD choice and —
  // worse — made the promotional label uncloseable, because its payload is
  // computed as the negation of the prop and so re-sent `true` forever.
  const [pinnedLocal, setPinnedLocal] = useState<boolean | null>(null);
  const [highlightedLocal, setHighlightedLocal] = useState<boolean | null>(null);
  const [replyAudienceLocal, setReplyAudienceLocal] =
    useState<ReplyAudience | null>(null);
  const [disclosureLocal, setDisclosureLocal] =
    useState<ContentDisclosure | null>(null);
  const [promotionalLocal, setPromotionalLocal] = useState<boolean | null>(null);
  const isPinned = pinnedLocal ?? Boolean(props.pinnedAt);
  const isHighlighted = highlightedLocal ?? Boolean(props.highlightedAt);
  const replyAudience =
    replyAudienceLocal ?? props.replyAudience ?? "PUBLIC";
  const contentDisclosure =
    disclosureLocal ?? props.contentDisclosure ?? "NONE";
  const isPromotional = promotionalLocal ?? Boolean(props.promotionalLabel);

  async function patch(payload: Record<string, unknown>) {
    const res = await fetch(`/api/posts/${props.postId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
      toast(apiErrorMessage(data, POST_ACTION_ERRORS, "That didn't save. Try again."));
      return false;
    }
    // The route answers `{ post }` — the saved row. Hand its mutable fields to
    // the card so a client-state feed shows the change (an edit's new body and
    // "edited" tag above all) without waiting for a reload.
    const saved = (await res.json().catch(() => null)) as {
      post?: Record<string, unknown>;
    } | null;
    const row = saved?.post;
    if (row && props.onPostUpdated) {
      const str = (v: unknown) => (typeof v === "string" ? v : null);
      props.onPostUpdated({
        body: str(row.body),
        editedAt: str(row.editedAt),
        pinnedAt: str(row.pinnedAt),
        highlightedAt: str(row.highlightedAt),
        ...(typeof row.replyAudience === "string"
          ? { replyAudience: row.replyAudience as ReplyAudience }
          : {}),
        ...(typeof row.contentDisclosure === "string"
          ? { contentDisclosure: row.contentDisclosure as ContentDisclosure }
          : {}),
        ...(typeof row.promotionalLabel === "boolean"
          ? { promotionalLabel: row.promotionalLabel }
          : {}),
      });
    }
    setOpen(false);
    setSubmenu(null);
    // Track the change locally so THIS menu's labels are correct immediately.
    // props.pinnedAt / props.highlightedAt come from the parent's data, which
    // on a client-state feed never updates — so without this the item still
    // read "Pin to profile" on an already-pinned post, and tapping it fired
    // the wrong action.
    const act = typeof payload.action === "string" ? payload.action : "";
    if (act === "pin") setPinnedLocal(true);
    if (act === "unpin") setPinnedLocal(false);
    if (act === "highlight") setHighlightedLocal(true);
    if (act === "unhighlight") setHighlightedLocal(false);
    // The setter actions carry the new value in the payload — the server
    // persists it verbatim, so mirroring it is exact.
    if (act === "replyAudience" && typeof payload.replyAudience === "string")
      setReplyAudienceLocal(payload.replyAudience as ReplyAudience);
    if (
      act === "contentDisclosure" &&
      typeof payload.contentDisclosure === "string"
    )
      setDisclosureLocal(payload.contentDisclosure as ContentDisclosure);
    if (
      act === "promotionalLabel" &&
      typeof payload.promotionalLabel === "boolean"
    )
      setPromotionalLocal(payload.promotionalLabel);
    props.onChanged?.(act);
    router.refresh();
    return true;
  }

  const [blocking, setBlocking] = useState(false);
  async function handleBlock() {
    const handle = props.authorUsername;
    if (!handle || blocking) return;
    if (
      !confirm(
        `Block @${handle}? They won't be able to follow you, reply to or react to your posts, or message you, and you won't see their posts. Any follow between you is removed.`
      )
    )
      return;
    setBlocking(true);
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(handle)}/block`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
        toast(
          apiErrorMessage(
            data,
            POST_ACTION_ERRORS,
            `Couldn't block @${handle}. Try again.`
          )
        );
        return;
      }
      setOpen(false);
      toast(`Blocked @${handle}. Unblock any time in Settings.`);
      props.onAuthorBlocked?.();
      router.refresh();
    } catch {
      toast("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBlocking(false);
    }
  }

  async function handleDelete() {
    if (!confirm("Delete this post? This can't be undone.")) return;
    try {
      const res = await fetch(`/api/posts/${props.postId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        // Surface the actual server message — silent "Delete failed" hid real
        // bugs (auth, foreign-key violations, etc).
        // The server classifies the failure into a code (it no longer echoes
        // driver messages); map that to copy rather than printing the code.
        const data = (await res.json().catch(() => ({}))) as ApiErrorBody;
        toast(
          apiErrorMessage(
            data,
            POST_ACTION_ERRORS,
            `Couldn't delete this post (error ${res.status}). Try again.`
          )
        );
        return;
      }
      setOpen(false);
      // Remove from any client-side feed list immediately. Pages backed
      // purely by server components ignore this and rely on router.refresh().
      props.onDeleted?.();
      // If we're on the post detail page, the post we just deleted IS the
      // page — kick back to the feed so we don't 404 on refresh.
      if (
        typeof window !== "undefined" &&
        window.location.pathname.startsWith(`/posts/${props.postId}`)
      ) {
        router.replace("/feed");
        return;
      }
      router.refresh();
    } catch {
      toast("Couldn't reach the server. Check your connection and try again.");
    }
  }

  return (
    <div className="relative" ref={ref} style={props.phone ? { display: "flex", marginLeft: "auto" } : undefined}>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Post actions"
        className={
          props.phone
            ? x.dots
            : "h-8 w-8 rounded-full text-ink-400 hover:bg-ink-700 hover:text-white inline-flex items-center justify-center transition"
        }
      >
        <MoreHorizontal size={props.phone ? 17 : 18} strokeWidth={props.phone ? 2.2 : undefined} />
      </button>

      {open && !submenu && !editing && (
        <PortalDropdown
          anchorRef={ref}
          menuRef={menuRef}
          ariaLabel="Post actions"
        >
          {/* Bookmark — first item: it's the only action here every
              viewer (not just the author) uses on every post. Keeps the
              amber active treatment the row's toggle had. */}
          {props.onToggleBookmark && (
            <MenuItem
              icon={
                props.bookmarked ? (
                  <BookmarkCheck
                    size={14}
                    fill="currentColor"
                    className="text-amber-400"
                  />
                ) : (
                  <Bookmark size={14} />
                )
              }
              label={props.bookmarked ? "Remove bookmark" : "Bookmark"}
              hint={
                props.bookmarkCount && props.bookmarkCount > 0
                  ? String(props.bookmarkCount)
                  : undefined
              }
              onClick={() => {
                setOpen(false);
                props.onToggleBookmark?.();
              }}
            />
          )}
          {isAuthor && editAvailable && (
            <MenuItem
              icon={<Pencil size={14} />}
              label="Edit post"
              hint={remaining(ageMs)}
              onClick={() => setEditing(true)}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<Trash2 size={14} />}
              label="Delete post"
              danger
              onClick={handleDelete}
            />
          )}
          {analyticsAvailable && (
            <MenuItem
              icon={<BarChart3 size={14} />}
              label="View analytics"
              onClick={() => {
                setOpen(false);
                router.push(`/posts/${props.postId}/analytics`);
              }}
            />
          )}
          {isAuthor && analyticsAvailable && (
            <MenuItem
              icon={<Users size={14} />}
              label="View interactions"
              onClick={() => {
                setOpen(false);
                router.push(`/posts/${props.postId}/interactions`);
              }}
            />
          )}
          {isAuthor && !props.isReply && (
            <MenuItem
              icon={<Pin size={14} />}
              label={isPinned ? "Unpin from profile" : "Pin to profile"}
              onClick={() =>
                patch({ action: isPinned ? "unpin" : "pin" })
              }
            />
          )}
          {/* Only where the phone's live room can take it: elsewhere the item was a
              dead end (console.log, menu stayed open), and stays away. */}
          {props.livePin && (
            <MenuItem
              icon={<Pin size={14} />}
              label={
                props.livePin.on ? "Unpin from Live Room" : "Pin to Live Room"
              }
              onClick={() => {
                setOpen(false);
                props.livePin?.toggle();
              }}
            />
          )}
          {isAuthor && !props.isReply && (
            <MenuItem
              icon={<Star size={14} />}
              label={
                isHighlighted
                  ? "Remove from highlights"
                  : "Add to highlights"
              }
              onClick={() =>
                patch({
                  action: isHighlighted ? "unhighlight" : "highlight",
                })
              }
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<MessageSquare size={14} />}
              label="Change who can reply"
              hint={replyAudienceLabel(replyAudience)}
              onClick={() => setSubmenu("replyAudience")}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<AlertTriangle size={14} />}
              label={
                contentDisclosure !== "NONE"
                  ? "Edit content disclosure"
                  : "Add content disclosure"
              }
              hint={disclosureLabel(contentDisclosure)}
              onClick={() => setSubmenu("disclosure")}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<DollarSign size={14} />}
              label={
                isPromotional
                  ? "Remove promotional label"
                  : "Add promotional label"
              }
              hint="Paid content"
              onClick={() =>
                patch({
                  action: "promotionalLabel",
                  promotionalLabel: !isPromotional,
                })
              }
            />
          )}
          {/* Block — non-authors only, signed in, and only where the parent
              can act on it (onAuthorBlocked) and the handle is known. */}
          {!isAuthor &&
            !!props.viewerUserId &&
            !!props.authorUsername &&
            props.onAuthorBlocked && (
              <MenuItem
                icon={
                  blocking ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Ban size={14} />
                  )
                }
                label={`Block @${props.authorUsername}`}
                danger
                onClick={() => void handleBlock()}
              />
            )}
        </PortalDropdown>
      )}

      {open && submenu === "replyAudience" && (
        <SubmenuPanel
          anchorRef={ref}
          menuRef={menuRef}
          title="Who can reply"
          onBack={() => setSubmenu(null)}
        >
          {(
            [
              ["PUBLIC", "Everyone"],
              ["FOLLOWERS", "People you follow"],
              ["MENTIONED", "Only people you mention"],
            ] as const
          ).map(([value, label]) => (
            <MenuItem
              key={value}
              icon={
                <Check
                  size={14}
                  className={
                    replyAudience === value ? "text-white" : "text-transparent"
                  }
                />
              }
              label={label}
              onClick={() =>
                patch({ action: "replyAudience", replyAudience: value })
              }
            />
          ))}
        </SubmenuPanel>
      )}

      {open && submenu === "disclosure" && (
        <SubmenuPanel
          anchorRef={ref}
          menuRef={menuRef}
          title="Content disclosure"
          onBack={() => setSubmenu(null)}
        >
          {(
            [
              ["NONE", "None"],
              ["SENSITIVE", "Sensitive content"],
              ["AI_GENERATED", "AI-generated"],
              ["GRAPHIC", "Graphic content"],
            ] as const
          ).map(([value, label]) => (
            <MenuItem
              key={value}
              icon={
                <Check
                  size={14}
                  className={
                    contentDisclosure === value
                      ? "text-white"
                      : "text-transparent"
                  }
                />
              }
              label={label}
              onClick={() =>
                patch({
                  action: "contentDisclosure",
                  contentDisclosure: value,
                })
              }
            />
          ))}
        </SubmenuPanel>
      )}

      {editing && (
        <EditModal
          initialBody={props.body ?? ""}
          onClose={() => setEditing(false)}
          onSubmit={async (body) => {
            const ok = await patch({ action: "edit", body });
            if (ok) setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  danger,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      }}
      className={
        "w-full text-left px-3 py-2 hover:bg-ink-800 inline-flex items-center gap-2 " +
        (danger ? "text-red-400" : "text-white")
      }
    >
      <span className="w-4 inline-flex justify-center">{icon}</span>
      <span className="flex-1">{label}</span>
      {hint && <span className="text-[11px] text-ink-400">{hint}</span>}
    </button>
  );
}

function SubmenuPanel({
  anchorRef,
  menuRef,
  title,
  onBack,
  children,
}: {
  anchorRef: React.RefObject<HTMLElement | null>;
  menuRef: React.RefObject<HTMLDivElement | null>;
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <PortalDropdown anchorRef={anchorRef} menuRef={menuRef} ariaLabel={title}>
      <div className="flex items-center gap-2 px-3 py-2 border-b border-ink-700">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onBack();
          }}
          className="text-ink-400 hover:text-white"
        >
          ←
        </button>
        <span className="text-xs uppercase tracking-wider font-bold text-ink-300">
          {title}
        </span>
      </div>
      {children}
    </PortalDropdown>
  );
}

function EditModal({
  initialBody,
  onClose,
  onSubmit,
}: {
  initialBody: string;
  onClose: () => void;
  onSubmit: (body: string) => Promise<void>;
}) {
  const [body, setBody] = useState(initialBody);
  const [busy, setBusy] = useState(false);

  return (
    <div
      // z-[210] — the overlay tier this file's PortalDropdown already uses.
      // z-[100] TIED the mobile bottom nav and lost on DOM order, leaving the
      // nav live and tappable on top of an open Edit-post dialog.
      className="fixed inset-0 z-[210] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-ink-500 bg-ink-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-lg font-extrabold tracking-tight">Edit post</h2>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-full hover:bg-ink-800 inline-flex items-center justify-center"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <p className="px-5 text-[11px] text-ink-400">
          Edits are only allowed within the first 10 minutes after posting.
        </p>
        <div className="px-4 py-3">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={5}
            maxLength={500}
            className="w-full bg-ink-800 border border-ink-600 rounded-2xl p-3 text-white focus:outline-none focus:border-white"
          />
          <div className="text-[11px] text-ink-400 text-right mt-1">
            {body.length}/500
          </div>
        </div>
        <div className="px-4 pb-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-full border border-ink-500 text-white text-sm font-semibold hover:bg-ink-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || body.trim().length === 0}
            onClick={async () => {
              setBusy(true);
              await onSubmit(body);
              setBusy(false);
            }}
            className="h-9 px-4 rounded-full bg-white text-black text-sm font-bold hover:bg-ink-200 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function replyAudienceLabel(v: ReplyAudience): string {
  if (v === "PUBLIC") return "Everyone";
  if (v === "FOLLOWERS") return "Follows";
  return "Mentioned";
}

function disclosureLabel(v: ContentDisclosure): string {
  if (v === "NONE") return "Off";
  if (v === "SENSITIVE") return "Sensitive";
  if (v === "AI_GENERATED") return "AI";
  return "Graphic";
}

function remaining(ageMs: number): string {
  const ms = EDIT_WINDOW_MS - ageMs;
  if (ms <= 0) return "0m";
  const m = Math.floor(ms / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${m}m ${s}s`;
}
