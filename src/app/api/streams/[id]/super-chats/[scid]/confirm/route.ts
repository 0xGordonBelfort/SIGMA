// USDC super-chat confirmation. The client signs and submits the transfer
// with the connected Phantom/MetaMask wallet, then POSTs the resulting tx
// signature here. We mark the SuperChat row PAID and broadcast it.
//
// A separate cron/webhook can re-validate the on-chain transfer and flip the
// row to FAILED / REFUNDED if confirmation never lands.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { broadcastSuperChat } from "@/lib/super-chats";

const ConfirmSchema = z.object({
  txHash: z.string().min(20).max(200),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; scid: string }> }
) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { id: streamId, scid } = await params;
  const { txHash } = ConfirmSchema.parse(await req.json());

  const sc = await prisma.superChat.findUnique({ where: { id: scid } });
  if (!sc || sc.streamId !== streamId) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  if (sc.senderId !== user.id) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (sc.method !== "USDC") {
    return NextResponse.json({ error: "WRONG_METHOD" }, { status: 400 });
  }

  const updated = await prisma.superChat.update({
    where: { id: sc.id },
    data: {
      status: "PAID",
      txHash,
      paidAt: new Date(),
    },
    include: {
      sender: { select: { id: true, username: true, avatarUrl: true } },
    },
  });

  await broadcastSuperChat(streamId, updated);

  return NextResponse.json({ superChat: updated });
}
