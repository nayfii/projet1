"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ChatSkeleton } from "@/components/ui/page-skeleton";
import { ChatView } from "./chat-view";

const CONVERSATION_PATH = /^\/chat\/[0-9a-f-]{36}$/i;

/**
 * The page of a new conversation. Its address is changed in place at the first message (`ensureConversation` in
 * chat-view.tsx), so the browser's Back button can come back here under /chat/<id>: the real conversation is loaded
 * then, behind the usual waiting screen. The empty "Nouvelle conversation" is never shown under a conversation's
 * address: it looked as if the messages were lost, and what was opened on it (the model menu) closed by itself.
 */
export function NewChatView(props: Omit<React.ComponentProps<typeof ChatView>, "conversation">) {
  const router = useRouter();
  const [returning] = React.useState(() => typeof window !== "undefined" && CONVERSATION_PATH.test(window.location.pathname));
  React.useEffect(() => {
    if (returning) router.replace(window.location.pathname);
  }, [returning, router]);
  if (returning)
    return (
      <div className="h-[calc(100dvh-3.5rem)] md:h-dvh">
        <ChatSkeleton />
      </div>
    );
  return <ChatView {...props} conversation={null} />;
}
