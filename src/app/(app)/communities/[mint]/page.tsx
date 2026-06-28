import { redirect } from "next/navigation";

// Legacy per-token community route. The canonical home moved to /c/[mint];
// this redirects so existing token-card links + bookmarks keep working during
// the transition. Temporary (307) redirect on purpose — kept until the
// token-card icon + terminalLinks are repointed at /c/ directly.
export default async function LegacyCommunityRedirect({
  params,
}: {
  params: Promise<{ mint: string }>;
}) {
  const { mint } = await params;
  redirect(`/c/${mint}`);
}
