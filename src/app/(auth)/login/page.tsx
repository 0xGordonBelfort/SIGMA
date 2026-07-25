"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Button } from "@/components/ui/Button";
import { SigmaMark } from "@/components/ui/SigmaMark";

function LoginInner() {
  const supabase = createClient();
  const router = useRouter();
  const params = useSearchParams();
  // Only same-origin paths are honoured: `next` lands in router.replace()
  // below, so an absolute or protocol-relative value would turn the login
  // screen into an open redirect.
  const nextParam = params.get("next");
  const next =
    nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//")
      ? nextParam
      : "/feed";
  // /auth/callback bounces every failed code exchange back here as
  // ?error=auth_callback (expired / already-used magic link, failed OAuth
  // exchange). Surface it instead of dropping the user on a pristine form
  // while they wait for a sign-in that already failed.
  const callbackError = params.get("error");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    callbackError === "auth_callback"
      ? "That sign-in link expired or was already used — request a new one."
      : callbackError
        ? "Sign-in failed. Please try again."
        : null
  );
  // Success / neutral slot, kept separate from `error` so confirmations
  // don't render in the red error styling.
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [magicLoading, setMagicLoading] = useState(false);

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) setError(error.message);
    else router.replace(next);
  }

  async function handleMagicLink() {
    setError(null);
    setNotice(null);
    if (!email) return setError("Enter an email first");
    setMagicLoading(true);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    setMagicLoading(false);
    if (error) setError(error.message);
    else setNotice("Check your email for the magic link.");
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-6 bg-ink-900">
      <div className="w-full max-w-sm">
        <Link href="/" className="block mb-8 mx-auto w-fit" aria-label="Sigma">
          <SigmaMark size={56} />
        </Link>
        <h1 className="text-2xl font-bold mb-6 text-center">Welcome back</h1>

        <form onSubmit={handleEmailLogin} className="space-y-3">
          <Input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <PasswordInput
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <button
          onClick={handleMagicLink}
          disabled={magicLoading}
          className="w-full mt-3 text-sm text-ink-300 hover:text-white disabled:opacity-50 disabled:pointer-events-none"
        >
          {magicLoading ? "Sending magic link…" : "Or send me a magic link"}
        </button>

        {error && <p className="mt-4 text-red-400 text-sm text-center">{error}</p>}
        {notice && (
          <p className="mt-4 text-green-400 text-sm text-center">{notice}</p>
        )}

        <p className="mt-8 text-center text-sm text-ink-400">
          New here?{" "}
          <Link href="/signup" className="text-white underline">Create account</Link>
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}
