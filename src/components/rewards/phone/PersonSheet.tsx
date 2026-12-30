"use client";

// Finding a person to put on a list: the thesis drawer's own search
// (token/phone/LinkToken.tsx), for people. A name or an @handle finds accounts;
// a wallet pasted in the same box offers that wallet.
//
// GET /api/users/search answers accounts and never their wallets: which wallet
// an account is paid at is found by the server when it is added, and stands
// beside the name on the list before anything is signed.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, Loader2, Search, Wallet, X } from "lucide-react";
import { PanelEmpty } from "@/components/feed/creators/panels/PanelShared";
import { PANE } from "@/components/token/phone/TargetField";
import { ReadAgain } from "@/components/token/phone/TabParts";
import { usePortalRoot } from "@/components/profile/phone/layerRoot";
import t from "@/components/token/phone/phoneTrade.module.css";
import x from "@/components/token/phone/tokenTabs.module.css";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { shortWallet } from "@/lib/dashboard/preLaunch";
import { cn } from "@/lib/utils";
import c from "./controls.module.css";

/** Somebody picked: an account, or a wallet pasted in. */
export type Picked = { userId: string; username: string; avatarUrl: string | null } | { wallet: string };

interface Account {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

const ASK = "Search @handle or wallet";
/** Where only an account will do. */
export const ASK_HANDLE = "Search @handle";

/** The search as it stands on a list (founder, 2026-12-25: "whitelist and open
 *  should have a search bar to search for users to adds"): the sheet's own box,
 *  and a tap on it opens the sheet with the keyboard up. */
export function PersonSearch({ ready, ask = ASK, onOpen }: { ready: boolean; ask?: string; onOpen: () => void }) {
  return (
    <button type="button" className={cn(c.find, PANE)} disabled={!ready} aria-haspopup="dialog" onClick={onOpen}>
      <Search size={16} strokeWidth={2.4} className="flex-none" aria-hidden="true" />
      {ask}
    </button>
  );
}

/** How long the box rests before the server is asked. */
const REST_MS = 250;

export function PersonSheet({
  title,
  isWallet,
  isOn,
  busy,
  said,
  ask = ASK,
  act = "Add",
  green,
  near,
  onPick,
  onClose,
}: {
  title: string;
  /** Is this text an address the list can hold? */
  isWallet: (text: string) => boolean;
  /** Already on the list. */
  isOn: (p: Picked) => boolean;
  busy: boolean;
  /** Why the last one could not be added. */
  said?: string | null;
  ask?: string;
  /** What a tap on somebody does. */
  act?: string;
  /** That word in the buy button's green, where it stands for a green button. */
  green?: boolean;
  /** Who to offer before anything is typed: a list's name, and the address
   *  that answers it ({ users }). */
  near?: { name: string; at: string };
  onPick: (p: Picked) => void;
  onClose: () => void;
}) {
  const root = usePortalRoot();
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const wallet = isWallet(typed) ? typed : null;
  const name = wallet ? "" : typed.replace(/^@/, "");
  const [rested, setRested] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setRested(name), REST_MS);
    return () => window.clearTimeout(id);
  }, [name]);
  const { data, loading, failed, reload } = useRead<{ users?: Account[] }>(rested ? `/api/users/search?q=${encodeURIComponent(rested)}&limit=12` : null);
  const keyboard = useKeyboardRoom();
  const close = useRead<{ users?: Account[] }>(near?.at ?? null);
  const offered = near !== undefined && !name && !wallet && (close.data?.users?.length ?? 0) > 0;
  const found = offered ? (close.data?.users ?? []) : name && rested === name ? (data?.users ?? []) : [];
  // The one just tapped, until the list has it.
  const [asked, setAsked] = useState<string | null>(null);
  const pick = (p: Picked) => {
    setAsked("wallet" in p ? p.wallet : p.userId);
    onPick(p);
  };
  const right = (p: Picked) =>
    isOn(p) ? (
      <span className={cn(c.icon, c.iconDone)}>
        <Check size={17} strokeWidth={2.6} aria-label="On the list" />
      </span>
    ) : busy && asked === ("wallet" in p ? p.wallet : p.userId) ? (
      <span className={c.icon}>
        <Loader2 size={16} className="animate-spin" aria-label="Adding" />
      </span>
    ) : (
      <span className={cn(c.word, green && c.wordGreen)} style={{ lineHeight: "36px" }}>
        {act}
      </span>
    );

  // Over everything, from the page's own root: the drawer it opens from is a
  // pane of glass, and glass keeps what is fixed inside it to its own size.
  return createPortal(
    <>
      <div className={x.linkScrim} onClick={onClose} aria-hidden="true" />
      <div className={x.linkSheet} role="dialog" aria-modal="true" aria-label={title}>
        <section className={cn(t.glass, x.linkGlass)}>
          <div className={t.glassHandle} aria-hidden="true" />
          <div className="flex flex-none items-center gap-2 pb-2 pt-3">
            <button type="button" aria-label="Back" onClick={onClose} className="-ml-1.5 inline-flex h-8 w-8 flex-none items-center justify-center rounded-[5px] text-[#c9d1c9]">
              <ChevronLeft size={20} strokeWidth={2.4} aria-hidden />
            </button>
            <div className={cn("box-border flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] pl-3 pr-1", PANE)}>
              <Search size={16} strokeWidth={2.4} className="flex-none text-[#8b938b]" aria-hidden="true" />
              <input
                autoFocus
                type="text"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder={ask}
                aria-label={ask === ASK ? "Search a handle, or paste a wallet" : "Search a handle"}
                className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-[16px] font-medium text-white outline-none placeholder:text-[#8b938b]"
              />
              {query ? (
                <button type="button" aria-label="Clear the search" onClick={() => setQuery("")} className="inline-flex h-9 w-9 flex-none items-center justify-center text-[#8b938b]">
                  <X size={16} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
          {said ? (
            <p role="status" className={cn(c.said, c.bad)}>
              {said}
            </p>
          ) : null}
          <div className={x.linkList} style={{ paddingBottom: keyboard > 0 ? keyboard + 12 : undefined }}>
            <div className={c.asked}>
              {wallet ? (
                <button type="button" className={c.person} disabled={busy || isOn({ wallet })} onClick={() => pick({ wallet })}>
                  <span className={c.wallet}>
                    <Wallet size={19} aria-hidden="true" />
                  </span>
                  <span className={c.personWords}>
                    <span className={cn(c.personName, "block")}>{shortWallet(wallet)}</span>
                    <span className={c.personUnder}>Wallet</span>
                  </span>
                  {right({ wallet })}
                </button>
              ) : null}
              {offered ? <p className={c.near}>{near.name}</p> : null}
              {found.map((u) => {
                const p = { userId: u.id, username: u.username, avatarUrl: u.avatarUrl };
                return (
                  <button key={u.id} type="button" className={c.person} disabled={busy || isOn(p)} onClick={() => pick(p)}>
                    <Avatar src={u.avatarUrl} alt={u.username} size={42} />
                    <span className={c.personWords}>
                      <span className={cn(c.personName, "block")}>@{u.username}</span>
                      {u.displayName ? <span className={c.personUnder}>{u.displayName}</span> : null}
                    </span>
                    {right(p)}
                  </button>
                );
              })}
            </div>
            {near && !typed && close.loading && !close.data ? (
              <div className="flex justify-center py-10 text-[#8b938b]">
                <Loader2 size={16} className="animate-spin" aria-label="Loading" />
              </div>
            ) : null}
            {!name || found.length > 0 ? null : failed ? (
              <ReadAgain onAgain={reload} />
            ) : loading || rested !== name ? (
              <div className="flex justify-center py-10 text-[#8b938b]">
                <Loader2 size={16} className="animate-spin" aria-label="Loading" />
              </div>
            ) : (
              <PanelEmpty title="Nobody by that name" />
            )}
          </div>
        </section>
      </div>
    </>,
    root
  );
}
