"use client";

// The phone's collection page, fetched only where it is shown: the desktop's stand at the same
// addresses (see alerts/phone/AlertsPhone).

import { useEffect } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { PhoneWait } from "@/components/ui/PhoneWait";
import { collectionBrandHref } from "@/lib/collections/href";

export const CollectionPhone = dynamic(() => import("./OneCollection").then((it) => it.OneCollection), { loading: PhoneWait });

/** In a desktop's window as narrow as a phone, at the address of a page the phone has
 *  elsewhere. */
export function ToCollectionPhone({ slug }: { slug: string }) {
  const router = useRouter();
  useEffect(() => router.replace(collectionBrandHref(slug)), [router, slug]);
  return <PhoneWait />;
}
