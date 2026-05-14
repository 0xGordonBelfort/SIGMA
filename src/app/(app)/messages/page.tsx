// Messages inbox — desktop shows split view via [id]/page.tsx.
// On the index page we show the conversation list + a "select a conversation" hint.
import Link from "next/link";
import { ConversationList } from "@/components/messages/ConversationList";
import { Search } from "lucide-react";

export const dynamic = "force-dynamic";

export default function MessagesPage() {
  return (
    <div className="-mx-4">
      <header className="px-4 h-14 border-b border-ink-600 flex items-center justify-between sticky top-0 bg-black/90 backdrop-blur z-10">
        <h1 className="text-xl font-bold">Messages</h1>
        <Link
          href="/search"
          aria-label="New message"
          className="h-9 w-9 rounded-full border border-ink-600 hover:bg-ink-700 inline-flex items-center justify-center transition"
        >
          <Search size={16} />
        </Link>
      </header>
      <ConversationList />
    </div>
  );
}
