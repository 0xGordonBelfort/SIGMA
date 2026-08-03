"use client";

// 3-dot menu rendered at the bottom-right of every post.
//
// Author-only options (edit/delete/pin/highlight/reply audience/disclosure/
// promo) only show when viewerUserId === author.id. Edit specifically
// disappears 10 minutes after creation — the server enforces the same window.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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
} from "lucide-react";

const EDIT_WINDOW_MS = 10 * 60 * 1000;

type ReplyAudience = "PUBLIC" | "FOLLOWERS" | "MENTIONED";
type ContentDisclosure = "NONE" | "SENSITIVE" | "AI_GENERATED" | "GRAPHIC";

interface PostActionsMenuProps {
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
}

export function PostActionsMenu(props: PostActionsMenuProps) {
  const isAuthor = !!props.viewerUserId && props.viewerUserId === props.authorId;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [submenu, setSubmenu] = useState<
    null | "replyAudience" | "disclosure"
  >(null);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setSubmenu(null);
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const ageMs = Date.now() - new Date(props.createdAt).getTime();
  const editAvailable = isAuthor && ageMs < EDIT_WINDOW_MS;

  // Locally-tracked moderation state. null = "no local change yet, trust the
  // prop"; true/false = this menu changed it during this session.
  const [pinnedLocal, setPinnedLocal] = useState<boolean | null>(null);
  const [highlightedLocal, setHighlightedLocal] = useState<boolean | null>(null);
  const isPinned = pinnedLocal ?? Boolean(props.pinnedAt);
  const isHighlighted = highlightedLocal ?? Boolean(props.highlightedAt);

  async function patch(payload: Record<string, unknown>) {
    const res = await fetch(`/api/posts/${props.postId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error ?? "Action failed");
      return false;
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
    props.onChanged?.(act);
    router.refresh();
    return true;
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
        const data = await res.json().catch(() => ({}));
        const reason =
          data?.error ?? `HTTP ${res.status} ${res.statusText || ""}`.trim();
        alert(`Couldn't delete: ${reason}`);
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
    } catch (e) {
      alert(`Couldn't delete: ${(e as Error).message}`);
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label="Post actions"
        className="h-8 w-8 rounded-full text-ink-400 hover:bg-ink-700 hover:text-white inline-flex items-center justify-center transition"
      >
        <MoreHorizontal size={18} />
      </button>

      {open && !submenu && !editing && (
        <div className="absolute z-50 right-0 bottom-full mb-2 w-64 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 text-sm">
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
          <MenuItem
            icon={<BarChart3 size={14} />}
            label="View analytics"
            onClick={() => {
              setOpen(false);
              router.push(`/posts/${props.postId}/analytics`);
            }}
          />
          {isAuthor && (
            <MenuItem
              icon={<Users size={14} />}
              label="View interactions"
              onClick={() => {
                setOpen(false);
                router.push(`/posts/${props.postId}/interactions`);
              }}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<Pin size={14} />}
              label={isPinned ? "Unpin from profile" : "Pin to profile"}
              onClick={() =>
                patch({ action: isPinned ? "unpin" : "pin" })
              }
            />
          )}
          {/* "Pin to Live Space" is intentionally absent — the item was a
              dead-end (console.log, menu stayed open). It returns when the
              pin-to-live-room flow is wired to a real API. */}
          {isAuthor && (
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
              hint={replyAudienceLabel(props.replyAudience ?? "PUBLIC")}
              onClick={() => setSubmenu("replyAudience")}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<AlertTriangle size={14} />}
              label={
                props.contentDisclosure && props.contentDisclosure !== "NONE"
                  ? "Edit content disclosure"
                  : "Add content disclosure"
              }
              hint={disclosureLabel(props.contentDisclosure ?? "NONE")}
              onClick={() => setSubmenu("disclosure")}
            />
          )}
          {isAuthor && (
            <MenuItem
              icon={<DollarSign size={14} />}
              label={
                props.promotionalLabel
                  ? "Remove promotional label"
                  : "Add promotional label"
              }
              hint="Paid content"
              onClick={() =>
                patch({
                  action: "promotionalLabel",
                  promotionalLabel: !props.promotionalLabel,
                })
              }
            />
          )}
        </div>
      )}

      {open && submenu === "replyAudience" && (
        <SubmenuPanel title="Who can reply" onBack={() => setSubmenu(null)}>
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
                    (props.replyAudience ?? "PUBLIC") === value
                      ? "text-white"
                      : "text-transparent"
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
                    (props.contentDisclosure ?? "NONE") === value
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
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="absolute z-50 right-0 bottom-full mb-2 w-64 rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl py-1 text-sm">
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
    </div>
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
      className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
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
