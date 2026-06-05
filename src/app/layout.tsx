import type { Metadata } from "next";
import "./globals.css";
import { WalletContextProvider } from "@/components/wallet/WalletProvider";
import { PrivyAppProvider } from "@/lib/privy/PrivyAppProvider";
import { SigmaWalletBridge } from "@/lib/solana/SigmaWalletBridge";

export const metadata: Metadata = {
  title: "Sigma — 24/7 town square for builders",
  description:
    "Live audio + video for the startup, crypto, and tech communities. Up to 4 equal hosts. Minimalist. Always on.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  openGraph: {
    title: "Sigma",
    description: "24/7 hub for founders, devs, and creators.",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Display fonts for the Create Clip editor's caption presets.
            preconnect cuts font-load latency on first open of the
            modal; the families themselves are scoped to the
            `font-family` declarations in CLIP_FONT_STYLES, so loading
            them here doesn't change typography anywhere else. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Anton&family=Bebas+Neue&family=Montserrat:wght@900&family=Oswald:wght@700&family=Permanent+Marker&display=swap"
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
          <WalletContextProvider>{children}</WalletContextProvider>
        </PrivyAppProvider>
      </body>
    </html>
  );
}
