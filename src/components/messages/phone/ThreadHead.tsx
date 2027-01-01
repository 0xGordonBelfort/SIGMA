"use client";

// Who a conversation is with, at its top: one person, whose picture leads to them, or a group,
// whose own leads to who is in it. And the way back from it.

import { useCallback, useLayoutEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ChatHead } from "@/components/chat/phone/ChatHead";
import { Avatar } from "@/components/ui/Avatar";
import { enter, leave } from "./listPlace";
import { groupName, nameOf, type ThreadUser } from "./threadLines";
import s from "./thread.module.css";

/** The phone's list of conversations. */
export const LIST = "/notifications?tab=messages";

/** To the list, where it was left: the page before this one, if the conversation was opened there. */
export function useWayBack(id: string): () => void {
  const router = useRouter();
  const fromList = useRef(false);
  useLayoutEffect(() => {
    fromList.current = enter(id);
    return leave;
  }, [id]);
  return useCallback(() => (fromList.current ? router.back() : router.push(LIST)), [router]);
}

export const threadName = (isGroup: boolean, title: string | null, others: readonly ThreadUser[]): string => (isGroup ? groupName(title, others) : others[0] ? nameOf(others[0]) : "Unknown");

export function ThreadHead({
  isGroup,
  title,
  others,
  onPeople,
  onBack,
}: {
  isGroup: boolean;
  title: string | null;
  others: readonly ThreadUser[];
  /** Who is in the group. */
  onPeople?: () => void;
  onBack: () => void;
}) {
  const name = threadName(isGroup, title, others);
  if (isGroup) {
    return (
      <ChatHead
        onBack={onBack}
        name={name}
        under={`${others.length + 1} members`}
        onOpen={onPeople}
        picture={
          <span className={s.pair}>
            {others.slice(0, 2).map((o) => (
              <span key={o.id}>
                <Avatar src={o.avatarUrl} alt="" size={26} className="!rounded-[7px]" />
              </span>
            ))}
          </span>
        }
      />
    );
  }
  const other = others.at(0);
  return <ChatHead onBack={onBack} name={name} badges={other?.badges} under={other ? `@${other.username}` : undefined} href={other ? `/profile/${other.username}` : undefined} picture={<Avatar src={other?.avatarUrl} alt="" size={40} className="!rounded-[11px]" />} />;
}
