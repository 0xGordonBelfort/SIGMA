"use client";

// The card of a position, put on the reader's own timeline (PositionShare's "Timeline"). The
// picture is the one the share sheet hands over; the words are theirs.

import { useLayoutEffect, useState } from "react";
import type { PostCardData } from "@/components/post/PostCard";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { Avatar } from "@/components/ui/Avatar";
import { toast } from "@/lib/ui/toast";
import type { Reader } from "./PersonDrawer";
import p from "./personDrawer.module.css";

export interface PostedCard {
  picture: Blob;
  /** "@rowdy" */
  name: string;
  ticker: string;
}

const NO = "Couldn't post it. Try again.";

/** Why it was not posted, or null once it was. */
async function post(card: PostedCard, words: string): Promise<string | null> {
  const form = new FormData();
  form.append("file", new File([card.picture], `sigma-${card.ticker.toLowerCase()}.png`, { type: "image/png" }));
  const sent = await fetch("/api/upload/post-media", { method: "POST", body: form });
  if (!sent.ok) return NO;
  const { publicUrl } = (await sent.json()) as { publicUrl?: string };
  if (!publicUrl) return NO;
  const res = await fetch("/api/posts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ body: words.trim() || `${card.name}'s ${card.ticker} position`, media: [{ url: publicUrl, kind: "image" }], audience: "EVERYONE", contentAudience: "PUBLIC" }),
  });
  if (!res.ok) return res.status === 429 ? "You're posting too fast. Wait a moment and try again." : NO;
  // The answer is the bare row: a timeline that is up takes it with nothing on it yet.
  const made = ((await res.json().catch(() => null)) as { post?: PostCardData } | null)?.post;
  if (made) {
    const detail: PostCardData = {
      ...made,
      media: made.media ?? [],
      counts: made.counts ?? { likes: 0, comments: 0, bookmarks: 0, reposts: 0 },
      viewer: made.viewer ?? { liked: false, bookmarked: false, reposted: false, reactionEmoji: null },
      reactions: made.reactions ?? [],
    };
    window.dispatchEvent(new CustomEvent<PostCardData>("sigma:post-created", { detail }));
  }
  return null;
}

export function PostPosition({ card, me, onPosted, onClose }: { card: PostedCard; me: Reader; onPosted: () => void; onClose: () => void }) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(card.picture);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [card.picture]);
  const send = async () => {
    if (busy) return;
    setBusy(true);
    const no = practiceOn() ? null : await post(card, words).catch(() => NO);
    setBusy(false);
    toast(no ?? "Posted");
    if (!no) onPosted();
  };
  return (
    // Over the card it was made from.
    <div className={p.over}>
      <ChartSheet title="Post to timeline" onClose={onClose} wide>
        <div className={p.post}>
          <div className={p.postHead}>
            <Avatar src={me.avatarUrl} alt={me.username} size={38} />
            <textarea
              className={p.postWords}
              value={words}
              maxLength={500}
              onChange={(e) => setWords(e.target.value)}
              placeholder={`What do you think of ${card.name}'s ${card.ticker}?`}
              aria-label="Your words"
            />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {src ? <img src={src} alt={`${card.name}'s ${card.ticker} position`} className={p.postPicture} /> : null}
          <SlideToConfirm label={busy ? "Posting\u2026" : "Slide to post"} side="buy" ready busy={busy} onConfirm={() => void send()} />
        </div>
      </ChartSheet>
    </div>
  );
}
