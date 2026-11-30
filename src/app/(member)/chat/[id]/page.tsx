import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { conversationClientId, getConversation } from "@/modules/conversations/server/queries";
import { getChatPageData } from "@/modules/conversations/server/page-data";
import { ChatView } from "@/modules/conversations/ui/chat-view";
import { getConversationPeople, getEligibleColleagues, getMyHandover } from "@/modules/collaboration/server/queries";
import { getAgent } from "@/modules/agents/server/queries";
import { agentText, type DynamicT } from "@/modules/agents/labels";
import { meetingOfConversation } from "@/modules/meetings/server/queries";
import { scheduledTasksFor } from "@/modules/workflows/server/queries";

export async function generateMetadata({ params }: PageProps<"/chat/[id]">): Promise<Metadata> {
  const { id } = await params;
  const t = await getTranslations("chat");
  const conversation = /^[0-9a-f-]{36}$/i.test(id) ? await getConversation(id) : null;
  return { title: conversation?.title ?? t("newConversation") };
}

export default async function ChatPage({ params }: PageProps<"/chat/[id]">) {
  const { id } = await params;
  const valid = /^[0-9a-f-]{36}$/i.test(id);
  // What needs only the address starts before the session's context: each read is the person's own (RLS: nothing for
  // a conversation they may not open), and nothing is used before `requireMember` lets the page through. The
  // conversation itself (its row and its timeline) is the title's read, already started.
  const conversationRead = valid ? getConversation(id) : Promise.resolve(null);
  const people = valid ? getConversationPeople(id) : Promise.resolve([]);
  const handoverRead = valid ? getMyHandover({ conversationId: id }) : Promise.resolve(null);
  const meetingRead = valid ? meetingOfConversation(id).catch(() => null) : Promise.resolve(null);
  const ctx = await requireMember();
  // The screen's own data loads at the same time as the conversation (nothing in it depends on it).
  const pageData = getChatPageData(ctx);
  // "1 tâche planifiée" in the header (CHAT_PARITY 17.2): this person's workflows posting here.
  const tasksRead = valid ? scheduledTasksFor(ctx, id).catch(() => []) : Promise.resolve([]);
  // Colleagues who could join: the members at once, those of the conversation's client once its row is read.
  const colleaguesRead = valid ? getEligibleColleagues(ctx, conversationClientId(id)) : Promise.resolve([]);
  // RLS returns nothing for a conversation the user may not see: a 404 that does not confirm it exists.
  const conversation = await conversationRead;
  if (!conversation || conversation.company_id !== ctx.active.companyId) {
    // Settle the requests started above before leaving.
    await Promise.allSettled([pageData, people, handoverRead, meetingRead, tasksRead, colleaguesRead]);
    notFound();
  }
  const [data, participants, colleagues, handover, agent, meeting, tasks] = await Promise.all([
    pageData,
    people,
    colleaguesRead,
    handoverRead,
    conversation.agent_id ? getAgent(ctx, conversation.agent_id) : Promise.resolve(null),
    meetingRead,
    tasksRead,
  ]);
  const group = participants.length > 1;
  return (
    <ChatView
      // Alone: a new key once an answer that was in progress elsewhere is finished, so the view reloads
      // its messages. In a group, real time keeps the view up to date.
      key={group ? conversation.id : `${conversation.id}:${conversation.messages.some((m) => m.status === "streaming") ? "pending" : "settled"}`}
      conversation={{
        id: conversation.id,
        title: conversation.title,
        clientId: conversation.client_id,
        modelChoice: conversation.model_choice,
        messages: conversation.messages,
        olderNotLoaded: conversation.olderNotLoaded,
        lastHideModes: conversation.lastHideModes,
        feedMemory: conversation.feed_memory,
        copyOf: conversation.forked_from
          ? { toName: conversation.to?.full_name ?? conversation.to?.email ?? null, at: conversation.transferred_at ?? conversation.created_at }
          : null,
        meeting,
        tasks,
      }}
      initialClientId={null}
      participants={participants}
      colleagues={colleagues}
      handover={handover}
      agent={
        agent
          ? {
              id: agent.id,
              name: agentText(agent, (await getTranslations("tools")) as unknown as DynamicT).name,
              attachments: agent.tools.includes("attachments"),
              allowedModels: agent.allowedModels,
              notice: agent.notice,
              renderKind: agent.builtinKey === "motion_design" ? "motion" : agent.builtinKey === "video_editor" ? "video_edit" : null,
            }
          : null
      }
      {...data}
    />
  );
}
