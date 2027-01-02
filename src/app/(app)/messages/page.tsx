// Messages index — the conversation list lives in the persistent middle
// column (see MessagesColumns); this renders the right column's
// "no chat selected" empty state. A phone's list stands in its alerts.
import { redirect } from "next/navigation";
import { MessagesEmptyState } from "@/components/messages/MessagesEmptyState";
import { likelyPhone } from "@/lib/likelyPhone";

export const dynamic = "force-dynamic";

export default async function MessagesPage() {
  if (await likelyPhone()) redirect("/notifications?tab=messages");
  return <MessagesEmptyState />;
}
