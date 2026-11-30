import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { ScrollTextIcon } from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { listPlatformActivity } from "@/modules/audit/server/queries";
import { describeEvent } from "@/modules/audit/describe";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("platformNav");
  return { title: t("audit") };
}

export default async function PlatformAuditPage() {
  await requirePlatformAdmin();
  const t = await getTranslations("activity");
  const tp = await getTranslations("platform");
  const format = await getFormatter();
  const supabase = await createClient();
  const events = await listPlatformActivity();
  // Who did it: a name or an e-mail of our team (never a customer's content), for the people these events name only
  // (every member was read before: 1,100 local test accounts in two requests for 100 events).
  const userOf = (meta: unknown) => (meta && typeof meta === "object" && typeof (meta as { user_id?: unknown }).user_id === "string" ? (meta as { user_id: string }).user_id : null);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const named = [...new Set(events.flatMap((e) => [e.actor_id, e.target_id, userOf(e.metadata)]))].filter((id): id is string => Boolean(id && uuid.test(id)));
  // By groups of 100 ids (the address of a request stays short), side by side.
  const groups = Array.from({ length: Math.ceil(named.length / 100) }, (_, i) => named.slice(i * 100, i * 100 + 100));
  const team = (await Promise.all(groups.map((ids) => supabase.rpc("platform_team").in("user_id", ids).then((r) => r.data ?? [])))).flat();
  const people = new Map(team.map((m) => [m.user_id, m.full_name || m.email]));
  return (
    <PageContainer>
      <PageHeader title={tp("auditTitle")} description={tp("auditDescription")} />
      {events.length === 0 ? (
        <EmptyState icon={<ScrollTextIcon />} title={t("emptyTitle")} />
      ) : (
        <Card className="divide-y overflow-hidden">
          {events.map((e) => {
            const d = describeEvent(e, { people });
            const actor = e.actor_id ? (people.get(e.actor_id) ?? tp("auditFormerMember")) : t("system");
            return (
              <div key={e.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand/60" />
                <p className="min-w-0 flex-1">
                  <span className="font-medium">{actor}</span> <span className="text-muted-foreground">{t(`actions.${d.key}`, d.values)}</span>
                  {e.target_id ? <span className="ml-2 font-mono text-xs text-muted-foreground">{e.target_id.slice(0, 8)}</span> : null}
                </p>
                <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={e.created_at}>
                  {format.dateTime(new Date(e.created_at), { dateStyle: "medium", timeStyle: "short" })}
                </time>
              </div>
            );
          })}
        </Card>
      )}
    </PageContainer>
  );
}
