"use client";

// The screens a post opens stand on one another: a post's page, a comment's
// page over it, a token's chart over that. Escape closes the last one only.

import { useCallback, useEffect, useState } from "react";

const open: symbol[] = [];

/** While mounted, one of those screens. Answers whether it is the last. */
export function useOnTop(): () => boolean {
  const [me] = useState(() => Symbol("post screen"));
  useEffect(() => {
    open.push(me);
    return () => {
      open.splice(open.lastIndexOf(me), 1);
    };
  }, [me]);
  return useCallback(() => open.at(-1) === me, [me]);
}
