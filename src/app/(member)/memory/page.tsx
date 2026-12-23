import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { BriefcaseIcon, BuildingIcon, ChevronRightIcon, FolderKanbanIcon, HistoryIcon, LockIcon, UsersIcon } from "lucide-react";
import { requireMember } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { PageContainer } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { listMemorySpaces, projectsAvailable, type SpaceSummary } from "@/modules/memory/server/queries";
import { consciousnessOverview, memoryControlCenter } from "@/modules/memory/server/knowledge";
import { decisionsFor } from "@/modules/memory/decisions";
import { memoryLabel } from "@/modules/memory/labels";
import { NewProjectButton } from "@/modules/memory/ui/new-project";
import { MyAccessRequests } from "@/modules/memory/ui/consciousness-queues";
import { Conscience } from "@/modules/memory/ui/conscience/conscience";
import { MemoryLinks, type MemoryLink } from "@/modules/memory/ui/conscience/client-memories";
import { ConsciencePageMenu } from "@/modules/memory/ui/conscience/page-menu";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("memory");
  return { title: t("title") };
}

const FILING_ORDER = { company: 0, team: 1, client: 2, project: 3 } as const;

/**
 * Conscience, the memory you talk to (docs/CONSCIOUSNESS.md §11). What it knows, in one sentence of real counts;
 * one box to find, add, correct or forget; the one question it has for this person; then the memories themselves,
 * folded. What governs it (health, rights, learning, log) is behind "⋯".
 */
export default async function MemoryPage() {
  const ctx = await requireMember();
  const readable = listMemorySpaces(ctx);
  const [t, tHub, tMemory, tWords, format, spaces, overview, projectsReady, health] = await Promise.all([
    getTranslations("consciousness.assistant"),
    getTranslations("consciousness.hub"),
    getTranslations("memory"),
    getTranslations("consciousness"),
    getFormatter(),
    readable,
    consciousnessOverview(ctx, readable),
    projectsAvailable(),
    // Consciousness 2.0: health per level, what needs a person, last maintenance (null before the migration).
    memoryControlCenter(ctx, readable),
  ]);
  // Relative dates count from this request (an explicit "now": no environment fallback).
  const now = new Date();
  const open = spaces.filter((s) => !s.clientArchived);
  const company = spaces.find((s) => s.kind === "company");
  const teams = spaces.filter((s) => s.kind === "team");
  const clients = open.filter((s) => s.kind === "client");
  const projects = open.filter((s) => s.kind === "project");
  const governance = hasScope(ctx.active, "permissions") || hasScope(ctx.active, "models");
  const notes = health?.levels.find((l) => l.level === "personal")?.facts ?? 0;
  const { facts, documents, learnedThisWeek, tidied } = overview.stats;
  const empty = facts + documents === 0;

  const decisions = decisionsFor({ attention: health?.attention ?? [], proposals: overview.proposals, access: overview.toDecide });
  const flagged = (health?.levels ?? []).reduce((n, l) => n + l.contradictions + l.duplicates + l.stale, 0);
  const destinations = open
    .filter((s) => s.canWrite)
    .sort((a, b) => FILING_ORDER[a.kind] - FILING_ORDER[b.kind])
    .map((s) => ({ spaceId: s.spaceId, kind: s.kind, name: s.clientName }));
  // Questions it can answer now: from what this person's memories really hold.
  const best = clients.filter((s) => s.entryCount > 0).sort((a, b) => b.entryCount - a.entryCount)[0];
  const suggestions = [
    ...(best?.clientName ? [t("try.client", { client: best.clientName })] : []),
    ...(learnedThisWeek > 0 ? [t("try.week")] : empty ? [] : [t("try.due")]),
    ...(destinations.length ? [t("try.remember")] : []),
  ];
  const link = (s: SpaceSummary): MemoryLink => ({ spaceId: s.spaceId, name: s.clientName ?? "", items: s.entryCount + s.documentCount, readOnly: !s.canWrite, restricted: s.blockedProviders.length > 0 });
  const items = (list: SpaceSummary[]) => tHub("items", { count: list.reduce((n, s) => n + s.entryCount + s.documentCount, 0) });
  const one = (s: SpaceSummary) => (s.canWrite ? items([s]) : `${tMemory("readOnly")} · ${items([s])}`);

  return (
    <PageContainer className="max-w-3xl space-y-8">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{tMemory("title")}</h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground" data-testid="conscience-knows">
            {empty
              ? t("knowsNothing", { company: ctx.active.companyName })
              : [t("knows", { facts, documents, company: ctx.active.companyName }), t("week", { count: learnedThisWeek }), ...(tidied > 0 ? [t("tidied", { count: tidied })] : [])].join(" ")}
          </p>
        </div>
        <ConsciencePageMenu health={health} governance={governance} now={now.toISOString()} />
      </header>

      <Conscience suggestions={suggestions} destinations={destinations} decisions={decisions} more={Math.max(0, flagged - (health?.attention.length ?? 0))} />

      <section aria-labelledby="conscience-memories" className="space-y-3">
        <h2 id="conscience-memories" className="text-sm font-medium">
          {tHub("memories")}
        </h2>
        <Card className="divide-y overflow-hidden" data-testid="conscience-memories">
          {company ? <MemoryRow href={`/memory/${company.spaceId}`} icon={<BuildingIcon />} title={tMemory("companyMemory")} note={one(company)} /> : null}
          {teams.map((s) => (
            <MemoryRow key={s.spaceId} href={`/memory/${s.spaceId}`} icon={<UsersIcon />} title={memoryLabel("team", s.clientName, tMemory)} note={one(s)} />
          ))}
          {clients.length > 0 ? (
            <Fold icon={<BriefcaseIcon />} title={tHub("clients", { count: clients.length })} note={items(clients)} testId="conscience-clients">
              <MemoryLinks memories={clients.map(link)} searchLabel={tHub("searchClient")} />
            </Fold>
          ) : null}
          {projectsReady ? (
            <Fold icon={<FolderKanbanIcon />} title={tHub("projects", { count: projects.length })} note={projects.length ? items(projects) : ""} testId="conscience-projects">
              {projects.length ? <MemoryLinks memories={projects.map(link)} searchLabel={tHub("searchProject")} /> : <p className="px-5 pb-1 pl-12 text-[13px] text-muted-foreground">{tMemory("noProjects")}</p>}
              <div className="px-5 pb-3 pl-9">
                <NewProjectButton clients={clients.map((c) => ({ id: c.clientId!, name: c.clientName ?? "" }))} />
              </div>
            </Fold>
          ) : null}
          <MemoryRow href="/profile#personal-memory" icon={<LockIcon />} title={tHub("aboutYou")} note={tHub("items", { count: notes })} />
          {overview.activity.length > 0 ? (
            <Fold icon={<HistoryIcon />} title={tHub("activity")} note="" testId="conscience-activity">
              <ul className="space-y-3 px-5 pb-4 pl-12">
                {overview.activity.map((a) => (
                  <li key={a.id} className="text-[14px] leading-snug">
                    <Link href={`/memory/${a.where.spaceId}#entry-${a.id}`} className="underline-offset-4 hover:underline">
                      <span className={a.status === "superseded" ? "text-muted-foreground line-through" : undefined}>{a.title}</span>
                    </Link>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {memoryLabel(a.where.kind, a.where.clientName, tWords)} · {tHub(`origin.${a.sourceType as "auto"}`)} · {format.relativeTime(new Date(Math.min(Date.parse(a.at), now.getTime())), now)}
                    </span>
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}
        </Card>
      </section>

      {overview.mine.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">{tHub("myRequests")}</h2>
          <MyAccessRequests requests={overview.mine} />
        </section>
      ) : null}
    </PageContainer>
  );
}

const ROW = "flex w-full items-center gap-3 px-5 py-3.5 text-[14px] transition-colors hover:bg-accent [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

/** One memory that opens its page. */
function MemoryRow({ href, icon, title, note }: { href: string; icon: React.ReactNode; title: string; note: string }) {
  return (
    <Link href={href} className={ROW}>
      {icon}
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{note}</span>
      <ChevronRightIcon />
    </Link>
  );
}

/** Several memories (or the latest facts) folded into one line, opened in place. */
function Fold({ icon, title, note, testId, children }: { icon: React.ReactNode; title: string; note: string; testId: string; children: React.ReactNode }) {
  return (
    <details className="group" data-testid={testId}>
      <summary className={`${ROW} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
        {icon}
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{note}</span>
        <ChevronRightIcon className="transition-transform group-open:rotate-90" />
      </summary>
      {children}
    </details>
  );
}
