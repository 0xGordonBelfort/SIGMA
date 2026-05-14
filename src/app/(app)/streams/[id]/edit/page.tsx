// Server-rendered guard for the edit screen — only the creator of a SCHEDULED
// stream gets through to the client form. Live streams redirect to the room;
// ended streams 404.
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { EditStreamForm } from "./EditStreamForm";

export const dynamic = "force-dynamic";

export default async function EditStreamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;

  const me = await requireUser();
  const stream = await prisma.stream.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      description: true,
      backgroundUrl: true,
      scheduledFor: true,
      status: true,
      creatorId: true,
    },
  });

  if (!stream) notFound();
  if (stream.creatorId !== me.id) notFound();
  if (stream.status === "ENDED") notFound();
  if (stream.status === "LIVE") {
    // Already live — there's nothing to edit, jump straight into the room.
    redirect(`/streams/${stream.id}`);
  }

  return (
    <EditStreamForm
      stream={{
        id: stream.id,
        title: stream.title,
        description: stream.description,
        backgroundUrl: stream.backgroundUrl,
        scheduledFor: stream.scheduledFor?.toISOString() ?? null,
      }}
      justCreated={sp?.created === "1"}
    />
  );
}
