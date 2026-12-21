"use client";

// The feed's silent retry for the signup award. The award (/welcome) records
// the +1,000 signup grant before it celebrates it; when both of its attempts
// fail, it says so, and the feed renders this for an eligible account whose
// signup grant is still unpaid. It asks once per mount and shows nothing:
// the server pays the grant at most once per account, so a repeat is a no-op,
// and the nav counter picks the grant up on its next render.
import { useEffect, useRef } from "react";

export function SignupGrantRetry(): null {
  const asked = useRef(false);
  useEffect(() => {
    // Once per mount, Strict Mode's second effect run included.
    if (asked.current) return;
    asked.current = true;
    // keepalive: the write still lands if the reader leaves the page at once.
    void fetch("/api/me/grants/signup", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      keepalive: true,
    }).catch(() => {
      // Silent by design: the next visit to the feed asks again.
    });
  }, []);
  return null;
}
