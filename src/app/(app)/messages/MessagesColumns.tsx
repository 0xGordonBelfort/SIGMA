"use client";

// X-style 3-column Messages shell (the left nav is provided by AppShell):
//   • middle column — conversation list (~40% wider than the left nav)
//   • right column  — the selected thread, or a centered empty state
// On mobile we show ONE column based on the route (list on /messages, the
// thread on /messages/[id]).
//
// A phone has none of it: its list stands in its alerts (alerts/phone/Messages)
// and a conversation is a page of its own (messages/phone/Thread).

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { usePhoneLayout } from "@/components/feed/home/usePhoneLayout";
import { MessagesSidebar } from "@/components/messages/MessagesSidebar";
import { LIST } from "@/components/messages/phone/ThreadHead";
import { cn } from "@/lib/utils";

export function MessagesColumns({
  likelyPhone,
  children,
}: {
  likelyPhone: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isThread = pathname !== "/messages";
  const onPhone = usePhoneLayout() ?? likelyPhone;
  const router = useRouter();
  useEffect(() => {
    if (onPhone && !isThread) router.replace(LIST);
  }, [onPhone, isThread, router]);
  if (onPhone) return isThread ? children : null;

  // lg subtracts the 60px ShellTopBar (SigmaTopBar h-[60px]) exactly like the
  // mobile branch subtracts its 56px bar — lg:h-screen overflowed the
  // viewport by the bar height, hiding the composer's bottom band at every
  // desktop size.
  //
  // Below lg the shell chrome is different and the old desktop tokens broke
  // it at 375px, so -mb-20/-mt-4 now live behind lg: and the mobile branch
  // gets its own values:
  //   • -mb-20 cancelled MainColumn's pb-[calc(5rem+safe-area)], burying the
  //     DM composer (the last non-scrolling child) under the z-[100]
  //     BottomMobileNav; the explicit pb- here restores that clearance.
  //   • 100vh is the LARGE viewport — with the browser chrome showing, that
  //     much of the column hangs below the fold; 100dvh tracks it.
  //   • -mt-4 pulled the header 8px up under the opaque h-14 MobileTopBar,
  //     hence 4rem (56px bar + the 8px this used to eat).
  return (
    <div className="-mx-4 flex h-[calc(100dvh-4rem)] overflow-hidden pb-[calc(4.25rem+env(safe-area-inset-bottom))] lg:-mb-6 lg:-mt-4 lg:h-[calc(100vh-60px)] lg:pb-0">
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
