"use client";

// useShareDM — shared "Send via DM" wiring for the launchpad list rows
// and pinned bubbles (Trending, Recent Trades, Holders, Callouts, Live
// Chat, pinned items). Each ItemActionsMenu's "Send via DM" action calls
// shareViaDM(payload) → opens a real DM share modal pre-loaded with the
// selected item, where the user picks a recipient and sends an actual
// direct message via the existing conversations API.
//
// Mirrors useTokenQuote: the modal is portaled to <body> in a high-z
// layer so it sits ABOVE the launch detail modal (z-[200] + paint
// containment), and lazy-loaded so it stays out of the initial bundle.

import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { DMAttachment } from "@/lib/dmAttachment";

export interface ShareDMRecipient {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface ShareDMPayload {
  /** Short title for the preview, e.g. "$BONK" or "@nightshade". */
  title: string;
  /** Secondary preview line, e.g. "Bonk · MC $1.2M" or "4.2% held". */
  subtitle?: string;
  /** Avatar image for the preview (token image or seeded pravatar). */
  avatarUrl?: string;
  /** Emoji fallback when there's no avatarUrl (e.g. a token's emoji). */
  emoji?: string;
  /** The pre-filled message body the composer seeds with. */
  message: string;
  /** Optional pre-selected recipient — skips the search step (e.g. clicking a
   *  "recent" person in the share sheet opens the composer already targeted). */
  recipient?: ShareDMRecipient;
  /** The pre-selected recipient is the WHOLE point of the share and may not
   *  be swapped (no "Change"). For a message addressed to one person — the
   *  room chat's "Send DM" to a message's author, where the prefill quotes
   *  that author's own words back to them and a changed recipient would
   *  forward them to somebody else. Ignored without `recipient`. */
  lockRecipient?: boolean;
  /** Optional structured attachment (e.g. a PnL card) sent alongside the text
   *  and rendered as a rich bubble in the recipient's thread. */
  attachment?: DMAttachment;
  /** Called ONCE, only after BOTH the conversation and the message POSTs
   *  succeeded — never on open, never on a failed send. For callers whose
   *  side effect must follow a real delivery (e.g. a SHARE engagement that
   *  pays diamonds). */
  onSent?: (conversationId: string) => void;
}

const ShareViaDMModal = lazy(() =>
  import("./ShareViaDMModal").then((m) => ({ default: m.ShareViaDMModal }))
);

export function useShareDM() {
  const [payload, setPayload] = useState<ShareDMPayload | null>(null);
  // Bumped on every share so the modal REMOUNTS per payload. Its recipient,
  // body and sent state are useState initialisers that never re-sync: a
  // second shareViaDM() while the modal is open (keyboard can reach the
  // room behind the overlay) would otherwise keep the first share's
  // recipient and prefill under the second share's preview.
  const [shareSeq, setShareSeq] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  function shareViaDM(p: ShareDMPayload) {
    setShareSeq((n) => n + 1);
    setPayload(p);
  }

  const dmModal =
    mounted && payload
      ? createPortal(
          <Suspense fallback={null}>
            <ShareViaDMModal
              key={shareSeq}
              payload={payload}
              onClose={() => setPayload(null)}
            />
          </Suspense>,
          document.body
        )
      : null;

  return { shareViaDM, dmModal };
}
