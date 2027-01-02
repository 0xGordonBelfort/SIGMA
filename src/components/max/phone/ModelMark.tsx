"use client";

// A model's own logo, as its card and what was done with it wear it.

import Image from "next/image";
import { APP_LOGO } from "@/lib/connected-apps/providers";
import type { ModelId } from "@/lib/max/agent/types";
import m from "./max.module.css";

export function ModelMark({ model }: { model: ModelId }) {
  const logo = APP_LOGO[model];
  return <Image className={m.mark} src={logo.src} alt="" width={logo.w} height={logo.h} unoptimized />;
}
