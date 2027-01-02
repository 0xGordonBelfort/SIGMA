// Max AI — pre-trade card variants. DEV-ONLY, same gate as every *-preview route.
import { notFound } from "next/navigation";
import { PreTradeVariantReview } from "@/features/max-ai/preview/PreTradeVariantReview";

export const metadata = { title: "Maxx AI — Card Variants" };

export default function MaxAiVariantsPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <PreTradeVariantReview />;
}
