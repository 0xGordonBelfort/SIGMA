"use client";

// Drafts list — the surface that was missing after "Save to drafts" got real
// persistence: drafts were written and restorable, but nothing listed them.
//
// Tapping a draft opens the SAME CreatePostModal the composer uses, prefilled
// through its existing `initialDraft` prop (which already PATCHes instead of
// creating a second row). Deleting hits DELETE /api/drafts/[id].

import { useEffect, useState } from "react";
import { FileText, Loader2, Trash2 } from "lucide-react";
import { CreatePostModal } from "@/components/post/CreatePostModal";
import type { PostCardData } from "@/components/post/PostCard";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";
import { formatRelative } from "@/lib/utils";
import { EmptyMark } from "@/components/ui/EmptyList";

export interface DraftRow {
  id: string;
  body: string | null;
  quotedPostId: string | null;
  quotedLaunchMint: string | null;
  updatedAt: string;
}

export function DraftsList({ initialDrafts }: { initialDrafts: DraftRow[] }) {
  const [drafts, setDrafts] = useState<DraftRow[]>(initialDrafts);
  const [editing, setEditing] = useState<DraftRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Rehydrated quote context for the draft being edited. Without this the
  // composer opened with no embed, couldn't be submitted (canSubmit needs a
  // body or media), and publishing produced a plain post — the quote the user
  // saved was gone. Fetched from the same endpoints the timeline uses.
  const [quotedPost, setQuotedPost] = useState<PostCardData | null>(null);
  const [quotedLaunch, setQuotedLaunch] = useState<FakeSigmaLaunch | null>(null);

  useEffect(() => {
    if (!editing) {
      setQuotedPost(null);
      setQuotedLaunch(null);
      return;
    }
    const { quotedPostId, quotedLaunchMint } = editing;
    if (!quotedPostId && !quotedLaunchMint) return;
    let cancelled = false;
    (async () => {
      try {
        if (quotedPostId) {
          const r = await fetch(`/api/posts/${quotedPostId}`);
          if (r.ok && !cancelled) {
            const d = await r.json();
            setQuotedPost((d.post ?? d) as PostCardData);
          }
        } else if (quotedLaunchMint) {
          const r = await fetch(`/api/launchpad/${quotedLaunchMint}`);
          if (r.ok && !cancelled) {
            const d = await r.json();
            setQuotedLaunch((d.launch ?? d) as FakeSigmaLaunch);
          }
        }
      } catch {
        // Leave the quote unresolved — the composer still opens, and the
        // no-clobber guard in saveDraft keeps the stored ref intact.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editing]);

  async function remove(id: string) {
    setDeletingId(id);
    setError(null);
    const prev = drafts;
    setDrafts((d) => d.filter((x) => x.id !== id)); // optimistic
    try {
      const res = await fetch(`/api/drafts/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
    } catch {
      setDrafts(prev); // roll back — the draft is still there
      setError("Couldn't delete that draft. Try again.");
    } finally {
      setDeletingId(null);
    }
  }

  if (drafts.length === 0) {
    return (
      <div className="px-6 py-16 text-center text-ink-400">
        <EmptyMark className="mb-6 lg:hidden" />
        <FileText size={22} className="mx-auto mb-3 text-ink-500 max-lg:hidden" />
        <p className="text-sm font-semibold text-ink-200">No drafts yet</p>
        <p className="mt-1 text-xs">
          Start a post and choose <b>Save to drafts</b> — it&apos;ll wait for
          you here.
        </p>
      </div>
    );
  }

  return (
    <>
      {error && (
        <p className="mb-3 text-[12.5px] font-bold text-rose-300">{error}</p>
      )}
      <ul className="flex flex-col gap-2">
        {drafts.map((d) => (
          <li
            key={d.id}
            className="flex items-start gap-3 rounded-2xl border border-ink-700 bg-ink-900/40 p-3 transition hover:border-ink-500"
          >
            <button
              type="button"
              onClick={() => setEditing(d)}
              className="min-w-0 flex-1 text-left"
            >
              <p className="truncate text-sm text-white">
                {d.body?.trim() || (
                  <span className="text-ink-400">
                    {d.quotedPostId || d.quotedLaunchMint
                      ? "Quote with no comment"
                      : "Empty draft"}
                  </span>
                )}
              </p>
              <p className="mt-1 text-[11px] text-ink-500">
                Saved {formatRelative(d.updatedAt)} ago
              </p>
            </button>
            <button
              type="button"
              onClick={() => void remove(d.id)}
              disabled={deletingId === d.id}
              aria-label="Delete draft"
              className="shrink-0 rounded-lg p-2 text-ink-400 transition hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
            >
              {deletingId === d.id ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Trash2 size={15} />
              )}
            </button>
          </li>
        ))}
      </ul>

      {/* The real composer, prefilled — its initialDraft path PATCHes this
          row instead of creating a second one. */}
      {editing && (
        <CreatePostModal
          open
          onClose={() => setEditing(null)}
          initialDraft={{ id: editing.id, body: editing.body ?? "" }}
          // Re-saving PATCHes this row; mirror the saved row into the list
          // and move it to the top (the list is newest-updated first), so it
          // never keeps the old text and the old "Saved … ago".
          onDraftSaved={(saved) =>
            setDrafts((d) => [saved, ...d.filter((x) => x.id !== saved.id)])
          }
          quotedPost={quotedPost}
          quotedLaunch={quotedLaunch}
          onCreated={() => {
            // Posted from the draft — drop it from the list.
            setDrafts((d) => d.filter((x) => x.id !== editing.id));
            void fetch(`/api/drafts/${editing.id}`, { method: "DELETE" }).catch(
              () => {}
            );
            setEditing(null);
          }}
        />
      )}
    </>
  );
}
