"use client";
// Which account the Perps UI trades. A signed-in tester ALWAYS trades their
// own (useTesterPerps). The shared test wallet (useTestnet, server-held key)
// is used only by a development build when nobody is signed in, so the local
// preview keeps working; its routes refuse production builds anyway.
// Both hooks run every render (rules of hooks); the inactive one polls nothing.
import { usePrivySnapshot } from "@/lib/privy/PrivyAppProvider";
import { useTestnet, type PerpsSource } from "./useTestnet";
import { useTesterPerps } from "./useTesterPerps";
import { useDevMockCoin, withMockSource } from "./devMockPosition";
import { useDevMockFill } from "./devMockFill";

const DEV = process.env.NODE_ENV === "development";

export function useActivePerps(): PerpsSource {
  const { authenticated } = usePrivySnapshot();
  const shared = DEV && !authenticated;
  const sharedSource = useTestnet(shared);
  const testerSource = useTesterPerps(!shared);
  // DEV-ONLY ?perpsMock=position door (devMockPosition.ts): null, and so a
  // no-op, in a production build.
  const mockCoin = useDevMockCoin();
  // DEV-ONLY ?perpsMock=fill door (devMockFill.ts): a recorded fill, every
  // send refused. The source itself in a production build.
  return useDevMockFill(withMockSource(shared ? sharedSource : testerSource, mockCoin));
}
