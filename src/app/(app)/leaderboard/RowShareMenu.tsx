"use client";

// RowShareMenu — the ⋯ overflow menu on a Diamond Leaderboard row.
// Shares that ONE row's metrics (rank · handle · exact point total).
//
// WHY THIS FILE EXISTS (rather than living inside page.tsx):
// /leaderboard/page.tsx is an async SERVER component, and the house menu
// primitive — src/components/launchpad/ItemActionsMenu.tsx — is driven by
// onClick FUNCTION props, which cannot cross the server → client boundary
// (lucide-react ships no "use client", so its icons aren't serializable
// either). This is therefore the thinnest possible client wrapper: it
// builds the action list on the client and hands it straight to
// ItemActionsMenu. No new menu chrome is invented here — same trigger,
// same ink-800/ink-600 portal dropdown, same Escape / outside-click /
// scroll-dismiss behaviour as every other ⋯ in the app.
//
// EVERY ACTION IS REAL — nothing here is a stub or a silent no-op:
//   • Post        → POST /api/posts, which runs prisma.post.create and
//                   really puts the line on the author's timeline.
//   • Quote Post  → DiamondShareQuoteModal, the app's generic quote
//                   composer, which posts through that same endpoint.
//   • Send via DM → useShareDM → the real DM share sheet (recipient
//                   picker + the existing conversations API).
//   • Copy summary→ navigator.clipboard, carrying the row's actual
//                   numbers (not the abbreviated pill value).

import { useState } from "react";
import { ClipboardCopy, PenSquare, Quote, Send } from "lucide-react";
import {
  ItemActionsMenu,
  type ItemAction,
} from "@/components/launchpad/ItemActionsMenu";
import { flashItemToast } from "@/components/launchpad/standardItemActions";
import { useShareDM } from "@/components/launchpad/useShareDM";
// Generic over its subject by design (its own header calls that out — the
// Vault result modal reuses it too), so this is reuse, not a fork.
import { DiamondShareQuoteModal } from "@/components/diamonds/DiamondActionsMenu";

/** One ranked row, in the only shape this menu needs. Fully serializable
 *  so the server component can hand it straight across the boundary. */
export interface LeaderboardRowShare {
  rank: number;
  username: string;
  avatarUrl: string | null;
  /** EXACT point total. formatPoints() abbreviates ("12.4K") for the
   *  pill; a share line should carry the real number. */
  points: number;
}

const BOARD_PATH = "/leaderboard";

function boardUrl() {
  return typeof window !== "undefined"
    ? `${window.location.origin}${BOARD_PATH}`
    : BOARD_PATH;
}

function shareLine(r: LeaderboardRowShare) {
  return `🏆 #${r.rank} @${r.username} — ${r.points.toLocaleString()} PTS on the Sigma Diamond Leaderboard`;
}

export function RowShareMenu({ row }: { row: LeaderboardRowShare }) {
  const { shareViaDM, dmModal } = useShareDM();
  const [quoteOpen, setQuoteOpen] = useState(false);

  const subject = {
    title: `@${row.username}`,
    subtitle: `Rank #${row.rank} · ${row.points.toLocaleString()} PTS`,
    avatarUrl: row.avatarUrl,
    emoji: "🏆",
    message: shareLine(row),
    path: BOARD_PATH,
  };

  async function postToFeed() {
    try {
      const res = await fetch("/api/posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: `${shareLine(row)}\n${boardUrl()}` }),
      });
      flashItemToast(
        res.ok ? "Posted to your feed" : "Couldn't post. Try again."
      );
    } catch {
      flashItemToast("Couldn't post. Try again.");
    }
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(
        `${shareLine(row)}\n${boardUrl()}`
      );
      flashItemToast("Copied to clipboard");
    } catch {
      flashItemToast("Couldn't copy — clipboard blocked.");
    }
  }

  const actions: ItemAction[] = [
    { label: "Post", icon: PenSquare, onClick: postToFeed },
    { label: "Quote Post", icon: Quote, onClick: () => setQuoteOpen(true) },
    {
      label: "Send via DM",
      icon: Send,
      onClick: () =>
        shareViaDM({
          title: subject.title,
          subtitle: subject.subtitle,
          avatarUrl: row.avatarUrl ?? undefined,
          emoji: subject.emoji,
          message: `${shareLine(row)}\n${boardUrl()}`,
        }),
    },
    { label: "Copy summary", icon: ClipboardCopy, onClick: copySummary },
  ];

  return (
    <>
      <ItemActionsMenu
        label={`@${row.username}, rank ${row.rank}`}
        actions={actions}
        dense
      />
      {quoteOpen ? (
        <DiamondShareQuoteModal
          subject={subject}
          heading="Quote this rank"
          onClose={() => setQuoteOpen(false)}
          onDone={() => flashItemToast("Quote posted")}
        />
      ) : null}
      {dmModal}
    </>
  );
}
