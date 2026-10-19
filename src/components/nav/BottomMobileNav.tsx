"use client";

// Mobile-only bottom navigation bar. Desktop never sees this — the
// LeftSidebar covers nav at lg+.
//
// Five slots:  Home · Live · Center · Profile · Notifications
//
// Center slot is a contextual action button — square with rounded
// corners, identical shape and size on every page:
//   • Outside a live room → WHITE Σ "Post" button (opens compose modal)
//
// IMPORTANT: This nav is HIDDEN entirely inside a live room. The
// in-room ActionBar owns the bottom strip there — including its own
// glowing green Σ Super Chat button in the center — so we don't want
// double chrome at the bottom of the screen. See MobileLiveLayout's
// ActionBar for the in-room equivalent.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Radio, User, Bell } from "lucide-react";
import {
  UnreadBadge,
  useUnreadNotifications,
} from "@/components/notifications/UnreadBadge";
import { cn } from "@/lib/utils";

interface Props {
  username: string;
  /** Open the global compose modal — invoked when the center button is
   *  pressed outside a live room. Wired through AppShell. */
  onCompose: () => void;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  showUnread?: boolean;
}

export function BottomMobileNav({ username, onCompose }: Props) {
  const pathname = usePathname();
  const unread = useUnreadNotifications();

  // Full-screen /streams sub-routes that own the bottom strip themselves.
  // `/streams/<id>` USED to be the old room, whose in-room ActionBar took
  // this strip; it is now a resolver that opens the app-wide live room (an
  // overlay with its own bar) or shows a scheduled / replay / ended card, so
  // the nav stays. Still hidden: the admin audio harness, the Go Live
  // composer and a space's edit form — exactly the pages that hid it before.
  const seg = pathname.split("/");
  const inLiveRoom =
    seg[1] === "streams" &&
    seg.length > 2 &&
    (seg[2] === "test-audio-space" || seg[2] === "new" || seg.length > 3);

  // Bail early so the nav doesn't render at all inside live rooms.
  // MobileLiveLayout's ActionBar provides the chat / mic / Σ super
  // chat / emoji / heart row in this region instead.
  if (inLiveRoom) return null;

  // Two nav items on each side of the center button.
  const left: NavItem[] = [
    { href: "/feed", label: "For You", icon: Home },
    { href: "/streams", label: "Live", icon: Radio },
  ];
  const right: NavItem[] = [
    { href: `/profile/${username}`, label: "Profile", icon: User },
    {
      href: "/notifications",
      label: "Notifications",
      icon: Bell,
      showUnread: true,
    },
  ];

  return (
    <nav
      // z-[100] keeps the nav above any other floating chrome on
      // non-live pages. Total height: 56px tap row + 12px breathing
      // buffer + iOS safe-area inset.
      className="lg:hidden fixed bottom-0 inset-x-0 z-[100] bg-ink-800 backdrop-blur border-t border-ink-700 h-[calc(3.5rem_+_0.75rem_+_env(safe-area-inset-bottom))] pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] flex items-stretch"
      aria-label="Mobile navigation"
    >
      {left.map((item) => (
        <NavLink key={item.href} item={item} pathname={pathname} unread={unread} />
      ))}

      {/* Center slot — WHITE Σ "Post" button. Live-room state is
          handled by MobileLiveLayout's in-room ActionBar instead. */}
      <div className="flex-1 flex items-center justify-center">
        <button
          type="button"
          onClick={onCompose}
          aria-label="Create a post"
          title="Post"
          className={cn(
            "h-11 w-11 rounded-2xl bg-transparent border-2 inline-flex items-center justify-center transition active:scale-95",
            "border-white text-white hover:bg-white/10"
          )}
        >
          <span
            className="font-black leading-none select-none"
            style={{
              fontSize: 22,
              lineHeight: 1,
              fontFamily:
                "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
            }}
          >
            Σ
          </span>
        </button>
      </div>

      {right.map((item) => (
        <NavLink key={item.href} item={item} pathname={pathname} unread={unread} />
      ))}
    </nav>
  );
}

function NavLink({
  item,
  pathname,
  unread,
}: {
  item: NavItem;
  pathname: string;
  unread: number;
}) {
  const Icon = item.icon;
  const active =
    item.href === "/feed"
      ? pathname === "/feed"
      : pathname.startsWith(item.href);
  return (
    <Link
      href={item.href}
      aria-label={item.label}
      className={cn(
        // Base layout — unchanged.
        "flex-1 flex items-center justify-center transition relative",
        // Hover + tap feedback — restored so the four outer slots
        // (Home / Live / Profile / Notifications) behave like the
        // center compose button: hover lightens the icon AND tints
        // the column with a subtle white wash; tap scales the icon
        // down a hair for a tactile press response. Inactive icons
        // go from ink-400 → white on hover; active icons stay
        // white but pick up the same hover bg + press scale so the
        // gesture still reads as a confirmed tap. Without these,
        // mouse-over and tap both produced no visual change at all,
        // making the row feel dead.
        "hover:bg-white/5 active:bg-white/10 active:scale-[0.96]",
        active
          ? "text-white"
          : "text-ink-400 hover:text-white"
      )}
    >
      <span className="relative inline-flex">
        <Icon size={22} strokeWidth={active ? 2.5 : 2} />
        {item.showUnread && <UnreadBadge count={unread} />}
      </span>
    </Link>
  );
}
