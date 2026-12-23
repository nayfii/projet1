import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { memoryLabel } from "@/modules/memory/labels";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowLeftIcon, CpuIcon, HistoryIcon } from "lucide-react";
import { requireMember } from "@/lib/auth/guards";
import { PageContainer, PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { listDocuments, listEntries, listMemorySpaces, listSuggestions, MEMORY_LIST_LIMIT, memoryTotals } from "@/modules/memory/server/queries";
import { MemorySpaceView, RestoreExpiredButton } from "@/modules/memory/ui/memory-space-view";
import { hasScope } from "@/lib/auth/context";
import { listFactHistory } from "@/modules/memory/server/knowledge";
import { Fold } from "@/modules/memory/ui/conscience/fold";
import { ProviderPolicy } from "@/modules/memory/ui/provider-policy";
import { readableConnections } from "@/modules/integrations/server/queries";
import { after } from "next/server";
import { recoverStuckDocuments } from "@/modules/lifecycle/server/maintenance";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memory");
  return { title: t("title") };
}

export default async function MemorySpacePage({ params }: PageProps<"/memory/[spaceId]">) {
  const ctx = await requireMember();
  const { spaceId } = await params;
  const t = await getTranslations("memory");
  // Only memories the user can read are listed: anything else is a 404 that does not confirm it exists.
  const space = (await listMemorySpaces(ctx)).find((s) => s.spaceId === spaceId);
  if (!space) notFound();
  const [entries, documents, suggestions, history] = await Promise.all([listEntries(spaceId), listDocuments(spaceId), listSuggestions(spaceId), listFactHistory(spaceId)]);
  // A document whose reading was interrupted is read again (our clock does it too; this does not wait for it).
  if (documents.some((d) => d.readingAbandoned)) {
    after(() => recoverStuckDocuments({ spaceId }).catch(() => undefined));
  }
  // A list that reached its limit says how many there are in all.
  const full = { entries: entries.length >= MEMORY_LIST_LIMIT, documents: documents.length >= MEMORY_LIST_LIMIT };
  const totals = full.entries || full.documents ? await memoryTotals(spaceId, full) : null;
  const [tc, format] = await Promise.all([getTranslations("consciousness"), getFormatter()]);
  const governs = hasScope(ctx.active, "permissions");
  const label = space.kind === "client" ? t("clientMemoryNamed", { client: space.clientName ?? "" }) : memoryLabel(space.kind, space.clientName, t);
  const body = { company: t("companyMemoryBody"), client: t("clientMemoryBody"), team: t("teamMemoryBody"), project: t("projectMemoryBody") }[space.kind];

  return (
    <PageContainer className="max-w-3xl">
      <Link href="/memory" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" />
        {t("title")}
      </Link>
      <PageHeader
        title={label}
        description={body}
        actions={!space.canWrite ? <Badge variant="outline">{t("readOnly")}</Badge> : null}
      />
      <MemorySpaceView
        space={{ spaceId, kind: space.kind, canWrite: space.canWrite, label }}
        entries={entries}
        documents={documents}
        suggestions={suggestions}
        totals={totals}
        appConnections={space.canWrite ? await readableConnections(ctx) : []}
      />
      {history.length > 0 || governs ? (
        <Card className="mt-8 divide-y overflow-hidden">
          {governs ? (
            <Fold icon={<CpuIcon />} title={tc("providers.title")} note={space.blockedProviders.length === 0 ? tc("providers.all") : tc("providers.without", { count: space.blockedProviders.length })} testId="provider-policy">
              <ProviderPolicy spaceId={spaceId} blocked={space.blockedProviders} />
            </Fold>
          ) : null}
          {history.length > 0 ? (
            <Fold icon={<HistoryIcon />} title={tc("historyLabel")} note={String(history.length)} testId="fact-history">
              <ul className="space-y-3 px-5 pt-1 pb-5 pl-12">
                {history.map((h) => (
                  <li key={h.id} className="text-[14px] leading-snug">
                    <span className="text-muted-foreground line-through decoration-foreground/25">{h.before}</span>
                    {h.after ? <span className="mt-0.5 block">{h.after}</span> : null}
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {[h.expired ? tc("expiredSince") : null, format.dateTime(new Date(h.at), { dateStyle: "medium" })].filter(Boolean).join(" · ")}
                      {h.expired && space.canWrite ? <RestoreExpiredButton entryId={h.id} /> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}
        </Card>
      ) : null}
    </PageContainer>
  );
}
