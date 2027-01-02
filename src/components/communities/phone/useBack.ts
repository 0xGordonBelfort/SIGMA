"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";

/** Back to where the reader came from; a link opened by itself has nothing behind it. */
export function useBack(): () => void {
  const router = useRouter();
  return useCallback(() => (window.history.length > 1 ? router.back() : router.replace("/feed")), [router]);
}
