// Messages index — the conversation list lives in the persistent middle
// column (see messages/layout.tsx); this renders the right column's
// "no chat selected" empty state.
import { MessagesEmptyState } from "@/components/messages/MessagesEmptyState";

export const dynamic = "force-dynamic";

export default function MessagesPage() {
  return <MessagesEmptyState />;
}
