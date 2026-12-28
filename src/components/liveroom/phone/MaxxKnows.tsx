"use client";

// What the host tells MAXX AI about the room before it answers in it: the desktop's lore
// (stream/MaxAILoreModal), as long as that may be.

import { useState } from "react";
import { ChartSheet } from "@/components/token/phone/ChartSheets";
import { SlideToConfirm } from "@/components/token/phone/SlideToConfirm";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { WordsField } from "@/components/token/phone/WordsField";

const MOST = 1_000;
const TITLE = "What MAXX AI should know";

export function MaxxKnows({ knows, onSave, onClose }: { knows: string; onSave: (knows: string) => void; onClose: () => void }) {
  const [words, setWords] = useState(knows);
  const keyboard = useKeyboardRoom();
  return (
    <ChartSheet title={TITLE} onClose={onClose} wide>
      <WordsField label={TITLE} suggestion="Tonight is the buyback and WIF. Keep it short, no price calls." value={words} maxLength={MOST} rows={3} onChange={setWords} />
      <SlideToConfirm label="Slide to save" side="buy" ready={words.trim() !== knows} busy={false} onConfirm={() => onSave(words.trim())} />
      {keyboard > 0 ? <div style={{ height: keyboard }} aria-hidden="true" /> : null}
    </ChartSheet>
  );
}
