import { getCommunities } from "@/lib/communities/discovery";
import { CommunitiesView } from "@/components/communities/CommunitiesView";

export const dynamic = "force-dynamic";

// Communities discovery (/communities) — the directory users reach from the
// left-nav "Communities" item. Thin server shell: loads every community and
// hands them to the client CommunitiesView (search / filter / sort / cards
// linking to /c/[mint]).
export default async function CommunitiesPage() {
  const communities = await getCommunities();
  return <CommunitiesView communities={communities} />;
}
