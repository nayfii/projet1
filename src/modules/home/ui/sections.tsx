import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  ArrowRightIcon,
  BrainIcon,
  BriefcaseIcon,
  CalendarIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleDotIcon,
  CodeIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  LayoutGridIcon,
  MailIcon,
  MessageSquareIcon,
  MicIcon,
  PresentationIcon,
  SettingsIcon,
  SparklesIcon,
  StarIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import type { MemberContext } from "@/lib/auth/guards";
import { hasScope, isCompanyAdmin } from "@/lib/auth/context";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { PROVIDERS, isProviderId } from "@/modules/integrations/providers";
import { appsBriefing, type AppsBriefing } from "@/modules/integrations/server/briefing";
import { favoriteApps } from "@/modules/agents/server/queries";
import { agentText, type DynamicT } from "@/modules/agents/labels";
import { briefingCounts, dayOf, type ContinueItem } from "../rules";
import { loadAttention, loadContinue, loadToday } from "../server/daily";
import { TodayList, type PluginLabel } from "./today-list";

/**
 * The home page's sections (Mission 26). Server components: each reads its own data (`server/daily.ts`) and is
 * streamed by the page in its own Suspense boundary, so the page never waits for its slowest part. Their
 * frames (`HomeCard`) rise with their column once; what is inside replaces its skeleton (which only shows after
 * 150 ms) without a fade: any of these texts can be the page's largest (measured: the briefing line, the
 * Agenda's sentence), and a fade on it delays LCP (docs/MOTION.md principle 6). A tick, an added to-do or a
 * refresh keeps the same elements, so nothing replays.
 */

export function HomeCard({ id, title, icon, action, children, className, testId }: { id: string; title: string; icon: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; testId?: string }) {
  return (
    <section aria-labelledby={id} className={cn("rounded-2xl border bg-card", className)} data-testid={testId}>
      <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
        <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold tracking-tight [&_svg]:size-4 [&_svg]:text-muted-foreground">
          {icon}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A section's shape while it is read (the same rows' height: nothing moves when it arrives). */
export function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="motion-fade-late space-y-3 px-5 pb-5 pt-1" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-4 rounded" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Briefing line ───────────────────────────────────────────────────────────

/** One sentence under the greeting, counted from the lists themselves (no model): always true, never invented. */
export async function BriefingLine({ ctx }: { ctx: MemberContext }) {
  const t = await getTranslations("home.briefing");
  const [items, attention] = await Promise.all([loadToday(ctx), loadAttention(ctx)]);
  const c = briefingCounts(items, attention.length, new Date());
  const parts = [
    c.todo ? t("todo", { count: c.todo }) : null,
    c.late ? t("late", { count: c.late }) : null,
    c.waiting ? t("waiting", { count: c.waiting }) : null,
    c.attention ? t("attention", { count: c.attention }) : null,
  ].filter(Boolean);
  return (
    <p className="text-muted-foreground" data-testid="home-briefing">
      {parts.length ? t("line", { parts: parts.join(" · ") }) : t("calm")}
    </p>
  );
}

// ─── Aujourd'hui ─────────────────────────────────────────────────────────────

export async function TodaySection({ ctx }: { ctx: MemberContext }) {
  const [items, tIntegrations] = await Promise.all([loadToday(ctx), getTranslations("integrations")]);
  const pluginLabels: Record<string, PluginLabel> = {};
  for (const item of items) {
    if (item.kind !== "plugin") continue;
    const key = `capability.${item.capability.replace(/\./g, "_")}`;
    pluginLabels[item.id] = {
      what: tIntegrations.has(key as "capability.gmail_send") ? tIntegrations(key as "capability.gmail_send") : item.capability,
      app: isProviderId(item.provider) ? PROVIDERS[item.provider].name : item.provider,
    };
  }
  const now = new Date();
  return <TodayList items={items} today={dayOf(now)} now={now.toISOString()} pluginLabels={pluginLabels} />;
}

// ─── À regarder ──────────────────────────────────────────────────────────────

export async function AttentionSection({ ctx }: { ctx: MemberContext }) {
  const [items, t, tQuota, tAdmin, tRunError, format] = await Promise.all([
    loadAttention(ctx),
    getTranslations("home.attention"),
    getTranslations("quota"),
    getTranslations("adminOverview"),
    getTranslations("workflows.runError"),
    getFormatter(),
  ]);
  if (items.length === 0) {
    return (
      <p className="flex items-center gap-2 px-5 pb-5 pt-1 text-[13px] text-muted-foreground" data-testid="home-attention-none">
        <CheckCircle2Icon className="size-4 shrink-0 text-success" />
        {t("none")}
      </p>
    );
  }
  const sentence = (item: (typeof items)[number]) => {
    if ("todo" in item) return tAdmin(item.todo.text as "todo.tools", { ...item.todo.values, ...(item.todo.names ? { names: format.list(item.todo.names) } : {}) });
    const values = { ...item.values };
    if (typeof values.provider === "string" && isProviderId(values.provider)) values.provider = PROVIDERS[values.provider].name;
    if (item.text === "workflowFailed") {
      const reason = String(values.reason ?? "");
      values.reason = reason && tRunError.has(reason as "timeout") ? tRunError(reason as "timeout") : t("unknownReason");
    }
    if (item.text.startsWith("quota.")) return tQuota(item.text.slice("quota.".length) as "warningUser", values);
    return t(`items.${item.text}` as "items.documentFailed", values);
  };
  return (
    <ul className="px-2 pb-2" data-testid="home-attention">
      {items.map((item) => {
        const body = (
          <>
            {item.tone === "warning" ? <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" /> : <CircleDotIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 text-[13px] leading-snug">{sentence(item)}</span>
            {item.href ? <ArrowRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" /> : null}
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <Link href={item.href} className="group flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-accent/50">
                {body}
              </Link>
            ) : (
              <div className="flex items-start gap-3 px-3 py-2.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ─── Reprendre ───────────────────────────────────────────────────────────────

const ARTIFACT_ICON: Record<string, typeof FileTextIcon> = { document: FileTextIcon, sheet: FileSpreadsheetIcon, slides: PresentationIcon, code: CodeIcon, html: LayoutGridIcon };

function continueHref(item: ContinueItem): string {
  switch (item.kind) {
    case "conversation":
      return `/chat/${item.id}`;
    case "meeting":
      return `/meetings/${item.id}`;
    case "document":
      return `/memory/documents/${item.id}`;
    case "artifact":
      return `/chat/${item.conversationId}`;
  }
}

export async function ContinueSection({ ctx }: { ctx: MemberContext }) {
  const [{ items, clients }, t, format] = await Promise.all([loadContinue(ctx), getTranslations("home.continue"), getFormatter()]);
  if (items.length === 0 && clients.length === 0) {
    return (
      <div className="px-5 pb-5 pt-1" data-testid="home-continue-empty">
        <p className="text-sm font-medium">{t("emptyTitle")}</p>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("emptyBody")}</p>
      </div>
    );
  }
  const now = new Date();
  return (
    <div className="pb-3" data-testid="home-continue">
      {items.length ? (
        <ul className="px-2">
          {items.map((item) => {
            const Icon = item.kind === "conversation" ? (item.shared ? UsersIcon : MessageSquareIcon) : item.kind === "meeting" ? MicIcon : item.kind === "document" ? FileTextIcon : (ARTIFACT_ICON[item.artifactKind] ?? FileTextIcon);
            const title = item.kind === "conversation" ? item.title || t("untitled") : item.kind === "artifact" ? item.title || t(`artifactKind.${item.artifactKind}` as "artifactKind.document") : item.title;
            const meta = [
              t(`kind.${item.kind}`),
              item.kind === "conversation" && item.clientName ? item.clientName : null,
              format.relativeTime(new Date(Math.min(Date.parse(item.at), now.getTime())), now),
            ].filter(Boolean);
            return (
              <li key={`${item.kind}:${item.id}`}>
                <Link href={continueHref(item)} className="group flex items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-accent/50" data-kind={item.kind}>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{meta.join(" · ")}</span>
                  </span>
                  <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {clients.length ? (
        <div className={cn("px-5", items.length && "mt-3 border-t pt-3")}>
          <p className="mb-2 text-xs text-muted-foreground">{t("clients")}</p>
          <ul className="flex flex-wrap gap-1.5" data-testid="home-clients">
            {clients.map((c) => (
              <li key={c.id}>
                <Link href={`/clients/${c.id}`} className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] transition-colors hover:bg-accent/60">
                  <BriefcaseIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{c.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ─── Agenda et e-mails ───────────────────────────────────────────────────────

export async function AppsBriefingSection({ ctx }: { ctx: MemberContext }) {
  const [briefing, t, format] = await Promise.all([appsBriefing(ctx), getTranslations("home.apps"), getFormatter()]);
  const block = (kind: "calendar" | "email", state: AppsBriefing) => {
    const Icon = kind === "calendar" ? CalendarIcon : MailIcon;
    const app = state.state === "ok" || state.state === "error" ? PROVIDERS[state.provider].name : "";
    return (
      <div key={kind} className="px-5 py-2" data-testid={`home-apps-${kind}`} data-state={state.state}>
        <p className="mb-1 flex items-center gap-2 text-[13px] font-medium">
          <Icon className="size-3.5 text-muted-foreground" />
          {t(`${kind}.title`)}
        </p>
        {state.state === "ok" ? (
          state.items.length ? (
            <ul className="space-y-1">
              {state.items.map((e) => {
                const when = e.at && !Number.isNaN(Date.parse(e.at)) ? format.dateTime(new Date(e.at), kind === "calendar" ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" }) : null;
                const line = (
                  <>
                    <span className="block truncate">{e.title || t("noTitle")}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[when, e.meta].filter(Boolean).join(" · ")}</span>
                  </>
                );
                return (
                  <li key={e.id} className="text-[13px]">
                    {e.link ? (
                      <a href={e.link} target="_blank" rel="noreferrer" className="block rounded-md hover:underline">
                        {line}
                      </a>
                    ) : (
                      line
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t(`${kind}.empty`, { app })}</p>
          )
        ) : state.state === "error" ? (
          <p className="text-xs text-muted-foreground">
            {t(state.reason === "expired" ? "expired" : "unreachable", { app })}{" "}
            <Link href="/integrations" className="font-medium text-foreground underline-offset-4 hover:underline">
              {t("plugins")}
            </Link>
          </p>
        ) : state.state === "not_connected" ? (
          <p className="text-xs text-muted-foreground">
            {t(`${kind}.connect`)}{" "}
            <Link href="/integrations" className="font-medium text-foreground underline-offset-4 hover:underline">
              {t("plugins")}
            </Link>
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{t(`${kind}.unavailable`)}</p>
        )}
      </div>
    );
  };
  return <div className="pb-3">{[block("calendar", briefing.calendar), block("email", briefing.email)]}</div>;
}

// ─── Raccourcis ──────────────────────────────────────────────────────────────

export async function ShortcutsSection({ ctx }: { ctx: MemberContext }) {
  const [t, tHome, tTools, favorites] = await Promise.all([getTranslations("home.shortcuts"), getTranslations("home"), getTranslations("tools"), favoriteApps(ctx, 4).catch(() => [])]);
  const role = ctx.active.role;
  // What a person of this role does most (each one a page they may open).
  const links = [
    { href: "/chat", icon: MessageSquareIcon, label: tHome("askTitle") },
    { href: "/meetings", icon: MicIcon, label: t("meeting") },
    { href: "/memory", icon: BrainIcon, label: tHome("memoryTitle") },
    { href: "/clients", icon: BriefcaseIcon, label: role === "manager" ? t("clientAccess") : tHome("clientsTitle") },
    { href: "/apps", icon: LayoutGridIcon, label: tHome("libraryTitle") },
    ...(hasScope(ctx.active, "members") ? [{ href: "/admin/members", icon: UserPlusIcon, label: t("invite") }] : []),
    ...(isCompanyAdmin(ctx.active) ? [{ href: "/admin", icon: SettingsIcon, label: t("admin") }] : []),
  ];
  return (
    <div className="pb-4" data-testid="home-shortcuts">
      {/* Full labels, one per row in the side column (two per row where a phone or tablet leaves the room). */}
      <ul className="grid gap-0.5 px-2 sm:grid-cols-2 lg:grid-cols-1">
        {links.map(({ href, icon: Icon, label }) => (
          <li key={href}>
            <Link href={href} className="group flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] transition-colors hover:bg-accent/50">
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{label}</span>
              <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-3 px-5">
        <p className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <StarIcon className="size-3" />
          {t("favorites")}
        </p>
        {favorites.length ? (
          <ul className="space-y-0.5" data-testid="home-favorites">
            {favorites.map((a) => (
              <li key={a.id}>
                <Link href={`/apps/${a.id}`} className="flex items-center gap-2 rounded-lg px-1 py-1 text-[13px] hover:underline">
                  <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{agentText(a, tTools as unknown as DynamicT).name}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("noFavorites")}{" "}
            <Link href="/apps" className="font-medium text-foreground underline-offset-4 hover:underline">
              {tHome("libraryTitle")}
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
