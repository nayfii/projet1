import { clientMessages } from "@/i18n/client-messages";
import { MessagesScope } from "@/i18n/messages-scope";

/** Conscience: its pages' client messages, added to the member frame's (src/i18n/client-namespaces.ts). */
export default async function MemoryLayout({ children }: { children: React.ReactNode }) {
  return <MessagesScope messages={await clientMessages("member/memory")}>{children}</MessagesScope>;
}
