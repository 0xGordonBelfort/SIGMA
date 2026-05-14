import Link from "next/link";
import { SigmaMark } from "@/components/ui/SigmaMark";

export default function LandingPage() {
  return (
    <main className="min-h-screen flex flex-col">
      <header className="px-6 py-5 flex items-center justify-between border-b border-ink-600">
        <div className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <SigmaMark size={32} />
          Sigma
        </div>
        <nav className="flex items-center gap-4">
          <Link
            href="/login"
            className="text-sm text-ink-400 hover:text-white transition"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="text-sm bg-white text-black px-4 py-2 rounded-full font-semibold hover:bg-ink-200 transition"
          >
            Sign up
          </Link>
        </nav>
      </header>

      <section className="flex-1 flex flex-col items-center justify-center px-6 text-center max-w-3xl mx-auto">
        <h1 className="text-6xl md:text-7xl font-extrabold tracking-tight">
          The 24/7 town square <br />
          for builders.
        </h1>
        <p className="mt-6 text-xl text-ink-300 max-w-2xl">
          Sigma is a creator-focused live audio and video platform for the
          startup, crypto, and tech communities. Up to 4 equal hosts. Live chat.
          Always on. Black and white. Nothing else.
        </p>
        <div className="mt-10 flex items-center gap-4">
          <Link
            href="/signup"
            className="bg-white text-black px-6 py-3 rounded-full font-semibold text-lg hover:bg-ink-200 transition"
          >
            Join Sigma — $18/mo
          </Link>
          <Link
            href="/feed"
            className="text-white border border-ink-400 px-6 py-3 rounded-full font-semibold text-lg hover:bg-ink-700 transition"
          >
            Browse live rooms
          </Link>
        </div>
        <p className="mt-6 text-sm text-ink-400">
          39% of every subscription flows back to the creator who referred you.
        </p>
      </section>

      <footer className="px-6 py-6 text-center text-sm text-ink-400 border-t border-ink-600">
        © {new Date().getFullYear()} Sigma. Built for the longevity mindset.
      </footer>
    </main>
  );
}
