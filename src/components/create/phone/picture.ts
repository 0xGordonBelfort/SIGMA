"use client";

// A picture off the phone: shown the moment it is picked, and sent to the same
// place the desktop's create form sends its own (bagwork/ImageDropzone).

import { useCallback, useEffect, useRef, useState } from "react";

/** What a phone hands over as it is; anything else the browser turns into one
 *  of these itself (an iPhone's own HEIC becomes a JPEG). */
export const PICTURES = "image/png,image/jpeg,image/webp,image/gif";

const MOST_BYTES = 8 * 1024 * 1024;
/** Over this a photo is made smaller first: a camera's is many times what any
 *  screen here shows it at. */
const HEAVY_BYTES = 2 * 1024 * 1024;
const LONGEST_SIDE = 2_000;

async function lighter(file: File): Promise<Blob> {
  // A GIF would lose its film.
  if (file.size <= HEAVY_BYTES || file.type === "image/gif") return file;
  try {
    const photo = await createImageBitmap(file);
    const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.width, photo.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(photo.width * scale);
    canvas.height = Math.round(photo.height * scale);
    canvas.getContext("2d")?.drawImage(photo, 0, 0, canvas.width, canvas.height);
    photo.close();
    const kind = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, kind, 0.9));
    return made && made.size < file.size ? made : file;
  } catch {
    // Not one this browser can redraw: it goes as it is.
    return file;
  }
}

async function send(file: File, to: string): Promise<string> {
  const picture = await lighter(file);
  if (picture.size > MOST_BYTES) throw new Error("too big");
  const form = new FormData();
  form.append("file", picture, picture === file ? file.name : file.name.replace(/\.\w+$/, picture.type === "image/jpeg" ? ".jpg" : ".webp"));
  const res = await fetch(to, { method: "POST", body: form });
  const data = (await res.json().catch(() => null)) as { publicUrl?: string } | null;
  if (!res.ok || !data?.publicUrl) throw new Error("not kept");
  return data.publicUrl;
}

export interface Picture {
  /** What stands on the page: the phone's own copy until the kept one is in. */
  shown: string | null;
  sending: boolean;
  failed: boolean;
  take: (file: File) => void;
}

/** `to`: where this kind of picture is kept. */
export function usePicture(kept: string | null, keep: (url: string | null) => void, practice: boolean, to = "/api/upload/bounty-graphic"): Picture {
  const [own, setOwn] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  // Only the last one picked counts.
  const turn = useRef(0);
  const made = useRef<string | null>(null);
  useEffect(
    () => () => {
      turn.current += 1;
      if (made.current) URL.revokeObjectURL(made.current);
    },
    []
  );
  const take = useCallback(
    (file: File) => {
      const mine = (turn.current += 1);
      if (made.current) URL.revokeObjectURL(made.current);
      const url = URL.createObjectURL(file);
      made.current = url;
      setOwn(url);
      setFailed(false);
      if (practice) {
        // A practice run keeps nothing.
        keep(url);
        return;
      }
      keep(null);
      setSending(true);
      send(file, to)
        .then((there) => {
          if (turn.current === mine) keep(there);
        })
        .catch(() => {
          if (turn.current !== mine) return;
          setOwn(null);
          setFailed(true);
        })
        .finally(() => {
          if (turn.current === mine) setSending(false);
        });
    },
    [keep, practice, to]
  );
  return { shown: own ?? kept, sending, failed, take };
}
