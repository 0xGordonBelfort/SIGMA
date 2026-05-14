import { Card } from "@/components/ui/Card";
import { ListOrdered } from "lucide-react";

export default function ListsPage() {
  return (
    <div>
      <h1 className="text-2xl font-bold mb-4">Lists</h1>
      <Card className="p-8 text-center">
        <ListOrdered size={32} className="mx-auto mb-3 text-ink-400" />
        <h2 className="font-semibold mb-1">Curate your signal</h2>
        <p className="text-sm text-ink-400 max-w-sm mx-auto">
          Build lists of founders, devs, and creators you want to track. Coming
          soon.
        </p>
      </Card>
    </div>
  );
}
