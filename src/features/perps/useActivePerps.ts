"use client";
// Which account the Perps UI trades. A signed-in tester ALWAYS trades their
// own (useTesterPerps). The shared test wallet (useTestnet, server-held key)
// is used only by a development build when nobody is signed in, so the local
// preview keeps working; its routes refuse production builds anyway.
// Both hooks run every render (rules of hooks); the inactive one polls nothing.
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { useTestnet, type PerpsSource } from "./useTestnet";
import { useTesterPerps } from "./useTesterPerps";

const DEV = process.env.NODE_ENV === "development";

export function useActivePerps(): PerpsSource {
  const { authenticated } = usePrivySnapshot();
  const shared = DEV && !authenticated;
  const sharedSource = useTestnet(shared);
  const testerSource = useTesterPerps(!shared);
  return shared ? sharedSource : testerSource;
}
