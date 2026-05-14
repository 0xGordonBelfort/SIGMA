"use client";

// Hero card shown on the signup page that prominently introduces the founder.
// New users will auto-follow this account on signup.
import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";

interface Founder {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

export function FounderCard() {
  const [founder, setFounder] = useState<Founder | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch("/api/founder")
      .then((r) => r.json())
      .then((d) => {
        setFounder(d.founder);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  if (!loaded || !founder) return null;

  return (
    <div className="rounded-2xl border border-ink-400 bg-gradient-to-br from-ink-800 to-black p-5 mb-6 text-center">
      <div className="inline-flex items-center gap-1 mb-3 px-2 py-0.5 rounded-full bg-white text-black text-[10px] uppercase font-bold">
        <Sparkles size={11} /> Founder
      </div>
      <div className="flex justify-center mb-3">
        <Avatar
          src={founder.avatarUrl}
          alt={founder.username}
          size={80}
          className="ring-4 ring-black"
        />
      </div>
      <div className="text-lg font-bold text-white">
        {founder.displayName ?? founder.username}
      </div>
      <div className="text-sm text-ink-300">@{founder.username}</div>
      {founder.bio && (
        <p className="text-sm text-ink-300 mt-2 max-w-sm mx-auto line-clamp-2">
          {founder.bio}
        </p>
      )}
      <p className="text-xs text-ink-400 mt-4">
        You'll start following @{founder.username} when you join.
      </p>
    </div>
  );
}
