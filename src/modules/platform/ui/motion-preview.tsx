"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { motion } from "motion/react";
import { ChevronDownIcon, MinusIcon, MoreHorizontalIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Meter } from "@/components/ui/meter";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { GlideGroup, GlideIndicator } from "@/components/motion/glide";
import { Swap } from "@/components/motion/swap";
import { Chart } from "@/modules/conversations/ui/chart";
import { EASE, PRESET } from "@/lib/motion";
import { cn } from "@/lib/utils";

/**
 * Our console's Motion page (docs/MOTION.md): every token and pattern of Cendr's motion system, live,
 * with the shared components themselves (nothing is re-drawn for the demo). The figures are examples.
 */

const DURATIONS = [
  { token: "--dur-instant", use: "instant" },
  { token: "--dur-micro", use: "micro" },
  { token: "--dur-standard", use: "standard" },
  { token: "--dur-panel", use: "panel" },
  { token: "--dur-complex", use: "complex" },
  { token: "--dur-layout", use: "layout" },
  { token: "--dur-entrance", use: "entrance" },
  { token: "--dur-data", use: "data" },
  { token: "--dur-loop", use: "loop" },
  { token: "--dur-loop-slow", use: "loopSlow" },
] as const;

const CURVES = [
  { token: "--ease-out", points: EASE.out, use: "easeOut" },
  { token: "--ease-in-out", points: EASE.inOut, use: "easeInOut" },
  { token: "--ease-drawer", points: EASE.drawer, use: "easeDrawer" },
  // CSS only (no JavaScript twin): their points are read from the page.
  { token: "--ease-standard", points: null, use: "easeStandard" },
  { token: "--ease-loop", points: null, use: "easeLoop" },
] as const;

const RHYTHM = [
  { token: "--stagger", use: "stagger" },
  { token: "--rise", use: "rise" },
  { token: "--press-scale", use: "pressScale" },
  { token: "--press-scale-soft", use: "pressScaleSoft" },
  { token: "--pop-scale", use: "popScale" },
] as const;

const PRESETS = ["fadeUp", "fade", "pop", "swap"] as const;

const noSubscription = () => () => {};

/** A CSS token's value as the page has it right now ("" on the server). */
function useRawToken(name: string) {
  return React.useSyncExternalStore(
    noSubscription,
    () => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    () => "",
  );
}

/** The value a CSS token has right now (read from the page, so it is always the real one), written for people: 100 ms, 6 px, 0.97. */
function useToken(name: string) {
  const format = useFormatter();
  const raw = useRawToken(name);
  const match = /^(-?[\d.]+)(ms|s|px)?$/.exec(raw);
  if (!match) return raw;
  const n = Number.parseFloat(match[1]);
  if (match[2] === "s" || match[2] === "ms") return `${format.number(match[2] === "s" ? Math.round(n * 1000) : n)} ms`;
  return match[2] ? `${format.number(n)} ${match[2]}` : format.number(n);
}

export function MotionPreview() {
  return (
    <div className="motion-page space-y-14">
      <Tokens />
      <Presets />
      <Numbers />
      <Groups />
      <Surfaces />
      <Loading />
      <Charts />
      <Reduced />
    </div>
  );
}

function Section({ title, body, onReplay, children }: { title: string; body: string; onReplay?: () => void; children: React.ReactNode }) {
  const t = useTranslations("motionPreview");
  return (
    <section className="space-y-4" aria-label={title}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>
        {onReplay ? (
          <Button variant="outline" size="sm" onClick={onReplay}>
            <RotateCcwIcon />
            {t("replay")}
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

// ─── Tokens ─────────────────────────────────────────────────────────────────

function Tokens() {
  const t = useTranslations("motionPreview.tokens");
  const [run, setRun] = React.useState(0);
  return (
    <Section title={t("title")} body={t("body")} onReplay={() => setRun((r) => r + 1)}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="p-5">
          <h3 className="mb-3 text-[13px] font-medium text-muted-foreground">{t("durations")}</h3>
          <ul className="divide-y">
            {DURATIONS.map((d) => (
              <DurationRow key={`${d.token}-${run}`} token={d.token} use={t(d.use)} />
            ))}
          </ul>
        </Card>
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="mb-3 text-[13px] font-medium text-muted-foreground">{t("curves")}</h3>
            <ul className="space-y-4">
              {CURVES.map((c) => (
                <CurveRow key={`${c.token}-${run}`} token={c.token} points={c.points} use={t(c.use)} />
              ))}
            </ul>
          </Card>
          <Card className="p-5">
            <h3 className="mb-3 text-[13px] font-medium text-muted-foreground">{t("rhythm")}</h3>
            <dl className="space-y-2.5">
              {RHYTHM.map((r) => (
                <TokenValue key={r.token} token={r.token} use={t(r.use)} />
              ))}
            </dl>
          </Card>
        </div>
      </div>
    </Section>
  );
}

function DurationRow({ token, use }: { token: string; use: string }) {
  const value = useToken(token);
  return (
    <li className="grid grid-cols-[8.5rem_3.5rem_minmax(0,1fr)] items-center gap-3 py-2.5 max-sm:grid-cols-[1fr_auto]">
      <code className="font-mono text-[12px]">{token}</code>
      <span className="text-right text-[12px] tabular-nums text-muted-foreground">{value}</span>
      <div className="max-sm:col-span-2">
        {/* The bar fills in exactly this token's time, on the strong ease-out. */}
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full w-full rounded-full bg-foreground/70" style={{ animation: `motion-meter var(${token}) var(--ease-out) backwards` }} />
        </div>
        <p className="mt-1 text-[12px] text-muted-foreground">{use}</p>
      </div>
    </li>
  );
}

function CurveRow({ token, points: given, use }: { token: string; points: readonly [number, number, number, number] | null; use: string }) {
  const raw = useRawToken(token);
  const read = /cubic-bezier\(([^)]*)\)/.exec(raw)?.[1].split(",").map((n) => Number.parseFloat(n));
  const points = given ?? (read?.length === 4 && read.every(Number.isFinite) ? (read as [number, number, number, number]) : ([0, 0, 1, 1] as const));
  const [x1, y1, x2, y2] = points;
  return (
    <li className="flex items-center gap-4">
      <svg viewBox="-0.05 -0.05 1.1 1.1" className="size-16 shrink-0 rounded-lg bg-muted/60" aria-hidden>
        <line x1={0} y1={1} x2={1} y2={0} stroke="var(--border)" strokeWidth={0.02} />
        <line x1={0} y1={1} x2={x1} y2={1 - y1} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeWidth={0.015} />
        <line x1={1} y1={0} x2={x2} y2={1 - y2} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeWidth={0.015} />
        <path d={`M0,1 C${x1},${1 - y1} ${x2},${1 - y2} 1,0`} fill="none" stroke="var(--foreground)" strokeWidth={0.04} strokeLinecap="round" />
      </svg>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <code className="font-mono text-[12px]">{token}</code>
          <span className="font-mono text-[11px] text-muted-foreground">{`cubic-bezier(${points.join(", ")})`}</span>
        </p>
        {/* The same travel on each curve (--dur-data), so their characters show side by side. */}
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full w-full rounded-full bg-foreground/70" style={{ animation: `motion-meter var(--dur-data) var(${token}) backwards` }} />
        </div>
        <p className="text-[12px] text-muted-foreground">{use}</p>
      </div>
    </li>
  );
}

function TokenValue({ token, use }: { token: string; use: string }) {
  const value = useToken(token);
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0">
        <code className="font-mono text-[12px]">{token}</code>
        <span className="block text-[12px] text-muted-foreground">{use}</span>
      </dt>
      <dd className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{value}</dd>
    </div>
  );
}

// ─── Presets ────────────────────────────────────────────────────────────────

function Presets() {
  const t = useTranslations("motionPreview.presets");
  const [run, setRun] = React.useState(0);
  return (
    <Section title={t("title")} body={t("body")} onReplay={() => setRun((r) => r + 1)}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {PRESETS.map((name) => (
          <Card key={name} className="flex flex-col gap-3 p-4">
            <div className="flex h-20 items-center justify-center rounded-xl bg-muted/50">
              {name === "swap" ? (
                <span className="text-sm font-medium">
                  <Swap id={run % 2 ? "b" : "a"}>{run % 2 ? t("swapB") : t("swapA")}</Swap>
                </span>
              ) : (
                <motion.div key={run} variants={PRESET[name]} initial="hidden" animate="shown" className="h-10 w-24 rounded-lg border bg-card shadow-xs" />
              )}
            </div>
            <div>
              <p className="text-sm font-medium">{t(name)}</p>
              <p className="text-[12px] text-muted-foreground">{t(`${name}Use`)}</p>
              <code className="mt-1 block font-mono text-[11px] text-muted-foreground">{`PRESET.${name}`}</code>
            </div>
          </Card>
        ))}
      </div>
    </Section>
  );
}

// ─── Numbers ────────────────────────────────────────────────────────────────

function Numbers() {
  const t = useTranslations("motionPreview.numbers");
  const [count, setCount] = React.useState(128);
  const [ratio, setRatio] = React.useState(0.42);
  const [price, setPrice] = React.useState(1290);
  const rows = [
    {
      key: "count",
      label: t("count"),
      value: <AnimatedNumber value={count} />,
      less: () => setCount((v) => Math.max(0, v - 7)),
      more: () => setCount((v) => v + 7),
    },
    {
      key: "percent",
      label: t("percent"),
      value: <AnimatedNumber value={ratio} format={{ style: "percent", maximumFractionDigits: 0 }} />,
      less: () => setRatio((v) => Math.max(0, Math.round((v - 0.08) * 100) / 100)),
      more: () => setRatio((v) => Math.min(1, Math.round((v + 0.08) * 100) / 100)),
    },
    {
      key: "price",
      label: t("price"),
      value: <AnimatedNumber value={price} format={{ style: "currency", currency: "EUR", maximumFractionDigits: 0 }} />,
      less: () => setPrice((v) => Math.max(0, v - 149)),
      more: () => setPrice((v) => v + 149),
    },
  ];
  return (
    <Section title={t("title")} body={t("body")}>
      <div className="grid gap-3 sm:grid-cols-3">
        {rows.map((r) => (
          <Card key={r.key} liquid className="flex flex-col gap-3 p-5">
            <p className="text-[13px] text-muted-foreground">{r.label}</p>
            <p className="text-3xl font-semibold tracking-tight">{r.value}</p>
            {r.key === "percent" ? <Meter value={ratio} label={t("meter")} /> : null}
            <div className="flex gap-1.5">
              <Button variant="outline" size="icon-sm" aria-label={`${t("less")} · ${r.label}`} onClick={r.less}>
                <MinusIcon />
              </Button>
              <Button variant="outline" size="icon-sm" aria-label={`${t("more")} · ${r.label}`} onClick={r.more}>
                <PlusIcon />
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </Section>
  );
}

// ─── Groups and cards ───────────────────────────────────────────────────────

function Groups() {
  const t = useTranslations("motionPreview.groups");
  const [run, setRun] = React.useState(0);
  return (
    <Section title={t("title")} body={t("body")} onReplay={() => setRun((r) => r + 1)}>
      <div key={run} className="motion-stagger grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} className="h-20 p-4">
            <p className="text-sm font-medium">{t("card", { n: i + 1 })}</p>
          </Card>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" className="motion-lift rounded-2xl border bg-card p-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <p className="text-sm font-medium">{t("lift")}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{t("liftBody")}</p>
          <code className="mt-2 block font-mono text-[11px] text-muted-foreground">{".motion-lift"}</code>
        </button>
        <Card className="p-5">
          <p className="mb-3 text-[13px] text-muted-foreground">{t("buttons")}</p>
          <div className="flex flex-wrap gap-2">
            <Button>{t("primary")}</Button>
            <Button variant="outline">{t("outline")}</Button>
            <Button variant="ghost">{t("ghost")}</Button>
          </div>
        </Card>
      </div>
    </Section>
  );
}

// ─── Menus, dialogs, tabs, collapse ─────────────────────────────────────────

function Surfaces() {
  const t = useTranslations("motionPreview.surfaces");
  const tabs = ["tabA", "tabB", "tabC"] as const;
  const [tab, setTab] = React.useState<(typeof tabs)[number]>("tabA");
  const [open, setOpen] = React.useState(false);
  const [flipped, setFlipped] = React.useState(false);
  return (
    <Section title={t("title")} body={t("body")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="flex flex-wrap items-center gap-2 p-5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <MoreHorizontalIcon />
                {t("menu")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              {[1, 2, 3].map((n) => (
                <DropdownMenuItem key={n}>{t("menuItem", { n })}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">{t("dialog")}</Button>
            </DialogTrigger>
            <DialogContent closeLabel={t("close")}>
              <DialogHeader>
                <DialogTitle>{t("dialogTitle")}</DialogTitle>
                <DialogDescription>{t("dialogBody")}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button>{t("close")}</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Card>
        <Card className="p-5">
          <p className="mb-3 text-[13px] text-muted-foreground">{t("tabs")}</p>
          <GlideGroup>
            <div role="tablist" aria-label={t("tabs")} className="isolate inline-flex gap-0.5 rounded-full border bg-muted/50 p-0.5">
              {tabs.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className={cn(
                    "relative h-7 rounded-full px-3 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    tab === key ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab === key ? <GlideIndicator className="bg-background shadow-xs" /> : null}
                  {t(key)}
                </button>
              ))}
            </div>
          </GlideGroup>
        </Card>
      </div>
      <Card className="p-5">
        <Button variant="ghost" size="sm" className="-ml-2 gap-1.5" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronDownIcon className={cn("transition-transform duration-[var(--dur-complex)]", open && "rotate-180")} />
          {open ? t("collapseHide") : t("collapse")}
        </Button>
        <div className="motion-collapse" data-open={open || undefined}>
          <div>
            <p className="pt-2 text-sm text-muted-foreground">{t("collapseBody")}</p>
            <code className="mt-1 block font-mono text-[11px] text-muted-foreground">{".motion-collapse"}</code>
          </div>
        </div>
      </Card>
      <Card className="p-5">
        {/* A card that turns over in place (flashcards in answers). */}
        <button type="button" data-flipped={flipped || undefined} onClick={() => setFlipped((v) => !v)} className="motion-flip block w-full max-w-72 rounded-xl text-left">
          <span data-card className="grid h-24">
            <span data-face="front" aria-hidden={flipped || undefined} className="flex items-center justify-center rounded-xl border bg-muted/60 px-4 text-center text-sm [grid-area:1/1]">
              {t("flipFront")}
            </span>
            <span data-face="back" aria-hidden={!flipped || undefined} className="flex items-center justify-center rounded-xl border bg-accent px-4 text-center text-sm [grid-area:1/1]">
              {t("flipBack")}
            </span>
          </span>
        </button>
        <code className="mt-2 block font-mono text-[11px] text-muted-foreground">{".motion-flip"}</code>
      </Card>
    </Section>
  );
}

// ─── Loading ────────────────────────────────────────────────────────────────

function Loading() {
  const t = useTranslations("motionPreview.loading");
  const [state, setState] = React.useState<"loading" | "ready">("ready");
  const timer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  const load = () => {
    setState("loading");
    window.clearTimeout(timer.current);
    // A pretend wait, long enough to see the skeleton (this page has nothing real to load).
    timer.current = window.setTimeout(() => setState("ready"), 1200);
  };
  return (
    <Section title={t("title")} body={t("body")}>
      <Card className="p-5">
        <div className="mb-4">
          <Button variant="outline" size="sm" onClick={load} disabled={state === "loading"}>
            {t("load")}
          </Button>
        </div>
        {/* Same height in both states: nothing below moves when the content arrives. */}
        <div className="h-20">
          {state === "loading" ? (
            <div className="motion-fade-late space-y-2.5" aria-busy>
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ) : (
            <div className="motion-fade space-y-1">
              <p className="text-sm font-medium">{t("loaded")}</p>
              <p className="text-[13px] text-muted-foreground">{t("loadedBody")}</p>
            </div>
          )}
        </div>
        <p className="mt-4 flex items-center gap-2.5 border-t pt-4 text-[13px] text-muted-foreground">
          <span aria-hidden className="motion-pulse size-1.5 shrink-0 rounded-full bg-brand" />
          {t("pulse")}
        </p>
      </Card>
    </Section>
  );
}

// ─── Charts ─────────────────────────────────────────────────────────────────

const BAR_VALUES = [12, 18, 9, 22, 30, 26, 14, 8, 19, 33, 28, 24, 17, 21];
const LINE_VALUES = [140, 162, 158, 190, 214, 205, 241, 268];

function Charts() {
  const t = useTranslations("motionPreview.charts");
  const [run, setRun] = React.useState(0);
  return (
    <Section title={t("title")} body={t("body")} onReplay={() => setRun((r) => r + 1)}>
      <div key={run} className="grid gap-x-4 lg:grid-cols-2">
        <Chart spec={{ type: "bar", title: t("bars"), labels: BAR_VALUES.map((_, i) => String(i + 1)), series: [{ name: t("series"), values: BAR_VALUES }] }} />
        <Chart spec={{ type: "line", title: t("line"), labels: LINE_VALUES.map((_, i) => t("week", { n: i + 1 })), series: [{ name: t("series"), values: LINE_VALUES }] }} />
      </div>
    </Section>
  );
}

// ─── Reduced motion ─────────────────────────────────────────────────────────

const REDUCED = "(prefers-reduced-motion: reduce)";
function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function Reduced() {
  const t = useTranslations("motionPreview.reduced");
  // Read after hydration (the server cannot know), and kept in step with the system setting.
  const reduced = React.useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(REDUCED).matches, () => false);
  return (
    <section aria-label={t("title")} className="rounded-2xl border border-dashed px-5 py-4">
      <h2 className="text-[15px] font-semibold tracking-tight">{t("title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground" data-testid="reduced-motion-state">
        {reduced ? t("on") : t("off")}
      </p>
    </section>
  );
}
