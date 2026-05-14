import { Card } from "@/components/ui/Card";
import { Users } from "lucide-react";

export default function CommunitiesPage() {
  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Communities</h1>
      <Card className="p-8 text-center">
        <Users size={32} className="mx-auto mb-3 text-ink-400" />
        <h2 className="font-semibold mb-1">Communities are coming soon</h2>
        <p className="text-sm text-ink-400 max-w-sm mx-auto">
          Founder circles, trading desks, builder groups — token-gated and
          creator-owned. Drop your wallet on the waitlist.
        </p>
      </Card>
    </div>
  );
}
