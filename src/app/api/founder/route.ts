// Public endpoint: returns the founder account (for the signup card and
// the follow-founder banner). Returns null if the founder hasn't signed up.
import { NextResponse } from "next/server";
import { getFounderUser } from "@/lib/admin";

export async function GET() {
  const founder = await getFounderUser();
  return NextResponse.json({ founder });
}
