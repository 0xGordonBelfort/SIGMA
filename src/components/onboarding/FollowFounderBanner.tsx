"use client";

// Persistent banner shown to existing users who don't yet follow the founder.
// They can either follow (one click) or dismiss (hidden for the rest of the session).
import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X, Check, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";

interface Founder {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

const STORAGE_KEY = "sigma-follow-founder-dismissed-v1";

export function FollowFounderBanner() {
  const [founder, setFounder] = useState<Founder | null>(null);
  const [following, setFollowing] = useState(false);
  const [dismissed, setDismissed] = useState(true); // start hidden until we verify
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const dismissedStored = sessionStorage.getItem(STORAGE_KEY);
      if (dismissedStored) {
        setDismissed(true);
        return;
      }
    }
    fetch("/api/founder")
      .then((r) => r.json())
      .then((d) => {
        if (d.founder) {
          setFounder(d.founder);
          setDismissed(false);
        }
      })
      .catch(() => {
        // An optional banner: without the founder's row it stays hidden.
      });
  }, []);

  if (dismissed || following || !founder) return null;

  async function follow() {
    if (!founder) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/users/${founder.username}/follow`, {
        method: "POST",
      });
      if (res.ok) setFollowing(true);
    } finally {
      setLoading(false);
    }
  }

  function dismiss() {
    setDismissed(true);
    if (typeof window !== "undefined") {
      sessionStorage.setItem(STORAGE_KEY, "1");
    }
  }

  return (
    <div className="sticky top-0 z-30 -mx-4 mb-3">
      <div className="bg-gradient-to-r from-ink-800 to-black border-b border-ink-400 px-4 py-3 flex items-center gap-3">
        <Sparkles size={14} className="text-white shrink-0" />
        <Link
          href={`/profile/${founder.username}`}
          className="shrink-0"
        >
          <Avatar
            src={founder.avatarUrl}
            alt={founder.username}
            size={36}
            className="ring-2 ring-black"
          />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-white truncate">
            Follow the founder
          </div>
          <Link
            href={`/profile/${founder.username}`}
            className="text-xs text-ink-300 hover:underline truncate block"
          >
            @{founder.username} — get updates straight from the source
          </Link>
        </div>
        <button
          onClick={follow}
          disabled={loading}
          className="h-8 px-4 rounded-full bg-white text-black font-semibold text-sm hover:bg-ink-200 transition inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 size={12} className="animate-spin" />
          ) : following ? (
            <>
              <Check size={12} /> Following
            </>
          ) : (
            "Follow"
          )}
        </button>
        <button
          onClick={dismiss}
          aria-label="Dismiss"
          className="h-8 w-8 inline-flex items-center justify-center text-ink-400 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
