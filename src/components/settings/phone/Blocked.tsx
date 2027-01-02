"use client";

// Who the reader has blocked. One is chosen, and one slide lets them off the list, as in the list of
// a frat's own (frats/phone/Banned).

import { useState } from "react";
import type { BlockRow, useBlocks } from "@/app/(app)/settings/useBlocks";
import p from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { EmptyList, ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./settings.module.css";

export function Blocked({ blocked, onClose }: { blocked: ReturnType<typeof useBlocks>; onClose: () => void }) {
  const { blocks, error, reload, unblock } = blocked;
  const [chosen, setChosen] = useState<BlockRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setFailed(false);
    const ok = await unblock(chosen.user.username);
    setBusy(false);
    setFailed(!ok);
    if (ok) setChosen(null);
  };
  return (
    <TallSheet
      label="Blocked accounts"
      onClose={onClose}
      over={<h2 className={p.title}>Blocked accounts</h2>}
      foot={
        chosen ? (
          <div className={s.foot}>
            {failed ? (
              <p className={s.no} role="alert">
                Couldn&rsquo;t unblock them. Try again
              </p>
            ) : null}
            <SlideToConfirm label={busy ? "Unblocking…" : "Slide to unblock"} side="buy" ready={!busy} busy={busy} onConfirm={() => void go()} />
          </div>
        ) : null
      }
    >
      {blocks === null ? (
        error ? (
          <ReadAgain onAgain={reload} />
        ) : (
          <WaitingRows />
        )
      ) : blocks.length === 0 && !busy ? (
        <EmptyList words="Nobody is blocked" />
      ) : (
        blocks.map((b) => (
          <div key={b.id} className={p.row}>
            <Avatar src={b.user.avatarUrl} alt={b.user.username} size={46} className="!rounded-[10px]" />
            <span className={p.words}>
              <span className={p.name}>
                <span className={p.nameWords}>{b.user.displayName ?? `@${b.user.username}`}</span>
              </span>
              {b.user.displayName ? <span className={p.handle}>@{b.user.username}</span> : null}
            </span>
            <button
              type="button"
              className={cn(s.choose, chosen?.id === b.id && s.chosen)}
              aria-pressed={chosen?.id === b.id}
              disabled={busy}
              onClick={() => {
                setFailed(false);
                setChosen(chosen?.id === b.id ? null : b);
              }}
            >
              Unblock
            </button>
          </div>
        ))
      )}
    </TallSheet>
  );
}
