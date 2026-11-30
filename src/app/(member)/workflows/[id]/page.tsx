import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireMember } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { postTargets } from "@/modules/workflows/graph";
import { editorContext, workflowForEditor } from "@/modules/workflows/server/queries";
import { WorkflowEditor } from "@/modules/workflows/ui/editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("workflows");
  return { title: t("title") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The workflow editor: library, canvas, Cendr AI copilot, settings, tests and runs. `?guided=1`: guided mode
 * (one sentence → a workflow, Mission 22); `?from=<conversation>`: made from a conversation (CHAT_PARITY 17.3),
 * the copilot starts from it.
 */
export default async function WorkflowPage({ params, searchParams }: PageProps<"/workflows/[id]">) {
  const ctx = await requireMember();
  const { id } = await params;
  const query = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const workflow = await workflowForEditor(ctx, id);
  if (!workflow) notFound();
  const from = typeof query.from === "string" && UUID.test(query.from) ? query.from : null;
  const [context, source] = await Promise.all([
    editorContext(ctx, id, { conversations: [...postTargets(workflow.graph), ...(from ? [from] : [])] }),
    // The conversation it comes from, as this person may see it (RLS): its title for the copilot's first message.
    from ? (async () => (await (await createClient()).from("conversations").select("id, title").eq("id", from).eq("company_id", ctx.active.companyId).maybeSingle()).data)() : Promise.resolve(null),
  ]);
  // Editing: its author; a company workflow also the Owner and Admins with the "models" scope (the database checks too).
  const canEdit = workflow.mine || (workflow.scope === "company" && (ctx.active.role === "owner" || hasScope(ctx.active, "models")));
  return (
    <WorkflowEditor
      workflow={{ id: workflow.id, name: workflow.name, status: workflow.status, graph: workflow.graph, revision: workflow.revision, activeVersion: workflow.activeVersion, activeGraph: workflow.activeGraph, runs: workflow.runs, hasWebhookSecret: workflow.hasWebhookSecret }}
      context={context}
      canEdit={canEdit}
      // Guided mode starts from an empty workflow (a trigger alone): opened again later, it is the usual editor.
      start={
        canEdit && source
          ? { kind: "conversation", conversationId: source.id, title: source.title }
          : canEdit && query.guided === "1" && workflow.graph.nodes.length <= 1
            ? { kind: "guided" }
            : null
      }
    />
  );
}
