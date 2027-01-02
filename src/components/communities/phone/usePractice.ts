"use client";

import { useEffect, useState } from "react";
import { practiceOn } from "@/components/token/phone/practice";

/** Is this a practice run? Null until the page is awake: until then nothing is asked of the server. */
export function usePractice(own: boolean): boolean | null {
  const [is, setIs] = useState<boolean | null>(null);
  useEffect(() => setIs(own || practiceOn()), [own]);
  return is;
}
