import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  ArrowUpRightIcon,
  BuildingIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  MonitorCheckIcon,
  RocketIcon,
  UserPlusIcon,
  WrenchIcon,
} from "lucide-react";
import { requirePlatformAdmin } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { publicEnv } from "@/lib/public-env";
import { releaseConfig } from "@/lib/env";
import { APP_VERSION } from "@/lib/version";
import { cn } from "@/lib/utils";
import { checkOutcome } from "@/modules/platform/releases";
import { PageContainer } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { providersWithKeys } from "@/modules/providers/server/registry";
import { PROVIDER_BRANDS, PROVIDER_IDS } from "@/modules/providers/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("platformNav");
  return { title: t("home") };
}

type Dashboard = {
  companies: { active: number; suspended: number; new_this_month: number };
  people: { seats: number; active_today: number; active_7d: number };
  today: { requests: number; errors: number; credits: number; cost_usd: number };
  month: { requests: number; credits: number; cost_usd: number };
  revenue_month: Record<string, number>;
  near_quota: number;
  usd_to_eur: number | null;
};

/** The tools we use every day, one click away (they open in a new tab). */
function externalTools(): { key: string; name: string; href: string; color: string }[] {
  const projectRef = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(publicEnv.supabaseUrl)?.[1];
  const repo = releaseConfig().repository;
  return [
    { key: "vercel", name: "Vercel", href: "https://vercel.com/dashboard", color: "bg-foreground text-background" },
    { key: "supabase", name: "Supabase", href: projectRef ? `https://supabase.com/dashboard/project/${projectRef}` : "https://supabase.com/dashboard", color: "bg-muted text-foreground" },
    { key: "github", name: "GitHub", href: `https://github.com/${repo}`, color: "bg-foreground/10 text-foreground" },
    { key: "openai", name: "OpenAI", href: "https://platform.openai.com/usage", color: "bg-[var(--pastel-mint)]/20 text-[var(--pastel-mint-ink)]" },
    { key: "anthropic", name: "Anthropic", href: "https://platform.claude.com", color: "bg-[var(--pastel-peach)]/20 text-[var(--pastel-peach-ink)]" },
    { key: "aistudio", name: "AI Studio", href: "https://aistudio.google.com", color: "bg-[var(--pastel-sky)]/20 text-[var(--pastel-sky-ink)]" },
    { key: "googlecloud", name: "Google Cloud", href: "https://console.cloud.google.com/billing", color: "bg-muted text-foreground" },
    { key: "hostinger", name: "Hostinger", href: "https://hpanel.hostinger.com", color: "bg-muted text-foreground" },
    { key: "workspace", name: "Google Workspace", href: "https://admin.google.com", color: "bg-muted text-foreground" },
    { key: "gmail", name: "Gmail", href: "https://mail.google.com", color: "bg-muted text-foreground" },
  ];
}

/** Our console's home: the numbers to check every morning, what needs attention, and shortcuts. */
export default async function PlatformHomePage() {
  const ctx = await requirePlatformAdmin();
  const t = await getTranslations("platformHome");
  const format = await getFormatter();
  const supabase = await createClient();
  const [{ data }, { data: lastCheck }] = await Promise.all([
    supabase.rpc("platform_dashboard", { p_tz: "Europe/Paris" }),
    supabase.from("platform_check_runs").select("status, version, finished_at, results").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const d = (data ?? null) as Dashboard | null;
  const rate = d?.usd_to_eur ?? null;
  const eur = (usd: number) => (rate ? usd * rate : null);
  const moneyFormat = (value: number, currency = "EUR") => ({ style: "currency", currency, maximumFractionDigits: value < 100 ? 2 : 0 }) as const;
  const money = (value: number | null, currency = "EUR") => (value === null ? "—" : format.number(value, moneyFormat(value, currency)));
  // The key figures roll to their new value when they change (the page refreshes, a launch ends).
  const live = (value: number | null) => (value === null ? "—" : <AnimatedNumber value={value} format={moneyFormat(value)} />);
  const count = (value: number) => <AnimatedNumber value={value} format={{ maximumFractionDigits: 0 }} />;
  const n = (v: number) => format.number(v, { maximumFractionDigits: 0 });
  const revenue = d?.revenue_month?.EUR ?? null;
  const costMonthEur = d ? eur(d.month.cost_usd) : null;
  const margin = revenue && costMonthEur !== null && revenue > 0 ? Math.round(((revenue - costMonthEur) / revenue) * 100) : null;
  const keys = providersWithKeys();
  const missingKeys = PROVIDER_IDS.filter((p) => !keys.has(p));

  const alerts = [
    ...(lastCheck?.status === "failed" ? [{ href: "/platform/preview", text: t("alertCheck", { version: lastCheck.version ?? "" }) }] : []),
    ...(missingKeys.length ? [{ href: "/platform/health", text: t("alertKeys", { names: missingKeys.map((p) => PROVIDER_BRANDS[p]).join(", ") }) }] : []),
    ...(d && d.near_quota > 0 ? [{ href: "/platform/companies", text: t("alertQuota", { count: d.near_quota }) }] : []),
    ...(d && d.today.errors > 0 ? [{ href: "/platform/health", text: t("alertErrors", { count: d.today.errors }) }] : []),
    ...(d && d.companies.suspended > 0 ? [{ href: "/platform/companies", text: t("alertSuspended", { count: d.companies.suspended }) }] : []),
  ];

  const kpis = d
    ? [
        { label: t("kpiCompanies"), value: count(d.companies.active), sub: t("kpiCompaniesSub", { count: d.companies.new_this_month }) },
        { label: t("kpiPeople"), value: count(d.people.active_today), sub: t("kpiPeopleSub", { week: n(d.people.active_7d), seats: n(d.people.seats) }) },
        { label: t("kpiRequests"), value: count(d.today.requests), sub: t("kpiRequestsSub", { month: n(d.month.requests) }) },
        { label: t("kpiCost"), value: live(costMonthEur), sub: t("kpiCostSub", { today: money(eur(d.today.cost_usd)) }) },
        { label: t("kpiRevenue"), value: live(revenue), sub: margin === null ? t("kpiRevenueNone") : t("kpiMargin", { margin }) },
      ]
    : [];

  const actions = [
    { href: "/platform/companies?new=1", icon: UserPlusIcon, label: t("goInvite") },
    { href: "/platform/releases", icon: RocketIcon, label: t("goLaunch") },
    { href: "/platform/preview", icon: MonitorCheckIcon, label: t("goPreview") },
    { href: "/platform/debug", icon: WrenchIcon, label: t("goDebug") },
    { href: "/platform/companies", icon: BuildingIcon, label: t("goCompanies") },
  ];

  return (
    <PageContainer className="max-w-6xl">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[13px] capitalize text-muted-foreground">{format.dateTime(new Date(), { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.025em]">{t("hello", { name: ctx.profile.fullName?.split(" ")[0] ?? "" })}</h1>
        </div>
        <Link href="/platform/releases" className="flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] hover:bg-accent">
          <span className="font-medium">{APP_VERSION}</span>
          {lastCheck ? (
            checkOutcome(lastCheck) === "passed" ? (
              <CircleCheckIcon className="size-4 text-success" aria-label={t("checkOk")} />
            ) : checkOutcome(lastCheck) === "unchecked" ? (
              <CircleAlertIcon className="size-4 text-warning" aria-label={t("checkNone")} />
            ) : (
              <CircleAlertIcon className="size-4 text-destructive" aria-label={t("checkKo")} />
            )
          ) : null}
        </Link>
      </header>

      <section aria-label={t("numbers")} className="motion-stagger grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="dashboard-kpis">
        {kpis.map((k) => (
          <Card liquid key={k.label} className="p-4">
            <p className="text-[12px] text-muted-foreground">{k.label}</p>
            <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{k.value}</p>
            <p className="mt-1 text-[12px] text-muted-foreground">{k.sub}</p>
          </Card>
        ))}
      </section>

      {/* Often the page's largest text: rises without fading (MOTION principle 6). */}
      <section className="motion-rise mt-4" aria-label={t("attention")}>
        {alerts.length === 0 ? (
          <p className="flex items-center gap-2 rounded-xl border px-4 py-3 text-[13px] text-muted-foreground">
            <CircleCheckIcon className="size-4 text-success" />
            {t("allGood")}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {alerts.map((a) => (
              <Link key={a.text} href={a.href} className="flex items-center gap-2 rounded-full border border-warning/40 bg-warning-soft px-3 py-1.5 text-[13px] text-warning hover:opacity-90">
                <CircleAlertIcon className="size-4" />
                {a.text}
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Shortcuts in two groups: what we do here, and the services we run Cendr on (new tab). */}
      <section className="mt-10 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" aria-label={t("deck")}>
        <Card className="p-2">
          <h2 className="px-3 pt-2.5 pb-2 text-[13px] font-medium text-muted-foreground">{t("deckActions")}</h2>
          <ul>
            {actions.map(({ href, icon: Icon, label }) => (
              <li key={href}>
                <Link href={href} className="group flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-accent">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
                  <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-2">
          <h2 className="flex items-baseline justify-between gap-3 px-3 pt-2.5 pb-2 text-[13px] font-medium text-muted-foreground">
            {t("deckServices")}
            <span className="text-[12px] font-normal">{t("deckServicesHint")}</span>
          </h2>
          <div className="grid gap-x-1 sm:grid-cols-2" data-testid="deck-tools">
            {externalTools().map((tool) => (
              <a key={tool.name} href={tool.href} target="_blank" rel="noreferrer" className="group flex items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-accent">
                <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold", tool.color)}>{tool.name.charAt(0)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{tool.name}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{t(`tools.${tool.key}` as "tools.vercel")}</span>
                </span>
                <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground opacity-40 transition-opacity group-hover:opacity-100" />
              </a>
            ))}
          </div>
        </Card>
      </section>
    </PageContainer>
  );
}
