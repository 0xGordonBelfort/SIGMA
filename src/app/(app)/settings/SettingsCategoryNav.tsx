"use client";

// Top-level navigation rows that sit above the Founder Badge block on
// the Settings landing page. Twitter-style — each row drills into its
// own dedicated sub-page (under /settings/<slug>) so the landing page
// itself stays a clean directory rather than a single giant form.

import Link from "next/link";
import {
  Shield,
  Hash,
  Lock,
  Bell,
  Eye,
  HelpCircle,
  Wallet,
  ChevronRight,
} from "lucide-react";

interface CategoryRow {
  href: string;
  title: string;
  subtitle: string;
  Icon: React.ComponentType<{ size?: number; className?: string }>;
}

const ROWS: CategoryRow[] = [
  {
    href: "/settings/account",
    title: "Your account",
    subtitle: "Security and account access",
    Icon: Shield,
  },
  {
    // Sigma Wallet tab — embedded address, USDC + SOL balances,
    // Fund Wallet (Apple Pay), Import / Connect WalletConnect.
    // Lives high in the list because it's the surface most users
    // visit to manage their primary wallet, separate from the
    // generic account / privacy categories below.
    href: "/settings/wallet",
    title: "Wallet",
    subtitle: "Sigma Wallet · USDC and SOL · fund and connect",
    Icon: Wallet,
  },
  {
    href: "/settings/timeline",
    title: "Timeline",
    subtitle: "Manage your timeline preferences",
    Icon: Hash,
  },
  {
    href: "/settings/privacy",
    title: "Privacy and safety",
    subtitle: "Control what you see and who can engage",
    Icon: Lock,
  },
  {
    href: "/settings/notifications",
    title: "Notifications",
    subtitle: "Choose which notifications you want",
    Icon: Bell,
  },
  {
    href: "/settings/accessibility",
    title: "Accessibility, display and languages",
    subtitle: "Customize how Sigma looks and reads",
    Icon: Eye,
  },
  {
    href: "/settings/additional-resources",
    title: "Additional resources",
    subtitle: "Help, terms, and support links",
    Icon: HelpCircle,
  },
];

export function SettingsCategoryNav() {
  return (
    <div className="rounded-2xl border border-ink-600 bg-ink-900/40 overflow-hidden">
      {ROWS.map((row, idx) => {
        const { Icon } = row;
        const isLast = idx === ROWS.length - 1;
        return (
          <Link
            key={row.href}
            href={row.href}
            className={
              "flex items-center gap-3 px-4 py-3.5 hover:bg-ink-800/60 transition " +
              (isLast ? "" : "border-b border-ink-700/60")
            }
          >
            <span className="h-9 w-9 shrink-0 rounded-full border border-ink-600 bg-ink-800 inline-flex items-center justify-center">
              <Icon size={15} className="text-white" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold text-white">
                {row.title}
              </span>
              <span className="block text-[12px] text-ink-400 truncate">
                {row.subtitle}
              </span>
            </span>
            <ChevronRight
              size={16}
              className="text-ink-400 shrink-0"
              aria-hidden
            />
          </Link>
        );
      })}
    </div>
  );
}
