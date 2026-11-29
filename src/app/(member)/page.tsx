import { Suspense } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowRightIcon, BriefcaseIcon, CalendarIcon, CheckIcon, CircleAlertIcon, DownloadIcon, FileTextIcon, HistoryIcon, KeyRoundIcon, ListChecksIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { requireMember, type MemberContext } from "@/lib/auth/guards";
import { hasScope } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasImported } from "@/modules/knowledge-import/server/queries";
import { AppsBriefingCard } from "@/modules/home/ui/apps-briefing";
import { recentConversations } from "@/modules/conversations/server/queries";
import { listClientsLite } from "@/modules/clients/server/queries";
import { AttentionSection, BriefingLine, ContinueSection, HomeCard, RowsSkeleton, ShortcutsSection, TodaySection } from "@/modules/home/ui/sections";

/** The setup checklist (CLAUDE.md §11): what onboarding no longer asks, done when the company has it. */
async function setupCounts(ctx: MemberContext) {
  const supabase = await createClient();
  const companyId = ctx.active.companyId;
  const [members, invitations, documents, clients] = await Promise.all([
    supabase.from("company_members").select("user_id", { count: "exact", head: true }).eq("company_id", companyId).eq("status", "active"),
    supabase.from("invitations").select("id", { count: "exact", head: true }).eq("company_id", companyId).is("accepted_at", null).is("revoked_at", null),
    supabase.from("documents").select("id", { count: "exact", head: true }).eq("company_id", companyId),
    supabase.from("clients").select("id", { count: "exact", head: true }).eq("company_id", companyId).is("archived_at", null),
  ]);
  return { team: (members.count ?? 0) > 1 || (invitations.count ?? 0) > 0, documents: (documents.count ?? 0) > 0, clients: (clients.count ?? 0) > 0 };
}

/**
 * The home page (Mission 26): a calm daily view. The greeting and the setup steps come at once; then, each
 * streamed on its own so the page never waits for its slowest part: "Aujourd'hui" (what is mine to do, from
 * every source), "À regarder" (what is broken or close to a limit), "Reprendre" (recent work), "Agenda et
 * e-mails" (from the person's own connected apps, or why not yet) and shortcuts. Everything is read with the
 * person's own session; no model is called when the page opens.
 */
export default async function HomePage() {
  const ctx = await requireMember();
  const [t, tPassword, tImport, format] = await Promise.all([getTranslations("home"), getTranslations("password"), getTranslations("knowledgeImport"), getFormatter()]);
  const canSetUp = hasScope(ctx.active, "company");
  const [counts, imported] = await Promise.all([
    canSetUp ? setupCounts(ctx) : Promise.resolve(null),
    hasImported(ctx),
    // The member layout's own reads (the same requests, React cache): the sections below start theirs once the
    // frame's are done, so the frame is sent without waiting behind them (PERFORMANCE_BASELINE §7.13).
    recentConversations(ctx.active.companyId, ctx.user.id),
    listClientsLite(ctx.active.companyId),
  ]);
  const firstName = ctx.profile.fullName?.split(" ")[0];
  const setupPending = canSetUp && !ctx.active.onboardingCompletedAt;
  const checklist = counts
    ? ([
        { key: "invite", icon: UsersIcon, done: counts.team },
        { key: "client", icon: BriefcaseIcon, done: counts.clients },
        { key: "document", icon: FileTextIcon, done: counts.documents },
      ] as const)
    : [];
  const showChecklist = checklist.some((item) => !item.done);

  return (
    <PageContainer className="max-w-5xl">
      <div className="space-y-1 pb-8 pt-4 sm:pt-8">
        <p className="text-[13px] text-muted-foreground first-letter:uppercase" data-testid="home-date">
          {format.dateTime(new Date(), { weekday: "long", day: "numeric", month: "long" })}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{firstName ? t("greetingNamed", { name: firstName }) : t("greeting")}</h1>
        <Suspense
          fallback={
            <p className="text-muted-foreground">
              <Skeleton className="motion-fade-late inline-block h-4 w-72 max-w-full align-middle" />
            </p>
          }
        >
          <BriefingLine ctx={ctx} />
        </Suspense>
      </div>

      {setupPending ? (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border bg-brand-soft/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">{t("finishSetup")}</p>
          <Button asChild size="sm" variant="brand">
            <Link href="/onboarding?step=company">
              {t("finishSetupCta")}
              <ArrowRightIcon />
            </Link>
          </Button>
        </div>
      ) : null}

      {!ctx.profile.passwordSetAt ? (
        <div className="mb-6 flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="password-reminder">
          <p className="flex items-center gap-2 text-sm">
            <KeyRoundIcon className="size-4 shrink-0 text-brand" />
            {tPassword("reminder")}
          </p>
          <Button asChild size="sm" variant="outline">
            <Link href="/profile#password">{tPassword("reminderCta")}</Link>
          </Button>
        </div>
      ) : null}

      {showChecklist ? (
        <section aria-labelledby="setup" className="mb-6" data-testid="setup-checklist">
          <h2 id="setup" className="mb-3 text-[13px] font-medium text-muted-foreground">
            {t("setupTitle", { done: checklist.filter((i) => i.done).length, total: checklist.length })}
          </h2>
          <ol className="motion-stagger grid gap-2 sm:grid-cols-3">
            {checklist.map(({ key, icon: Icon, done }) => (
              <li key={key}>
                {done ? (
                  <div className="flex h-full items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
                    <span className="flex size-7 items-center justify-center rounded-full bg-success-soft text-success">
                      <CheckIcon className="size-4" />
                    </span>
                    <span className="line-through decoration-muted-foreground/40">{t(`setup.${key}`)}</span>
                  </div>
                ) : (
                  <Link href={`/onboarding?step=${key}`} className={cn("motion-lift group flex h-full items-center gap-3 glass-standard rounded-xl border px-4 py-3 text-sm")}>
                    <span className="flex size-7 items-center justify-center rounded-full bg-brand-soft text-brand">
                      <Icon className="size-4" />
                    </span>
                    <span className="flex-1 font-medium">{t(`setup.${key}`)}</span>
                    <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {/* Until the person has imported once: bring what their former AI tools knew (CLAUDE.md §12). */}
      {!imported ? (
        <Link href="/memory/import" className="motion-lift group mb-6 flex items-center gap-4 glass-standard rounded-xl border px-4 py-3.5" data-testid="home-import">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <DownloadIcon className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{tImport("homeTitle")}</span>
            <span className="block text-[13px] text-muted-foreground">{tImport("homeBody")}</span>
          </span>
          <span className="hidden text-[13px] font-medium sm:block">{tImport("homeAction")}</span>
          <ArrowRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </Link>
      ) : null}

      {/* Two columns from a laptop's width, one on a phone. They rise in turn without fading (they may hold the
          page's largest text, docs/MOTION.md principle 6); each card's content streams in on its own. */}
      <div className="motion-stagger motion-stagger-rise grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <HomeCard id="home-today-title" title={t("today.title")} icon={<ListChecksIcon />}>
            <Suspense fallback={<RowsSkeleton rows={4} />}>
              <TodaySection ctx={ctx} />
            </Suspense>
          </HomeCard>
          <HomeCard id="home-continue-title" title={t("continue.title")} icon={<HistoryIcon />}>
            <Suspense fallback={<RowsSkeleton rows={4} />}>
              <ContinueSection ctx={ctx} />
            </Suspense>
          </HomeCard>
        </div>
        <div className="min-w-0 space-y-4">
          <HomeCard id="home-attention-title" title={t("attention.title")} icon={<CircleAlertIcon />}>
            <Suspense fallback={<RowsSkeleton rows={2} />}>
              <AttentionSection ctx={ctx} />
            </Suspense>
          </HomeCard>
          <HomeCard id="home-apps-title" title={t("apps.title")} icon={<CalendarIcon />}>
            <AppsBriefingCard />
          </HomeCard>
          <HomeCard id="home-shortcuts-title" title={t("shortcuts.title")} icon={<SparklesIcon />}>
            <Suspense fallback={<RowsSkeleton rows={3} />}>
              <ShortcutsSection ctx={ctx} />
            </Suspense>
          </HomeCard>
        </div>
      </div>
    </PageContainer>
  );
}
