import { clientMessages } from "@/i18n/client-messages";
import { MessagesScope } from "@/i18n/messages-scope";

/** The profile: its pages' client messages, added to the member frame's (src/i18n/client-namespaces.ts). */
export default async function ProfileLayout({ children }: { children: React.ReactNode }) {
  return <MessagesScope messages={await clientMessages("member/profile")}>{children}</MessagesScope>;
}
