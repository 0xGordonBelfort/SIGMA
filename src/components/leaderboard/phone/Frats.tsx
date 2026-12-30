"use client";

// Frats: the crews, by what their members made between them, on the founder's third picture of
// 2026-12-30 ("Instead of clans our version is frats"). The three dots hold "Create a frat".

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Plus, Users } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import type { WorthRange } from "@/components/profile/phone/worthMath";
import { countCompact } from "@/components/token/phone/phoneTokenMath";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { EmptyList, WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { fetchServerFrats } from "@/lib/frats/store";
import { cn } from "@/lib/utils";
import { ranked, type FratRow } from "./board";
import b from "./board.module.css";
import { Gain, Windows, Wreath } from "./parts";

/** The frats people made. Nothing has been counted for them yet: they stand after the ones
 *  that have a figure, by name. */
function useFrats(turn: number): readonly FratRow[] | null {
  const [rows, setRows] = useState<readonly FratRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void fetchServerFrats().then((real) => {
      if (!live) return;
      setRows(
        real.map((f) => ({
          mark: { id: f.id, name: f.name, imageUrl: f.imageUrl ?? null, artSeed: f.artSeed, motif: f.motif, hue: f.hue },
          members: f.members.map((m) => ({ handle: m.handle, name: m.displayName, avatarUrl: m.avatarUrl })),
          gain: null,
        }))
      );
    });
    return () => void (live = false);
  }, [turn]);
  return rows;
}

export function Frats({ samples, onCreate, turn }: { /** Null while they are made. */ samples: readonly FratRow[] | null; onCreate: () => void; /** One more, and the frats are read again. */ turn: number }) {
  const [over, setOver] = useState<WorthRange>("24h");
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  const dots = useRef<HTMLButtonElement>(null);
  const real = useFrats(turn);
  const rows = useMemo(() => real && samples && ranked([...real, ...samples], (r) => r.gain?.[over] ?? -Infinity, (r) => r.mark.name), [real, samples, over]);
  const openMenu = () => {
    const box = dots.current?.getBoundingClientRect();
    if (box) setMenu({ top: box.bottom + 2, right: document.documentElement.clientWidth - box.right + 11 });
  };
  return (
    <>
      <Windows
        first
        value={over}
        onPick={setOver}
        end={
          <button ref={dots} type="button" className={b.end} aria-haspopup="menu" aria-expanded={menu !== null} aria-label="More" onClick={openMenu}>
            <MoreHorizontal size={20} strokeWidth={2.4} aria-hidden="true" />
          </button>
        }
      />
      <div className={b.list}>
        {!rows ? (
          <WaitingRows rows={7} />
        ) : rows.length === 0 ? (
          <EmptyList words="No frats yet" />
        ) : (
          <ol className={b.rows}>
            {rows.map((row, i) => (
              <li key={row.mark.id} className={cn(b.row, b.frat)}>
                {/* Nothing counted, no place. */}
                {row.gain ? <Wreath place={i + 1} /> : <span className={b.rank}>&ndash;</span>}
                <span className={b.fratPic}>
                  <CommunityArt ticker={row.mark.artSeed} motif={row.mark.motif} hue={row.mark.hue} imageUrl={row.mark.imageUrl} tag="tile" />
                </span>
                <span className={b.who}>
                  <span className={b.top}>
                    <span className={b.name}>{row.mark.name}</span>
                  </span>
                  <span className={b.count}>
                    <Users size={13} strokeWidth={0} fill="currentColor" aria-hidden="true" />
                    {countCompact(row.members.length)} {row.members.length === 1 ? "member" : "members"}
                  </span>
                </span>
                <span className={b.right}>
                  <Gain usd={row.gain?.[over] ?? null} />
                  <span className={b.stack} aria-hidden="true">
                    {row.members.slice(0, 2).map((m) => (
                      <span key={m.handle}>
                        <Avatar src={m.avatarUrl} alt={m.handle} size={20} className="!rounded-[6px]" />
                      </span>
                    ))}
                    {row.members.length > 2 ? <span className={b.more}>{row.members.length - 2}+</span> : null}
                  </span>
                </span>
                <Link href={`/sq/${encodeURIComponent(row.mark.id)}/profile`} className={b.hit} aria-label={`Open ${row.mark.name}`} />
              </li>
            ))}
          </ol>
        )}
      </div>
      {menu
        ? createPortal(
            <>
              <button type="button" className={b.scrim} aria-label="Close" onClick={() => setMenu(null)} />
              <div className={b.menu} role="menu" style={{ top: menu.top, right: menu.right }}>
                <button
                  type="button"
                  role="menuitem"
                  className={b.menuRow}
                  onClick={() => {
                    setMenu(null);
                    onCreate();
                  }}
                >
                  <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                  Create a frat
                </button>
              </div>
              <ScrollLock />
            </>,
            document.body
          )
        : null}
    </>
  );
}
