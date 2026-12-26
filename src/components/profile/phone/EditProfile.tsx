"use client";

// Edit profile, from the pencil on the reader's own picture: the cover and the
// picture stand as the page has them, over what is written under them. What may
// be saved, and why it may not, is the desktop window's own
// (profile/EditProfileModal, useProfileEditor). A tap picks; the slide saves.
//
// A practice run (token/phone/practice) keeps what was picked in the browser and
// sends nothing.

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Camera, Check, Loader2, X } from "lucide-react";
import { useProfileEditor, type EditableProfile } from "@/components/profile/EditProfileModal";
import { Foot, type Said } from "@/components/rewards/phone/DrawerParts";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { practiceOn } from "@/components/token/phone/practice";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import e from "./edit.module.css";
import type { ProfilePerson } from "./types";

function Pick({ label, busy, className, onFile }: { label: string; busy: boolean; className?: string; onFile: (file: File) => void }) {
  return (
    <label className={cn(e.pick, className)}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Camera size={16} strokeWidth={2.2} aria-hidden="true" />}
      <input
        type="file"
        accept="image/*"
        aria-label={label}
        disabled={busy}
        onChange={(ev) => {
          const file = ev.currentTarget.files?.[0];
          // The same picture can be picked again.
          ev.currentTarget.value = "";
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

function Field({ name, children, tall }: { name: string; children: ReactNode; tall?: boolean }) {
  return (
    <label className={cn(e.field, tall && e.fieldTall)}>
      <span className={e.fieldName}>{name}</span>
      {children}
    </label>
  );
}

export function EditProfile({ person, onboardedByFlag, onClose, onSaved }: { person: ProfilePerson; onboardedByFlag: boolean; onClose: () => void; onSaved: (next: EditableProfile) => void }) {
  const [drawn] = useState(practiceOn);
  const ed = useProfileEditor({
    username: person.username,
    initial: { displayName: person.displayName, bio: person.bio, websiteUrl: person.websiteUrl, avatarUrl: person.avatarUrl, bannerUrl: person.bannerUrl },
    onboardedByFlag,
    onClose,
    onSaved,
  });
  const [picked, setPicked] = useState<{ avatar?: string; banner?: string }>({});
  const [busy, setBusy] = useState(false);
  const keyboard = useKeyboardRoom();
  const avatar = picked.avatar ?? (ed.avatarUrl || null);
  const banner = picked.banner ?? (ed.bannerUrl || null);

  const take = (kind: "avatar" | "banner") => (file: File) => {
    if (drawn) setPicked((was) => ({ ...was, [kind]: URL.createObjectURL(file) }));
    else void ed.handleFile(kind, file);
  };
  const save = async () => {
    if (!drawn) return void ed.handleSave();
    setBusy(true);
    await new Promise((r) => window.setTimeout(r, 900));
    onSaved({ displayName: ed.displayName.trim() || null, bio: ed.bio.trim() || null, websiteUrl: ed.website.trim() || null, avatarUrl: avatar, bannerUrl: banner });
  };

  const saving = ed.saving || busy;
  const no = ed.handleState.kind === "unavailable" ? ed.handleState.reason : ed.bioCleared ? "Your bio can’t be empty." : ed.error;
  const said: Said | null = no ? { kind: "err", text: no } : null;
  const changed = ed.hasChanges || picked.avatar !== undefined || picked.banner !== undefined;
  return createPortal(
    <>
      <ChartSheet title="Edit profile" onClose={onClose} wide>
        <div style={{ paddingBottom: keyboard > 0 ? keyboard : undefined }}>
          <div className={e.cover}>{banner ? <Image src={banner} alt="" fill sizes="430px" className="object-cover" /> : null}</div>
          <Pick label="Change the cover" busy={ed.uploading === "banner"} className={e.pickCover} onFile={take("banner")} />
          <div className={e.face}>
            <Avatar src={avatar} alt={person.username} size={68} className="!rounded-[14px]" />
            <Pick label="Change the picture" busy={ed.uploading === "avatar"} className={e.pickFace} onFile={take("avatar")} />
          </div>
          <div className={e.fields}>
            <Field name="Name">
              <input type="text" placeholder="Your name" maxLength={80} autoComplete="off" value={ed.displayName} onChange={(ev) => ed.setDisplayName(ev.target.value)} />
            </Field>
            <Field name="Handle">
              <span className={e.at}>@</span>
              <input type="text" placeholder="yourhandle" maxLength={20} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={ed.handle} onChange={(ev) => ed.setHandle(ev.target.value.trim().toLowerCase())} />
              {ed.handleState.kind === "checking" ? (
                <Loader2 size={16} className={cn(e.state, "animate-spin")} aria-label="Checking" />
              ) : ed.handleState.kind === "available" ? (
                <Check size={17} strokeWidth={2.8} className={cn(e.state, e.free)} aria-label="Available" />
              ) : ed.handleState.kind === "unavailable" ? (
                <X size={17} strokeWidth={2.8} className={cn(e.state, e.taken)} aria-label="Not available" />
              ) : null}
            </Field>
            <Field name="Bio" tall>
              <textarea rows={3} placeholder="Tell people about yourself" maxLength={280} value={ed.bio} onChange={(ev) => ed.setBio(ev.target.value)} />
            </Field>
            <Field name="Website">
              <input type="text" inputMode="url" placeholder="yoursite.com" maxLength={200} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={ed.website} onChange={(ev) => ed.setWebsite(ev.target.value)} />
            </Field>
          </div>
          <Foot said={said} slide={{ id: "save", label: saving ? "Saving…" : "Slide to save", tone: "green", ready: changed && !ed.handleBlocksSave && !ed.bioCleared && ed.uploading === null, busy: saving, go: () => void save() }} />
        </div>
      </ChartSheet>
      <ScrollLock />
    </>,
    document.body
  );
}
