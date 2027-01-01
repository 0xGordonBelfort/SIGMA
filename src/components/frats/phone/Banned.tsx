"use client";

// Who is banned from a frat's chat, for its founder (the desktop's sheet: chat/BannedUsersSheet).
// One is chosen, and one slide lets them back into the chat: into the frat the founder takes them
// again themself.

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList, ReadAgain } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import type { RoomBanEntry } from "@/lib/chat/serverSync";
import { cn } from "@/lib/utils";
import s from "./frats.module.css";
import type { Talk } from "./talk";

export function Banned({ talk, onClose }: { talk: Talk; onClose: () => void }) {
  const [list, setList] = useState<readonly RoomBanEntry[] | "reading" | "lost">("reading");
  const [chosen, setChosen] = useState<RoomBanEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState<string | null>(null);
  const read = useCallback(async () => {
    setList("reading");
    setList((await talk.bans()) ?? "lost");
  }, [talk]);
  useEffect(() => void read(), [read]);

  const lift = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setNo(null);
    const refused = await talk.unban(chosen);
    setBusy(false);
    if (refused) return setNo(refused);
    setList((was) => (typeof was === "string" ? was : was.filter((b) => b !== chosen)));
    setChosen(null);
  };
  return (
    <TallSheet
      label="Banned users"
      onClose={onClose}
      over={
        <div className={s.over}>
          <h2>Banned users</h2>
        </div>
      }
      foot={
        chosen ? (
          <div className={s.foot}>
            {no ? (
              <p className={cn(s.need, s.no)} role="alert">
                {no}
              </p>
            ) : null}
            <SlideToConfirm label={busy ? "Unbanning…" : "Slide to unban"} side="buy" ready busy={busy} onConfirm={() => void lift()} />
          </div>
        ) : null
      }
    >
      {list === "reading" ? (
        <div className={p.wait}>
          <Loader2 size={18} className="animate-spin" aria-label="Loading" />
        </div>
      ) : list === "lost" ? (
        <ReadAgain onAgain={() => void read()} />
      ) : list.length === 0 ? (
        <EmptyList words="Nobody is banned" />
      ) : (
        list.map((b) => (
          <div key={b.userId} className={p.row}>
            <Avatar src={b.avatarUrl} alt={b.handle} size={46} className="!rounded-[10px]" />
            <span className={p.words}>
              <span className={p.name}>
                <span className={p.nameWords}>{b.displayName}</span>
              </span>
              <span className={p.handle}>@{b.handle}</span>
              {b.reason ? <span className={s.why}>{b.reason}</span> : null}
            </span>
            <button
              type="button"
              className={cn(s.lift, chosen === b && s.lifting)}
              aria-pressed={chosen === b}
              onClick={() => {
                if (busy) return;
                setNo(null);
                setChosen(chosen === b ? null : b);
              }}
            >
              Unban
            </button>
          </div>
        ))
      )}
    </TallSheet>
  );
}
