"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/components/token/phone/copyText";
import s from "./settings.module.css";

/** Copies `text`, and is a check mark for a moment afterwards. */
export function CopyIcon({ text, name }: { text: string; /** What is copied. */ name: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(text))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };
  return (
    <button type="button" className={s.icon} aria-label={copied ? "Copied" : `Copy ${name}`} onClick={() => void copy()}>
      {copied ? <Check size={18} strokeWidth={2.6} className="text-[#4ade80]" aria-hidden="true" /> : <Copy size={18} strokeWidth={2.1} aria-hidden="true" />}
    </button>
  );
}
