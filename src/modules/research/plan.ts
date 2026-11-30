import type { CatalogModel } from "@/modules/providers/catalog";
import type { WebSource } from "@/modules/conversations/stream-events";
import { artifactsIn, serializeArtifact } from "@/modules/artifacts/parse";
import { parseModelJson } from "@/modules/memory/json";
import { computeCharge } from "@/modules/usage/credits";
import { cleanPlan, RESEARCH_ESTIMATE, RESEARCH_LIMITS, type ResearchCost, type ResearchPlan } from "./types";

/**
 * Deep research, pure parts (docs/CHAT_PARITY.md 17.4): reading the plan a model wrote, the light model of a
 * provider, the credit estimate, the web pages of several searches merged into one numbered list, and the report
 * written as an `artifact-document` with its sources. No database, no model: unit-tested (`tests/unit/research.test.ts`).
 */

const BULLET = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/;

/**
 * The plan a light model wrote: `{"title": "…", "steps": ["…"]}` (steps may be objects with a `query`), a bare list,
 * or numbered lines. Anything unreadable still gives a plan the person can edit: one search, the question itself.
 */
export function parseResearchPlan(text: string, question: string): ResearchPlan {
  const json = parseModelJson(text);
  let title = "";
  let raw: unknown[] = [];
  if (json && typeof json === "object" && !Array.isArray(json)) {
    const o = json as Record<string, unknown>;
    title = typeof o.title === "string" ? o.title : "";
    raw = Array.isArray(o.steps) ? o.steps : Array.isArray(o.queries) ? o.queries : [];
  } else if (Array.isArray(json)) raw = json;
  else raw = text.split("\n").filter((line) => BULLET.test(line));
  const steps = raw.map((s) => (typeof s === "string" ? s : s && typeof s === "object" && typeof (s as { query?: unknown }).query === "string" ? (s as { query: string }).query : ""));
  const plan = cleanPlan({ title: title || question, steps });
  const fallback = cleanPlan({ title: "", steps: [question] }).steps;
  return { title: plan.title || fallback[0] || "", steps: plan.steps.length ? plan.steps : fallback };
}

/** The light model of `chosen`'s provider among the usable ones (the plan and the searches); `chosen` when there is none. */
export function lightModelOf(usable: CatalogModel[], chosen: CatalogModel): CatalogModel {
  if (chosen.tier === "fast") return chosen;
  return usable.find((m) => m.provider === chosen.provider && m.tier === "fast") ?? chosen;
}

/**
 * Credits a research should use, before running: each search (the light model reading pages, plus its web searches
 * at our team's rate, plus its notes read again by the report) and the report (the chosen model, the history and
 * every note). The budget is our team's limit per research (`platform_settings.research_credits`).
 */
export function estimateResearch(p: { chosen: CatalogModel; light: CatalogModel; historyTokens: number; searchCredits: number; budget: number }): ResearchCost {
  const e = RESEARCH_ESTIMATE;
  const charge = (m: CatalogModel, inputTokens: number, outputTokens: number) => computeCharge(m.pricing, { inputTokens, outputTokens, cachedInputTokens: 0 }).credits;
  const perStep = charge(p.light, e.searchInputTokens, e.searchOutputTokens) + e.searchesPerStep * p.searchCredits + charge(p.chosen, e.notesTokensPerStep, 0);
  const base = charge(p.chosen, Math.max(0, p.historyTokens) + e.reportOverheadTokens, e.reportOutputTokens);
  return { base: round(base), perStep: round(perStep), budget: p.budget };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The same page whatever its scheme, `www.`, trailing slash, anchor or tracking parameters. */
export function sourceKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_)/i.test(key)) u.searchParams.delete(key);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * The pages of every search in one list, each page once (numbered [W1]… in its order of first appearance, its first
 * title kept), at most `max`; `byStep` gives each search the numbers of its pages.
 */
export function mergeSources(perStep: (readonly WebSource[] | null | undefined)[], max: number = RESEARCH_LIMITS.maxSources): { sources: WebSource[]; byStep: number[][] } {
  const sources: WebSource[] = [];
  const index = new Map<string, number>();
  const byStep = perStep.map((list) => {
    const numbers: number[] = [];
    for (const page of list ?? []) {
      if (!/^https?:\/\//i.test(page.url)) continue;
      const key = sourceKey(page.url);
      let at = index.get(key);
      if (at === undefined) {
        if (sources.length >= max) continue;
        sources.push({ url: page.url.slice(0, 2000), title: page.title?.trim().slice(0, 300) || null });
        at = sources.length - 1;
        index.set(key, at);
      } else if (!sources[at].title && page.title?.trim()) sources[at] = { ...sources[at], title: page.title.trim().slice(0, 300) };
      if (!numbers.includes(at + 1)) numbers.push(at + 1);
    }
    return numbers;
  });
  return { sources, byStep };
}

/** The report as written by the model, without a fence around it (the workspace adds its own) and no block that would close it. */
export function unwrapReport(text: string): string {
  const inner = artifactsIn(text)[0]?.body ?? text.replace(/^\s*```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i, "$1");
  return inner.replace(/`{4,}/g, "```").trim();
}

/**
 * A page's title for a Markdown link: brackets would end it, and a backslash before one is read as a formula by the
 * answer's renderer (`\[ … \]`), so these characters (and `$`) are written as character references, read back as text.
 */
const linkText = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[[\]\\$]/g, (c) => `&#${c.charCodeAt(0)};`);
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** The report's list of web pages, numbered as the report cites them. */
export function sourcesSection(sources: WebSource[]): string {
  if (!sources.length) return "";
  const lines = sources.map((s, i) => `- **[W${i + 1}]** [${linkText(s.title || host(s.url))}](<${s.url.replace(/[<>\s]/g, encodeURIComponent)}>) — ${host(s.url)}`);
  return ["## Sources", "", ...lines].join("\n");
}

/** The report as a document artifact: its title, the model's text, what was not searched, the pages. */
export function reportDocument(p: { key: string; title: string; body: string; sources: WebSource[]; notSearched: number; locale: "fr" | "en" }): string {
  const note =
    p.notSearched > 0
      ? p.locale === "fr"
        ? `> ${p.notSearched === 1 ? "Une recherche du plan n'a pas été faite" : `${p.notSearched} recherches du plan n'ont pas été faites`} (budget de crédits, temps ou échec).`
        : `> ${p.notSearched === 1 ? "One search of the plan was not made" : `${p.notSearched} searches of the plan were not made`} (credit budget, time or failure).`
      : "";
  const body = [p.body, note, sourcesSection(p.sources)].filter(Boolean).join("\n\n");
  return serializeArtifact({ kind: "document", key: p.key, title: p.title.replace(/[\r\n]+/g, " "), lang: null, body });
}

/** A report's key: one per research, so a later research is a new document, not a version of this one. */
export const reportKey = (messageId: string) => `recherche-${messageId.replace(/-/g, "").slice(0, 8)}`;

/** The answer's own line above the document (ours, in the person's language). */
export function reportIntro(locale: "fr" | "en", searched: number, pages: number): string {
  if (locale === "fr") return `Rapport de recherche approfondie : ${searched} ${searched > 1 ? "recherches" : "recherche"}, ${pages} ${pages > 1 ? "pages" : "page"} ${pages > 1 ? "consultées" : "consultée"}. Vérifiez les points importants dans les sources.`;
  return `Deep research report: ${searched} ${searched === 1 ? "search" : "searches"}, ${pages} ${pages === 1 ? "page" : "pages"} read. Check the important points in the sources.`;
}
