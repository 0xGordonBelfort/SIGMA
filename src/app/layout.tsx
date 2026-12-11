import type { Metadata } from "next";
import "./globals.css";
import { PrivyAppProvider } from "@/lib/privy/PrivyAppProvider";
import { SigmaWalletBridge } from "@/lib/solana/SigmaWalletBridge";
import { EmbeddedWalletLinker } from "@/lib/privy/EmbeddedWalletLinker";
import { WalletConnectHost } from "@/components/wallet/WalletConnectHost";

export const metadata: Metadata = {
  title: "Sigma — The Social Σxchange",
  description:
    "Trade memes, make live predictions, mine Diamonds. The fastest-growing social DeFi layer on Solana.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  openGraph: {
    title: "Sigma — The Social Σxchange",
    description: "Trade memes, make live predictions, mine Diamonds. The fastest-growing social DeFi layer on Solana.",
    // No `images` entry on purpose: public/og.png has never existed (public/
    // ships Anchor.jpg, diamonds/ and sigma-logo.svg only), so every shared
    // link resolved its OpenGraph image to a 404 — and several scrapers cache
    // that failure. Re-add `images: ["/og.png"]` the moment a real 1200×630
    // public/og.png lands; until then a card with no image beats a broken one.
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* The Create Clip editor's caption-preset display fonts load
            inside the clip editor itself (the only consumer), keeping
            the global head free of render-blocking font CSS. The
            preconnects stay here so the first modal open still gets a
            warm connection to Google Fonts. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
      </head>
      <body className="bg-ink-900 text-white min-h-screen">
        {/* PrivyAppProvider wraps the whole app so any client component
            can call `useSigmaWallet()` to read the embedded wallet
            (Sigma Wallet) snapshot. It gracefully no-ops when the
            Privy SDK isn't installed or NEXT_PUBLIC_PRIVY_APP_ID is
            unset, so the existing manual-wallet flow still works. */}
        <PrivyAppProvider>
          {/* SigmaWalletBridge mirrors the active Privy wallet onto
              a global ref so the `useSigma` actions can sign txs
              without each call site re-grabbing the wallet via
              hooks. Renders nothing; safe to mount even when the
              Privy SDK isn't installed (the inner useWallets() stub
              returns [] and the bridge stays dormant). */}
          <SigmaWalletBridge />
          {/* EmbeddedWalletLinker backfills User.embeddedWalletAddress on any
              page, not just the money surfaces that happen to call
              useSigmaWallet(). Privy provisions asynchronously, so onboarding
              often submits before an address exists and the account is created
              without one; this is what eventually links it. Renders nothing. */}
          <EmbeddedWalletLinker />
          {/* The wallet modal (Phantom / Backpack / MetaMask, and the
              account's own wallets). Renders nothing until a surface calls
              openWalletConnect(). Here rather than in the (app) layout so the
              trade panels on every route reach it. */}
          <WalletConnectHost />
          {children}
        </PrivyAppProvider>
      </body>
    </html>
  );
}
