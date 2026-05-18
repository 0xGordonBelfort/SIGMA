"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Radio,
  User,
  Settings,
  Plus,
  MessageCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { SigmaMark } from "@/components/ui/SigmaMark";

const navItems = [
  { href: "/feed", label: "Feed", icon: Home },
  { href: "/streams", label: "Live", icon: Radio },
];

export function TopNav({ username }: { username?: string }) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-30 bg-black/80 backdrop-blur border-b border-ink-600">
      <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-6">
        <Link href="/feed" aria-label="Sigma — Home">
          <SigmaMark size={28} />
        </Link>

        <nav className="flex items-center gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2 px-3 h-10 rounded-full text-sm transition",
                  active
                    ? "bg-white text-black font-semibold"
                    : "text-ink-300 hover:bg-ink-700"
                )}
              >
                <Icon size={16} />
                <span className="hidden sm:inline">{item.label}</span>
              </Link>
            );
          })}
          <Link
            href="/streams/new"
            className="ml-2 flex items-center gap-2 px-3 h-10 rounded-full text-sm bg-white text-black font-semibold hover:bg-ink-200 transition"
          >
            <Plus size={16} />
            <span className="hidden sm:inline">Go live</span>
          </Link>
        </nav>

        <div className="flex items-center gap-3">
          <ConnectWalletButton />
          {/* Direct Messages shortcut — small chat icon, same eye
              line as the other right-side controls (profile +
              settings). Replaces the older mail envelope idiom
              with MessageCircle for consistency across the app. */}
          <Link
            href="/messages"
            aria-label="Direct messages"
            title="Direct messages"
            className="text-ink-300 hover:text-white transition"
          >
            <MessageCircle size={18} />
          </Link>
          {username && (
            <Link
              href={`/profile/${username}`}
              className="flex items-center gap-2 text-ink-300 hover:text-white transition"
            >
              <User size={18} />
              <span className="hidden sm:inline text-sm">@{username}</span>
            </Link>
          )}
          <Link href="/settings" className="text-ink-300 hover:text-white transition">
            <Settings size={18} />
          </Link>
        </div>
      </div>
    </header>
  );
}
