"use client";

// X-style 3-column Messages shell (the left nav is provided by AppShell):
//   • middle column — conversation list (~40% wider than the left nav)
//   • right column  — the selected thread, or a centered empty state
// On mobile we show ONE column based on the route (list on /messages, the
// thread on /messages/[id]).

import { usePathname } from "next/navigation";
import { MessagesSidebar } from "@/components/messages/MessagesSidebar";
import { cn } from "@/lib/utils";

export default function MessagesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isThread = pathname !== "/messages";

  return (
    <div className="-mx-4 -mb-20 -mt-4 flex h-[calc(100vh-3.5rem)] overflow-hidden lg:-mb-6 lg:h-screen">
      {/* Middle column — conversation list (≈40% wider than the w-72 nav). */}
      <aside
        className={cn(
          "shrink-0 flex-col border-r border-ink-800 lg:flex lg:w-[400px]",
          isThread ? "hidden" : "flex w-full"
        )}
      >
        <MessagesSidebar />
      </aside>

      {/* Right column — thread or empty state. */}
      <section
        className={cn(
          "min-w-0 flex-1",
          isThread ? "block" : "hidden lg:block"
        )}
      >
        {children}
      </section>
    </div>
  );
}
