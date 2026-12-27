"use client";

// "What is in the wallet has changed": said by whatever landed a trade or a
// deposit, and heard by every figure of what the reader holds, on whichever screen.

import { useEffect, useRef } from "react";

const WALLET_MOVED = "sigma:wallet-moved";
/** A network's own answers come a moment after it, so it is said again. */
const AGAIN_MS = 3_000;

export function walletMoved(): void {
  const say = () => window.dispatchEvent(new Event(WALLET_MOVED));
  say();
  window.setTimeout(say, AGAIN_MS);
}

export function useWalletMoved(heard: () => void): void {
  const latest = useRef(heard);
  useEffect(() => {
    latest.current = heard;
  });
  useEffect(() => {
    const on = () => latest.current();
    window.addEventListener(WALLET_MOVED, on);
    return () => window.removeEventListener(WALLET_MOVED, on);
  }, []);
}
