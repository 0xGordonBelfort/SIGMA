import { CommunitiesView } from "@/components/communities/CommunitiesView";

// Communities discovery route. Thin shell over the client CommunitiesView; a
// server data loader (list all communities) wires in here in a later step.
export default function CommunitiesPage() {
  return <CommunitiesView />;
}
